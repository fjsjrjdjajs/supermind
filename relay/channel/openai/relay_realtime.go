package openai

import (
	"fmt"
	"sync"

	"github.com/SuperMind/supermind/common"
	appconstant "github.com/SuperMind/supermind/constant"
	"github.com/SuperMind/supermind/logger"
	relaycommon "github.com/SuperMind/supermind/relay/common"
	"github.com/SuperMind/supermind/relay/helper"
	"github.com/SuperMind/supermind/relay/requestplugin"
	"github.com/SuperMind/supermind/relaykit/dto"
	"github.com/SuperMind/supermind/relaykit/types"
	"github.com/SuperMind/supermind/service"

	"github.com/bytedance/gopkg/util/gopool"
	"github.com/gin-gonic/gin"
	"github.com/gorilla/websocket"
)

func OpenaiRealtimeHandler(c *gin.Context, info *relaycommon.RelayInfo) (*types.SuperMindError, *dto.RealtimeUsage) {
	if info == nil || info.ClientWs == nil || info.TargetWs == nil {
		return types.NewError(fmt.Errorf("invalid websocket connection"), types.ErrorCodeBadResponse), nil
	}

	info.IsStream = true
	clientConn := info.ClientWs
	targetConn := info.TargetWs
	// Gorilla reads a whole message into memory and has no limit by default.
	clientLimitMB := appconstant.MaxRequestBodyMB
	if clientLimitMB <= 0 {
		clientLimitMB = 128
	}
	clientConn.SetReadLimit(int64(clientLimitMB) << 20)
	targetLimit := int64(helper.DefaultMaxScannerBufferSize)
	if appconstant.StreamScannerMaxBufferMB > 0 {
		targetLimit = int64(appconstant.StreamScannerMaxBufferMB) << 20
	}
	targetConn.SetReadLimit(targetLimit)

	clientClosed := make(chan struct{})
	targetClosed := make(chan struct{})
	sendChan := make(chan []byte, 100)
	receiveChan := make(chan []byte, 100)
	errChan := make(chan error, 2)
	// Only the first error ends the session; the handler waits for both
	// readers, so reporting another one must never block a reader.
	reportErr := func(err error) {
		select {
		case errChan <- err:
		default:
		}
	}

	meter := &realtimeUsageMeter{}
	var readers sync.WaitGroup

	// The request plugins answer the client and cancel upstream responses
	// from either reader, so each socket takes one writer at a time.
	var clientWriteMu, targetWriteMu sync.Mutex
	writeClient := func(message []byte) error {
		clientWriteMu.Lock()
		defer clientWriteMu.Unlock()
		return helper.WssString(c, clientConn, string(message))
	}
	writeTarget := func(message []byte) error {
		targetWriteMu.Lock()
		defer targetWriteMu.Unlock()
		return helper.WssString(c, targetConn, string(message))
	}
	plugins := requestplugin.NewRealtime(c, info, func(message []byte) {
		if err := writeClient(message); err != nil {
			reportErr(fmt.Errorf("error writing to client: %v", err))
		}
	}, func(message []byte) {
		if err := writeTarget(message); err != nil {
			reportErr(fmt.Errorf("error writing to target: %v", err))
		}
	})
	if plugins != nil {
		// The consume log reads what the plugins did once the session ends.
		defer plugins.Close(info)
	}

	readers.Add(2)
	gopool.Go(func() {
		defer readers.Done()
		defer func() {
			if r := recover(); r != nil {
				reportErr(fmt.Errorf("panic in client reader: %v", r))
			}
		}()
		for {
			select {
			case <-c.Done():
				return
			default:
				_, message, err := clientConn.ReadMessage()
				if err != nil {
					if !websocket.IsCloseError(err, websocket.CloseNormalClosure, websocket.CloseGoingAway) {
						reportErr(fmt.Errorf("error reading from client: %v", err))
					}
					close(clientClosed)
					return
				}

				realtimeEvent := &dto.RealtimeEvent{}
				err = common.Unmarshal(message, realtimeEvent)
				if err != nil {
					reportErr(fmt.Errorf("error unmarshalling message: %v", err))
					return
				}
				if plugins != nil {
					patched, dropped := plugins.ClientEvent(realtimeEvent.Type, message)
					if dropped {
						continue
					}
					if patched != nil {
						message, realtimeEvent = patched, &dto.RealtimeEvent{}
						if err = common.Unmarshal(message, realtimeEvent); err != nil {
							reportErr(fmt.Errorf("error unmarshalling message: %v", err))
							return
						}
					}
				}

				if err = meter.clientEvent(c, info, realtimeEvent); err != nil {
					reportErr(err)
					return
				}

				err = writeTarget(message)
				if err != nil {
					reportErr(fmt.Errorf("error writing to target: %v", err))
					return
				}

				select {
				case sendChan <- message:
				default:
				}
			}
		}
	})

	gopool.Go(func() {
		defer readers.Done()
		defer func() {
			if r := recover(); r != nil {
				reportErr(fmt.Errorf("panic in target reader: %v", r))
			}
		}()
		for {
			select {
			case <-c.Done():
				return
			default:
				_, message, err := targetConn.ReadMessage()
				if err != nil {
					if !websocket.IsCloseError(err, websocket.CloseNormalClosure, websocket.CloseGoingAway) {
						reportErr(fmt.Errorf("error reading from target: %v", err))
					}
					close(targetClosed)
					return
				}
				info.SetFirstResponseTime()
				realtimeEvent := &dto.RealtimeEvent{}
				err = common.Unmarshal(message, realtimeEvent)
				if err != nil {
					reportErr(fmt.Errorf("error unmarshalling message: %v", err))
					return
				}

				// quota is what a response.done was charged.
				quota, err := meter.serverEvent(c, info, realtimeEvent)
				if err != nil {
					reportErr(err)
					return
				}

				if plugins != nil {
					var responseUsage *dto.RealtimeUsage
					if realtimeEvent.Response != nil {
						responseUsage = realtimeEvent.Response.Usage
					}
					plugins.ServerEvent(realtimeEvent.Type, message, responseUsage, quota)
				} else if err = writeClient(message); err != nil {
					reportErr(fmt.Errorf("error writing to client: %v", err))
					return
				}

				select {
				case receiveChan <- message:
				default:
				}
			}
		}
	})

	select {
	case <-clientClosed:
	case <-targetClosed:
	case err := <-errChan:
		logger.LogError(c, common.LogText("realtime error: %s", err.Error()))
	case <-c.Done():
	}

	// The session ends when either side ends it. Closing both sockets
	// unblocks the reader still waiting on its socket, and the remaining
	// usage is settled only once both readers stopped, so no event is counted
	// after the session total is returned.
	_ = clientConn.Close()
	_ = targetConn.Close()
	readers.Wait()

	return nil, meter.finish(c, info)
}

// realtimeUsageMeter accounts the usage of one realtime session. The client
// and upstream readers both feed it, so it holds mu for each event, including
// the session fields of RelayInfo that token counting reads and writes.
type realtimeUsageMeter struct {
	mu sync.Mutex
	// upstream is the usage response.done events reported since the last reservation.
	upstream dto.RealtimeUsage
	// local is the usage counted from events since the last reservation.
	local dto.RealtimeUsage
	// total is the usage reserved so far.
	total dto.RealtimeUsage
}

// clientEvent counts a client event as input.
func (m *realtimeUsageMeter) clientEvent(c *gin.Context, info *relaycommon.RelayInfo, event *dto.RealtimeEvent) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	if event.Type == dto.RealtimeEventTypeSessionUpdate && event.Session != nil && event.Session.Tools != nil {
		info.RealtimeTools = event.Session.Tools
	}
	textToken, audioToken, err := service.CountTokenRealtime(info, *event, info.UpstreamModelName)
	if err != nil {
		return fmt.Errorf("error counting text token: %v", err)
	}
	logger.LogInfo(c, common.LogText("type: %s, textToken: %d, audioToken: %d", event.Type, textToken, audioToken))
	m.local.TotalTokens += textToken + audioToken
	m.local.InputTokens += textToken + audioToken
	m.local.InputTokenDetails.TextTokens += textToken
	m.local.InputTokenDetails.AudioTokens += audioToken
	return nil
}

// serverEvent counts an upstream event and reserves the session usage at
// each response.done. It returns the quota that response.done was charged.
func (m *realtimeUsageMeter) serverEvent(c *gin.Context, info *relaycommon.RelayInfo, event *dto.RealtimeEvent) (int, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	switch event.Type {
	case dto.RealtimeEventTypeResponseDone:
		if realtimeUsage := event.Response.Usage; realtimeUsage != nil {
			// Some compatible upstreams report input and output without a
			// total, and a zero total settles the session at zero.
			m.upstream.TotalTokens += max(realtimeUsage.TotalTokens, realtimeUsage.InputTokens+realtimeUsage.OutputTokens)
			m.upstream.InputTokens += realtimeUsage.InputTokens
			m.upstream.OutputTokens += realtimeUsage.OutputTokens
			m.upstream.InputTokenDetails.AudioTokens += realtimeUsage.InputTokenDetails.AudioTokens
			m.upstream.InputTokenDetails.CachedTokens += realtimeUsage.InputTokenDetails.CachedTokens
			m.upstream.InputTokenDetails.TextTokens += realtimeUsage.InputTokenDetails.TextTokens
			m.upstream.OutputTokenDetails.AudioTokens += realtimeUsage.OutputTokenDetails.AudioTokens
			m.upstream.OutputTokenDetails.TextTokens += realtimeUsage.OutputTokenDetails.TextTokens
			quota, err := preConsumeUsage(c, info, &m.upstream, &m.total)
			// The period is in the total even when its reservation failed, and
			// upstream reported it, which replaces the local count.
			m.upstream = dto.RealtimeUsage{}
			m.local = dto.RealtimeUsage{}
			if err != nil {
				return 0, fmt.Errorf("error consume usage: %v", err)
			}
			logger.LogInfo(c, common.LogText("realtime streaming sumUsage: %v", m.total))
			return quota, nil
		}
		textToken, audioToken, err := service.CountTokenRealtime(info, *event, info.UpstreamModelName)
		if err != nil {
			return 0, fmt.Errorf("error counting text token: %v", err)
		}
		logger.LogInfo(c, common.LogText("type: %s, textToken: %d, audioToken: %d", event.Type, textToken, audioToken))
		info.IsFirstRequest = false
		m.local.TotalTokens += textToken + audioToken
		m.local.InputTokens += textToken + audioToken
		m.local.InputTokenDetails.TextTokens += textToken
		m.local.InputTokenDetails.AudioTokens += audioToken
		quota, err := preConsumeUsage(c, info, &m.local, &m.total)
		// The period is in the total even when its reservation failed.
		m.local = dto.RealtimeUsage{}
		if err != nil {
			return 0, fmt.Errorf("error consume usage: %v", err)
		}
		logger.LogInfo(c, common.LogText("realtime streaming sumUsage: %v", m.total))
		return quota, nil
	case dto.RealtimeEventTypeSessionUpdated, dto.RealtimeEventTypeSessionCreated:
		if realtimeSession := event.Session; realtimeSession != nil {
			info.InputAudioFormat = common.GetStringIfEmpty(realtimeSession.InputAudioFormat, info.InputAudioFormat)
			info.OutputAudioFormat = common.GetStringIfEmpty(realtimeSession.OutputAudioFormat, info.OutputAudioFormat)
		}
		return 0, nil
	default:
		textToken, audioToken, err := service.CountTokenRealtime(info, *event, info.UpstreamModelName)
		if err != nil {
			return 0, fmt.Errorf("error counting text token: %v", err)
		}
		logger.LogInfo(c, common.LogText("type: %s, textToken: %d, audioToken: %d", event.Type, textToken, audioToken))
		m.local.TotalTokens += textToken + audioToken
		m.local.OutputTokens += textToken + audioToken
		m.local.OutputTokenDetails.TextTokens += textToken
		m.local.OutputTokenDetails.AudioTokens += audioToken
		return 0, nil
	}
}

// finish reserves the usage not reserved yet and returns the session total.
// It runs once both readers stopped.
func (m *realtimeUsageMeter) finish(c *gin.Context, info *relaycommon.RelayInfo) *dto.RealtimeUsage {
	m.mu.Lock()
	defer m.mu.Unlock()
	if m.upstream.TotalTokens != 0 {
		_, _ = preConsumeUsage(c, info, &m.upstream, &m.total)
		m.upstream = dto.RealtimeUsage{}
	}
	if m.local.TotalTokens != 0 {
		_, _ = preConsumeUsage(c, info, &m.local, &m.total)
		m.local = dto.RealtimeUsage{}
	}
	total := m.total
	return &total
}

func preConsumeUsage(ctx *gin.Context, info *relaycommon.RelayInfo, usage *dto.RealtimeUsage, totalUsage *dto.RealtimeUsage) (int, error) {
	if usage == nil || totalUsage == nil {
		return 0, fmt.Errorf("invalid usage pointer")
	}

	totalUsage.TotalTokens += usage.TotalTokens
	totalUsage.InputTokens += usage.InputTokens
	totalUsage.OutputTokens += usage.OutputTokens
	totalUsage.InputTokenDetails.CachedTokens += usage.InputTokenDetails.CachedTokens
	totalUsage.InputTokenDetails.TextTokens += usage.InputTokenDetails.TextTokens
	totalUsage.InputTokenDetails.AudioTokens += usage.InputTokenDetails.AudioTokens
	totalUsage.OutputTokenDetails.TextTokens += usage.OutputTokenDetails.TextTokens
	totalUsage.OutputTokenDetails.AudioTokens += usage.OutputTokenDetails.AudioTokens
	return service.PreWssConsumeQuota(ctx, info, totalUsage)
}

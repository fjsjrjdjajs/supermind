package openai

import (
	"fmt"
	"strings"
	"sync"
	"unicode/utf8"

	"github.com/SuperMind/supermind/common"
	appconstant "github.com/SuperMind/supermind/constant"
	"github.com/SuperMind/supermind/logger"
	relaycommon "github.com/SuperMind/supermind/relay/common"
	"github.com/SuperMind/supermind/relay/helper"
	"github.com/SuperMind/supermind/relay/requestplugin"
	"github.com/SuperMind/supermind/relaykit/dto"
	"github.com/SuperMind/supermind/relaykit/types"
	"github.com/SuperMind/supermind/service"
	"github.com/SuperMind/supermind/tokenkit"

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
	// Input has no response ID. Output deltas can interleave across responses.
	local     dto.RealtimeUsage
	responses map[string]*realtimeResponseOutput
	// total is the usage reserved so far.
	total dto.RealtimeUsage
}

const (
	maxRealtimeResponses       = 16
	maxRealtimeResponseIDBytes = 256
)

type realtimeResponseOutput struct {
	text, transcript realtimeDeltaText
	audio            service.RealtimeOutputAudio
}

// responseOutput links deltas to their own response.done. Some older
// upstreams omit IDs on one or both kinds of event. Never guess between
// concurrent responses or match two different explicit IDs.
func (m *realtimeUsageMeter) responseOutput(event *dto.RealtimeEvent) (*realtimeResponseOutput, error) {
	id := event.ResponseID
	if event.Response != nil && event.Response.ID != "" {
		if id != "" && id != event.Response.ID {
			return nil, fmt.Errorf("conflicting realtime response IDs")
		}
		id = event.Response.ID
	}
	if len(id) > maxRealtimeResponseIDBytes {
		return nil, fmt.Errorf("realtime response ID exceeds %d bytes", maxRealtimeResponseIDBytes)
	}
	if id == "" {
		if len(m.responses) > 1 {
			return nil, fmt.Errorf("missing realtime response ID with concurrent responses")
		}
		for current := range m.responses {
			id = current
		}
	} else if len(m.responses) == 1 && m.responses[""] != nil && event.Type != "response.created" {
		m.responses[strings.Clone(id)] = m.responses[""]
		delete(m.responses, "")
	}
	output := m.responses[id]
	if event.Type == dto.RealtimeEventTypeResponseDone {
		delete(m.responses, id)
		return output, nil
	}
	if output != nil {
		return output, nil
	}
	if len(m.responses) >= maxRealtimeResponses {
		return nil, fmt.Errorf("more than %d open realtime responses", maxRealtimeResponses)
	}
	if m.responses == nil {
		m.responses = make(map[string]*realtimeResponseOutput)
	}
	output = &realtimeResponseOutput{}
	m.responses[strings.Clone(id)] = output
	return output, nil
}

// A token can span several deltas. Count fixed-size UTF-8 blocks so the
// estimate is independent of packet boundaries and retains only a bounded tail.
type realtimeDeltaText struct {
	tail   strings.Builder
	tokens int
}

func (t *realtimeDeltaText) append(model, delta string) {
	const block = 32 << 10
	for len(delta) > block-t.tail.Len() {
		space := block - t.tail.Len()
		n := space
		for n > 0 && space-n < utf8.UTFMax-1 && !utf8.RuneStart(delta[n]) {
			n--
		}
		t.tail.WriteString(delta[:n])
		t.tokens += tokenkit.Count(model, t.tail.String())
		t.tail.Reset()
		delta = delta[n:]
	}
	t.tail.WriteString(delta)
}

func (t *realtimeDeltaText) count(model string) int {
	return t.tokens + tokenkit.Count(model, t.tail.String())
}

func (out *realtimeResponseOutput) addTo(usage *dto.RealtimeUsage, model string) {
	if out == nil {
		return
	}
	text := out.text.count(model)
	audio := out.audio.Tokens()
	// A transcript describes the audio already counted.
	if audio == 0 {
		text += out.transcript.count(model)
	}
	usage.OutputTokenDetails.TextTokens += text
	usage.OutputTokenDetails.AudioTokens += audio
	usage.OutputTokens += text + audio
	usage.TotalTokens += text + audio
}

// clientEvent counts a client event as input.
func (m *realtimeUsageMeter) clientEvent(c *gin.Context, info *relaycommon.RelayInfo, event *dto.RealtimeEvent) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	if strings.HasPrefix(event.Type, "response.") && strings.HasSuffix(event.Type, ".delta") {
		return nil
	}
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
	case "response.created", "response.text.delta", "response.output_text.delta", dto.RealtimeEventResponseFunctionCallArgumentsDelta,
		dto.RealtimeEventResponseAudioTranscriptionDelta, "response.output_audio_transcript.delta",
		dto.RealtimeEventResponseAudioDelta, "response.output_audio.delta":
		out, err := m.responseOutput(event)
		if err != nil {
			return 0, err
		}
		switch event.Type {
		case "response.text.delta", "response.output_text.delta", dto.RealtimeEventResponseFunctionCallArgumentsDelta:
			out.text.append(info.UpstreamModelName, event.Delta)
		case dto.RealtimeEventResponseAudioTranscriptionDelta, "response.output_audio_transcript.delta":
			out.transcript.append(info.UpstreamModelName, event.Delta)
		case dto.RealtimeEventResponseAudioDelta, "response.output_audio.delta":
			if err := out.audio.Append(event.Delta, info.OutputAudioFormat); err != nil {
				return 0, fmt.Errorf("error counting audio token: %w", err)
			}
		}
		return 0, nil
	case dto.RealtimeEventTypeResponseDone:
		out, err := m.responseOutput(event)
		if err != nil {
			return 0, err
		}
		var usage dto.RealtimeUsage
		if event.Response != nil && event.Response.Usage != nil {
			// A reported usage, including an explicit zero, replaces this
			// response's estimate. Compatible upstreams may omit the total.
			usage = *event.Response.Usage
			usage.TotalTokens = max(usage.TotalTokens, usage.InputTokens+usage.OutputTokens)
		} else {
			textToken, audioToken, err := service.CountTokenRealtime(info, *event, info.UpstreamModelName)
			if err != nil {
				return 0, fmt.Errorf("error counting text token: %w", err)
			}
			info.IsFirstRequest = false
			usage = m.local
			usage.TotalTokens += textToken + audioToken
			usage.InputTokens += textToken + audioToken
			usage.InputTokenDetails.TextTokens += textToken
			usage.InputTokenDetails.AudioTokens += audioToken
			out.addTo(&usage, info.UpstreamModelName)
		}
		// The period enters the total even if raising the reservation fails.
		m.local = dto.RealtimeUsage{}
		quota, err := preConsumeUsage(c, info, &usage, &m.total)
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
	usage := m.local
	m.local = dto.RealtimeUsage{}
	for _, out := range m.responses {
		out.addTo(&usage, info.UpstreamModelName)
	}
	m.responses = nil
	if usage.TotalTokens != 0 {
		_, _ = preConsumeUsage(c, info, &usage, &m.total)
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

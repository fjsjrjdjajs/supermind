package openai

import (
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/SuperMind/supermind/pkg/billingexpr"
	relaycommon "github.com/SuperMind/supermind/relay/common"
	"github.com/SuperMind/supermind/relaykit/dto"
	"github.com/SuperMind/supermind/tokenkit"

	"github.com/gin-gonic/gin"
	"github.com/gorilla/websocket"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// realtimeSocketPair starts a websocket server and dials it. It returns the
// server side and the dialing side of the connection.
func realtimeSocketPair(t *testing.T) (server, dialer *websocket.Conn) {
	t.Helper()
	accepted := make(chan *websocket.Conn, 1)
	upgrader := websocket.Upgrader{}
	httpServer := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		conn, err := upgrader.Upgrade(w, r, nil)
		if err != nil {
			return
		}
		accepted <- conn
	}))
	t.Cleanup(httpServer.Close)

	dialer, _, err := websocket.DefaultDialer.Dial("ws"+strings.TrimPrefix(httpServer.URL, "http"), nil)
	require.NoError(t, err)
	t.Cleanup(func() { _ = dialer.Close() })
	select {
	case server = <-accepted:
	case <-time.After(10 * time.Second):
		t.Fatal("the websocket server accepted nothing")
	}
	t.Cleanup(func() { _ = server.Close() })
	return server, dialer
}

// The session total is settled once both readers stopped: it holds the usage
// upstream reported and the usage counted from client events, and nothing
// upstream sends after the handler returned reaches the client or the total.
func TestOpenaiRealtimeHandlerSettlesAfterReadersStop(t *testing.T) {
	gatewayClient, client := realtimeSocketPair(t)
	upstream, gatewayTarget := realtimeSocketPair(t)

	const model = "gpt-4o-realtime-preview"
	const instructions = "Answer in one short sentence."
	c, _ := gin.CreateTestContext(httptest.NewRecorder())
	info := &relaycommon.RelayInfo{
		ClientWs:    gatewayClient,
		TargetWs:    gatewayTarget,
		ChannelMeta: &relaycommon.ChannelMeta{UpstreamModelName: model},
	}

	type result struct {
		usage *dto.RealtimeUsage
	}
	done := make(chan result, 1)
	go func() {
		apiErr, usage := OpenaiRealtimeHandler(c, info)
		assert.Nil(t, apiErr)
		done <- result{usage: usage}
	}()

	deadline := time.Now().Add(10 * time.Second)
	require.NoError(t, client.SetReadDeadline(deadline))
	require.NoError(t, upstream.SetReadDeadline(deadline))

	responseDone := `{"type":"response.done","response":{"usage":{"total_tokens":10,"input_tokens":4,"output_tokens":6}}}`
	require.NoError(t, upstream.WriteMessage(websocket.TextMessage, []byte(responseDone)))
	_, forwarded, err := client.ReadMessage()
	require.NoError(t, err)
	assert.JSONEq(t, responseDone, string(forwarded))

	sessionUpdate := `{"type":"session.update","session":{"instructions":"` + instructions + `"}}`
	require.NoError(t, client.WriteMessage(websocket.TextMessage, []byte(sessionUpdate)))
	_, relayed, err := upstream.ReadMessage()
	require.NoError(t, err)
	assert.JSONEq(t, sessionUpdate, string(relayed))

	// A client event that is not JSON ends the session.
	require.NoError(t, client.WriteMessage(websocket.TextMessage, []byte("not json")))
	var settled result
	select {
	case settled = <-done:
	case <-time.After(10 * time.Second):
		t.Fatal("the realtime handler did not return")
	}
	require.NotNil(t, settled.usage)
	instructionTokens := tokenkit.Count(model, instructions)
	require.Positive(t, instructionTokens)
	want := dto.RealtimeUsage{
		TotalTokens:       10 + instructionTokens,
		InputTokens:       4 + instructionTokens,
		OutputTokens:      6,
		InputTokenDetails: dto.InputTokenDetails{TextTokens: instructionTokens},
	}
	assert.Equal(t, want, *settled.usage)

	// The handler closed both sockets: a late upstream event reaches neither
	// the client nor the settled total.
	_ = upstream.WriteMessage(websocket.TextMessage, []byte(`{"type":"response.done","response":{"usage":{"total_tokens":100,"input_tokens":40,"output_tokens":60}}}`))
	_, late, err := client.ReadMessage()
	require.Error(t, err, "the client received %s after the session was settled", late)
	_, _, err = upstream.ReadMessage()
	require.Error(t, err)
	assert.Equal(t, want, *settled.usage)
}

// exhaustedBilling is a session whose wallet cannot cover any further reservation.
type exhaustedBilling struct{ reserveCalls int }

func (b *exhaustedBilling) Settle(int) error         { return nil }
func (b *exhaustedBilling) Refund(*gin.Context)      {}
func (b *exhaustedBilling) NeedsRefund() bool        { return false }
func (b *exhaustedBilling) GetPreConsumedQuota() int { return 0 }
func (b *exhaustedBilling) Reserve(int) error        { return nil }
func (b *exhaustedBilling) ReserveBeforeSubmit(int) error {
	b.reserveCalls++
	return errors.New("insufficient quota")
}

// A response.done whose reservation fails ends the session; its usage enters
// the settled total once, and finish does not add the same period again.
func TestRealtimeUsageMeterCountsFailedReservationOnce(t *testing.T) {
	const expr = `tier("default", p * 2 + c * 10)`
	reported := dto.RealtimeUsage{TotalTokens: 1000, InputTokens: 400, OutputTokens: 600}
	counted := dto.RealtimeUsage{TotalTokens: 500, OutputTokens: 500, OutputTokenDetails: dto.OutputTokenDetails{TextTokens: 500}}
	tests := []struct {
		name  string
		usage *dto.RealtimeUsage
		want  dto.RealtimeUsage
	}{
		// Upstream usage replaces the locally counted usage of the period.
		{name: "upstream usage", usage: &reported, want: reported},
		{name: "local usage", want: counted},
		// A total left out by the upstream is the sum of input and output, so
		// the session is not settled at zero.
		{name: "upstream usage without a total", usage: &dto.RealtimeUsage{InputTokens: 400, OutputTokens: 600}, want: reported},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			c, _ := gin.CreateTestContext(httptest.NewRecorder())
			billing := &exhaustedBilling{}
			info := &relaycommon.RelayInfo{
				ChannelMeta: &relaycommon.ChannelMeta{UpstreamModelName: "gpt-4o-realtime-preview"},
				Billing:     billing,
				TieredBillingSnapshot: &billingexpr.BillingSnapshot{
					BillingMode:  "tiered_expr",
					ExprString:   expr,
					ExprHash:     billingexpr.ExprHashString(expr),
					GroupRatio:   1,
					QuotaPerUnit: 500_000,
				},
			}
			meter := &realtimeUsageMeter{local: counted}
			event := dto.RealtimeEvent{Type: dto.RealtimeEventTypeResponseDone, Response: &dto.RealtimeResponse{Usage: tc.usage}}
			_, err := meter.serverEvent(c, info, &event)
			require.Error(t, err)
			require.Equal(t, 1, billing.reserveCalls)

			assert.Equal(t, tc.want, *meter.finish(c, info))
		})
	}
}

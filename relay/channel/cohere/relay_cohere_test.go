package cohere

import (
	"context"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"testing/iotest"
	"time"

	perfmetrics "github.com/SuperMind/supermind/pkg/perf_metrics"
	"github.com/SuperMind/supermind/relay/channel/cloudflare"
	relaycommon "github.com/SuperMind/supermind/relay/common"
	relayconstant "github.com/SuperMind/supermind/relay/constant"
	"github.com/SuperMind/supermind/relaykit/types"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// goneClientWriter is a response writer whose client has already disconnected.
type goneClientWriter struct {
	*httptest.ResponseRecorder
	gone chan bool
}

func (w *goneClientWriter) CloseNotify() <-chan bool { return w.gone }

// A client that disconnects mid-stream must not leave the upstream reader
// goroutine blocked on a channel nobody reads, holding the upstream body open.
func TestCohereStreamReleasesUpstreamWhenClientLeaves(t *testing.T) {
	gin.SetMode(gin.TestMode)
	writer := &goneClientWriter{ResponseRecorder: httptest.NewRecorder(), gone: make(chan bool)}
	close(writer.gone)
	c, _ := gin.CreateTestContext(writer)
	c.Request = httptest.NewRequest(http.MethodPost, "/v1/chat/completions", nil)
	upstreamBody, upstream := io.Pipe()
	t.Cleanup(func() { _ = upstream.Close() })

	info := &relaycommon.RelayInfo{ChannelMeta: &relaycommon.ChannelMeta{UpstreamModelName: "command-r"}, IsStream: true}
	_, apiErr := cohereStreamHandler(c, info, &http.Response{StatusCode: http.StatusOK, Body: upstreamBody})
	require.Nil(t, apiErr)
	assert.Equal(t, perfmetrics.OutcomeIgnored, perfmetrics.ClassifyRelayOutcome(c.Request.Context(), info, apiErr))

	// The upstream keeps streaming after the handler returned. Once the
	// handler is gone its body must be closed, so the writes fail instead of
	// blocking on a reader that waits for the handler forever.
	written := make(chan error, 1)
	go func() {
		for range 3 {
			if _, err := io.WriteString(upstream, `{"text":"more","is_finished":false}`+"\n"); err != nil {
				written <- err
				return
			}
		}
		written <- nil
	}()
	select {
	case err := <-written:
		require.ErrorIs(t, err, io.ErrClosedPipe)
	case <-time.After(5 * time.Second):
		t.Fatal("the upstream body is still held by a blocked stream reader")
	}
}

func TestUpstreamScannerHealth(t *testing.T) {
	const coherePartial = `{"text":"partial"}` + "\n"
	const cfPartial = `data: {"choices":[{"delta":{"content":"partial"}}]}` + "\n"
	for _, tc := range []struct {
		name    string
		body    string
		readErr error
		handler func(*gin.Context, *http.Response, *relaycommon.RelayInfo) (any, *types.SuperMindError)
		want    perfmetrics.Outcome
	}{
		{"cohere read error", coherePartial, io.ErrUnexpectedEOF, (&Adaptor{}).DoResponse, perfmetrics.OutcomeFailure},
		{"cf read error", cfPartial, io.ErrUnexpectedEOF, (&cloudflare.Adaptor{}).DoResponse, perfmetrics.OutcomeFailure},
		{"cohere truncated at EOF", coherePartial, nil, (&Adaptor{}).DoResponse, perfmetrics.OutcomeFailure},
		{"cf truncated at EOF", cfPartial, nil, (&cloudflare.Adaptor{}).DoResponse, perfmetrics.OutcomeFailure},
		{"cohere finished at EOF", coherePartial + `{"is_finished":true,"finish_reason":"COMPLETE"}` + "\n", nil, (&Adaptor{}).DoResponse, perfmetrics.OutcomeSuccess},
		{"cohere stream end without legacy flag", coherePartial + `{"event_type":"stream-end","finish_reason":"COMPLETE","response":{"text":"partial"}}` + "\n", nil, (&Adaptor{}).DoResponse, perfmetrics.OutcomeSuccess},
		{"cohere requested limit", coherePartial + `{"event_type":"stream-end","finish_reason":"MAX_TOKENS"}` + "\n", nil, (&Adaptor{}).DoResponse, perfmetrics.OutcomeSuccess},
		{"cohere failed terminal", coherePartial + `{"is_finished":true,"finish_reason":"ERROR"}` + "\n", nil, (&Adaptor{}).DoResponse, perfmetrics.OutcomeFailure},
		{"cohere filtered terminal", coherePartial + `{"event_type":"stream-end","finish_reason":"ERROR_TOXIC"}` + "\n", nil, (&Adaptor{}).DoResponse, perfmetrics.OutcomeIgnored},
		{"cf finished at EOF", cfPartial + `data: {"choices":[{"finish_reason":"stop"}]}` + "\n", nil, (&cloudflare.Adaptor{}).DoResponse, perfmetrics.OutcomeSuccess},
		{"cf filtered", cfPartial + `data: {"choices":[{"finish_reason":"content_filter"}]}` + "\ndata: [DONE]\n", nil, (&cloudflare.Adaptor{}).DoResponse, perfmetrics.OutcomeIgnored},
		{"cf error before done", cfPartial + `data: {"error":{"type":"server_error"}}` + "\ndata: [DONE]\n", nil, (&cloudflare.Adaptor{}).DoResponse, perfmetrics.OutcomeFailure},
		{"cf validation error", cfPartial + `data: {"error":{"type":"invalid_request_error"}}` + "\ndata: [DONE]\n", nil, (&cloudflare.Adaptor{}).DoResponse, perfmetrics.OutcomeIgnored},
		{"cf done", cfPartial + "data: [DONE]\n", nil, (&cloudflare.Adaptor{}).DoResponse, perfmetrics.OutcomeSuccess},
	} {
		t.Run(tc.name, func(t *testing.T) {
			writer := &goneClientWriter{ResponseRecorder: httptest.NewRecorder(), gone: make(chan bool)}
			c, _ := gin.CreateTestContext(writer)
			c.Request = httptest.NewRequest(http.MethodPost, "/v1/chat/completions", nil)
			info := &relaycommon.RelayInfo{ChannelMeta: &relaycommon.ChannelMeta{UpstreamModelName: "test"}, IsStream: true, RelayMode: relayconstant.RelayModeChatCompletions}
			var body io.Reader = strings.NewReader(tc.body)
			if tc.readErr != nil {
				body = io.MultiReader(body, iotest.ErrReader(tc.readErr))
			}
			usage, apiErr := tc.handler(c, &http.Response{StatusCode: 200, Body: io.NopCloser(body)}, info)
			require.Nil(t, apiErr)
			require.NotNil(t, usage)
			assert.Contains(t, writer.Body.String(), "partial")
			assert.Contains(t, writer.Body.String(), "[DONE]")
			assert.Equal(t, tc.want, perfmetrics.ClassifyRelayOutcome(c.Request.Context(), info, apiErr))
			cancelled, cancel := context.WithCancel(c.Request.Context())
			cancel()
			wantAfterCancel := tc.want
			if tc.want == perfmetrics.OutcomeFailure {
				wantAfterCancel = perfmetrics.OutcomeIgnored
			}
			assert.Equal(t, wantAfterCancel, perfmetrics.ClassifyRelayOutcome(cancelled, info, apiErr))
		})
	}
}

func TestUpstreamNonStreamHealth(t *testing.T) {
	for _, tc := range []struct {
		name, body string
		handler    func(*gin.Context, *http.Response, *relaycommon.RelayInfo) (any, *types.SuperMindError)
		want       perfmetrics.Outcome
	}{
		{"cohere timeout", `{"finish_reason":"TIMEOUT","text":"partial"}`, (&Adaptor{}).DoResponse, perfmetrics.OutcomeFailure},
		{"cohere canceled", `{"finish_reason":"USER_CANCEL","text":"partial"}`, (&Adaptor{}).DoResponse, perfmetrics.OutcomeIgnored},
		{"cohere filtered", `{"finish_reason":"ERROR_TOXIC","text":"partial"}`, (&Adaptor{}).DoResponse, perfmetrics.OutcomeIgnored},
		{"cf failure", `{"choices":[{"message":{"content":"partial"}}],"error":{"type":"server_error","message":"fixture message"}}`, (&cloudflare.Adaptor{}).DoResponse, perfmetrics.OutcomeFailure},
		{"cf filtered", `{"choices":[{"message":{"content":"partial"},"finish_reason":"content_filter"}]}`, (&cloudflare.Adaptor{}).DoResponse, perfmetrics.OutcomeIgnored},
	} {
		t.Run(tc.name, func(t *testing.T) {
			writer := httptest.NewRecorder()
			c, _ := gin.CreateTestContext(writer)
			c.Request = httptest.NewRequest(http.MethodPost, "/v1/chat/completions", nil)
			info := &relaycommon.RelayInfo{ChannelMeta: &relaycommon.ChannelMeta{UpstreamModelName: "test"}, RelayMode: relayconstant.RelayModeChatCompletions}
			usage, apiErr := tc.handler(c, &http.Response{StatusCode: http.StatusOK, Body: io.NopCloser(strings.NewReader(tc.body))}, info)
			require.Nil(t, apiErr)
			require.NotNil(t, usage)
			assert.NotContains(t, writer.Body.String(), "fixture message")
			assert.Contains(t, writer.Body.String(), "partial")
			assert.Equal(t, tc.want, perfmetrics.ClassifyRelayOutcome(c.Request.Context(), info, apiErr))
		})
	}
}

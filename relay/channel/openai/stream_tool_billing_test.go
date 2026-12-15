package openai

import (
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"testing/iotest"
	"time"

	"github.com/SuperMind/supermind/common"
	"github.com/SuperMind/supermind/constant"
	relaycommon "github.com/SuperMind/supermind/relay/common"
	relayconstant "github.com/SuperMind/supermind/relay/constant"
	"github.com/SuperMind/supermind/relaykit/dto"
	"github.com/SuperMind/supermind/relaykit/types"
	"github.com/SuperMind/supermind/service"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestObserveStreamChoicesDedupesFunctionCallNames(t *testing.T) {
	info := &relaycommon.RelayInfo{StreamStatus: relaycommon.NewStreamStatus()}
	observations := chatStreamObservations{seen: make(map[string]struct{})}

	chunks := []string{
		`{"choices":[{"index":0,"delta":{"tool_calls":[{"index":0,"id":"c1","type":"function","function":{"name":"get_weather","arguments":""}}]}}]}`,
		`{"choices":[{"index":0,"delta":{"tool_calls":[{"index":0,"function":{"arguments":"{\"q\":"}}]}}]}`,
		`{"choices":[{"index":0,"delta":{"tool_calls":[{"index":0,"function":{"arguments":"\"x\"}"}}]}}]}`,
		`{"choices":[{"index":0,"delta":{"tool_calls":[{"index":1,"id":"c2","type":"function","function":{"name":"get_time","arguments":""}}]}}]}`,
		`{"choices":[{"index":0,"delta":{"tool_calls":[{"index":1,"function":{"arguments":"{}"}}]}}]}`,
	}
	for _, chunk := range chunks {
		observations.observeStreamChoices(info, chunk)
	}

	require.Len(t, observations.names, 2)
	assert.Equal(t, []string{"get_weather", "get_time"}, observations.names)
	assert.Empty(t, info.StreamStatus.ResponseOutcome(), "tool call deltas carry no finish reason")

	observations.observeStreamChoices(info, `{"choices":[{"index":0,"delta":{},"finish_reason":"tool_calls"}]}`)
	assert.Equal(t, "completed", info.StreamStatus.ResponseOutcome())
	assert.False(t, info.PerformanceBusinessRejection)

	filtered := &relaycommon.RelayInfo{StreamStatus: relaycommon.NewStreamStatus()}
	observations.observeStreamChoices(filtered, `{"choices":[{"index":0,"delta":{},"finish_reason":"content_filter"}]}`)
	assert.True(t, filtered.PerformanceBusinessRejection)
}

func TestChatStreamInterruptedBeforeTerminal(t *testing.T) {
	const partial = `data: {"choices":[{"index":0,"delta":{"content":"partial"}}]}` + "\n\n"
	const done = "data: [DONE]\n\n"
	const finish = `data: {"choices":[{"index":0,"delta":{},"finish_reason":"stop"}]}` + "\n\n"
	const upstreamError = `data: {"error":{"message":"provider failed","type":"server_error"}}` + "\n\n"
	const incompatibleError = `data: {"created":"unknown","error":{"message":"provider failed"}}` + "\n\n"
	const truncated = `data: {"choices":[{"index":` + "\n\n"
	const errorUsage = `data: {"error":{"message":"provider failed"},"usage":{"prompt_tokens":7,"completion_tokens":9,"total_tokens":16}}` + "\n\n"
	const second = `data: {"choices":[{"index":1,"delta":{},"finish_reason":"stop"}]}` + "\n\n"
	for _, tc := range []struct {
		name, tail                       string
		broken, failed, force, hideUsage bool
		choices                          int
		rawError                         bool
	}{
		{name: "unexpected EOF", broken: true, failed: true},
		{name: "clean EOF but missing terminal", failed: true},
		{name: "upstream error before last chunk", tail: upstreamError + partial, failed: true, rawError: true},
		{name: "reformatted provider error", tail: upstreamError + done, failed: true, force: true},
		{name: "filtered error with usage", tail: errorUsage, hideUsage: true, failed: true},
		{name: "broken JSON tail", tail: `data: {"choices":[{"index":`, broken: true, failed: true},
		{name: "invalid tail before done", tail: truncated + done, failed: true},
		{name: "raw error then invalid tail", tail: upstreamError + truncated + done, failed: true, rawError: true},
		{name: "raw error despite unexpected created type", tail: incompatibleError + done, failed: true, rawError: true},
		{name: "reformatted error despite unexpected created type", tail: incompatibleError + done, failed: true, force: true},
		{name: "one index finished twice", tail: finish + finish, choices: 2, failed: true},
		{name: "both indices finished", tail: second + finish, choices: 2},
		{name: "finish then EOF", tail: finish},
		{name: "explicit done", tail: done},
	} {
		t.Run(tc.name, func(t *testing.T) {
			var body io.Reader = strings.NewReader(partial + tc.tail)
			if tc.broken {
				body = io.MultiReader(body, iotest.ErrReader(io.ErrUnexpectedEOF))
			}
			w := httptest.NewRecorder()
			c, _ := gin.CreateTestContext(w)
			c.Request = httptest.NewRequest(http.MethodPost, "/v1/chat/completions", nil)
			info := &relaycommon.RelayInfo{
				OriginModelName: "gpt-4o", IsStream: true, DisablePing: true, StartTime: time.Now(),
				RelayFormat: types.RelayFormatOpenAI, RelayMode: relayconstant.RelayModeChatCompletions,
				ChannelMeta: &relaycommon.ChannelMeta{UpstreamModelName: "gpt-4o"},
			}
			info.ChannelSetting.ForceFormat = tc.force
			info.ShouldIncludeUsage = !tc.hideUsage
			if tc.choices > 0 {
				info.Request = &dto.GeneralOpenAIRequest{N: &tc.choices}
			}
			info.SetEstimatePromptTokens(7)
			usage, apiErr := OaiStreamHandler(c, info, &http.Response{StatusCode: 200, Body: io.NopCloser(body), Header: http.Header{"Content-Type": {"text/event-stream"}}})
			require.Nil(t, apiErr)
			require.NotNil(t, usage)
			assert.Equal(t, 7, usage.PromptTokens)
			assert.Positive(t, usage.CompletionTokens)
			status, ok := common.GetContextKeyType[*relaycommon.StreamStatus](c, constant.ContextKeyResponseStreamStatus)
			assert.True(t, ok)
			assert.Equal(t, tc.failed, status.ResponseFailed())
			output := w.Body.String()
			assert.Contains(t, output, "partial")
			for line := range strings.SplitSeq(output, "\n") {
				if payload, ok := strings.CutPrefix(line, "data: "); ok && payload != "[DONE]" {
					var chunk map[string]any
					require.NoError(t, common.UnmarshalJsonStr(payload, &chunk))
				}
			}
			if tc.hideUsage {
				assert.Equal(t, 9, usage.CompletionTokens)
				assert.NotContains(t, output, `"usage":`)
			}
			assert.Equal(t, 1, strings.Count(output, "[DONE]"))
			assert.True(t, strings.HasSuffix(strings.TrimSpace(output), "[DONE]"))
			log := service.GenerateTextOtherInfo(c, info, 0).Snapshot()["stream_status"].(map[string]any)
			assert.Equal(t, tc.failed, log["status"] == "error")
			if tc.failed {
				assert.Equal(t, 1, strings.Count(output, `"error":`))
				if tc.rawError {
					assert.Contains(t, output, "provider failed")
				} else {
					assert.Contains(t, output, "stream_interrupted")
					assert.NotContains(t, output, "unexpected EOF")
					assert.NotContains(t, output, "provider failed")
					if !tc.hideUsage {
						assert.Contains(t, output, `"usage":`)
						assert.Less(t, strings.Index(output, `"usage":`), strings.Index(output, "stream_interrupted"))
					}
				}
			} else {
				assert.NotContains(t, output, `"error":`)
			}
		})
	}
}

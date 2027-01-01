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
	perfmetrics "github.com/SuperMind/supermind/pkg/perf_metrics"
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
	const policyError = `data: {"error":{"message":"provider failed","type":"invalid_request_error","code":"context_length_exceeded"}}` + "\n\n"
	const validationError = `data: {"error":{"message":"provider failed","type":"invalid_request_error"}}` + "\n\n"
	const keyError = `data: {"error":{"message":"provider failed","type":"invalid_request_error","code":"invalid_api_key"}}` + "\n\n"
	const incompatibleError = `data: {"created":"unknown","error":{"message":"provider failed"}}` + "\n\n"
	const truncated = `data: {"choices":[{"index":` + "\n\n"
	const continued = `data: {"choices":[{"index":0,"delta":{"content":"continued"}}]}` + "\n\n"
	const reasoning = `data: {"choices":[{"index":0,"delta":{"reasoning_content":"thinking"}}]}` + "\n\n"
	const usageFrame = `data: {"choices":[],"usage":{"prompt_tokens":7,"completion_tokens":9,"total_tokens":16}}` + "\n\n"
	const toolUsage = `data: {"choices":[{"index":0,"delta":{"tool_calls":[{"index":0,"id":"c1","type":"function","function":{"name":"get_weather","arguments":"{}"}}]},"finish_reason":"tool_calls"}],"usage":{"prompt_tokens":7,"completion_tokens":9,"total_tokens":16}}` + "\n\n"
	const partialCount = `data: {"choices":[],"usage":{"prompt_tokens":13,"total_tokens":13}}` + "\n\n"
	const promptOnly = `data: {"choices":[],"usage":{"prompt_tokens":7}}` + "\n\n"
	const extension = `data: {"vendor":{"custom":"extension"}}` + "\n\n"
	const errorUsage = `data: {"error":{"message":"provider failed"},"usage":{"prompt_tokens":7,"completion_tokens":9,"total_tokens":16}}` + "\n\n"
	const second = `data: {"choices":[{"index":1,"delta":{},"finish_reason":"stop"}]}` + "\n\n"
	for _, tc := range []struct {
		name, tail                       string
		broken, failed, force, hideUsage bool
		choices                          int
		rawError, thinking               bool
	}{
		{name: "unexpected EOF", broken: true, failed: true},
		{name: "clean EOF but missing terminal", failed: true},
		{name: "upstream error before last chunk", tail: upstreamError + continued, failed: true, rawError: true},
		{name: "provider policy refusal", tail: policyError + done, failed: true, rawError: true},
		{name: "validation error without a code", tail: validationError + done, failed: true, rawError: true},
		{name: "reformatted validation error", tail: validationError + done, failed: true, force: true},
		{name: "reformatted policy refusal", tail: policyError + done, failed: true, force: true},
		{name: "provider credentials mislabeled invalid request", tail: keyError + done, failed: true, rawError: true},
		{name: "reformatted provider error", tail: upstreamError + done, failed: true, force: true},
		{name: "filtered error with usage", tail: errorUsage, hideUsage: true, failed: true},
		{name: "broken JSON tail", tail: `data: {"choices":[{"index":`, broken: true, failed: true},
		{name: "invalid tail before done", tail: truncated + done, failed: true},
		{name: "invalid middle before stop", tail: truncated + continued + finish + done, failed: true},
		{name: "reformatted invalid middle with usage", tail: truncated + continued + finish + usageFrame + done, force: true, failed: true},
		{name: "invalid while thinking then EOF", tail: reasoning + truncated + continued + finish, thinking: true, failed: true},
		{name: "invalid after stop before hidden usage", tail: finish + truncated + usageFrame + done, hideUsage: true, failed: true},
		{name: "repeated invalid after usage", tail: usageFrame + truncated + truncated + done, failed: true},
		{name: "partial usage before invalid tail still estimates output", tail: promptOnly + truncated + done, failed: true},
		{name: "partial usage after invalid still estimates output", tail: truncated + promptOnly + done, failed: true},
		{name: "preserve penultimate prompt before broken event", tail: partialCount + truncated + finish + done, failed: true},
		{name: "known prompt after invalid retains its exact size", tail: truncated + partialCount + done, failed: true},
		{name: "complete usage survives incomplete update", tail: usageFrame + truncated + promptOnly + done, failed: true},
		{name: "tool with filtered usage before broken tail", tail: toolUsage + truncated + done, hideUsage: true, failed: true},
		{name: "reformatted tool with filtered usage before broken tail", tail: toolUsage + truncated + done, hideUsage: true, force: true, failed: true},
		{name: "valid tool with filtered usage", tail: toolUsage + done, hideUsage: true},
		{name: "invalid before raw error", tail: truncated + upstreamError + done, failed: true, rawError: true},
		{name: "invalid after provider error", tail: upstreamError + truncated + finish + done, failed: true, rawError: true},
		{name: "reformatted error and invalid", tail: upstreamError + truncated + finish + done, force: true, failed: true},
		{name: "provider extension", tail: extension + continued + finish + done},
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
			info.ChannelSetting.ThinkingToContent = tc.thinking
			info.IsFirstThinkingContent = tc.thinking
			info.ShouldIncludeUsage = !tc.hideUsage
			if tc.choices > 0 {
				info.Request = &dto.GeneralOpenAIRequest{N: &tc.choices}
			}
			info.SetEstimatePromptTokens(7)
			usage, apiErr := OaiStreamHandler(c, info, &http.Response{StatusCode: 200, Body: io.NopCloser(body), Header: http.Header{"Content-Type": {"text/event-stream"}}})
			require.Nil(t, apiErr)
			require.NotNil(t, usage)
			if strings.Contains(tc.tail, partialCount) {
				assert.Equal(t, 13, usage.PromptTokens)
				assert.Equal(t, 13+usage.CompletionTokens, usage.TotalTokens)
			} else {
				assert.Equal(t, 7, usage.PromptTokens)
			}
			assert.Positive(t, usage.CompletionTokens)
			status, ok := common.GetContextKeyType[*relaycommon.StreamStatus](c, constant.ContextKeyResponseStreamStatus)
			assert.True(t, ok)
			assert.Equal(t, tc.failed, status.ResponseFailed())
			if tc.failed {
				outcome := perfmetrics.OutcomeFailure
				if strings.Contains(tc.tail, policyError) || strings.Contains(tc.tail, validationError) {
					outcome = perfmetrics.OutcomeIgnored
				}
				assert.Equal(t, outcome, perfmetrics.ClassifyRelayOutcome(c.Request.Context(), info, apiErr))
			}
			output := w.Body.String()
			assert.Equal(t, 1, strings.Count(output, "partial"))
			if strings.Contains(tc.tail, promptOnly) || strings.HasSuffix(tc.tail, partialCount+done) {
				assert.Equal(t, 1, strings.Count(output, `"prompt_tokens"`))
				assert.Contains(t, output, `"completion_tokens"`)
			}
			if strings.Contains(tc.tail, continued) {
				assert.Equal(t, 1, strings.Count(output, "continued"))
			}
			if tc.thinking {
				assert.Contains(t, output, "thinking")
				assert.NotContains(t, output, "reasoning_content")
			}
			if strings.Contains(tc.tail, extension) {
				assert.Contains(t, output, extension)
			}
			if strings.Contains(tc.tail, usageFrame) {
				assert.Equal(t, 9, usage.CompletionTokens)
				assert.Equal(t, 16, usage.TotalTokens)
				if !tc.hideUsage {
					assert.Equal(t, 1, strings.Count(output, `"completion_tokens":9`))
				}
			}
			for line := range strings.SplitSeq(output, "\n") {
				if payload, ok := strings.CutPrefix(line, "data: "); ok && payload != "[DONE]" {
					var chunk map[string]any
					require.NoError(t, common.UnmarshalJsonStr(payload, &chunk))
				}
			}
			if tc.hideUsage {
				assert.Equal(t, 9, usage.CompletionTokens)
				if strings.Contains(tc.tail, toolUsage) {
					assert.Equal(t, 1, strings.Count(output, "get_weather"))
					assert.Contains(t, output, `"finish_reason":"tool_calls"`)
					assert.NotContains(t, output, `"completion_tokens"`)
				} else {
					assert.NotContains(t, output, `"usage":`)
				}
			}
			assert.Equal(t, 1, strings.Count(output, "[DONE]"))
			assert.True(t, strings.HasSuffix(strings.TrimSpace(output), "[DONE]"))
			log := service.GenerateTextOtherInfo(c, info, 0).Snapshot()["stream_status"].(map[string]any)
			assert.Equal(t, tc.failed, log["status"] == "error")
			if tc.failed {
				assert.Equal(t, "failed", log["response_status"])
				assert.Equal(t, 1, strings.Count(output, `"error":`))
				if tc.rawError {
					assert.Contains(t, output, "provider failed")
				} else {
					assert.Contains(t, output, "stream_interrupted")
					assert.Less(t, strings.Index(output, "stream_interrupted"), strings.Index(output, "[DONE]"))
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

func TestChatStreamMalformedFirstEvent(t *testing.T) {
	const broken = "data: {\"choices\":[\n\n"
	const content = `data: {"choices":[{"delta":{"content":"answer"},"finish_reason":"stop"}]}` + "\n\n"
	for _, tail := range []string{"", content} {
		c, recorder, resp, info := newResponsesChatTestContext(t, broken+tail+"data: [DONE]\n\n", true)
		info.RelayMode = relayconstant.RelayModeChatCompletions
		_, err := OaiStreamHandler(c, info, resp)
		require.Nil(t, err)
		output := recorder.Body.String()
		assert.NotContains(t, output, broken)
		assert.Equal(t, tail != "", strings.Contains(output, "answer"))
		assert.Equal(t, 1, strings.Count(output, "stream_interrupted"))
		assert.True(t, strings.HasSuffix(output, "data: [DONE]\n\n"))
		assert.True(t, info.StreamStatus.ResponseFailed())
	}
}

func TestChatStreamDisconnectAfterMalformedEvent(t *testing.T) {
	const content = `data: {"choices":[{"delta":{"content":"partial"}}]}` + "\n\n"
	c, recorder, resp, info := newDisconnectingImageStream(t, content+"data: {\n\n"+content, "partial")
	c.Request.URL.Path = "/v1/chat/completions"
	info.RelayMode = relayconstant.RelayModeChatCompletions
	info.RelayFormat = types.RelayFormatOpenAI
	info.DisablePing = true
	_, err := OaiStreamHandler(c, info, resp)
	require.Nil(t, err)
	assert.Equal(t, relaycommon.StreamEndReasonClientGone, info.StreamStatus.EndReason)
	assert.False(t, info.StreamStatus.ResponseFailed())
	assert.Equal(t, content, recorder.Body.String())
}

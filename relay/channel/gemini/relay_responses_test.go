package gemini

import (
	"bytes"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/SuperMind/supermind/common"
	"github.com/SuperMind/supermind/constant"
	perfmetrics "github.com/SuperMind/supermind/pkg/perf_metrics"
	relaycommon "github.com/SuperMind/supermind/relay/common"
	relayconstant "github.com/SuperMind/supermind/relay/constant"
	"github.com/SuperMind/supermind/relaykit/dto"
	"github.com/SuperMind/supermind/relaykit/types"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func init() {
	gin.SetMode(gin.TestMode)
}

func TestGeminiNonStreamHealth(t *testing.T) {
	const filtered = `{"candidates":[{"content":{"role":"model","parts":[]},"finishReason":"SAFETY"}]}`
	for _, tc := range []struct {
		name       string
		mode       int
		format     types.RelayFormat
		body       string
		httpStatus int
		outcome    perfmetrics.Outcome
	}{
		{"empty chat emits 500", relayconstant.RelayModeChatCompletions, types.RelayFormatOpenAI, `{"candidates":[]}`, 500, perfmetrics.OutcomeFailure},
		{"empty native", relayconstant.RelayModeGemini, types.RelayFormatGemini, `{"candidates":[]}`, 200, perfmetrics.OutcomeFailure},
		{"filtered chat", relayconstant.RelayModeChatCompletions, types.RelayFormatOpenAI, filtered, 200, perfmetrics.OutcomeIgnored},
		{"filtered native", relayconstant.RelayModeGemini, types.RelayFormatGemini, filtered, 200, perfmetrics.OutcomeIgnored},
		{"filtered responses", relayconstant.RelayModeResponses, types.RelayFormatOpenAIResponses, filtered, 200, perfmetrics.OutcomeIgnored},
	} {
		t.Run(tc.name, func(t *testing.T) {
			recorder := httptest.NewRecorder()
			c, _ := gin.CreateTestContext(recorder)
			c.Request = httptest.NewRequest(http.MethodPost, "/", nil)
			info := newGeminiResponsesRelayInfo(false)
			info.RelayMode, info.RelayFormat = tc.mode, tc.format
			usage, apiErr := (&Adaptor{}).DoResponse(c, &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(tc.body))}, info)
			require.Nil(t, apiErr)
			require.NotNil(t, usage)
			assert.Equal(t, tc.httpStatus, recorder.Code)
			assert.Equal(t, tc.outcome, perfmetrics.ClassifyRelayOutcome(c.Request.Context(), info, apiErr))
		})
	}
}

func TestGeminiCandidateFinishHealth(t *testing.T) {
	for _, tc := range []struct {
		name string
		body string
		want perfmetrics.Outcome
	}{
		{"malformed tool", `{"candidates":[{"finishReason":"MALFORMED_FUNCTION_CALL"}]}`, perfmetrics.OutcomeFailure},
		{"malformed response", `{"candidates":[{"finishReason":"MALFORMED_RESPONSE"}]}`, perfmetrics.OutcomeFailure},
		{"unsupported language", `{"candidates":[{"finishReason":"LANGUAGE"}]}`, perfmetrics.OutcomeIgnored},
		{"other filtered finish", `{"candidates":[{"finishReason":"OTHER"}]}`, perfmetrics.OutcomeIgnored},
		{"output length limit", `{"candidates":[{"finishReason":"MAX_TOKENS","content":{"parts":[{"text":"short"}]}}]}`, perfmetrics.OutcomeSuccess},
		{"all filtered", `{"candidates":[{"finishReason":"SAFETY"}]}`, perfmetrics.OutcomeIgnored},
		{"one usable candidate", `{"candidates":[{"finishReason":"SAFETY"},{"finishReason":"STOP","content":{"parts":[{"text":"answer"}]}}]}`, perfmetrics.OutcomeSuccess},
	} {
		for _, stream := range []bool{false, true} {
			mode := "json"
			body := tc.body
			if stream {
				mode = "stream"
				body = "data: " + tc.body + "\n\n"
			}
			t.Run(tc.name+"/"+mode, func(t *testing.T) {
				recorder := httptest.NewRecorder()
				c, _ := gin.CreateTestContext(recorder)
				c.Request = httptest.NewRequest(http.MethodPost, "/", nil)
				info := newGeminiResponsesRelayInfo(stream)
				info.RelayMode, info.RelayFormat = relayconstant.RelayModeGemini, types.RelayFormatGemini
				usage, apiErr := (&Adaptor{}).DoResponse(c, &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(body))}, info)
				require.Nil(t, apiErr)
				require.NotNil(t, usage)
				assert.Contains(t, recorder.Body.String(), tc.body)
				assert.Equal(t, tc.want, perfmetrics.ClassifyRelayOutcome(c.Request.Context(), info, apiErr))
			})
		}
	}
}

func TestGeminiResponsesHandlerReturnsOpenAIResponsesJSON(t *testing.T) {
	recorder := httptest.NewRecorder()
	c, _ := gin.CreateTestContext(recorder)
	c.Request = httptest.NewRequest(http.MethodPost, "/v1/responses", nil)
	c.Set(common.RequestIdKey, "gemini-responses-test")

	info := newGeminiResponsesRelayInfo(false)
	payload := dto.GeminiChatResponse{
		Candidates: []dto.GeminiChatCandidate{
			{
				Content: dto.GeminiChatContent{
					Role: "model",
					Parts: []dto.GeminiPart{
						{Text: "hello"},
					},
				},
			},
		},
		UsageMetadata: dto.GeminiUsageMetadata{
			PromptTokenCount:     2,
			CandidatesTokenCount: 3,
			TotalTokenCount:      5,
		},
	}
	body, err := common.Marshal(payload)
	require.NoError(t, err)

	usage, newAPIError := GeminiResponsesHandler(c, info, &http.Response{
		Body: io.NopCloser(bytes.NewReader(body)),
	})
	require.Nil(t, newAPIError)
	require.NotNil(t, usage)
	assert.Equal(t, 2, usage.PromptTokens)
	assert.Equal(t, 3, usage.CompletionTokens)

	got := recorder.Body.String()
	assert.Contains(t, got, `"object":"response"`)
	assert.Contains(t, got, `"status":"completed"`)
	assert.Contains(t, got, `"type":"output_text"`)
	assert.Contains(t, got, `"text":"hello"`)
	assert.Contains(t, got, `"input_tokens":2`)
	assert.Contains(t, got, `"output_tokens":3`)
	assert.NotContains(t, got, `"choices"`)
	assert.NotContains(t, got, `"candidates"`)
}

func TestGeminiResponsesHandlerClosesBodyOnReadError(t *testing.T) {
	recorder := httptest.NewRecorder()
	c, _ := gin.CreateTestContext(recorder)
	c.Request = httptest.NewRequest(http.MethodPost, "/v1/responses", nil)
	c.Set(common.RequestIdKey, "gemini-responses-read-error-test")

	body := &failingReadCloser{}
	usage, newAPIError := GeminiResponsesHandler(c, newGeminiResponsesRelayInfo(false), &http.Response{Body: body})

	require.Nil(t, usage)
	require.NotNil(t, newAPIError)
	assert.True(t, body.closed)
}

func TestGeminiResponsesStreamHandlerReturnsOpenAIResponsesSSE(t *testing.T) {
	recorder := httptest.NewRecorder()
	c, _ := gin.CreateTestContext(recorder)
	c.Request = httptest.NewRequest(http.MethodPost, "/v1/responses", nil)
	c.Set(common.RequestIdKey, "gemini-responses-stream-test")

	oldStreamingTimeout := constant.StreamingTimeout
	constant.StreamingTimeout = 300
	t.Cleanup(func() { constant.StreamingTimeout = oldStreamingTimeout })

	info := newGeminiResponsesRelayInfo(true)
	first := dto.GeminiChatResponse{
		Candidates: []dto.GeminiChatCandidate{
			{
				Content: dto.GeminiChatContent{
					Role: "model",
					Parts: []dto.GeminiPart{
						{Text: "hello"},
					},
				},
			},
		},
		UsageMetadata: dto.GeminiUsageMetadata{
			PromptTokenCount:     2,
			CandidatesTokenCount: 3,
			TotalTokenCount:      5,
		},
	}
	stop := "STOP"
	final := dto.GeminiChatResponse{
		Candidates: []dto.GeminiChatCandidate{
			{
				FinishReason: &stop,
				Content: dto.GeminiChatContent{
					Role:  "model",
					Parts: []dto.GeminiPart{{Text: ""}},
				},
			},
		},
		UsageMetadata: dto.GeminiUsageMetadata{
			PromptTokenCount:     2,
			CandidatesTokenCount: 3,
			TotalTokenCount:      5,
		},
	}
	firstData, err := common.Marshal(first)
	require.NoError(t, err)
	finalData, err := common.Marshal(final)
	require.NoError(t, err)
	streamBody := strings.Join([]string{
		"data: " + string(firstData),
		"",
		"data: " + string(finalData),
		"",
		"data: [DONE]",
		"",
	}, "\n")

	usage, newAPIError := GeminiResponsesStreamHandler(c, info, &http.Response{
		Body: io.NopCloser(strings.NewReader(streamBody)),
	})
	require.Nil(t, newAPIError)
	require.NotNil(t, usage)
	assert.Equal(t, 5, usage.TotalTokens)

	got := recorder.Body.String()
	assert.Equal(t, "text/event-stream", recorder.Header().Get("Content-Type"))
	assert.Contains(t, got, `event: response.created`)
	assert.Contains(t, got, `event: response.output_text.delta`)
	assert.Contains(t, got, `"delta":"hello"`)
	assert.Contains(t, got, `event: response.completed`)
	assert.Contains(t, got, `"input_tokens":2`)
	assert.Contains(t, got, `"output_tokens":3`)
	assert.NotContains(t, got, `"choices"`)
	assert.NotContains(t, got, `"candidates"`)
	requireOrderedGeminiResponsesSubstrings(t, got,
		`event: response.created`,
		`event: response.output_item.added`,
		`event: response.output_text.delta`,
		`event: response.output_text.done`,
		`event: response.completed`,
	)
}

func newGeminiResponsesRelayInfo(isStream bool) *relaycommon.RelayInfo {
	return &relaycommon.RelayInfo{
		IsStream:        isStream,
		RelayMode:       relayconstant.RelayModeResponses,
		RelayFormat:     types.RelayFormatOpenAIResponses,
		RequestURLPath:  "/v1/responses",
		DisablePing:     true,
		OriginModelName: "gemini-test",
		ChannelMeta: &relaycommon.ChannelMeta{
			UpstreamModelName: "gemini-test",
		},
	}
}

type failingReadCloser struct {
	closed bool
}

func (r *failingReadCloser) Read([]byte) (int, error) {
	return 0, errors.New("read failed")
}

func (r *failingReadCloser) Close() error {
	r.closed = true
	return nil
}

func requireOrderedGeminiResponsesSubstrings(t *testing.T, s string, parts ...string) {
	t.Helper()
	offset := 0
	for _, part := range parts {
		idx := strings.Index(s[offset:], part)
		require.NotEqualf(t, -1, idx, "missing %q after byte offset %d", part, offset)
		offset += idx + len(part)
	}
}

package openai

import (
	"fmt"
	"io"
	"net/http"
	"strings"

	"github.com/SuperMind/supermind/common"
	"github.com/SuperMind/supermind/constant"
	"github.com/SuperMind/supermind/logger"
	"github.com/SuperMind/supermind/relay/channel/openrouter"
	relaycommon "github.com/SuperMind/supermind/relay/common"
	"github.com/SuperMind/supermind/relay/helper"
	"github.com/SuperMind/supermind/relaykit/dto"
	"github.com/SuperMind/supermind/relaykit/types"
	"github.com/SuperMind/supermind/service"
	"github.com/SuperMind/supermind/tokenkit"

	"github.com/MoeForge/moego/ojson"
	"github.com/gin-gonic/gin"
)

func sendStreamData(c *gin.Context, info *relaycommon.RelayInfo, data string, forceFormat bool, thinkToContent bool) error {
	if data == "" {
		return nil
	}

	if !forceFormat && !thinkToContent {
		return helper.StringData(c, data)
	}

	var lastStreamResponse dto.ChatCompletionsStreamResponse
	if err := common.UnmarshalJsonStr(data, &lastStreamResponse); err != nil {
		return err
	}

	if !thinkToContent {
		return helper.ObjectData(c, lastStreamResponse)
	}

	hasThinkingContent := false
	hasContent := false
	var thinkingContent strings.Builder
	for _, choice := range lastStreamResponse.Choices {
		if len(choice.Delta.GetReasoningContent()) > 0 {
			hasThinkingContent = true
			thinkingContent.WriteString(choice.Delta.GetReasoningContent())
		}
		if len(choice.Delta.GetContentString()) > 0 {
			hasContent = true
		}
	}

	// Handle think to content conversion
	if info.IsFirstThinkingContent {
		if hasThinkingContent {
			response := lastStreamResponse.Copy()
			for i := range response.Choices {
				// send `think` tag with thinking content
				response.Choices[i].Delta.SetContentString("<think>\n" + thinkingContent.String())
				response.Choices[i].Delta.ReasoningContent = nil
				response.Choices[i].Delta.Reasoning = nil
			}
			info.IsFirstThinkingContent = false
			info.HasSentThinkingContent = true
			return helper.ObjectData(c, response)
		}
	}

	if len(lastStreamResponse.Choices) == 0 {
		return helper.ObjectData(c, lastStreamResponse)
	}

	// Process each choice
	for i, choice := range lastStreamResponse.Choices {
		// Handle transition from thinking to content
		// only send `</think>` tag when previous thinking content has been sent
		if hasContent && !info.SendLastThinkingContent && info.HasSentThinkingContent {
			response := lastStreamResponse.Copy()
			for j := range response.Choices {
				response.Choices[j].Delta.SetContentString("\n</think>\n")
				response.Choices[j].Delta.ReasoningContent = nil
				response.Choices[j].Delta.Reasoning = nil
			}
			info.SendLastThinkingContent = true
			_ = helper.ObjectData(c, response)
		}

		// Convert reasoning content to regular content if any
		if len(choice.Delta.GetReasoningContent()) > 0 {
			lastStreamResponse.Choices[i].Delta.SetContentString(choice.Delta.GetReasoningContent())
			lastStreamResponse.Choices[i].Delta.ReasoningContent = nil
			lastStreamResponse.Choices[i].Delta.Reasoning = nil
		} else if !hasThinkingContent && !hasContent {
			// flush thinking content
			lastStreamResponse.Choices[i].Delta.ReasoningContent = nil
			lastStreamResponse.Choices[i].Delta.Reasoning = nil
		}
	}

	return helper.ObjectData(c, lastStreamResponse)
}

func OaiStreamHandler(c *gin.Context, info *relaycommon.RelayInfo, resp *http.Response) (*dto.Usage, *types.SuperMindError) {
	if resp == nil || resp.Body == nil {
		logger.LogError(c, common.LogText("invalid response or response body"))
		return nil, types.NewOpenAIError(fmt.Errorf("invalid response"), types.ErrorCodeBadResponse, http.StatusInternalServerError)
	}

	defer service.CloseResponseBodyGracefully(resp)

	model := info.UpstreamModelName
	var responseId string
	var createAt int64 = 0
	var systemFingerprint string
	var containStreamUsage bool
	var responseTextBuilder strings.Builder
	var toolCount int
	var usage = &dto.Usage{}
	var lastStreamData string
	var secondLastStreamData string // Some compatible gateways send complete usage in the penultimate event.
	var malformed, malformedTail bool
	observations := chatStreamObservations{seen: make(map[string]struct{})}
	if req, ok := info.Request.(*dto.GeneralOpenAIRequest); ok && req != nil && req.N != nil && *req.N > 1 && info.RelayFormat == types.RelayFormatOpenAI {
		observations.expected = *req.N
		observations.finished = make(map[int]struct{})
	}

	helper.StreamScannerHandler(c, resp, info, func(data string, sr *helper.StreamResult) {
		// Only valid events can displace the buffered content and usage.
		malformedTail = info.RelayFormat == types.RelayFormatOpenAI && !validStreamEvent(data, sr)
		if malformedTail {
			malformed = true
			return
		}
		if lastStreamData != "" {
			if err := HandleStreamFormat(c, info, lastStreamData, info.ChannelSetting.ForceFormat, info.ChannelSetting.ThinkingToContent); err != nil {
				common.SysLog(common.LogText("error handling stream format: %s", err.Error()))
				sr.Error(err)
			}
			secondLastStreamData = lastStreamData
		}
		lastStreamData = data
		observations.observeStreamChoices(info, data)
		if err := processTokenData(info, data, &responseTextBuilder, &toolCount); err != nil {
			logger.LogError(c, common.LogText("error processing stream token data: %s", err.Error()))
			sr.Error(err)
		}
	})

	info.StreamStatus.RequireTerminal()
	usageFrame := lastStreamData
	shouldSendLastResp := lastStreamData != ""
	var last dto.ChatCompletionsStreamResponse
	if shouldSendLastResp {
		if err := common.UnmarshalJsonStr(lastStreamData, &last); err != nil {
			logger.LogError(c, common.LogText("error handling last response: %s", err.Error()))
			last = dto.ChatCompletionsStreamResponse{}
			if malformedTail {
				// Try just the usage envelope when unrelated metadata is incompatible.
				secondLastStreamData = lastStreamData
			}
		} else {
			responseId, createAt, model = last.Id, last.Created, last.Model
			systemFingerprint = last.GetSystemFingerprint()
		}
	}

	// After damage, a prompt-only snapshot is insufficient if we received output.
	needOutput := malformed && responseTextBuilder.Len() > 0
	if service.ValidUsage(last.Usage) {
		usage = dto.MergeUsageNonZero(usage, last.Usage)
		containStreamUsage = !needOutput || usage.CompletionTokens > 0
		if info.RelayFormat == types.RelayFormatOpenAI && (!info.ShouldIncludeUsage || !containStreamUsage) {
			// Filter only usage from a mixed event. Its tool calls and finish
			// reason still belong to the client.
			shouldSendLastResp = len(last.Choices) > 0
			if shouldSendLastResp {
				lastStreamData, _ = ojson.Delete(lastStreamData, "usage")
			}
		}
	}

	if info.RelayFormat == types.RelayFormatOpenAI {
		// The HTTP status is already committed. Publish the outcome for the
		// successful-request limiter while retaining usage for settlement.
		common.SetContextKey(c, constant.ContextKeyResponseStreamStatus, info.StreamStatus)
		outcome := info.StreamStatus.OutcomeSnapshot()
		interrupted := outcome.Response == relaycommon.ResponseOutcomeUnknown &&
			(outcome.EndReason == relaycommon.StreamEndReasonEOF || outcome.EndReason == relaycommon.StreamEndReasonScannerErr || outcome.EndReason == relaycommon.StreamEndReasonTimeout)
		// Don't replace an error the client already received. A provider
		// error in a filtered final usage frame still needs a visible error.
		hiddenError := !observations.priorError && observations.lastError && !shouldSendLastResp
		if interrupted || hiddenError || (malformed && outcome.Response != relaycommon.ResponseOutcomeFailed) {
			markStreamInterrupted(c, info)
		}
	}

	// Some compatible gateways send cumulative usage in the penultimate event, then an empty final event.
	// Use that snapshot only if the final event has no valid usage.
	if !containStreamUsage && secondLastStreamData != "" {
		var streamResp struct {
			Usage *dto.Usage `json:"usage"`
		}
		err := common.UnmarshalJsonStr(secondLastStreamData, &streamResp)
		prior := streamResp.Usage
		if err == nil && prior != nil && prior.PromptTokens > 0 {
			if prior.CompletionTokens > 0 || (!needOutput && prior.TotalTokens > 0) {
				usage = dto.MergeUsageNonZero(usage, prior)
				containStreamUsage = true
				usageFrame = secondLastStreamData
			} else if needOutput && usage.PromptTokens == 0 {
				// Estimate only the missing output, retaining the actual input.
				usage = dto.MergeUsageNonZero(usage, prior)
				usageFrame = secondLastStreamData
			}
		}
	}

	if info.RelayFormat == types.RelayFormatOpenAI && shouldSendLastResp {
		_ = sendStreamData(c, info, lastStreamData, info.ChannelSetting.ForceFormat, info.ChannelSetting.ThinkingToContent)
	}

	if !containStreamUsage {
		prompt := info.GetEstimatePromptTokens()
		if usage.PromptTokens > 0 {
			prompt = usage.PromptTokens
		}
		usage = dto.MergeUsageNonZero(usage, service.ResponseText2Usage(c, responseTextBuilder.String(), info.UpstreamModelName, prompt))
		usage.CompletionTokens += toolCount * 7
	}

	applyUsagePostProcessing(info, usage, common.StringToByteSlice(usageFrame))

	for _, name := range observations.names {
		info.CountBillableToolCall(dto.BuildInCallFunctionCall, name)
	}

	HandleFinalResponse(c, info, lastStreamData, responseId, createAt, model, systemFingerprint, usage, containStreamUsage)

	return usage, nil
}

type chatStreamObservations struct {
	seen                  map[string]struct{}
	names                 []string
	expected              int
	finished              map[int]struct{}
	lastError, priorError bool
}

// Track tool calls, errors and completion across all choices in the stream.
func (s *chatStreamObservations) observeStreamChoices(info *relaycommon.RelayInfo, data string) {
	s.priorError = s.priorError || s.lastError
	s.lastError = false
	var streamResponse struct {
		dto.ChatCompletionsStreamResponse
		Error any `json:"error"`
	}
	if err := common.UnmarshalJsonStr(data, &streamResponse); err != nil {
		// Compatible providers can send an error alongside nonstandard
		// metadata. Ignore partially decoded choices in that case.
		var envelope struct {
			Error any `json:"error"`
		}
		if info.RelayFormat != types.RelayFormatOpenAI || common.UnmarshalJsonStr(data, &envelope) != nil || envelope.Error == nil {
			return
		}
		streamResponse.Choices = nil
		streamResponse.Error = envelope.Error
	}
	if streamResponse.Error != nil && info.RelayFormat == types.RelayFormatOpenAI {
		// Raw forwarding already delivers the provider's error. Reformatting
		// strips the envelope, so send a generic error at the end in that case.
		s.lastError = true
		info.ObserveChatError(streamResponse.Error)
		code := "upstream_error"
		if info.ChannelSetting.ForceFormat || info.ChannelSetting.ThinkingToContent {
			code = interruptedStreamCode
		}
		info.StreamStatus.MarkFailed(code, string(types.ErrorTypeUpstreamError), http.StatusBadGateway)
	}
	for _, choice := range streamResponse.Choices {
		if choice.FinishReason != nil && *choice.FinishReason != "" {
			if *choice.FinishReason == constant.FinishReasonContentFilter {
				info.PerformanceBusinessRejection = true
			}
			if s.finished != nil && choice.Index >= 0 && choice.Index < s.expected {
				s.finished[choice.Index] = struct{}{}
			}
			if s.finished == nil || len(s.finished) == s.expected {
				info.StreamStatus.MarkCompleted()
			}
		}
		for i, tc := range choice.Delta.ToolCalls {
			name := strings.TrimSpace(tc.Function.Name)
			if name == "" {
				continue
			}
			toolIdx := i
			if tc.Index != nil {
				toolIdx = *tc.Index
			}
			fallbackKey := fmt.Sprintf("index\x00%d\x00%d\x00%s", choice.Index, toolIdx, name)
			activeKey := fmt.Sprintf("active\x00%d\x00%d\x00%s", choice.Index, toolIdx, name)
			callID := strings.TrimSpace(tc.ID)
			if callID != "" {
				idKey := fmt.Sprintf("id\x00%d\x00%s", choice.Index, callID)
				if _, ok := s.seen[idKey]; ok {
					continue
				}
				s.seen[idKey] = struct{}{}
				s.seen[activeKey] = struct{}{}
				if _, delayedID := s.seen[fallbackKey]; delayedID {
					delete(s.seen, fallbackKey)
					continue
				}
			} else {
				if _, ok := s.seen[fallbackKey]; ok {
					continue
				}
				if _, ok := s.seen[activeKey]; ok {
					continue
				}
				s.seen[fallbackKey] = struct{}{}
				s.seen[activeKey] = struct{}{}
			}
			s.names = append(s.names, name)
		}
	}
}

func OpenaiHandler(c *gin.Context, info *relaycommon.RelayInfo, resp *http.Response) (*dto.Usage, *types.SuperMindError) {
	defer service.CloseResponseBodyGracefully(resp)

	var simpleResponse dto.OpenAITextResponse
	responseBody, err := io.ReadAll(resp.Body)
	if err != nil {
		return nil, types.NewOpenAIError(err, types.ErrorCodeReadResponseBodyFailed, http.StatusInternalServerError)
	}
	logger.LogDebug(c, "upstream response body: %s", responseBody)
	// Unmarshal to simpleResponse
	if info.ChannelType == constant.ChannelTypeOpenRouter && info.ChannelOtherSettings.IsOpenRouterEnterprise() {
		// Try the OpenRouter Enterprise format.
		var enterpriseResponse openrouter.OpenRouterEnterpriseResponse
		err = common.Unmarshal(responseBody, &enterpriseResponse)
		if err != nil {
			return nil, types.NewOpenAIError(err, types.ErrorCodeBadResponseBody, http.StatusInternalServerError)
		}
		if enterpriseResponse.Success {
			responseBody = enterpriseResponse.Data
		} else {
			logger.LogError(c, common.LogText("openrouter enterprise response success=false, data: %s", enterpriseResponse.Data))
			return nil, types.NewOpenAIError(fmt.Errorf("openrouter response success=false"), types.ErrorCodeBadResponseBody, http.StatusInternalServerError)
		}
	}

	err = common.Unmarshal(responseBody, &simpleResponse)
	if err != nil {
		return nil, types.NewOpenAIError(err, types.ErrorCodeBadResponseBody, http.StatusInternalServerError)
	}

	if oaiError := simpleResponse.GetOpenAIError(); oaiError != nil && oaiError.Type != "" {
		return nil, types.WithOpenAIError(*oaiError, resp.StatusCode)
	}

	info.ObserveResponseModel(simpleResponse.Model)
	info.ObserveChatTestResponse(responseBody)
	for _, choice := range simpleResponse.Choices {
		if choice.FinishReason == constant.FinishReasonContentFilter {
			info.PerformanceBusinessRejection = true
			common.SetContextKey(c, constant.ContextKeyAdminRejectReason, "openai_finish_reason=content_filter")
			break
		}
	}

	for _, choice := range simpleResponse.Choices {
		for _, tc := range choice.ParseToolCalls() {
			info.CountBillableToolCall(dto.BuildInCallFunctionCall, tc.Function.Name)
		}
	}
	info.ApplyVendorToolUsage(responseBody)

	forceFormat := info.ChannelSetting.ForceFormat

	usageModified := false
	if simpleResponse.PromptTokens == 0 {
		completionTokens := simpleResponse.CompletionTokens
		if completionTokens == 0 {
			for _, choice := range simpleResponse.Choices {
				ctkm := tokenkit.Count(info.UpstreamModelName, choice.StringContent()+choice.GetReasoningContent())
				completionTokens += ctkm
			}
		}
		fallbackUsage := &dto.Usage{
			PromptTokens:     info.GetEstimatePromptTokens(),
			CompletionTokens: completionTokens,
			TotalTokens:      info.GetEstimatePromptTokens() + completionTokens,
		}
		simpleResponse.Usage = *fallbackUsage
		usageModified = true
	}

	applyUsagePostProcessing(info, &simpleResponse.Usage, responseBody)

	switch info.RelayFormat {
	case types.RelayFormatOpenAI:
		if usageModified {
			usageJSON, err := common.Marshal(simpleResponse.Usage)
			if err != nil {
				return nil, types.NewOpenAIError(err, types.ErrorCodeBadResponseBody, http.StatusInternalServerError)
			}
			responseBody, err = ojson.SetRawBytes(responseBody, "usage", usageJSON)
			if err != nil {
				return nil, types.NewOpenAIError(err, types.ErrorCodeBadResponseBody, http.StatusInternalServerError)
			}
		}
		if forceFormat {
			responseBody, err = common.Marshal(simpleResponse)
			if err != nil {
				return nil, types.NewError(err, types.ErrorCodeBadResponseBody)
			}
		} else {
			break
		}
	case types.RelayFormatClaude:
		convertResult, err := service.ConvertResponse(c, info, types.RelayFormatClaude, &simpleResponse)
		if err != nil {
			return nil, types.NewError(err, types.ErrorCodeBadResponseBody)
		}
		claudeRespStr, err := common.Marshal(convertResult.Value)
		if err != nil {
			return nil, types.NewError(err, types.ErrorCodeBadResponseBody)
		}
		responseBody = claudeRespStr
	case types.RelayFormatGemini:
		convertResult, err := service.ConvertResponse(c, info, types.RelayFormatGemini, &simpleResponse)
		if err != nil {
			return nil, types.NewError(err, types.ErrorCodeBadResponseBody)
		}
		geminiRespStr, err := common.Marshal(convertResult.Value)
		if err != nil {
			return nil, types.NewError(err, types.ErrorCodeBadResponseBody)
		}
		responseBody = geminiRespStr
	}

	service.IOCopyBytesGracefully(c, resp, responseBody)

	return &simpleResponse.Usage, nil
}

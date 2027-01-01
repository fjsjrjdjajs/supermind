package openai

import (
	"fmt"
	"io"
	"net/http"

	"github.com/SuperMind/supermind/common"
	"github.com/SuperMind/supermind/constant"
	"github.com/SuperMind/supermind/logger"
	relaycommon "github.com/SuperMind/supermind/relay/common"
	"github.com/SuperMind/supermind/relay/helper"
	"github.com/SuperMind/supermind/relaykit/dto"
	"github.com/SuperMind/supermind/relaykit/types"
	"github.com/SuperMind/supermind/service"

	"github.com/MoeForge/moego/ojson"
	"github.com/gin-gonic/gin"
)

func OaiResponsesHandler(c *gin.Context, info *relaycommon.RelayInfo, resp *http.Response) (*dto.Usage, *types.SuperMindError) {
	defer service.CloseResponseBodyGracefully(resp)

	// read response body
	var responsesResponse dto.OpenAIResponsesResponse
	responseBody, err := io.ReadAll(resp.Body)
	if err != nil {
		return nil, types.NewOpenAIError(err, types.ErrorCodeReadResponseBodyFailed, http.StatusInternalServerError)
	}
	err = common.Unmarshal(responseBody, &responsesResponse)
	if err != nil {
		return nil, types.NewOpenAIError(err, types.ErrorCodeBadResponseBody, http.StatusInternalServerError)
	}
	if oaiError := responsesResponse.GetOpenAIError(); oaiError != nil && oaiError.Type != "" {
		return nil, types.WithOpenAIError(*oaiError, resp.StatusCode)
	}

	info.PerformanceOutcome = service.ResponsesPerformanceOutcome(&responsesResponse)
	info.ObserveResponseModel(responsesResponse.Model)
	responseBody = rewriteSGLangResponsesCreatedAt(info, responseBody, "created_at", responsesResponse.CreatedAt)

	// Write the new response body.
	service.IOCopyBytesGracefully(c, resp, responseBody)

	// compute usage
	usage := &dto.Usage{}
	service.ApplyResponsesUsage(usage, responsesResponse.Usage)
	// Count actual tool invocations from Output (not tool declarations).
	for _, output := range responsesResponse.Output {
		switch output.Type {
		case dto.BuildInCallWebSearchCall:
			info.CountBillableToolCall(dto.BuildInCallWebSearchCall, "")
		case dto.BuildInCallFileSearchCall:
			info.CountBillableToolCall(dto.BuildInCallFileSearchCall, "")
		case dto.BuildInCallFunctionCall:
			info.CountBillableToolCall(dto.BuildInCallFunctionCall, output.Name)
		}
	}
	info.ApplyVendorToolUsage(responseBody)

	imageCounter := &relaycommon.ImageGenerationCallCounter{}
	for i := range responsesResponse.Output {
		imageCounter.Observe(&responsesResponse.Output[i], &i)
	}
	imageCounter.Commit(info)

	return usage, nil
}

func OaiResponsesStreamHandler(c *gin.Context, info *relaycommon.RelayInfo, resp *http.Response) (*dto.Usage, *types.SuperMindError) {
	if resp == nil || resp.Body == nil {
		logger.LogError(c, common.LogText("invalid response or response body"))
		return nil, types.NewError(fmt.Errorf("invalid response"), types.ErrorCodeBadResponse)
	}

	defer service.CloseResponseBodyGracefully(resp)

	accumulator := service.NewResponsesUsageAccumulator(info)
	var malformed bool

	helper.StreamScannerHandler(c, resp, info, func(data string, sr *helper.StreamResult) {
		if !validStreamEvent(data, sr) {
			malformed = true
			return
		}
		// Check for a completed response with usage data.
		var streamResponse dto.ResponsesStreamResponse
		if err := common.UnmarshalJsonStr(data, &streamResponse); err != nil {
			logger.LogError(c, common.LogText("failed to unmarshal stream response: %s", err.Error()))
			sr.Error(err)
			return
		}
		if streamResponse.Response != nil {
			data = string(rewriteSGLangResponsesCreatedAt(info, []byte(data), "response.created_at", streamResponse.Response.CreatedAt))
		}
		accumulator.Observe(&streamResponse, common.StringToByteSlice(data))
		completionEvent := streamResponse.Type == "response.completed" || streamResponse.Type == "response.done"
		terminal := completionEvent || streamResponse.Type == "response.incomplete" ||
			streamResponse.Type == "response.cancelled" || streamResponse.Type == "response.canceled"
		if malformed && terminal && streamResponse.Response == nil {
			// There is no response to mark failed. Send the error event below.
			sr.Done()
			return
		}
		completed := completionEvent && streamResponse.Response != nil &&
			info.StreamStatus.ResponseOutcome() == string(relaycommon.ResponseOutcomeCompleted)
		// Clients may stop reading at any terminal. Report the interruption
		// there unless the provider has already reported a failure.
		interrupted := malformed && terminal && !info.StreamStatus.ResponseFailed()
		if interrupted {
			// The terminal can contain the only copy of the output and usage.
			// Preserve them and any provider fields in the failure event.
			failed, err := interruptedResponseCompletion(data)
			if err != nil {
				sr.Stop(err)
				return
			}
			// Finish is idempotent. Freeze usage against the provider outcome
			// before a local failure can suppress the prompt estimate.
			accumulator.Finish()
			markStreamInterrupted(c, info)
			streamResponse.Type = "response.failed"
			data = failed
		}
		if err := helper.ResponseChunkData(c, streamResponse, data); err != nil {
			sr.Stop(err)
			return
		}
		if completed || interrupted {
			sr.Done()
		}
	})

	common.SetContextKey(c, constant.ContextKeyResponseStreamStatus, info.StreamStatus)
	info.StreamStatus.RequireTerminal()
	usage := accumulator.Finish()
	if malformed {
		sendInterruptedEvent(c, info)
	}
	return usage, nil
}

func interruptedResponseCompletion(data string) (string, error) {
	event := ojson.NewDocString(data)
	if err := event.Set("type", "response.failed"); err != nil {
		return "", err
	}
	if err := event.Set("response.status", "failed"); err != nil {
		return "", err
	}
	failure, err := common.Marshal(gin.H{"code": interruptedStreamCode, "message": interruptedStreamMessage})
	if err != nil {
		return "", err
	}
	if err := event.SetRawBytes("response.error", failure); err != nil {
		return "", err
	}
	return event.String(), nil
}

func rewriteSGLangResponsesCreatedAt(info *relaycommon.RelayInfo, payload []byte, path string, createdAt dto.IntValue) []byte {
	if info.GetChannelType() != constant.ChannelTypeSGLang {
		return payload
	}
	if !ojson.GetBytes(payload, path).Exists() {
		return payload
	}
	patched, err := ojson.SetBytes(payload, path, int(createdAt))
	if err != nil {
		return payload
	}
	return patched
}

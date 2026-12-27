package service

import (
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/SuperMind/supermind/common"
	"github.com/SuperMind/supermind/constant"
	"github.com/SuperMind/supermind/logger"
	"github.com/SuperMind/supermind/model"
	relaycommon "github.com/SuperMind/supermind/relay/common"
	"github.com/SuperMind/supermind/relaykit/types"
	"github.com/SuperMind/supermind/setting/operation_setting"

	"github.com/bytedance/gopkg/util/gopool"
	"github.com/gin-gonic/gin"
)

type playgroundRetryHint struct {
	source *types.SuperMindError
	value  string
}

// PlaygroundRetryAfter only forwards the hint for the rejection actually
// returned to the chat. A retry or status mapping may have superseded it.
func PlaygroundRetryAfter(c *gin.Context, final *types.SuperMindError) string {
	if final == nil || final.StatusCode != http.StatusTooManyRequests {
		return ""
	}
	hint, ok := common.GetContextKeyType[playgroundRetryHint](c, constant.ContextKeyPlaygroundRetryAfter)
	if !ok || hint.source != final {
		return ""
	}
	if seconds, err := strconv.ParseUint(hint.value, 10, 31); err == nil {
		return strconv.FormatUint(seconds, 10)
	}
	if at, err := http.ParseTime(hint.value); err == nil {
		return at.UTC().Format(http.TimeFormat)
	}
	return ""
}

// ChatUpstreamError observes the provider's original HTTP rejection, before
// any status remapping. Local request rules can emit the same error code.
func ChatUpstreamError(c *gin.Context, info *relaycommon.RelayInfo, resp *http.Response) *types.SuperMindError {
	err := RelayErrorHandler(c.Request.Context(), resp, false)
	if info.IsPlayground && resp.StatusCode == http.StatusTooManyRequests {
		if value := strings.TrimSpace(resp.Header.Get("Retry-After")); value != "" {
			common.SetContextKey(c, constant.ContextKeyPlaygroundRetryAfter, playgroundRetryHint{source: err, value: value})
		}
	}
	if !info.IsPlayground || info.ChannelMeta == nil ||
		(resp.StatusCode != http.StatusBadRequest && resp.StatusCode != http.StatusNotFound) {
		return err
	}
	// Some compatible servers omit the code. Match only a complete refusal
	// naming the exact ID sent to this provider, including a mapped alias.
	if upstream, ok := err.RelayError.(types.OpenAIError); ok && info.UpstreamModelName != "" &&
		(upstream.Code == nil || upstream.Code == "" || upstream.Code == types.ErrorCodeBadResponseStatusCode) {
		message := strings.TrimSpace(upstream.Message)
		expected := "Unknown model: " + info.UpstreamModelName
		if message == expected || message == expected+"." {
			upstream.Code = string(types.ErrorCodeModelNotFound)
			err = types.WithOpenAIError(upstream, resp.StatusCode)
		}
	}
	if !info.ChannelIsMultiKey {
		model.RecordPlaygroundRouteResult(info.UserId, info.TokenGroup, info.ChannelId, info.OriginModelName, err)
	}
	return err
}

// DecideRelayRetry is the single retry decision for relay attempts. The reason
// is recorded in the request policy decision events of the log details.
func DecideRelayRetry(c *gin.Context, err *types.SuperMindError, retryTimes int) PolicyDecision {
	if err == nil {
		return PolicyDecision{Action: "stop", Reason: "request_completed", Source: "system"}
	}
	if ShouldSkipRetryAfterChannelAffinityFailure(c) {
		source := RequestPolicy(c).SessionModeSource
		if source == "" {
			source = "session_rule"
		}
		return PolicyDecision{Action: "stop", Reason: "strict_session", Source: source}
	}
	if GetChannelConstraints(c).SuppressesRetry() {
		return PolicyDecision{Action: "stop", Reason: "pinned_channel", Source: "channel_constraint"}
	}
	if types.IsChannelError(err) {
		return PolicyDecision{Action: "retry", Reason: "channel_error", Source: "system"}
	}
	if types.IsSkipRetryError(err) {
		return PolicyDecision{Action: "stop", Reason: "non_retryable_error", Source: "system"}
	}
	if retryTimes <= 0 {
		return PolicyDecision{Action: "stop", Reason: "attempt_budget_exhausted", Source: "global"}
	}
	code := err.StatusCode
	if code >= 200 && code < 300 {
		return PolicyDecision{Action: "stop", Reason: "system_retry_exclusion", Source: "system"}
	}
	if code < 100 || code > 599 {
		return PolicyDecision{Action: "retry", Reason: "unrecognized_status", Source: "system"}
	}
	if operation_setting.IsAlwaysSkipRetryCode(err.GetErrorCode()) || operation_setting.IsAlwaysSkipRetryStatusCode(code) {
		return PolicyDecision{Action: "stop", Reason: "system_retry_exclusion", Source: "system"}
	}
	if operation_setting.MatchesStatusCodeRanges(RequestPolicy(c).RetryCodes, code) {
		return PolicyDecision{Action: "retry", Reason: "retry_status_matched", Source: "global"}
	}
	return PolicyDecision{Action: "stop", Reason: "status_not_retryable", Source: "global"}
}

func ShouldRetryRelayError(c *gin.Context, openaiErr *types.SuperMindError, retryTimes int) bool {
	return DecideRelayRetry(c, openaiErr, retryTimes).Action == "retry"
}

func ProcessChannelError(c *gin.Context, channelError types.ChannelError, err *types.SuperMindError, relayInfo *relaycommon.RelayInfo) {
	if err == nil {
		return
	}
	upstreamURLs := common.UpstreamAddresses(c)
	logger.LogError(c, common.LogText("channel error (channel #%d, status code: %d): %s", channelError.ChannelId, err.StatusCode, common.LocalLogPreview(err.MaskSensitiveErrorWithStatusCode(upstreamURLs...))))
	if ShouldDisableChannel(c, err) && channelError.AutoBan {
		reason := err.MaskSensitiveErrorWithStatusCode(upstreamURLs...)
		gopool.Go(func() {
			DisableChannel(channelError, reason)
		})
	}

	RecordRelayErrorLog(c, channelError.ChannelId, err, relayInfo)
}

// RecordRelayErrorLog writes the error log of a failed relay request when
// error logs are on. channelId is 0 for a request that reached no channel.
func RecordRelayErrorLog(c *gin.Context, channelId int, err *types.SuperMindError, relayInfo *relaycommon.RelayInfo) {
	if !constant.ErrorLogEnabled || !types.IsRecordErrorLog(err) {
		return
	}
	userId := c.GetInt("id")
	tokenName := c.GetString("token_name")
	modelName := c.GetString("original_model")
	tokenId := c.GetInt("token_id")
	userGroup := c.GetString("group")
	other := model.NewLogOther()
	if c.Request != nil && c.Request.URL != nil {
		other.SetPublic("request_path", c.Request.URL.Path)
	}
	other.SetPublic("error_type", err.GetErrorType())
	other.SetPublic("error_code", err.GetErrorCode())
	other.SetPublic("status_code", err.StatusCode)
	AppendRelayLogAdminInfo(c, relayInfo, other)
	appendRequestPluginRecord(relayInfo, other)
	AppendResponseModelLogInfo(relayInfo, other)
	AppendTaskPluginContextAuditInfo(c, other)
	startTime := common.GetContextKeyTime(c, constant.ContextKeyRequestStartTime)
	if startTime.IsZero() {
		startTime = time.Now()
	}
	useTimeSeconds := int(time.Since(startTime).Seconds())
	model.RecordErrorLog(c, userId, channelId, modelName, tokenName, err.MaskSensitiveErrorWithStatusCode(common.UpstreamAddresses(c)...), tokenId, useTimeSeconds, common.GetContextKeyBool(c, constant.ContextKeyIsStream), userGroup, other)
}

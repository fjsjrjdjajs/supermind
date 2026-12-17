package service

import (
	"fmt"
	"strings"
	"time"

	"github.com/SuperMind/supermind/common"
	"github.com/SuperMind/supermind/i18n"
	"github.com/SuperMind/supermind/model"
	"github.com/SuperMind/supermind/relaykit/dto"
	"github.com/SuperMind/supermind/relaykit/types"
	"github.com/SuperMind/supermind/setting/operation_setting"

	"github.com/gin-gonic/gin"
)

func formatNotifyType(channelId int, status int) string {
	return fmt.Sprintf("%s_%d_%d", dto.NotifyTypeChannelUpdate, channelId, status)
}

func shouldCloseActiveWebSocketsAfterDisable(channelId int) (bool, *model.Channel) {
	channel, err := model.GetChannelById(channelId, true)
	if err != nil {
		common.SysLog(common.LogText("failed to check channel status before closing active websockets: channel_id=%d, error=%v", channelId, err))
		return true, nil
	}
	return channel.Status != common.ChannelStatusEnabled, channel
}

// disable & notify
func DisableChannel(channelError types.ChannelError, reason string) {
	common.SysLog(common.LogText("channel %q (#%d) failed, disabling it, reason: %s", channelError.ChannelName, channelError.ChannelId, common.LocalLogPreview(reason)))

	// Check whether automatic channel disabling is enabled.
	if !channelError.AutoBan {
		common.SysLog(common.LogText("channel %q (#%d) has automatic disabling turned off, skipping", channelError.ChannelName, channelError.ChannelId))
		return
	}

	success := model.UpdateChannelStatus(channelError.ChannelId, channelError.UsingKey, common.ChannelStatusAutoDisabled, reason)
	if success {
		closeWebSockets, channel := shouldCloseActiveWebSocketsAfterDisable(channelError.ChannelId)
		if closeWebSockets {
			CloseActiveWebSocketsForChannel(channelError.ChannelId, ChannelDisabledCloseReason)
		}
		params := map[string]any{"Name": channelError.ChannelName, "Id": channelError.ChannelId, "Reason": reason}
		NotifyChannelWatchers(formatNotifyType(channelError.ChannelId, common.ChannelStatusAutoDisabled), func(lang string) (string, string) {
			return i18n.Translate(lang, i18n.MsgChannelNotifyDisabledSubject, params), i18n.Translate(lang, i18n.MsgChannelNotifyDisabledContent, params)
		})
		if common.IsMasterNode && channel != nil {
			scheduledPlugins.disabled(channel, channelError.UsingKey, time.Now())
		}
	}
}

func EnableChannel(channelId int, usingKey string, channelName string) {
	success := model.UpdateChannelStatus(channelId, usingKey, common.ChannelStatusEnabled, "")
	if success {
		params := map[string]any{"Name": channelName, "Id": channelId}
		NotifyChannelWatchers(formatNotifyType(channelId, common.ChannelStatusEnabled), func(lang string) (string, string) {
			return i18n.Translate(lang, i18n.MsgChannelNotifyEnabledSubject, params), i18n.Translate(lang, i18n.MsgChannelNotifyEnabledContent, params)
		})
	}
}

// ShouldDisableChannel reports whether err should disable the channel that
// returned it. c is the relay request, or nil for requests supermind made
// itself, such as channel tests.
func ShouldDisableChannel(c *gin.Context, err *types.SuperMindError) bool {
	if err == nil {
		return false
	}
	policy := RequestPolicy(c)
	if !policy.AutoDisable {
		return false
	}
	// Channel key and config errors fail for every request, so they disable.
	// Errors supermind raised itself never do: the request may not have reached
	// the upstream, and their message can carry client input that would
	// otherwise match a disable keyword.
	switch RelayErrorSource(err) {
	case "channel":
		return true
	case "local":
		return false
	}
	if types.IsSkipRetryError(err) {
		return false
	}
	if operation_setting.MatchesStatusCodeRanges(policy.DisableCodes, err.StatusCode) {
		return true
	}

	lowerMessage := strings.ToLower(err.Error())
	_, words := AcSearch(lowerMessage, policy.DisableKeywords, false)
	if len(words) == 0 {
		return false
	}
	// Upstream validation errors quote client input back, such as an invalid
	// message role. A keyword the client's own request contains therefore says
	// nothing about the channel, and would let any user disable it for everyone.
	requestText := clientRequestText(c)
	for _, word := range words {
		if !strings.Contains(requestText, strings.ToLower(word)) {
			return true
		}
	}
	return false
}

// clientRequestText returns the client's request body in lower case, with JSON
// string escapes decoded so that an escaped keyword is still found.
func clientRequestText(c *gin.Context) string {
	if c == nil {
		return ""
	}
	// A failed attempt checks the keywords more than once and every retry
	// checks them again; the body does not change, so read it once.
	if cached, ok := c.Get(clientRequestTextKey); ok {
		text, _ := cached.(string)
		return text
	}
	// Only the stored body: reading c.Request.Body here would consume it.
	value, _ := c.Get(common.KeyBodyStorage)
	storage, ok := value.(common.BodyStorage)
	if !ok {
		return ""
	}
	body, err := storage.Bytes()
	if err != nil {
		return ""
	}
	var parsed any
	if common.Unmarshal(body, &parsed) != nil {
		lowered := strings.ToLower(string(body))
		c.Set(clientRequestTextKey, lowered)
		return lowered
	}
	var text strings.Builder
	appendJSONText(&text, parsed)
	lowered := strings.ToLower(text.String())
	c.Set(clientRequestTextKey, lowered)
	return lowered
}

const clientRequestTextKey = "client_request_text_lowercase"

func appendJSONText(text *strings.Builder, value any) {
	switch typed := value.(type) {
	case string:
		text.WriteString(typed)
		text.WriteByte('\n')
	case []any:
		for _, item := range typed {
			appendJSONText(text, item)
		}
	case map[string]any:
		for key, item := range typed {
			text.WriteString(key)
			text.WriteByte('\n')
			appendJSONText(text, item)
		}
	}
}

func ShouldEnableChannel(newAPIError *types.SuperMindError, status int) bool {
	if newAPIError != nil || status != common.ChannelStatusAutoDisabled {
		return false
	}
	common.OptionMapRWMutex.RLock()
	enabled := common.AutomaticEnableChannelEnabled
	common.OptionMapRWMutex.RUnlock()
	return enabled
}

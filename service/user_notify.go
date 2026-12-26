package service

import (
	"fmt"
	"strings"

	"github.com/SuperMind/supermind/common"
	"github.com/SuperMind/supermind/model"
	"github.com/SuperMind/supermind/relaykit/dto"
)

// NotifyChannelWatchers sends a channel notice (a channel disabled or enabled
// automatically, or a test of all channels finished) to every administrator
// who receives channel notices. Until they choose, the root user receives them
// and other administrators do not. render builds the subject and content in
// the recipient's saved language; an empty language means DEFAULT_LANGUAGE.
func NotifyChannelWatchers(notifyType string, render func(lang string) (subject string, content string)) {
	notifyAdmins(notifyType, func(role int, setting dto.UserSetting) bool {
		if setting.ChannelNotifyEnabled != nil {
			return *setting.ChannelNotifyEnabled
		}
		return role == common.RoleRootUser
	}, render)
}

// NotifyUpstreamModelUpdateWatchers checks the reminder window once per
// available delivery method, so the first recipient cannot suppress the rest.
func NotifyUpstreamModelUpdateWatchers(allow func(method string) bool, render func(lang string) (subject string, content string)) {
	allowed := make(map[string]bool)
	sentCount := notifyAdmins(dto.NotifyTypeChannelUpdate, func(_ int, setting dto.UserSetting) bool {
		if !setting.UpstreamModelUpdateNotifyEnabled {
			return false
		}
		method := setting.NotifyType
		if send, ok := allowed[method]; ok {
			return send
		}
		allowed[method] = allow(method)
		return allowed[method]
	}, render)
	if sentCount > 0 {
		common.SysLog(common.LogText("upstream model update notifications sent: %d", sentCount))
	}
}

// notifyAdmins sends a notice to each enabled administrator for whom receives
// returns true, and returns how many notices it sent.
func notifyAdmins(notifyType string, receives func(role int, setting dto.UserSetting) bool, render func(lang string) (subject string, content string)) int {
	var users []model.User
	if err := model.DB.
		Select("id", "email", "role", "status", "setting").
		Where("status = ? AND role >= ?", common.UserStatusEnabled, common.RoleAdminUser).
		Find(&users).Error; err != nil {
		common.SysLog(common.LogText("failed to query administrators to notify: %s", err.Error()))
		return 0
	}

	sentCount := 0
	for _, user := range users {
		setting, ok := noticeDeliverySettings(user.Email, user.GetSetting())
		if !ok || !receives(user.Role, setting) {
			continue
		}
		subject, content := render(setting.Language)
		if err := sendUserNotice(user.Id, setting, dto.NewNotify(notifyType, subject, content, nil)); err != nil {
			reason := err.Error()
			if setting.NotifyType == dto.NotifyTypeEmail {
				reason = common.EmailDeliveryLogText(setting.NotificationEmail, err)
			}
			common.SysLog(common.LogText("failed to send notice %s to user %d: %s", notifyType, user.Id, reason))
			continue
		}
		sentCount++
	}
	return sentCount
}

// Resolve the recipient on a copy of the saved settings before reserving
// a reminder window or spending a notification attempt.
func noticeDeliverySettings(userEmail string, setting dto.UserSetting) (dto.UserSetting, bool) {
	switch setting.NotifyType {
	case "", dto.NotifyTypeEmail:
		setting.NotifyType = dto.NotifyTypeEmail
		setting.NotificationEmail = strings.TrimSpace(setting.NotificationEmail)
		if setting.NotificationEmail == "" {
			setting.NotificationEmail = strings.TrimSpace(userEmail)
		}
		return setting, setting.NotificationEmail != "" && common.EmailDeliveryConfigured()
	case dto.NotifyTypeWebhook:
		setting.WebhookUrl = strings.TrimSpace(setting.WebhookUrl)
		return setting, setting.WebhookUrl != ""
	default:
		return setting, false
	}
}

func NotifyUser(userId int, userEmail string, userSetting dto.UserSetting, data dto.Notify) error {
	setting, ok := noticeDeliverySettings(userEmail, userSetting)
	if !ok {
		return nil
	}
	return sendUserNotice(userId, setting, data)
}

func sendUserNotice(userId int, setting dto.UserSetting, data dto.Notify) error {
	canSend, err := CheckNotificationLimit(userId, data.Type)
	if err != nil {
		common.SysLog(common.LogText("failed to check notification limit: %s", err.Error()))
		return err
	}
	if !canSend {
		return fmt.Errorf("notification limit exceeded for user %d with type %s", userId, setting.NotifyType)
	}
	if setting.NotifyType == dto.NotifyTypeWebhook {
		return SendWebhookNotify(setting.WebhookUrl, setting.WebhookSecret, data)
	}
	return sendEmailNotify(setting.NotificationEmail, data)
}

func sendEmailNotify(userEmail string, data dto.Notify) error {
	// make email content
	content := data.Content
	// Replace placeholders.
	for _, value := range data.Values {
		content = strings.Replace(content, dto.ContentValueParam, fmt.Sprintf("%v", value), 1)
	}
	return common.SendEmail(data.Title, userEmail, content)
}

package controller

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"net/url"
	"strings"
	"time"

	"github.com/SuperMind/supermind/common"
	"github.com/SuperMind/supermind/i18n"
	"github.com/SuperMind/supermind/logger"
	"github.com/SuperMind/supermind/middleware"
	"github.com/SuperMind/supermind/model"
	"github.com/SuperMind/supermind/oauth"
	"github.com/SuperMind/supermind/service"
	"github.com/SuperMind/supermind/setting"
	"github.com/SuperMind/supermind/setting/console_setting"
	"github.com/SuperMind/supermind/setting/operation_setting"
	"github.com/SuperMind/supermind/setting/system_setting"

	"github.com/bytedance/gopkg/util/gopool"
	"github.com/gin-gonic/gin"
)

func TestStatus(c *gin.Context) {
	err := model.PingDB()
	if err != nil {
		writeAccountStatusError(c, http.StatusServiceUnavailable, "Database connection failed")
		return
	}
	// Read HTTP statistics.
	httpStats := middleware.GetStats()
	c.JSON(http.StatusOK, gin.H{
		"success":    true,
		"message":    "Server is running",
		"http_stats": httpStats,
	})
}

func GetStatus(c *gin.Context) {

	cs := console_setting.GetConsoleSetting()
	emailDeliveryConfigured := common.EmailDeliveryConfigured()
	setup := setupCompleted()
	common.OptionMapRWMutex.RLock()
	defer common.OptionMapRWMutex.RUnlock()

	legalSetting := system_setting.GetLegalSettings()

	data := gin.H{
		"start_time":                common.StartTime,
		"email_verification":        common.EmailVerificationEnabled,
		"email_delivery_configured": emailDeliveryConfigured,
		"telegram_oauth":            common.TelegramOAuthEnabled,
		"telegram_oauth_configured": oauth.TelegramConfigurationError() == nil,
		"telegram_bot_name":         common.TelegramBotName,
		"theme":                     "default",
		"system_name":               common.SystemName,
		"logo":                      common.Logo,
		"footer_html":               common.Footer,
		"server_address":            system_setting.ServerAddress,
		"turnstile_check":           common.TurnstileCheckEnabled,
		"turnstile_site_key":        common.TurnstileSiteKey,
		"docs_link":                 operation_setting.GetGeneralSetting().DocsLink,
		"quota_per_unit":            common.QuotaPerUnit,
		// Keep display_in_currency for older clients alongside quota_display_type.
		"display_in_currency":           operation_setting.IsCurrencyDisplay(),
		"quota_display_type":            operation_setting.GetQuotaDisplayType(),
		"custom_currency_symbol":        operation_setting.GetGeneralSetting().CustomCurrencySymbol,
		"custom_currency_exchange_rate": operation_setting.GetGeneralSetting().CustomCurrencyExchangeRate,
		"enable_batch_update":           common.BatchUpdateEnabled,
		"enable_drawing":                common.DrawingEnabled,
		"enable_task":                   common.TaskEnabled,
		"enable_data_export":            common.DataExportEnabled,
		"data_export_default_time":      common.DataExportDefaultTime,
		"default_collapse_sidebar":      common.DefaultCollapseSidebar,
		"mj_notify_enabled":             setting.MjNotifyEnabled,
		"demo_site_enabled":             operation_setting.DemoSiteEnabled,
		"register_enabled":              common.RegisterEnabled,
		"password_login_enabled":        common.PasswordLoginEnabled,
		"password_register_enabled":     common.PasswordRegisterEnabled,
		"default_use_auto_group":        setting.DefaultUseAutoGroup,

		"password_login_encryption_enabled": common.PasswordLoginEncryptionEnabled,

		"usd_exchange_rate": operation_setting.USDExchangeRate,
		"price":             operation_setting.Price,
		"stripe_unit_price": setting.StripeUnitPrice,

		// Dashboard visibility settings
		"api_info_enabled":      cs.ApiInfoEnabled,
		"uptime_kuma_enabled":   cs.UptimeKumaEnabled,
		"announcements_enabled": cs.AnnouncementsEnabled,
		"faq_enabled":           cs.FAQEnabled,

		// Module management settings
		"SidebarModulesAdmin": common.OptionMap["SidebarModulesAdmin"],

		"setup":                  setup,
		"user_agreement_enabled": legalSetting.UserAgreement != "",
		"privacy_policy_enabled": legalSetting.PrivacyPolicy != "",
		"support_contact":        legalSetting.SupportContact,
		"checkin_enabled":        operation_setting.GetCheckinSetting().Enabled,
		"show_wallet_referrals":  operation_setting.GetGeneralSetting().ShowWalletReferrals,
		"log_export_enabled":     operation_setting.GetLogSetting().UserExportEnabled,
		"log_max_range_days":     operation_setting.GetLogSetting().MaxRangeDays,
		"quota_remind_enabled":   common.QuotaRemindEnabled,
		"quota_remind_threshold": common.QuotaRemindThreshold,
	}

	// Include optional content only when enabled.
	if cs.ApiInfoEnabled {
		data["api_info"] = console_setting.GetApiInfo()
	}
	if cs.AnnouncementsEnabled {
		now := time.Now()
		visible, next := console_setting.GetAnnouncements(now)
		data["announcements"] = visible
		if !next.IsZero() {
			data["next_announcement_in_ms"] = next.Sub(now).Milliseconds() + 1
		}
	}
	if cs.FAQEnabled {
		data["faq"] = console_setting.GetFAQ()
	}

	c.JSON(http.StatusOK, gin.H{
		"success": true,
		"message": "",
		"data":    data,
	})
}

func GetNotice(c *gin.Context) {
	common.OptionMapRWMutex.RLock()
	notice := common.OptionMap["Notice"]
	common.OptionMapRWMutex.RUnlock()
	serveRevalidatedJSON(c, notice)
}

func GetAbout(c *gin.Context) {
	common.OptionMapRWMutex.RLock()
	about := common.OptionMap["About"]
	common.OptionMapRWMutex.RUnlock()
	serveRevalidatedJSON(c, about)
}

func GetUserAgreement(c *gin.Context) {
	serveRevalidatedJSON(c, system_setting.GetLegalSettings().UserAgreement)
}

func GetPrivacyPolicy(c *gin.Context) {
	serveRevalidatedJSON(c, system_setting.GetLegalSettings().PrivacyPolicy)
}

func GetHomePageContent(c *gin.Context) {
	common.OptionMapRWMutex.RLock()
	homePageContent := common.OptionMap["HomePageContent"]
	common.OptionMapRWMutex.RUnlock()
	serveRevalidatedJSON(c, homePageContent)
}

func SendEmailVerification(c *gin.Context) {
	email, err := service.ValidateAccountEmail(c.Query("email"))
	if err != nil {
		writeSecurityOperationError(c, err)
		return
	}

	// The address may not belong to an account yet, so the mail follows the
	// request language.
	systemName := map[string]any{"SystemName": common.SystemName}
	subject := i18n.T(c, i18n.MsgEmailVerificationSubject, systemName)
	var content string
	// A registered address gets a notice instead of a code, and the response
	// and the work done stay the same, so the endpoint does not reveal which
	// addresses have accounts. A code is stored for both, so a failing code
	// store fails both alike; a registered address's code is never sent.
	// Within the address's mail interval nothing is sent, to both alike, and
	// the code sent before stays valid.
	allowed, err := common.ReserveVerificationMail(email, common.EmailVerificationPurpose)
	if err != nil {
		logger.LogError(c.Request.Context(), common.LogText("failed to reserve verification email %s: %s", common.EmailLogReference(email), err.Error()))
		common.ApiErrorT(c, "Failed to send verification email")
		return
	}
	if !allowed {
		c.JSON(http.StatusOK, gin.H{"success": true, "message": ""})
		return
	}
	code := common.GenerateNumericVerificationCode(common.EmailVerificationCodeDigits)
	if err := common.RegisterVerificationCodeWithKey(email, code, common.EmailVerificationPurpose); err != nil {
		common.ReleaseVerificationMail(email, common.EmailVerificationPurpose)
		logger.LogError(c.Request.Context(), common.LogText("failed to store verification code %s: %s", common.EmailLogReference(email), err.Error()))
		common.ApiErrorT(c, "Failed to send verification email")
		return
	}
	if model.IsEmailAlreadyTaken(email) {
		content = fmt.Sprintf("<p>%s</p>"+
			"<p>%s</p>",
			i18n.T(c, i18n.MsgEmailVerificationGreeting, systemName),
			i18n.T(c, i18n.MsgEmailVerificationRegistered, systemName))
	} else {
		content = fmt.Sprintf("<p>%s</p>"+
			"<p>%s</p>"+
			"<p>%s</p>",
			i18n.T(c, i18n.MsgEmailVerificationGreeting, systemName),
			i18n.T(c, i18n.MsgEmailVerificationCode, map[string]any{"Code": code}),
			i18n.T(c, i18n.MsgEmailVerificationValidity, map[string]any{"Minutes": common.VerificationValidMinutes}))
	}
	err = common.SendEmail(subject, email, content)
	if err != nil {
		common.ReleaseVerificationMail(email, common.EmailVerificationPurpose)
		// Delivery errors name the internal mail server; keep them in the server log.
		logger.LogError(c.Request.Context(), common.LogText("failed to send verification email %s", common.EmailDeliveryLogText(email, err)))
		common.ApiErrorT(c, "Failed to send verification email")
		return
	}
	c.JSON(http.StatusOK, gin.H{
		"success": true,
		"message": "",
	})
}

func SendPasswordResetEmail(c *gin.Context) {
	// Letter case is kept: of accounts whose addresses differ only in case,
	// the one spelled as typed is the one reset.
	email := strings.TrimSpace(c.Query("email"))
	if err := common.Validate.Var(email, "required,email"); err != nil {
		common.ApiErrorT(c, "Invalid parameters")
		return
	}
	user, err := model.GetUniqueUserByEmail(email)
	if err == nil {
		// The token and the link name the account's own address, which
		// resolves to this account again when the link is used, and the
		// mail goes to that address.
		email = strings.TrimSpace(user.Email)
		// The response stays the same for every address; only the log
		// records that no reset link was sent. Within the address's mail
		// interval nothing is sent, and the links sent before stay valid.
		allowed, err := common.ReserveVerificationMail(email, common.PasswordResetPurpose)
		if err != nil {
			logger.LogError(c.Request.Context(), common.LogText("failed to reserve password reset email %s: %s", common.EmailLogReference(email), err.Error()))
		}
		if !allowed {
			c.JSON(http.StatusOK, gin.H{"success": true, "message": ""})
			return
		}
		code := common.GenerateVerificationCode(0)
		if err := common.RegisterVerificationCodeWithKey(email, code, common.PasswordResetPurpose); err != nil {
			common.ReleaseVerificationMail(email, common.PasswordResetPurpose)
			logger.LogError(c.Request.Context(), common.LogText("failed to store password reset token %s: %s", common.EmailLogReference(email), err.Error()))
			c.JSON(http.StatusOK, gin.H{"success": true, "message": ""})
			return
		}
		link := fmt.Sprintf("%s/user/reset?email=%s&token=%s", system_setting.ServerAddress, url.QueryEscape(email), url.QueryEscape(code))
		lang := user.GetSetting().Language
		if lang == "" {
			lang = i18n.StatedLang(c)
		}
		systemName := map[string]any{"SystemName": common.SystemName}
		linkParams := map[string]any{"Link": link}
		subject := i18n.Translate(lang, i18n.MsgEmailPasswordResetSubject, systemName)
		content := fmt.Sprintf("<p>%s</p>"+
			"<p>%s</p>"+
			"<p>%s </p>"+
			"<p>%s</p>",
			i18n.Translate(lang, i18n.MsgEmailPasswordResetGreeting, systemName),
			i18n.Translate(lang, i18n.MsgEmailPasswordResetLink, linkParams),
			i18n.Translate(lang, i18n.MsgEmailPasswordResetLinkFallback, linkParams),
			i18n.Translate(lang, i18n.MsgEmailPasswordResetValidity, map[string]any{"Minutes": common.VerificationValidMinutes}))
		// Deliver in the background: waiting for the mail server only for
		// registered addresses would reveal them through the response time.
		ctx := context.WithoutCancel(c.Request.Context())
		gopool.Go(func() {
			if err := common.SendEmail(subject, email, content); err != nil {
				common.ReleaseVerificationMail(email, common.PasswordResetPurpose)
				logger.LogError(ctx, common.LogText("failed to send password reset email user_id=%d %s", user.Id, common.EmailDeliveryLogText(email, err)))
			}
		})
	} else if err != nil && !errors.Is(err, model.ErrEmailNotFound) {
		logger.LogWarn(c.Request.Context(), common.LogText("skip password reset email %s: %s", common.EmailLogReference(email), err.Error()))
	}
	c.JSON(http.StatusOK, gin.H{
		"success": true,
		"message": "",
	})
}

type PasswordResetRequest struct {
	Email string `json:"email"`
	Token string `json:"token"`
}

func ResetPassword(c *gin.Context) {
	var req PasswordResetRequest
	if err := common.DecodeJson(c.Request.Body, &req); err != nil {
		common.ApiErrorT(c, "Invalid parameters")
		return
	}
	req.Email = strings.TrimSpace(req.Email)
	if req.Email == "" || req.Token == "" {
		common.ApiErrorT(c, "Invalid parameters")
		return
	}
	if !common.ConsumeVerificationCode(req.Email, req.Token, common.PasswordResetPurpose) {
		common.ApiErrorT(c, "Password reset link is invalid or has expired")
		return
	}
	password := common.GenerateVerificationCode(12)
	err := model.ResetUserPasswordByEmail(req.Email, password)
	if err != nil {
		if errors.Is(err, model.ErrEmailNotFound) || errors.Is(err, model.ErrEmailAmbiguous) {
			common.ApiErrorT(c, "Password reset link is invalid or has expired")
			return
		}
		common.ApiError(c, err)
		return
	}
	// Completing the reset proves control of the account, so this client may
	// sign in even while failed guesses from elsewhere hold the account's
	// sign-in limit.
	if user, err := model.GetUniqueUserByEmail(req.Email); err == nil {
		service.WriteLoginDeviceCookie(c, user.Id)
	}
	c.JSON(http.StatusOK, gin.H{
		"success": true,
		"message": "",
		"data":    password,
	})
}

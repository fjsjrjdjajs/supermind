package controller

import (
	"errors"
	"net/http"
	"sort"
	"strconv"
	"strings"

	"github.com/SuperMind/supermind/common"
	"github.com/SuperMind/supermind/model"
	"github.com/SuperMind/supermind/service"
	"github.com/SuperMind/supermind/setting"
	"github.com/SuperMind/supermind/setting/billing_setting"
	"github.com/SuperMind/supermind/setting/console_setting"
	"github.com/SuperMind/supermind/setting/operation_setting"
	"github.com/SuperMind/supermind/setting/ratio_setting"
	"github.com/SuperMind/supermind/setting/request_plugin_setting"
	"github.com/SuperMind/supermind/setting/system_setting"

	"github.com/gin-gonic/gin"
)

func GetOptions(c *gin.Context) {
	var options []*model.Option
	common.OptionMapRWMutex.Lock()
	for k, v := range common.OptionMap {
		if k == "theme.frontend" || k == "billing_setting.billing_mode" || k == "billing_setting.billing_expr" || k == "ResendKeyConfigured" {
			continue
		}
		value := common.Interface2String(v)
		isSensitiveKey := strings.HasSuffix(k, "Token") ||
			strings.HasSuffix(k, "Secret") ||
			strings.HasSuffix(k, "Key") ||
			strings.HasSuffix(k, "secret") ||
			strings.HasSuffix(k, "api_key") ||
			strings.HasSuffix(k, "private_key")
		if isSensitiveKey {
			continue
		}
		options = append(options, &model.Option{
			Key:   k,
			Value: value,
		})
	}
	options = append(options, &model.Option{
		Key: "ResendKeyConfigured", Value: strconv.FormatBool(strings.TrimSpace(common.OptionMap["ResendApiKey"]) != ""),
	})
	common.OptionMapRWMutex.Unlock()
	// Display the same effective expressions used by pricing and settlement,
	// including built-in defaults absent from persisted administrator options.
	for key, values := range map[string]map[string]string{
		"billing_setting.billing_mode": billing_setting.GetBillingModeCopy(),
		"billing_setting.billing_expr": billing_setting.GetBillingExprCopy(),
	} {
		encoded, err := common.Marshal(values)
		if err != nil {
			c.JSON(http.StatusInternalServerError, gin.H{"success": false, "message": err.Error()})
			return
		}
		options = append(options, &model.Option{Key: key, Value: string(encoded)})
	}
	c.JSON(http.StatusOK, gin.H{
		"success": true,
		"message": "",
		"data":    options,
	})
}

type OptionUpdateRequest struct {
	Key           string  `json:"key"`
	Value         any     `json:"value"`
	ExpectedValue *string `json:"expected_value,omitempty"`
}

func UpdateOption(c *gin.Context) {
	var option OptionUpdateRequest
	err := common.DecodeJson(c.Request.Body, &option)
	if err != nil {
		common.ApiErrorStatus(c, http.StatusBadRequest, common.NewMessage("Invalid parameters"))
		return
	}
	// A range can move entirely outside its previous bounds. Accept only the
	// edited check-in fields and commit them together, including enablement.
	if option.Key == "checkin_setting.rewards" {
		fields, ok := option.Value.(map[string]any)
		if !ok || len(fields) == 0 {
			common.ApiErrorT(c, "Invalid parameters")
			return
		}
		changes := make(map[string]string, len(fields))
		for field, value := range fields {
			var valid bool
			switch field {
			case "enabled":
				_, valid = value.(bool)
			case "min_quota", "max_quota":
				_, valid = value.(float64)
			}
			if !valid {
				common.ApiErrorT(c, "Invalid parameters")
				return
			}
			changes["checkin_setting."+field] = common.Interface2String(value)
		}
		if err := model.UpdateOptionsBulk(changes); err != nil {
			common.ApiError(c, err)
			return
		}
		recordManageAudit(c, "option.update", map[string]any{"key": option.Key})
		common.ApiSuccess(c, nil)
		return
	}
	switch option.Value.(type) {
	case bool:
		option.Value = common.Interface2String(option.Value.(bool))
	case float64:
		option.Value = common.Interface2String(option.Value.(float64))
	case int:
		option.Value = common.Interface2String(option.Value.(int))
	case string:
	default:
		// A missing, null, object or array value has no option text form;
		// formatting it would store "<nil>" or "map[...]".
		common.ApiErrorStatus(c, http.StatusBadRequest, common.NewMessage("Invalid parameters"))
		return
	}
	if strings.EqualFold(option.Key, plategaOption) || strings.EqualFold(option.Key, plategaCBROption) {
		common.ApiErrorT(c, "Invalid parameters")
		return
	}
	// The request plugin API validates each instance config.
	if option.Key == request_plugin_setting.InstancesOption {
		common.ApiErrorT(c, "Request plugin instances cannot be changed through the general settings API")
		return
	}
	if option.Key == "TaskPublicAddress" && option.Value.(string) != "" {
		if err := service.ValidateTaskArtifactBaseURL(option.Value.(string)); err != nil {
			common.ApiError(c, err)
			return
		}
	}
	var contentType string
	switch option.Key {
	case "PasswordLoginEnabled":
		// Without another sign-in method nobody, root included, could sign in
		// again to turn password login back on.
		if option.Value == "false" {
			operator, err := model.GetUserById(c.GetInt("id"), false)
			if err != nil || !service.HasLinkedOAuthSignIn(operator) {
				common.ApiErrorT(c, "Password login can be disabled only after another sign-in method is enabled and linked to your account")
				return
			}
		}
	case "EmailVerificationEnabled":
		// Registration would require a code that can never be delivered.
		if option.Value == "true" && !common.EmailDeliveryConfigured() {
			common.ApiErrorT(c, "Cannot enable email verification. Configure email delivery first.")
			return
		}
	case "EmailDomainRestrictionEnabled":
		if option.Value == "true" && len(common.EmailDomainWhitelist) == 0 {
			common.ApiErrorT(c, "Cannot enable the email domain restriction. Enter the allowed email domains first.")
			return
		}
	case "EmailDomainWhitelist":
		// With the restriction on, an empty list would refuse every email address.
		if common.EmailDomainRestrictionEnabled && len(model.ParseEmailDomainWhitelist(option.Value.(string))) == 0 {
			common.ApiErrorT(c, "Turn off the email domain restriction before removing every allowed domain")
			return
		}
	case "TurnstileCheckEnabled":
		if option.Value == "true" && common.TurnstileSiteKey == "" {
			common.ApiErrorT(c, "Cannot enable Turnstile verification. Enter the Turnstile settings first.")
			return
		}
	case "TelegramOAuthEnabled":
		if option.Value == "true" && !system_setting.GetTelegramSettings().IsConfigured() {
			c.JSON(http.StatusOK, gin.H{
				"success": false,
				"code":    "TELEGRAM_OAUTH_NOT_CONFIGURED",
				"message": "Telegram OAuth is not configured or enabled. Please contact your administrator.",
			})
			return
		}
	case "theme.frontend":
		if option.Value != "default" {
			common.ApiErrorT(c, "The Classic frontend has been removed. The theme can only be set to default")
			return
		}
	case "GroupRatio", "group_ratio_setting.group_ratio":
		err = ratio_setting.CheckGroupRatio(option.Value.(string))
		if err != nil {
			common.ApiError(c, err)
			return
		}
	case "GroupGroupRatio", "group_ratio_setting.group_group_ratio":
		err = ratio_setting.CheckGroupGroupRatio(option.Value.(string))
		if err != nil {
			common.ApiError(c, err)
			return
		}
	case operation_setting.ToolPriceOptionKey:
		err = operation_setting.ValidateToolPricesJSON(option.Value.(string))
		if err != nil {
			common.ApiError(c, err)
			return
		}
	case "ModelRequestRateLimitGroup":
		err = setting.CheckModelRequestRateLimitGroup(option.Value.(string))
		if err != nil {
			common.ApiError(c, err)
			return
		}
	case "AutomaticDisableStatusCodes":
		_, err = operation_setting.ParseHTTPStatusCodeRanges(option.Value.(string))
		if err != nil {
			common.ApiError(c, err)
			return
		}
	case "AutomaticRetryStatusCodes":
		_, err = operation_setting.ParseHTTPStatusCodeRanges(option.Value.(string))
		if err != nil {
			common.ApiError(c, err)
			return
		}
	case "billing_setting.billing_expr":
		expressions := make(map[string]string)
		if err = common.UnmarshalJsonStr(option.Value.(string), &expressions); err != nil {
			common.ApiErrorT(c, "Billing expressions must be a JSON object mapping models to expressions: {{error}}", map[string]any{"error": err.Error()})
			return
		}
		models := make([]string, 0, len(expressions))
		for modelName := range expressions {
			models = append(models, modelName)
		}
		sort.Strings(models)
		storedVariants := billing_setting.GetPluginBillingExprCopy()
		for _, modelName := range models {
			variants := make(map[string]any)
			for key, expression := range storedVariants {
				if plugin, name, ok := billing_setting.SplitPluginBillingExprKey(key); ok && name == modelName {
					variants[plugin] = expression
				}
			}
			err = model.ValidateModelPricing(modelName, model.PricingValues{
				"billing_setting.billing_expr":          expressions[modelName],
				billing_setting.PluginBillingExprOption: variants,
			})
			if err != nil {
				common.ApiErrorT(c, "Invalid billing expression for model {{model}}: {{error}}", map[string]any{"model": modelName, "error": err.Error()})
				return
			}
		}
	case billing_setting.PluginBillingExprOption:
		var expressions map[string]string
		if err = common.UnmarshalJsonStr(option.Value.(string), &expressions); err != nil || expressions == nil {
			common.ApiErrorMsg(c, "plugin billing expressions must be a JSON object")
			return
		}
		for key, expression := range expressions {
			plugin, name, valid := billing_setting.SplitPluginBillingExprKey(key)
			if !valid {
				common.ApiErrorMsg(c, "invalid plugin billing expression key: "+key)
				return
			}
			if err = model.ValidateModelPricing(name, model.PricingValues{
				billing_setting.PluginBillingExprOption: map[string]any{plugin: expression},
			}); err != nil {
				common.ApiError(c, err)
				return
			}
		}
	case "console_setting.api_info":
		contentType = "ApiInfo"
	case "console_setting.announcements":
		contentType = "Announcements"
	case "console_setting.faq":
		contentType = "FAQ"
	case "console_setting.uptime_kuma_groups":
		contentType = "UptimeKumaGroups"
	}
	value := option.Value.(string)
	if contentType != "" {
		if err = console_setting.ValidateConsoleSettings(value, contentType); err != nil {
			common.ApiError(c, err)
			return
		}
		err = model.UpdateConsoleList(option.Key, value, option.ExpectedValue)
		if errors.Is(err, model.ErrConsoleListChanged) {
			common.ApiErrorStatus(c, http.StatusConflict, err)
			return
		}
	} else {
		err = model.UpdateOption(option.Key, value)
	}
	if err != nil {
		common.ApiError(c, err)
		return
	}
	// Log only the names of changed settings; their values may contain keys or other secrets.
	recordManageAudit(c, "option.update", map[string]any{
		"key": option.Key,
	})
	c.JSON(http.StatusOK, gin.H{
		"success": true,
		"message": "",
	})
}

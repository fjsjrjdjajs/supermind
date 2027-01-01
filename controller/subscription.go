package controller

import (
	"errors"
	"net/http"
	"strconv"
	"strings"
	"unicode/utf8"

	"github.com/SuperMind/supermind/common"
	"github.com/SuperMind/supermind/logger"
	"github.com/SuperMind/supermind/model"
	"github.com/SuperMind/supermind/relaykit/dto"
	"github.com/SuperMind/supermind/setting/ratio_setting"
	"github.com/gin-gonic/gin"
	"gorm.io/gorm"
)

// ---- Shared types ----

type SubscriptionPlanDTO struct {
	Plan      model.SubscriptionPlan `json:"plan"`
	EpayMoney string                 `json:"epay_money,omitempty"`
}

type BillingPreferenceRequest struct {
	BillingPreference string `json:"billing_preference"`
}

type SubscriptionPayRequest struct {
	PlanId        int      `json:"plan_id"`
	ExpectedPrice *float64 `json:"expected_price,omitempty"`
}

// ---- User APIs ----

func GetSubscriptionPlans(c *gin.Context) {
	var plans []model.SubscriptionPlan
	if err := model.DB.Where("enabled = ?", true).Order("sort_order desc, id desc").Find(&plans).Error; err != nil {
		common.ApiError(c, err)
		return
	}
	result := make([]SubscriptionPlanDTO, 0, len(plans))
	rate, err := model.SubscriptionEpayRate(model.DB)
	if err != nil {
		// Omit the unavailable Epay quote without blocking other methods.
		logger.LogError(c, common.LogText("Failed to load the subscription Epay rate error=%q", err.Error()))
	}
	for _, p := range plans {
		p.NormalizeDefaults()
		record := SubscriptionPlanDTO{Plan: p}
		if money, err := p.EpayAmount(rate); err == nil {
			record.EpayMoney = epayMoney(money)
		}
		result = append(result, record)
	}
	common.ApiSuccess(c, result)
}

func GetSubscriptionSelf(c *gin.Context) {
	userId := c.GetInt("id")
	settingMap, err := model.GetUserSetting(userId, false)
	if err != nil {
		common.ApiErrorT(c, "Database error, please contact the administrator")
		return
	}
	pref := common.NormalizeBillingPreference(settingMap.BillingPreference)

	// Get all subscriptions (including expired)
	allSubscriptions, err := model.GetAllUserSubscriptions(userId)
	if err != nil {
		common.ApiErrorT(c, "Database error, please contact the administrator")
		return
	}

	activeSubscriptions := make([]model.SubscriptionSummary, 0)
	now := common.GetTimestamp()
	for _, summary := range allSubscriptions {
		if sub := summary.Subscription; sub.Status == "active" && sub.EndTime > now {
			activeSubscriptions = append(activeSubscriptions, summary)
		}
	}

	common.ApiSuccess(c, gin.H{
		"billing_preference": pref,
		"subscriptions":      activeSubscriptions, // all active subscriptions
		"all_subscriptions":  allSubscriptions,    // all subscriptions including expired
	})
}

func UpdateSubscriptionPreference(c *gin.Context) {
	userId := c.GetInt("id")
	var req BillingPreferenceRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		common.ApiErrorT(c, "Invalid parameters")
		return
	}
	pref := common.NormalizeBillingPreference(req.BillingPreference)

	err := model.UpdateUserSetting(userId, func(s *dto.UserSetting, _ int) error {
		s.BillingPreference = pref
		return nil
	})
	if err != nil {
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, gin.H{"billing_preference": pref})
}

func subscriptionPurchaseError(c *gin.Context, err error) {
	switch {
	case errors.Is(err, model.ErrSubscriptionPriceChanged):
		common.ApiErrorStatus(c, http.StatusOK, err, gin.H{"code": "PRICE_CHANGED"})
	case errors.Is(err, model.ErrSubscriptionPlanDisabled):
		common.ApiErrorStatus(c, http.StatusOK, err, gin.H{"code": "PLAN_DISABLED"})
	default:
		var message *common.Message
		if errors.As(err, &message) {
			common.ApiError(c, err)
			return
		}
		logger.LogError(c.Request.Context(), common.LogText("Subscription purchase failed user_id=%d error=%q", c.GetInt("id"), err.Error()))
		common.ApiErrorT(c, "Failed to create order")
	}
}

func failSubscriptionCheckout(c *gin.Context, order *model.SubscriptionOrder) {
	if err := model.ClosePendingSubscriptionOrder(order.TradeNo, order.PaymentProvider, common.TopUpStatusFailed); err != nil {
		logger.LogError(c.Request.Context(), common.LogText("Failed to close subscription order trade_no=%s provider=%s error=%q", order.TradeNo, order.PaymentProvider, err.Error()))
	}
	paymentError(c, common.NewMessage("Failed to start payment"))
}

func SubscriptionRequestBalancePay(c *gin.Context) {
	userId := c.GetInt("id")
	var req SubscriptionPayRequest
	if err := c.ShouldBindJSON(&req); err != nil || req.PlanId <= 0 {
		common.ApiErrorT(c, "Invalid parameters")
		return
	}

	if err := model.PurchaseSubscriptionWithBalance(userId, req.PlanId, req.ExpectedPrice); err != nil {
		subscriptionPurchaseError(c, err)
		return
	}
	common.ApiSuccess(c, nil)
}

// ---- Admin APIs ----

func AdminListSubscriptionPlans(c *gin.Context) {
	plans, err := model.ListAdminSubscriptionPlans()
	if err != nil {
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, plans)
}

type AdminUpsertSubscriptionPlanRequest struct {
	Plan            model.SubscriptionPlan `json:"plan"`
	KeepTotalAmount bool                   `json:"keep_total_amount"`
}

const (
	subscriptionPlanTitleLimit    = 40
	subscriptionPlanSubtitleLimit = 120
	subscriptionPlanPriceLimit    = 9999
)

// A full update may carry legacy text. Compare it with the stored value and
// leave that column out of the write so a concurrent rename cannot be undone.
func (req *AdminUpsertSubscriptionPlanRequest) validateText(tx *gorm.DB, updates map[string]any) error {
	title := strings.TrimSpace(req.Plan.Title)
	if title == "" {
		return common.NewMessage("Subscription plan title cannot be empty")
	}
	longTitle := utf8.RuneCountInString(title) > subscriptionPlanTitleLimit
	longSubtitle := utf8.RuneCountInString(req.Plan.Subtitle) > subscriptionPlanSubtitleLimit
	var stored model.SubscriptionPlan
	if tx != nil && (longTitle || longSubtitle) {
		if err := tx.Select("title", "subtitle").First(&stored, req.Plan.Id).Error; err != nil {
			if errors.Is(err, gorm.ErrRecordNotFound) {
				return model.ErrSubscriptionPlanNotFound
			}
			return err
		}
	}
	if longTitle && req.Plan.Title != stored.Title {
		return common.NewMessage("Plan title must be {{max}} characters or fewer", map[string]any{"max": subscriptionPlanTitleLimit})
	}
	if longSubtitle && req.Plan.Subtitle != stored.Subtitle {
		return common.NewMessage("Plan subtitle must be {{max}} characters or fewer", map[string]any{"max": subscriptionPlanSubtitleLimit})
	}
	if !longTitle {
		normalized, err := common.NormalizeCatalogName(title)
		if err != nil {
			return err
		}
		req.Plan.Title = normalized
		if updates != nil {
			updates["title"] = normalized
		}
	}
	if updates != nil && !longSubtitle {
		updates["subtitle"] = req.Plan.Subtitle
	}
	return nil
}

// subscriptionPlanDurationError checks the duration when a plan is saved. A
// gateway charges the buyer before the subscription is created, so a duration
// that no subscription can take would keep the payment and grant nothing.
func subscriptionPlanDurationError(plan *model.SubscriptionPlan) string {
	switch plan.DurationUnit {
	case model.SubscriptionDurationYear, model.SubscriptionDurationMonth, model.SubscriptionDurationDay, model.SubscriptionDurationHour:
	case model.SubscriptionDurationCustom:
		if plan.CustomSeconds <= 0 {
			return "Custom duration must be greater than 0 seconds"
		}
	default:
		return "Invalid duration unit"
	}
	if plan.ValidateDuration() != nil {
		return "Invalid parameters"
	}
	return ""
}

func AdminCreateSubscriptionPlan(c *gin.Context) {
	var req AdminUpsertSubscriptionPlanRequest
	req.Plan.Enabled = true
	if err := c.ShouldBindJSON(&req); err != nil {
		common.ApiErrorT(c, "Invalid parameters")
		return
	}
	req.Plan.Id = 0
	if err := req.validateText(nil, nil); err != nil {
		common.ApiError(c, err)
		return
	}
	if req.Plan.PriceAmount < 0 {
		common.ApiErrorT(c, "Price cannot be negative")
		return
	}
	if req.Plan.PriceAmount > subscriptionPlanPriceLimit {
		common.ApiErrorT(c, "Price cannot exceed 9999")
		return
	}
	if req.Plan.Currency == "" {
		req.Plan.Currency = "USD"
	}
	req.Plan.Currency = "USD"
	if req.Plan.AllowBalancePay == nil {
		req.Plan.AllowBalancePay = common.GetPointer(true)
	}
	if req.Plan.AllowWalletOverflow == nil {
		req.Plan.AllowWalletOverflow = common.GetPointer(true)
	}
	if req.Plan.DurationUnit == "" {
		req.Plan.DurationUnit = model.SubscriptionDurationMonth
	}
	if req.Plan.DurationValue <= 0 && req.Plan.DurationUnit != model.SubscriptionDurationCustom {
		req.Plan.DurationValue = 1
	}
	if message := subscriptionPlanDurationError(&req.Plan); message != "" {
		common.ApiErrorT(c, message)
		return
	}
	if req.Plan.MaxPurchasePerUser < 0 {
		common.ApiErrorT(c, "Purchase limit cannot be negative")
		return
	}
	if req.Plan.TotalAmount < 0 {
		common.ApiErrorT(c, "Total quota cannot be negative")
		return
	}
	if req.Plan.TotalAmount > common.MaxWalletQuota {
		common.ApiErrorT(c, "The plan allowance exceeds the supported limit.")
		return
	}
	req.Plan.UpgradeGroup = strings.TrimSpace(req.Plan.UpgradeGroup)
	if req.Plan.UpgradeGroup != "" {
		if _, ok := ratio_setting.GetGroupRatioCopy()[req.Plan.UpgradeGroup]; !ok {
			common.ApiErrorT(c, "Upgrade group does not exist")
			return
		}
	}
	req.Plan.DowngradeGroup = strings.TrimSpace(req.Plan.DowngradeGroup)
	if req.Plan.DowngradeGroup != "" {
		if _, ok := ratio_setting.GetGroupRatioCopy()[req.Plan.DowngradeGroup]; !ok {
			common.ApiErrorT(c, "Downgrade group does not exist")
			return
		}
	}
	req.Plan.QuotaResetPeriod = model.NormalizeResetPeriod(req.Plan.QuotaResetPeriod)
	if req.Plan.QuotaResetPeriod == model.SubscriptionResetCustom && req.Plan.QuotaResetCustomSeconds <= 0 {
		common.ApiErrorT(c, "Custom reset cycle must be greater than 0 seconds")
		return
	}
	enabled := req.Plan.Enabled
	err := model.DB.Transaction(func(tx *gorm.DB) error {
		if err := tx.Create(&req.Plan).Error; err != nil || enabled {
			return err
		}
		// Create applies the column's default (true) to a zero bool. Keep
		// explicitly disabled plans out of the catalog from the first commit.
		return tx.Model(&req.Plan).UpdateColumn("enabled", false).Error
	})
	if err != nil {
		common.ApiError(c, err)
		return
	}
	model.InvalidateSubscriptionPlanCache(req.Plan.Id)
	common.ApiSuccess(c, req.Plan)
}

func AdminUpdateSubscriptionPlan(c *gin.Context) {
	id, _ := strconv.Atoi(c.Param("id"))
	if id <= 0 {
		common.ApiErrorT(c, "Invalid ID")
		return
	}
	var req AdminUpsertSubscriptionPlanRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		common.ApiErrorT(c, "Invalid parameters")
		return
	}
	if req.Plan.PriceAmount < 0 {
		common.ApiErrorT(c, "Price cannot be negative")
		return
	}
	if req.Plan.PriceAmount > subscriptionPlanPriceLimit {
		common.ApiErrorT(c, "Price cannot exceed 9999")
		return
	}
	req.Plan.Id = id
	if req.Plan.Currency == "" {
		req.Plan.Currency = "USD"
	}
	req.Plan.Currency = "USD"
	if req.Plan.DurationUnit == "" {
		req.Plan.DurationUnit = model.SubscriptionDurationMonth
	}
	if req.Plan.DurationValue <= 0 && req.Plan.DurationUnit != model.SubscriptionDurationCustom {
		req.Plan.DurationValue = 1
	}
	if message := subscriptionPlanDurationError(&req.Plan); message != "" {
		common.ApiErrorT(c, message)
		return
	}
	if req.Plan.MaxPurchasePerUser < 0 {
		common.ApiErrorT(c, "Purchase limit cannot be negative")
		return
	}
	if req.Plan.TotalAmount < 0 {
		common.ApiErrorT(c, "Total quota cannot be negative")
		return
	}
	if !req.KeepTotalAmount && req.Plan.TotalAmount > common.MaxWalletQuota {
		common.ApiErrorT(c, "The plan allowance exceeds the supported limit.")
		return
	}
	req.Plan.UpgradeGroup = strings.TrimSpace(req.Plan.UpgradeGroup)
	if req.Plan.UpgradeGroup != "" {
		if _, ok := ratio_setting.GetGroupRatioCopy()[req.Plan.UpgradeGroup]; !ok {
			common.ApiErrorT(c, "Upgrade group does not exist")
			return
		}
	}
	req.Plan.DowngradeGroup = strings.TrimSpace(req.Plan.DowngradeGroup)
	if req.Plan.DowngradeGroup != "" {
		if _, ok := ratio_setting.GetGroupRatioCopy()[req.Plan.DowngradeGroup]; !ok {
			common.ApiErrorT(c, "Downgrade group does not exist")
			return
		}
	}
	req.Plan.QuotaResetPeriod = model.NormalizeResetPeriod(req.Plan.QuotaResetPeriod)
	if req.Plan.QuotaResetPeriod == model.SubscriptionResetCustom && req.Plan.QuotaResetCustomSeconds <= 0 {
		common.ApiErrorT(c, "Custom reset cycle must be greater than 0 seconds")
		return
	}

	err := model.DB.Transaction(func(tx *gorm.DB) error {
		// update plan (allow zero values updates with map)
		updateMap := map[string]any{
			"price_amount":               req.Plan.PriceAmount,
			"currency":                   req.Plan.Currency,
			"duration_unit":              req.Plan.DurationUnit,
			"duration_value":             req.Plan.DurationValue,
			"custom_seconds":             req.Plan.CustomSeconds,
			"enabled":                    req.Plan.Enabled,
			"sort_order":                 req.Plan.SortOrder,
			"stripe_price_id":            req.Plan.StripePriceId,
			"creem_product_id":           req.Plan.CreemProductId,
			"waffo_pancake_product_id":   req.Plan.WaffoPancakeProductId,
			"max_purchase_per_user":      req.Plan.MaxPurchasePerUser,
			"upgrade_group":              req.Plan.UpgradeGroup,
			"downgrade_group":            req.Plan.DowngradeGroup,
			"quota_reset_period":         req.Plan.QuotaResetPeriod,
			"quota_reset_custom_seconds": req.Plan.QuotaResetCustomSeconds,
			"updated_at":                 common.GetTimestamp(),
		}
		if err := req.validateText(tx, updateMap); err != nil {
			return err
		}
		if !req.KeepTotalAmount {
			updateMap["total_amount"] = req.Plan.TotalAmount
		}
		if req.Plan.AllowBalancePay != nil {
			updateMap["allow_balance_pay"] = *req.Plan.AllowBalancePay
		}
		if req.Plan.AllowWalletOverflow != nil {
			updateMap["allow_wallet_overflow"] = *req.Plan.AllowWalletOverflow
		}
		return model.UpdateSubscriptionPlan(tx, id, updateMap)
	})
	if err != nil {
		common.ApiError(c, err)
		return
	}
	model.InvalidateSubscriptionPlanCache(id)
	common.ApiSuccess(c, nil)
}

type AdminUpdateSubscriptionPlanStatusRequest struct {
	Enabled *bool `json:"enabled"`
}

func AdminUpdateSubscriptionPlanStatus(c *gin.Context) {
	id, _ := strconv.Atoi(c.Param("id"))
	if id <= 0 {
		common.ApiErrorT(c, "Invalid ID")
		return
	}
	var req AdminUpdateSubscriptionPlanStatusRequest
	if err := c.ShouldBindJSON(&req); err != nil || req.Enabled == nil {
		common.ApiErrorT(c, "Invalid parameters")
		return
	}
	if err := model.UpdateSubscriptionPlan(model.DB, id, map[string]any{"enabled": *req.Enabled}); err != nil {
		common.ApiError(c, err)
		return
	}
	model.InvalidateSubscriptionPlanCache(id)
	common.ApiSuccess(c, nil)
}

func AdminDeleteSubscriptionPlan(c *gin.Context) {
	id, err := strconv.Atoi(c.Param("id"))
	if err != nil || id <= 0 {
		common.ApiErrorStatus(c, http.StatusBadRequest, common.NewMessage("Invalid ID"))
		return
	}
	err = model.DeleteSubscriptionPlan(id)
	switch {
	case err == nil:
		common.ApiSuccess(c, nil)
	case errors.Is(err, model.ErrSubscriptionPlanNotFound):
		common.ApiErrorStatus(c, http.StatusNotFound, err)
	case errors.Is(err, model.ErrSubscriptionPlanInUse):
		common.ApiErrorStatus(c, http.StatusConflict, err, gin.H{"code": "PLAN_IN_USE"})
	default:
		logger.LogError(c.Request.Context(), common.LogText("Failed to delete subscription plan id=%d error=%q", id, err.Error()))
		common.ApiErrorStatus(c, http.StatusInternalServerError, common.NewMessage("Failed to delete subscription plan"))
	}
}

type AdminBindSubscriptionRequest struct {
	UserId int `json:"user_id"`
	PlanId int `json:"plan_id"`
}

func AdminBindSubscription(c *gin.Context) {
	var req AdminBindSubscriptionRequest
	if err := c.ShouldBindJSON(&req); err != nil || req.UserId <= 0 || req.PlanId <= 0 {
		common.ApiErrorT(c, "Invalid parameters")
		return
	}
	if !requireManageableUser(c, req.UserId) {
		return
	}
	msg, err := model.AdminBindSubscription(req.UserId, req.PlanId, "")
	if err != nil {
		common.ApiError(c, err)
		return
	}
	subscriptionChangeSuccess(c, msg)
}

// subscriptionChangeSuccess replies to an admin subscription change. notice
// tells the admin how the user's group changes, when it does.
func subscriptionChangeSuccess(c *gin.Context, notice *common.Message) {
	if notice == nil {
		common.ApiSuccess(c, nil)
		return
	}
	data := notice.Fields()
	data["message"] = notice.Error()
	common.ApiSuccess(c, data)
}

// ---- Admin: user subscription management ----

func AdminListUserSubscriptions(c *gin.Context) {
	userId, _ := strconv.Atoi(c.Param("id"))
	if userId <= 0 {
		common.ApiErrorT(c, "Invalid user ID")
		return
	}
	if !requireManageableUser(c, userId) {
		return
	}
	subs, err := model.GetAllUserSubscriptions(userId)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, subs)
}

type AdminCreateUserSubscriptionRequest struct {
	PlanId int `json:"plan_id"`
}

type AdminResetSubscriptionRequest struct {
	PlanId           int   `json:"plan_id"`
	AdvanceResetTime *bool `json:"advance_reset_time"`
}

func resolveAdvanceResetTime(value *bool) bool {
	if value == nil {
		return true
	}
	return *value
}

func recordSubscriptionResetUserLogs(c *gin.Context, result *model.SubscriptionResetResult, adminInfo *model.AuditAdminInfo) {
	if result == nil || result.ResetCount == 0 {
		return
	}
	const action = "subscription.user_quota_reset"
	params := map[string]any{"plan_id": result.PlanId, "plan_title": result.PlanTitle}
	operation := model.AuditOperation{Action: action, Params: params}
	content := auditContentEN(action, params)
	for _, userId := range result.AffectedUserIds {
		model.RecordLogWithAdminInfo(userId, model.LogTypeManage, content, adminInfo, &operation, c)
	}
}

// AdminCreateUserSubscription creates a new user subscription from a plan (no payment).
func AdminCreateUserSubscription(c *gin.Context) {
	userId, _ := strconv.Atoi(c.Param("id"))
	if userId <= 0 {
		common.ApiErrorT(c, "Invalid user ID")
		return
	}
	var req AdminCreateUserSubscriptionRequest
	if err := c.ShouldBindJSON(&req); err != nil || req.PlanId <= 0 {
		common.ApiErrorT(c, "Invalid parameters")
		return
	}
	if !requireManageableUser(c, userId) {
		return
	}
	msg, err := model.AdminBindSubscription(userId, req.PlanId, "")
	if err != nil {
		common.ApiError(c, err)
		return
	}
	subscriptionChangeSuccess(c, msg)
}

func AdminResetUserSubscriptionsByPlan(c *gin.Context) {
	userId, _ := strconv.Atoi(c.Param("id"))
	if userId <= 0 {
		common.ApiErrorT(c, "Invalid user ID")
		return
	}
	var req AdminResetSubscriptionRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		common.ApiErrorT(c, "Invalid parameters")
		return
	}
	if req.PlanId <= 0 {
		common.ApiErrorT(c, "Invalid parameters")
		return
	}
	if !requireManageableUser(c, userId) {
		return
	}
	advanceResetTime := resolveAdvanceResetTime(req.AdvanceResetTime)
	result, err := model.AdminResetUserSubscriptionsByPlan(userId, req.PlanId, advanceResetTime)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	recordSubscriptionResetUserLogs(c, result, auditOperatorInfo(c))
	recordManageAuditFor(c, userId, "subscription.user_plan_reset", map[string]any{
		"target_user_id":     userId,
		"plan_id":            result.PlanId,
		"plan_title":         result.PlanTitle,
		"reset_count":        result.ResetCount,
		"user_count":         result.UserCount,
		"advance_reset_time": result.AdvanceResetTime,
	})
	common.ApiSuccess(c, result)
}

func AdminResetPlanSubscriptions(c *gin.Context) {
	planId, _ := strconv.Atoi(c.Param("id"))
	if planId <= 0 {
		common.ApiErrorT(c, "Invalid ID")
		return
	}
	var req AdminResetSubscriptionRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		common.ApiErrorT(c, "Invalid parameters")
		return
	}
	advanceResetTime := resolveAdvanceResetTime(req.AdvanceResetTime)
	// A plan-wide reset follows the per-user rules: an administrator other than
	// root resets only subscriptions of users of a lower role, never their own,
	// and the response reports the ones skipped.
	operator := model.SubscriptionResetOperator{UserId: c.GetInt("id"), Role: c.GetInt("role")}
	result, err := model.AdminResetPlanSubscriptions(planId, operator, advanceResetTime)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	recordSubscriptionResetUserLogs(c, result, auditOperatorInfo(c))
	common.SysLog(common.LogText("admin reset subscription plan %d quota: reset_count=%d skipped_count=%d user_count=%d advance_reset_time=%t",
		result.PlanId, result.ResetCount, result.SkippedCount, result.UserCount, result.AdvanceResetTime))
	recordManageAudit(c, "subscription.plan_reset", map[string]any{
		"plan_id":            result.PlanId,
		"plan_title":         result.PlanTitle,
		"reset_count":        result.ResetCount,
		"user_count":         result.UserCount,
		"advance_reset_time": result.AdvanceResetTime,
	})
	common.ApiSuccess(c, result)
}

// AdminInvalidateUserSubscription cancels a user subscription immediately.
func AdminInvalidateUserSubscription(c *gin.Context) {
	subId, _ := strconv.Atoi(c.Param("id"))
	if subId <= 0 {
		common.ApiErrorT(c, "Invalid subscription ID")
		return
	}
	ownerId, err := model.GetUserSubscriptionOwnerId(subId)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	if !requireManageableUser(c, ownerId) {
		return
	}
	msg, err := model.AdminInvalidateUserSubscription(subId)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	subscriptionChangeSuccess(c, msg)
}

// AdminDeleteUserSubscription hard-deletes a user subscription.
func AdminDeleteUserSubscription(c *gin.Context) {
	subId, _ := strconv.Atoi(c.Param("id"))
	if subId <= 0 {
		common.ApiErrorT(c, "Invalid subscription ID")
		return
	}
	ownerId, err := model.GetUserSubscriptionOwnerId(subId)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	if !requireManageableUser(c, ownerId) {
		return
	}
	msg, err := model.AdminDeleteUserSubscription(subId)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	subscriptionChangeSuccess(c, msg)
}

type AdminCompleteSubscriptionOrderRequest struct {
	TradeNo string `json:"trade_no"`
}

// AdminCompleteSubscriptionOrder completes a pending subscription order whose payment an administrator
// confirmed with the payment provider, as AdminCompleteTopUp does for top-ups. Completing an order that
// is already complete grants nothing more.
func AdminCompleteSubscriptionOrder(c *gin.Context) {
	var req AdminCompleteSubscriptionOrderRequest
	if err := c.ShouldBindJSON(&req); err != nil || req.TradeNo == "" {
		common.ApiErrorT(c, "Invalid parameters")
		return
	}
	order := model.GetSubscriptionOrderByTradeNo(req.TradeNo)
	if order == nil {
		common.ApiErrorT(c, "Subscription order does not exist")
		return
	}
	// Completing an order grants its owner the plan, so an admin cannot complete their own.
	if !requireManageableUser(c, order.UserId) {
		return
	}
	// A Stripe plan checkout creates a Stripe subscription that renews every cycle while the gateway
	// grants the plan once. Only AdminVerifyStripePayment, which reads the Checkout Session, can find
	// that subscription and turn its renewal off before the order completes.
	if order.PaymentProvider == model.PaymentProviderStripe {
		common.ApiErrorT(c, "Complete Stripe plan orders through Stripe payment verification with the Checkout Session ID. It also turns off the Stripe subscription's renewal.")
		return
	}

	LockOrder(req.TradeNo)
	defer UnlockOrder(req.TradeNo)
	payload := common.GetJsonString(map[string]any{"completed_by_admin_id": c.GetInt("id")})
	err := model.CompleteSubscriptionOrder(req.TradeNo, payload, "", "")
	if errors.Is(err, model.ErrSubscriptionOrderStatusInvalid) {
		common.ApiErrorT(c, "Order is not pending payment and cannot be completed")
		return
	}
	if err != nil {
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, nil)
}

package controller

import (
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"testing"

	"github.com/SuperMind/supermind/common"
	"github.com/SuperMind/supermind/middleware"
	"github.com/SuperMind/supermind/model"
	"github.com/SuperMind/supermind/setting/operation_setting"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestCreateSubscriptionPlanRespectsVisibility(t *testing.T) {
	db := setupManageUserTestDB(t)
	require.NoError(t, db.AutoMigrate(&model.SubscriptionPlan{}, &model.SystemTask{}))
	for _, tc := range []struct {
		body    string
		enabled bool
	}{
		{`{"plan":{"title":"Draft","enabled":false}}`, false},
		{`{"plan":{"title":"Published"}}`, true},
	} {
		rec := httptest.NewRecorder()
		ctx, _ := gin.CreateTestContext(rec)
		ctx.Request = httptest.NewRequest(http.MethodPost, "/", strings.NewReader(tc.body))
		AdminCreateSubscriptionPlan(ctx)
		var result struct {
			Success bool
			Data    model.SubscriptionPlan
		}
		require.NoError(t, common.Unmarshal(rec.Body.Bytes(), &result))
		require.True(t, result.Success, rec.Body.String())
		var plan model.SubscriptionPlan
		require.NoError(t, db.First(&plan, result.Data.Id).Error)
		require.Equal(t, tc.enabled, plan.Enabled)
		require.Equal(t, tc.enabled, result.Data.Enabled)
	}
}

func TestSubscriptionSelfDoesNotReportMissingHistoryAsEmpty(t *testing.T) {
	db := setupManageUserTestDB(t)
	rec := httptest.NewRecorder()
	ctx, _ := gin.CreateTestContext(rec)
	ctx.Set("id", 7)
	// This fixture has users but no subscription storage.
	GetSubscriptionSelf(ctx)
	var result struct {
		Success bool
		Message string
	}
	require.NoError(t, common.Unmarshal(rec.Body.Bytes(), &result))
	require.False(t, result.Success)
	require.NotEmpty(t, result.Message)
	require.NoError(t, db.AutoMigrate(&model.UserSubscription{}))
	rec = httptest.NewRecorder()
	ctx, _ = gin.CreateTestContext(rec)
	ctx.Set("id", 7)
	GetSubscriptionSelf(ctx)
	require.NoError(t, common.Unmarshal(rec.Body.Bytes(), &result))
	require.True(t, result.Success)
}

func TestSearchUsersReportsAssignedSubscriptions(t *testing.T) {
	db := setupManageUserTestDB(t)
	require.NoError(t, db.AutoMigrate(&model.SubscriptionPlan{}, &model.UserSubscription{}))
	for _, name := range []string{"member-one", "member-two"} {
		require.NoError(t, db.Create(&model.User{Username: name, AffCode: name, Password: "hash"}).Error)
	}
	plan := model.SubscriptionPlan{Title: "Team"}
	require.NoError(t, db.Create(&plan).Error)
	require.NoError(t, db.Create(&model.UserSubscription{UserId: 2, PlanId: plan.Id, Status: "active", EndTime: common.GetTimestamp() + 3600}).Error)
	rec := httptest.NewRecorder()
	ctx, _ := gin.CreateTestContext(rec)
	ctx.Request = httptest.NewRequest(http.MethodGet, "/api/user/search?keyword=member&active_subscription=true&page_size=1", nil)
	SearchUsers(ctx)
	var result struct {
		Success bool
		Data    struct {
			Total int
			Items []model.UserListItem
		}
	}
	require.NoError(t, common.Unmarshal(rec.Body.Bytes(), &result))
	require.True(t, result.Success, rec.Body.String())
	require.Equal(t, 1, result.Data.Total)
	require.Len(t, result.Data.Items, 1)
	user := result.Data.Items[0]
	require.Equal(t, "member-two", user.Username)
	require.Len(t, user.ActiveSubscriptions, 1)
	require.Equal(t, plan.Title, user.ActiveSubscriptions[0].Title)
}

// Admin subscription and manual top-up actions change a user's quota or group,
// so they follow the same role hierarchy as other user management: an admin
// cannot apply them to their own account or to another admin or root.
func TestAdminSubscriptionActionsRespectRoleHierarchy(t *testing.T) {
	db := setupManageUserTestDB(t)
	require.NoError(t, db.AutoMigrate(&model.SubscriptionPlan{}, &model.UserSubscription{}, &model.TopUp{}))
	admin := model.User{Username: "sub-admin", AffCode: "sub-admin", Password: "hash", Role: common.RoleAdminUser, Status: common.UserStatusEnabled}
	root := model.User{Username: "sub-root", AffCode: "sub-root", Password: "hash", Role: common.RoleRootUser, Status: common.UserStatusEnabled}
	member := model.User{Username: "sub-member", AffCode: "sub-member", Password: "hash", Role: common.RoleCommonUser, Status: common.UserStatusEnabled}
	for _, user := range []*model.User{&admin, &root, &member} {
		require.NoError(t, db.Create(user).Error)
	}
	plan := model.SubscriptionPlan{Title: "Grant", Enabled: true, DurationUnit: "month", DurationValue: 1, TotalAmount: 1000}
	require.NoError(t, db.Create(&plan).Error)
	rootSub := model.UserSubscription{UserId: root.Id, PlanId: plan.Id, Status: "active", EndTime: common.GetTimestamp() + 3600}
	require.NoError(t, db.Create(&rootSub).Error)
	require.NoError(t, db.Create(&model.TopUp{UserId: admin.Id, Amount: 10, Money: 10, TradeNo: "admin-own-order", PaymentProvider: model.PaymentProviderEpay, Status: common.TopUpStatusPending, CreateTime: common.GetTimestamp()}).Error)

	call := func(handler gin.HandlerFunc, param string, body string) bool {
		rec := httptest.NewRecorder()
		ctx, _ := gin.CreateTestContext(rec)
		ctx.Set("id", admin.Id)
		ctx.Set("role", common.RoleAdminUser)
		ctx.Params = gin.Params{{Key: "id", Value: param}}
		ctx.Request = httptest.NewRequest(http.MethodPost, "/", strings.NewReader(body))
		ctx.Request.Header.Set("Content-Type", "application/json")
		handler(ctx)
		var result struct{ Success bool }
		require.NoError(t, common.Unmarshal(rec.Body.Bytes(), &result), rec.Body.String())
		return result.Success
	}
	bind := func(userId int) string {
		return `{"user_id":` + strconv.Itoa(userId) + `,"plan_id":` + strconv.Itoa(plan.Id) + `}`
	}
	planBody := `{"plan_id":` + strconv.Itoa(plan.Id) + `}`

	require.False(t, call(AdminBindSubscription, "", bind(admin.Id)), "admin binds a plan to themselves")
	require.False(t, call(AdminBindSubscription, "", bind(root.Id)), "admin binds a plan to root")
	require.False(t, call(AdminCreateUserSubscription, strconv.Itoa(admin.Id), planBody))
	require.False(t, call(AdminResetUserSubscriptionsByPlan, strconv.Itoa(root.Id), planBody))
	require.False(t, call(AdminInvalidateUserSubscription, strconv.Itoa(rootSub.Id), ""))
	require.False(t, call(AdminDeleteUserSubscription, strconv.Itoa(rootSub.Id), ""))
	require.False(t, call(AdminCompleteTopUp, "", `{"trade_no":"admin-own-order"}`))

	var subscriptions int64
	require.NoError(t, db.Model(&model.UserSubscription{}).Where("user_id = ?", admin.Id).Count(&subscriptions).Error)
	require.Zero(t, subscriptions)
	var stored model.UserSubscription
	require.NoError(t, db.First(&stored, rootSub.Id).Error)
	require.Equal(t, "active", stored.Status)
	require.Equal(t, common.TopUpStatusPending, model.GetTopUpByTradeNo("admin-own-order").Status)

	require.True(t, call(AdminBindSubscription, "", bind(member.Id)), "admin manages an ordinary user")
}

// An administrator completes a subscription order whose payment they confirmed with the provider, for
// example one paid before webhooks verified it, through the admin route with its role checks.
func TestAdminCompleteSubscriptionOrderRequiresAdminAndRespectsRoleHierarchy(t *testing.T) {
	db := setupManageUserTestDB(t)
	require.NoError(t, db.AutoMigrate(&model.SubscriptionPlan{}, &model.UserSubscription{}, &model.SubscriptionOrder{}, &model.TopUp{}))
	root := model.User{Username: "order-root", AffCode: "order-root", Password: "hash", Role: common.RoleRootUser, Status: common.UserStatusEnabled, AuthVersion: 1}
	admin := model.User{Username: "order-admin", AffCode: "order-admin", Password: "hash", Role: common.RoleAdminUser, Status: common.UserStatusEnabled, AuthVersion: 1}
	member := model.User{Username: "order-member", AffCode: "order-member", Password: "hash", Role: common.RoleCommonUser, Status: common.UserStatusEnabled, AuthVersion: 1}
	for _, user := range []*model.User{&root, &admin, &member} {
		require.NoError(t, db.Create(user).Error)
	}
	plan := model.SubscriptionPlan{Title: "Paid plan", PriceAmount: 20, Currency: "USD", Enabled: true, DurationUnit: "month", DurationValue: 1, TotalAmount: 1000}
	require.NoError(t, db.Create(&plan).Error)
	model.InvalidateSubscriptionPlanCache(plan.Id)
	for _, order := range []model.SubscriptionOrder{
		{UserId: member.Id, TradeNo: "sub_ref_member", Status: common.TopUpStatusPending},
		{UserId: admin.Id, TradeNo: "sub_ref_admin", Status: common.TopUpStatusPending},
		{UserId: member.Id, TradeNo: "sub_ref_expired", Status: common.TopUpStatusExpired},
	} {
		order.PlanId, order.Money, order.PaymentMethod, order.PaymentProvider = plan.Id, 20, "alipay", model.PaymentProviderEpay
		require.NoError(t, db.Create(&order).Error)
	}
	stripeOrder := model.SubscriptionOrder{UserId: member.Id, TradeNo: "sub_ref_stripe", Status: common.TopUpStatusPending,
		PlanId: plan.Id, Money: 20, PaymentMethod: model.PaymentMethodStripe, PaymentProvider: model.PaymentProviderStripe}
	require.NoError(t, db.Create(&stripeOrder).Error)

	router := gin.New()
	router.Use(middleware.RequestId())
	router.POST("/api/subscription/admin/orders/complete", middleware.AdminAuth(), AdminCompleteSubscriptionOrder)
	tokens := map[int]string{}
	for _, user := range []model.User{root, admin, member} {
		tokens[user.Id], _ = createScopedAccessToken(t, user.Id, 0, "billing:write")
	}
	complete := func(operatorId int, tradeNo string) (int, bool, string) {
		recorder := httptest.NewRecorder()
		request := httptest.NewRequest(http.MethodPost, "/api/subscription/admin/orders/complete", strings.NewReader(`{"trade_no":"`+tradeNo+`"}`))
		request.Header.Set("Content-Type", "application/json")
		if operatorId != 0 {
			request.Header.Set("Authorization", "Bearer "+tokens[operatorId])
		}
		router.ServeHTTP(recorder, request)
		var result struct {
			Success bool   `json:"success"`
			Message string `json:"message"`
		}
		require.NoError(t, common.Unmarshal(recorder.Body.Bytes(), &result), recorder.Body.String())
		return recorder.Code, result.Success, result.Message
	}
	subscriptionsOf := func(userId int) int64 {
		var count int64
		require.NoError(t, db.Model(&model.UserSubscription{}).Where("user_id = ?", userId).Count(&count).Error)
		return count
	}

	status, success, _ := complete(0, "sub_ref_member")
	assert.Equal(t, http.StatusUnauthorized, status)
	assert.False(t, success)
	status, success, _ = complete(member.Id, "sub_ref_member")
	assert.Equal(t, http.StatusForbidden, status)
	assert.False(t, success)
	_, success, message := complete(admin.Id, "sub_ref_admin")
	assert.False(t, success, "an admin completes their own order")
	assert.Equal(t, "No permission to update users of same or higher permission level", message)
	_, success, message = complete(admin.Id, "sub_ref_missing")
	assert.False(t, success)
	assert.Equal(t, "Subscription order does not exist", message)
	_, success, message = complete(admin.Id, "sub_ref_expired")
	assert.False(t, success)
	assert.Equal(t, "Order is not pending payment and cannot be completed", message)
	// Completing a Stripe order here would leave its Stripe subscription renewing every cycle.
	_, success, message = complete(admin.Id, "sub_ref_stripe")
	assert.False(t, success)
	assert.Equal(t, "Complete Stripe plan orders through Stripe payment verification with the Checkout Session ID. It also turns off the Stripe subscription's renewal.", message)
	assert.Equal(t, common.TopUpStatusPending, model.GetSubscriptionOrderByTradeNo("sub_ref_stripe").Status)
	assert.Equal(t, common.TopUpStatusPending, model.GetSubscriptionOrderByTradeNo("sub_ref_member").Status)
	assert.Equal(t, common.TopUpStatusPending, model.GetSubscriptionOrderByTradeNo("sub_ref_admin").Status)
	assert.Zero(t, subscriptionsOf(member.Id))
	assert.Zero(t, subscriptionsOf(admin.Id))

	// Completing an order twice grants the plan once.
	for range 2 {
		_, success, message = complete(admin.Id, "sub_ref_member")
		assert.True(t, success, message)
	}
	assert.Equal(t, common.TopUpStatusSuccess, model.GetSubscriptionOrderByTradeNo("sub_ref_member").Status)
	assert.Equal(t, int64(1), subscriptionsOf(member.Id))
	_, success, message = complete(root.Id, "sub_ref_admin")
	assert.True(t, success, message)
	assert.Equal(t, int64(1), subscriptionsOf(admin.Id))

	// Each completion is audited with the operator.
	var audits []model.AuditLog
	require.NoError(t, model.LOG_DB.Where("action = ? AND success = ?", "subscription.order_complete", true).Order("id").Find(&audits).Error)
	require.Len(t, audits, 3)
	assert.Equal(t, []int{admin.Id, admin.Id, root.Id}, []int{audits[0].UserId, audits[1].UserId, audits[2].UserId})
}

// A client reads this log in the wallet history, so the charge is written as
// money in the site's display currency, like the top-up logs, and not as a raw
// quota number. Quotas carries the raw charge, which the web console formats
// in its own display currency.
func TestPurchaseSubscriptionWithBalanceLogsTheChargeAsMoney(t *testing.T) {
	db := setupManageUserTestDB(t)
	require.NoError(t, db.AutoMigrate(&model.SubscriptionPlan{}, &model.UserSubscription{}, &model.SubscriptionOrder{}))
	generalSetting := operation_setting.GetGeneralSetting()
	previousUnit, previousDisplay := common.QuotaPerUnit, generalSetting.QuotaDisplayType
	t.Cleanup(func() { common.QuotaPerUnit, generalSetting.QuotaDisplayType = previousUnit, previousDisplay })
	common.QuotaPerUnit = 500000
	generalSetting.QuotaDisplayType = operation_setting.QuotaDisplayTypeUSD

	buyer := model.User{Username: "balance-buyer", AffCode: "balance-buyer", Password: "hash", Role: common.RoleCommonUser, Status: common.UserStatusEnabled, Group: "default", Quota: 5000000}
	require.NoError(t, db.Create(&buyer).Error)
	plan := model.SubscriptionPlan{Title: "Monthly", PriceAmount: 2, Currency: "USD", Enabled: true, DurationUnit: "month", DurationValue: 1, TotalAmount: 100}
	require.NoError(t, db.Create(&plan).Error)
	model.InvalidateSubscriptionPlanCache(plan.Id)

	require.NoError(t, model.PurchaseSubscriptionWithBalance(buyer.Id, plan.Id))

	var log model.Log
	require.NoError(t, model.LOG_DB.Where("user_id = ? AND type = ?", buyer.Id, model.LogTypeTopup).First(&log).Error)
	var other struct {
		ContentParts []common.Message `json:"content_parts"`
	}
	require.NoError(t, common.UnmarshalJsonStr(log.Other, &other))
	require.Len(t, other.ContentParts, 1)
	assert.Equal(t, "Subscription purchased with balance, plan: {{plan}}, payment amount: {{amount}}, charged to the balance: {{charged}}", other.ContentParts[0].Key)
	assert.Equal(t, map[string]any{"plan": "Monthly", "amount": "2.00", "charged": "＄2.000000"}, other.ContentParts[0].Params)
	assert.Equal(t, map[string]int{"charged": 1000000}, other.ContentParts[0].Quotas)
}

// The gateways check the purchase limit before payment, but checkouts started
// together all pass that check and can all be paid. A paid order must still
// complete: refusing it would keep the payment pending with no plan and the
// gateway would retry the callback without end. Purchases not yet paid, such
// as one from the balance, still stop at the limit.
func TestPaidSubscriptionOrdersCompletePastThePurchaseLimit(t *testing.T) {
	db := setupManageUserTestDB(t)
	require.NoError(t, db.AutoMigrate(&model.SubscriptionPlan{}, &model.UserSubscription{}, &model.SubscriptionOrder{}, &model.TopUp{}))
	buyer := model.User{Username: "limit-buyer", AffCode: "limit-buyer", Password: "hash", Role: common.RoleCommonUser, Status: common.UserStatusEnabled, Group: "default", Quota: 5000000}
	require.NoError(t, db.Create(&buyer).Error)
	plan := model.SubscriptionPlan{Title: "Once", PriceAmount: 2, Currency: "USD", Enabled: true, DurationUnit: "month", DurationValue: 1, TotalAmount: 100, MaxPurchasePerUser: 1}
	require.NoError(t, db.Create(&plan).Error)
	model.InvalidateSubscriptionPlanCache(plan.Id)
	for _, tradeNo := range []string{"sub_ref_limit_first", "sub_ref_limit_second"} {
		order := model.SubscriptionOrder{UserId: buyer.Id, PlanId: plan.Id, Money: 2, TradeNo: tradeNo, PaymentMethod: model.PaymentMethodStripe, PaymentProvider: model.PaymentProviderStripe, CreateTime: common.GetTimestamp(), Status: common.TopUpStatusPending}
		require.NoError(t, db.Create(&order).Error)
	}

	for _, tradeNo := range []string{"sub_ref_limit_first", "sub_ref_limit_second"} {
		require.NoError(t, model.CompleteSubscriptionOrder(tradeNo, "", model.PaymentProviderStripe, ""))
		assert.Equal(t, common.TopUpStatusSuccess, model.GetSubscriptionOrderByTradeNo(tradeNo).Status, tradeNo)
	}
	var subscriptions int64
	require.NoError(t, db.Model(&model.UserSubscription{}).Where("user_id = ?", buyer.Id).Count(&subscriptions).Error)
	assert.Equal(t, int64(2), subscriptions)

	err := model.PurchaseSubscriptionWithBalance(buyer.Id, plan.Id)
	require.Error(t, err)
	assert.Contains(t, err.Error(), "Purchase limit for this plan has been reached")
	var stored model.User
	require.NoError(t, db.First(&stored, buyer.Id).Error)
	assert.Equal(t, 5000000, stored.Quota, "a refused balance purchase charges nothing")
}

func TestSaveSubscriptionPlanRejectsUnusableDuration(t *testing.T) {
	db := setupManageUserTestDB(t)
	require.NoError(t, db.AutoMigrate(&model.SubscriptionPlan{}, &model.SystemTask{}))
	existing := model.SubscriptionPlan{Title: "Existing", DurationUnit: model.SubscriptionDurationMonth, DurationValue: 1}
	require.NoError(t, db.Create(&existing).Error)
	for _, tc := range []struct {
		name, plan, message string
	}{
		{"custom without seconds", `{"title":"Custom","duration_unit":"custom","custom_seconds":0}`, "Custom duration must be greater than 0 seconds"},
		{"overflowing duration", `{"title":"Too long","duration_unit":"custom","custom_seconds":9223372036854775807}`, "Invalid parameters"},
		{"unknown unit", `{"title":"Weekly","duration_unit":"week","duration_value":1}`, "Invalid duration unit"},
		{"custom with seconds", `{"title":"Custom","duration_unit":"custom","custom_seconds":3600}`, ""},
		{"month", `{"title":"Monthly","duration_unit":"month","duration_value":1}`, ""},
	} {
		for _, save := range []struct {
			name    string
			handler gin.HandlerFunc
			params  gin.Params
		}{
			{"create", AdminCreateSubscriptionPlan, nil},
			{"update", AdminUpdateSubscriptionPlan, gin.Params{{Key: "id", Value: strconv.Itoa(existing.Id)}}},
		} {
			t.Run(tc.name+"/"+save.name, func(t *testing.T) {
				rec := httptest.NewRecorder()
				ctx, _ := gin.CreateTestContext(rec)
				ctx.Params = save.params
				ctx.Request = httptest.NewRequest(http.MethodPost, "/", strings.NewReader(`{"plan":`+tc.plan+`}`))
				save.handler(ctx)
				var result struct {
					Success bool
					Message string
				}
				require.NoError(t, common.Unmarshal(rec.Body.Bytes(), &result))
				assert.Equal(t, tc.message == "", result.Success, rec.Body.String())
				assert.Equal(t, tc.message, result.Message)
			})
		}
	}
	var stored model.SubscriptionPlan
	require.NoError(t, db.First(&stored, existing.Id).Error)
	assert.Equal(t, "Monthly", stored.Title)
	var count int64
	require.NoError(t, db.Model(&model.SubscriptionPlan{}).Where("duration_unit = ? OR custom_seconds = 0 AND duration_unit = ?", "week", "custom").Count(&count).Error)
	assert.Zero(t, count)
}

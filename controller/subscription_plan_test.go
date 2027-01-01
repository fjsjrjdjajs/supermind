package controller

import (
	"bytes"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strconv"
	"strings"
	"testing"

	"github.com/Calcium-Ion/go-epay/epay"
	"github.com/SuperMind/supermind/common"
	"github.com/SuperMind/supermind/middleware"
	"github.com/SuperMind/supermind/model"
	"github.com/SuperMind/supermind/setting"
	"github.com/SuperMind/supermind/setting/operation_setting"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"github.com/stripe/stripe-go/v81"
	"gorm.io/gorm"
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

func TestSubscriptionPlanTextLimits(t *testing.T) {
	db := setupManageUserTestDB(t)
	require.NoError(t, db.AutoMigrate(&model.SubscriptionPlan{}, &model.SystemTask{}))
	title, subtitle := strings.Repeat("🚀", 40), strings.Repeat("Я🚀", 60)
	legacy := model.SubscriptionPlan{Title: title + "A", Subtitle: subtitle + "A"}

	for _, tc := range []struct {
		name, title, subtitle, message string
		update                         bool
	}{
		{"long title on create", legacy.Title, "", "Plan title must be 40 characters or fewer", false},
		{"long subtitle on create", title, legacy.Subtitle, "Plan subtitle must be 120 characters or fewer", false},
		{"limit on create", " " + title + " ", subtitle, "", false},
		{"changed long title", title + "B", legacy.Subtitle, "Plan title must be 40 characters or fewer", true},
		{"changed long subtitle", legacy.Title, subtitle + "B", "Plan subtitle must be 120 characters or fewer", true},
		{"unchanged legacy text", legacy.Title, legacy.Subtitle, "", true},
		{"only subtitle shortened", legacy.Title, subtitle, "", true},
		{"limit on update", title, subtitle, "", true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			handler, method := AdminCreateSubscriptionPlan, http.MethodPost
			rec := httptest.NewRecorder()
			ctx, _ := gin.CreateTestContext(rec)
			existing := legacy
			if tc.update {
				require.NoError(t, db.Create(&existing).Error)
				handler, method = AdminUpdateSubscriptionPlan, http.MethodPut
				ctx.Params = gin.Params{{Key: "id", Value: strconv.Itoa(existing.Id)}}
			}
			body, err := common.Marshal(gin.H{"plan": gin.H{"title": tc.title, "subtitle": tc.subtitle, "sort_order": 5}})
			require.NoError(t, err)
			ctx.Request = httptest.NewRequest(method, "/", bytes.NewReader(body))
			handler(ctx)
			var result struct {
				Success bool
				Message string
				Data    model.SubscriptionPlan
			}
			require.NoError(t, common.Unmarshal(rec.Body.Bytes(), &result))
			require.Equal(t, tc.message == "", result.Success, rec.Body.String())
			assert.Equal(t, tc.message, result.Message)
			if !result.Success {
				return
			}
			id := result.Data.Id
			if tc.update {
				id = existing.Id
			}
			var stored model.SubscriptionPlan
			require.NoError(t, db.First(&stored, id).Error)
			assert.Equal(t, strings.TrimSpace(tc.title), stored.Title)
			assert.Equal(t, tc.subtitle, stored.Subtitle)
			assert.Equal(t, 5, stored.SortOrder)
		})
	}
}

func TestSubscriptionPlanAllowancePrecision(t *testing.T) {
	db := setupManageUserTestDB(t)
	require.NoError(t, db.AutoMigrate(&model.SubscriptionPlan{}, &model.SystemTask{}))
	legacy := model.SubscriptionPlan{Title: "Old plan", TotalAmount: common.MaxWalletQuota + 2}
	require.NoError(t, db.Create(&legacy).Error)
	for _, tc := range []struct {
		name, body string
		success    bool
		want       int64
	}{
		{"oversized update", `{"plan":{"title":"New plan","total_amount":9007199254740992}}`, false, legacy.TotalAmount},
		{"rename legacy", `{"keep_total_amount":true,"plan":{"title":"New plan"}}`, true, legacy.TotalAmount},
		{"largest exact allowance", `{"plan":{"title":"New plan","total_amount":9007199254740991}}`, true, common.MaxWalletQuota},
		{"explicit unlimited", `{"plan":{"title":"New plan","total_amount":0}}`, true, 0},
	} {
		t.Run(tc.name, func(t *testing.T) {
			rec := httptest.NewRecorder()
			ctx, _ := gin.CreateTestContext(rec)
			ctx.Params = gin.Params{{Key: "id", Value: strconv.Itoa(legacy.Id)}}
			ctx.Request = httptest.NewRequest(http.MethodPut, "/", strings.NewReader(tc.body))
			AdminUpdateSubscriptionPlan(ctx)
			var result struct{ Success bool }
			require.NoError(t, common.Unmarshal(rec.Body.Bytes(), &result))
			require.Equal(t, tc.success, result.Success, rec.Body.String())
			var stored model.SubscriptionPlan
			require.NoError(t, db.First(&stored, legacy.Id).Error)
			assert.Equal(t, tc.want, stored.TotalAmount)
			if tc.success {
				assert.Equal(t, "New plan", stored.Title)
			}
		})
	}
}

func TestPancakeProductRespectsPlanLimitsBeforeContactingProvider(t *testing.T) {
	for _, tc := range []struct{ name, amount, message string }{
		{strings.Repeat("я", 41), "12.00", "Plan title must be 40 characters or fewer"},
		{"Example", "0.00", "Plan price must be greater than zero"},
		{"Example", "10000.00", "Price cannot exceed 9999"},
	} {
		payload, err := common.Marshal(gin.H{"name": tc.name, "amount": tc.amount})
		require.NoError(t, err)
		w := httptest.NewRecorder()
		c, _ := gin.CreateTestContext(w)
		c.Request = httptest.NewRequest(http.MethodPost, "/api/option/waffo-pancake/subscription-product", bytes.NewReader(payload))
		CreateWaffoPancakeSubscriptionProduct(c)
		assert.Contains(t, w.Body.String(), tc.message)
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

func cacheSubscriptionPlan(t *testing.T, id int) {
	t.Helper()
	require.NoError(t, model.PurgeSubscriptionPlanCache())
	t.Cleanup(func() { require.NoError(t, model.PurgeSubscriptionPlanCache()) })
	_, err := model.GetSubscriptionPlanById(id)
	require.NoError(t, err)
}

func TestAdminBindSubscriptionUsesCurrentGrantForDisabledPlan(t *testing.T) {
	db := setupManageUserTestDB(t)
	require.NoError(t, db.AutoMigrate(&model.SubscriptionPlan{}, &model.UserSubscription{}))
	member := model.User{Username: "sub-member", AffCode: "sub-member", Role: common.RoleCommonUser, Status: common.UserStatusEnabled}
	require.NoError(t, db.Create(&member).Error)
	plan := model.SubscriptionPlan{Title: "Grant", Enabled: true, DurationUnit: "month", DurationValue: 1, TotalAmount: 1000}
	require.NoError(t, db.Create(&plan).Error)
	cacheSubscriptionPlan(t, plan.Id)
	require.NoError(t, db.Model(&plan).Updates(map[string]any{"enabled": false, "total_amount": 2000}).Error)

	_, err := model.AdminBindSubscription(member.Id, plan.Id, "")
	require.NoError(t, err)
	var grant model.UserSubscription
	require.NoError(t, db.Where("user_id = ? AND plan_id = ?", member.Id, plan.Id).First(&grant).Error)
	assert.Equal(t, int64(2000), grant.AmountTotal)
}

type subscriptionEpayResult struct {
	Code, Message string
	Data          map[string]string
}

func setupSubscriptionEpay(t *testing.T) (*gorm.DB, model.User, model.SubscriptionPlan, func(string) subscriptionEpayResult) {
	t.Helper()
	setupEpayCallbackTest(t)
	db := setupManageUserTestDB(t)
	require.NoError(t, db.AutoMigrate(&model.Option{}, &model.SubscriptionPlan{}, &model.UserSubscription{}, &model.SubscriptionOrder{}, &model.TopUp{}))
	// Every read during order creation and settlement must use its transaction.
	pool, err := db.DB()
	require.NoError(t, err)
	pool.SetMaxOpenConns(1)
	previousRate := operation_setting.Price
	t.Cleanup(func() { operation_setting.Price = previousRate })
	operation_setting.Price = 7.3
	operation_setting.GetPaymentSetting().EpaySignType = operation_setting.EpaySignTypeMD5
	operation_setting.EpayKey = "test-key"
	user := model.User{Username: "epay-plan", AffCode: "epay-plan", Status: common.UserStatusEnabled}
	require.NoError(t, db.Create(&user).Error)
	plan := model.SubscriptionPlan{Title: "Monthly", PriceAmount: 0.95, Enabled: true}
	require.NoError(t, db.Create(&plan).Error)
	pay := func(quote string) subscriptionEpayResult {
		t.Helper()
		rec := httptest.NewRecorder()
		ctx, _ := gin.CreateTestContext(rec)
		ctx.Set("id", user.Id)
		payload := `{"plan_id":` + strconv.Itoa(plan.Id) + `,"payment_method":"alipay"` + quote + `}`
		ctx.Request = httptest.NewRequest(http.MethodPost, "/api/subscription/epay/pay", strings.NewReader(payload))
		SubscriptionRequestEpay(ctx)
		var response subscriptionEpayResult
		require.NoError(t, common.Unmarshal(rec.Body.Bytes(), &response), rec.Body.String())
		return response
	}
	return db, user, plan, pay
}

func subscriptionCatalogQuote(t *testing.T) (float64, string) {
	t.Helper()
	rec := httptest.NewRecorder()
	ctx, _ := gin.CreateTestContext(rec)
	ctx.Request = httptest.NewRequest(http.MethodGet, "/api/subscription/plans", nil)
	GetSubscriptionPlans(ctx)
	var catalog struct {
		Data []struct {
			Plan      model.SubscriptionPlan
			EpayMoney string `json:"epay_money"`
		}
	}
	require.NoError(t, common.Unmarshal(rec.Body.Bytes(), &catalog))
	require.Len(t, catalog.Data, 1)
	return catalog.Data[0].Plan.PriceAmount, catalog.Data[0].EpayMoney
}

func TestSubscriptionEpayUsesPersistedRateAndRequiresOrder(t *testing.T) {
	db, _, _, pay := setupSubscriptionEpay(t)
	// A second node saved the new rate before this process reloaded options.
	require.NoError(t, db.Create(&model.Option{Key: "Price", Value: "10"}).Error)
	_, amount := subscriptionCatalogQuote(t)
	assert.Equal(t, "9.50", amount)
	assert.Equal(t, "PRICE_CHANGED", pay(`,"expected_price":0.95,"expected_money":"6.94"`).Code)
	if common.UsingMainDatabase(common.DatabaseTypeSQLite) {
		require.NoError(t, db.Exec("CREATE TRIGGER skip_order BEFORE INSERT ON subscription_orders BEGIN SELECT RAISE(IGNORE); END").Error)
		assert.Empty(t, pay("").Data["out_trade_no"], "a skipped insert cannot initiate a payment")
		require.NoError(t, db.Exec("DROP TRIGGER skip_order").Error)
	}
	checkout := pay(`,"expected_price":0.95,"expected_money":"9.50"`)
	assert.Equal(t, "9.50", checkout.Data["money"])
	require.NoError(t, db.Migrator().DropTable(&model.Option{}))
	price, unavailable := subscriptionCatalogQuote(t)
	assert.Equal(t, 0.95, price, "other methods still have a catalog")
	assert.Empty(t, unavailable)
	assert.Empty(t, pay("").Data["out_trade_no"], "failed reads must not use a stale rate")
	var count int64
	require.NoError(t, db.Model(&model.SubscriptionOrder{}).Count(&count).Error)
	assert.EqualValues(t, 1, count)
}

func TestSubscriptionCheckoutRefreshesAnArchivedPlan(t *testing.T) {
	db, _, plan, pay := setupSubscriptionEpay(t)
	cacheSubscriptionPlan(t, plan.Id)
	require.NoError(t, model.DeleteSubscriptionPlan(plan.Id))
	assert.Equal(t, "PLAN_DISABLED", pay(`,"expected_price":0.95`).Code)
	var count int64
	require.NoError(t, db.Model(&model.SubscriptionOrder{}).Count(&count).Error)
	assert.Zero(t, count)
}

func TestSubscriptionEpayConfirmsCurrentPlanAndHonorsExistingOrder(t *testing.T) {
	db, user, plan, pay := setupSubscriptionEpay(t)
	cacheSubscriptionPlan(t, plan.Id)

	// Another node commits its edit before this node receives cache invalidation.
	require.NoError(t, db.Model(&plan).Update("enabled", false).Error)
	stale, err := model.GetSubscriptionPlanById(plan.Id)
	require.NoError(t, err)
	require.True(t, stale.Enabled)
	assert.Equal(t, "PLAN_DISABLED", pay("").Code, "legacy clients also check the live plan")
	require.NoError(t, db.Model(&plan).Updates(map[string]any{"enabled": true, "price_amount": 9.5}).Error)
	assert.Equal(t, "PRICE_CHANGED", pay(`,"expected_price":0.95`).Code)
	assert.Equal(t, "PRICE_CHANGED", pay(`,"expected_price":9.5,"expected_money":"6.94"`).Code)
	var count int64
	require.NoError(t, db.Model(&model.SubscriptionOrder{}).Count(&count).Error)
	require.Zero(t, count)

	price, amount := subscriptionCatalogQuote(t)
	assert.Equal(t, 9.5, price)
	assert.Equal(t, "69.35", amount, "without a persisted Price, use the configured rate")
	checkout := pay(`,"expected_price":9.5,"expected_money":"69.35"`)
	require.Equal(t, "success", checkout.Message)
	require.Equal(t, amount, checkout.Data["money"])
	tradeNo := checkout.Data["out_trade_no"]
	require.NotEmpty(t, tradeNo)
	require.NoError(t, db.Model(&model.SubscriptionOrder{}).Count(&count).Error)
	assert.EqualValues(t, 1, count)

	// A later edit must not change what the gateway can settle for this order.
	require.NoError(t, db.Model(&plan).Updates(map[string]any{"enabled": false, "price_amount": 10}).Error)
	params, err := epay.GenerateParamsWithError(map[string]string{
		"pid": "epay_id", "type": "alipay", "money": "69.35", "name": "item",
		"out_trade_no": tradeNo, "trade_no": "gateway-" + tradeNo, "trade_status": epay.StatusTradeSuccess,
	}, "test-key")
	require.NoError(t, err)
	query := url.Values{}
	for key, value := range params {
		query.Set(key, value)
	}
	for range 2 {
		rec := httptest.NewRecorder()
		ctx, _ := gin.CreateTestContext(rec)
		ctx.Request = httptest.NewRequest(http.MethodGet, "/api/subscription/epay/notify?"+query.Encode(), nil)
		SubscriptionEpayNotify(ctx)
		require.Equal(t, "success", rec.Body.String())
	}
	require.NoError(t, db.Model(&model.UserSubscription{}).Where("user_id = ? AND plan_id = ?", user.Id, plan.Id).Count(&count).Error)
	assert.EqualValues(t, 1, count)
	assert.Equal(t, common.TopUpStatusSuccess, model.GetSubscriptionOrderByTradeNo(tradeNo).Status)

	require.NoError(t, db.Model(&plan).Updates(map[string]any{"enabled": true, "max_purchase_per_user": 1}).Error)
	assert.Equal(t, "Purchase limit for this plan has been reached", pay("").Message)
	require.NoError(t, db.Model(&model.SubscriptionOrder{}).Count(&count).Error)
	assert.EqualValues(t, 1, count)
}

func TestSubscriptionCheckoutsRejectChangedPriceBeforeCharging(t *testing.T) {
	db := setupStripeWebhookTest(t)
	api := newFakeStripeAPI(t, setting.StripeApiSecret)
	key, creem, merchant, privateKey := stripe.Key, setting.CreemTestMode, setting.WaffoPancakeMerchantID, setting.WaffoPancakePrivateKey
	t.Cleanup(func() {
		stripe.Key, setting.CreemTestMode, setting.WaffoPancakeMerchantID, setting.WaffoPancakePrivateKey = key, creem, merchant, privateKey
	})
	setting.CreemTestMode = true
	setting.WaffoPancakeMerchantID, setting.WaffoPancakePrivateKey = "merchant", "private"
	user := model.User{Username: "plan-checkout", AffCode: "plan-checkout", Status: common.UserStatusEnabled, Quota: 5000000}
	require.NoError(t, db.Create(&user).Error)
	plan := model.SubscriptionPlan{Title: "Monthly", PriceAmount: 0, Enabled: true, StripePriceId: "price_old"}
	require.NoError(t, db.Create(&plan).Error)
	cacheSubscriptionPlan(t, plan.Id)
	require.NoError(t, db.Model(&plan).Updates(map[string]any{"price_amount": 2, "stripe_price_id": "price_live"}).Error)
	pay := func(handler gin.HandlerFunc, price string) string {
		t.Helper()
		rec := httptest.NewRecorder()
		ctx, _ := gin.CreateTestContext(rec)
		ctx.Set("id", user.Id)
		ctx.Request = httptest.NewRequest(http.MethodPost, "/", strings.NewReader(`{"plan_id":`+strconv.Itoa(plan.Id)+`,"expected_price":`+price+`}`))
		handler(ctx)
		var response struct{ Code string }
		require.NoError(t, common.Unmarshal(rec.Body.Bytes(), &response), rec.Body.String())
		return response.Code
	}
	for _, handler := range []gin.HandlerFunc{SubscriptionRequestBalancePay, SubscriptionRequestStripePay, SubscriptionRequestCreemPay, SubscriptionRequestWaffoPancakePay} {
		assert.Equal(t, "PRICE_CHANGED", pay(handler, "0"))
	}
	assert.Zero(t, api.callCount())
	var count int64
	require.NoError(t, db.Model(&model.SubscriptionOrder{}).Count(&count).Error)
	require.Zero(t, count)
	var stored model.User
	require.NoError(t, db.First(&stored, user.Id).Error)
	assert.Equal(t, user.Quota, stored.Quota)

	// The fake Stripe backend rejects session creation. Close the pending order.
	pay(SubscriptionRequestStripePay, "2")
	assert.Equal(t, 1, api.callCount())
	var order model.SubscriptionOrder
	require.NoError(t, db.Where("user_id = ?", user.Id).First(&order).Error)
	assert.Equal(t, 2.0, order.Money)
	assert.Equal(t, common.TopUpStatusFailed, order.Status)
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

	require.NoError(t, model.PurchaseSubscriptionWithBalance(buyer.Id, plan.Id, &plan.PriceAmount))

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

	err := model.PurchaseSubscriptionWithBalance(buyer.Id, plan.Id, &plan.PriceAmount)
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

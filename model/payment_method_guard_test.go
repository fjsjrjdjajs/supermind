package model

import (
	"context"
	"database/sql"
	"errors"
	"slices"
	"testing"
	"time"

	"github.com/SuperMind/supermind/common"
	"github.com/SuperMind/supermind/setting/operation_setting"
	"github.com/go-redis/redis/v8"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
)

func insertUserForPaymentGuardTest(t *testing.T, id int, quota int) *User {
	t.Helper()
	user := &User{
		Id:       id,
		Username: "payment_guard_user",
		Status:   common.UserStatusEnabled,
		Quota:    quota,
	}
	require.NoError(t, DB.Create(user).Error)
	return user
}

func insertSubscriptionPlanForPaymentGuardTest(t *testing.T, id int) *SubscriptionPlan {
	t.Helper()
	plan := &SubscriptionPlan{
		Id:            id,
		Title:         "Guard Plan",
		PriceAmount:   9.99,
		Currency:      "USD",
		DurationUnit:  SubscriptionDurationMonth,
		DurationValue: 1,
		Enabled:       true,
		TotalAmount:   1000,
	}
	require.NoError(t, DB.Create(plan).Error)
	return plan
}

func insertSubscriptionOrderForPaymentGuardTest(t *testing.T, tradeNo string, userID int, planID int, paymentProvider string) {
	t.Helper()
	order := &SubscriptionOrder{
		UserId:          userID,
		PlanId:          planID,
		Money:           9.99,
		TradeNo:         tradeNo,
		PaymentMethod:   paymentProvider,
		PaymentProvider: paymentProvider,
		Status:          common.TopUpStatusPending,
		CreateTime:      time.Now().Unix(),
	}
	require.NoError(t, DB.Create(order).Error)
}

func insertTopUpForPaymentGuardTest(t *testing.T, tradeNo string, userID int, paymentProvider string) {
	t.Helper()
	topUp := &TopUp{
		UserId:          userID,
		Amount:          2,
		Money:           9.99,
		TradeNo:         tradeNo,
		PaymentMethod:   paymentProvider,
		PaymentProvider: paymentProvider,
		Status:          common.TopUpStatusPending,
		CreateTime:      time.Now().Unix(),
	}
	require.NoError(t, topUp.Insert())
}

func getTopUpStatusForPaymentGuardTest(t *testing.T, tradeNo string) string {
	t.Helper()
	topUp := GetTopUpByTradeNo(tradeNo)
	require.NotNil(t, topUp)
	return topUp.Status
}

func countUserSubscriptionsForPaymentGuardTest(t *testing.T, userID int) int64 {
	t.Helper()
	var count int64
	require.NoError(t, DB.Model(&UserSubscription{}).Where("user_id = ?", userID).Count(&count).Error)
	return count
}

func getUserQuotaForPaymentGuardTest(t *testing.T, userID int) int {
	t.Helper()
	var user User
	require.NoError(t, DB.Select("quota").Where("id = ?", userID).First(&user).Error)
	return user.Quota
}

func TestRechargeWaffoPancake_RejectsMismatchedPaymentMethod(t *testing.T) {
	truncateTables(t)

	insertUserForPaymentGuardTest(t, 101, 0)
	insertTopUpForPaymentGuardTest(t, "waffo-pancake-guard", 101, PaymentProviderStripe)

	err := RechargeWaffoPancake("waffo-pancake-guard")
	require.Error(t, err)

	topUp := GetTopUpByTradeNo("waffo-pancake-guard")
	require.NotNil(t, topUp)
	assert.Equal(t, common.TopUpStatusPending, topUp.Status)
	assert.Equal(t, 0, getUserQuotaForPaymentGuardTest(t, 101))
}

// A failed or expired Waffo order is a local judgement (an order-creation error with an unknown
// outcome, a closed payment attempt); the provider's verified payment confirmation completes it
// and credits it exactly once.
func TestRechargeWaffoCompletesLocallyFailedOrdersOnce(t *testing.T) {
	oldQuotaPerUnit := common.QuotaPerUnit
	common.QuotaPerUnit = 500000
	t.Cleanup(func() { common.QuotaPerUnit = oldQuotaPerUnit })

	recharges := map[string]func(tradeNo string) error{
		PaymentProviderWaffo:        func(tradeNo string) error { return RechargeWaffo(tradeNo, "127.0.0.1") },
		PaymentProviderWaffoPancake: RechargeWaffoPancake,
	}
	for provider, recharge := range recharges {
		for _, status := range []string{common.TopUpStatusFailed, common.TopUpStatusExpired} {
			t.Run(provider+"/"+status, func(t *testing.T) {
				truncateTables(t)
				user := insertUserForPaymentGuardTest(t, 120, 0)
				order := createEpayTestOrder(t, user.Id, "WAFFORECOVER", provider, status)

				for range 2 {
					require.NoError(t, recharge(order.TradeNo))
					assert.Equal(t, common.TopUpStatusSuccess, getTopUpStatusForPaymentGuardTest(t, order.TradeNo))
					assert.Equal(t, 2*500000, getUserQuotaForPaymentGuardTest(t, user.Id))
				}
			})
		}
	}
}

func TestUpdatePendingTopUpStatus_RejectsMismatchedPaymentProvider(t *testing.T) {
	testCases := []struct {
		name                    string
		tradeNo                 string
		storedPaymentProvider   string
		expectedPaymentProvider string
		targetStatus            string
	}{
		{
			name:                    "stripe expire",
			tradeNo:                 "stripe-expire-guard",
			storedPaymentProvider:   PaymentProviderCreem,
			expectedPaymentProvider: PaymentProviderStripe,
			targetStatus:            common.TopUpStatusExpired,
		},
		{
			name:                    "waffo failed",
			tradeNo:                 "waffo-failed-guard",
			storedPaymentProvider:   PaymentProviderStripe,
			expectedPaymentProvider: PaymentProviderWaffo,
			targetStatus:            common.TopUpStatusFailed,
		},
	}

	for _, tc := range testCases {
		t.Run(tc.name, func(t *testing.T) {
			truncateTables(t)
			insertUserForPaymentGuardTest(t, 150, 0)
			insertTopUpForPaymentGuardTest(t, tc.tradeNo, 150, tc.storedPaymentProvider)

			err := UpdatePendingTopUpStatus(tc.tradeNo, tc.expectedPaymentProvider, tc.targetStatus)
			require.ErrorIs(t, err, ErrPaymentMethodMismatch)
			assert.Equal(t, common.TopUpStatusPending, getTopUpStatusForPaymentGuardTest(t, tc.tradeNo))
		})
	}
}

func TestCompleteSubscriptionOrder_RejectsMismatchedPaymentProvider(t *testing.T) {
	truncateTables(t)

	insertUserForPaymentGuardTest(t, 202, 0)
	plan := insertSubscriptionPlanForPaymentGuardTest(t, 301)
	insertSubscriptionOrderForPaymentGuardTest(t, "sub-guard-order", 202, plan.Id, PaymentProviderStripe)

	err := CompleteSubscriptionOrder("sub-guard-order", `{"provider":"epay"}`, PaymentProviderEpay, "alipay")
	require.ErrorIs(t, err, ErrPaymentMethodMismatch)

	order := GetSubscriptionOrderByTradeNo("sub-guard-order")
	require.NotNil(t, order)
	assert.Equal(t, common.TopUpStatusPending, order.Status)
	assert.Zero(t, countUserSubscriptionsForPaymentGuardTest(t, 202))

	topUp := GetTopUpByTradeNo("sub-guard-order")
	assert.Nil(t, topUp)
}

func TestExpireSubscriptionOrder_RejectsMismatchedPaymentProvider(t *testing.T) {
	truncateTables(t)

	insertUserForPaymentGuardTest(t, 303, 0)
	plan := insertSubscriptionPlanForPaymentGuardTest(t, 401)
	insertSubscriptionOrderForPaymentGuardTest(t, "sub-expire-guard", 303, plan.Id, PaymentProviderStripe)

	err := ExpireSubscriptionOrder("sub-expire-guard", PaymentProviderCreem)
	require.ErrorIs(t, err, ErrPaymentMethodMismatch)

	order := GetSubscriptionOrderByTradeNo("sub-expire-guard")
	require.NotNil(t, order)
	assert.Equal(t, common.TopUpStatusPending, order.Status)
}

func createEpayTestOrder(t *testing.T, userId int, tradeNo string, provider string, status string) TopUp {
	t.Helper()
	topUp := TopUp{
		UserId:          userId,
		Amount:          2,
		Money:           10.0,
		TradeNo:         tradeNo,
		PaymentMethod:   "alipay",
		PaymentProvider: provider,
		CreateTime:      common.GetTimestamp(),
		Status:          status,
	}
	require.NoError(t, DB.Create(&topUp).Error)
	return topUp
}

func TestRechargeEpayCreditsQuotaExactlyOnce(t *testing.T) {
	truncateTables(t)

	oldQuotaPerUnit := common.QuotaPerUnit
	common.QuotaPerUnit = 500000
	t.Cleanup(func() { common.QuotaPerUnit = oldQuotaPerUnit })

	user := insertUserForPaymentGuardTest(t, 501, 0)
	order := createEpayTestOrder(t, user.Id, "EPAYTESTONCE", PaymentProviderEpay, common.TopUpStatusPending)

	alreadyDone, err := RechargeEpay(order.TradeNo, "alipay", "127.0.0.1")
	require.NoError(t, err)
	assert.False(t, alreadyDone)
	assert.Equal(t, 2*500000, getUserQuotaForPaymentGuardTest(t, user.Id))

	reloaded := GetTopUpByTradeNo(order.TradeNo)
	require.NotNil(t, reloaded)
	assert.Equal(t, common.TopUpStatusSuccess, reloaded.Status)
	assert.NotZero(t, reloaded.CompleteTime)

	alreadyDone, err = RechargeEpay(order.TradeNo, "alipay", "127.0.0.1")
	require.NoError(t, err)
	assert.True(t, alreadyDone)
	assert.Equal(t, 2*500000, getUserQuotaForPaymentGuardTest(t, user.Id))
}

// A top-up log names the quota added as money: its text stays in the English
// content, and its raw quota goes to Quotas for the web console to show in its
// display currency. The payment has two decimals, as the provider received it.
func TestTopUpLogsNameTheAmountAddedAsMoney(t *testing.T) {
	truncateTables(t)
	generalSetting := operation_setting.GetGeneralSetting()
	previousUnit, previousDisplay := common.QuotaPerUnit, generalSetting.QuotaDisplayType
	t.Cleanup(func() { common.QuotaPerUnit, generalSetting.QuotaDisplayType = previousUnit, previousDisplay })
	common.QuotaPerUnit = 500000
	generalSetting.QuotaDisplayType = operation_setting.QuotaDisplayTypeUSD
	t.Cleanup(func() { LOG_DB.Exec("DELETE FROM logs") })
	user := insertUserForPaymentGuardTest(t, 502, 0)

	for _, tc := range []struct {
		name     string
		provider string
		// Epay orders carry money units, Creem orders the quota itself.
		amount   int64
		recharge func(tradeNo string) error
		content  string
	}{
		{
			name:     "Epay",
			provider: PaymentProviderEpay,
			amount:   2,
			recharge: func(tradeNo string) error {
				_, err := RechargeEpay(tradeNo, "alipay", "127.0.0.1")
				return err
			},
			content: "Online top-up succeeded, amount added: ＄2.000000, payment amount: 10.00",
		},
		{
			name:     "Creem",
			provider: PaymentProviderCreem,
			amount:   1000000,
			recharge: func(tradeNo string) error { return RechargeCreem(tradeNo, "", "", "127.0.0.1") },
			content:  "Creem top-up succeeded, amount added: ＄2.000000, payment amount: 10.00",
		},
	} {
		t.Run(tc.name, func(t *testing.T) {
			LOG_DB.Exec("DELETE FROM logs")
			order := TopUp{UserId: user.Id, Amount: tc.amount, Money: 10, TradeNo: "LOG" + tc.name, PaymentMethod: "alipay", PaymentProvider: tc.provider, CreateTime: common.GetTimestamp(), Status: common.TopUpStatusPending}
			require.NoError(t, DB.Create(&order).Error)

			require.NoError(t, tc.recharge(order.TradeNo))

			var log Log
			require.NoError(t, LOG_DB.Where("user_id = ? AND type = ?", user.Id, LogTypeTopup).First(&log).Error)
			assert.Equal(t, tc.content, log.Content)
			var other struct {
				ContentParts []common.Message `json:"content_parts"`
			}
			require.NoError(t, common.UnmarshalJsonStr(log.Other, &other))
			require.Len(t, other.ContentParts, 1)
			assert.Equal(t, map[string]int{"quota": 1000000}, other.ContentParts[0].Quotas)
		})
	}
}

// fillUserCacheBeforeQuotaWrite stands in for a relay request that refills the
// user hash from the committed row just before a credit path's post-commit
// cache write reaches Redis.
type fillUserCacheBeforeQuotaWrite struct {
	t      *testing.T
	userID int
	fired  *bool
}

func (hook fillUserCacheBeforeQuotaWrite) BeforeProcess(ctx context.Context, cmd redis.Cmder) (context.Context, error) {
	if *hook.fired || (cmd.Name() != "eval" && cmd.Name() != "evalsha" && cmd.Name() != "del") ||
		!slices.Contains(cmd.Args(), any(getUserCacheKey(hook.userID))) {
		return ctx, nil
	}
	*hook.fired = true
	_, err := GetUserCache(hook.userID)
	assert.NoError(hook.t, err)
	return ctx, nil
}

func (fillUserCacheBeforeQuotaWrite) AfterProcess(context.Context, redis.Cmder) error { return nil }

func (fillUserCacheBeforeQuotaWrite) BeforeProcessPipeline(ctx context.Context, _ []redis.Cmder) (context.Context, error) {
	return ctx, nil
}

func (fillUserCacheBeforeQuotaWrite) AfterProcessPipeline(context.Context, []redis.Cmder) error {
	return nil
}

// A credit must reach the cached balance exactly once, also when a concurrent
// request refills the hash from the committed row before the credit path
// updates the cache. Relay reservations delete the hash, so it is often absent.
func TestCreditKeepsRedisAndDatabaseQuotaInSync(t *testing.T) {
	oldQuotaPerUnit := common.QuotaPerUnit
	common.QuotaPerUnit = 5
	t.Cleanup(func() { common.QuotaPerUnit = oldQuotaPerUnit })

	cases := []struct {
		name   string
		credit func(t *testing.T, userID int)
	}{
		{name: "epay top-up", credit: func(t *testing.T, userID int) {
			order := createEpayTestOrder(t, userID, "EPAYTESTREDISSYNC", PaymentProviderEpay, common.TopUpStatusPending)
			alreadyDone, err := RechargeEpay(order.TradeNo, "alipay", "127.0.0.1")
			require.NoError(t, err)
			assert.False(t, alreadyDone)
			// A repeated callback credits nothing.
			alreadyDone, err = RechargeEpay(order.TradeNo, "alipay", "127.0.0.1")
			require.NoError(t, err)
			assert.True(t, alreadyDone)
		}},
		{name: "admin adjustment", credit: func(t *testing.T, userID int) {
			_, err := AdjustUserQuota(userID, common.RoleRootUser, "add", 10)
			require.NoError(t, err)
		}},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			truncateTables(t)
			useUserCacheMiniRedis(t)
			user := insertUserForPaymentGuardTest(t, 502, 7)
			require.NoError(t, populateUserCache(*user))
			cached, err := GetUserCache(user.Id)
			require.NoError(t, err)
			require.Equal(t, 7, cached.Quota)
			// A relay reservation invalidated the hash.
			require.NoError(t, invalidateUserCache(user.Id))
			fired := false
			common.RDB.AddHook(fillUserCacheBeforeQuotaWrite{t: t, userID: user.Id, fired: &fired})

			tc.credit(t, user.Id)

			require.True(t, fired, "the concurrent cache fill did not run")
			assert.Equal(t, 17, getUserQuotaForPaymentGuardTest(t, user.Id))
			cached, err = GetUserCache(user.Id)
			require.NoError(t, err)
			assert.Equal(t, 17, cached.Quota)
		})
	}
}

func TestRechargeEpayUpdatesPaymentMethodToActual(t *testing.T) {
	truncateTables(t)

	oldQuotaPerUnit := common.QuotaPerUnit
	common.QuotaPerUnit = 500000
	t.Cleanup(func() { common.QuotaPerUnit = oldQuotaPerUnit })

	user := insertUserForPaymentGuardTest(t, 503, 0)
	order := createEpayTestOrder(t, user.Id, "EPAYTESTMETHOD", PaymentProviderEpay, common.TopUpStatusPending)

	alreadyDone, err := RechargeEpay(order.TradeNo, "wxpay", "127.0.0.1")
	require.NoError(t, err)
	assert.False(t, alreadyDone)

	reloaded := GetTopUpByTradeNo(order.TradeNo)
	require.NotNil(t, reloaded)
	assert.Equal(t, "wxpay", reloaded.PaymentMethod)
	assert.Equal(t, 2*500000, getUserQuotaForPaymentGuardTest(t, user.Id))
}

func TestRechargeEpayRejectsForeignAndNonPendingOrders(t *testing.T) {
	truncateTables(t)

	oldQuotaPerUnit := common.QuotaPerUnit
	common.QuotaPerUnit = 500000
	t.Cleanup(func() { common.QuotaPerUnit = oldQuotaPerUnit })

	user := insertUserForPaymentGuardTest(t, 504, 7)

	t.Run("order from another payment provider", func(t *testing.T) {
		order := createEpayTestOrder(t, user.Id, "EPAYTESTSTRIPE", PaymentProviderStripe, common.TopUpStatusPending)
		_, err := RechargeEpay(order.TradeNo, "alipay", "127.0.0.1")
		assert.ErrorIs(t, err, ErrPaymentMethodMismatch)
		assert.Equal(t, 7, getUserQuotaForPaymentGuardTest(t, user.Id))
	})

	t.Run("order that is not pending", func(t *testing.T) {
		order := createEpayTestOrder(t, user.Id, "EPAYTESTEXPIRED", PaymentProviderEpay, common.TopUpStatusExpired)
		_, err := RechargeEpay(order.TradeNo, "alipay", "127.0.0.1")
		assert.ErrorIs(t, err, ErrTopUpStatusInvalid)
		assert.Equal(t, 7, getUserQuotaForPaymentGuardTest(t, user.Id))
	})

	t.Run("missing order", func(t *testing.T) {
		_, err := RechargeEpay("EPAYTESTMISSING", "alipay", "127.0.0.1")
		assert.ErrorIs(t, err, ErrTopUpNotFound)
	})
}

func TestRechargeEpayRejectsQuotaOverflowBeforeCompletingOrder(t *testing.T) {
	truncateTables(t)

	oldQuotaPerUnit := common.QuotaPerUnit
	common.QuotaPerUnit = float64(common.MaxWalletQuota + 1)
	t.Cleanup(func() { common.QuotaPerUnit = oldQuotaPerUnit })

	user := insertUserForPaymentGuardTest(t, 505, 3)
	order := createEpayTestOrder(t, user.Id, "EPAYTESTOVERFLOW", PaymentProviderEpay, common.TopUpStatusPending)

	_, err := RechargeEpay(order.TradeNo, "alipay", "127.0.0.1")
	require.Error(t, err)
	assert.Equal(t, 3, getUserQuotaForPaymentGuardTest(t, user.Id))
	assert.Equal(t, common.TopUpStatusPending, getTopUpStatusForPaymentGuardTest(t, order.TradeNo))
}

func TestManualCompleteTopUpCreditsSameQuotaAsProviderCallback(t *testing.T) {
	oldQuotaPerUnit := common.QuotaPerUnit
	common.QuotaPerUnit = 500000
	t.Cleanup(func() { common.QuotaPerUnit = oldQuotaPerUnit })

	// The stored order has Amount 2 and Money 10. For Stripe that is an order created while Money held
	// Amount x top-up group ratio; Stripe charged Amount units, so only Amount is credited.
	testCases := []struct {
		provider  string
		wantQuota int
	}{
		{provider: PaymentProviderEpay, wantQuota: 2 * 500000},
		{provider: PaymentProviderStripe, wantQuota: 2 * 500000},
		{provider: PaymentProviderCreem, wantQuota: 2},
	}

	for _, tc := range testCases {
		t.Run(tc.provider, func(t *testing.T) {
			truncateTables(t)
			user := insertUserForPaymentGuardTest(t, 507, 0)
			order := createEpayTestOrder(t, user.Id, "MANUALTEST"+tc.provider, tc.provider, common.TopUpStatusPending)

			require.NoError(t, ManualCompleteTopUp(order.TradeNo, "127.0.0.1", common.NewRequestId()))
			assert.Equal(t, tc.wantQuota, getUserQuotaForPaymentGuardTest(t, user.Id))
			assert.Equal(t, common.TopUpStatusSuccess, getTopUpStatusForPaymentGuardTest(t, order.TradeNo))

			require.NoError(t, ManualCompleteTopUp(order.TradeNo, "127.0.0.1", common.NewRequestId()))
			assert.Equal(t, tc.wantQuota, getUserQuotaForPaymentGuardTest(t, user.Id))
		})
	}
}

func TestRechargeEpayEnforcesFinalWalletQuotaLimit(t *testing.T) {
	oldQuotaPerUnit := common.QuotaPerUnit
	common.QuotaPerUnit = 500000
	t.Cleanup(func() { common.QuotaPerUnit = oldQuotaPerUnit })

	testCases := []struct {
		name         string
		currentQuota int
		wantErr      bool
		wantQuota    int
		wantStatus   string
	}{
		{
			name:         "allows exact highest representable wallet balance",
			currentQuota: common.MaxWalletQuota - 1_000_000,
			wantQuota:    common.MaxWalletQuota,
			wantStatus:   common.TopUpStatusSuccess,
		},
		{
			name:         "rejects balance above wallet quota domain",
			currentQuota: common.MaxWalletQuota - 999_999,
			wantErr:      true,
			wantQuota:    common.MaxWalletQuota - 999_999,
			wantStatus:   common.TopUpStatusPending,
		},
	}

	for _, tc := range testCases {
		t.Run(tc.name, func(t *testing.T) {
			truncateTables(t)
			user := insertUserForPaymentGuardTest(t, 506, tc.currentQuota)
			order := createEpayTestOrder(t, user.Id, "EPAYTESTWALLETLIMIT", PaymentProviderEpay, common.TopUpStatusPending)

			_, err := RechargeEpay(order.TradeNo, "alipay", "127.0.0.1")
			if tc.wantErr {
				require.ErrorIs(t, err, ErrTopUpQuotaLimitExceeded)
			} else {
				require.NoError(t, err)
			}
			assert.Equal(t, tc.wantQuota, getUserQuotaForPaymentGuardTest(t, user.Id))
			assert.Equal(t, tc.wantStatus, getTopUpStatusForPaymentGuardTest(t, order.TradeNo))
		})
	}
}

// Another node's cached plan can lag an administrator's change until the
// cache syncs. A purchase decides on the plan as the database holds it.
func TestPurchaseSubscriptionWithBalanceReadsThePlanFromTheDatabase(t *testing.T) {
	truncateTables(t)
	insertUserForPaymentGuardTest(t, 301, 100_000_000)
	plan := insertSubscriptionPlanForPaymentGuardTest(t, 301)
	InvalidateSubscriptionPlanCache(plan.Id)
	cached, err := GetSubscriptionPlanById(plan.Id)
	require.NoError(t, err)
	require.True(t, cached.Enabled)
	t.Cleanup(func() { InvalidateSubscriptionPlanCache(plan.Id) })

	// Disabled on another node: the row changes, this node's cache does not.
	require.NoError(t, DB.Model(&SubscriptionPlan{}).Where("id = ?", plan.Id).Update("enabled", false).Error)
	stale, err := GetSubscriptionPlanById(plan.Id)
	require.NoError(t, err)
	require.True(t, stale.Enabled, "the fixture needs a stale cached plan")

	err = PurchaseSubscriptionWithBalance(301, plan.Id, nil)
	require.Error(t, err)
	assert.Contains(t, err.Error(), "not enabled")
	var count int64
	require.NoError(t, DB.Model(&UserSubscription{}).Where("user_id = ?", 301).Count(&count).Error)
	assert.Zero(t, count)
}

func TestManualCompletionRetryDoesNotLogAnotherCredit(t *testing.T) {
	truncateTables(t)
	user := insertUserForPaymentGuardTest(t, 508, 0)
	order := createEpayTestOrder(t, user.Id, "manual-log-retry", PaymentProviderEpay, common.TopUpStatusPending)
	const ip = "192.0.2.58"
	for range 2 {
		require.NoError(t, ManualCompleteTopUp(order.TradeNo, ip, common.NewRequestId()))
	}
	var entries []Log
	require.NoError(t, LOG_DB.Where("type = ? AND ip = ?", LogTypeTopup, ip).Find(&entries).Error)
	require.Len(t, entries, 1)
	assert.Equal(t, user.Id, entries[0].UserId)
}

func TestManualCreditHistoryAfterLogFailure(t *testing.T) {
	for _, mode := range []string{"repeat", "offline"} {
		t.Run(mode, func(t *testing.T) {
			truncateTables(t)
			user := insertUserForPaymentGuardTest(t, 508, 0)
			order := createEpayTestOrder(t, user.Id, "manual-history", PaymentProviderCreem, common.TopUpStatusPending)
			const ip = "192.0.2.58"
			rid := common.NewRequestId()
			require.NoError(t, DB.Exec("CREATE TRIGGER skip_credit BEFORE INSERT ON logs WHEN NEW.type = 1 BEGIN SELECT RAISE(IGNORE); END").Error)
			t.Cleanup(func() { assert.NoError(t, DB.Exec("DROP TRIGGER IF EXISTS skip_credit").Error) })
			require.NoError(t, ManualCompleteTopUp(order.TradeNo, ip, rid))
			require.Equal(t, 2, getUserQuotaForPaymentGuardTest(t, user.Id))
			credited := GetTopUpByTradeNo(order.TradeNo)
			require.NotNil(t, credited)
			pending, err := credited.PendingManualLogRequest()
			require.NoError(t, err)
			require.Equal(t, rid, pending)
			assert.NotContains(t, common.GetJsonString(credited), ip)
			require.NoError(t, DB.Exec("DROP TRIGGER skip_credit").Error)
			if mode == "offline" {
				require.ErrorIs(t, RepairManualTopUpLog(order.Id, "wrong", "ops", "case"), errCreditLogConflict)
				require.NoError(t, RepairManualTopUpLog(order.Id, rid, "ops", "case"))
				require.NoError(t, RepairManualTopUpLog(order.Id, rid, "other", "retry"))
				receipt := GetTopUpByTradeNo(order.TradeNo)
				require.NotNil(t, receipt.ManualLog)
				assert.Contains(t, *receipt.ManualLog, "case")
				assert.NotContains(t, *receipt.ManualLog, ip)
				require.ErrorIs(t, RepairManualTopUpLog(order.Id, "wrong", "ops", "case"), errCreditLogConflict)
			}
			require.NoError(t, ManualCompleteTopUp(order.TradeNo, "192.0.2.99", common.NewRequestId()))
			current := GetTopUpByTradeNo(order.TradeNo)
			require.NotNil(t, current)
			pending, err = current.PendingManualLogRequest()
			require.NoError(t, err)
			assert.Empty(t, pending)
			assert.Equal(t, credited.CompleteTime, current.CompleteTime)
			assert.Equal(t, 2, getUserQuotaForPaymentGuardTest(t, user.Id))
			var logs []Log
			require.NoError(t, LOG_DB.Where("type = ? AND user_id = ?", LogTypeTopup, user.Id).Find(&logs).Error)
			require.Len(t, logs, 1)
			assert.Equal(t, rid, logs[0].RequestId)
			assert.Equal(t, ip, logs[0].Ip)
			assert.Equal(t, credited.CompleteTime, logs[0].CreatedAt)
		})
	}
}

type lostCreditAckPool struct{ *sql.DB }
type lostCreditAckTx struct{ *sql.Tx }

func (pool lostCreditAckPool) BeginTx(ctx context.Context, opts *sql.TxOptions) (gorm.ConnPool, error) {
	tx, err := pool.DB.BeginTx(ctx, opts)
	if err != nil {
		return nil, err
	}
	return &lostCreditAckTx{tx}, nil
}

func (tx lostCreditAckTx) Commit() error {
	if err := tx.Tx.Commit(); err != nil {
		return err
	}
	return errors.New("credit acknowledgement lost")
}

func TestManualCreditLostCommitAcknowledgement(t *testing.T) {
	truncateTables(t)
	server := useUserCacheMiniRedis(t)
	user := insertUserForPaymentGuardTest(t, 508, 10)
	order := createEpayTestOrder(t, user.Id, "lost-ack", PaymentProviderCreem, common.TopUpStatusPending)
	require.NoError(t, populateUserCache(*user))
	require.True(t, server.Exists(getUserCacheKey(user.Id)))
	db := DB
	pool, err := db.DB()
	require.NoError(t, err)
	broken := db.WithContext(context.Background())
	broken.Statement.ConnPool = lostCreditAckPool{pool}
	DB, LOG_DB = broken, broken
	t.Cleanup(func() { DB, LOG_DB = db, db })
	rid := common.NewRequestId()
	err = ManualCompleteTopUp(order.TradeNo, "192.0.2.58", rid)
	DB, LOG_DB = db, db
	require.ErrorContains(t, err, "credit acknowledgement lost")
	assert.False(t, server.Exists(getUserCacheKey(user.Id)))
	assert.Equal(t, 12, getUserQuotaForPaymentGuardTest(t, user.Id))
	require.NoError(t, RepairManualTopUpLog(order.Id, rid, "ops", "case"))
	require.NoError(t, ManualCompleteTopUp(order.TradeNo, "192.0.2.58", common.NewRequestId()))
	assert.Equal(t, 12, getUserQuotaForPaymentGuardTest(t, user.Id))
	var entries []Log
	require.NoError(t, LOG_DB.Where("type = ? AND user_id = ?", LogTypeTopup, user.Id).Find(&entries).Error)
	require.Len(t, entries, 1)
	assert.Equal(t, rid, entries[0].RequestId)
}

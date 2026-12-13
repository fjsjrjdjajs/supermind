package controller

import (
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strconv"
	"strings"
	"testing"

	"github.com/SuperMind/supermind/common"
	"github.com/SuperMind/supermind/model"
	"github.com/SuperMind/supermind/setting"
	"github.com/SuperMind/supermind/setting/operation_setting"
	"github.com/gin-gonic/gin"
	"github.com/glebarez/sqlite"
	"github.com/shopspring/decimal"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"github.com/stripe/stripe-go/v81"
	"gorm.io/gorm"
)

func TestTopUpQuotaValidation(t *testing.T) {
	oldQuotaPerUnit := common.QuotaPerUnit
	oldDisplayType := operation_setting.GetGeneralSetting().QuotaDisplayType
	common.QuotaPerUnit = 500000
	t.Cleanup(func() {
		common.QuotaPerUnit = oldQuotaPerUnit
		operation_setting.GetGeneralSetting().QuotaDisplayType = oldDisplayType
	})

	testCases := []struct {
		name        string
		displayType string
		amount      int64
		wantQuota   int
		wantErr     bool
	}{
		{
			name:        "currency amount below limit",
			displayType: operation_setting.QuotaDisplayTypeUSD,
			amount:      4294,
			wantQuota:   2_147_000_000,
		},
		{
			name:        "currency amount above limit",
			displayType: operation_setting.QuotaDisplayTypeUSD,
			amount:      4295,
			wantQuota:   2_147_500_000,
		},
		{
			name:        "token amount preserves settlement truncation",
			displayType: operation_setting.QuotaDisplayTypeTokens,
			amount:      2_147_500_000,
			wantQuota:   2_147_500_000,
		},
		{
			name:        "token amount above legacy int32 range",
			displayType: operation_setting.QuotaDisplayTypeTokens,
			amount:      4_294_500_000,
			wantQuota:   4_294_500_000,
		},
	}

	for _, tc := range testCases {
		t.Run(tc.name, func(t *testing.T) {
			operation_setting.GetGeneralSetting().QuotaDisplayType = tc.displayType
			quota, err := getTopUpQuota(tc.amount)
			if tc.wantErr {
				require.Error(t, err)
				return
			}
			require.NoError(t, err)
			assert.Equal(t, tc.wantQuota, quota)
		})
	}
}

func TestValidateTopUpQuotaReturnsMaximumAmount(t *testing.T) {
	oldQuotaPerUnit := common.QuotaPerUnit
	oldDisplayType := operation_setting.GetGeneralSetting().QuotaDisplayType
	common.QuotaPerUnit = 500000
	operation_setting.GetGeneralSetting().QuotaDisplayType = operation_setting.QuotaDisplayTypeUSD
	t.Cleanup(func() {
		common.QuotaPerUnit = oldQuotaPerUnit
		operation_setting.GetGeneralSetting().QuotaDisplayType = oldDisplayType
	})

	maxAmount := decimal.NewFromInt(common.MaxWalletQuota).
		Div(decimal.NewFromFloat(common.QuotaPerUnit)).
		Floor().IntPart()

	_, err := validateTopUpQuota(maxAmount)
	require.NoError(t, err)
	_, err = validateTopUpQuota(maxAmount + 1)
	require.EqualError(t, err, fmt.Sprintf("Top-up amount cannot exceed %d", maxAmount))
}

func TestRequestAmountRejectsTopUpThatCannotBeSettled(t *testing.T) {
	oldQuotaPerUnit := common.QuotaPerUnit
	oldDisplayType := operation_setting.GetGeneralSetting().QuotaDisplayType
	common.QuotaPerUnit = 500000
	operation_setting.GetGeneralSetting().QuotaDisplayType = operation_setting.QuotaDisplayTypeUSD
	t.Cleanup(func() {
		common.QuotaPerUnit = oldQuotaPerUnit
		operation_setting.GetGeneralSetting().QuotaDisplayType = oldDisplayType
	})

	gin.SetMode(gin.TestMode)
	recorder := httptest.NewRecorder()
	ctx, _ := gin.CreateTestContext(recorder)
	maxAmount := decimal.NewFromInt(common.MaxWalletQuota).
		Div(decimal.NewFromFloat(common.QuotaPerUnit)).
		Floor().IntPart()
	ctx.Request = httptest.NewRequest(
		http.MethodPost,
		"/api/user/amount",
		strings.NewReader(fmt.Sprintf(`{"amount":%d}`, maxAmount+1)),
	)
	ctx.Request.Header.Set("Content-Type", "application/json")

	RequestAmount(ctx)

	assert.Equal(t, http.StatusOK, recorder.Code)
	assert.JSONEq(t, fmt.Sprintf(`{"message":"error","data":"Top-up amount cannot exceed %d","message_key":"Top-up amount cannot exceed {{max}}","message_params":{"max":%d}}`, maxAmount, maxAmount), recorder.Body.String())
}

func TestRequestAmountRejectsTopUpThatWouldOverflowWallet(t *testing.T) {
	oldQuotaPerUnit := common.QuotaPerUnit
	oldDisplayType := operation_setting.GetGeneralSetting().QuotaDisplayType
	oldDB := model.DB
	common.QuotaPerUnit = 500000
	operation_setting.GetGeneralSetting().QuotaDisplayType = operation_setting.QuotaDisplayTypeUSD

	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	require.NoError(t, err)
	require.NoError(t, db.AutoMigrate(&model.User{}))
	model.DB = db
	t.Cleanup(func() {
		common.QuotaPerUnit = oldQuotaPerUnit
		operation_setting.GetGeneralSetting().QuotaDisplayType = oldDisplayType
		model.DB = oldDB
		sqlDB, dbErr := db.DB()
		if dbErr == nil {
			require.NoError(t, sqlDB.Close())
		}
	})

	require.NoError(t, model.DB.Create(&model.User{
		Id:       42,
		Username: "topup_capacity_user",
		Quota:    common.MaxWalletQuota - 100_000,
		Status:   common.UserStatusEnabled,
	}).Error)

	gin.SetMode(gin.TestMode)
	recorder := httptest.NewRecorder()
	ctx, _ := gin.CreateTestContext(recorder)
	ctx.Set("id", 42)
	ctx.Request = httptest.NewRequest(
		http.MethodPost,
		"/api/user/amount",
		strings.NewReader(`{"amount":1}`),
	)
	ctx.Request.Header.Set("Content-Type", "application/json")

	RequestAmount(ctx)

	assert.Equal(t, http.StatusOK, recorder.Code)
	assert.JSONEq(t, `{"message":"error","data":"Top-up quota limit exceeded","message_key":"Top-up quota limit exceeded"}`, recorder.Body.String())
}

func TestValidateCreditedQuotaRejectsOverflow(t *testing.T) {
	_, err := validateCreditedQuota(decimal.NewFromInt(int64(common.MaxWalletQuota / 2)))
	require.NoError(t, err)
	_, err = validateCreditedQuota(decimal.Zero)
	require.EqualError(t, err, "The top-up must add more than 0 to the balance")
	_, err = validateCreditedQuota(decimal.NewFromInt(common.MaxWalletQuota + 1))
	require.EqualError(
		t,
		err,
		"This top-up is too large for the system to record",
	)
}

// A Stripe Checkout Session sells amount units of the fixed StripePriceId: neither the top-up group
// ratio nor an amount discount reaches Stripe. The /stripe/amount preview, the stored order and the
// credit must therefore all follow those amount units, including for orders created while the
// credit still followed the group ratio.
func TestStripeTopUpCreditsPurchasedUnitsWhateverTheGroupRatio(t *testing.T) {
	db := setupStripeWebhookTest(t)
	paymentSetting := operation_setting.GetPaymentSetting()
	oldTopupGroupRatio := common.TopupGroupRatio2JSONString()
	oldUnitPrice := setting.StripeUnitPrice
	oldMinTopUp := setting.StripeMinTopUp
	oldDisplayType := operation_setting.GetGeneralSetting().QuotaDisplayType
	oldAmountDiscount := paymentSetting.AmountDiscount
	oldBackend := stripe.GetBackend(stripe.APIBackend)
	t.Cleanup(func() {
		require.NoError(t, common.UpdateTopupGroupRatioByJSONString(oldTopupGroupRatio))
		setting.StripeUnitPrice = oldUnitPrice
		setting.StripeMinTopUp = oldMinTopUp
		operation_setting.GetGeneralSetting().QuotaDisplayType = oldDisplayType
		paymentSetting.AmountDiscount = oldAmountDiscount
		stripe.SetBackend(stripe.APIBackend, oldBackend)
	})
	require.NoError(t, common.UpdateTopupGroupRatioByJSONString(`{"default":1,"premium":2,"discounted":0.5}`))
	setting.StripeUnitPrice = 1.5
	setting.StripeMinTopUp = 1
	operation_setting.GetGeneralSetting().QuotaDisplayType = operation_setting.QuotaDisplayTypeUSD
	paymentSetting.AmountDiscount = map[int]float64{10: 0.8}

	// The Stripe API records the Checkout Session the gateway asks for.
	var checkout url.Values
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		require.NoError(t, r.ParseForm())
		checkout = r.PostForm
		w.Header().Set("Content-Type", "application/json")
		_, _ = io.WriteString(w, `{"id":"cs_ratio","object":"checkout.session","url":"https://checkout.stripe.test/cs_ratio"}`)
	}))
	t.Cleanup(server.Close)
	stripe.SetBackend(stripe.APIBackend, stripe.GetBackendWithConfig(stripe.APIBackend, &stripe.BackendConfig{
		URL: stripe.String(server.URL), MaxNetworkRetries: stripe.Int64(0),
	}))

	const amount = 10
	const stripeCharge = "15.00" // amount x StripeUnitPrice, what the Checkout Session charges
	wantQuota := amount * int(common.QuotaPerUnit)
	request := func(handler gin.HandlerFunc, userId int, path string) string {
		recorder := httptest.NewRecorder()
		ctx, _ := gin.CreateTestContext(recorder)
		ctx.Set("id", userId)
		ctx.Request = httptest.NewRequest(http.MethodPost, path,
			strings.NewReader(fmt.Sprintf(`{"amount":%d,"payment_method":"stripe"}`, amount)))
		ctx.Request.Header.Set("Content-Type", "application/json")
		handler(ctx)
		require.Equal(t, http.StatusOK, recorder.Code)
		return recorder.Body.String()
	}
	settle := func(tradeNo string, amountTotal int) {
		object := stripeTestEventObject("cs_"+tradeNo, tradeNo, "cus_"+tradeNo, map[string]string{stripeOrderMetadataKey: tradeNo})
		object["amount_total"] = amountTotal
		require.Equal(t, http.StatusOK, postStripeEvent(t, stripe.EventTypeCheckoutSessionCompleted, object))
	}

	for _, tc := range []struct {
		group string
		ratio float64
	}{
		{group: "premium", ratio: 2},
		{group: "discounted", ratio: 0.5},
	} {
		t.Run(tc.group, func(t *testing.T) {
			user := model.User{Username: "stripe-" + tc.group, Status: common.UserStatusEnabled, AffCode: "stripe-aff-" + tc.group, Group: tc.group}
			require.NoError(t, db.Create(&user).Error)

			assert.JSONEq(t, `{"message":"success","data":"`+stripeCharge+`"}`,
				request(RequestStripeAmount, user.Id, "/api/user/stripe/amount"))

			checkout = nil
			assert.Contains(t, request(RequestStripePay, user.Id, "/api/user/stripe/pay"), "https://checkout.stripe.test/cs_ratio")
			assert.Equal(t, setting.StripePriceId, checkout.Get("line_items[0][price]"))
			assert.Equal(t, strconv.Itoa(amount), checkout.Get("line_items[0][quantity]"))
			assert.Empty(t, checkout.Get("line_items[0][price_data][unit_amount]"))

			var order model.TopUp
			require.NoError(t, db.Where("user_id = ?", user.Id).First(&order).Error)
			assert.Equal(t, int64(amount), order.Amount)
			assert.Equal(t, stripeCharge, strconv.FormatFloat(order.Money, 'f', 2, 64))

			settle(order.TradeNo, 1500)
			require.NoError(t, db.First(&user, user.Id).Error)
			assert.Equal(t, wantQuota, user.Quota)

			// An order created while the credit still followed the group ratio stored Money = amount x ratio.
			legacy := model.TopUp{UserId: user.Id, Amount: amount, Money: amount * tc.ratio, TradeNo: "ref_legacy_" + tc.group,
				PaymentMethod: model.PaymentMethodStripe, PaymentProvider: model.PaymentProviderStripe,
				Status: common.TopUpStatusPending, CreateTime: common.GetTimestamp()}
			require.NoError(t, db.Create(&legacy).Error)
			settle(legacy.TradeNo, 1000)
			require.NoError(t, db.First(&user, user.Id).Error)
			assert.Equal(t, 2*wantQuota, user.Quota)
		})
	}

	// With TOKENS display the client sends a token count. Stripe sells, the order stores and the
	// top-up credits the same whole units, and the preview shows what Stripe charges for them.
	t.Run("tokens display", func(t *testing.T) {
		operation_setting.GetGeneralSetting().QuotaDisplayType = operation_setting.QuotaDisplayTypeTokens
		user := model.User{Username: "stripe-tokens", Status: common.UserStatusEnabled, AffCode: "stripe-aff-tokens", Group: "default"}
		require.NoError(t, db.Create(&user).Error)
		requestTokens := func(handler gin.HandlerFunc, path string, tokens int64) string {
			recorder := httptest.NewRecorder()
			ctx, _ := gin.CreateTestContext(recorder)
			ctx.Set("id", user.Id)
			ctx.Request = httptest.NewRequest(http.MethodPost, path,
				strings.NewReader(fmt.Sprintf(`{"amount":%d,"payment_method":"stripe"}`, tokens)))
			ctx.Request.Header.Set("Content-Type", "application/json")
			handler(ctx)
			return recorder.Body.String()
		}
		tokens := int64(wantQuota) + 123 // the part below one unit is not sold

		assert.JSONEq(t, `{"message":"success","data":"`+stripeCharge+`"}`,
			requestTokens(RequestStripeAmount, "/api/user/stripe/amount", tokens))
		checkout = nil
		assert.Contains(t, requestTokens(RequestStripePay, "/api/user/stripe/pay", tokens), "https://checkout.stripe.test/cs_ratio")
		assert.Equal(t, strconv.Itoa(amount), checkout.Get("line_items[0][quantity]"))

		var order model.TopUp
		require.NoError(t, db.Where("user_id = ?", user.Id).First(&order).Error)
		assert.Equal(t, int64(amount), order.Amount)
		assert.Equal(t, stripeCharge, strconv.FormatFloat(order.Money, 'f', 2, 64))
		settle(order.TradeNo, 1500)
		require.NoError(t, db.First(&user, user.Id).Error)
		assert.Equal(t, wantQuota, user.Quota)
		var topupLog model.Log
		require.NoError(t, model.LOG_DB.Where("user_id = ? AND type = ?", user.Id, model.LogTypeTopup).First(&topupLog).Error)
		assert.Contains(t, topupLog.Content, stripeCharge, "the log shows the payment, not the unit count")

		// Less than one unit, and more than the largest top-up, are refused before Stripe is asked.
		maxTokens := int64(stripeMaxUnits+1)*int64(common.QuotaPerUnit) - 1
		for _, refused := range []int64{int64(common.QuotaPerUnit) - 1, maxTokens + 1} {
			checkout = nil
			assert.Contains(t, requestTokens(RequestStripePay, "/api/user/stripe/pay", refused), `"success":false`, refused)
			assert.Nil(t, checkout, refused)
		}
		assert.Equal(t, maxTokens, getStripeMaxTopup())
		assert.Equal(t, int64(stripeMaxUnits), getStripeUnits(maxTokens))
	})
}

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

func TestTopUpMinimumInTokens(t *testing.T) {
	oldQuota, oldDisplay := common.QuotaPerUnit, operation_setting.GetGeneralSetting().QuotaDisplayType
	oldEpay, oldStripe := operation_setting.MinTopUp, setting.StripeMinTopUp
	oldWaffo, oldPancake := setting.WaffoMinTopUp, setting.WaffoPancakeMinTopUp
	oldEnabled := setting.WaffoEnabled
	oldMerchant, oldKey, oldProduct := setting.WaffoPancakeMerchantID, setting.WaffoPancakePrivateKey, setting.WaffoPancakeProductID
	t.Cleanup(func() {
		common.QuotaPerUnit, operation_setting.GetGeneralSetting().QuotaDisplayType = oldQuota, oldDisplay
		operation_setting.MinTopUp, setting.StripeMinTopUp = oldEpay, oldStripe
		setting.WaffoMinTopUp, setting.WaffoPancakeMinTopUp = oldWaffo, oldPancake
		setting.WaffoEnabled = oldEnabled
		setting.WaffoPancakeMerchantID, setting.WaffoPancakePrivateKey, setting.WaffoPancakeProductID = oldMerchant, oldKey, oldProduct
	})
	operation_setting.GetGeneralSetting().QuotaDisplayType = operation_setting.QuotaDisplayTypeTokens
	operation_setting.MinTopUp, setting.StripeMinTopUp = 2, 2
	setting.WaffoEnabled = true
	setting.WaffoPancakeMerchantID, setting.WaffoPancakePrivateKey, setting.WaffoPancakeProductID = "test", "test", "test"

	for _, minimum := range []struct {
		perUnit float64
		tokens  int
	}{
		{500_000, 1_000_000},
		{2.1, 5},
	} {
		common.QuotaPerUnit = minimum.perUnit
		// Waffo settings already store quantities in request units.
		setting.WaffoMinTopUp, setting.WaffoPancakeMinTopUp = minimum.tokens, minimum.tokens
		amount, err := validateTopUpQuota(int64(minimum.tokens), topUpMinimum{usd: 2})
		require.NoError(t, err)
		assert.EqualValues(t, 2, amount.usd)
		waffo, err := validateTopUpQuota(int64(minimum.tokens), topUpMinimum{quantity: minimum.tokens})
		require.NoError(t, err)
		assert.Equal(t, amount, waffo)

		for _, tc := range []struct {
			path    string
			handler gin.HandlerFunc
		}{
			{"amount", RequestAmount},
			{"pay", RequestEpay},
			{"stripe/amount", RequestStripeAmount},
			{"stripe/pay", RequestStripePay},
			{"waffo/amount", RequestWaffoAmount},
			{"waffo/pay", RequestWaffoPay},
			{"waffo-pancake/amount", RequestWaffoPancakeAmount},
			{"waffo-pancake/pay", RequestWaffoPancakePay},
		} {
			t.Run(fmt.Sprintf("%g/%s", minimum.perUnit, tc.path), func(t *testing.T) {
				recorder := httptest.NewRecorder()
				ctx, _ := gin.CreateTestContext(recorder)
				body := fmt.Sprintf(`{"amount":%d,"payment_method":"stripe"}`, minimum.tokens-1)
				ctx.Request = httptest.NewRequest(http.MethodPost, "/api/user/"+tc.path, strings.NewReader(body))
				tc.handler(ctx)
				var result struct {
					Key    string         `json:"message_key"`
					Params map[string]int `json:"message_params"`
				}
				require.NoError(t, common.Unmarshal(recorder.Body.Bytes(), &result))
				assert.Equal(t, "Top-up amount cannot be less than {{min}}", result.Key)
				assert.Equal(t, minimum.tokens, result.Params["min"])
			})
		}
	}
}

func TestTopUpPriceKeepsValidatedUnits(t *testing.T) {
	oldQuota, oldDisplay := common.QuotaPerUnit, operation_setting.GetGeneralSetting().QuotaDisplayType
	oldPrices, oldStripe := operation_setting.Price, setting.StripeUnitPrice
	oldWaffo, oldPancake := setting.WaffoUnitPrice, setting.WaffoPancakeUnitPrice
	oldDiscounts := operation_setting.GetPaymentSetting().AmountDiscount
	oldGroups := common.TopupGroupRatio2JSONString()
	t.Cleanup(func() {
		common.QuotaPerUnit, operation_setting.GetGeneralSetting().QuotaDisplayType = oldQuota, oldDisplay
		operation_setting.Price, setting.StripeUnitPrice = oldPrices, oldStripe
		setting.WaffoUnitPrice, setting.WaffoPancakeUnitPrice = oldWaffo, oldPancake
		operation_setting.GetPaymentSetting().AmountDiscount = oldDiscounts
		require.NoError(t, common.UpdateTopupGroupRatioByJSONString(oldGroups))
	})
	common.QuotaPerUnit = 500_000
	operation_setting.GetGeneralSetting().QuotaDisplayType = operation_setting.QuotaDisplayTypeTokens
	operation_setting.Price, setting.StripeUnitPrice = 2, 1.5
	setting.WaffoUnitPrice, setting.WaffoPancakeUnitPrice = 4, 6
	const raw = 1_750_001 // Three whole units and an unsold fraction.
	operation_setting.GetPaymentSetting().AmountDiscount = map[int]float64{raw: 0.5}
	require.NoError(t, common.UpdateTopupGroupRatioByJSONString(`{"default":1}`))
	amount, err := validateTopUpQuota(raw, topUpMinimum{usd: 1})
	require.NoError(t, err)
	assert.Equal(t, 1_500_000, amount.quota)
	assert.EqualValues(t, 3, amount.usd)

	// A settings refresh between the capacity check and checkout must not
	// reinterpret the request as 1,750,001 USD or lose its preset discount.
	operation_setting.GetGeneralSetting().QuotaDisplayType = operation_setting.QuotaDisplayTypeUSD
	common.QuotaPerUnit = 100
	paid, original, err := quoteEpayTopUp(amount, "default")
	require.NoError(t, err)
	assert.Equal(t, 3.0, paid)
	assert.Equal(t, 6.0, original)
	assert.Equal(t, 6.0, getWaffoPayMoney(amount, "default"))
	assert.Equal(t, 9.0, getWaffoPancakePayMoney(amount, "default"))
	assert.Equal(t, 4.5, getStripePayMoney(amount.usd))
}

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
	}{
		{
			name:        "currency amount below legacy int32 limit",
			displayType: operation_setting.QuotaDisplayTypeUSD,
			amount:      4294,
			wantQuota:   2_147_000_000,
		},
		{
			name:        "currency amount above legacy int32 limit",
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
			amount, err := validateTopUpQuota(tc.amount, topUpMinimum{usd: 1})
			require.NoError(t, err)
			assert.Equal(t, tc.wantQuota, amount.quota)
		})
	}
}

func TestTopUpOperationLimit(t *testing.T) {
	oldQuotaPerUnit := common.QuotaPerUnit
	oldDisplayType := operation_setting.GetGeneralSetting().QuotaDisplayType
	common.QuotaPerUnit = 500000
	t.Cleanup(func() {
		common.QuotaPerUnit = oldQuotaPerUnit
		operation_setting.GetGeneralSetting().QuotaDisplayType = oldDisplayType
	})

	for _, tc := range []struct {
		display string
		maximum int64
	}{
		{operation_setting.QuotaDisplayTypeUSD, 10_000},
		{operation_setting.QuotaDisplayTypeCustom, 10_000},
		{operation_setting.QuotaDisplayTypeTokens, 5_000_000_000},
	} {
		t.Run(tc.display, func(t *testing.T) {
			operation_setting.GetGeneralSetting().QuotaDisplayType = tc.display
			amount, err := validateTopUpQuota(tc.maximum, topUpMinimum{usd: 1})
			require.NoError(t, err)
			assert.Equal(t, 5_000_000_000, amount.quota)
			assert.EqualValues(t, 10_000, amount.usd)
			_, err = validateTopUpQuota(tc.maximum+1, topUpMinimum{usd: 1})
			require.Error(t, err)
		})
	}
}

func TestTopUpAtFractionalWalletBoundary(t *testing.T) {
	db := setupManageUserTestDB(t)
	display := operation_setting.GetGeneralSetting()
	oldUnits, oldDisplay := common.QuotaPerUnit, display.QuotaDisplayType
	t.Cleanup(func() { common.QuotaPerUnit, display.QuotaDisplayType = oldUnits, oldDisplay })
	common.QuotaPerUnit = 2.10006
	display.QuotaDisplayType = operation_setting.QuotaDisplayTypeUSD

	// Settlement rounds 21,000.6 wallet units to 21,001. Check the actual
	// credit for capacity, but use the requested USD for the operation limit.
	payer := model.User{Username: "fractional", Quota: common.MaxWalletQuota - 21_001}
	require.NoError(t, db.Create(&payer).Error)
	quote, err := validateTopUpQuota(10_000, topUpMinimum{usd: 1})
	require.NoError(t, err)
	require.Equal(t, 21_001, quote.quota)
	require.NoError(t, model.ValidateTopUpQuotaCapacity(payer.Id, quote.quota))
	require.NoError(t, db.Model(&payer).Update("quota", common.MaxWalletQuota-21_000).Error)
	require.ErrorIs(t, model.ValidateTopUpQuotaCapacity(payer.Id, quote.quota), model.ErrTopUpQuotaLimitExceeded)
	_, err = validateTopUpQuota(10_001, topUpMinimum{usd: 1})
	require.ErrorContains(t, err, "10000")

	display.QuotaDisplayType = operation_setting.QuotaDisplayTypeTokens
	quote, err = validateTopUpQuota(21_000, topUpMinimum{usd: 1})
	require.NoError(t, err)
	assert.EqualValues(t, 9_999, quote.usd)
	assert.Equal(t, 20_998, quote.quota)
	_, err = validateTopUpQuota(21_001, topUpMinimum{usd: 1})
	require.Error(t, err)
	_, err = validateCreditedQuota(decimal.NewFromInt(21_001))
	require.Error(t, err, "a raw credit has no USD order to round")
}

func TestPlategaOperationLimit(t *testing.T) {
	oldQuotaPerUnit := common.QuotaPerUnit
	common.QuotaPerUnit = 500000
	t.Cleanup(func() { common.QuotaPerUnit = oldQuotaPerUnit })

	// Check the amount actually sent to the processor, including a half-kopeck
	// at the upper boundary. The credit must still use the original USD price.
	cfg := plategaConfig{Minimum: 1, Rate: "100"}
	kopecks, quota, err := cfg.dollarCheckout(10_000)
	require.NoError(t, err)
	assert.EqualValues(t, 1_000_000, kopecks)
	assert.Equal(t, 50_000_000, quota)
	_, _, err = cfg.dollarCheckout(10_001)
	require.EqualError(t, err, "Payment must be between 1 and 10000 RUB")
	cfg.Rate = "100.000049"
	kopecks, _, err = cfg.dollarCheckout(10_000)
	require.NoError(t, err)
	assert.EqualValues(t, 1_000_000, kopecks)
	cfg.Rate = "100.00005"
	_, _, err = cfg.dollarCheckout(10_000)
	require.EqualError(t, err, "Payment must be between 1 and 10000 RUB")
	_, err = cfg.quota(10_001)
	require.EqualError(t, err, "Payment must be between 1 and 10000 RUB")

	// At a low rate the existing USD safety cap can still be lower.
	cfg.Rate = "0.834817"
	kopecks, quota, err = cfg.dollarCheckout(1_000_000)
	require.NoError(t, err)
	assert.EqualValues(t, 834_817, kopecks)
	assert.Equal(t, 5_000_000_000, quota)
	_, _, err = cfg.dollarCheckout(1_000_001)
	require.ErrorContains(t, err, "10000")
	_, err = cfg.quota(8348)
	require.NoError(t, err)
	_, err = cfg.quota(8349)
	require.ErrorContains(t, err, "8348")
	_, _, err = cfg.dollarCheckout(1)
	require.EqualError(t, err, "Payment must be between 1 and 8348.17 RUB")

	common.QuotaPerUnit = 2.10006
	cfg.Rate = "0.80"
	quota, err = cfg.quota(8000)
	require.NoError(t, err)
	assert.Equal(t, 21_001, quota)
	_, err = cfg.quota(8001)
	require.ErrorContains(t, err, "8000")
}

func TestTopUpRequestsRejectExcessBeforeCheckout(t *testing.T) {
	oldQuota, oldDisplay := common.QuotaPerUnit, operation_setting.GetGeneralSetting().QuotaDisplayType
	oldWaffo, oldCreem := setting.WaffoEnabled, setting.CreemProducts
	oldMerchant, oldKey, oldProduct := setting.WaffoPancakeMerchantID, setting.WaffoPancakePrivateKey, setting.WaffoPancakeProductID
	t.Cleanup(func() {
		common.QuotaPerUnit, operation_setting.GetGeneralSetting().QuotaDisplayType = oldQuota, oldDisplay
		setting.WaffoEnabled, setting.CreemProducts = oldWaffo, oldCreem
		setting.WaffoPancakeMerchantID, setting.WaffoPancakePrivateKey, setting.WaffoPancakeProductID = oldMerchant, oldKey, oldProduct
	})
	common.QuotaPerUnit = 500000
	setting.WaffoEnabled = true
	setting.WaffoPancakeMerchantID, setting.WaffoPancakePrivateKey, setting.WaffoPancakeProductID = "test", "test", "test"
	setting.CreemProducts = `[{"productId":"large","price":1,"currency":"USD","quota":5000000001}]`

	for _, tc := range []struct {
		path    string
		handler gin.HandlerFunc
	}{
		{"amount", RequestAmount},
		{"pay", RequestEpay},
		{"waffo/amount", RequestWaffoAmount},
		{"waffo/pay", RequestWaffoPay},
		{"waffo-pancake/amount", RequestWaffoPancakeAmount},
		{"waffo-pancake/pay", RequestWaffoPancakePay},
		{"stripe/amount", RequestStripeAmount},
		{"stripe/pay", RequestStripePay},
		{"creem/pay", RequestCreemPay},
	} {
		t.Run(tc.path, func(t *testing.T) {
			for _, display := range []string{operation_setting.QuotaDisplayTypeUSD, operation_setting.QuotaDisplayTypeTokens} {
				operation_setting.GetGeneralSetting().QuotaDisplayType = display
				amount := int64(10_001)
				if display == operation_setting.QuotaDisplayTypeTokens {
					amount = 5_000_000_001
				}
				method, _, _ := strings.Cut(tc.path, "/")
				body := fmt.Sprintf(`{"amount":%d,"payment_method":%q}`, amount, method)
				if tc.path == "creem/pay" {
					body = `{"product_id":"large","payment_method":"creem"}`
				}
				recorder := httptest.NewRecorder()
				ctx, _ := gin.CreateTestContext(recorder)
				ctx.Request = httptest.NewRequest(http.MethodPost, "/api/user/"+tc.path, strings.NewReader(body))
				ctx.Set("id", 42)
				tc.handler(ctx)
				require.Equal(t, http.StatusOK, recorder.Code)
				var result struct {
					Message string            `json:"message"`
					Key     string            `json:"message_key"`
					Quotas  map[string]int    `json:"message_quotas"`
					Params  map[string]string `json:"message_params"`
				}
				require.NoError(t, common.Unmarshal(recorder.Body.Bytes(), &result))
				assert.Equal(t, "The maximum amount per operation is {{amount}}.", result.Key, display)
				assert.Equal(t, map[string]int{"amount": 5_000_000_000}, result.Quotas, display)
				if display == operation_setting.QuotaDisplayTypeTokens {
					assert.Equal(t, "5000000000", result.Params["amount"])
				} else {
					assert.Equal(t, "＄10000.000000", result.Params["amount"])
				}
				if tc.path == "stripe/pay" {
					assert.Contains(t, result.Message, "maximum amount")
				} else {
					assert.Equal(t, "error", result.Message)
				}
			}
		})
	}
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
	oldQuotaPerUnit := common.QuotaPerUnit
	common.QuotaPerUnit = 500000
	t.Cleanup(func() { common.QuotaPerUnit = oldQuotaPerUnit })
	quota, err := validateCreditedQuota(decimal.NewFromInt(5_000_000_000))
	require.NoError(t, err)
	assert.Equal(t, 5_000_000_000, quota)
	_, err = validateCreditedQuota(decimal.Zero)
	require.EqualError(t, err, "The top-up must add more than 0 to the balance")
	_, err = validateCreditedQuota(decimal.NewFromInt(common.MaxWalletQuota + 1))
	var message *common.Message
	require.ErrorAs(t, err, &message)
	assert.Equal(t, map[string]int{"amount": 5_000_000_000}, message.Quotas)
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
		maxTokens := int64(common.WalletOperationQuotaLimit())
		for _, refused := range []int64{int64(common.QuotaPerUnit) - 1, maxTokens + 1} {
			checkout = nil
			assert.Contains(t, requestTokens(RequestStripePay, "/api/user/stripe/pay", refused), `"success":false`, refused)
			assert.Nil(t, checkout, refused)
		}
		assert.JSONEq(t, `{"message":"success","data":"15000.00"}`,
			requestTokens(RequestStripeAmount, "/api/user/stripe/amount", maxTokens))
	})
}

package controller

import (
	"bytes"
	"crypto/rand"
	"crypto/rsa"
	"crypto/x509"
	"encoding/base64"
	"io"
	"maps"
	"net/http"
	"net/http/httptest"
	"net/url"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/Calcium-Ion/go-epay/epay"
	"github.com/SuperMind/supermind/common"
	"github.com/SuperMind/supermind/model"
	"github.com/SuperMind/supermind/setting"
	"github.com/SuperMind/supermind/setting/operation_setting"
	"github.com/SuperMind/supermind/setting/system_setting"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"github.com/stripe/stripe-go/v81"
	"github.com/stripe/stripe-go/v81/webhook"
	waffoconfig "github.com/waffo-com/waffo-go/config"
	waffocore "github.com/waffo-com/waffo-go/core"
	"gorm.io/gorm"
)

func TestStripeWebhookEnabledRequiresTopUpAndWebhookConfig(t *testing.T) {
	originalAPISecret := setting.StripeApiSecret
	originalWebhookSecret := setting.StripeWebhookSecret
	originalPriceID := setting.StripePriceId
	t.Cleanup(func() {
		setting.StripeApiSecret = originalAPISecret
		setting.StripeWebhookSecret = originalWebhookSecret
		setting.StripePriceId = originalPriceID
	})

	setting.StripeWebhookSecret = ""
	setting.StripeApiSecret = "sk_test_123"
	setting.StripePriceId = "price_123"
	require.False(t, isStripeWebhookEnabled())

	setting.StripeWebhookSecret = "whsec_test"
	require.True(t, isStripeWebhookEnabled())

	setting.StripePriceId = ""
	require.False(t, isStripeWebhookEnabled())
}

func TestCreemWebhookEnabledRequiresTopUpAndWebhookConfig(t *testing.T) {
	originalAPIKey := setting.CreemApiKey
	originalProducts := setting.CreemProducts
	originalWebhookSecret := setting.CreemWebhookSecret
	t.Cleanup(func() {
		setting.CreemApiKey = originalAPIKey
		setting.CreemProducts = originalProducts
		setting.CreemWebhookSecret = originalWebhookSecret
	})

	setting.CreemWebhookSecret = ""
	setting.CreemApiKey = "creem_api_key"
	setting.CreemProducts = `[{"productId":"prod_123"}]`
	require.False(t, isCreemWebhookEnabled())

	setting.CreemWebhookSecret = "creem_secret"
	require.True(t, isCreemWebhookEnabled())

	setting.CreemProducts = "[]"
	require.False(t, isCreemWebhookEnabled())
}

func TestWaffoWebhookEnabledRequiresTopUpAndWebhookConfig(t *testing.T) {
	originalEnabled := setting.WaffoEnabled
	originalSandbox := setting.WaffoSandbox
	originalAPIKey := setting.WaffoApiKey
	originalPrivateKey := setting.WaffoPrivateKey
	originalPublicCert := setting.WaffoPublicCert
	originalSandboxAPIKey := setting.WaffoSandboxApiKey
	originalSandboxPrivateKey := setting.WaffoSandboxPrivateKey
	originalSandboxPublicCert := setting.WaffoSandboxPublicCert
	originalMerchantID := setting.WaffoMerchantId
	t.Cleanup(func() {
		setting.WaffoMerchantId = originalMerchantID
		setting.WaffoEnabled = originalEnabled
		setting.WaffoSandbox = originalSandbox
		setting.WaffoApiKey = originalAPIKey
		setting.WaffoPrivateKey = originalPrivateKey
		setting.WaffoPublicCert = originalPublicCert
		setting.WaffoSandboxApiKey = originalSandboxAPIKey
		setting.WaffoSandboxPrivateKey = originalSandboxPrivateKey
		setting.WaffoSandboxPublicCert = originalSandboxPublicCert
	})

	setting.WaffoEnabled = true
	setting.WaffoSandbox = false
	setting.WaffoMerchantId = "merchant-1"
	setting.WaffoApiKey = ""
	setting.WaffoPrivateKey = "private"
	setting.WaffoPublicCert = "public"
	require.False(t, isWaffoWebhookEnabled())

	setting.WaffoApiKey = "api"
	require.True(t, isWaffoWebhookEnabled())

	// The merchant id is what binds a signed notification to this merchant.
	setting.WaffoMerchantId = " "
	require.False(t, isWaffoWebhookEnabled())
	setting.WaffoMerchantId = "merchant-1"

	setting.WaffoEnabled = false
	require.False(t, isWaffoWebhookEnabled())

	setting.WaffoEnabled = true
	setting.WaffoSandbox = true
	setting.WaffoSandboxApiKey = ""
	setting.WaffoSandboxPrivateKey = "sandbox_private"
	setting.WaffoSandboxPublicCert = "sandbox_public"
	require.False(t, isWaffoWebhookEnabled())

	setting.WaffoSandboxApiKey = "sandbox_api"
	require.True(t, isWaffoWebhookEnabled())
}

func TestWaffoPancakeWebhookEnabledRequiresTopUpAndWebhookConfig(t *testing.T) {
	originalMerchantID := setting.WaffoPancakeMerchantID
	originalPrivateKey := setting.WaffoPancakePrivateKey
	originalProductID := setting.WaffoPancakeProductID
	t.Cleanup(func() {
		setting.WaffoPancakeMerchantID = originalMerchantID
		setting.WaffoPancakePrivateKey = originalPrivateKey
		setting.WaffoPancakeProductID = originalProductID
	})

	// Presence of all three credentials enables the gateway. Webhook public
	// keys are bundled in the SDK and there is no separate Enabled toggle —
	// clear any of the three fields to disable.
	setting.WaffoPancakeMerchantID = ""
	setting.WaffoPancakePrivateKey = "private"
	setting.WaffoPancakeProductID = "product"
	require.False(t, isWaffoPancakeWebhookEnabled())

	setting.WaffoPancakeMerchantID = "merchant"
	require.True(t, isWaffoPancakeWebhookEnabled())

	setting.WaffoPancakeProductID = ""
	require.False(t, isWaffoPancakeWebhookEnabled())

	setting.WaffoPancakeProductID = "product"
	setting.WaffoPancakePrivateKey = ""
	require.False(t, isWaffoPancakeWebhookEnabled())
}

func TestEpayWebhookEnabledRequiresTopUpAndWebhookConfig(t *testing.T) {
	originalPayAddress := operation_setting.PayAddress
	originalEpayID := operation_setting.EpayId
	originalEpayKey := operation_setting.EpayKey
	paymentSetting := operation_setting.GetPaymentSetting()
	originalSignType := paymentSetting.EpaySignType
	originalMerchantPrivateKey := paymentSetting.EpayMerchantPrivateKey
	originalPlatformPublicKey := paymentSetting.EpayPlatformPublicKey
	originalPayMethods := operation_setting.PayMethods2JsonString()
	t.Cleanup(func() {
		operation_setting.PayAddress = originalPayAddress
		operation_setting.EpayId = originalEpayID
		operation_setting.EpayKey = originalEpayKey
		paymentSetting.EpaySignType = originalSignType
		paymentSetting.EpayMerchantPrivateKey = originalMerchantPrivateKey
		paymentSetting.EpayPlatformPublicKey = originalPlatformPublicKey
		assert.NoError(t, operation_setting.UpdatePayMethodsByJsonString(originalPayMethods))
	})

	operation_setting.PayAddress = "https://pay.example.com"
	operation_setting.EpayId = "epay_id"
	operation_setting.EpayKey = ""
	paymentSetting.EpaySignType = operation_setting.EpaySignTypeMD5
	require.NoError(t, operation_setting.UpdatePayMethodsByJsonString(`[{"type":"alipay"}]`))
	require.False(t, isEpayWebhookEnabled())

	operation_setting.EpayKey = "epay_key"
	require.True(t, isEpayWebhookEnabled())

	require.NoError(t, operation_setting.UpdatePayMethodsByJsonString("null"))
	require.False(t, isEpayWebhookEnabled())

	// RSA needs both keys, and the MD5 key no longer counts.
	require.NoError(t, operation_setting.UpdatePayMethodsByJsonString(`[{"type":"alipay"}]`))
	paymentSetting.EpaySignType = operation_setting.EpaySignTypeRSA
	paymentSetting.EpayMerchantPrivateKey = "merchant_private_key"
	paymentSetting.EpayPlatformPublicKey = ""
	require.False(t, isEpayWebhookEnabled())

	paymentSetting.EpayPlatformPublicKey = "platform_public_key"
	operation_setting.EpayKey = ""
	require.True(t, isEpayWebhookEnabled())
}

func TestEpayMethodsDuringOptionReload(t *testing.T) {
	db, _, _, _ := setupSubscriptionEpay(t)
	previous := common.OptionMap
	common.OptionMap = maps.Clone(model.CurrentRequestPolicy().Options)
	t.Cleanup(func() { common.OptionMap = previous })
	const methods = `[{"type":"alipay"},{"type":"wxpay"},{"type":"qqpay"}]`
	require.NoError(t, db.Create(&model.Option{Key: "PayMethods", Value: methods}).Error)
	require.NoError(t, model.LoadOptionsFromDatabase())

	// Reloading the same list must not temporarily disable Epay for
	// checkout or expose an empty list in the wallet.
	rec := httptest.NewRecorder()
	ctx, _ := gin.CreateTestContext(rec)
	ctx.Request = httptest.NewRequest(http.MethodGet, "/api/user/topup/info", nil)
	var available bool
	var readers sync.WaitGroup
	readers.Go(func() { available = operation_setting.ContainsPayMethod("alipay") })
	readers.Go(func() { GetTopUpInfo(ctx) })
	err := model.LoadOptionsFromDatabase()
	readers.Wait()
	require.NoError(t, err)
	assert.True(t, available)
	var response struct {
		Data struct {
			Enabled bool                `json:"enable_online_topup"`
			Methods []map[string]string `json:"pay_methods"`
		}
	}
	require.NoError(t, common.Unmarshal(rec.Body.Bytes(), &response))
	assert.True(t, response.Data.Enabled)
	require.GreaterOrEqual(t, len(response.Data.Methods), 3)
	assert.Equal(t, "alipay", response.Data.Methods[0]["type"])
	assert.Equal(t, "wxpay", response.Data.Methods[1]["type"])
	assert.Equal(t, "qqpay", response.Data.Methods[2]["type"])
}

// epayCallbackCase is one callback sent to every Epay callback endpoint.
type epayCallbackCase struct {
	name         string
	params       map[string]string
	validPending bool
}

// setupEpayCallbackTest configures an Epay gateway and leaves model.DB nil:
// rejected callbacks and valid non-success events must never reach settlement,
// so an accidental attempt to settle fails the test.
func setupEpayCallbackTest(t *testing.T) {
	t.Helper()
	originalPayAddress := operation_setting.PayAddress
	originalEpayID := operation_setting.EpayId
	originalEpayKey := operation_setting.EpayKey
	paymentSetting := operation_setting.GetPaymentSetting()
	originalSignType := paymentSetting.EpaySignType
	originalMerchantPrivateKey := paymentSetting.EpayMerchantPrivateKey
	originalPlatformPublicKey := paymentSetting.EpayPlatformPublicKey
	originalPayMethods := operation_setting.PayMethods2JsonString()
	originalServerAddress := system_setting.ServerAddress
	originalDB := model.DB
	t.Cleanup(func() {
		operation_setting.PayAddress = originalPayAddress
		operation_setting.EpayId = originalEpayID
		operation_setting.EpayKey = originalEpayKey
		paymentSetting.EpaySignType = originalSignType
		paymentSetting.EpayMerchantPrivateKey = originalMerchantPrivateKey
		paymentSetting.EpayPlatformPublicKey = originalPlatformPublicKey
		assert.NoError(t, operation_setting.UpdatePayMethodsByJsonString(originalPayMethods))
		system_setting.ServerAddress = originalServerAddress
		model.DB = originalDB
	})
	operation_setting.PayAddress = "https://pay.example.com"
	operation_setting.EpayId = "epay_id"
	require.NoError(t, operation_setting.UpdatePayMethodsByJsonString(`[{"type":"alipay"}]`))
	system_setting.ServerAddress = "https://dashboard.example.com"
	model.DB = nil
}

// assertEpayCallbacksVerifyBeforeSettlement sends each callback to the top-up
// and subscription endpoints by GET and POST. Only a valid pending callback is
// accepted; every other callback is rejected.
func assertEpayCallbacksVerifyBeforeSettlement(t *testing.T, cases []epayCallbackCase) {
	t.Helper()
	endpoints := []struct {
		name             string
		path             string
		handler          gin.HandlerFunc
		status           int
		rejectedBody     string
		pendingBody      string
		rejectedLocation string
		pendingLocation  string
	}{
		{
			name: "topup notify", path: "/api/user/epay/notify", handler: EpayNotify,
			status: http.StatusOK, rejectedBody: "fail", pendingBody: "success",
		},
		{
			name: "subscription notify", path: "/api/subscription/epay/notify", handler: SubscriptionEpayNotify,
			status: http.StatusOK, rejectedBody: "fail", pendingBody: "fail",
		},
		{
			name: "subscription return", path: "/api/subscription/epay/return", handler: SubscriptionEpayReturn,
			status:           http.StatusFound,
			rejectedLocation: "https://dashboard.example.com/wallet?pay=fail",
			pendingLocation:  "https://dashboard.example.com/wallet?pay=pending",
		},
	}
	router := gin.New()
	for _, endpoint := range endpoints {
		router.Any(endpoint.path, endpoint.handler)
	}
	for _, endpoint := range endpoints {
		for _, method := range []string{http.MethodGet, http.MethodPost} {
			for _, tc := range cases {
				t.Run(endpoint.name+"/"+method+"/"+tc.name, func(t *testing.T) {
					params := url.Values{}
					for key, value := range tc.params {
						params.Set(key, value)
					}
					request := httptest.NewRequest(method, endpoint.path+"?"+params.Encode(), nil)
					if method == http.MethodPost {
						request = httptest.NewRequest(method, endpoint.path, strings.NewReader(params.Encode()))
						request.Header.Set("Content-Type", "application/x-www-form-urlencoded")
					}
					recorder := httptest.NewRecorder()
					require.NotPanics(t, func() { router.ServeHTTP(recorder, request) })
					assert.Equal(t, endpoint.status, recorder.Code)
					wantBody, wantLocation := endpoint.rejectedBody, endpoint.rejectedLocation
					if tc.validPending {
						wantBody, wantLocation = endpoint.pendingBody, endpoint.pendingLocation
					}
					if wantBody != "" {
						assert.Equal(t, wantBody, recorder.Body.String())
					}
					assert.Equal(t, wantLocation, recorder.Header().Get("Location"))
				})
			}
		}
	}
}

// newEpayRSAKeyPairForTest returns a throwaway key pair as single-line Base64
// text, the format Epay merchant consoles show.
func newEpayRSAKeyPairForTest(t *testing.T) (string, string) {
	t.Helper()
	key, err := rsa.GenerateKey(rand.Reader, 2048)
	require.NoError(t, err)
	privateDER, err := x509.MarshalPKCS8PrivateKey(key)
	require.NoError(t, err)
	publicDER, err := x509.MarshalPKIXPublicKey(&key.PublicKey)
	require.NoError(t, err)
	return base64.StdEncoding.EncodeToString(privateDER), base64.StdEncoding.EncodeToString(publicDER)
}

func TestEpayCallbacksVerifyBeforeSettlement(t *testing.T) {
	setupEpayCallbackTest(t)
	paymentSetting := operation_setting.GetPaymentSetting()
	paymentSetting.EpaySignType = operation_setting.EpaySignTypeMD5
	operation_setting.EpayKey = "test-key"
	require.True(t, isEpayWebhookEnabled())

	// Both ambiguous maps below had this same valid signing string in v0.0.4.
	// This must fail because of parameter ambiguity, not a mismatched signature.
	ambiguousSign := epay.MD5String("money=1.00&name=item&out_trade_no=other&out_trade_no=order&pid=epay_id&trade_status=TRADE_SUCCESS&type=alipay", "test-key")
	pendingSign := epay.MD5String("money=1.00&name=item%26other&out_trade_no=order&pid=epay_id&trade_status=WAIT_BUYER_PAY&type=alipay", "test-key")
	rows := []struct {
		name         string
		productName  string
		tradeNo      string
		status       string
		sign         string
		validPending bool
	}{
		{"separator in product name", "item&out_trade_no=other", "order", epay.StatusTradeSuccess, ambiguousSign, false},
		{"separator in order number", "item", "other&out_trade_no=order", epay.StatusTradeSuccess, ambiguousSign, false},
		{"invalid signature", "item", "order", epay.StatusTradeSuccess, "invalid", false},
		{"missing signature", "item", "order", epay.StatusTradeSuccess, "", false},
		{"valid pending with literal percent escape", "item%26other", "order", "WAIT_BUYER_PAY", pendingSign, true},
	}
	cases := make([]epayCallbackCase, 0, len(rows))
	for _, row := range rows {
		params := map[string]string{
			"pid": "epay_id", "type": "alipay", "money": "1.00",
			"name": row.productName, "out_trade_no": row.tradeNo,
			"trade_status": row.status, "sign_type": "MD5",
		}
		if row.sign != "" {
			params["sign"] = row.sign
		}
		cases = append(cases, epayCallbackCase{name: row.name, params: params, validPending: row.validPending})
	}
	assertEpayCallbacksVerifyBeforeSettlement(t, cases)
}

// An administrator turns Epay off by clearing its payment methods and keeps the keys. A
// correctly signed success callback then completes neither a top-up nor a subscription.
func TestDisabledEpayCompletesNoOrderFromASignedCallback(t *testing.T) {
	setupEpayCallbackTest(t)
	paymentSetting := operation_setting.GetPaymentSetting()
	paymentSetting.EpaySignType = operation_setting.EpaySignTypeMD5
	operation_setting.EpayKey = "test-key"
	require.NoError(t, operation_setting.UpdatePayMethodsByJsonString("null"))
	require.False(t, isEpayWebhookEnabled())

	params := map[string]string{
		"pid": "epay_id", "type": "alipay", "money": "1.00", "name": "item", "out_trade_no": "order",
		"trade_status": epay.StatusTradeSuccess, "sign_type": "MD5",
		"sign": epay.MD5String("money=1.00&name=item&out_trade_no=order&pid=epay_id&trade_status="+epay.StatusTradeSuccess+"&type=alipay", "test-key"),
	}
	assertEpayCallbacksVerifyBeforeSettlement(t, []epayCallbackCase{{name: "signed success while disabled", params: params}})
}

func TestEpayRSAModeSignsOrdersAndVerifiesCallbacks(t *testing.T) {
	setupEpayCallbackTest(t)
	paymentSetting := operation_setting.GetPaymentSetting()
	merchantPrivateKey, merchantPublicKey := newEpayRSAKeyPairForTest(t)
	platformPrivateKey, platformPublicKey := newEpayRSAKeyPairForTest(t)
	paymentSetting.EpaySignType = operation_setting.EpaySignTypeRSA
	// A leftover MD5 key must not be accepted once RSA is selected.
	operation_setting.EpayKey = "test-key"
	paymentSetting.EpayMerchantPrivateKey = merchantPrivateKey
	paymentSetting.EpayPlatformPublicKey = platformPublicKey
	require.True(t, isEpayWebhookEnabled())

	client := GetEpayClient()
	require.NotNil(t, client)
	notifyURL, err := url.Parse("https://dashboard.example.com/api/user/epay/notify")
	require.NoError(t, err)
	returnURL, err := url.Parse("https://dashboard.example.com/usage-logs")
	require.NoError(t, err)
	paymentURL, order, err := client.Purchase(&epay.PurchaseArgs{
		Type: "alipay", ServiceTradeNo: "order", Name: "TUC1", Money: "1.00",
		Device: epay.PC, NotifyUrl: notifyURL, ReturnUrl: returnURL,
	})
	require.NoError(t, err)
	assert.Equal(t, "https://pay.example.com/api/pay/submit", paymentURL)
	assert.Equal(t, epay.SignTypeRSA, order["sign_type"])

	// The platform side holds the merchant public key and signs callbacks with its own private key.
	platform, err := epay.NewClient(&epay.Config{
		PartnerID: "epay_id", SignType: epay.SignTypeRSA,
		MerchantPrivateKey: platformPrivateKey, PlatformPublicKey: merchantPublicKey,
	}, "https://pay.example.com")
	require.NoError(t, err)
	verifiedOrder, err := platform.Verify(order)
	require.NoError(t, err)
	assert.True(t, verifiedOrder.VerifyStatus)

	pending, err := platform.SignParams(map[string]string{
		"type": "alipay", "money": "1.00", "name": "item", "out_trade_no": "order", "trade_status": "WAIT_BUYER_PAY",
	})
	require.NoError(t, err)
	paidFields := map[string]string{
		"type": "alipay", "money": "1.00", "name": "item", "out_trade_no": "order", "trade_status": epay.StatusTradeSuccess,
	}
	paid, err := platform.SignParams(paidFields)
	require.NoError(t, err)
	tampered := maps.Clone(paid)
	tampered["money"] = "100.00"
	merchantSigned, err := client.SignParams(paidFields)
	require.NoError(t, err)
	md5Client, err := epay.NewClient(&epay.Config{PartnerID: "epay_id", Key: "test-key"}, "https://pay.example.com")
	require.NoError(t, err)
	md5Signed, err := md5Client.SignParams(paidFields)
	require.NoError(t, err)
	unsigned := maps.Clone(paid)
	delete(unsigned, "sign")

	assertEpayCallbacksVerifyBeforeSettlement(t, []epayCallbackCase{
		{name: "valid pending signed by platform", params: pending, validPending: true},
		{name: "tampered amount", params: tampered},
		{name: "signed with merchant key", params: merchantSigned},
		{name: "MD5 signature in RSA mode", params: md5Signed},
		{name: "missing signature", params: unsigned},
	})
}

func TestUpdateOptionValidatesEpaySignSettings(t *testing.T) {
	db := setupModelListControllerTestDB(t)
	require.NoError(t, db.AutoMigrate(&model.Option{}))
	originalOptionMap := common.OptionMap
	paymentSetting := operation_setting.GetPaymentSetting()
	originalSignType := paymentSetting.EpaySignType
	originalMerchantPrivateKey := paymentSetting.EpayMerchantPrivateKey
	originalPlatformPublicKey := paymentSetting.EpayPlatformPublicKey
	t.Cleanup(func() {
		common.OptionMap = originalOptionMap
		paymentSetting.EpaySignType = originalSignType
		paymentSetting.EpayMerchantPrivateKey = originalMerchantPrivateKey
		paymentSetting.EpayPlatformPublicKey = originalPlatformPublicKey
	})
	// A site upgraded from an MD5-only release has no saved RSA settings.
	common.OptionMap = map[string]string{
		operation_setting.EpaySignTypeOptionKey:           operation_setting.EpaySignTypeMD5,
		operation_setting.EpayMerchantPrivateKeyOptionKey: "",
		operation_setting.EpayPlatformPublicKeyOptionKey:  "",
	}
	paymentSetting.EpaySignType = operation_setting.EpaySignTypeMD5
	paymentSetting.EpayMerchantPrivateKey = ""
	paymentSetting.EpayPlatformPublicKey = ""
	signTypeKey := operation_setting.EpaySignTypeOptionKey
	privateKeyKey := operation_setting.EpayMerchantPrivateKeyOptionKey
	publicKeyKey := operation_setting.EpayPlatformPublicKeyOptionKey
	merchantPrivateKey, _ := newEpayRSAKeyPairForTest(t)
	_, platformPublicKey := newEpayRSAKeyPairForTest(t)
	const privateKeyError = "The Epay merchant private key is missing or invalid"
	const publicKeyError = "The Epay platform public key is missing or invalid"

	steps := []struct {
		name      string
		key       string
		value     string
		wantError string
	}{
		{"unknown signature type", signTypeKey, "SHA1", "Epay signature type must be MD5 or RSA"},
		{"RSA before keys are saved", signTypeKey, "RSA", privateKeyError},
		{"malformed private key", privateKeyKey, "not a key", privateKeyError},
		{"public key in the private key field", privateKeyKey, platformPublicKey, privateKeyError},
		{"save private key", privateKeyKey, merchantPrivateKey, ""},
		{"RSA before the public key is saved", signTypeKey, "RSA", publicKeyError},
		{"private key in the public key field", publicKeyKey, merchantPrivateKey, publicKeyError},
		{"save public key", publicKeyKey, platformPublicKey, ""},
		{"switch to RSA", signTypeKey, "RSA", ""},
		{"clear private key while RSA is active", privateKeyKey, "", privateKeyError},
		{"switch back to MD5", signTypeKey, "MD5", ""},
	}
	for _, step := range steps {
		err := model.UpdateOption(step.key, step.value)
		if step.wantError == "" {
			require.NoError(t, err, step.name)
			continue
		}
		require.Error(t, err, step.name)
		assert.Equal(t, step.wantError, err.Error(), step.name)
	}
	assert.Equal(t, operation_setting.EpaySignTypeMD5, paymentSetting.EpaySignType)
	assert.Equal(t, merchantPrivateKey, paymentSetting.EpayMerchantPrivateKey)
	assert.Equal(t, platformPublicKey, paymentSetting.EpayPlatformPublicKey)

	// The private key is never sent back to the settings page; the public key may be.
	recorder := httptest.NewRecorder()
	context, _ := gin.CreateTestContext(recorder)
	context.Request = httptest.NewRequest(http.MethodGet, "/api/option/", nil)
	GetOptions(context)
	var response struct {
		Success bool           `json:"success"`
		Data    []model.Option `json:"data"`
	}
	require.NoError(t, common.Unmarshal(recorder.Body.Bytes(), &response))
	require.True(t, response.Success)
	returned := make(map[string]string, len(response.Data))
	for _, option := range response.Data {
		returned[option.Key] = option.Value
	}
	assert.Equal(t, operation_setting.EpaySignTypeMD5, returned[signTypeKey])
	assert.Equal(t, platformPublicKey, returned[publicKeyKey])
	assert.NotContains(t, returned, privateKeyKey)
}

func TestEpayCallbackRejectsPaidAmountThatDiffersFromOrder(t *testing.T) {
	setupEpayCallbackTest(t)
	db := setupManageUserTestDB(t)
	require.NoError(t, db.AutoMigrate(&model.TopUp{}, &model.SubscriptionOrder{}, &model.SubscriptionPlan{}, &model.UserSubscription{}))
	require.NoError(t, db.Create(&model.SubscriptionPlan{Id: 1, Title: "Monthly", PriceAmount: 73, Currency: "USD", DurationUnit: "month", DurationValue: 1, Enabled: true}).Error)
	paymentSetting := operation_setting.GetPaymentSetting()
	paymentSetting.EpaySignType = operation_setting.EpaySignTypeMD5
	operation_setting.EpayKey = "test-key"
	user := model.User{Username: "epay-payer", Status: common.UserStatusEnabled, AffCode: "epay-payer-aff"}
	require.NoError(t, db.Create(&user).Error)
	require.NoError(t, db.Create(&model.TopUp{UserId: user.Id, Amount: 10, Money: 73, TradeNo: "EPAYAMOUNT", PaymentMethod: "alipay", PaymentProvider: model.PaymentProviderEpay, Status: common.TopUpStatusPending, CreateTime: time.Now().Unix()}).Error)
	require.NoError(t, db.Create(&model.SubscriptionOrder{UserId: user.Id, PlanId: 1, Money: 73, TradeNo: "EPAYSUBAMOUNT", PaymentMethod: "alipay", PaymentProvider: model.PaymentProviderEpay, Status: common.TopUpStatusPending, CreateTime: time.Now().Unix()}).Error)
	notify := func(handler gin.HandlerFunc, path, tradeNo, money string) string {
		params, err := epay.GenerateParamsWithError(map[string]string{
			"pid": "epay_id", "type": "alipay", "money": money, "name": "item",
			"out_trade_no": tradeNo, "trade_no": "gateway-" + tradeNo, "trade_status": epay.StatusTradeSuccess,
		}, "test-key")
		require.NoError(t, err)
		query := url.Values{}
		for key, value := range params {
			query.Set(key, value)
		}
		recorder := httptest.NewRecorder()
		ctx, _ := gin.CreateTestContext(recorder)
		ctx.Request = httptest.NewRequest(http.MethodGet, path+"?"+query.Encode(), nil)
		handler(ctx)
		return recorder.Body.String()
	}

	assert.Equal(t, "fail", notify(EpayNotify, "/api/user/epay/notify", "EPAYAMOUNT", "0.01"))
	assert.Equal(t, "fail", notify(SubscriptionEpayNotify, "/api/subscription/epay/notify", "EPAYSUBAMOUNT", "0.01"))
	assert.Equal(t, common.TopUpStatusPending, model.GetTopUpByTradeNo("EPAYAMOUNT").Status)
	assert.Equal(t, common.TopUpStatusPending, model.GetSubscriptionOrderByTradeNo("EPAYSUBAMOUNT").Status)
	require.NoError(t, db.First(&user, user.Id).Error)
	assert.Zero(t, user.Quota)

	assert.Equal(t, "success", notify(EpayNotify, "/api/user/epay/notify", "EPAYAMOUNT", "73.00"))
	assert.Equal(t, common.TopUpStatusSuccess, model.GetTopUpByTradeNo("EPAYAMOUNT").Status)
	assert.Equal(t, "success", notify(SubscriptionEpayNotify, "/api/subscription/epay/notify", "EPAYSUBAMOUNT", "73"))
	assert.Equal(t, common.TopUpStatusSuccess, model.GetSubscriptionOrderByTradeNo("EPAYSUBAMOUNT").Status)
}

// Epay is sent the order amount rounded the way the callback check rounds it, so a payment of
// exactly what the gateway asked for completes. A plan price is in USD and is charged at the Price rate.
func TestEpayChargesTheAmountItsCallbackAccepts(t *testing.T) {
	for _, money := range []float64{6.935, 1.005, 2.675, 0.125, 73} {
		assert.True(t, epayPaidAmountMatches(epayMoney(money), money), "%v sent as %s", money, epayMoney(money))
	}

	setupEpayCallbackTest(t)
	db := setupManageUserTestDB(t)
	require.NoError(t, db.AutoMigrate(&model.Option{}, &model.TopUp{}, &model.SubscriptionOrder{}, &model.SubscriptionPlan{}, &model.UserSubscription{}))
	operation_setting.GetPaymentSetting().EpaySignType = operation_setting.EpaySignTypeMD5
	operation_setting.EpayKey = "test-key"
	price := operation_setting.Price
	t.Cleanup(func() { operation_setting.Price = price })
	// Plans are cached by id, so this one must not reuse the id of a plan another test cached.
	// 0.95 USD at 7.3 is 6.935: strconv rounds it down to "6.93", which the callback check,
	// rounding half up, refused.
	require.NoError(t, db.Create(&model.SubscriptionPlan{Id: 20, Title: "Monthly", PriceAmount: 0.95, Currency: "USD", DurationUnit: "month", DurationValue: 1, Enabled: true}).Error)
	user := model.User{Username: "epay-subscriber", Status: common.UserStatusEnabled, AffCode: "epay-subscriber-aff"}
	require.NoError(t, db.Create(&user).Error)

	var response struct {
		Success bool              `json:"success"`
		Message string            `json:"message"`
		Data    map[string]string `json:"data"`
	}
	pay := func() string {
		recorder := httptest.NewRecorder()
		ctx, _ := gin.CreateTestContext(recorder)
		ctx.Request = httptest.NewRequest(http.MethodPost, "/api/subscription/epay/pay", strings.NewReader(`{"plan_id":20,"payment_method":"alipay"}`))
		ctx.Request.Header.Set("Content-Type", "application/json")
		ctx.Set("id", user.Id)
		SubscriptionRequestEpay(ctx)
		response.Data = nil
		require.NoError(t, common.Unmarshal(recorder.Body.Bytes(), &response), recorder.Body.String())
		return recorder.Body.String()
	}

	// A rate that makes the price round to nothing must not open an order the gateway would settle for 0.
	operation_setting.Price = 0
	pay()
	assert.Equal(t, "Payment amount is too low", response.Message)
	assert.Empty(t, response.Data["out_trade_no"])

	operation_setting.Price = 7.3
	body := pay()
	assert.Equal(t, "6.94", response.Data["money"])
	tradeNo := response.Data["out_trade_no"]
	require.NotEmpty(t, tradeNo, body)

	notify := func(money string) string {
		params, err := epay.GenerateParamsWithError(map[string]string{
			"pid": "epay_id", "type": "alipay", "money": money, "name": "item",
			"out_trade_no": tradeNo, "trade_no": "gateway-" + tradeNo, "trade_status": epay.StatusTradeSuccess,
		}, "test-key")
		require.NoError(t, err)
		query := url.Values{}
		for key, value := range params {
			query.Set(key, value)
		}
		recorder := httptest.NewRecorder()
		ctx, _ := gin.CreateTestContext(recorder)
		ctx.Request = httptest.NewRequest(http.MethodGet, "/api/subscription/epay/notify?"+query.Encode(), nil)
		SubscriptionEpayNotify(ctx)
		return recorder.Body.String()
	}
	assert.Equal(t, "fail", notify("6.93"), "less than the order amount")
	assert.Equal(t, common.TopUpStatusPending, model.GetSubscriptionOrderByTradeNo(tradeNo).Status)
	assert.Equal(t, "success", notify("6.94"))
	assert.Equal(t, common.TopUpStatusSuccess, model.GetSubscriptionOrderByTradeNo(tradeNo).Status)
	var log model.Log
	require.NoError(t, model.LOG_DB.Where("user_id = ? AND type = ?", user.Id, model.LogTypeTopup).First(&log).Error)
	assert.Contains(t, log.Content, "payment amount: 6.94")
}

func TestEpayTopUpQuoteMatchesCheckoutAndHistory(t *testing.T) {
	setupEpayCallbackTest(t)
	db := setupManageUserTestDB(t)
	require.NoError(t, db.AutoMigrate(&model.TopUp{}))
	user := model.User{Username: "epay-price", Group: "default", Status: common.UserStatusEnabled, AffCode: "price-aff"}
	require.NoError(t, db.Create(&user).Error)
	settings := operation_setting.GetPaymentSetting()
	oldDiscount, oldPrice := settings.AmountDiscount, operation_setting.Price
	oldDisplay, oldRatio := operation_setting.GetGeneralSetting().QuotaDisplayType, common.TopupGroupRatio2JSONString()
	t.Cleanup(func() {
		settings.AmountDiscount, operation_setting.Price = oldDiscount, oldPrice
		operation_setting.GetGeneralSetting().QuotaDisplayType = oldDisplay
		require.NoError(t, common.UpdateTopupGroupRatioByJSONString(oldRatio))
	})
	operation_setting.GetGeneralSetting().QuotaDisplayType = operation_setting.QuotaDisplayTypeUSD
	require.NoError(t, common.UpdateTopupGroupRatioByJSONString(`{"default":1}`))
	settings.AmountDiscount = map[int]float64{5: 0.73}
	operation_setting.Price = 0.009
	one, err := validateTopUpQuota(1, topUpMinimum{usd: 1})
	require.NoError(t, err)
	_, _, err = quoteEpayTopUp(one, "default")
	require.Error(t, err)
	operation_setting.Price = 0.01
	paid, _, err := quoteEpayTopUp(one, "default")
	require.NoError(t, err)
	assert.Equal(t, "0.01", epayMoney(paid))
	operation_setting.Price = 1.50
	five, err := validateTopUpQuota(5, topUpMinimum{usd: 1})
	require.NoError(t, err)
	paid, original, err := quoteEpayTopUp(five, "default")
	require.NoError(t, err)
	assert.Equal(t, "5.48", epayMoney(paid))
	assert.Equal(t, "7.50", epayMoney(original))
	// Initialize dialect-specific identifiers for the group lookup, then keep
	// the log database chosen by the test fixture.
	logDB, master := model.LOG_DB, common.IsMasterNode
	t.Setenv("LOG_SQL_DSN", "")
	common.IsMasterNode = false
	err = model.InitLogDB()
	model.LOG_DB, common.IsMasterNode = logDB, master
	require.NoError(t, err)
	previousMinimum := operation_setting.MinTopUp
	t.Cleanup(func() { operation_setting.MinTopUp = previousMinimum })
	operation_setting.MinTopUp = 1
	settings.EpaySignType = operation_setting.EpaySignTypeMD5
	operation_setting.EpayKey = "test-key"
	request := func(handler gin.HandlerFunc, route, payload string) map[string]string {
		t.Helper()
		recorder := httptest.NewRecorder()
		ctx, _ := gin.CreateTestContext(recorder)
		ctx.Set("id", user.Id)
		ctx.Request = httptest.NewRequest(http.MethodPost, route, strings.NewReader(payload))
		handler(ctx)
		var result map[string]string
		require.NoError(t, common.Unmarshal(recorder.Body.Bytes(), &result))
		return result
	}
	quote := request(RequestAmount, "/api/user/amount", `{"amount":5}`)
	assert.Equal(t, "5.48", quote["data"])
	assert.Equal(t, "7.50", quote["original_amount"])
	for _, quoted := range []string{"5.47", "5.49", ""} {
		result := request(RequestEpay, "/api/user/pay", `{"amount":5,"payment_method":"alipay","expected_money":"`+quoted+`"}`)
		assert.Equal(t, "error", result["message"])
		assert.Equal(t, "The payment amount changed. Review the new price and confirm again.", result["message_key"])
	}
	var orders int64
	require.NoError(t, db.Model(&model.TopUp{}).Count(&orders).Error)
	require.Zero(t, orders)
	for _, tradeNo := range []string{"EPAYDIRECT", "EPAYMANUAL"} {
		require.NoError(t, db.Create(&model.TopUp{
			UserId: user.Id, Amount: 5, Money: paid, TradeNo: tradeNo, PaymentMethod: "alipay",
			PaymentProvider: model.PaymentProviderEpay, Status: common.TopUpStatusPending,
		}).Error)
		if tradeNo == "EPAYMANUAL" {
			require.NoError(t, model.ManualCompleteTopUp(tradeNo, "127.0.0.1", common.NewRequestId()))
		} else {
			_, err := model.RechargeEpay(tradeNo, "alipay", "127.0.0.1")
			require.NoError(t, err)
		}
	}
	var logs []model.Log
	require.NoError(t, model.LOG_DB.Where("user_id = ? AND type = ?", user.Id, model.LogTypeTopup).Find(&logs).Error)
	require.Len(t, logs, 2)
	for _, log := range logs {
		assert.Contains(t, log.Content, "5.48")
	}
}

// fakeStripeAPI stands in for the Stripe API: it serves Checkout Session retrievals from sessions,
// records subscriptions set to end at their period end, or fails every request while down. Tests
// that use it never reach Stripe.
type fakeStripeAPI struct {
	mu             sync.Mutex
	sessions       map[string]map[string]any
	renewalStopped []string
	down           bool
	calls          int
}

func newFakeStripeAPI(t *testing.T, apiKey string) *fakeStripeAPI {
	t.Helper()
	api := &fakeStripeAPI{sessions: map[string]map[string]any{}}
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		api.mu.Lock()
		defer api.mu.Unlock()
		api.calls++
		w.Header().Set("Content-Type", "application/json")
		if subscriptionId, isSubscriptionPath := strings.CutPrefix(r.URL.Path, "/v1/subscriptions/"); isSubscriptionPath && !api.down {
			if r.Method != http.MethodPost || r.Header.Get("Authorization") != "Bearer "+apiKey || r.FormValue("cancel_at_period_end") != "true" {
				w.WriteHeader(http.StatusBadRequest)
				_, _ = io.WriteString(w, `{"error":{"type":"invalid_request_error","message":"unexpected request"}}`)
				return
			}
			api.renewalStopped = append(api.renewalStopped, subscriptionId)
			_, _ = io.WriteString(w, `{"id":"`+subscriptionId+`","object":"subscription","cancel_at_period_end":true}`)
			return
		}
		id, isSessionPath := strings.CutPrefix(r.URL.Path, "/v1/checkout/sessions/")
		object, known := api.sessions[id]
		switch {
		case api.down:
			w.WriteHeader(http.StatusServiceUnavailable)
			_, _ = io.WriteString(w, `{"error":{"type":"api_error","message":"Stripe is unavailable"}}`)
		case r.Method != http.MethodGet || !isSessionPath || r.Header.Get("Authorization") != "Bearer "+apiKey ||
			r.URL.Query().Get("expand[0]") != "line_items":
			w.WriteHeader(http.StatusBadRequest)
			_, _ = io.WriteString(w, `{"error":{"type":"invalid_request_error","message":"unexpected request"}}`)
		case !known:
			w.WriteHeader(http.StatusNotFound)
			_, _ = io.WriteString(w, `{"error":{"type":"invalid_request_error","code":"resource_missing","message":"No such checkout.session"}}`)
		default:
			body, err := common.Marshal(object)
			if err != nil {
				w.WriteHeader(http.StatusInternalServerError)
				return
			}
			_, _ = w.Write(body)
		}
	}))
	t.Cleanup(server.Close)
	originalBackend := stripe.GetBackend(stripe.APIBackend)
	stripe.SetBackend(stripe.APIBackend, stripe.GetBackendWithConfig(stripe.APIBackend, &stripe.BackendConfig{
		URL: stripe.String(server.URL), MaxNetworkRetries: stripe.Int64(0),
	}))
	t.Cleanup(func() { stripe.SetBackend(stripe.APIBackend, originalBackend) })
	return api
}

func (api *fakeStripeAPI) put(session map[string]any) {
	api.mu.Lock()
	defer api.mu.Unlock()
	api.sessions[session["id"].(string)] = session
}

func (api *fakeStripeAPI) setDown(down bool) {
	api.mu.Lock()
	defer api.mu.Unlock()
	api.down = down
}

func (api *fakeStripeAPI) stoppedRenewals() []string {
	api.mu.Lock()
	defer api.mu.Unlock()
	return slices.Clone(api.renewalStopped)
}

func (api *fakeStripeAPI) callCount() int {
	api.mu.Lock()
	defer api.mu.Unlock()
	return api.calls
}

// stripeTestSession is a paid Checkout Session as the Stripe API returns it with line_items expanded:
// quantity units of priceId at 1.00 USD each, without metadata.
func stripeTestSession(id string, tradeNo string, mode stripe.CheckoutSessionMode, priceId string, quantity int64) map[string]any {
	amount := 100 * quantity
	return map[string]any{
		"id": id, "object": "checkout.session", "client_reference_id": tradeNo, "mode": string(mode),
		"status": "complete", "payment_status": "paid", "currency": "usd",
		"amount_subtotal": amount, "amount_total": amount, "total_details": map[string]any{"amount_discount": 0},
		"line_items": map[string]any{"object": "list", "has_more": false, "data": []any{map[string]any{
			"id": "li_" + id, "object": "item", "quantity": quantity, "currency": "usd",
			"amount_subtotal": amount, "amount_total": amount, "amount_discount": 0,
			"price": map[string]any{"id": priceId, "object": "price"},
		}}},
	}
}

// postStripeEvent delivers a Checkout Session event signed with the configured webhook secret and
// returns the response status.
func postStripeEvent(t *testing.T, eventType stripe.EventType, object map[string]any) int {
	t.Helper()
	payload, err := common.Marshal(map[string]any{
		"id": "evt_test", "object": "event", "type": string(eventType), "data": map[string]any{"object": object},
	})
	require.NoError(t, err)
	signed := webhook.GenerateTestSignedPayload(&webhook.UnsignedPayload{Payload: payload, Secret: setting.StripeWebhookSecret})
	recorder := httptest.NewRecorder()
	ctx, _ := gin.CreateTestContext(recorder)
	ctx.Request = httptest.NewRequest(http.MethodPost, "/api/stripe/webhook", bytes.NewReader(payload))
	ctx.Request.Header.Set("Stripe-Signature", signed.Header)
	StripeWebhook(ctx)
	return recorder.Code
}

// stripeTestEventObject is the Checkout Session an event carries: no line items, and metadata only
// when the gateway created the session.
func stripeTestEventObject(sessionId string, tradeNo string, customer string, metadata map[string]string) map[string]any {
	return map[string]any{
		"id": sessionId, "object": "checkout.session", "status": "complete", "payment_status": "paid",
		"client_reference_id": tradeNo, "customer": customer, "metadata": metadata,
		"amount_total": 100, "currency": "usd",
		"customer_details": map[string]any{
			"email": "payer@example.com", "name": "Jane Payer",
			"address": map[string]any{"line1": "1 Private Street", "postal_code": "SW1A 1AA"},
		},
	}
}

func setupStripeWebhookTest(t *testing.T) *gorm.DB {
	t.Helper()
	originalAPISecret := setting.StripeApiSecret
	originalWebhookSecret := setting.StripeWebhookSecret
	originalPriceID := setting.StripePriceId
	originalPromotionCodes := setting.StripePromotionCodesEnabled
	originalQuotaPerUnit := common.QuotaPerUnit
	t.Cleanup(func() {
		setting.StripeApiSecret = originalAPISecret
		setting.StripeWebhookSecret = originalWebhookSecret
		setting.StripePriceId = originalPriceID
		setting.StripePromotionCodesEnabled = originalPromotionCodes
		common.QuotaPerUnit = originalQuotaPerUnit
	})
	setting.StripeApiSecret = "sk_test_123"
	setting.StripeWebhookSecret = "whsec_test"
	setting.StripePriceId = "price_topup"
	setting.StripePromotionCodesEnabled = false
	common.QuotaPerUnit = 500000

	db := setupManageUserTestDB(t)
	require.NoError(t, db.AutoMigrate(&model.TopUp{}, &model.SubscriptionOrder{}, &model.SubscriptionPlan{}, &model.UserSubscription{}))
	return db
}

func TestStripeWebhookCreditsBoundSessionsAndUnboundSessionsStripeConfirms(t *testing.T) {
	db := setupStripeWebhookTest(t)
	api := newFakeStripeAPI(t, setting.StripeApiSecret)
	payer := model.User{Username: "stripe-payer", Status: common.UserStatusEnabled, AffCode: "stripe-payer-aff", StripeCustomer: "cus_owner"}
	require.NoError(t, db.Create(&payer).Error)
	fullWallet := model.User{Username: "stripe-full", Status: common.UserStatusEnabled, AffCode: "stripe-full-aff", Quota: common.MaxWalletQuota}
	require.NoError(t, db.Create(&fullWallet).Error)
	plan := model.SubscriptionPlan{Title: "Stripe plan", PriceAmount: 20, Currency: "USD", DurationUnit: "month", DurationValue: 1, Enabled: true, StripePriceId: "price_previous", TotalAmount: 1000}
	require.NoError(t, db.Create(&plan).Error)
	// This node last saw the old Stripe price before another node updated the plan and took the order.
	cacheSubscriptionPlan(t, plan.Id)
	require.NoError(t, db.Model(&plan).Update("stripe_price_id", "price_plan").Error)
	now := time.Now().Unix()
	for _, order := range []model.TopUp{
		{UserId: payer.Id, Amount: 10, Money: 10, TradeNo: "ref_paid", PaymentProvider: model.PaymentProviderStripe, Status: common.TopUpStatusPending, CreateTime: now},
		{UserId: fullWallet.Id, Amount: 10, Money: 10, TradeNo: "ref_full", PaymentProvider: model.PaymentProviderStripe, Status: common.TopUpStatusPending, CreateTime: now},
		// Orders created before sessions carried the order binding.
		{UserId: payer.Id, Amount: 10, Money: 10, TradeNo: "ref_old", PaymentProvider: model.PaymentProviderStripe, Status: common.TopUpStatusPending, CreateTime: now},
		{UserId: payer.Id, Amount: 100, Money: 100, TradeNo: "ref_expensive", PaymentProvider: model.PaymentProviderStripe, Status: common.TopUpStatusPending, CreateTime: now},
	} {
		require.NoError(t, db.Create(&order).Error)
	}
	require.NoError(t, db.Create(&model.SubscriptionOrder{UserId: payer.Id, PlanId: plan.Id, Money: 20, TradeNo: "sub_ref_old", PaymentMethod: model.PaymentMethodStripe, PaymentProvider: model.PaymentProviderStripe, Status: common.TopUpStatusPending, CreateTime: now}).Error)

	var logs bytes.Buffer
	previousWriter, previousErrorWriter := gin.DefaultWriter, gin.DefaultErrorWriter
	gin.DefaultWriter, gin.DefaultErrorWriter = &logs, &logs
	t.Cleanup(func() { gin.DefaultWriter, gin.DefaultErrorWriter = previousWriter, previousErrorWriter })

	completed := stripe.EventTypeCheckoutSessionCompleted
	payerState := func() model.User {
		var user model.User
		require.NoError(t, db.First(&user, payer.Id).Error)
		return user
	}

	// A session the gateway created carries metadata naming the order and is credited without asking Stripe.
	bound := map[string]string{stripeOrderMetadataKey: "ref_paid"}
	discounted := stripeTestEventObject("cs_bound", "ref_paid", "cus_test", bound)
	discounted["amount_total"] = 500
	assert.Equal(t, http.StatusOK, postStripeEvent(t, completed, discounted))
	assert.Equal(t, common.TopUpStatusSuccess, model.GetTopUpByTradeNo("ref_paid").Status)
	assert.Equal(t, "USD", model.GetTopUpByTradeNo("ref_paid").PaymentCurrency)
	assert.Equal(t, 5.0, model.GetTopUpByTradeNo("ref_paid").Money, "the receipt shows the discounted checkout total")
	assert.Equal(t, 10*500000, payerState().Quota)
	assert.Equal(t, "cus_test", payerState().StripeCustomer)
	// A replayed event is acknowledged without crediting again.
	assert.Equal(t, http.StatusOK, postStripeEvent(t, completed, stripeTestEventObject("cs_bound", "ref_paid", "cus_test", bound)))
	assert.Equal(t, 10*500000, payerState().Quota)
	assert.Equal(t, 5.0, model.GetTopUpByTradeNo("ref_paid").Money)
	// A paid order that cannot be settled is not acknowledged, so Stripe retries it.
	assert.Equal(t, http.StatusInternalServerError, postStripeEvent(t, completed, stripeTestEventObject("cs_full", "ref_full", "cus_full", map[string]string{stripeOrderMetadataKey: "ref_full"})))
	assert.Equal(t, common.TopUpStatusPending, model.GetTopUpByTradeNo("ref_full").Status)
	assert.Zero(t, api.callCount(), "bound sessions are settled from the signed event alone")

	// An unbound session is credited only after Stripe confirms it. While Stripe cannot be asked, the
	// event is not acknowledged, so Stripe delivers it again instead of the payment being dropped.
	api.put(stripeTestSession("cs_old", "ref_old", stripe.CheckoutSessionModePayment, "price_topup", 10))
	api.setDown(true)
	assert.Equal(t, http.StatusInternalServerError, postStripeEvent(t, completed, stripeTestEventObject("cs_old", "ref_old", "cus_payer", nil)))
	assert.Equal(t, common.TopUpStatusPending, model.GetTopUpByTradeNo("ref_old").Status)
	assert.Equal(t, 10*500000, payerState().Quota)
	api.setDown(false)

	// Sessions that do not buy exactly what the gateway sells for the order, such as a cheaper Payment
	// Link naming an expensive order, are acknowledged and leave the order pending.
	withDiscount := stripeTestSession("cs_discount", "ref_expensive", stripe.CheckoutSessionModePayment, "price_topup", 100)
	withDiscount["total_details"] = map[string]any{"amount_discount": 5000}
	withDiscount["amount_total"] = 5000
	twoItems := stripeTestSession("cs_two_items", "ref_expensive", stripe.CheckoutSessionModePayment, "price_topup", 100)
	lineItems := twoItems["line_items"].(map[string]any)
	lineItems["data"] = append(lineItems["data"].([]any), lineItems["data"].([]any)[0])
	unpaid := stripeTestSession("cs_unpaid", "ref_expensive", stripe.CheckoutSessionModePayment, "price_topup", 100)
	unpaid["payment_status"] = "unpaid"
	for _, tc := range []struct {
		name     string
		event    stripe.EventType
		session  map[string]any
		metadata map[string]string
	}{
		{"cheaper quantity", completed, stripeTestSession("cs_cheap", "ref_expensive", stripe.CheckoutSessionModePayment, "price_topup", 10), nil},
		{"metadata naming another order", completed, stripeTestSession("cs_named", "ref_expensive", stripe.CheckoutSessionModePayment, "price_topup", 10), map[string]string{stripeOrderMetadataKey: "ref_other"}},
		{"another price", completed, stripeTestSession("cs_other_price", "ref_expensive", stripe.CheckoutSessionModePayment, "price_other", 100), nil},
		{"subscription mode", completed, stripeTestSession("cs_mode", "ref_expensive", stripe.CheckoutSessionModeSubscription, "price_topup", 100), nil},
		{"promotion code while codes are disabled", completed, withDiscount, nil},
		{"two line items", completed, twoItems, nil},
		{"Stripe reports the session unpaid", stripe.EventTypeCheckoutSessionAsyncPaymentSucceeded, unpaid, nil},
	} {
		api.put(tc.session)
		calls := api.callCount()
		assert.Equal(t, http.StatusOK, postStripeEvent(t, tc.event, stripeTestEventObject(tc.session["id"].(string), "ref_expensive", "cus_payer", tc.metadata)), tc.name)
		assert.Equal(t, calls+1, api.callCount(), tc.name)
		assert.Equal(t, common.TopUpStatusPending, model.GetTopUpByTradeNo("ref_expensive").Status, tc.name)
	}
	assert.Equal(t, 10*500000, payerState().Quota)

	// An order created before the binding existed is credited once Stripe confirms the session sold the
	// configured price at the order's quantity. The payer's Stripe customer is not linked to the owner.
	assert.Equal(t, http.StatusOK, postStripeEvent(t, completed, stripeTestEventObject("cs_old", "ref_old", "cus_payer", nil)))
	assert.Equal(t, common.TopUpStatusSuccess, model.GetTopUpByTradeNo("ref_old").Status)
	assert.Equal(t, 10.0, model.GetTopUpByTradeNo("ref_old").Money, "use the verified session instead of unbound event fields")
	assert.Equal(t, 20*500000, payerState().Quota)
	assert.Equal(t, "cus_test", payerState().StripeCustomer)
	// A duplicate delivery credits nothing more and does not ask Stripe again.
	calls := api.callCount()
	assert.Equal(t, http.StatusOK, postStripeEvent(t, completed, stripeTestEventObject("cs_old", "ref_old", "cus_payer", nil)))
	assert.Equal(t, http.StatusOK, postStripeEvent(t, stripe.EventTypeCheckoutSessionAsyncPaymentSucceeded, stripeTestEventObject("cs_old", "ref_old", "cus_payer", nil)))
	assert.Equal(t, 20*500000, payerState().Quota)
	assert.Equal(t, calls, api.callCount())

	// A delayed payment for an old subscription order is credited when it succeeds.
	planSession := stripeTestSession("cs_sub_old", "sub_ref_old", stripe.CheckoutSessionModeSubscription, "price_plan", 1)
	planItem := planSession["line_items"].(map[string]any)["data"].([]any)[0].(map[string]any)
	for _, item := range []map[string]any{planSession, planItem} {
		item["currency"], item["amount_subtotal"], item["amount_total"] = "eur", 800, 800
	}
	api.put(planSession)
	for range 2 {
		assert.Equal(t, http.StatusOK, postStripeEvent(t, stripe.EventTypeCheckoutSessionAsyncPaymentSucceeded, stripeTestEventObject("cs_sub_old", "sub_ref_old", "cus_payer", nil)))
	}
	assert.Equal(t, common.TopUpStatusSuccess, model.GetSubscriptionOrderByTradeNo("sub_ref_old").Status)
	assert.Equal(t, 20.0, model.GetSubscriptionOrderByTradeNo("sub_ref_old").Money)
	receipt := model.GetTopUpByTradeNo("sub_ref_old")
	require.NotNil(t, receipt)
	assert.Equal(t, 8.0, receipt.Money)
	assert.Equal(t, "EUR", receipt.PaymentCurrency)
	var subscriptions int64
	require.NoError(t, db.Model(&model.UserSubscription{}).Where("user_id = ? AND plan_id = ?", payer.Id, plan.Id).Count(&subscriptions).Error)
	assert.Equal(t, int64(1), subscriptions)

	// Webhook logs keep the event identifiers but never the customer details from the payload.
	logged := logs.String()
	assert.Contains(t, logged, "event_id=evt_test ")
	assert.Contains(t, logged, "session_id=cs_bound")
	assert.Contains(t, logged, "failed_check=quantity")
	for _, personal := range []string{"payer@example.com", "Jane Payer", "1 Private Street", "SW1A 1AA"} {
		assert.NotContains(t, logged, personal)
	}
}

func TestStripeCheckoutTotalsUseChargeUnitsWithoutChangingWalletCredit(t *testing.T) {
	db := setupStripeWebhookTest(t)
	user := model.User{Username: "stripe-currency", Status: common.UserStatusEnabled}
	require.NoError(t, db.Create(&user).Error)
	for i, tc := range []struct {
		currency string
		minor    int
		paid     float64
	}{
		{"IDR", 1000000, 10000},
		{"JPY", 500, 500},
		{"ISK", 500, 5},
		{"UGX", 500, 5},
		{"KWD", 2510, 2.51},
	} {
		ref := "ref_" + tc.currency
		order := &model.TopUp{UserId: user.Id, Amount: 1, Money: 1, TradeNo: ref, PaymentProvider: model.PaymentProviderStripe, Status: common.TopUpStatusPending}
		require.NoError(t, db.Create(order).Error)
		event := stripeTestEventObject("cs_"+tc.currency, ref, "", map[string]string{stripeOrderMetadataKey: ref})
		event["currency"], event["amount_total"] = strings.ToLower(tc.currency), tc.minor
		require.Equal(t, http.StatusOK, postStripeEvent(t, stripe.EventTypeCheckoutSessionCompleted, event))
		paid := model.GetTopUpByTradeNo(ref)
		require.NotNil(t, paid)
		assert.Equal(t, tc.paid, paid.Money, tc.currency)
		assert.Equal(t, tc.currency, paid.PaymentCurrency)
		require.NoError(t, db.First(&user, user.Id).Error)
		assert.Equal(t, (i+1)*500000, user.Quota)
	}
}

// A plan purchase pays for one plan period. The gateway does not settle renewal invoices.
func TestStripePlanPurchaseTurnsOffSubscriptionRenewal(t *testing.T) {
	db := setupStripeWebhookTest(t)
	api := newFakeStripeAPI(t, setting.StripeApiSecret)
	payer := model.User{Username: "stripe-renewal", Status: common.UserStatusEnabled, AffCode: "stripe-renewal-aff"}
	require.NoError(t, db.Create(&payer).Error)
	plan := model.SubscriptionPlan{Title: "Renewal plan", PriceAmount: 1, Currency: "USD", DurationUnit: "month", DurationValue: 1, Enabled: true, StripePriceId: "price_plan", TotalAmount: 1000}
	require.NoError(t, db.Create(&plan).Error)
	model.InvalidateSubscriptionPlanCache(plan.Id)
	require.NoError(t, db.Create(&model.SubscriptionOrder{UserId: payer.Id, PlanId: plan.Id, Money: 1, TradeNo: "sub_ref_renewal", PaymentMethod: model.PaymentMethodStripe, PaymentProvider: model.PaymentProviderStripe, Status: common.TopUpStatusPending, CreateTime: time.Now().Unix()}).Error)

	object := stripeTestEventObject("cs_renewal", "sub_ref_renewal", "cus_renewal", map[string]string{stripeOrderMetadataKey: "sub_ref_renewal"})
	object["mode"], object["subscription"] = "subscription", "sub_renewal"
	completed := stripe.EventTypeCheckoutSessionCompleted

	// While renewal cannot be turned off the order stays pending and Stripe retries the event.
	api.setDown(true)
	assert.Equal(t, http.StatusInternalServerError, postStripeEvent(t, completed, object))
	assert.Equal(t, common.TopUpStatusPending, model.GetSubscriptionOrderByTradeNo("sub_ref_renewal").Status)

	api.setDown(false)
	assert.Equal(t, http.StatusOK, postStripeEvent(t, completed, object))
	assert.Equal(t, common.TopUpStatusSuccess, model.GetSubscriptionOrderByTradeNo("sub_ref_renewal").Status)
	assert.Equal(t, []string{"sub_renewal"}, api.stoppedRenewals())
}

func TestStripeWebhookRejectsInvalidSignatures(t *testing.T) {
	db := setupStripeWebhookTest(t)
	api := newFakeStripeAPI(t, setting.StripeApiSecret)
	payer := model.User{Username: "stripe-forged", Status: common.UserStatusEnabled, AffCode: "stripe-forged-aff"}
	require.NoError(t, db.Create(&payer).Error)
	require.NoError(t, db.Create(&model.TopUp{UserId: payer.Id, Amount: 10, Money: 10, TradeNo: "ref_forged", PaymentProvider: model.PaymentProviderStripe, Status: common.TopUpStatusPending, CreateTime: time.Now().Unix()}).Error)
	api.put(stripeTestSession("cs_forged", "ref_forged", stripe.CheckoutSessionModePayment, "price_topup", 10))

	payload, err := common.Marshal(map[string]any{
		"id": "evt_forged", "object": "event", "type": "checkout.session.completed",
		"data": map[string]any{"object": stripeTestEventObject("cs_forged", "ref_forged", "cus_forged", map[string]string{stripeOrderMetadataKey: "ref_forged"})},
	})
	require.NoError(t, err)
	for name, header := range map[string]string{
		"missing":                      "",
		"signed with another secret":   webhook.GenerateTestSignedPayload(&webhook.UnsignedPayload{Payload: payload, Secret: "whsec_other"}).Header,
		"signature of another payload": webhook.GenerateTestSignedPayload(&webhook.UnsignedPayload{Payload: []byte(`{}`), Secret: setting.StripeWebhookSecret}).Header,
	} {
		recorder := httptest.NewRecorder()
		ctx, _ := gin.CreateTestContext(recorder)
		ctx.Request = httptest.NewRequest(http.MethodPost, "/api/stripe/webhook", bytes.NewReader(payload))
		ctx.Request.Header.Set("Stripe-Signature", header)
		StripeWebhook(ctx)
		assert.Equal(t, http.StatusBadRequest, recorder.Code, name)
	}
	assert.Equal(t, common.TopUpStatusPending, model.GetTopUpByTradeNo("ref_forged").Status)
	assert.Zero(t, api.callCount())
}

// Expiry and delayed-payment failure only change bookkeeping, so they are accepted only from the
// session the gateway created for the order: another session naming the order must not end it while
// the order's own delayed payment may still succeed.
// A database error while the order is read must not be taken for a missing order: the webhook answers
// 500 so Stripe retries the paid event, and the retry credits the order once the database is back.
func TestStripeWebhookRetriesWhenTheOrderCannotBeRead(t *testing.T) {
	db := setupStripeWebhookTest(t)
	api := newFakeStripeAPI(t, setting.StripeApiSecret)
	payer := model.User{Username: "stripe-db-payer", Status: common.UserStatusEnabled, AffCode: "stripe-db-payer"}
	require.NoError(t, db.Create(&payer).Error)
	now := time.Now().Unix()
	for _, tradeNo := range []string{"ref_db_bound", "ref_db_old"} {
		require.NoError(t, db.Create(&model.TopUp{UserId: payer.Id, Amount: 10, Money: 10, TradeNo: tradeNo, PaymentProvider: model.PaymentProviderStripe, Status: common.TopUpStatusPending, CreateTime: now}).Error)
	}
	api.put(stripeTestSession("cs_db_old", "ref_db_old", stripe.CheckoutSessionModePayment, "price_topup", 10))
	bound := stripeTestEventObject("cs_db_bound", "ref_db_bound", "cus_db", map[string]string{stripeOrderMetadataKey: "ref_db_bound"})
	unbound := stripeTestEventObject("cs_db_old", "ref_db_old", "cus_db", nil)
	completed := stripe.EventTypeCheckoutSessionCompleted
	quota := func() int {
		var user model.User
		require.NoError(t, db.First(&user, payer.Id).Error)
		return user.Quota
	}

	// The order tables cannot be read: both the gateway's own session and an unbound one are retried.
	require.NoError(t, db.Exec("ALTER TABLE top_ups RENAME TO top_ups_unavailable").Error)
	require.NoError(t, db.Exec("ALTER TABLE subscription_orders RENAME TO subscription_orders_unavailable").Error)
	assert.Equal(t, http.StatusInternalServerError, postStripeEvent(t, completed, bound))
	assert.Equal(t, http.StatusInternalServerError, postStripeEvent(t, completed, unbound))
	assert.Zero(t, api.callCount(), "no order was read, so Stripe was not asked")
	require.NoError(t, db.Exec("ALTER TABLE top_ups_unavailable RENAME TO top_ups").Error)
	require.NoError(t, db.Exec("ALTER TABLE subscription_orders_unavailable RENAME TO subscription_orders").Error)
	assert.Zero(t, quota())

	// Stripe's retries credit each order once.
	for range 2 {
		assert.Equal(t, http.StatusOK, postStripeEvent(t, completed, bound))
		assert.Equal(t, http.StatusOK, postStripeEvent(t, completed, unbound))
	}
	assert.Equal(t, common.TopUpStatusSuccess, model.GetTopUpByTradeNo("ref_db_bound").Status)
	assert.Equal(t, common.TopUpStatusSuccess, model.GetTopUpByTradeNo("ref_db_old").Status)
	assert.Equal(t, 2*10*500000, quota())
}

func TestStripeExpiryAndFailureEventsOnlyEndOrdersFromTheirOwnSession(t *testing.T) {
	db := setupStripeWebhookTest(t)
	api := newFakeStripeAPI(t, setting.StripeApiSecret)
	payer := model.User{Username: "stripe-waiting", Status: common.UserStatusEnabled, AffCode: "stripe-waiting-aff"}
	require.NoError(t, db.Create(&payer).Error)
	plan := model.SubscriptionPlan{Title: "Stripe plan", PriceAmount: 20, Currency: "USD", DurationUnit: "month", DurationValue: 1, Enabled: true, StripePriceId: "price_plan"}
	require.NoError(t, db.Create(&plan).Error)
	model.InvalidateSubscriptionPlanCache(plan.Id)
	require.NoError(t, db.Create(&model.TopUp{UserId: payer.Id, Amount: 10, Money: 10, TradeNo: "ref_wait", PaymentProvider: model.PaymentProviderStripe, Status: common.TopUpStatusPending, CreateTime: time.Now().Unix()}).Error)
	require.NoError(t, db.Create(&model.SubscriptionOrder{UserId: payer.Id, PlanId: plan.Id, Money: 20, TradeNo: "sub_ref_wait", PaymentMethod: model.PaymentMethodStripe, PaymentProvider: model.PaymentProviderStripe, Status: common.TopUpStatusPending, CreateTime: time.Now().Unix()}).Error)

	event := func(tradeNo string, status string, metadata map[string]string) map[string]any {
		object := stripeTestEventObject("cs_"+tradeNo, tradeNo, "cus_other", metadata)
		object["status"], object["payment_status"] = status, "unpaid"
		return object
	}
	for _, tradeNo := range []string{"ref_wait", "sub_ref_wait"} {
		assert.Equal(t, http.StatusOK, postStripeEvent(t, stripe.EventTypeCheckoutSessionExpired, event(tradeNo, "expired", nil)))
		assert.Equal(t, http.StatusOK, postStripeEvent(t, stripe.EventTypeCheckoutSessionAsyncPaymentFailed, event(tradeNo, "complete", map[string]string{stripeOrderMetadataKey: "ref_other"})))
	}
	assert.Equal(t, common.TopUpStatusPending, model.GetTopUpByTradeNo("ref_wait").Status)
	assert.Equal(t, common.TopUpStatusPending, model.GetSubscriptionOrderByTradeNo("sub_ref_wait").Status)

	assert.Equal(t, http.StatusOK, postStripeEvent(t, stripe.EventTypeCheckoutSessionAsyncPaymentFailed, event("ref_wait", "complete", map[string]string{stripeOrderMetadataKey: "ref_wait"})))
	assert.Equal(t, common.TopUpStatusFailed, model.GetTopUpByTradeNo("ref_wait").Status)
	assert.Equal(t, http.StatusOK, postStripeEvent(t, stripe.EventTypeCheckoutSessionExpired, event("sub_ref_wait", "expired", map[string]string{stripeOrderMetadataKey: "sub_ref_wait"})))
	assert.Equal(t, common.TopUpStatusExpired, model.GetSubscriptionOrderByTradeNo("sub_ref_wait").Status)

	// A failure that arrives after the order was paid leaves it paid, and leaves its other fields as they are.
	require.NoError(t, db.Create(&model.TopUp{UserId: payer.Id, Amount: 10, Money: 10, TradeNo: "ref_paid", PaymentProvider: model.PaymentProviderStripe, Status: common.TopUpStatusSuccess, CreateTime: time.Now().Unix(), CompleteTime: 1234}).Error)
	assert.Equal(t, http.StatusOK, postStripeEvent(t, stripe.EventTypeCheckoutSessionAsyncPaymentFailed, event("ref_paid", "complete", map[string]string{stripeOrderMetadataKey: "ref_paid"})))
	paid := model.GetTopUpByTradeNo("ref_paid")
	assert.Equal(t, common.TopUpStatusSuccess, paid.Status)
	assert.EqualValues(t, 1234, paid.CompleteTime)
	require.NoError(t, db.Create(&model.SubscriptionOrder{UserId: payer.Id, PlanId: plan.Id, TradeNo: "sub_paid", PaymentProvider: model.PaymentProviderStripe, Status: common.TopUpStatusSuccess, CompleteTime: 1234}).Error)
	assert.Equal(t, http.StatusOK, postStripeEvent(t, stripe.EventTypeCheckoutSessionAsyncPaymentFailed, event("sub_paid", "complete", map[string]string{stripeOrderMetadataKey: "sub_paid"})))
	paidSubscription := model.GetSubscriptionOrderByTradeNo("sub_paid")
	require.NotNil(t, paidSubscription)
	assert.Equal(t, common.TopUpStatusSuccess, paidSubscription.Status)
	assert.EqualValues(t, 1234, paidSubscription.CompleteTime)
	assert.Zero(t, api.callCount())
}

// An administrator recovers a payment whose webhook was acknowledged without crediting the order by
// naming the Checkout Session from the Stripe Dashboard. The session is read back from Stripe and
// verified like an unbound webhook session before the order is settled.
func TestAdminVerifyStripePaymentSettlesOnlySessionsStripeConfirms(t *testing.T) {
	db := setupStripeWebhookTest(t)
	api := newFakeStripeAPI(t, setting.StripeApiSecret)
	admin := model.User{Username: "verify-admin", AffCode: "verify-admin", Role: common.RoleAdminUser, Status: common.UserStatusEnabled}
	member := model.User{Username: "verify-member", AffCode: "verify-member", Role: common.RoleCommonUser, Status: common.UserStatusEnabled, StripeCustomer: "cus_member"}
	for _, user := range []*model.User{&admin, &member} {
		require.NoError(t, db.Create(user).Error)
	}
	plan := model.SubscriptionPlan{Title: "Stripe plan", PriceAmount: 20, Currency: "USD", DurationUnit: "month", DurationValue: 1, Enabled: true, StripePriceId: "price_plan_new", TotalAmount: 1000}
	require.NoError(t, db.Create(&plan).Error)
	model.InvalidateSubscriptionPlanCache(plan.Id)
	now := time.Now().Unix()
	require.NoError(t, db.Create(&model.TopUp{UserId: member.Id, Amount: 10, Money: 10, TradeNo: "ref_dropped", PaymentProvider: model.PaymentProviderStripe, Status: common.TopUpStatusPending, CreateTime: now}).Error)
	require.NoError(t, db.Create(&model.TopUp{UserId: admin.Id, Amount: 10, Money: 10, TradeNo: "ref_admin_own", PaymentProvider: model.PaymentProviderStripe, Status: common.TopUpStatusPending, CreateTime: now}).Error)
	require.NoError(t, db.Create(&model.SubscriptionOrder{UserId: member.Id, PlanId: plan.Id, Money: 20, TradeNo: "sub_ref_dropped", PaymentMethod: model.PaymentMethodStripe, PaymentProvider: model.PaymentProviderStripe, Status: common.TopUpStatusPending, CreateTime: now}).Error)
	api.put(stripeTestSession("cs_dropped", "ref_dropped", stripe.CheckoutSessionModePayment, "price_topup", 10))
	api.put(stripeTestSession("cs_admin_own", "ref_admin_own", stripe.CheckoutSessionModePayment, "price_topup", 10))
	api.put(stripeTestSession("cs_other_order", "ref_other", stripe.CheckoutSessionModePayment, "price_topup", 10))
	// The gateway created this session before the plan's price changed; its binding still proves it.
	boundSubscription := stripeTestSession("cs_sub", "sub_ref_dropped", stripe.CheckoutSessionModeSubscription, "price_plan_old", 1)
	boundSubscription["metadata"] = map[string]string{stripeOrderMetadataKey: "sub_ref_dropped"}
	api.put(boundSubscription)

	verify := func(tradeNo string, sessionId string) (bool, string) {
		recorder := httptest.NewRecorder()
		ctx, _ := gin.CreateTestContext(recorder)
		ctx.Set("id", admin.Id)
		ctx.Set("role", common.RoleAdminUser)
		body, err := common.Marshal(AdminVerifyStripePaymentRequest{TradeNo: tradeNo, SessionId: sessionId})
		require.NoError(t, err)
		ctx.Request = httptest.NewRequest(http.MethodPost, "/api/user/topup/stripe/verify", bytes.NewReader(body))
		ctx.Request.Header.Set("Content-Type", "application/json")
		AdminVerifyStripePayment(ctx)
		var result struct {
			Success bool   `json:"success"`
			Message string `json:"message"`
		}
		require.NoError(t, common.Unmarshal(recorder.Body.Bytes(), &result), recorder.Body.String())
		return result.Success, result.Message
	}
	memberState := func() model.User {
		var user model.User
		require.NoError(t, db.First(&user, member.Id).Error)
		return user
	}
	rejected := func(tradeNo string, sessionId string, wantMessage string) {
		t.Helper()
		success, message := verify(tradeNo, sessionId)
		assert.False(t, success, sessionId)
		assert.Equal(t, wantMessage, message, sessionId)
	}

	rejected("ref_dropped", "pi_not_a_session", "Invalid parameters")
	rejected("ref_missing", "cs_dropped", "Order does not exist")
	rejected("ref_admin_own", "cs_admin_own", "No permission to update users of same or higher permission level")
	assert.Zero(t, api.callCount(), "rejected requests do not reach Stripe")

	api.setDown(true)
	rejected("ref_dropped", "cs_dropped", "Failed to verify the payment with Stripe")
	api.setDown(false)
	rejected("ref_dropped", "cs_unknown", "Failed to verify the payment with Stripe")
	rejected("ref_dropped", "cs_other_order", "The Checkout Session does not pay for this order (client_reference_id)")
	assert.Equal(t, common.TopUpStatusPending, model.GetTopUpByTradeNo("ref_dropped").Status)
	assert.Zero(t, memberState().Quota)

	success, message := verify("ref_dropped", "cs_dropped")
	require.True(t, success, message)
	assert.Equal(t, common.TopUpStatusSuccess, model.GetTopUpByTradeNo("ref_dropped").Status)
	assert.Equal(t, "USD", model.GetTopUpByTradeNo("ref_dropped").PaymentCurrency)
	assert.Equal(t, 10*500000, memberState().Quota)
	assert.Equal(t, "cus_member", memberState().StripeCustomer)
	// Verifying the same payment again credits nothing more.
	rejected("ref_dropped", "cs_dropped", "Order is not a pending Stripe order")
	assert.Equal(t, 10*500000, memberState().Quota)

	success, message = verify("sub_ref_dropped", "cs_sub")
	require.True(t, success, message)
	assert.Equal(t, common.TopUpStatusSuccess, model.GetSubscriptionOrderByTradeNo("sub_ref_dropped").Status)
	var subscriptions int64
	require.NoError(t, db.Model(&model.UserSubscription{}).Where("user_id = ?", member.Id).Count(&subscriptions).Error)
	assert.Equal(t, int64(1), subscriptions)
	rejected("sub_ref_dropped", "cs_sub", "Order is not a pending Stripe order")
}

// The webhook credits only sessions whose metadata names the order, so every
// Checkout Session the gateway creates must carry it.
func TestStripeCheckoutSessionsCarryTheOrderBinding(t *testing.T) {
	originalAPISecret := setting.StripeApiSecret
	originalBackend := stripe.GetBackend(stripe.APIBackend)
	t.Cleanup(func() {
		setting.StripeApiSecret = originalAPISecret
		stripe.SetBackend(stripe.APIBackend, originalBackend)
	})
	setting.StripeApiSecret = "sk_test_123"

	var form url.Values
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		require.NoError(t, r.ParseForm())
		form = r.PostForm
		w.Header().Set("Content-Type", "application/json")
		_, _ = io.WriteString(w, `{"id":"cs_test","object":"checkout.session","url":"https://checkout.stripe.test/cs_test"}`)
	}))
	t.Cleanup(server.Close)
	stripe.SetBackend(stripe.APIBackend, stripe.GetBackendWithConfig(stripe.APIBackend, &stripe.BackendConfig{URL: stripe.String(server.URL)}))

	for _, tc := range []struct {
		name   string
		create func(tradeNo string) (string, error)
	}{
		{name: "top-up", create: func(tradeNo string) (string, error) {
			return genStripeLink(tradeNo, "cus_test", "", 10, "", "")
		}},
		{name: "subscription", create: func(tradeNo string) (string, error) {
			return genStripeSubscriptionLink(tradeNo, "cus_test", "", "price_123")
		}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			form = nil
			tradeNo := "ref_" + tc.name
			link, err := tc.create(tradeNo)
			require.NoError(t, err)
			assert.Equal(t, "https://checkout.stripe.test/cs_test", link)
			assert.Equal(t, tradeNo, form.Get("client_reference_id"))
			assert.Equal(t, tradeNo, form.Get("metadata["+stripeOrderMetadataKey+"]"))
		})
	}
}

type creemCheckoutRecorder struct {
	request CreemCheckoutRequest
}

func (r *creemCheckoutRecorder) RoundTrip(req *http.Request) (*http.Response, error) {
	if err := common.DecodeJson(req.Body, &r.request); err != nil {
		return nil, err
	}
	return &http.Response{
		StatusCode: http.StatusOK,
		Header:     http.Header{"Content-Type": []string{"application/json"}},
		Body:       io.NopCloser(strings.NewReader(`{"id":"ch_test","checkout_url":"https://creem.test/checkout/ch_test"}`)),
		Request:    req,
	}, nil
}

func TestCreemWebhookCreditsOnlyCheckoutsThatBuyTheOrder(t *testing.T) {
	originalAPIKey := setting.CreemApiKey
	originalProducts := setting.CreemProducts
	originalWebhookSecret := setting.CreemWebhookSecret
	originalTestMode := setting.CreemTestMode
	originalTransport := http.DefaultTransport
	t.Cleanup(func() {
		setting.CreemApiKey = originalAPIKey
		setting.CreemProducts = originalProducts
		setting.CreemWebhookSecret = originalWebhookSecret
		setting.CreemTestMode = originalTestMode
		http.DefaultTransport = originalTransport
	})
	setting.CreemApiKey = "creem_api_key"
	setting.CreemProducts = `[{"productId":"prod_large","price":100,"quota":1000},{"productId":"prod_small","price":0.1,"quota":1}]`
	setting.CreemWebhookSecret = "creem_secret"
	setting.CreemTestMode = false

	db := setupManageUserTestDB(t)
	require.NoError(t, db.AutoMigrate(&model.TopUp{}, &model.SubscriptionOrder{}, &model.SubscriptionPlan{}, &model.UserSubscription{}))
	payer := model.User{Username: "creem-payer", Status: common.UserStatusEnabled, AffCode: "creem-payer-aff"}
	require.NoError(t, db.Create(&payer).Error)
	plan := model.SubscriptionPlan{Title: "Creem plan", PriceAmount: 20, Currency: "USD", DurationUnit: "month", DurationValue: 1, Enabled: true, CreemProductId: "prod_small", TotalAmount: 1000}
	require.NoError(t, db.Create(&plan).Error)
	// A stale product in the local cache cannot settle a new order for a different product.
	cacheSubscriptionPlan(t, plan.Id)
	require.NoError(t, db.Model(&plan).Update("creem_product_id", "prod_plan").Error)
	now := time.Now().Unix()
	for _, tradeNo := range []string{"ref_creem", "ref_old", "ref_rotated", "ref_repriced"} {
		money := 100.0
		if tradeNo == "ref_repriced" {
			money = 80 // The product's configured price has changed since the order was created.
		}
		require.NoError(t, db.Create(&model.TopUp{UserId: payer.Id, Amount: 1000, Money: money, TradeNo: tradeNo, PaymentMethod: model.PaymentMethodCreem, PaymentProvider: model.PaymentProviderCreem, Status: common.TopUpStatusPending, CreateTime: now}).Error)
	}
	for _, tradeNo := range []string{"sub_ref_creem", "sub_ref_other_product"} {
		require.NoError(t, db.Create(&model.SubscriptionOrder{UserId: payer.Id, PlanId: plan.Id, Money: 20, TradeNo: tradeNo, PaymentMethod: model.PaymentMethodCreem, PaymentProvider: model.PaymentProviderCreem, Status: common.TopUpStatusPending, CreateTime: now}).Error)
	}

	// The checkout the gateway creates for the order carries the binding the webhook expects.
	recorder := &creemCheckoutRecorder{}
	http.DefaultTransport = recorder
	_, err := genCreemLink(t.Context(), "ref_creem", &CreemProduct{ProductId: "prod_large", Quota: 1000}, "", "creem-payer")
	require.NoError(t, err)
	assert.Equal(t, "ref_creem", recorder.request.RequestId)
	createdBinding := recorder.request.Metadata[creemOrderMetadataKey]
	require.NotEmpty(t, createdBinding)
	// A checkout created for ref_rotated before the Creem API key was changed.
	setting.CreemApiKey = "previous_creem_api_key"
	rotatedBinding := creemOrderBinding("ref_rotated", "prod_large")
	setting.CreemApiKey = "creem_api_key"

	post := func(payload []byte, signature string) int {
		response := httptest.NewRecorder()
		ctx, _ := gin.CreateTestContext(response)
		ctx.Request = httptest.NewRequest(http.MethodPost, "/api/creem/webhook", bytes.NewReader(payload))
		if signature != "" {
			ctx.Request.Header.Set(CreemSignatureHeader, signature)
		}
		CreemWebhook(ctx)
		return response.Code
	}
	checkout := func(tradeNo string, productId string, orderType string, metadata map[string]string) []byte {
		payload, err := common.Marshal(map[string]any{
			"id": "evt_creem", "eventType": "checkout.completed",
			"object": map[string]any{
				"id": "ch_test", "object": "checkout", "request_id": tradeNo, "status": "completed",
				"order":    map[string]any{"id": "ord_test", "status": "paid", "type": orderType, "amount_paid": 100, "currency": "USD"},
				"product":  map[string]any{"id": productId},
				"customer": map[string]any{"email": "payer@example.com", "name": "Payer"},
				"metadata": metadata,
			},
		})
		require.NoError(t, err)
		return payload
	}
	send := func(tradeNo string, productId string, metadata map[string]string) int {
		payload := checkout(tradeNo, productId, "onetime", metadata)
		return post(payload, generateCreemSignature(string(payload), setting.CreemWebhookSecret))
	}
	payerState := func() model.User {
		var user model.User
		require.NoError(t, db.First(&user, payer.Id).Error)
		return user
	}
	topUpStatus := func(tradeNo string) string { return model.GetTopUpByTradeNo(tradeNo).Status }

	// Webhooks without Creem's signature are rejected before the order is looked at.
	forged := checkout("ref_old", "prod_large", "onetime", nil)
	assert.Equal(t, http.StatusUnauthorized, post(forged, ""))
	assert.Equal(t, http.StatusUnauthorized, post(forged, generateCreemSignature(string(forged), "other_secret")))
	assert.Equal(t, common.TopUpStatusPending, topUpStatus("ref_old"))

	// A payment link can carry a customer-chosen request_id and metadata, but a cheaper product cannot
	// settle the order, with or without a binding copied from the order's own checkout.
	assert.Equal(t, http.StatusOK, send("ref_creem", "prod_small", nil))
	assert.Equal(t, http.StatusOK, send("ref_creem", "prod_small", map[string]string{"reference_id": "ref_creem", creemOrderMetadataKey: "forged"}))
	assert.Equal(t, http.StatusOK, send("ref_creem", "prod_small", map[string]string{creemOrderMetadataKey: createdBinding}))
	assert.Equal(t, http.StatusOK, send("ref_creem", "prod_unknown", nil))
	assert.Equal(t, common.TopUpStatusPending, topUpStatus("ref_creem"))
	// When the product settings no longer match the order, it stays pending for an administrator.
	assert.Equal(t, http.StatusOK, send("ref_repriced", "prod_large", nil))
	assert.Equal(t, common.TopUpStatusPending, topUpStatus("ref_repriced"))
	assert.Zero(t, payerState().Quota)

	// Orders created before checkouts carried the binding, and checkouts bound with a previous API key,
	// are credited when the paid product is the one the order sells. The payer's email is not copied
	// to the order owner for a checkout without a valid binding.
	assert.Equal(t, http.StatusOK, send("ref_old", "prod_large", nil))
	assert.Equal(t, http.StatusOK, send("ref_rotated", "prod_large", map[string]string{creemOrderMetadataKey: rotatedBinding}))
	assert.Equal(t, http.StatusOK, send("ref_rotated", "prod_large", map[string]string{creemOrderMetadataKey: rotatedBinding}))
	assert.Equal(t, common.TopUpStatusSuccess, topUpStatus("ref_old"))
	assert.Equal(t, common.TopUpStatusSuccess, topUpStatus("ref_rotated"))
	assert.Equal(t, 2000, payerState().Quota)
	assert.Empty(t, payerState().Email)

	// The order's own checkout is credited once; a replayed event credits nothing more.
	assert.Equal(t, http.StatusOK, send("ref_creem", "prod_large", recorder.request.Metadata))
	assert.Equal(t, common.TopUpStatusSuccess, topUpStatus("ref_creem"))
	assert.Equal(t, 3000, payerState().Quota)
	assert.Equal(t, http.StatusOK, send("ref_creem", "prod_large", recorder.request.Metadata))
	assert.Equal(t, 3000, payerState().Quota)

	// A subscription order is credited by a checkout of its plan's product only.
	subscription := func(tradeNo string, productId string) int {
		payload := checkout(tradeNo, productId, "recurring", nil)
		return post(payload, generateCreemSignature(string(payload), setting.CreemWebhookSecret))
	}
	assert.Equal(t, http.StatusOK, subscription("sub_ref_other_product", "prod_small"))
	assert.Equal(t, common.TopUpStatusPending, model.GetSubscriptionOrderByTradeNo("sub_ref_other_product").Status)
	assert.Equal(t, http.StatusOK, subscription("sub_ref_creem", "prod_plan"))
	assert.Equal(t, http.StatusOK, subscription("sub_ref_creem", "prod_plan"))
	assert.Equal(t, common.TopUpStatusSuccess, model.GetSubscriptionOrderByTradeNo("sub_ref_creem").Status)
	var subscriptions int64
	require.NoError(t, db.Model(&model.UserSubscription{}).Where("user_id = ?", payer.Id).Count(&subscriptions).Error)
	assert.Equal(t, int64(1), subscriptions)
}

func TestWaffoWebhooksDoNotLogPayloads(t *testing.T) {
	key, err := rsa.GenerateKey(rand.Reader, 2048)
	require.NoError(t, err)
	privateDER, err := x509.MarshalPKCS8PrivateKey(key)
	require.NoError(t, err)
	publicDER, err := x509.MarshalPKIXPublicKey(&key.PublicKey)
	require.NoError(t, err)

	previous := []any{setting.WaffoEnabled, setting.WaffoSandbox, setting.WaffoApiKey, setting.WaffoPrivateKey, setting.WaffoPublicCert,
		setting.WaffoPancakeMerchantID, setting.WaffoPancakePrivateKey, setting.WaffoPancakeProductID, setting.WaffoMerchantId}
	t.Cleanup(func() {
		setting.WaffoEnabled, setting.WaffoSandbox = previous[0].(bool), previous[1].(bool)
		setting.WaffoApiKey, setting.WaffoPrivateKey, setting.WaffoPublicCert = previous[2].(string), previous[3].(string), previous[4].(string)
		setting.WaffoPancakeMerchantID, setting.WaffoPancakePrivateKey, setting.WaffoPancakeProductID = previous[5].(string), previous[6].(string), previous[7].(string)
		setting.WaffoMerchantId = previous[8].(string)
	})
	setting.WaffoEnabled, setting.WaffoSandbox = true, false
	setting.WaffoApiKey = "api"
	setting.WaffoMerchantId = "merchant"
	setting.WaffoPrivateKey = base64.StdEncoding.EncodeToString(privateDER)
	setting.WaffoPublicCert = base64.StdEncoding.EncodeToString(publicDER)
	setting.WaffoPancakeMerchantID = "merchant"
	setting.WaffoPancakePrivateKey = base64.StdEncoding.EncodeToString(privateDER)
	setting.WaffoPancakeProductID = "product"

	var logs bytes.Buffer
	previousWriter, previousErrorWriter := gin.DefaultWriter, gin.DefaultErrorWriter
	gin.DefaultWriter, gin.DefaultErrorWriter = &logs, &logs
	t.Cleanup(func() { gin.DefaultWriter, gin.DefaultErrorWriter = previousWriter, previousErrorWriter })

	const payload = `{"eventType":"PAYMENT_NOTIFICATION","result":{"merchantOrderId":"ref_1","userEmail":"payer@example.com","userName":"Payer Name"}}`
	for _, tc := range []struct {
		name    string
		handler gin.HandlerFunc
		path    string
		header  string
		params  gin.Params
	}{
		{name: "waffo", handler: WaffoWebhook, path: "/api/waffo/webhook", header: "X-SIGNATURE"},
		{name: "waffo pancake", handler: WaffoPancakeWebhook, path: "/api/waffo-pancake/webhook/prod", header: "X-Waffo-Signature", params: gin.Params{{Key: "env", Value: "prod"}}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			logs.Reset()
			recorder := httptest.NewRecorder()
			c, _ := gin.CreateTestContext(recorder)
			c.Params = tc.params
			c.Request = httptest.NewRequest(http.MethodPost, tc.path, strings.NewReader(payload))
			c.Request.Header.Set(tc.header, "forged-signature-value")

			tc.handler(c)

			assert.GreaterOrEqual(t, recorder.Code, http.StatusBadRequest, "a forged signature must be rejected")
			assert.Contains(t, logs.String(), "signature verification failed")
			for _, secret := range []string{"payer@example.com", "Payer Name", "forged-signature-value"} {
				assert.NotContains(t, logs.String(), secret)
			}
		})
	}
}

// Waffo sends PAYMENT_NOTIFICATION for every payment attempt, including intermediate states. Only
// PAY_SUCCESS may credit an order and only ORDER_CLOSE may fail it, and a verified PAY_SUCCESS
// still credits an order an earlier closed attempt marked failed, exactly once.
func TestWaffoPaymentNotificationSettlesOnlyOnFinalStatuses(t *testing.T) {
	gin.SetMode(gin.TestMode)
	db := setupStripeWebhookTest(t)
	user := model.User{Username: "waffo-payer", Status: common.UserStatusEnabled, AffCode: "waffo-payer-aff"}
	require.NoError(t, db.Create(&user).Error)
	now := time.Now().Unix()
	for _, tradeNo := range []string{"WAFFO-intermediate", "WAFFO-closed"} {
		require.NoError(t, db.Create(&model.TopUp{UserId: user.Id, Amount: 10, Money: 10, TradeNo: tradeNo, PaymentMethod: model.PaymentMethodWaffo, PaymentProvider: model.PaymentProviderWaffo, Status: common.TopUpStatusPending, CreateTime: now}).Error)
	}
	originalMerchantID, originalCurrency := setting.WaffoMerchantId, setting.WaffoCurrency
	t.Cleanup(func() { setting.WaffoMerchantId, setting.WaffoCurrency = originalMerchantID, originalCurrency })
	setting.WaffoMerchantId, setting.WaffoCurrency = "merchant-1", ""
	wh := waffocore.NewWebhookHandler(&waffoconfig.WaffoConfig{})
	send := func(result waffocore.PaymentNotificationResult) string {
		recorder := httptest.NewRecorder()
		c, _ := gin.CreateTestContext(recorder)
		c.Request = httptest.NewRequest(http.MethodPost, "/api/waffo/webhook", nil)
		handleWaffoPayment(c, wh, &result)
		return recorder.Body.String()
	}
	notify := func(tradeNo string, status string) string {
		return send(waffocore.PaymentNotificationResult{
			MerchantOrderID: tradeNo, OrderStatus: status, OrderAmount: "10.00", OrderCurrency: "USD",
			MerchantInfo: map[string]any{"merchantId": "merchant-1"},
		})
	}
	orderState := func(tradeNo string) (string, int) {
		topUp, err := model.FindTopUpByTradeNo(tradeNo)
		require.NoError(t, err)
		require.NotNil(t, topUp)
		var reloaded model.User
		require.NoError(t, db.Select("quota").Where("id = ?", user.Id).First(&reloaded).Error)
		return topUp.Status, reloaded.Quota
	}
	orderCredit := 10 * 500000

	for _, status := range []string{
		waffocore.OrderStatusPayInProgress,
		waffocore.OrderStatusAuthorizationRequired,
		waffocore.OrderStatusAuthedWaitingCapture,
		"CAPTURE_IN_PROGRESS",
	} {
		assert.JSONEq(t, `{"message":"success"}`, notify("WAFFO-intermediate", status), status)
		gotStatus, gotQuota := orderState("WAFFO-intermediate")
		assert.Equal(t, common.TopUpStatusPending, gotStatus, status)
		assert.Zero(t, gotQuota, status)
	}
	// A signed success that pays another merchant, a smaller amount or another currency
	// under this order number leaves the order pending.
	for name, result := range map[string]waffocore.PaymentNotificationResult{
		"other merchant":  {OrderAmount: "10.00", OrderCurrency: "USD", MerchantInfo: map[string]any{"merchantId": "merchant-2"}},
		"no merchant":     {OrderAmount: "10.00", OrderCurrency: "USD"},
		"smaller amount":  {OrderAmount: "0.01", OrderCurrency: "USD", MerchantInfo: map[string]any{"merchantId": "merchant-1"}},
		"other currency":  {OrderAmount: "10.00", OrderCurrency: "IDR", MerchantInfo: map[string]any{"merchantId": "merchant-1"}},
		"no amount given": {OrderCurrency: "USD", MerchantInfo: map[string]any{"merchantId": "merchant-1"}},
	} {
		result.MerchantOrderID, result.OrderStatus = "WAFFO-intermediate", waffocore.OrderStatusPaySuccess
		assert.JSONEq(t, `{"message":"failed"}`, send(result), name)
		gotStatus, gotQuota := orderState("WAFFO-intermediate")
		assert.Equal(t, common.TopUpStatusPending, gotStatus, name)
		assert.Zero(t, gotQuota, name)
	}
	for range 2 {
		assert.JSONEq(t, `{"message":"success"}`, notify("WAFFO-intermediate", waffocore.OrderStatusPaySuccess))
		gotStatus, gotQuota := orderState("WAFFO-intermediate")
		assert.Equal(t, common.TopUpStatusSuccess, gotStatus)
		assert.Equal(t, orderCredit, gotQuota)
	}

	require.NoError(t, db.Migrator().RenameTable("top_ups", "top_ups_offline"))
	assert.JSONEq(t, `{"message":"failed"}`, notify("WAFFO-closed", waffocore.OrderStatusOrderClose))
	require.NoError(t, db.Migrator().RenameTable("top_ups_offline", "top_ups"))
	assert.JSONEq(t, `{"message":"success"}`, notify("WAFFO-closed", waffocore.OrderStatusOrderClose))
	gotStatus, gotQuota := orderState("WAFFO-closed")
	assert.Equal(t, common.TopUpStatusFailed, gotStatus)
	assert.Equal(t, orderCredit, gotQuota)
	for range 2 {
		assert.JSONEq(t, `{"message":"success"}`, notify("WAFFO-closed", waffocore.OrderStatusPaySuccess))
		gotStatus, gotQuota = orderState("WAFFO-closed")
		assert.Equal(t, common.TopUpStatusSuccess, gotStatus)
		assert.Equal(t, 2*orderCredit, gotQuota)
	}
	// A late ORDER_CLOSE for another attempt never reopens a completed order.
	assert.JSONEq(t, `{"message":"success"}`, notify("WAFFO-closed", waffocore.OrderStatusOrderClose))
	gotStatus, gotQuota = orderState("WAFFO-closed")
	assert.Equal(t, common.TopUpStatusSuccess, gotStatus)
	assert.Equal(t, 2*orderCredit, gotQuota)

	// Without a configured merchant id nothing ties a signed notification to this merchant, so
	// even a payment with the order's amount and currency leaves the order pending.
	setting.WaffoMerchantId = ""
	require.NoError(t, db.Create(&model.TopUp{UserId: user.Id, Amount: 10, Money: 10, TradeNo: "WAFFO-no-merchant", PaymentMethod: model.PaymentMethodWaffo, PaymentProvider: model.PaymentProviderWaffo, Status: common.TopUpStatusPending, CreateTime: now}).Error)
	for name, merchantInfo := range map[string]map[string]any{
		"another merchant": {"merchantId": "merchant-2"},
		"no merchant":      nil,
	} {
		assert.JSONEq(t, `{"message":"failed"}`, send(waffocore.PaymentNotificationResult{
			MerchantOrderID: "WAFFO-no-merchant", OrderStatus: waffocore.OrderStatusPaySuccess, OrderAmount: "10.00", OrderCurrency: "USD", MerchantInfo: merchantInfo,
		}), name)
		gotStatus, gotQuota = orderState("WAFFO-no-merchant")
		assert.Equal(t, common.TopUpStatusPending, gotStatus, name)
		assert.Equal(t, 2*orderCredit, gotQuota, name)
	}
}

// When the Waffo checkout cannot be started the order is marked failed, but only while it is still
// pending: an order a payment callback completed in the meantime keeps its success status, so a
// repeated success notification cannot credit it a second time.
func TestWaffoTopUpCreationFailureDoesNotReopenSettledOrder(t *testing.T) {
	gin.SetMode(gin.TestMode)
	db := setupStripeWebhookTest(t)
	originalEnabled, originalSandbox := setting.WaffoEnabled, setting.WaffoSandbox
	originalAPIKey, originalPrivateKey, originalPublicCert := setting.WaffoApiKey, setting.WaffoPrivateKey, setting.WaffoPublicCert
	originalMinTopUp, originalUnitPrice := setting.WaffoMinTopUp, setting.WaffoUnitPrice
	t.Cleanup(func() {
		setting.WaffoEnabled, setting.WaffoSandbox = originalEnabled, originalSandbox
		setting.WaffoApiKey, setting.WaffoPrivateKey, setting.WaffoPublicCert = originalAPIKey, originalPrivateKey, originalPublicCert
		setting.WaffoMinTopUp, setting.WaffoUnitPrice = originalMinTopUp, originalUnitPrice
	})
	// Credentials that fail SDK initialization after the local order exists.
	setting.WaffoEnabled, setting.WaffoSandbox = true, false
	setting.WaffoApiKey, setting.WaffoPrivateKey, setting.WaffoPublicCert = "", "", ""
	setting.WaffoMinTopUp, setting.WaffoUnitPrice = 1, 1
	user := model.User{Username: "waffo-buyer", Status: common.UserStatusEnabled, AffCode: "waffo-buyer-aff"}
	require.NoError(t, db.Create(&user).Error)

	requestPay := func() model.TopUp {
		recorder := httptest.NewRecorder()
		c, _ := gin.CreateTestContext(recorder)
		c.Request = httptest.NewRequest(http.MethodPost, "/api/user/waffo/pay", strings.NewReader(`{"amount":10}`))
		c.Request.Header.Set("Content-Type", "application/json")
		c.Set("id", user.Id)
		RequestWaffoPay(c)
		var body map[string]any
		require.NoError(t, common.Unmarshal(recorder.Body.Bytes(), &body))
		require.Equal(t, "error", body["message"])
		require.Equal(t, "Payment configuration error", body["data"])
		var latest model.TopUp
		require.NoError(t, db.Where("user_id = ?", user.Id).Order("id desc").First(&latest).Error)
		return latest
	}

	assert.Equal(t, common.TopUpStatusFailed, requestPay().Status)

	// A payment callback completes the order between its insert and the failure handling.
	require.NoError(t, db.Callback().Create().After("gorm:create").Register("test:settle_waffo_order", func(tx *gorm.DB) {
		topUp, ok := tx.Statement.Dest.(*model.TopUp)
		if !ok || tx.Error != nil {
			return
		}
		require.NoError(t, tx.Session(&gorm.Session{NewDB: true}).Model(&model.TopUp{}).Where("id = ?", topUp.Id).Update("status", common.TopUpStatusSuccess).Error)
	}))
	assert.Equal(t, common.TopUpStatusSuccess, requestPay().Status)
}

func TestStripeUnpaidOrdersRetryAfterDatabaseFailure(t *testing.T) {
	for _, tc := range []struct {
		name                string
		event               stripe.EventType
		sessionStatus, want string
	}{
		{"expired", stripe.EventTypeCheckoutSessionExpired, "expired", common.TopUpStatusExpired},
		{"failed", stripe.EventTypeCheckoutSessionAsyncPaymentFailed, "complete", common.TopUpStatusFailed},
	} {
		t.Run(tc.name, func(t *testing.T) {
			db := setupStripeWebhookTest(t)
			for _, subscription := range []bool{true, false} {
				tradeNo := "topup_" + tc.name
				table := "top_ups"
				if subscription {
					tradeNo = "subscription_" + tc.name
					table = "subscription_orders"
					require.NoError(t, db.Create(&model.SubscriptionOrder{TradeNo: tradeNo, PaymentProvider: model.PaymentProviderStripe, Status: common.TopUpStatusPending}).Error)
				} else {
					require.NoError(t, db.Create(&model.TopUp{TradeNo: tradeNo, PaymentProvider: model.PaymentProviderStripe, Status: common.TopUpStatusPending}).Error)
				}
				event := stripeTestEventObject("cs_"+tradeNo, tradeNo, "cus_test", map[string]string{stripeOrderMetadataKey: tradeNo})
				event["status"], event["payment_status"] = tc.sessionStatus, "unpaid"
				require.NoError(t, db.Migrator().RenameTable(table, table+"_offline"))
				assert.Equal(t, http.StatusInternalServerError, postStripeEvent(t, tc.event, event), tradeNo)
				require.NoError(t, db.Migrator().RenameTable(table+"_offline", table))
				for range 2 {
					assert.Equal(t, http.StatusOK, postStripeEvent(t, tc.event, event), tradeNo)
				}
				if subscription {
					assert.Equal(t, tc.want, model.GetSubscriptionOrderByTradeNo(tradeNo).Status)
				} else {
					assert.Equal(t, tc.want, model.GetTopUpByTradeNo(tradeNo).Status)
				}
			}
		})
	}
}

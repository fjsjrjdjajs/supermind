package controller

import (
	"errors"
	"fmt"
	"maps"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/SuperMind/supermind/common"
	"github.com/SuperMind/supermind/logger"
	"github.com/SuperMind/supermind/model"
	"github.com/SuperMind/supermind/service"
	"github.com/SuperMind/supermind/setting"
	"github.com/SuperMind/supermind/setting/operation_setting"

	"github.com/Calcium-Ion/go-epay/epay"
	"github.com/gin-gonic/gin"
	"github.com/samber/lo"
	"github.com/shopspring/decimal"
)

func GetTopUpInfo(c *gin.Context) {
	// Load the payment methods.
	payMethods := operation_setting.GetPayMethods()
	enableEpay := isEpayTopUpEnabled(payMethods)

	// Add Stripe to the payment methods if enabled.
	if isStripeTopUpEnabled() {
		// Check whether the list already includes Stripe.
		hasStripe := false
		for _, method := range payMethods {
			if method["type"] == "stripe" {
				hasStripe = true
				break
			}
		}

		if !hasStripe {
			stripeMethod := map[string]string{
				"name":      "Stripe",
				"type":      "stripe",
				"color":     "#635BFF",
				"min_topup": strconv.Itoa(setting.StripeMinTopUp),
			}
			payMethods = append(payMethods, stripeMethod)
		}
	}

	// Waffo Pancake is displayed above the standard Waffo gateway.
	enableWaffoPancake := isWaffoPancakeTopUpEnabled()
	if enableWaffoPancake {
		hasWaffoPancake := false
		for _, method := range payMethods {
			if method["type"] == model.PaymentMethodWaffoPancake {
				hasWaffoPancake = true
				break
			}
		}

		if !hasWaffoPancake {
			payMethods = append(payMethods, map[string]string{
				"name":      "Waffo Pancake",
				"type":      model.PaymentMethodWaffoPancake,
				"color":     "#F97316",
				"min_topup": strconv.Itoa(setting.WaffoPancakeMinTopUp),
			})
		}
	}

	// Add Waffo to the payment methods if enabled.
	enableWaffo := isWaffoTopUpEnabled()
	if enableWaffo {
		hasWaffo := false
		for _, method := range payMethods {
			if method["type"] == model.PaymentMethodWaffo {
				hasWaffo = true
				break
			}
		}

		if !hasWaffo {
			waffoMethod := map[string]string{
				"name":      "Waffo (Global Payment)",
				"type":      model.PaymentMethodWaffo,
				"color":     "#3B82F6",
				"min_topup": strconv.Itoa(setting.WaffoMinTopUp),
			}
			payMethods = append(payMethods, waffoMethod)
		}
	}

	data := gin.H{
		"enable_online_topup":        enableEpay,
		"enable_stripe_topup":        isStripeTopUpEnabled(),
		"enable_creem_topup":         isCreemTopUpEnabled(),
		"enable_waffo_topup":         enableWaffo,
		"enable_waffo_pancake_topup": enableWaffoPancake,
		"waffo_pay_methods": func() any {
			if enableWaffo {
				return setting.GetWaffoPayMethods()
			}
			return nil
		}(),
		"creem_products":          setting.CreemProducts,
		"pay_methods":             payMethods,
		"min_topup":               operation_setting.MinTopUp,
		"stripe_min_topup":        setting.StripeMinTopUp,
		"waffo_min_topup":         setting.WaffoMinTopUp,
		"waffo_pancake_min_topup": setting.WaffoPancakeMinTopUp,
		"amount_options":          operation_setting.GetPaymentSetting().AmountOptions,
		"discount":                operation_setting.GetPaymentSetting().AmountDiscount,
		"topup_link":              common.TopUpLink,
	}
	if cfg := plategaCheckoutSettings(); cfg.ready() && plategaReturnURL() != "" {
		_, maxKopecks := cfg.checkoutRate()
		data["platega"] = gin.H{
			"rate": cfg.Rate, "minimum": cfg.Minimum, "maximum": maxKopecks / 100,
			"maximum_kopecks": maxKopecks, "usd_checkout": true,
		}
	}
	common.ApiSuccess(c, data)
}

type EpayRequest struct {
	Amount        int64   `json:"amount"`
	PaymentMethod string  `json:"payment_method"`
	ExpectedMoney *string `json:"expected_money,omitempty"`
}

type AmountRequest struct {
	Amount int64 `json:"amount"`
}

func GetEpayClient() *epay.Client {
	if operation_setting.PayAddress == "" || operation_setting.EpayId == "" {
		return nil
	}
	config := &epay.Config{
		PartnerID: operation_setting.EpayId,
		Key:       operation_setting.EpayKey,
	}
	if paymentSetting := operation_setting.GetPaymentSetting(); paymentSetting.EpaySignType == operation_setting.EpaySignTypeRSA {
		config.SignType = epay.SignTypeRSA
		config.MerchantPrivateKey = paymentSetting.EpayMerchantPrivateKey
		config.PlatformPublicKey = paymentSetting.EpayPlatformPublicKey
	} else if operation_setting.EpayKey == "" {
		return nil
	}
	withUrl, err := epay.NewClient(config, operation_setting.PayAddress)
	if err != nil {
		return nil
	}
	return withUrl
}

func epayCallbackPartnerMatches(client *epay.Client, params map[string]string) bool {
	if client == nil || client.Config == nil {
		return false
	}
	if !strings.EqualFold(client.Config.SignType, epay.SignTypeRSA) {
		return true
	}
	expectedPID := client.Config.PartnerID
	if strings.TrimSpace(expectedPID) == "" {
		return false
	}
	return params["pid"] == expectedPID
}

// epayMoney is the amount of an order as it is sent to the gateway: rounded to
// cents half away from zero, the same rounding epayPaidAmountMatches checks the
// paid amount against. Formatting the float with strconv instead rounds 6.935
// down to "6.93", and the callback for that payment would never match.
func epayMoney(orderMoney float64) string {
	return model.FormatPaymentAmount(model.PaymentProviderEpay, orderMoney)
}

// epayPaidAmountMatches reports whether the amount the gateway reports as paid
// equals the order amount, which was sent to the gateway as epayMoney.
// A signed callback still must not credit an underpaid order.
func epayPaidAmountMatches(paid string, orderMoney float64) bool {
	amount, err := decimal.NewFromString(strings.TrimSpace(paid))
	return err == nil && amount.Equal(decimal.NewFromFloat(orderMoney).Round(2))
}

func quoteEpayTopUp(amount topUpAmount, group string) (payment, original float64, err error) {
	topupGroupRatio := common.GetTopupGroupRatio(group)
	if topupGroupRatio == 0 {
		topupGroupRatio = 1
	}

	dTopupGroupRatio := decimal.NewFromFloat(topupGroupRatio)
	dPrice := decimal.NewFromFloat(operation_setting.Price)
	// apply optional preset discount by the original request amount (if configured), default 1.0
	discount := 1.0
	if ds, ok := operation_setting.GetPaymentSetting().AmountDiscount[int(amount.requested)]; ok {
		if ds > 0 {
			discount = ds
		}
	}
	dDiscount := decimal.NewFromFloat(discount)

	base := decimal.NewFromInt(amount.usd).Mul(dPrice).Mul(dTopupGroupRatio)
	payment = base.Mul(dDiscount).InexactFloat64()
	if payment < 0.01 {
		return 0, 0, common.NewMessage("Payment amount is too low")
	}
	return payment, base.InexactFloat64(), nil
}

func validateCreditedQuota(quota decimal.Decimal) (int, error) {
	limit := common.WalletOperationQuotaLimit()
	if quota.GreaterThan(decimal.NewFromInt(int64(limit))) {
		return 0, logger.WalletOperationLimitMessage(limit)
	}
	return topUpCredit(quota)
}

// For an order already bounded in USD or RUB, check the exact number of
// units settlement will add. Applying the raw token limit after rounding
// would reject a valid order at a fractional rate.
func topUpCredit(quota decimal.Decimal) (int, error) {
	value, err := common.WalletQuotaFromDecimalStrict(quota)
	if err != nil {
		return 0, common.NewMessage("This top-up is too large for the system to record")
	}
	if value <= 0 {
		return 0, common.NewMessage("The top-up must add more than 0 to the balance")
	}
	return value, nil
}

// A checkout prices and stores the same whole USD units. The original
// request remains the preset discount key, including any unsold TOKENS.
type topUpAmount struct {
	requested int64
	usd       int64
	quota     int
}

// Epay and Stripe configure a minimum in USD. Waffo and Pancake configure
// the quantity the client submits, which is already in tokens in TOKENS mode.
type topUpMinimum struct {
	usd      int
	quantity int
}

func validateTopUpQuota(amount int64, minTopUp topUpMinimum) (topUpAmount, error) {
	// Keep the display mode, conversion rate and limit consistent across an
	// options refresh. Release the lock before the wallet or provider is queried.
	common.OptionMapRWMutex.RLock()
	unitsPerUSD := common.QuotaPerUnit
	tokens := operation_setting.GetQuotaDisplayType() == operation_setting.QuotaDisplayTypeTokens
	common.OptionMapRWMutex.RUnlock()
	if unitsPerUSD <= 0 {
		return topUpAmount{}, common.NewMessage("Invalid top-up amount")
	}
	perUnit := decimal.NewFromFloat(unitsPerUSD)
	minimum := int64(minTopUp.usd)
	maximum := int64(common.MaxWalletOperationUSD)
	if tokens {
		// A partial USD is never sold. Round the raw minimum up so that
		// even a fractional QuotaPerUnit buys the configured whole units.
		minQuota, err := common.WalletQuotaFromDecimalStrict(decimal.NewFromInt(max(minimum, 1)).Mul(perUnit).Ceil())
		if err != nil {
			return topUpAmount{}, logger.WalletOperationLimitMessage(common.WalletOperationLimitForRate(unitsPerUSD))
		}
		minimum = int64(minQuota)
		maximum = int64(common.WalletOperationLimitForRate(unitsPerUSD))
	}
	minimum = max(minimum, int64(minTopUp.quantity))
	if amount < minimum {
		return topUpAmount{}, common.NewMessage("Top-up amount cannot be less than {{min}}", map[string]any{"min": minimum})
	}
	// Check raw TOKENS before dropping any remainder at the upper bound.
	if amount > maximum {
		if !tokens {
			return topUpAmount{}, logger.WalletOrderLimitMessage(unitsPerUSD)
		}
		return topUpAmount{}, logger.WalletOperationLimitMessage(common.WalletOperationLimitForRate(unitsPerUSD))
	}
	if amount <= 0 {
		return topUpAmount{}, common.NewMessage("Invalid top-up amount")
	}

	units := decimal.NewFromInt(amount)
	if tokens {
		units, _ = units.QuoRem(perUnit, 0)
	}
	quota, err := topUpCredit(units.Mul(perUnit))
	if err != nil {
		return topUpAmount{}, err
	}
	return topUpAmount{requested: amount, usd: units.IntPart(), quota: quota}, nil
}

// paymentError answers payment endpoints in their {"message": "error",
// "data": text} shape. When err is or wraps a *common.Message, the response
// also carries its Fields (message_key, message_params and, for amounts,
// message_quotas) for the web console.
func paymentError(c *gin.Context, err error) {
	body := gin.H{"message": "error", "data": err.Error()}
	var message *common.Message
	if errors.As(err, &message) {
		maps.Copy(body, message.Fields())
	}
	c.JSON(http.StatusOK, body)
}

// markTopUpCreationFailed marks a top-up order failed after its provider checkout could not be
// started. The change applies only while the order is still pending, so it never overwrites an
// order a payment callback has already completed.
func markTopUpCreationFailed(c *gin.Context, tradeNo string, paymentProvider string) {
	err := model.UpdatePendingTopUpStatus(tradeNo, paymentProvider, common.TopUpStatusFailed)
	if err != nil && !errors.Is(err, model.ErrTopUpStatusInvalid) {
		logger.LogError(c.Request.Context(), common.LogText("failed to mark top-up order as failed trade_no=%s payment_provider=%s error=%q", tradeNo, paymentProvider, err.Error()))
	}
}

func rejectInvalidCreditedQuota(c *gin.Context, userId int, quota decimal.Decimal) bool {
	creditedQuota, err := validateCreditedQuota(quota)
	if err == nil {
		err = model.ValidateTopUpQuotaCapacity(userId, creditedQuota)
	}
	if err != nil {
		paymentError(c, err)
		return true
	}
	return false
}

func checkTopUpAmount(c *gin.Context, userID int, amount int64, minimum topUpMinimum) (topUpAmount, bool) {
	checked, err := validateTopUpQuota(amount, minimum)
	if err == nil {
		err = model.ValidateTopUpQuotaCapacity(userID, checked.quota)
	}
	if err != nil {
		paymentError(c, err)
		return topUpAmount{}, false
	}
	return checked, true
}

func RequestEpay(c *gin.Context) {
	var req EpayRequest
	err := c.ShouldBindJSON(&req)
	if err != nil {
		paymentError(c, common.NewMessage("Invalid parameters"))
		return
	}
	id := c.GetInt("id")
	amount, ok := checkTopUpAmount(c, id, req.Amount, topUpMinimum{usd: operation_setting.MinTopUp})
	if !ok {
		return
	}

	group, err := model.GetUserGroup(id, true)
	if err != nil {
		paymentError(c, common.NewMessage("Failed to get the user group"))
		return
	}
	payMoney, _, err := quoteEpayTopUp(amount, group)
	if err != nil {
		paymentError(c, err)
		return
	}

	// A rate, discount or user group may have changed since confirmation.
	// Older clients omit the quote. The server always determines the charge.
	if req.ExpectedMoney != nil && *req.ExpectedMoney != epayMoney(payMoney) {
		paymentError(c, common.NewMessage("The payment amount changed. Review the new price and confirm again."))
		return
	}
	if !operation_setting.ContainsPayMethod(req.PaymentMethod) {
		paymentError(c, common.NewMessage("Payment method does not exist"))
		return
	}

	callBackAddress := service.GetCallbackAddress()
	returnUrl, _ := url.Parse(paymentReturnPath("/usage-logs"))
	notifyUrl, _ := url.Parse(callBackAddress + "/api/user/epay/notify")
	tradeNo := fmt.Sprintf("%s%d", common.GetRandomString(6), time.Now().Unix())
	tradeNo = fmt.Sprintf("USR%dNO%s", id, tradeNo)
	client := GetEpayClient()
	if client == nil {
		paymentError(c, common.NewMessage("Payment information has not been configured by administrator"))
		return
	}
	uri, params, err := client.Purchase(&epay.PurchaseArgs{
		Type:           req.PaymentMethod,
		ServiceTradeNo: tradeNo,
		Name:           fmt.Sprintf("TUC%d", req.Amount),
		Money:          epayMoney(payMoney),
		Device:         epay.PC,
		NotifyUrl:      notifyUrl,
		ReturnUrl:      returnUrl,
	})
	if err != nil {
		logger.LogError(c.Request.Context(), common.LogText("Epay failed to start payment user_id=%d trade_no=%s payment_method=%s amount=%d error=%q", id, tradeNo, req.PaymentMethod, req.Amount, err.Error()))
		paymentError(c, common.NewMessage("Failed to start payment"))
		return
	}
	topUp := &model.TopUp{
		UserId:          id,
		Amount:          amount.usd,
		Money:           payMoney,
		TradeNo:         tradeNo,
		PaymentMethod:   req.PaymentMethod,
		PaymentProvider: model.PaymentProviderEpay,
		CreateTime:      time.Now().Unix(),
		Status:          common.TopUpStatusPending,
	}
	err = topUp.Insert()
	if err != nil {
		logger.LogError(c.Request.Context(), common.LogText("Epay failed to create top-up order user_id=%d trade_no=%s payment_method=%s amount=%d error=%q", id, tradeNo, req.PaymentMethod, req.Amount, err.Error()))
		paymentError(c, common.NewMessage("Failed to create order"))
		return
	}
	logger.LogInfo(c.Request.Context(), common.LogText("Epay top-up order created user_id=%d trade_no=%s payment_method=%s amount=%d money=%s", id, tradeNo, req.PaymentMethod, req.Amount, epayMoney(payMoney)))
	c.JSON(http.StatusOK, gin.H{"message": "success", "data": params, "url": uri})
}

// tradeNo lock
var orderLocks sync.Map
var createLock sync.Mutex

// refCountedMutex stays in the map until its last user releases it.
type refCountedMutex struct {
	mu       sync.Mutex
	refCount int
}

// LockOrder acquires the lock for an order number.
func LockOrder(tradeNo string) {
	createLock.Lock()
	var rcm *refCountedMutex
	if v, ok := orderLocks.Load(tradeNo); ok {
		rcm = v.(*refCountedMutex)
	} else {
		rcm = &refCountedMutex{}
		orderLocks.Store(tradeNo, rcm)
	}
	rcm.refCount++
	createLock.Unlock()
	rcm.mu.Lock()
}

// UnlockOrder releases the lock for an order number.
func UnlockOrder(tradeNo string) {
	v, ok := orderLocks.Load(tradeNo)
	if !ok {
		return
	}
	rcm := v.(*refCountedMutex)
	rcm.mu.Unlock()

	createLock.Lock()
	rcm.refCount--
	if rcm.refCount == 0 {
		orderLocks.Delete(tradeNo)
	}
	createLock.Unlock()
}

func EpayNotify(c *gin.Context) {
	if !isEpayWebhookEnabled() {
		logger.LogWarn(c.Request.Context(), common.LogText("Epay webhook rejected reason=webhook_disabled path=%q client_ip=%s", c.Request.RequestURI, c.ClientIP()))
		_, _ = c.Writer.Write([]byte("fail"))
		return
	}

	var params map[string]string

	if c.Request.Method == "POST" {
		// Parse POST parameters from the request body.
		if err := c.Request.ParseForm(); err != nil {
			logger.LogError(c.Request.Context(), common.LogText("Epay webhook failed to parse POST form path=%q client_ip=%s error=%q", c.Request.RequestURI, c.ClientIP(), err.Error()))
			_, _ = c.Writer.Write([]byte("fail"))
			return
		}
		params = lo.Reduce(lo.Keys(c.Request.PostForm), func(r map[string]string, t string, i int) map[string]string {
			r[t] = c.Request.PostForm.Get(t)
			return r
		}, map[string]string{})
	} else {
		// Parse GET parameters from the URL query.
		params = lo.Reduce(lo.Keys(c.Request.URL.Query()), func(r map[string]string, t string, i int) map[string]string {
			r[t] = c.Request.URL.Query().Get(t)
			return r
		}, map[string]string{})
	}
	logger.LogInfo(c.Request.Context(), common.LogText("Epay webhook received request path=%q client_ip=%s method=%s params=%q", c.Request.RequestURI, c.ClientIP(), c.Request.Method, common.GetJsonString(params)))

	if len(params) == 0 {
		logger.LogWarn(c.Request.Context(), common.LogText("Epay webhook params are empty path=%q client_ip=%s", c.Request.RequestURI, c.ClientIP()))
		_, _ = c.Writer.Write([]byte("fail"))
		return
	}
	client := GetEpayClient()
	if client == nil {
		logger.LogError(c.Request.Context(), common.LogText("Epay client is not initialized path=%q client_ip=%s", c.Request.RequestURI, c.ClientIP()))
		_, err := c.Writer.Write([]byte("fail"))
		if err != nil {
			logger.LogError(c.Request.Context(), common.LogText("Epay webhook failed to write response path=%q client_ip=%s error=%q", c.Request.RequestURI, c.ClientIP(), err.Error()))
		}
		return
	}
	verifyInfo, err := client.Verify(params)
	if err != nil || !verifyInfo.VerifyStatus {
		if _, writeErr := c.Writer.Write([]byte("fail")); writeErr != nil {
			logger.LogError(c.Request.Context(), common.LogText("Epay webhook failed to write response path=%q client_ip=%s error=%q", c.Request.RequestURI, c.ClientIP(), writeErr.Error()))
		}
		if err != nil {
			logger.LogWarn(c.Request.Context(), common.LogText("Epay webhook signature verification failed path=%q client_ip=%s verify_error=%q", c.Request.RequestURI, c.ClientIP(), err.Error()))
		} else {
			logger.LogWarn(c.Request.Context(), common.LogText("Epay webhook signature verification failed path=%q client_ip=%s verify_status=false", c.Request.RequestURI, c.ClientIP()))
		}
		return
	}
	if !epayCallbackPartnerMatches(client, params) {
		if _, writeErr := c.Writer.Write([]byte("fail")); writeErr != nil {
			logger.LogError(c.Request.Context(), common.LogText("Epay webhook failed to write response path=%q client_ip=%s error=%q", c.Request.RequestURI, c.ClientIP(), writeErr.Error()))
		}
		logger.LogWarn(c.Request.Context(), common.LogText("Epay webhook partner id mismatch path=%q client_ip=%s callback_pid=%q", c.Request.RequestURI, c.ClientIP(), params["pid"]))
		return
	}
	logger.LogInfo(c.Request.Context(), common.LogText("Epay webhook signature verified trade_no=%s callback_type=%s trade_status=%s client_ip=%s verify_info=%q", verifyInfo.ServiceTradeNo, verifyInfo.Type, verifyInfo.TradeStatus, c.ClientIP(), common.GetJsonString(verifyInfo)))

	if verifyInfo.TradeStatus == epay.StatusTradeSuccess {
		// The process-local lock is an optimization. RechargeEpay locks the database row and checks its status
		// within the transaction so duplicate or concurrent callbacks are safe even across instances.
		LockOrder(verifyInfo.ServiceTradeNo)
		defer UnlockOrder(verifyInfo.ServiceTradeNo)
		// A lookup error must not skip the amount check: the gateway retries a callback answered "fail".
		order, err := model.FindTopUpByTradeNo(verifyInfo.ServiceTradeNo)
		if err != nil || (order != nil && !epayPaidAmountMatches(verifyInfo.Money, order.Money)) {
			if err != nil {
				logger.LogError(c.Request.Context(), common.LogText("Epay callback failed to load the order trade_no=%s client_ip=%s error=%q", verifyInfo.ServiceTradeNo, c.ClientIP(), err.Error()))
			} else {
				logger.LogWarn(c.Request.Context(), common.LogText("Epay callback paid amount differs from the order trade_no=%s paid=%q order_money=%s client_ip=%s", verifyInfo.ServiceTradeNo, verifyInfo.Money, epayMoney(order.Money), c.ClientIP()))
			}
			if _, writeErr := c.Writer.Write([]byte("fail")); writeErr != nil {
				logger.LogError(c.Request.Context(), common.LogText("Epay webhook failed to write response trade_no=%s client_ip=%s error=%q", verifyInfo.ServiceTradeNo, c.ClientIP(), writeErr.Error()))
			}
			return
		}
		alreadyDone, err := model.RechargeEpay(verifyInfo.ServiceTradeNo, verifyInfo.Type, c.ClientIP())
		if err != nil {
			switch {
			case errors.Is(err, model.ErrTopUpNotFound):
				logger.LogWarn(c.Request.Context(), common.LogText("Epay callback order not found trade_no=%s callback_type=%s client_ip=%s verify_info=%q", verifyInfo.ServiceTradeNo, verifyInfo.Type, c.ClientIP(), common.GetJsonString(verifyInfo)))
			case errors.Is(err, model.ErrPaymentMethodMismatch):
				logger.LogWarn(c.Request.Context(), common.LogText("Epay order payment gateway mismatch trade_no=%s callback_type=%s client_ip=%s", verifyInfo.ServiceTradeNo, verifyInfo.Type, c.ClientIP()))
			case errors.Is(err, model.ErrTopUpStatusInvalid):
				logger.LogWarn(c.Request.Context(), common.LogText("Epay order status invalid trade_no=%s callback_type=%s client_ip=%s", verifyInfo.ServiceTradeNo, verifyInfo.Type, c.ClientIP()))
			default:
				logger.LogError(c.Request.Context(), common.LogText("Epay top-up processing failed trade_no=%s client_ip=%s error=%q", verifyInfo.ServiceTradeNo, c.ClientIP(), err.Error()))
			}
			if _, writeErr := c.Writer.Write([]byte("fail")); writeErr != nil {
				logger.LogError(c.Request.Context(), common.LogText("Epay webhook failed to write response trade_no=%s client_ip=%s error=%q", verifyInfo.ServiceTradeNo, c.ClientIP(), writeErr.Error()))
			}
			return
		}
		if alreadyDone {
			logger.LogInfo(c.Request.Context(), common.LogText("Epay duplicate callback ignored trade_no=%s callback_type=%s client_ip=%s", verifyInfo.ServiceTradeNo, verifyInfo.Type, c.ClientIP()))
		} else {
			logger.LogInfo(c.Request.Context(), common.LogText("Epay top-up succeeded trade_no=%s callback_type=%s client_ip=%s", verifyInfo.ServiceTradeNo, verifyInfo.Type, c.ClientIP()))
		}
	} else {
		logger.LogInfo(c.Request.Context(), common.LogText("Epay webhook ignored event trade_no=%s callback_type=%s trade_status=%s client_ip=%s verify_info=%q", verifyInfo.ServiceTradeNo, verifyInfo.Type, verifyInfo.TradeStatus, c.ClientIP(), common.GetJsonString(verifyInfo)))
	}
	if _, writeErr := c.Writer.Write([]byte("success")); writeErr != nil {
		logger.LogError(c.Request.Context(), common.LogText("Epay webhook failed to write response trade_no=%s client_ip=%s error=%q", verifyInfo.ServiceTradeNo, c.ClientIP(), writeErr.Error()))
	}
}

func RequestAmount(c *gin.Context) {
	var req AmountRequest
	err := c.ShouldBindJSON(&req)
	if err != nil {
		paymentError(c, common.NewMessage("Invalid parameters"))
		return
	}

	id := c.GetInt("id")
	amount, ok := checkTopUpAmount(c, id, req.Amount, topUpMinimum{usd: operation_setting.MinTopUp})
	if !ok {
		return
	}
	group, err := model.GetUserGroup(id, true)
	if err != nil {
		paymentError(c, common.NewMessage("Failed to get the user group"))
		return
	}
	payMoney, original, err := quoteEpayTopUp(amount, group)
	if err != nil {
		paymentError(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"message": "success", "data": epayMoney(payMoney), "original_amount": epayMoney(original)})
}

func GetUserTopUps(c *gin.Context) {
	userId := c.GetInt("id")
	pageInfo := common.GetPageQuery(c)
	keyword := c.Query("keyword")

	var (
		topups []*model.TopUp
		total  int64
		err    error
	)
	if keyword != "" {
		topups, total, err = model.SearchUserTopUps(userId, keyword, pageInfo)
	} else {
		topups, total, err = model.GetUserTopUps(userId, pageInfo)
	}
	if err != nil {
		common.ApiError(c, err)
		return
	}

	writeTopUpHistory(c, pageInfo, topups, total)
}

// GetAllTopUps lists top-ups across the platform for administrators.
func GetAllTopUps(c *gin.Context) {
	pageInfo := common.GetPageQuery(c)
	keyword := c.Query("keyword")

	var (
		topups []*model.TopUp
		total  int64
		err    error
	)
	if keyword != "" {
		topups, total, err = model.SearchAllTopUps(keyword, pageInfo)
	} else {
		topups, total, err = model.GetAllTopUps(pageInfo)
	}
	if err != nil {
		common.ApiError(c, err)
		return
	}

	writeTopUpHistory(c, pageInfo, topups, total)
}

func writeTopUpHistory(c *gin.Context, pageInfo *common.PageInfo, topups []*model.TopUp, total int64) {
	for _, top := range topups {
		top.Status = top.PaymentStatus()
	}
	pageInfo.SetTotal(int(total))
	pageInfo.SetItems(topups)
	common.ApiSuccess(c, pageInfo)
}

type AdminCompleteTopupRequest struct {
	TradeNo string `json:"trade_no"`
}

// AdminCompleteTopUp lets an administrator complete an order manually.
func AdminCompleteTopUp(c *gin.Context) {
	var req AdminCompleteTopupRequest
	if err := c.ShouldBindJSON(&req); err != nil || req.TradeNo == "" {
		common.ApiErrorT(c, "Invalid parameters")
		return
	}

	order := model.GetTopUpByTradeNo(req.TradeNo)
	if order == nil {
		common.ApiErrorT(c, "Top-up order does not exist")
		return
	}
	// Completing an order credits its owner, so an admin cannot complete their own.
	if !requireManageableUser(c, order.UserId) {
		return
	}

	// Lock the order to prevent concurrent manual completions.
	LockOrder(req.TradeNo)
	defer UnlockOrder(req.TradeNo)

	if err := model.ManualCompleteTopUp(req.TradeNo, c.ClientIP(), c.GetString(common.RequestIdKey)); err != nil {
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, nil)
}

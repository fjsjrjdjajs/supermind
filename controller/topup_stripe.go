package controller

import (
	"context"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/SuperMind/supermind/common"
	"github.com/SuperMind/supermind/logger"
	"github.com/SuperMind/supermind/model"
	"github.com/SuperMind/supermind/setting"
	"github.com/SuperMind/supermind/setting/operation_setting"

	"github.com/gin-gonic/gin"
	"github.com/shopspring/decimal"
	"github.com/stripe/stripe-go/v81"
	"github.com/stripe/stripe-go/v81/checkout/session"
	"github.com/stripe/stripe-go/v81/subscription"
	"github.com/stripe/stripe-go/v81/webhook"
	"github.com/thanhpk/randstr"
)

var stripeAdaptor = &StripeAdaptor{}

// StripePayRequest represents a payment request for Stripe checkout.
type StripePayRequest struct {
	// Amount is the quantity of units to purchase.
	Amount int64 `json:"amount"`
	// PaymentMethod specifies the payment method (e.g., "stripe").
	PaymentMethod string `json:"payment_method"`
	// SuccessURL is the optional custom URL to redirect after successful payment.
	// If empty, defaults to the server's console log page.
	SuccessURL string `json:"success_url,omitempty"`
	// CancelURL is the optional custom URL to redirect when payment is canceled.
	// If empty, defaults to the server's console topup page.
	CancelURL string `json:"cancel_url,omitempty"`
}

type StripeAdaptor struct {
}

func (*StripeAdaptor) RequestAmount(c *gin.Context, req *StripePayRequest) {
	if req.Amount < getStripeMinTopup() {
		paymentError(c, common.NewMessage("Top-up amount cannot be less than {{min}}", map[string]any{"min": getStripeMinTopup()}))
		return
	}
	if req.Amount > getStripeMaxTopup() {
		paymentError(c, common.NewMessage("Top-up amount cannot exceed {{max}}", map[string]any{"max": getStripeMaxTopup()}))
		return
	}
	units := getStripeUnits(req.Amount)
	id := c.GetInt("id")
	if rejectInvalidCreditedQuota(c, id, getStripeCreditedQuota(units)) {
		return
	}
	payMoney := getStripePayMoney(units)
	if payMoney <= 0.01 {
		paymentError(c, common.NewMessage("Payment amount is too low"))
		return
	}
	c.JSON(http.StatusOK, gin.H{"message": "success", "data": strconv.FormatFloat(payMoney, 'f', 2, 64)})
}

func (*StripeAdaptor) RequestPay(c *gin.Context, req *StripePayRequest) {
	if req.PaymentMethod != model.PaymentMethodStripe {
		paymentError(c, common.NewMessage("Unsupported payment channel"))
		return
	}
	if req.Amount < getStripeMinTopup() {
		common.ApiErrorStatus(c, http.StatusOK, common.NewMessage("Top-up amount cannot be less than {{min}}", map[string]any{"min": getStripeMinTopup()}), gin.H{"data": 10})
		return
	}
	if req.Amount > getStripeMaxTopup() {
		common.ApiErrorStatus(c, http.StatusOK, common.NewMessage("Top-up amount cannot exceed {{max}}", map[string]any{"max": getStripeMaxTopup()}), gin.H{"data": 10})
		return
	}
	units := getStripeUnits(req.Amount)
	if units <= 0 {
		common.ApiErrorStatus(c, http.StatusOK, common.NewMessage("Payment amount is too low"), gin.H{"data": 10})
		return
	}

	if req.SuccessURL != "" && common.ValidateRedirectURL(req.SuccessURL) != nil {
		common.ApiErrorStatus(c, http.StatusBadRequest, common.NewMessage("Payment success redirect URL is not in the trusted domain list"), gin.H{"data": ""})
		return
	}

	if req.CancelURL != "" && common.ValidateRedirectURL(req.CancelURL) != nil {
		common.ApiErrorStatus(c, http.StatusBadRequest, common.NewMessage("Payment cancel redirect URL is not in the trusted domain list"), gin.H{"data": ""})
		return
	}

	id := c.GetInt("id")
	user, err := model.GetUserById(id, false)
	if err != nil || user == nil {
		paymentError(c, common.NewMessage("User does not exist"))
		return
	}
	if rejectInvalidCreditedQuota(c, id, getStripeCreditedQuota(units)) {
		return
	}
	// The Checkout Session sells units of StripePriceId; the order records that charge.
	chargedMoney := getStripePayMoney(units)

	reference := fmt.Sprintf("supermind-ref-%d-%d-%s", user.Id, time.Now().UnixMilli(), randstr.String(4))
	referenceId := "ref_" + common.ReferenceDigest([]byte(reference))

	payLink, err := genStripeLink(referenceId, user.StripeCustomer, user.Email, units, req.SuccessURL, req.CancelURL)
	if err != nil {
		logger.LogError(c.Request.Context(), common.LogText("Stripe failed to create Checkout Session user_id=%d trade_no=%s amount=%d error=%q", id, referenceId, req.Amount, err.Error()))
		paymentError(c, common.NewMessage("Failed to start payment"))
		return
	}

	topUp := &model.TopUp{
		UserId:          id,
		Amount:          units,
		Money:           chargedMoney,
		TradeNo:         referenceId,
		PaymentMethod:   model.PaymentMethodStripe,
		PaymentProvider: model.PaymentProviderStripe,
		CreateTime:      time.Now().Unix(),
		Status:          common.TopUpStatusPending,
	}
	err = topUp.Insert()
	if err != nil {
		logger.LogError(c.Request.Context(), common.LogText("Stripe failed to create top-up order user_id=%d trade_no=%s amount=%d error=%q", id, referenceId, req.Amount, err.Error()))
		paymentError(c, common.NewMessage("Failed to create order"))
		return
	}
	logger.LogInfo(c.Request.Context(), common.LogText("Stripe top-up order created user_id=%d trade_no=%s amount=%d money=%.2f", id, referenceId, req.Amount, chargedMoney))
	c.JSON(http.StatusOK, gin.H{
		"message": "success",
		"data": gin.H{
			"pay_link": payLink,
		},
	})
}

func RequestStripeAmount(c *gin.Context) {
	var req StripePayRequest
	err := c.ShouldBindJSON(&req)
	if err != nil {
		paymentError(c, common.NewMessage("Invalid parameters"))
		return
	}
	stripeAdaptor.RequestAmount(c, &req)
}

func RequestStripePay(c *gin.Context) {
	var req StripePayRequest
	err := c.ShouldBindJSON(&req)
	if err != nil {
		paymentError(c, common.NewMessage("Invalid parameters"))
		return
	}
	stripeAdaptor.RequestPay(c, &req)
}

func StripeWebhook(c *gin.Context) {
	ctx := c.Request.Context()
	if !isStripeWebhookEnabled() {
		logger.LogWarn(ctx, common.LogText("Stripe webhook rejected reason=webhook_disabled path=%q client_ip=%s", c.Request.RequestURI, c.ClientIP()))
		c.AbortWithStatus(http.StatusForbidden)
		return
	}

	payload, err := io.ReadAll(c.Request.Body)
	if err != nil {
		logger.LogError(ctx, common.LogText("Stripe webhook failed to read request body path=%q client_ip=%s error=%q", c.Request.RequestURI, c.ClientIP(), err.Error()))
		c.AbortWithStatus(http.StatusServiceUnavailable)
		return
	}

	// The payload carries customer emails, addresses and metadata: log only its size here and
	// the event identifiers once the signature is verified.
	signature := c.GetHeader("Stripe-Signature")
	logger.LogInfo(ctx, common.LogText("Stripe webhook received request path=%q client_ip=%s body_bytes=%d", c.Request.RequestURI, c.ClientIP(), len(payload)))
	event, err := webhook.ConstructEventWithOptions(payload, signature, setting.StripeWebhookSecret, webhook.ConstructEventOptions{
		IgnoreAPIVersionMismatch: true,
	})

	if err != nil {
		logger.LogWarn(ctx, common.LogText("Stripe webhook signature verification failed path=%q client_ip=%s error=%q", c.Request.RequestURI, c.ClientIP(), err.Error()))
		c.AbortWithStatus(http.StatusBadRequest)
		return
	}

	callerIp := c.ClientIP()
	sessionId := ""
	if event.Data != nil {
		sessionId, _ = event.Data.Object["id"].(string)
	}
	logger.LogInfo(ctx, common.LogText("Stripe webhook signature verified event_id=%s event_type=%s session_id=%s client_ip=%s path=%q", event.ID, string(event.Type), sessionId, callerIp, c.Request.RequestURI))
	var processErr error
	switch event.Type {
	case stripe.EventTypeCheckoutSessionCompleted:
		processErr = sessionCompleted(ctx, event, callerIp)
	case stripe.EventTypeCheckoutSessionExpired:
		sessionExpired(ctx, event)
	case stripe.EventTypeCheckoutSessionAsyncPaymentSucceeded:
		processErr = sessionAsyncPaymentSucceeded(ctx, event, callerIp)
	case stripe.EventTypeCheckoutSessionAsyncPaymentFailed:
		sessionAsyncPaymentFailed(ctx, event, callerIp)
	default:
		logger.LogInfo(ctx, common.LogText("Stripe webhook ignored event event_type=%s client_ip=%s", string(event.Type), callerIp))
	}

	// A paid order that failed to settle must not be acknowledged, so Stripe retries the event.
	if processErr != nil {
		c.AbortWithStatus(http.StatusInternalServerError)
		return
	}
	c.Status(http.StatusOK)
}

func sessionCompleted(ctx context.Context, event stripe.Event, callerIp string) error {
	customerId := event.GetObjectValue("customer")
	referenceId := event.GetObjectValue("client_reference_id")
	status := event.GetObjectValue("status")
	if status != "complete" {
		logger.LogWarn(ctx, common.LogText("Stripe checkout.completed has unexpected status, ignored trade_no=%s status=%s client_ip=%s", referenceId, status, callerIp))
		return nil
	}

	paymentStatus := event.GetObjectValue("payment_status")
	if paymentStatus != "paid" {
		logger.LogInfo(ctx, common.LogText("Stripe Checkout payment not completed, waiting for async result trade_no=%s payment_status=%s client_ip=%s", referenceId, paymentStatus, callerIp))
		return nil
	}

	return fulfillOrder(ctx, event, referenceId, customerId, callerIp)
}

// sessionAsyncPaymentSucceeded handles delayed payment methods (bank transfer, SEPA, etc.)
// that confirm payment after the checkout session completes.
func sessionAsyncPaymentSucceeded(ctx context.Context, event stripe.Event, callerIp string) error {
	customerId := event.GetObjectValue("customer")
	referenceId := event.GetObjectValue("client_reference_id")
	logger.LogInfo(ctx, common.LogText("Stripe async payment succeeded trade_no=%s client_ip=%s", referenceId, callerIp))

	return fulfillOrder(ctx, event, referenceId, customerId, callerIp)
}

// sessionAsyncPaymentFailed marks orders as failed when delayed payment methods
// ultimately fail (e.g. bank transfer not received, SEPA rejected).
func sessionAsyncPaymentFailed(ctx context.Context, event stripe.Event, callerIp string) {
	referenceId := event.GetObjectValue("client_reference_id")
	logger.LogWarn(ctx, common.LogText("Stripe async payment failed trade_no=%s client_ip=%s", referenceId, callerIp))

	if len(referenceId) == 0 {
		logger.LogWarn(ctx, common.LogText("Stripe async payment failed event missing order number client_ip=%s", callerIp))
		return
	}
	// Only the session the gateway created for the order may fail it. Another session naming the order
	// must not end it while the order's own payment may still arrive; an unpaid order stays pending.
	if !stripeEventBindsOrder(event, referenceId) {
		logger.LogWarn(ctx, common.LogText("Stripe async payment failed event ignored: session was not created for this order trade_no=%s client_ip=%s", referenceId, callerIp))
		return
	}

	LockOrder(referenceId)
	defer UnlockOrder(referenceId)

	// The status changes under the order's row lock, and only from pending: LockOrder holds one
	// process only, so a success fulfilled on another node in the meantime must not be overwritten.
	err := model.UpdatePendingTopUpStatus(referenceId, model.PaymentProviderStripe, common.TopUpStatusFailed)
	switch {
	case errors.Is(err, model.ErrTopUpNotFound):
		logger.LogWarn(ctx, common.LogText("Stripe async payment failed but local order not found trade_no=%s client_ip=%s", referenceId, callerIp))
		return
	case errors.Is(err, model.ErrPaymentMethodMismatch):
		logger.LogWarn(ctx, common.LogText("Stripe async payment failed but order payment gateway mismatch trade_no=%s client_ip=%s", referenceId, callerIp))
		return
	case errors.Is(err, model.ErrTopUpStatusInvalid):
		logger.LogInfo(ctx, common.LogText("Stripe async payment failed but order not pending, ignored trade_no=%s client_ip=%s", referenceId, callerIp))
		return
	case err != nil:
		logger.LogError(ctx, common.LogText("Stripe failed to mark top-up order as failed trade_no=%s client_ip=%s error=%q", referenceId, callerIp, err.Error()))
		return
	}
	logger.LogInfo(ctx, common.LogText("Stripe top-up order marked as failed trade_no=%s client_ip=%s", referenceId, callerIp))
}

// stripeOrderMetadataKey names the Checkout Session metadata entry that binds a session to the
// local order. Customers can set client_reference_id on Payment Links, Pricing Tables and Buy
// Buttons, but only the server API can set session metadata.
const stripeOrderMetadataKey = "trade_no"

// stripeEventBindsOrder reports whether the event's Checkout Session carries the server-set
// metadata naming tradeNo, which only the session the gateway created for that order has.
func stripeEventBindsOrder(event stripe.Event, tradeNo string) bool {
	if event.Data == nil || tradeNo == "" {
		return false
	}
	// Read metadata directly: GetObjectValue panics when an intermediate key is null.
	metadata, _ := event.Data.Object["metadata"].(map[string]any)
	boundTradeNo, _ := metadata[stripeOrderMetadataKey].(string)
	return boundTradeNo == tradeNo
}

// stripeOrderPurchase is what a Checkout Session must sell to pay for a local order: the line item
// the gateway itself puts on the session it creates for that order.
type stripeOrderPurchase struct {
	mode          stripe.CheckoutSessionMode
	priceId       string
	quantity      int64
	allowDiscount bool
}

// pendingStripeOrderPurchase returns what the pending Stripe order tradeNo sells. found is false when
// no pending Stripe top-up or subscription order has that number.
func pendingStripeOrderPurchase(tradeNo string) (purchase stripeOrderPurchase, found bool, err error) {
	order, err := model.FindSubscriptionOrderByTradeNo(tradeNo)
	if err != nil {
		return stripeOrderPurchase{}, false, err
	}
	if order != nil {
		if order.PaymentProvider != model.PaymentProviderStripe || order.Status != common.TopUpStatusPending {
			return stripeOrderPurchase{}, false, nil
		}
		plan, err := model.GetSubscriptionPlanById(order.PlanId)
		if err != nil {
			return stripeOrderPurchase{}, false, err
		}
		// genStripeSubscriptionLink sells one unit of the plan price and offers no promotion codes.
		return stripeOrderPurchase{mode: stripe.CheckoutSessionModeSubscription, priceId: plan.StripePriceId, quantity: 1}, true, nil
	}
	topUp, err := model.FindTopUpByTradeNo(tradeNo)
	if err != nil {
		return stripeOrderPurchase{}, false, err
	}
	if topUp == nil || topUp.PaymentProvider != model.PaymentProviderStripe || topUp.Status != common.TopUpStatusPending {
		return stripeOrderPurchase{}, false, nil
	}
	// genStripeLink sells the top-up amount as the quantity of the configured price.
	return stripeOrderPurchase{
		mode:          stripe.CheckoutSessionModePayment,
		priceId:       setting.StripePriceId,
		quantity:      topUp.Amount,
		allowDiscount: setting.StripePromotionCodesEnabled,
	}, true, nil
}

// failedCheck returns the name of the first check by which the Checkout Session s, as Stripe returns
// it with its line items, fails to pay for the order tradeNo, or "" when it pays for the order. A session
// that carries the order binding was created by the gateway for the order, so its line items are not
// compared with the current price settings.
func (purchase stripeOrderPurchase) failedCheck(s *stripe.CheckoutSession, tradeNo string) string {
	switch {
	case s.ClientReferenceID != tradeNo:
		return "client_reference_id"
	case s.Status != stripe.CheckoutSessionStatusComplete:
		return "status"
	case s.PaymentStatus != stripe.CheckoutSessionPaymentStatusPaid:
		return "payment_status"
	case s.Mode != purchase.mode:
		return "mode"
	case s.Metadata[stripeOrderMetadataKey] == tradeNo:
		return ""
	case s.LineItems == nil || s.LineItems.HasMore || len(s.LineItems.Data) != 1:
		return "line_items"
	}
	item := s.LineItems.Data[0]
	switch {
	case purchase.priceId == "" || item.Price == nil || item.Price.ID != purchase.priceId:
		return "price"
	case purchase.quantity <= 0 || item.Quantity != purchase.quantity:
		return "quantity"
	case item.Currency != s.Currency || item.AmountSubtotal != s.AmountSubtotal:
		return "amount"
	case !purchase.allowDiscount && (len(s.Discounts) > 0 || item.AmountDiscount != 0 ||
		(s.TotalDetails != nil && s.TotalDetails.AmountDiscount != 0)):
		return "discount"
	}
	return ""
}

// verifyStripeCheckoutSession reads the Checkout Session sessionId back from Stripe and checks that it
// pays for the pending Stripe order tradeNo. It returns the name of the first failed check, or "" when
// the session pays for the order. err is set only when the order or the session could not be read, so
// the caller can retry instead of guessing.
func verifyStripeCheckoutSession(tradeNo string, sessionId string) (failedCheck string, subscriptionId string, err error) {
	purchase, found, err := pendingStripeOrderPurchase(tradeNo)
	if err != nil {
		return "", "", err
	}
	if !found {
		return "pending_order", "", nil
	}
	if sessionId == "" {
		return "session_id", "", nil
	}
	params := &stripe.CheckoutSessionParams{}
	params.AddExpand("line_items")
	client := session.Client{B: stripe.GetBackend(stripe.APIBackend), Key: setting.StripeApiSecret}
	checkoutSession, err := client.Get(sessionId, params)
	if err != nil {
		return "", "", err
	}
	if checkoutSession.Subscription != nil {
		subscriptionId = checkoutSession.Subscription.ID
	}
	return purchase.failedCheck(checkoutSession, tradeNo), subscriptionId, nil
}

// stopStripeSubscriptionRenewal makes the Stripe subscription that a plan checkout created end
// with the period it paid for. A plan purchase grants one plan period and the gateway does not
// settle renewal invoices, so Stripe must not charge the customer again.
func stopStripeSubscriptionRenewal(subscriptionId string) error {
	if subscriptionId == "" {
		return nil
	}
	client := subscription.Client{B: stripe.GetBackend(stripe.APIBackend), Key: setting.StripeApiSecret}
	_, err := client.Update(subscriptionId, &stripe.SubscriptionParams{CancelAtPeriodEnd: stripe.Bool(true)})
	return err
}

// fulfillOrder is the shared logic for crediting quota after payment is confirmed.
// It returns an error only when a paid order could not be settled and Stripe should retry the event.
func fulfillOrder(ctx context.Context, event stripe.Event, referenceId string, customerId string, callerIp string) error {
	if len(referenceId) == 0 {
		logger.LogWarn(ctx, common.LogText("Stripe order completion missing order number client_ip=%s", callerIp))
		return nil
	}

	LockOrder(referenceId)
	defer UnlockOrder(referenceId)
	subscriptionId := event.GetObjectValue("subscription")
	if !stripeEventBindsOrder(event, referenceId) {
		// Orders created before sessions carried the binding, and Payment Links or Pricing Tables
		// that let the customer choose client_reference_id, reach here. Such a session pays for the
		// order only if Stripe confirms it sold exactly what the gateway sells for the order.
		sessionId := ""
		if event.Data != nil {
			sessionId, _ = event.Data.Object["id"].(string)
		}
		failedCheck, verifiedSubscriptionId, err := verifyStripeCheckoutSession(referenceId, sessionId)
		if err != nil {
			logger.LogError(ctx, common.LogText("Stripe order completion could not verify the session, Stripe will retry trade_no=%s session_id=%s event_type=%s client_ip=%s error=%q", referenceId, sessionId, string(event.Type), callerIp, err.Error()))
			return err
		}
		if failedCheck != "" {
			logger.LogWarn(ctx, common.LogText("Stripe order completion rejected: session does not pay for this order trade_no=%s session_id=%s failed_check=%s event_type=%s client_ip=%s", referenceId, sessionId, failedCheck, string(event.Type), callerIp))
			return nil
		}
		logger.LogInfo(ctx, common.LogText("Stripe session without order binding verified with Stripe trade_no=%s session_id=%s event_type=%s client_ip=%s", referenceId, sessionId, string(event.Type), callerIp))
		// Whoever paid this session need not own the order, so their Stripe customer is not linked to it.
		customerId = ""
		subscriptionId = verifiedSubscriptionId
	}
	// Renewal goes off before the order settles: a settled order is no longer pending, so a retry
	// of this event could not reach a renewal that failed to turn off after it.
	if err := stopStripeSubscriptionRenewal(subscriptionId); err != nil {
		logger.LogError(ctx, common.LogText("Stripe subscription renewal could not be turned off, Stripe will retry trade_no=%s subscription_id=%s event_type=%s client_ip=%s error=%q", referenceId, subscriptionId, string(event.Type), callerIp, err.Error()))
		return err
	}
	return settleStripeOrder(ctx, referenceId, customerId, map[string]string{
		"customer":     customerId,
		"amount_total": event.GetObjectValue("amount_total"),
		"currency":     strings.ToUpper(event.GetObjectValue("currency")),
		"event_type":   string(event.Type),
	}, callerIp)
}

// settleStripeOrder credits the Stripe top-up or subscription order tradeNo once its payment is
// verified. The caller holds the order lock. It returns an error only when a paid order could not be
// settled and should be retried; an order that is no longer pending is left unchanged.
func settleStripeOrder(ctx context.Context, tradeNo string, customerId string, payload map[string]string, callerIp string) error {
	eventType := payload["event_type"]
	err := model.CompleteSubscriptionOrder(tradeNo, common.GetJsonString(payload), model.PaymentProviderStripe, "")
	if err == nil {
		logger.LogInfo(ctx, common.LogText("Stripe subscription order processed trade_no=%s event_type=%s client_ip=%s", tradeNo, eventType, callerIp))
		return nil
	}
	if errors.Is(err, model.ErrPaymentMethodMismatch) || errors.Is(err, model.ErrSubscriptionOrderStatusInvalid) {
		logger.LogWarn(ctx, common.LogText("Stripe subscription order ignored trade_no=%s event_type=%s client_ip=%s error=%q", tradeNo, eventType, callerIp, err.Error()))
		return nil
	}
	if !errors.Is(err, model.ErrSubscriptionOrderNotFound) {
		logger.LogError(ctx, common.LogText("Stripe subscription order processing failed trade_no=%s event_type=%s client_ip=%s error=%q", tradeNo, eventType, callerIp, err.Error()))
		return err
	}

	topUp, err := model.FindTopUpByTradeNo(tradeNo)
	if err != nil {
		logger.LogError(ctx, common.LogText("Stripe top-up order lookup failed, Stripe will retry trade_no=%s event_type=%s client_ip=%s error=%q", tradeNo, eventType, callerIp, err.Error()))
		return err
	}
	if topUp == nil {
		logger.LogWarn(ctx, common.LogText("Stripe top-up order not found trade_no=%s event_type=%s client_ip=%s", tradeNo, eventType, callerIp))
		return nil
	}
	if topUp.PaymentProvider != model.PaymentProviderStripe || topUp.Status != common.TopUpStatusPending {
		logger.LogInfo(ctx, common.LogText("Stripe top-up order not pending for Stripe, ignored trade_no=%s status=%s payment_provider=%s client_ip=%s", tradeNo, topUp.Status, topUp.PaymentProvider, callerIp))
		return nil
	}

	if err := model.Recharge(tradeNo, customerId, callerIp); err != nil {
		logger.LogError(ctx, common.LogText("Stripe top-up processing failed trade_no=%s event_type=%s client_ip=%s error=%q", tradeNo, eventType, callerIp, err.Error()))
		return err
	}

	total, _ := strconv.ParseFloat(payload["amount_total"], 64)
	logger.LogInfo(ctx, common.LogText("Stripe top-up succeeded trade_no=%s amount_total=%.2f currency=%s event_type=%s client_ip=%s", tradeNo, total/100, payload["currency"], eventType, callerIp))
	return nil
}

type AdminVerifyStripePaymentRequest struct {
	TradeNo   string `json:"trade_no"`
	SessionId string `json:"session_id"`
}

// AdminVerifyStripePayment settles a pending Stripe order from a Checkout Session an administrator
// names, read back from Stripe and verified like a webhook session without the order binding. It
// recovers payments whose webhook was acknowledged without crediting the order. Stripe cannot list
// sessions by client_reference_id, so the administrator copies the session id from the Stripe Dashboard.
func AdminVerifyStripePayment(c *gin.Context) {
	var req AdminVerifyStripePaymentRequest
	if err := c.ShouldBindJSON(&req); err != nil || req.TradeNo == "" || !strings.HasPrefix(req.SessionId, "cs_") {
		common.ApiErrorT(c, "Invalid parameters")
		return
	}
	ownerId := 0
	if order := model.GetSubscriptionOrderByTradeNo(req.TradeNo); order != nil {
		ownerId = order.UserId
	} else if topUp := model.GetTopUpByTradeNo(req.TradeNo); topUp != nil {
		ownerId = topUp.UserId
	}
	if ownerId == 0 {
		common.ApiErrorT(c, "Order does not exist")
		return
	}
	// Completing an order credits its owner, so the role hierarchy of AdminCompleteTopUp applies.
	if !requireManageableUser(c, ownerId) {
		return
	}

	ctx := c.Request.Context()
	LockOrder(req.TradeNo)
	defer UnlockOrder(req.TradeNo)
	failedCheck, subscriptionId, err := verifyStripeCheckoutSession(req.TradeNo, req.SessionId)
	if err != nil {
		logger.LogError(ctx, common.LogText("Stripe payment verification by administrator could not read the session trade_no=%s session_id=%s admin_id=%d error=%q", req.TradeNo, req.SessionId, c.GetInt("id"), err.Error()))
		common.ApiErrorT(c, "Failed to verify the payment with Stripe")
		return
	}
	if failedCheck == "pending_order" {
		common.ApiErrorT(c, "Order is not a pending Stripe order")
		return
	}
	if failedCheck != "" {
		logger.LogWarn(ctx, common.LogText("Stripe payment verification by administrator rejected the session trade_no=%s session_id=%s failed_check=%s admin_id=%d", req.TradeNo, req.SessionId, failedCheck, c.GetInt("id")))
		common.ApiErrorT(c, "The Checkout Session does not pay for this order ({{check}})", map[string]any{"check": failedCheck})
		return
	}
	payload := map[string]string{"session_id": req.SessionId, "event_type": "admin_verification"}
	if err := stopStripeSubscriptionRenewal(subscriptionId); err != nil {
		logger.LogError(ctx, common.LogText("Stripe subscription renewal could not be turned off during administrator verification trade_no=%s subscription_id=%s admin_id=%d error=%q", req.TradeNo, subscriptionId, c.GetInt("id"), err.Error()))
		common.ApiErrorT(c, "Failed to verify the payment with Stripe")
		return
	}
	if err := settleStripeOrder(ctx, req.TradeNo, "", payload, c.ClientIP()); err != nil {
		common.ApiErrorT(c, "Failed to complete order")
		return
	}
	logger.LogInfo(ctx, common.LogText("Stripe payment verified by administrator trade_no=%s session_id=%s admin_id=%d", req.TradeNo, req.SessionId, c.GetInt("id")))
	common.ApiSuccess(c, nil)
}

func sessionExpired(ctx context.Context, event stripe.Event) {
	referenceId := event.GetObjectValue("client_reference_id")
	status := event.GetObjectValue("status")
	if status != "expired" {
		logger.LogWarn(ctx, common.LogText("Stripe checkout.expired has unexpected status, ignored trade_no=%s status=%s", referenceId, status))
		return
	}

	if len(referenceId) == 0 {
		logger.LogWarn(ctx, common.LogText("Stripe checkout.expired missing order number"))
		return
	}
	// As in sessionAsyncPaymentFailed, only the order's own session may expire it.
	if !stripeEventBindsOrder(event, referenceId) {
		logger.LogWarn(ctx, common.LogText("Stripe checkout.expired ignored: session was not created for this order trade_no=%s", referenceId))
		return
	}

	// Subscription order expiration
	LockOrder(referenceId)
	defer UnlockOrder(referenceId)
	if err := model.ExpireSubscriptionOrder(referenceId, model.PaymentProviderStripe); err == nil {
		logger.LogInfo(ctx, common.LogText("Stripe subscription order expired trade_no=%s", referenceId))
		return
	} else if err != nil && !errors.Is(err, model.ErrSubscriptionOrderNotFound) {
		logger.LogError(ctx, common.LogText("Stripe subscription order expiry processing failed trade_no=%s error=%q", referenceId, err.Error()))
		return
	}

	err := model.UpdatePendingTopUpStatus(referenceId, model.PaymentProviderStripe, common.TopUpStatusExpired)
	if errors.Is(err, model.ErrTopUpNotFound) {
		logger.LogWarn(ctx, common.LogText("Stripe top-up order not found, cannot mark as expired trade_no=%s", referenceId))
		return
	}
	if err != nil {
		logger.LogError(ctx, common.LogText("Stripe top-up order expiry processing failed trade_no=%s error=%q", referenceId, err.Error()))
		return
	}

	logger.LogInfo(ctx, common.LogText("Stripe top-up order expired trade_no=%s", referenceId))
}

// genStripeLink generates a Stripe Checkout session URL for payment.
// It creates a new checkout session with the specified parameters and returns the payment URL.
//
// Parameters:
//   - referenceId: unique reference identifier for the transaction
//   - customerId: existing Stripe customer ID (empty string if new customer)
//   - email: customer email address for new customer creation
//   - amount: quantity of units to purchase
//   - successURL: custom URL to redirect after successful payment (empty for default)
//   - cancelURL: custom URL to redirect when payment is canceled (empty for default)
//
// Returns the checkout session URL or an error if the session creation fails.
func genStripeLink(referenceId string, customerId string, email string, amount int64, successURL string, cancelURL string) (string, error) {
	if !strings.HasPrefix(setting.StripeApiSecret, "sk_") && !strings.HasPrefix(setting.StripeApiSecret, "rk_") {
		return "", errors.New("invalid Stripe API key")
	}

	stripe.Key = setting.StripeApiSecret

	// Use custom URLs if provided, otherwise use defaults
	if successURL == "" {
		successURL = paymentReturnPath("/usage-logs")
	}
	if cancelURL == "" {
		cancelURL = paymentReturnPath("/wallet")
	}

	params := &stripe.CheckoutSessionParams{
		ClientReferenceID: stripe.String(referenceId),
		Metadata:          map[string]string{stripeOrderMetadataKey: referenceId},
		SuccessURL:        stripe.String(successURL),
		CancelURL:         stripe.String(cancelURL),
		LineItems: []*stripe.CheckoutSessionLineItemParams{
			{
				Price:    stripe.String(setting.StripePriceId),
				Quantity: stripe.Int64(amount),
			},
		},
		Mode:                stripe.String(string(stripe.CheckoutSessionModePayment)),
		AllowPromotionCodes: stripe.Bool(setting.StripePromotionCodesEnabled),
	}

	if customerId == "" {
		if email != "" {
			params.CustomerEmail = stripe.String(email)
		}

		params.CustomerCreation = stripe.String(string(stripe.CheckoutSessionCustomerCreationAlways))
	} else {
		params.Customer = stripe.String(customerId)
	}

	result, err := session.New(params)
	if err != nil {
		return "", err
	}

	return result.URL, nil
}

// getStripeCreditedQuota is the quota a Stripe top-up of amount units credits. The Checkout Session
// sells amount units of the fixed StripePriceId, so neither the top-up group ratio nor an amount
// discount reaches Stripe, and neither may change the credit.
func getStripeCreditedQuota(amount int64) decimal.Decimal {
	return decimal.NewFromInt(amount).Mul(decimal.NewFromFloat(common.QuotaPerUnit))
}

// getStripePayMoney is what Stripe charges for units of StripePriceId: StripeUnitPrice per unit,
// without the group ratio or amount discount the Checkout Session does not apply.
func getStripePayMoney(units int64) float64 {
	// Using float64 for monetary calculations is acceptable here due to the small amounts involved
	return float64(units) * setting.StripeUnitPrice
}

// getStripeUnits converts a requested amount to the whole units of StripePriceId the Checkout
// Session sells, the order stores in Amount and the top-up credits. TOKENS-display clients send a
// token count; the part below one unit is neither sold nor credited, as with Epay.
func getStripeUnits(amount int64) int64 {
	if operation_setting.GetQuotaDisplayType() != operation_setting.QuotaDisplayTypeTokens {
		return amount
	}
	return decimal.NewFromInt(amount).Div(decimal.NewFromFloat(common.QuotaPerUnit)).IntPart()
}

// stripeMaxUnits is the largest number of units one Stripe top-up sells.
const stripeMaxUnits = 10000

// getStripeMaxTopup is the largest requested amount, in the client's display unit.
func getStripeMaxTopup() int64 {
	if operation_setting.GetQuotaDisplayType() == operation_setting.QuotaDisplayTypeTokens {
		// Any token count that still converts to stripeMaxUnits whole units.
		return decimal.NewFromInt(stripeMaxUnits+1).Mul(decimal.NewFromFloat(common.QuotaPerUnit)).Ceil().IntPart() - 1
	}
	return stripeMaxUnits
}

func getStripeMinTopup() int64 {
	minTopup := setting.StripeMinTopUp
	if operation_setting.GetQuotaDisplayType() == operation_setting.QuotaDisplayTypeTokens {
		minTopup = minTopup * int(common.QuotaPerUnit)
	}
	return int64(minTopup)
}

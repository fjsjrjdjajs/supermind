package controller

import (
	"bytes"
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"github.com/SuperMind/supermind/common"
	"github.com/SuperMind/supermind/logger"
	"github.com/SuperMind/supermind/model"
	"github.com/SuperMind/supermind/setting"
	"io"
	"net/http"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/shopspring/decimal"
	"github.com/thanhpk/randstr"
)

const CreemSignatureHeader = "creem-signature"

var creemAdaptor = &CreemAdaptor{}

// Generate an HMAC-SHA256 signature.
func generateCreemSignature(payload string, secret string) string {
	h := hmac.New(sha256.New, []byte(secret))
	h.Write([]byte(payload))
	return hex.EncodeToString(h.Sum(nil))
}

// Verify the Creem webhook signature.
func verifyCreemSignature(payload string, signature string, secret string) bool {
	if secret == "" {
		logger.LogWarn(context.Background(), common.LogText("Creem webhook secret is not configured test_mode=%t body_size=%d", setting.CreemTestMode, len(payload)))
		if setting.CreemTestMode {
			logger.LogInfo(context.Background(), common.LogText("Creem webhook signature check skipped reason=test_mode body_size=%d", len(payload)))
			return true
		}
		return false
	}

	expectedSignature := generateCreemSignature(payload, secret)
	return hmac.Equal([]byte(signature), []byte(expectedSignature))
}

type CreemPayRequest struct {
	ProductId     string `json:"product_id"`
	PaymentMethod string `json:"payment_method"`
}

type CreemProduct struct {
	ProductId string  `json:"productId"`
	Name      string  `json:"name"`
	Price     float64 `json:"price"`
	Currency  string  `json:"currency"`
	Quota     int64   `json:"quota"`
}

type CreemAdaptor struct {
}

func (*CreemAdaptor) RequestPay(c *gin.Context, req *CreemPayRequest) {
	if req.PaymentMethod != model.PaymentMethodCreem {
		paymentError(c, common.NewMessage("Unsupported payment channel"))
		return
	}

	if req.ProductId == "" {
		paymentError(c, common.NewMessage("Please select a product"))
		return
	}

	// Parse the product list.
	var products []CreemProduct
	err := common.UnmarshalJsonStr(setting.CreemProducts, &products)
	if err != nil {
		logger.LogError(c.Request.Context(), common.LogText("Creem failed to parse product config user_id=%d error=%q", c.GetInt("id"), err.Error()))
		paymentError(c, common.NewMessage("Product configuration error"))
		return
	}

	// Find the requested product.
	var selectedProduct *CreemProduct
	for _, product := range products {
		if product.ProductId == req.ProductId {
			selectedProduct = &product
			break
		}
	}

	if selectedProduct == nil {
		paymentError(c, common.NewMessage("Product does not exist"))
		return
	}

	id := c.GetInt("id")
	if rejectInvalidCreditedQuota(c, id, decimal.NewFromInt(selectedProduct.Quota)) {
		return
	}

	user, err := model.GetUserById(id, false)
	if err != nil || user == nil {
		paymentError(c, common.NewMessage("User does not exist"))
		return
	}

	// Generate a unique order reference.
	reference := fmt.Sprintf("creem-api-ref-%d-%d-%s", user.Id, time.Now().UnixMilli(), randstr.String(4))
	referenceId := "ref_" + common.ReferenceDigest([]byte(reference))

	// Create the order using the product's configured price and top-up quota.
	topUp := &model.TopUp{
		UserId:          id,
		Amount:          selectedProduct.Quota, // Quota to credit
		Money:           selectedProduct.Price, // Amount to pay
		TradeNo:         referenceId,
		PaymentMethod:   model.PaymentMethodCreem,
		PaymentProvider: model.PaymentProviderCreem,
		PaymentCurrency: model.PaymentCurrencyCode(selectedProduct.Currency),
		CreateTime:      time.Now().Unix(),
		Status:          common.TopUpStatusPending,
	}
	err = topUp.Insert()
	if err != nil {
		logger.LogError(c.Request.Context(), common.LogText("Creem failed to create top-up order user_id=%d trade_no=%s product_id=%s error=%q", id, referenceId, selectedProduct.ProductId, err.Error()))
		paymentError(c, common.NewMessage("Failed to create order"))
		return
	}

	// Create a checkout link with the user's email address.
	checkoutUrl, err := genCreemLink(c.Request.Context(), referenceId, selectedProduct, user.Email, user.Username)
	if err != nil {
		logger.LogError(c.Request.Context(), common.LogText("Creem failed to create payment link user_id=%d trade_no=%s product_id=%s error=%q", id, referenceId, selectedProduct.ProductId, err.Error()))
		paymentError(c, common.NewMessage("Failed to start payment"))
		return
	}

	logger.LogInfo(c.Request.Context(), common.LogText("Creem top-up order created user_id=%d trade_no=%s product_id=%s product_name=%q quota=%d money=%.2f", id, referenceId, selectedProduct.ProductId, selectedProduct.Name, selectedProduct.Quota, selectedProduct.Price))

	c.JSON(http.StatusOK, gin.H{
		"message": "success",
		"data": gin.H{
			"checkout_url": checkoutUrl,
			"order_id":     referenceId,
		},
	})
}

func RequestCreemPay(c *gin.Context) {
	var req CreemPayRequest

	// Read the body for logging and keep the original bytes for later use.
	bodyBytes, err := io.ReadAll(c.Request.Body)
	if err != nil {
		logger.LogError(c.Request.Context(), common.LogText("Creem failed to read payment request error=%q", err.Error()))
		c.JSON(http.StatusOK, gin.H{"message": "error", "data": "read query error"})
		return
	}

	logger.LogInfo(c.Request.Context(), common.LogText("Creem payment request received user_id=%d body_bytes=%d", c.GetInt("id"), len(bodyBytes)))

	// Restore the body for ShouldBindJSON.
	c.Request.Body = io.NopCloser(bytes.NewReader(bodyBytes))

	err = c.ShouldBindJSON(&req)
	if err != nil {
		paymentError(c, common.NewMessage("Invalid parameters"))
		return
	}
	creemAdaptor.RequestPay(c, &req)
}

// This structure matches the current Creem webhook payload.
type CreemWebhookEvent struct {
	Id        string `json:"id"`
	EventType string `json:"eventType"`
	CreatedAt int64  `json:"created_at"`
	Object    struct {
		Id        string `json:"id"`
		Object    string `json:"object"`
		RequestId string `json:"request_id"`
		Order     struct {
			Object      string `json:"object"`
			Id          string `json:"id"`
			Customer    string `json:"customer"`
			Product     string `json:"product"`
			Amount      int    `json:"amount"`
			Currency    string `json:"currency"`
			SubTotal    int    `json:"sub_total"`
			TaxAmount   int    `json:"tax_amount"`
			AmountDue   int    `json:"amount_due"`
			AmountPaid  int    `json:"amount_paid"`
			Status      string `json:"status"`
			Type        string `json:"type"`
			Transaction string `json:"transaction"`
			CreatedAt   string `json:"created_at"`
			UpdatedAt   string `json:"updated_at"`
			Mode        string `json:"mode"`
		} `json:"order"`
		Product struct {
			Id                string  `json:"id"`
			Object            string  `json:"object"`
			Name              string  `json:"name"`
			Description       string  `json:"description"`
			Price             int     `json:"price"`
			Currency          string  `json:"currency"`
			BillingType       string  `json:"billing_type"`
			BillingPeriod     string  `json:"billing_period"`
			Status            string  `json:"status"`
			TaxMode           string  `json:"tax_mode"`
			TaxCategory       string  `json:"tax_category"`
			DefaultSuccessUrl *string `json:"default_success_url"`
			CreatedAt         string  `json:"created_at"`
			UpdatedAt         string  `json:"updated_at"`
			Mode              string  `json:"mode"`
		} `json:"product"`
		Units    int `json:"units"`
		Customer struct {
			Id        string `json:"id"`
			Object    string `json:"object"`
			Email     string `json:"email"`
			Name      string `json:"name"`
			Country   string `json:"country"`
			CreatedAt string `json:"created_at"`
			UpdatedAt string `json:"updated_at"`
			Mode      string `json:"mode"`
		} `json:"customer"`
		Status   string            `json:"status"`
		Metadata map[string]string `json:"metadata"`
		Mode     string            `json:"mode"`
	} `json:"object"`
}

func CreemWebhook(c *gin.Context) {
	if !isCreemWebhookEnabled() {
		logger.LogWarn(c.Request.Context(), common.LogText("Creem webhook rejected reason=webhook_disabled path=%q client_ip=%s", c.Request.RequestURI, c.ClientIP()))
		c.AbortWithStatus(http.StatusForbidden)
		return
	}

	// Read the body for logging and keep the original bytes for later use.
	bodyBytes, err := io.ReadAll(c.Request.Body)
	if err != nil {
		logger.LogError(c.Request.Context(), common.LogText("Creem webhook failed to read request body path=%q client_ip=%s error=%q", c.Request.RequestURI, c.ClientIP(), err.Error()))
		c.AbortWithStatus(http.StatusBadRequest)
		return
	}

	// Read the signature header.
	signature := c.GetHeader(CreemSignatureHeader)
	logger.LogInfo(c.Request.Context(), common.LogText("Creem webhook received request path=%q client_ip=%s body_size=%d", c.Request.RequestURI, c.ClientIP(), len(bodyBytes)))
	if signature == "" {
		logger.LogWarn(c.Request.Context(), common.LogText("Creem webhook missing signature path=%q client_ip=%s body_size=%d", c.Request.RequestURI, c.ClientIP(), len(bodyBytes)))
		c.AbortWithStatus(http.StatusUnauthorized)
		return
	}

	// Verify the signature.
	if !verifyCreemSignature(string(bodyBytes), signature, setting.CreemWebhookSecret) {
		logger.LogWarn(c.Request.Context(), common.LogText("Creem webhook signature verification failed path=%q client_ip=%s body_size=%d", c.Request.RequestURI, c.ClientIP(), len(bodyBytes)))
		c.AbortWithStatus(http.StatusUnauthorized)
		return
	}

	logger.LogInfo(c.Request.Context(), common.LogText("Creem webhook signature verified path=%q client_ip=%s", c.Request.RequestURI, c.ClientIP()))

	// Restore the body for ShouldBindJSON.
	c.Request.Body = io.NopCloser(bytes.NewReader(bodyBytes))

	// Decode the current webhook format.
	var webhookEvent CreemWebhookEvent
	if err := c.ShouldBindJSON(&webhookEvent); err != nil {
		logger.LogError(c.Request.Context(), common.LogText("Creem webhook failed to parse path=%q client_ip=%s error=%q body_size=%d", c.Request.RequestURI, c.ClientIP(), err.Error(), len(bodyBytes)))
		c.AbortWithStatus(http.StatusBadRequest)
		return
	}

	logger.LogInfo(c.Request.Context(), common.LogText("Creem webhook parsed event_type=%s event_id=%s request_id=%s order_id=%s order_status=%s", webhookEvent.EventType, webhookEvent.Id, webhookEvent.Object.RequestId, webhookEvent.Object.Order.Id, webhookEvent.Object.Order.Status))

	// Dispatch by event type.
	switch webhookEvent.EventType {
	case "checkout.completed":
		handleCheckoutCompleted(c, &webhookEvent)
	default:
		logger.LogInfo(c.Request.Context(), common.LogText("Creem webhook ignored event event_type=%s event_id=%s", webhookEvent.EventType, webhookEvent.Id))
		c.Status(http.StatusOK)
	}
}

// creemOrderMetadataKey names the checkout metadata entry that binds a Creem checkout to the local
// order and product. Customers can append request parameters and metadata to Creem payment links,
// so request_id alone does not prove the checkout was created for the order; the binding value is
// an HMAC keyed by the Creem API key, which only the server can compute.
const creemOrderMetadataKey = "order_binding"

// creemOrderBinding is the metadata value a checkout created for tradeNo and productId carries.
func creemOrderBinding(tradeNo string, productId string) string {
	return common.GenerateHMACWithKey([]byte(setting.CreemApiKey), "creem-order\n"+tradeNo+"\n"+productId)
}

// creemProductPaysForTopUp reports whether productId is, in the current product settings, a product
// whose quota and price are the top-up's, so that a paid checkout for it buys exactly what the order
// sells, whoever created the checkout.
func creemProductPaysForTopUp(topUp *model.TopUp, productId string) (bool, error) {
	var products []CreemProduct
	if err := common.UnmarshalJsonStr(setting.CreemProducts, &products); err != nil {
		return false, err
	}
	for _, product := range products {
		if productId != "" && product.ProductId == productId {
			return product.Quota == topUp.Amount && decimal.NewFromFloat(product.Price).Equal(decimal.NewFromFloat(topUp.Money)), nil
		}
	}
	return false, nil
}

// Handle a completed payment.
func handleCheckoutCompleted(c *gin.Context, event *CreemWebhookEvent) {
	ctx := c.Request.Context()
	// Check the order status.
	if event.Object.Order.Status != "paid" {
		logger.LogInfo(ctx, common.LogText("Creem order not paid, ignored request_id=%s order_id=%s order_status=%s", event.Object.RequestId, event.Object.Order.Id, event.Object.Order.Status))
		c.Status(http.StatusOK)
		return
	}

	// Retrieve the request_id sent when the order was created.
	referenceId := event.Object.RequestId
	if referenceId == "" {
		logger.LogWarn(ctx, common.LogText("Creem webhook missing request_id event_id=%s order_id=%s", event.Id, event.Object.Order.Id))
		c.AbortWithStatus(http.StatusBadRequest)
		return
	}

	// The binding proves the gateway created the checkout for this order and product. Checkouts of
	// orders created before checkouts carried it, or bound with a Creem API key that has since been
	// changed, are checked against the order below: the paid product must be the one the order sells.
	productId := event.Object.Product.Id
	binding := event.Object.Metadata[creemOrderMetadataKey]
	bound := setting.CreemApiKey != "" && hmac.Equal([]byte(binding), []byte(creemOrderBinding(referenceId, productId)))

	LockOrder(referenceId)
	defer UnlockOrder(referenceId)
	// Try to complete a subscription order first. Without a valid binding, only an existing Creem
	// subscription order whose plan sells the paid product is settled.
	trySubscription := bound
	if !bound {
		order, err := model.FindSubscriptionOrderByTradeNo(referenceId)
		if err != nil {
			logger.LogError(ctx, common.LogText("Creem subscription order lookup failed trade_no=%s creem_order_id=%s error=%q", referenceId, event.Object.Order.Id, err.Error()))
			c.AbortWithStatus(http.StatusInternalServerError)
			return
		}
		if order != nil {
			trySubscription = true
			if order.PaymentProvider == model.PaymentProviderCreem {
				plan, err := order.PlanForPaymentVerification()
				if err != nil {
					logger.LogError(ctx, common.LogText("Creem subscription plan lookup failed trade_no=%s plan_id=%d creem_order_id=%s error=%q", referenceId, order.PlanId, event.Object.Order.Id, err.Error()))
					c.AbortWithStatus(http.StatusInternalServerError)
					return
				}
				if plan.CreemProductId == "" || plan.CreemProductId != productId {
					logger.LogWarn(ctx, common.LogText("Creem order completion rejected: checkout does not buy the order's plan trade_no=%s event_id=%s checkout_id=%s product_id=%s plan_id=%d", referenceId, event.Id, event.Object.Id, productId, plan.Id))
					c.Status(http.StatusOK)
					return
				}
				logger.LogInfo(ctx, common.LogText("Creem checkout without a valid order binding matches the order's plan trade_no=%s checkout_id=%s product_id=%s", referenceId, event.Object.Id, productId))
			}
		}
	}
	if trySubscription {
		if err := model.CompleteSubscriptionOrder(referenceId, common.GetJsonString(event), model.PaymentProviderCreem, ""); err == nil {
			logger.LogInfo(ctx, common.LogText("Creem subscription order processed trade_no=%s creem_order_id=%s", referenceId, event.Object.Order.Id))
			c.Status(http.StatusOK)
			return
		} else if errors.Is(err, model.ErrPaymentMethodMismatch) || errors.Is(err, model.ErrSubscriptionOrderStatusInvalid) {
			logger.LogWarn(ctx, common.LogText("Creem subscription order ignored trade_no=%s creem_order_id=%s error=%q", referenceId, event.Object.Order.Id, err.Error()))
			c.Status(http.StatusOK)
			return
		} else if !errors.Is(err, model.ErrSubscriptionOrderNotFound) {
			logger.LogError(ctx, common.LogText("Creem subscription order processing failed trade_no=%s creem_order_id=%s error=%q", referenceId, event.Object.Order.Id, err.Error()))
			c.AbortWithStatus(http.StatusInternalServerError)
			return
		}
	}

	// Only one-time payments (top-ups) are supported here.
	if event.Object.Order.Type != "onetime" {
		logger.LogInfo(ctx, common.LogText("Creem order type not supported, ignored request_id=%s creem_order_id=%s order_type=%s", referenceId, event.Object.Order.Id, event.Object.Order.Type))
		c.Status(http.StatusOK)
		return
	}

	logger.LogInfo(ctx, common.LogText("Creem payment completed callback trade_no=%s creem_order_id=%s amount_paid=%d currency=%s product_id=%s", referenceId, event.Object.Order.Id, event.Object.Order.AmountPaid, event.Object.Order.Currency, productId))

	// Check that the local order exists.
	topUp, err := model.FindTopUpByTradeNo(referenceId)
	if err != nil {
		logger.LogError(ctx, common.LogText("Creem top-up order lookup failed trade_no=%s creem_order_id=%s error=%q", referenceId, event.Object.Order.Id, err.Error()))
		c.AbortWithStatus(http.StatusInternalServerError)
		return
	}
	if topUp == nil {
		logger.LogWarn(ctx, common.LogText("Creem top-up order not found trade_no=%s creem_order_id=%s", referenceId, event.Object.Order.Id))
		c.AbortWithStatus(http.StatusBadRequest)
		return
	}

	if topUp.PaymentProvider != model.PaymentProviderCreem || topUp.Status != common.TopUpStatusPending {
		logger.LogInfo(ctx, common.LogText("Creem top-up order not pending for Creem, ignored trade_no=%s status=%s payment_provider=%s creem_order_id=%s", referenceId, topUp.Status, topUp.PaymentProvider, event.Object.Order.Id))
		c.Status(http.StatusOK) // The order was already processed; acknowledge it to avoid duplicate processing.
		return
	}

	if !bound {
		paysForTopUp, err := creemProductPaysForTopUp(topUp, productId)
		if err != nil {
			logger.LogError(ctx, common.LogText("Creem product config could not be read trade_no=%s creem_order_id=%s error=%q", referenceId, event.Object.Order.Id, err.Error()))
			c.AbortWithStatus(http.StatusInternalServerError)
			return
		}
		if !paysForTopUp {
			logger.LogWarn(ctx, common.LogText("Creem order completion rejected: checkout does not buy the order's product trade_no=%s event_id=%s checkout_id=%s product_id=%s order_quota=%d order_money=%.2f", referenceId, event.Id, event.Object.Id, productId, topUp.Amount, topUp.Money))
			c.Status(http.StatusOK)
			return
		}
		logger.LogInfo(ctx, common.LogText("Creem checkout without a valid order binding matches the order's product trade_no=%s checkout_id=%s product_id=%s", referenceId, event.Object.Id, productId))
	}

	// Apply the top-up with the customer's email and name.
	customerEmail := event.Object.Customer.Email
	customerName := event.Object.Customer.Name

	// Check that the email and name are nonempty.
	if customerEmail == "" {
		logger.LogWarn(ctx, common.LogText("Creem callback customer email is empty trade_no=%s creem_order_id=%s", referenceId, event.Object.Order.Id))
	}
	if customerName == "" {
		logger.LogWarn(ctx, common.LogText("Creem callback customer name is empty trade_no=%s creem_order_id=%s", referenceId, event.Object.Order.Id))
	}

	// Whoever paid a checkout without a valid binding need not own the order, so their email is not
	// copied to the order owner's account.
	ownerEmail := customerEmail
	if !bound {
		ownerEmail = ""
	}
	err = model.RechargeCreem(referenceId, ownerEmail, customerName, c.ClientIP())
	if err != nil {
		logger.LogError(ctx, common.LogText("Creem top-up processing failed trade_no=%s creem_order_id=%s client_ip=%s error=%q", referenceId, event.Object.Order.Id, c.ClientIP(), err.Error()))
		c.AbortWithStatus(http.StatusInternalServerError)
		return
	}

	logger.LogInfo(ctx, common.LogText("Creem top-up succeeded trade_no=%s creem_order_id=%s quota=%d money=%.2f client_ip=%s", referenceId, event.Object.Order.Id, topUp.Amount, topUp.Money, c.ClientIP()))
	c.Status(http.StatusOK)
}

type CreemCheckoutRequest struct {
	ProductId string `json:"product_id"`
	RequestId string `json:"request_id"`
	Customer  struct {
		Email string `json:"email"`
	} `json:"customer"`
	Metadata map[string]string `json:"metadata,omitempty"`
}

type CreemCheckoutResponse struct {
	CheckoutUrl string `json:"checkout_url"`
	Id          string `json:"id"`
}

func genCreemLink(ctx context.Context, referenceId string, product *CreemProduct, email string, username string) (string, error) {
	if setting.CreemApiKey == "" {
		return "", errors.New("creem API key is not configured")
	}

	// Select the API endpoint for the configured test mode.
	apiUrl := "https://api.creem.io/v1/checkouts"
	if setting.CreemTestMode {
		apiUrl = "https://test-api.creem.io/v1/checkouts"
		logger.LogInfo(ctx, common.LogText("Creem using test environment api_url=%s", apiUrl))
	}

	// Build the request with the user's email address.
	requestData := CreemCheckoutRequest{
		ProductId: product.ProductId,
		RequestId: referenceId, // Order ID sent to Creem.
		Customer: struct {
			Email string `json:"email"`
		}{
			Email: email, // Prefill the email address on the checkout page.
		},
		Metadata: map[string]string{
			"username":     username,
			"reference_id": referenceId,
			"product_name": product.Name,
			"quota":        fmt.Sprintf("%d", product.Quota),
			// The webhook credits the order only when this binding matches.
			creemOrderMetadataKey: creemOrderBinding(referenceId, product.ProductId),
		},
	}

	// Serialize the request data.
	jsonData, err := common.Marshal(requestData)
	if err != nil {
		return "", fmt.Errorf("failed to marshal request data: %v", err)
	}

	// Create the HTTP request.
	req, err := http.NewRequest("POST", apiUrl, bytes.NewBuffer(jsonData))
	if err != nil {
		return "", fmt.Errorf("failed to create HTTP request: %v", err)
	}

	// Set the request headers.
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("x-api-key", setting.CreemApiKey)

	logger.LogInfo(ctx, common.LogText("Creem payment request sent api_url=%s product_id=%s %s trade_no=%s", apiUrl, product.ProductId, common.EmailLogReference(email), referenceId))

	// Send the request.
	client := &http.Client{
		Timeout: 30 * time.Second,
	}
	resp, err := client.Do(req)
	if err != nil {
		return "", fmt.Errorf("failed to send HTTP request: %v", err)
	}
	defer func() { _ = resp.Body.Close() }()

	// Read the response.
	body, err := io.ReadAll(resp.Body)
	if err != nil {
		return "", fmt.Errorf("failed to read response: %v", err)
	}

	logger.LogInfo(ctx, common.LogText("Creem API response received trade_no=%s status_code=%d body_bytes=%d", referenceId, resp.StatusCode, len(body)))

	// Check the response status.
	if resp.StatusCode/100 != 2 {
		// An error reply carries the provider's reason, not checkout details.
		logger.LogError(ctx, common.LogText("Creem API error trade_no=%s status_code=%d body=%q", referenceId, resp.StatusCode, common.LocalLogPreview(string(body))))
		return "", fmt.Errorf("creem API http status %d", resp.StatusCode)
	}
	// Parse the response.
	var checkoutResp CreemCheckoutResponse
	err = common.Unmarshal(body, &checkoutResp)
	if err != nil {
		return "", fmt.Errorf("failed to parse response: %v", err)
	}

	if checkoutResp.CheckoutUrl == "" {
		return "", fmt.Errorf("creem API resp no checkout url")
	}

	logger.LogInfo(ctx, common.LogText("Creem payment link created trade_no=%s response_id=%s checkout_url=%q", referenceId, checkoutResp.Id, checkoutResp.CheckoutUrl))
	return checkoutResp.CheckoutUrl, nil
}

package controller

import (
	"bytes"
	"context"
	"crypto/aes"
	"crypto/cipher"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/base64"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/netip"
	"net/url"
	"os"
	"regexp"
	"strconv"
	"strings"
	"time"

	"github.com/SuperMind/supermind/common"
	"github.com/SuperMind/supermind/logger"
	"github.com/SuperMind/supermind/model"
	"github.com/SuperMind/supermind/setting/system_setting"
	"github.com/gin-gonic/gin"
	"github.com/google/uuid"
	"github.com/shopspring/decimal"
	"gorm.io/gorm"
)

const plategaOption = "PlategaConfigSecret"
const plategaMaxRUB = 10_000

var plategaRate = regexp.MustCompile(`^[0-9]{1,6}(\.[0-9]{1,6})?$`)
var plategaSecret = regexp.MustCompile(`^[!-~]{1,512}$`)

type plategaConfig struct {
	AutoRate bool   `json:"auto_rate"`
	Enabled  bool   `json:"enabled"`
	Merchant string `json:"merchant_id"`
	Secret   string `json:"secret,omitempty"`
	Rate     string `json:"rate"`
	Minimum  int64  `json:"minimum"`
}

// Do not persist a retrievable merchant credential under a process-local
// key. Use the same stable secret across nodes, with a Platega-specific key.
func plategaCipher() (cipher.AEAD, error) {
	if os.Getenv("CRYPTO_SECRET") == "" && os.Getenv("SESSION_SECRET") == "" {
		return nil, errors.New("no persistent key")
	}
	key := sha256.Sum256([]byte("platega-v1:" + common.CryptoSecret))
	block, err := aes.NewCipher(key[:])
	if err != nil {
		return nil, err
	}
	return cipher.NewGCMWithRandomNonce(block)
}

func plategaSettings() plategaConfig {
	common.OptionMapRWMutex.RLock()
	raw := common.OptionMap[plategaOption]
	common.OptionMapRWMutex.RUnlock()
	var cfg plategaConfig
	if raw == "" || common.UnmarshalJsonStr(raw, &cfg) != nil {
		return plategaConfig{Minimum: 1}
	}
	sealed, err := base64.StdEncoding.DecodeString(cfg.Secret)
	cfg.Secret = ""
	if aead, keyErr := plategaCipher(); keyErr == nil && err == nil {
		if plain, openErr := aead.Open(nil, nil, sealed, []byte(cfg.Merchant)); openErr == nil {
			cfg.Secret = string(plain)
		}
	}
	if cfg.Secret == "" {
		cfg.Enabled = false
	}
	return cfg
}

func validPlategaID(s string) bool {
	id, err := uuid.Parse(s)
	return err == nil && id != uuid.Nil && id.String() == s
}

// A USD order may use the last few kopecks even when the RUB field
// accepts only whole rubles. The configured rate has at most six decimals.
func (cfg plategaConfig) checkoutRate() (decimal.Decimal, int64) {
	if !plategaRate.MatchString(cfg.Rate) {
		return decimal.Zero, 0
	}
	rate, err := decimal.NewFromString(cfg.Rate)
	if err != nil || !rate.IsPositive() {
		return decimal.Zero, 0
	}
	maxKopecks := rate.Mul(decimal.NewFromInt(common.MaxWalletOperationUSD * 100)).IntPart()
	return rate, min(maxKopecks, plategaMaxRUB*100)
}

func (cfg plategaConfig) quota(rubles int64) (int, error) {
	rate, maxKopecks := cfg.checkoutRate()
	if cfg.Minimum < 1 || rubles < cfg.Minimum || maxKopecks == 0 {
		return 0, model.ErrInvalidTopUpQuota
	}
	if rubles > maxKopecks/100 {
		return 0, common.NewMessage("Payment must be between {{min}} and {{max}} RUB", map[string]any{"min": cfg.Minimum, "max": maxKopecks / 100})
	}
	common.OptionMapRWMutex.RLock()
	units := common.QuotaPerUnit
	common.OptionMapRWMutex.RUnlock()
	if units <= 0 {
		return 0, model.ErrInvalidTopUpQuota
	}
	return topUpCredit(decimal.NewFromInt(rubles).Mul(decimal.NewFromFloat(units)).DivRound(rate, 0))
}

func plategaServerAddress() string {
	common.OptionMapRWMutex.RLock()
	defer common.OptionMapRWMutex.RUnlock()
	return strings.TrimRight(system_setting.ServerAddress, "/")
}

func plategaReturnURL() string {
	base := plategaServerAddress()
	if !plategaHTTPS(base) || strings.ContainsAny(base, "?#") {
		return ""
	}
	u, _ := url.Parse(base)
	host := strings.ToLower(strings.TrimSuffix(u.Hostname(), "."))
	if host == "localhost" || strings.HasSuffix(host, ".localhost") {
		return ""
	}
	if ip, err := netip.ParseAddr(host); err == nil && (!ip.IsGlobalUnicast() || ip.IsPrivate()) {
		return ""
	}
	return base + "/wallet?show_history=true"
}

func (cfg plategaConfig) ready() bool {
	if !cfg.Enabled || !validPlategaID(cfg.Merchant) || !plategaSecret.MatchString(cfg.Secret) {
		return false
	}
	_, err := cfg.quota(cfg.Minimum)
	return err == nil
}

func GetPlatega(c *gin.Context) {
	if c.Query("view") == "rates" {
		common.ApiSuccess(c, plategaRates.read(c.Request.Context(), time.Now()))
		return
	}
	writePlategaSettings(c)
}

func writePlategaSettings(c *gin.Context) {
	cfg := plategaSettings()
	q := storedPlategaQuote()
	common.ApiSuccess(c, gin.H{
		"enabled": cfg.Enabled, "merchant_id": cfg.Merchant, "configured": cfg.Secret != "",
		"minimum": cfg.Minimum, "rate": cfg.Rate, "auto_rate": cfg.AutoRate,
		"cbr": q, "cbr_valid": q.valid(time.Now()),
		"server_address": plategaServerAddress(), "return_url_valid": plategaReturnURL() != "",
	})
}

func SavePlatega(c *gin.Context) {
	var cfg plategaConfig
	if c.ShouldBindJSON(&cfg) != nil {
		common.ApiErrorT(c, "Invalid parameters")
		return
	}
	old := plategaSettings()
	cfg.Merchant = strings.ToLower(strings.TrimSpace(cfg.Merchant))
	cfg.Rate = strings.TrimSpace(cfg.Rate)
	cfg.Secret = strings.TrimSpace(cfg.Secret)
	// Existing links and refunds must remain verifiable after checkout is disabled.
	if old.Merchant != "" && cfg.Merchant != old.Merchant {
		var n int64
		if model.DB.Model(&model.PlategaOrder{}).Where("merchant_id = ?", old.Merchant).Count(&n).Error != nil || n != 0 {
			common.ApiErrorT(c, "Cannot change the Platega merchant while orders exist")
			return
		}
	}
	if cfg.Secret == "" && cfg.Merchant == old.Merchant {
		cfg.Secret = old.Secret
	}
	if !validPlategaID(cfg.Merchant) || !plategaSecret.MatchString(cfg.Secret) {
		common.ApiErrorT(c, "Invalid Platega merchant or API key")
		return
	}
	if cfg.Minimum < 1 || cfg.Minimum > plategaMaxRUB {
		common.ApiErrorT(c, "Invalid Platega rate or minimum")
		return
	}
	if cfg.Enabled && plategaReturnURL() == "" {
		common.ApiErrorT(c, "Set a public HTTPS server address in Site settings to accept Platega payments.")
		return
	}
	checkout := cfg
	if cfg.AutoRate && cfg.Enabled {
		// A temporary refresh failure may still leave a valid cached quote.
		_ = refreshPlategaCBR(c.Request.Context())
		q := storedPlategaQuote()
		if !q.valid(time.Now()) {
			common.ApiErrorT(c, "Bank of Russia rate unavailable. Try again or select a manual rate")
			return
		}
		checkout.Rate = q.Rate
	}
	if !cfg.AutoRate || cfg.Enabled {
		if _, err := checkout.quota(cfg.Minimum); err != nil {
			common.ApiErrorT(c, "Invalid Platega rate or minimum")
			return
		}
	}
	if cfg.AutoRate {
		cfg.Rate = old.Rate
	}
	aead, err := plategaCipher()
	if err != nil {
		common.ApiErrorT(c, "Set a persistent CRYPTO_SECRET or SESSION_SECRET before saving Platega")
		return
	}
	cfg.Secret = base64.StdEncoding.EncodeToString(aead.Seal(nil, nil, []byte(cfg.Secret), []byte(cfg.Merchant)))
	raw, err := common.Marshal(cfg)
	if err != nil || model.UpdateOption(plategaOption, string(raw)) != nil {
		common.ApiErrorT(c, "Failed to save Platega settings")
		return
	}
	writePlategaSettings(c)
}

var plategaHTTP = &http.Client{Timeout: 10 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
var errPlategaAPI = errors.New("platega verification unavailable")

func (cfg plategaConfig) request(ctx context.Context, path string, body, output any) error {
	method := http.MethodGet
	var data []byte
	if body != nil {
		var err error
		data, err = common.Marshal(body)
		if err != nil {
			return err
		}
		method = http.MethodPost
	}
	req, err := http.NewRequestWithContext(ctx, method, "https://api.payplatform.cc"+path, bytes.NewReader(data))
	if err != nil {
		return errPlategaAPI
	}
	req.Header.Set("X-MerchantId", cfg.Merchant)
	req.Header.Set("X-Secret", cfg.Secret)
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	res, err := plategaHTTP.Do(req)
	if err != nil {
		return errPlategaAPI
	}
	created := method == http.MethodPost && res.StatusCode == http.StatusCreated
	if res.StatusCode != http.StatusOK && !created {
		_ = res.Body.Close()
		return errPlategaAPI
	}
	const limit = 128 << 10
	raw, err := io.ReadAll(io.LimitReader(res.Body, limit+1))
	closeErr := res.Body.Close()
	if err != nil || closeErr != nil || len(raw) > limit || common.Unmarshal(raw, output) != nil {
		return errPlategaAPI
	}
	return nil
}

func plategaHTTPS(raw string) bool {
	u, err := url.Parse(raw)
	return err == nil && u.Scheme == "https" && u.Hostname() != "" && u.User == nil && len(raw) <= 2048 && !strings.Contains(raw, "\\")
}

func (cfg plategaConfig) create(ctx context.Context, o *model.PlategaOrder, userID int, email string) (string, error) {
	if o.Kopecks <= 0 || o.Kopecks > plategaMaxRUB*100 || userID <= 0 || !plategaHTTPS(o.ReturnURL) ||
		len(email) > 254 || common.Validate.Var(email, "email") != nil {
		return "", errPlategaAPI
	}
	// The method is selected on Platega's hosted form. Unlike payment links,
	// transaction/process accepts buyer metadata and a numeric amount in RUB.
	payload := gin.H{
		"paymentDetails": gin.H{
			"currency": "RUB",
			"amount":   common.RawMessage(decimal.New(o.Kopecks, -2).StringFixed(2)),
		},
		"description": "Пополнение баланса SuperMind",
		"orderId":     o.TradeNo, "payload": o.TradeNo,
		"return": o.ReturnURL, "failedUrl": o.ReturnURL,
		"metadata": gin.H{"user_email": email, "userId": strconv.Itoa(userID)},
	}
	var payment struct {
		ID        string `json:"transactionId"`
		Status    string `json:"status"`
		URL       string `json:"url"`
		Redirect  string `json:"redirect"`
		ExpiresIn string `json:"expiresIn"`
	}
	started := common.GetTimestamp()
	if err := cfg.request(ctx, "/v2/transaction/process", payload, &payment); err != nil {
		return "", err
	}
	payment.ID = strings.ToLower(payment.ID)
	// The v2 response schema names the URL "url"; some responses use "redirect".
	if payment.URL == "" {
		payment.URL = payment.Redirect
	}
	if !validPlategaID(payment.ID) || payment.Status != "PENDING" || !plategaHTTPS(payment.URL) {
		return "", errPlategaAPI
	}
	duration, err := time.Parse("15:04:05", payment.ExpiresIn)
	if err != nil {
		return "", errPlategaAPI
	}
	seconds := int64(duration.Hour()*3600 + duration.Minute()*60 + duration.Second())
	expires := min(o.ExpiresAt, started+seconds)
	if expires <= common.GetTimestamp() {
		return "", errPlategaAPI
	}
	return payment.URL, model.SavePlategaTransaction(o.TradeNo, payment.ID, payment.URL, expires)
}

// Amounts in USD are specified in cents. Compute the wallet credit directly
// from that amount, never by converting a rounded RUB charge back into USD.
func (cfg plategaConfig) dollarCheckout(cents int64) (int64, int, error) {
	common.OptionMapRWMutex.RLock()
	perUnit := common.QuotaPerUnit
	common.OptionMapRWMutex.RUnlock()
	if cents > common.MaxWalletOperationUSD*100 {
		return 0, 0, logger.WalletOrderLimitMessage(perUnit)
	}
	rate, maxKopecks := cfg.checkoutRate()
	if cents <= 0 || cfg.Minimum < 1 || maxKopecks == 0 || perUnit <= 0 {
		return 0, 0, model.ErrInvalidTopUpQuota
	}
	kopecks := decimal.NewFromInt(cents).Mul(rate).Round(0)
	if kopecks.LessThan(decimal.NewFromInt(cfg.Minimum).Shift(2)) || kopecks.GreaterThan(decimal.NewFromInt(maxKopecks)) {
		return 0, 0, common.NewMessage("Payment must be between {{min}} and {{max}} RUB", map[string]any{
			"min": cfg.Minimum, "max": decimal.New(maxKopecks, -2).String(),
		})
	}
	units := decimal.New(cents, -2).Mul(decimal.NewFromFloat(perUnit))
	if !units.IsInteger() {
		return 0, 0, model.ErrInvalidTopUpQuota
	}
	quota, err := topUpCredit(units)
	return kopecks.IntPart(), quota, err
}

func RequestPlategaPay(c *gin.Context) {
	var req struct {
		Rubles    *int64 `json:"rubles"`
		Cents     *int64 `json:"usd_cents"`
		Kopecks   *int64 `json:"expected_kopecks"`
		RequestID string `json:"request_id"`
		Rate      string `json:"rate"`
	}
	id := c.GetInt("id")
	cfg := plategaCheckoutSettings()
	if id <= 0 || !cfg.ready() || c.ShouldBindJSON(&req) != nil || !validPlategaID(req.RequestID) {
		common.ApiErrorT(c, "Invalid parameters")
		return
	}
	if req.Rate != cfg.Rate {
		common.ApiErrorT(c, "The Platega rate changed. Refresh the wallet")
		return
	}
	var quota int
	var kopecks int64
	var err error
	switch {
	case req.Cents != nil && req.Rubles == nil && req.Kopecks != nil:
		kopecks, quota, err = cfg.dollarCheckout(*req.Cents)
		if err == nil && kopecks != *req.Kopecks {
			err = model.ErrInvalidTopUpQuota
		}
	case req.Rubles != nil && req.Cents == nil && req.Kopecks == nil:
		quota, err = cfg.quota(*req.Rubles)
		if err == nil {
			kopecks = *req.Rubles * 100
		}
	default:
		err = model.ErrInvalidTopUpQuota
	}
	if err != nil {
		if errors.Is(err, model.ErrInvalidTopUpQuota) {
			common.ApiErrorT(c, "Invalid top-up amount")
		} else {
			common.ApiError(c, err)
		}
		return
	}
	if err = model.ValidateTopUpQuotaCapacity(id, quota); err != nil {
		common.ApiError(c, err)
		return
	}
	hash := sha256.Sum256([]byte(fmt.Sprintf("%d:%s", id, req.RequestID)))
	trade := fmt.Sprintf("SM-%x", hash[:16])
	LockOrder(trade)
	defer UnlockOrder(trade)
	now := common.GetTimestamp()
	order, err := model.PlategaByTrade(trade)
	var checkout string
	switch {
	case errors.Is(err, gorm.ErrRecordNotFound):
		back := plategaReturnURL()
		if back == "" {
			common.ApiErrorT(c, "Platega payments are temporarily unavailable")
			return
		}
		order = &model.PlategaOrder{TradeNo: trade, MerchantID: cfg.Merchant, Kopecks: kopecks, ReturnURL: back, ExpiresAt: now + 3600, NextCheck: now + 3600}
		email, reserveErr := model.ReservePlatega(order, &model.TopUp{
			UserId: id, Amount: int64(quota), Money: decimal.New(kopecks, -2).InexactFloat64(), TradeNo: trade,
			PaymentMethod: model.PaymentMethodPlatega, PaymentProvider: model.PaymentProviderPlatega,
			PaymentCurrency: "RUB",
			CreateTime:      now, Status: common.TopUpStatusPending,
		})
		if reserveErr != nil {
			common.ApiErrorT(c, "Could not create the Platega payment link. Try again")
			return
		}
		// Only the process that inserted this order may submit it. The direct
		// transaction API does not guarantee idempotency on a replayed POST.
		checkout, err = cfg.create(c.Request.Context(), order, id, email)
		if err != nil {
			// A fast callback may already have completed this order, even
			// when the response to the create request was lost.
			if top := model.GetTopUpByTradeNo(trade); top != nil && (top.CompleteTime != 0 || top.Status == "disputed") {
				checkout, err = order.ReturnURL, nil
			}
		}
	case err != nil:
		common.ApiErrorT(c, "Could not create the Platega payment link. Try again")
		return
	default:
		top := model.GetTopUpByTradeNo(trade)
		if top == nil || top.UserId != id || top.Amount != int64(quota) || top.PaymentProvider != model.PaymentProviderPlatega ||
			order.MerchantID != cfg.Merchant || order.Kopecks != kopecks {
			common.ApiErrorT(c, "Platega order has changed or expired")
			return
		}
		// Never invite a second payment for a settled or disputed order.
		// A form timeout also does not cancel a bank transfer in progress.
		if top.CompleteTime != 0 || top.Status == "disputed" ||
			(top.Status == common.TopUpStatusPending && now >= order.ExpiresAt && order.TransactionID != nil) {
			checkout = order.ReturnURL
			break
		}
		if top.Status != common.TopUpStatusPending || now >= order.ExpiresAt {
			common.ApiErrorStatus(c, http.StatusOK, common.NewMessage("Platega order has changed or expired"), gin.H{"code": "PLATEGA_NEW_ORDER_REQUIRED"})
			return
		}
		checkout = order.CheckoutURL
		if checkout == "" && now-top.CreateTime <= int64(plategaHTTP.Timeout/time.Second) {
			common.ApiErrorT(c, "The Platega order is being prepared. Try again shortly.")
			return
		}
	}
	if err != nil || !plategaHTTPS(checkout) {
		common.ApiErrorStatus(c, http.StatusOK, common.NewMessage("Could not create the Platega payment link. Try again"), gin.H{"code": "PLATEGA_NEW_ORDER_REQUIRED"})
		return
	}
	common.ApiSuccess(c, gin.H{"checkout_url": checkout, "trade_no": trade})
}

type plategaPayment struct {
	ID           string            `json:"id"`
	Link         string            `json:"paymentLinkId"`
	Payload      string            `json:"payload"`
	Currency     string            `json:"currency"`
	Amount       common.RawMessage `json:"amount"`
	Status       string            `json:"status"`
	RefundID     string            `json:"refundId"`
	RefundStatus string            `json:"refundStatus"`
	Refunded     common.RawMessage `json:"refundedAmount"`
}

// Parse only bounded decimal money. Do not round a fractional kopeck into
// a matching payment or rely on floating point comparisons.
var plategaMoney = regexp.MustCompile(`^[0-9]{1,7}(\.[0-9]{1,2}0*)?$`)

func plategaKopecks(raw common.RawMessage) int64 {
	if len(raw) > 32 || !plategaMoney.Match(raw) {
		return -1
	}
	d, err := decimal.NewFromString(string(raw))
	if err != nil {
		return -1
	}
	return d.Shift(2).IntPart()
}

func (p *plategaPayment) matches(o *model.PlategaOrder) bool {
	p.ID = strings.ToLower(p.ID)
	if !validPlategaID(p.ID) || (o.TransactionID != nil && p.ID != *o.TransactionID) ||
		p.Currency != "RUB" || plategaKopecks(p.Amount) != o.Kopecks {
		return false
	}
	if o.LinkID != nil {
		return strings.ToLower(p.Link) == *o.LinkID
	}
	return p.Link == "" && p.Payload == o.TradeNo
}

// Older links keep their original verification contract, even after the
// transaction limit or the payment integration changes.
func (cfg plategaConfig) linkPayment(ctx context.Context, link string) (*plategaPayment, error) {
	if !validPlategaID(link) {
		return nil, model.ErrPaymentMethodMismatch
	}
	var list struct {
		Items []plategaPayment `json:"items"`
		Total int              `json:"totalCount"`
	}
	if err := cfg.request(ctx, "/v2/payment-links/"+link+"/transactions", nil, &list); err != nil {
		return nil, err
	}
	if list.Items != nil && len(list.Items) == 0 && list.Total == 0 {
		return nil, nil
	}
	if len(list.Items) != 1 || list.Total != 1 {
		return nil, errPlategaAPI
	}
	return &list.Items[0], nil
}

func (cfg plategaConfig) transaction(ctx context.Context, id string) (*plategaPayment, error) {
	if !validPlategaID(id) {
		return nil, model.ErrPaymentMethodMismatch
	}
	var result struct {
		ID       string `json:"id"`
		Status   string `json:"status"`
		Payload  string `json:"payload"`
		Link     string `json:"paymentLinkId"`
		Merchant string `json:"merchantId"`
		// The provider's current response schema spells this field "mechantId".
		Mechant string `json:"mechantId"`
		Details struct {
			Amount   common.RawMessage `json:"amount"`
			Currency string            `json:"currency"`
		} `json:"paymentDetails"`
	}
	if err := cfg.request(ctx, "/transaction/"+id, nil, &result); err != nil {
		return nil, err
	}
	if strings.ToLower(result.ID) != id ||
		(result.Merchant != "" && strings.ToLower(result.Merchant) != cfg.Merchant) ||
		(result.Mechant != "" && strings.ToLower(result.Mechant) != cfg.Merchant) {
		return nil, model.ErrPaymentMethodMismatch
	}
	return &plategaPayment{
		ID: id, Status: result.Status, Payload: result.Payload, Link: result.Link,
		Amount: result.Details.Amount, Currency: result.Details.Currency,
	}, nil
}

func (cfg plategaConfig) verify(ctx context.Context, o *model.PlategaOrder, event *plategaPayment, ip string) error {
	if cfg.Secret == "" || o.MerchantID != cfg.Merchant {
		return model.ErrPaymentMethodMismatch
	}
	var p *plategaPayment
	var err error
	switch {
	case o.LinkID != nil:
		p, err = cfg.linkPayment(ctx, *o.LinkID)
	case o.TransactionID != nil:
		p, err = cfg.transaction(ctx, *o.TransactionID)
	case event != nil:
		// If the create response was lost, verify the callback ID directly.
		// The provider must independently return our exact trade and amount.
		p, err = cfg.transaction(ctx, event.ID)
	}
	if err != nil {
		return err
	}
	if p != nil && (!p.matches(o) || (event != nil && event.ID != p.ID)) {
		return model.ErrPaymentMethodMismatch
	}
	if p == nil || p.Status == "PENDING" {
		if event != nil {
			return errPlategaAPI
		}
		if p == nil && common.GetTimestamp() >= o.ExpiresAt {
			return model.ExpirePlatega(o)
		}
		return nil
	}
	if event != nil && p.Status != event.Status {
		// The direct status endpoint can only describe the original charge
		// as confirmed. Its authenticated callback carries a later dispute
		// or a partial refund, including the cumulative amount.
		if o.LinkID != nil || p.Status != "CONFIRMED" ||
			(event.Status != "PARTIALLY_REFUNDED" && event.Status != "DISPUTED") {
			return errPlategaAPI
		}
		p.Status = event.Status
	}
	if event == nil && o.LinkID == nil && p.Status == "CONFIRMED" && o.Revision > 0 {
		// During a dispute the direct status lookup can still show the
		// original confirmation. Only a resolution callback can lift it.
		// ApplyPlatega checks the revision again under the order lock.
		top, err := model.FindTopUpByTradeNo(o.TradeNo)
		if err != nil {
			return err
		}
		if top == nil {
			return model.ErrTopUpNotFound
		}
		if top.Status == "disputed" {
			return nil
		}
	}
	var refundID string
	var refunded int64
	if p.Status == "PARTIALLY_REFUNDED" || p.Status == "CHARGEBACKED" {
		// Only the authenticated callback includes cumulative partial refund data.
		if event != nil && event.RefundStatus == "Declined" {
			return nil
		}
		if p.Status == "PARTIALLY_REFUNDED" || event != nil && (event.RefundID != "" || event.RefundStatus != "") {
			if event == nil || event.RefundStatus != "Succeeded" || !validPlategaID(strings.ToLower(event.RefundID)) {
				return errPlategaAPI
			}
			refundID = strings.ToLower(event.RefundID)
			// A full refund can include just the last refundAmount, whereas
			// partial refunds always require the cumulative refundedAmount.
			if p.Status == "CHARGEBACKED" && len(event.Refunded) == 0 {
				refunded = o.Kopecks
			} else {
				refunded = plategaKopecks(event.Refunded)
			}
			if refunded <= 0 || refunded > o.Kopecks || (p.Status == "CHARGEBACKED") != (refunded == o.Kopecks) {
				return model.ErrPaymentMethodMismatch
			}
		}
	}
	if o.LinkID == nil && o.TransactionID == nil {
		o.TransactionID = &p.ID
	}
	return model.ApplyPlatega(o, p.ID, p.Status, refundID, refunded, ip)
}

func PlategaWebhook(c *gin.Context) {
	cfg := plategaSettings()
	if cfg.Secret == "" || cfg.Merchant == "" || subtle.ConstantTimeCompare([]byte(c.GetHeader("X-Secret")), []byte(cfg.Secret)) != 1 ||
		subtle.ConstantTimeCompare([]byte(strings.ToLower(c.GetHeader("X-MerchantId"))), []byte(cfg.Merchant)) != 1 {
		c.Status(http.StatusUnauthorized)
		return
	}
	var event plategaPayment
	if c.ShouldBindJSON(&event) != nil || len(event.Payload) != 35 || !strings.HasPrefix(event.Payload, "SM-") {
		c.Status(http.StatusBadRequest)
		return
	}
	o, err := model.PlategaByTrade(event.Payload)
	if err != nil {
		c.Status(http.StatusServiceUnavailable)
		return
	}
	if o.TradeNo != event.Payload || !event.matches(o) {
		c.Status(http.StatusBadRequest)
		return
	}
	if err = cfg.verify(c.Request.Context(), o, &event, c.ClientIP()); err != nil {
		common.SysError(common.LogText("Platega reconciliation failed for order %s", o.TradeNo))
		c.Status(http.StatusServiceUnavailable)
		return
	}
	c.Status(http.StatusOK)
}

func CheckPlatega(c *gin.Context) {
	var req struct {
		Trade string `json:"trade_no"`
	}
	if c.ShouldBindJSON(&req) != nil || len(req.Trade) != 35 {
		common.ApiErrorT(c, "Invalid parameters")
		return
	}
	top := model.GetTopUpByTradeNo(req.Trade)
	if top == nil || top.UserId != c.GetInt("id") || top.PaymentProvider != model.PaymentProviderPlatega {
		common.ApiErrorT(c, "Top-up order does not exist")
		return
	}
	if top.Status == common.TopUpStatusPending {
		o, err := model.PlategaByTrade(req.Trade)
		if err != nil || plategaSettings().verify(c.Request.Context(), o, nil, c.ClientIP()) != nil {
			common.ApiErrorT(c, "Could not verify Platega payment")
			return
		}
		top = model.GetTopUpByTradeNo(req.Trade)
		if top == nil {
			common.ApiErrorT(c, "Top-up order does not exist")
			return
		}
	}
	common.ApiSuccess(c, gin.H{"status": top.Status})
}

func ReconcilePlatega() {
	ticker := time.NewTicker(time.Minute)
	defer ticker.Stop()
	var retryAfter time.Time
	for ; ; <-ticker.C {
		cfg := plategaSettings()
		if cfg.Enabled && cfg.AutoRate && time.Now().After(retryAfter) {
			if err := refreshPlategaCBR(context.Background()); err != nil {
				retryAfter = time.Now().Add(5 * time.Minute)
				common.SysError(common.LogText("Platega could not refresh the Bank of Russia USD rate"))
			}
		}
		if cfg.Secret == "" {
			continue
		}
		orders, err := model.DuePlatega(cfg.Merchant, common.GetTimestamp())
		if err != nil {
			common.SysError(common.LogText("Could not load Platega orders"))
			continue
		}
		for i := range orders {
			if cfg.verify(context.Background(), &orders[i], nil, "") != nil {
				common.SysError(common.LogText("Platega reconciliation failed for order %s", orders[i].TradeNo))
			}
		}
	}
}

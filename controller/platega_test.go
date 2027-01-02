package controller

import (
	"bytes"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/SuperMind/supermind/common"
	"github.com/SuperMind/supermind/model"
	"github.com/SuperMind/supermind/setting/system_setting"
	"github.com/gin-gonic/gin"
	"github.com/google/uuid"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

type plategaTransport func(*http.Request) (*http.Response, error)

func (f plategaTransport) RoundTrip(req *http.Request) (*http.Response, error) { return f(req) }

func TestPlategaDatabaseMatrix(t *testing.T) {
	for _, dialect := range []string{"sqlite", "mysql", "postgres"} {
		t.Run(dialect, func(t *testing.T) {
			dsn := os.Getenv("TEST_" + strings.ToUpper(dialect) + "_DSN")
			if dialect != "sqlite" && dsn == "" {
				t.Skip("no test database")
			}
			t.Setenv("CRYPTO_SECRET", common.CryptoSecret)
			db := modelManagementDB(t, dialect, dsn)
			require.NoError(t, db.AutoMigrate(&model.TopUp{}, &model.PlategaBuyer{}, &model.PlategaOrder{}, &model.PlategaAdjustment{}, &model.Log{}, &model.SystemTask{}))
			previousServer := system_setting.ServerAddress
			t.Cleanup(func() { system_setting.ServerAddress = previousServer })
			system_setting.ServerAddress = "https://console.example.net/api-root/"
			user := model.User{Username: "platega", Email: "Buyer+First@example.org", Quota: 23}
			require.NoError(t, db.Create(&user).Error)
			merchant, secret, link, payment := uuid.NewString(), uuid.NewString(), uuid.NewString(), uuid.NewString()
			cfg := plategaConfig{Merchant: merchant, Secret: secret, Rate: "100", Minimum: 50, Enabled: true}
			buyerID, buyerEmail := user.Id, user.Email
			var loseResponse bool
			var duringCheckout func()
			var wrongPayload, wrongMerchant bool
			var reportDispute, reportPartial, unavailable bool
			var preflightCalls int
			preflight := gin.H{"supported": false, "blockReason": "INSUFFICIENT_FUNDS"}
			var trade string
			var attempts int
			status := "CONFIRMED"
			remoteAmount := 500.0
			expectedAmount := 500.0
			client := *plategaHTTP
			client.Transport = plategaTransport(func(r *http.Request) (*http.Response, error) {
				assert.Equal(t, "https", r.URL.Scheme)
				assert.Equal(t, "api.payplatform.cc", r.URL.Host)
				assert.Equal(t, merchant, r.Header.Get("X-MerchantId"))
				assert.Equal(t, secret, r.Header.Get("X-Secret"))
				var out any
				switch {
				case r.Method == "POST":
					attempts++
					assert.Equal(t, "/v2/transaction/process", r.URL.Path)
					assert.Equal(t, "application/json", r.Header.Get("Content-Type"))
					assert.Empty(t, r.Header.Get("Idempotency-Key"))
					var data gin.H
					require.NoError(t, common.DecodeJson(r.Body, &data))
					assert.Equal(t, map[string]any{"currency": "RUB", "amount": expectedAmount}, data["paymentDetails"])
					assert.Equal(t, map[string]any{"user_email": buyerEmail, "userId": strconv.Itoa(buyerID)}, data["metadata"])
					assert.Equal(t, "https://console.example.net/api-root/wallet?show_history=true", data["return"])
					assert.Equal(t, data["return"], data["failedUrl"])
					assert.NotEmpty(t, data["description"])
					assert.NotContains(t, data, "paymentMethod")
					assert.NotContains(t, data, "id")
					trade = data["payload"].(string)
					assert.Equal(t, trade, data["orderId"])
					assert.NotNil(t, model.GetTopUpByTradeNo(trade))
					if loseResponse {
						return nil, io.ErrUnexpectedEOF
					}
					if duringCheckout != nil {
						duringCheckout()
					}
					out = gin.H{"transactionId": payment, "status": "PENDING", "url": "https://checkout.example/pay", "expiresIn": "00:15:00"}
				case strings.HasSuffix(r.URL.Path, "/cancel-supported"):
					preflightCalls++
					assert.Equal(t, "GET", r.Method)
					assert.Equal(t, "/transaction/"+payment+"/cancel-supported", r.URL.Path)
					assert.Equal(t, "10000.00", r.URL.Query().Get("amount"))
					out = preflight
				case strings.HasPrefix(r.URL.Path, "/v2/payment-links/"):
					if unavailable {
						return nil, io.ErrUnexpectedEOF
					}
					assert.Equal(t, "/v2/payment-links/"+link+"/transactions", r.URL.Path)
					out = gin.H{"items": []gin.H{{"paymentLinkId": link, "id": payment, "status": status, "amount": remoteAmount, "currency": "RUB"}}, "totalCount": 1}
				default:
					if unavailable {
						return nil, io.ErrUnexpectedEOF
					}
					assert.Equal(t, "GET", r.Method)
					assert.Equal(t, "/transaction/"+payment, r.URL.Path)
					payload, merchantID := trade, merchant
					if wrongPayload {
						payload = "other"
					}
					if wrongMerchant {
						merchantID = "other"
					}
					remoteStatus := status
					if (status == "PARTIALLY_REFUNDED" && !reportPartial) || (status == "DISPUTED" && !reportDispute) {
						remoteStatus = "CONFIRMED"
					}
					out = gin.H{"id": payment, "status": remoteStatus, "payload": payload, "mechantId": merchantID, "paymentDetails": gin.H{"amount": remoteAmount, "currency": "RUB"}}
				}
				raw, err := common.Marshal(out)
				assert.NoError(t, err)
				return &http.Response{StatusCode: 200, Body: io.NopCloser(bytes.NewReader(raw))}, nil
			})
			old := plategaHTTP
			plategaHTTP = &client
			t.Cleanup(func() { plategaHTTP = old })
			call := func(h gin.HandlerFunc, data any, id int, key string) *httptest.ResponseRecorder {
				raw, err := common.Marshal(data)
				assert.NoError(t, err)
				w := httptest.NewRecorder()
				c, _ := gin.CreateTestContext(w)
				c.Set("id", id)
				c.Request = httptest.NewRequest("POST", "/", bytes.NewReader(raw))
				c.Request.Header.Set("X-MerchantId", merchant)
				c.Request.Header.Set("X-Secret", key)
				h(c)
				c.Writer.WriteHeaderNow()
				return w
			}
			request := func(h gin.HandlerFunc, data any, id int, success bool) {
				w := call(h, data, id, "")
				require.NotContains(t, w.Body.String(), secret)
				require.NotContains(t, w.Body.String(), buyerEmail)
				var r struct {
					Success bool `json:"success"`
				}
				require.NoError(t, common.Unmarshal(w.Body.Bytes(), &r))
				require.Equal(t, success, r.Success, w.Body.String())
			}
			system_setting.ServerAddress = "http://localhost:3000"
			request(SavePlatega, cfg, user.Id, false)
			system_setting.ServerAddress = "https://console.example.net/api-root/"
			request(SavePlatega, cfg, user.Id, true)
			require.NotContains(t, common.OptionMap[plategaOption], secret)
			require.Equal(t, secret, plategaSettings().Secret)
			originalKey := common.CryptoSecret
			common.CryptoSecret = uuid.NewString()
			wrongKey := plategaSettings()
			common.CryptoSecret = originalKey
			require.False(t, wrongKey.Enabled)
			require.Empty(t, wrongKey.Secret)
			request(GetOptions, nil, user.Id, true)
			request(UpdateOption, gin.H{"key": plategaOption, "value": ""}, user.Id, false)
			request(GetTopUpInfo, nil, user.Id, true)
			assert.Contains(t, call(GetPlatega, nil, user.Id, "").Body.String(), `"checkout_available":true`)
			system_setting.ServerAddress = "http://localhost:3000"
			assert.Contains(t, call(GetPlatega, nil, user.Id, "").Body.String(), `"checkout_available":false`)
			assert.NotContains(t, call(GetTopUpInfo, nil, user.Id, "").Body.String(), `"platega"`)
			system_setting.ServerAddress = "https://console.example.net/api-root/"
			pay := gin.H{"request_id": uuid.NewString(), "rate": "100", "rubles": 49}
			request(RequestPlategaPay, pay, user.Id, false)
			pay["rubles"] = 500
			pay["rate"] = "95"
			request(RequestPlategaPay, pay, user.Id, false)
			require.Zero(t, attempts, "a stale quote must not create a checkout")
			pay["rate"] = "100"
			pay["rubles"] = 10_001
			request(RequestPlategaPay, pay, user.Id, false)
			require.Zero(t, attempts, "oversized payments must never reach Platega")
			pay["rubles"] = 500
			pay["metadata"] = gin.H{"user_email": "another@example.org", "userId": "74"}
			request(RequestPlategaPay, pay, user.Id, true)
			request(RequestPlategaPay, pay, user.Id, true)
			pay["rubles"] = 501
			request(RequestPlategaPay, pay, user.Id, false)
			require.Equal(t, 1, attempts)
			direct, err := model.PlategaByTrade(trade)
			require.NoError(t, err)
			require.Nil(t, direct.LinkID)
			require.Equal(t, &payment, direct.TransactionID)
			assert.GreaterOrEqual(t, direct.ExpiresAt, model.GetTopUpByTradeNo(trade).CreateTime+900)
			assert.LessOrEqual(t, direct.ExpiresAt, common.GetTimestamp()+900)
			// A previous server would create a second link for an ordinary pending
			// row with no link ID. Clients still see the public pending status.
			require.NotEqual(t, common.TopUpStatusPending, model.GetTopUpByTradeNo(trade).Status)
			status = "PENDING"
			for _, handler := range []gin.HandlerFunc{GetUserTopUps, GetAllTopUps, CheckPlatega} {
				response := call(handler, gin.H{"trade_no": trade}, user.Id, "")
				require.Contains(t, response.Body.String(), `"status":"pending"`)
			}
			status = "CONFIRMED"
			require.ErrorIs(t, model.ManualCompleteTopUp(trade, "", common.NewRequestId()), model.ErrPaymentMethodMismatch)
			request(CheckPlatega, gin.H{"trade_no": trade}, user.Id+1, false)
			cfg.Secret = ""
			cfg.Rate = "50"
			cfg.Enabled = false
			request(SavePlatega, cfg, user.Id, true)
			request(RequestPlategaPay, pay, user.Id, false)
			event := gin.H{"id": payment, "payload": trade, "status": status, "amount": 500, "currency": "RUB"}
			hook := func() int { return call(PlategaWebhook, event, 0, secret).Code }
			balance := func(want int, state string) {
				var got model.User
				require.NoError(t, db.First(&got, user.Id).Error)
				require.Equal(t, want, got.Quota)
				require.Equal(t, state, model.GetTopUpByTradeNo(trade).PaymentStatus())
			}
			require.Equal(t, 401, call(PlategaWebhook, event, 0, "").Code)
			event["amount"] = 500.001
			require.Equal(t, 400, hook())
			event["amount"] = 500
			event["currency"] = "USD"
			require.Equal(t, 400, hook())
			event["currency"] = "RUB"
			event["id"] = uuid.NewString()
			require.Equal(t, 400, hook())
			event["id"] = payment
			event["paymentLinkId"] = link
			require.Equal(t, 400, hook())
			delete(event, "paymentLinkId")
			wrongPayload = true
			require.Equal(t, 503, hook())
			wrongPayload, wrongMerchant = false, true
			require.Equal(t, 503, hook())
			wrongMerchant = false
			remoteAmount = 501
			require.Equal(t, 503, hook())
			remoteAmount = 500
			balance(23, "pending")
			status = "CANCELED"
			event["status"] = status
			require.Equal(t, 200, hook())
			balance(23, "failed")
			canceled, err := model.PlategaByTrade(trade)
			require.NoError(t, err)
			assert.Positive(t, canceled.NextCheck, "a late confirmation can still arrive")
			status = "CONFIRMED"
			event["status"] = status
			var wg sync.WaitGroup
			for range 4 {
				wg.Add(1)
				go func() { defer wg.Done(); assert.Contains(t, []int{200, 503}, hook()) }()
			}
			wg.Wait()
			require.Equal(t, 200, hook())
			credit := int(common.QuotaPerUnit * 5)
			balance(credit+23, "success")
			reportDispute = true
			status = "DISPUTED"
			event["status"] = status
			require.Equal(t, 200, hook())
			balance(credit+23, "disputed")
			// A verified later change of the provider status resolves the hold,
			// even without a resolution notification or refund support.
			held, err := model.PlategaByTrade(trade)
			require.NoError(t, err)
			require.Positive(t, held.NextCheck)
			status = "CONFIRMED"
			event["status"] = status
			require.Equal(t, 200, hook())
			balance(credit+23, "disputed")
			due, err := model.DuePlatega(merchant, held.ExpiresAt+2*86400)
			require.NoError(t, err)
			require.Len(t, due, 1)
			require.NoError(t, plategaSettings().verify(t.Context(), &due[0], nil, ""))
			balance(credit+23, "success")
			assert.Zero(t, preflightCalls)
			reportDispute = false
			status = "PARTIALLY_REFUNDED"
			event["status"] = status
			event["refundId"] = uuid.NewString()
			event["refundStatus"] = "Declined"
			event["refundedAmount"] = 100
			require.Equal(t, 200, hook())
			balance(credit+23, "success")
			event["refundId"] = uuid.NewString()
			event["refundStatus"] = "Succeeded"
			require.Equal(t, 200, hook())
			require.Equal(t, 200, hook())
			balance(credit*4/5+23, "partially_refunded")
			// A stale pre-refund dispute cannot undo an accepted partial refund.
			delayed := gin.H{"id": payment, "payload": trade, "status": "DISPUTED", "amount": 500, "currency": "RUB"}
			require.Equal(t, http.StatusOK, call(PlategaWebhook, delayed, 0, secret).Code)
			balance(credit*4/5+23, "partially_refunded")
			reportPartial = true
			assert.Equal(t, http.StatusOK, call(PlategaWebhook, delayed, 0, secret).Code)
			balance(credit*4/5+23, "partially_refunded")
			reportPartial = false
			event["refundId"] = uuid.NewString()
			event["refundedAmount"] = 300
			require.Equal(t, 200, hook())
			event["refundedAmount"] = 100
			require.Equal(t, 200, hook())
			balance(credit*2/5+23, "partially_refunded")
			status = "CHARGEBACKED"
			event["status"] = status
			event["refundId"] = uuid.NewString()
			event["refundAmount"] = 200
			delete(event, "refundedAmount")
			require.Equal(t, 200, hook())
			require.Equal(t, 200, hook())
			balance(23, "refunded")
			status = "CONFIRMED"
			event["status"] = status
			require.Equal(t, 200, hook())
			balance(23, "refunded")

			// A historical payment link above the new order limit can still settle.
			remoteAmount = 20_000
			trade = "SM-" + strings.ReplaceAll(uuid.NewString(), "-", "")
			link, payment = uuid.NewString(), uuid.NewString()
			order := &model.PlategaOrder{TradeNo: trade, MerchantID: merchant, Kopecks: 2_000_000, ExpiresAt: common.GetTimestamp() + 60}
			top := &model.TopUp{UserId: user.Id, Amount: 123, Money: 20_000, TradeNo: trade, PaymentMethod: model.PaymentMethodPlatega, PaymentProvider: model.PaymentProviderPlatega, Status: common.TopUpStatusPending}
			_, err = model.ReservePlatega(order, top)
			require.NoError(t, err)
			require.NoError(t, model.SavePlategaLink(trade, link, "https://checkout.example/recover"))
			status = "PENDING"
			request(CheckPlatega, gin.H{"trade_no": trade}, user.Id, true)
			balance(23, "pending")
			status = "CONFIRMED"
			request(CheckPlatega, gin.H{"trade_no": trade}, user.Id, true)
			request(CheckPlatega, gin.H{"trade_no": trade}, user.Id, true)
			balance(146, "success")
			// A review can also arrive on a settled historical link. Losing the
			// resolution notification must not strand it or credit it twice.
			status = "DISPUTED"
			legacyHold := gin.H{"id": payment, "paymentLinkId": link, "payload": trade, "status": status, "amount": 20_000, "currency": "RUB"}
			require.Equal(t, http.StatusOK, call(PlategaWebhook, legacyHold, 0, secret).Code)
			balance(146, "disputed")
			status = "CONFIRMED"
			due, err = model.DuePlatega(merchant, order.ExpiresAt+2*86400)
			require.NoError(t, err)
			require.Len(t, due, 1)
			require.NoError(t, plategaSettings().verify(t.Context(), &due[0], nil, ""))
			balance(146, "success")

			// A historical link may have no verified payment ID yet when the
			// first refund arrives. A different transaction must not receive it.
			trade = "SM-" + strings.ReplaceAll(uuid.NewString(), "-", "")
			link, payment = uuid.NewString(), uuid.NewString()
			order = &model.PlategaOrder{TradeNo: trade, MerchantID: merchant, Kopecks: 2_000_000, ExpiresAt: common.GetTimestamp() + 60}
			top = &model.TopUp{UserId: user.Id, Amount: 200, Money: 20_000, TradeNo: trade, PaymentMethod: model.PaymentMethodPlatega, PaymentProvider: model.PaymentProviderPlatega, Status: common.TopUpStatusPending}
			_, err = model.ReservePlatega(order, top)
			require.NoError(t, err)
			require.NoError(t, model.SavePlategaLink(trade, link, "https://checkout.example/second"))
			status = "PARTIALLY_REFUNDED"
			refund := gin.H{"id": payment, "paymentLinkId": link, "payload": trade, "status": status, "amount": 20_000, "currency": "RUB", "refundStatus": "Succeeded", "refundId": uuid.NewString(), "refundedAmount": 5_000}
			unavailable = true
			require.Equal(t, http.StatusServiceUnavailable, call(PlategaWebhook, refund, 0, secret).Code)
			unavailable = false
			queued, err := model.PlategaByTrade(trade)
			require.NoError(t, err)
			require.Nil(t, queued.TransactionID)
			payment = uuid.NewString()
			require.ErrorIs(t, plategaSettings().verify(t.Context(), queued, nil, ""), model.ErrPaymentMethodMismatch)
			balance(146, "pending")
			payment = refund["id"].(string)
			require.NoError(t, plategaSettings().verify(t.Context(), queued, nil, ""))
			balance(296, "partially_refunded")
			status = "CHARGEBACKED"
			require.Equal(t, http.StatusOK, call(PlategaWebhook, gin.H{"id": payment, "paymentLinkId": link, "payload": trade, "status": status, "amount": 20_000, "currency": "RUB"}, 0, secret).Code)
			balance(146, "refunded")
			status = "CONFIRMED"

			// Create a USD order with the official rate, then lose the feed.
			// A successful retry, callback and refund must use the original amounts.
			calls := 0
			cbr := *cbrClient
			cbr.Transport = plategaTransport(func(r *http.Request) (*http.Response, error) {
				calls++
				assert.Equal(t, "www.cbr.ru", r.URL.Host)
				assert.Empty(t, r.Header.Get("X-Secret"))
				date, err := time.ParseInLocation("02/01/2006", r.URL.Query().Get("date_req"), cbrMoscow)
				require.NoError(t, err)
				return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(plategaRateXML(date)))}, nil
			})
			original := cbrClient
			cbrClient = &cbr
			t.Cleanup(func() { cbrClient = original })
			cfg.Enabled, cfg.AutoRate = true, true
			request(UpdateOption, gin.H{"key": plategaCBROption, "value": "{}"}, user.Id, false)
			request(SavePlatega, cfg, user.Id, true)
			require.NoError(t, refreshPlategaCBR(t.Context()))
			require.Equal(t, 1, calls)
			require.Equal(t, "50", plategaSettings().Rate)
			require.Equal(t, "83.4818", plategaCheckoutSettings().Rate)
			info := call(GetTopUpInfo, nil, user.Id, "").Body.String()
			require.Contains(t, info, `"usd_checkout":true`)
			require.Contains(t, info, `"rate":"83.4818"`)
			assert.Contains(t, info, `"maximum":10000`)
			assert.Contains(t, info, `"maximum_kopecks":1000000`)
			tooHigh := cfg
			tooHigh.Minimum = 10_001
			request(SavePlatega, tooHigh, user.Id, false)
			assert.Equal(t, cfg.Minimum, plategaSettings().Minimum)
			require.NoError(t, db.Model(&user).Update("email", "changed@example.net").Error)
			payment = uuid.NewString()
			attempts, expectedAmount, remoteAmount = 0, 834.82, 834.82
			usd := gin.H{"request_id": uuid.NewString(), "rate": "83.4818", "usd_cents": 1000}
			request(RequestPlategaPay, usd, user.Id, false)
			usd["expected_kopecks"] = 83481
			request(RequestPlategaPay, usd, user.Id, false)
			usd["expected_kopecks"] = 83482
			usd["rubles"] = 500
			request(RequestPlategaPay, usd, user.Id, false)
			delete(usd, "rubles")
			require.Zero(t, attempts)
			request(RequestPlategaPay, usd, user.Id, true)
			request(RequestPlategaPay, usd, user.Id, true)
			require.Equal(t, 1, attempts)
			require.Equal(t, 834.82, model.GetTopUpByTradeNo(trade).Money)
			require.Equal(t, "RUB", model.GetTopUpByTradeNo(trade).PaymentCurrency)
			quote := storedPlategaQuote()
			quote.CheckedAt = time.Now().Add(-65 * time.Minute).Unix()
			storeTestPlategaRate(t, quote)
			cbr.Transport = plategaTransport(func(*http.Request) (*http.Response, error) {
				xml := strings.Replace(plategaRateXML(time.Now()), "83,4818", "90,00", 1)
				return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(xml))}, nil
			})
			require.NoError(t, refreshPlategaCBR(t.Context()))
			quote = storedPlategaQuote()
			require.Equal(t, "90", quote.Rate)
			require.Equal(t, "50", plategaSettings().Rate)
			request(RequestPlategaPay, usd, user.Id, false)
			quote.CheckedAt = time.Now().Add(-24 * time.Hour).Unix()
			storeTestPlategaRate(t, quote)
			require.NotContains(t, call(GetTopUpInfo, nil, user.Id, "").Body.String(), `"platega"`)
			require.False(t, plategaCheckoutSettings().ready())
			event = gin.H{"id": payment, "payload": trade, "status": status, "amount": 834.81, "currency": "RUB"}
			require.Equal(t, 400, hook())
			balance(146, "pending")
			event["amount"] = 834.82
			require.Equal(t, 200, hook())
			require.Equal(t, 200, hook())
			balance(146+2*credit, "success")
			status = "PARTIALLY_REFUNDED"
			event["status"], event["refundId"], event["refundStatus"], event["refundedAmount"] = status, uuid.NewString(), "Succeeded", 417.41
			// The provider stops retrying callbacks. Preserve the greatest
			// authenticated cumulative amount across a status API outage.
			unavailable = true
			require.Equal(t, http.StatusServiceUnavailable, hook())
			smaller := gin.H{"id": payment, "payload": trade, "status": status, "amount": 834.82, "currency": "RUB", "refundStatus": "Succeeded", "refundId": uuid.NewString(), "refundedAmount": 100}
			require.Equal(t, http.StatusServiceUnavailable, call(PlategaWebhook, smaller, 0, secret).Code)
			balance(146+2*credit, "success")
			unavailable = false
			due, err = model.DuePlatega(merchant, common.GetTimestamp()+600)
			require.NoError(t, err)
			require.Len(t, due, 1)
			require.NoError(t, plategaSettings().verify(t.Context(), &due[0], nil, ""))
			balance(146+credit, "partially_refunded")
			var adjustment model.PlategaAdjustment
			require.NoError(t, db.Where("trade_no = ? AND refunded = ?", trade, 41741).First(&adjustment).Error)
			require.NotNil(t, adjustment.RefundID)
			assert.Equal(t, event["refundId"], *adjustment.RefundID)
			require.Equal(t, 200, hook())
			require.Equal(t, 200, hook())
			balance(146+credit, "partially_refunded")
			cbr.Transport = plategaTransport(func(*http.Request) (*http.Response, error) { return nil, io.ErrUnexpectedEOF })
			request(SavePlatega, cfg, user.Id, false)
			cfg.AutoRate = false
			request(SavePlatega, cfg, user.Id, true)
			require.Equal(t, "50", plategaCheckoutSettings().Rate)

			// A lost create response must not trigger a repeat POST. The verified
			// callback may still recover the order, even after the local timeout.
			other := model.User{Username: "without-mail", AffCode: "other"}
			require.NoError(t, db.Create(&other).Error)
			buyerID, buyerEmail = other.Id, strconv.Itoa(other.Id)+"@mail.ru"
			attempts, expectedAmount, remoteAmount = 0, 10_000, 10_000
			loseResponse = true
			payment, status = uuid.NewString(), "CONFIRMED"
			pay = gin.H{"request_id": uuid.NewString(), "rate": "50", "rubles": 10_000}
			lost := call(RequestPlategaPay, pay, other.Id, "")
			require.Contains(t, lost.Body.String(), "PLATEGA_NEW_ORDER_REQUIRED")
			request(RequestPlategaPay, pay, other.Id, false)
			require.Equal(t, 1, attempts)
			require.NoError(t, db.Model(&model.PlategaOrder{}).Where("trade_no = ?", trade).Update("expires_at", common.GetTimestamp()-1).Error)
			request(CheckPlatega, gin.H{"trade_no": trade}, other.Id, true)
			require.Equal(t, common.TopUpStatusExpired, model.GetTopUpByTradeNo(trade).Status)
			event = gin.H{"id": payment, "payload": trade, "status": status, "amount": 10000, "currency": "RUB"}
			wrongPayload = true
			require.Equal(t, 503, hook())
			wrongPayload = false
			unavailable = true
			require.Equal(t, http.StatusServiceUnavailable, hook())
			unavailable = false
			due, err = model.DuePlatega(merchant, common.GetTimestamp()+600)
			require.NoError(t, err)
			require.Len(t, due, 1)
			require.NoError(t, plategaSettings().verify(t.Context(), &due[0], nil, ""))
			require.Equal(t, common.TopUpStatusSuccess, model.GetTopUpByTradeNo(trade).Status)
			require.Equal(t, 200, hook())
			require.Equal(t, 200, hook())
			require.NoError(t, db.First(&other, other.Id).Error)
			assert.Equal(t, int(common.QuotaPerUnit*200), other.Quota)
			// A first email linked later must not split this buyer's history.
			require.NoError(t, db.Model(&other).Update("email", "new@example.org").Error)
			loseResponse = false
			payment = uuid.NewString()
			pay["request_id"] = uuid.NewString()
			request(RequestPlategaPay, pay, other.Id, true)
			// A bank can finish a transfer after the hosted form times out.
			status = "PENDING"
			require.NoError(t, db.Model(&model.PlategaOrder{}).Where("trade_no = ?", trade).Update("expires_at", common.GetTimestamp()-1).Error)
			request(CheckPlatega, gin.H{"trade_no": trade}, other.Id, true)
			require.Equal(t, common.TopUpStatusPending, model.GetTopUpByTradeNo(trade).PaymentStatus())
			// After prolonged downtime one failed lookup or a still-pending
			// transfer cannot be the last automatic check.
			later := common.GetTimestamp() + 2*86400
			due, err = model.DuePlatega(merchant, later)
			require.NoError(t, err)
			require.Len(t, due, 1)
			unavailable = true
			require.ErrorIs(t, plategaSettings().verify(t.Context(), &due[0], nil, ""), errPlategaAPI)
			unavailable = false
			due, err = model.DuePlatega(merchant, later+3600)
			require.NoError(t, err)
			require.Len(t, due, 1)
			require.NoError(t, plategaSettings().verify(t.Context(), &due[0], nil, ""))
			status = "CONFIRMED"
			due, err = model.DuePlatega(merchant, later+7200)
			require.NoError(t, err)
			require.Len(t, due, 1)
			require.NoError(t, plategaSettings().verify(t.Context(), &due[0], nil, ""))
			require.Equal(t, common.TopUpStatusSuccess, model.GetTopUpByTradeNo(trade).Status)
			request(CheckPlatega, gin.H{"trade_no": trade}, other.Id, true)
			paid := call(RequestPlategaPay, pay, other.Id, "")
			assert.Contains(t, paid.Body.String(), "https://console.example.net/api-root/wallet?show_history=true")
			assert.NotContains(t, paid.Body.String(), "PLATEGA_NEW_ORDER_REQUIRED")
			require.NoError(t, db.First(&other, other.Id).Error)
			assert.Equal(t, int(common.QuotaPerUnit*400), other.Quota)
			assert.Equal(t, 2, attempts)

			// A dispute can beat both the creation response and the initial
			// credit, even when the status endpoint is temporarily offline.
			pay["request_id"] = uuid.NewString()
			payment, status = uuid.NewString(), "DISPUTED"
			duringCheckout = func() {
				event = gin.H{"id": payment, "payload": trade, "status": status, "amount": 10000, "currency": "RUB"}
				unavailable = true
				require.Equal(t, http.StatusOK, hook())
				unavailable = false
			}
			dispute := call(RequestPlategaPay, pay, other.Id, "")
			assert.Contains(t, dispute.Body.String(), "https://console.example.net/api-root/wallet?show_history=true")
			assert.NotContains(t, dispute.Body.String(), "PLATEGA_NEW_ORDER_REQUIRED")
			pending, err := model.PlategaByTrade(trade)
			require.NoError(t, err)
			require.Positive(t, pending.NextCheck)
			require.Equal(t, &payment, pending.TransactionID)
			event["status"] = "CONFIRMED"
			require.Equal(t, http.StatusOK, hook())
			require.NoError(t, plategaSettings().verify(t.Context(), pending, nil, ""))
			assert.Equal(t, "disputed", model.GetTopUpByTradeNo(trade).Status)
			require.NoError(t, db.First(&other, other.Id).Error)
			assert.Equal(t, int(common.QuotaPerUnit*400), other.Quota)
			status = "CONFIRMED"
			event["status"] = status
			require.Equal(t, http.StatusOK, hook())
			require.Equal(t, http.StatusOK, hook())
			// The initial confirmation and the post-review confirmation have the
			// same body. Replaying a callback alone must not release any funds.
			require.Equal(t, "disputed", model.GetTopUpByTradeNo(trade).Status)
			require.NoError(t, db.First(&other, other.Id).Error)
			require.Equal(t, int(common.QuotaPerUnit*400), other.Quota)
			checksBefore := preflightCalls
			// A long-running review outlives the original checkout form.
			now := pending.ExpiresAt + 2*86400
			for _, reply := range []gin.H{
				{"supported": false, "partialSupported": true},
				{"supported": true, "blockReason": "INSUFFICIENT_FUNDS"},
				{"partialSupported": true},
			} {
				preflight = reply
				batch, err := model.DuePlatega(merchant, now)
				require.NoError(t, err)
				require.Len(t, batch, 1)
				require.NoError(t, plategaSettings().verify(t.Context(), &batch[0], nil, ""))
				require.Equal(t, "disputed", model.GetTopUpByTradeNo(trade).Status)
				now += 3600
			}
			assert.Equal(t, checksBefore+3, preflightCalls)
			preflight = gin.H{"supported": true}
			batch, err := model.DuePlatega(merchant, now)
			require.NoError(t, err)
			require.Len(t, batch, 1)
			event["status"] = "DISPUTED"
			require.Equal(t, http.StatusOK, hook())
			require.ErrorIs(t, plategaSettings().verify(t.Context(), &batch[0], nil, ""), model.ErrPlategaStale)
			require.Equal(t, "disputed", model.GetTopUpByTradeNo(trade).Status)
			batch, err = model.DuePlatega(merchant, now+3600)
			require.NoError(t, err)
			require.Len(t, batch, 1)
			require.NoError(t, plategaSettings().verify(t.Context(), &batch[0], nil, ""))
			event["status"] = "CONFIRMED"
			require.Equal(t, http.StatusOK, hook())
			require.Equal(t, "success", model.GetTopUpByTradeNo(trade).Status)
			finished, err := model.PlategaByTrade(trade)
			require.NoError(t, err)
			assert.Zero(t, finished.NextCheck)
			require.NoError(t, db.First(&other, other.Id).Error)
			assert.Equal(t, int(common.QuotaPerUnit*600), other.Quota)

			// A genuine hold on a known direct transaction must stop a delayed
			// confirmation even while the status API is temporarily unavailable.
			unavailable = true
			event["status"] = "DISPUTED"
			assert.Equal(t, http.StatusOK, hook())
			unavailable = false
			held, err = model.PlategaByTrade(trade)
			require.NoError(t, err)
			assert.Positive(t, held.NextCheck)
			event["status"] = "CONFIRMED"
			require.Equal(t, http.StatusOK, hook())
			assert.Equal(t, "disputed", model.GetTopUpByTradeNo(trade).Status)
			status = "CHARGEBACKED"
			require.NoError(t, plategaSettings().verify(t.Context(), held, nil, ""))
			assert.Equal(t, "refunded", model.GetTopUpByTradeNo(trade).Status)
			require.NoError(t, db.First(&other, other.Id).Error)
			assert.Equal(t, int(common.QuotaPerUnit*400), other.Quota)

		})
	}
}

func TestPlategaInputs(t *testing.T) {
	previous := system_setting.ServerAddress
	t.Cleanup(func() { system_setting.ServerAddress = previous })
	for _, base := range []string{"https://localhost", "https://127.0.0.1", "https://10.0.0.11", "https://payments", "https://[::1]", "https://app.example.org?x=1", "http://app.example.org"} {
		system_setting.ServerAddress = base
		assert.Empty(t, plategaReturnURL(), base)
	}

	cfg := plategaConfig{Rate: "100.25", Minimum: 1}
	for _, amount := range []int64{-1, 0, plategaMaxRUB + 1} {
		_, err := cfg.quota(amount)
		require.Error(t, err)
	}
	for _, rate := range []string{"0", "-1", "1e9", "1.0000001", ""} {
		cfg.Rate = rate
		_, err := cfg.quota(50)
		require.Error(t, err)
	}
	for _, s := range []string{"https://user@site.test", "http://site.test", "javascript:alert(1)", "https:///", "//host"} {
		assert.False(t, plategaHTTPS(s))
	}
	assert.Equal(t, int64(1234), plategaKopecks([]byte("12.3400")))
	for _, s := range []string{"0.001", "1e2", "-10", "null", "12.341", "1e100000"} {
		assert.Equal(t, int64(-1), plategaKopecks([]byte(s)))
	}
}

type plategaTestBody struct {
	io.Reader
	closed bool
	err    error
}

func (b *plategaTestBody) Close() error { b.closed = true; return b.err }

func TestPlategaHTTPResponses(t *testing.T) {
	old := plategaHTTP
	t.Cleanup(func() { plategaHTTP = old })
	for _, tc := range []struct {
		name     string
		post     bool
		code     int
		data     string
		closeErr error
		ok       bool
	}{
		{"created", true, 201, "{}", nil, true},
		{"replay", true, 200, "{}", nil, true},
		{"transactions", false, 200, "{}", nil, true},
		{"wrong status for GET", false, 201, "{}", nil, false},
		{"conflict", true, 409, "{}", nil, false},
		{"malformed", true, 201, "{", nil, false},
		{"over limit", false, 200, strings.Repeat(" ", 128<<10) + "{}", nil, false},
		{"close failed", true, 201, "{}", io.ErrUnexpectedEOF, false},
		{"redirect", true, 307, "{}", nil, false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			body := &plategaTestBody{Reader: strings.NewReader(tc.data), err: tc.closeErr}
			client := *old
			calls := 0
			client.Transport = plategaTransport(func(r *http.Request) (*http.Response, error) {
				calls++
				assert.Equal(t, "api.payplatform.cc", r.URL.Host)
				h := http.Header{}
				if tc.code == 307 {
					h.Set("Location", "https://checkout.example/path")
				}
				return &http.Response{StatusCode: tc.code, Header: h, Body: body}, nil
			})
			plategaHTTP = &client
			var input any
			if tc.post {
				input = gin.H{}
			}
			var output gin.H
			err := (plategaConfig{}).request(t.Context(), "/v2/transaction/process", input, &output)
			require.Equal(t, tc.ok, err == nil)
			require.True(t, body.closed)
			require.Equal(t, 1, calls)
		})
	}
}

func TestPlategaWalletConversion(t *testing.T) {
	previous := common.QuotaPerUnit
	t.Cleanup(func() { common.QuotaPerUnit = previous })
	common.QuotaPerUnit = 500000
	for _, tc := range []struct {
		rubles int64
		rate   string
		quota  int
	}{
		{500, "100", 2500000},
		{500, "95", 2631579},
		{1000, "90", 5555556},
		{500, "92.50", 2702703},
		{10, "95", 52632},
		{2059, "80.07", 12857500},
		{1, "64", 7813}, // Exact half of one quota unit rounds up.
		{10_000, "100", 50_000_000},
	} {
		cfg := plategaConfig{Rate: tc.rate, Minimum: 1}
		quota, err := cfg.quota(tc.rubles)
		require.NoError(t, err)
		assert.Equal(t, tc.quota, quota, "%d RUB at %s RUB/USD", tc.rubles, tc.rate)
	}
	cfg := plategaConfig{Rate: "0.000001", Minimum: 1}
	_, err := cfg.quota(plategaMaxRUB)
	require.Error(t, err)
	common.QuotaPerUnit = 100
	cfg.Rate = "95"
	quota, err := cfg.quota(500)
	require.NoError(t, err)
	require.Equal(t, 526, quota)
}

func storeTestPlategaRate(t *testing.T, q plategaCBRQuote) {
	t.Helper()
	raw, err := common.Marshal(q)
	require.NoError(t, err)
	require.NoError(t, model.UpdateOption(plategaCBROption, string(raw)))
}

func plategaRateXML(date time.Time) string {
	return `<?xml version="1.0" encoding="windows-1251"?><ValCurs Date="` + date.In(cbrMoscow).Format("02.01.2006") + `"><Valute><CharCode>USD</CharCode><Nominal>1</Nominal><Value>83,4818</Value></Valute></ValCurs>`
}

func TestPlategaOfficialRate(t *testing.T) {
	now := time.Date(2026, 1, 1, 22, 0, 0, 0, time.UTC)
	xml := plategaRateXML(now)
	q, err := decodePlategaCBR([]byte(xml), now)
	require.NoError(t, err)
	require.Equal(t, "2026-01-02", q.Date)
	require.Equal(t, "83.4818", q.Rate)
	require.True(t, q.valid(now.Add(24*time.Hour-time.Second)))
	require.False(t, q.valid(now.Add(24*time.Hour)))
	require.False(t, q.valid(now.Add(-time.Second)))
	scaled, err := decodePlategaCBR([]byte(strings.Replace(xml, ">1<", ">10<", 1)), now)
	require.NoError(t, err)
	require.Equal(t, "8.34818", scaled.Rate)
	for _, bad := range []string{
		xml + "<extra/>", xml[:80], strings.Replace(xml, "USD", "EUR", 1), strings.Replace(xml, "83,4818", "0", 1),
		strings.Replace(xml, "83,4818", "1e8", 1), strings.Replace(xml, ">1<", ">0<", 1),
		strings.Replace(xml, "</ValCurs>", "<Valute><CharCode>USD</CharCode><Nominal>1</Nominal><Value>100</Value></Valute></ValCurs>", 1),
		plategaRateXML(now.AddDate(0, 0, 1)), plategaRateXML(now.AddDate(0, 0, -14)),
	} {
		_, err := decodePlategaCBR([]byte(bad), now)
		require.ErrorIs(t, err, errCBR)
	}
}

func TestPlategaBadRateResponsesKeepCachedQuote(t *testing.T) {
	db := modelManagementDB(t, "sqlite", "")
	require.NoError(t, db.AutoMigrate(&model.SystemTask{}))
	now := time.Now()
	q, err := decodePlategaCBR([]byte(plategaRateXML(now)), now)
	require.NoError(t, err)
	q.CheckedAt = now.Add(-2 * time.Hour).Unix()
	storeTestPlategaRate(t, q)
	client := *cbrClient
	original := cbrClient
	cbrClient = &client
	t.Cleanup(func() { cbrClient = original })
	for _, response := range []struct {
		status int
		body   string
	}{
		{503, plategaRateXML(now)}, {302, plategaRateXML(now)}, {200, "<broken>"}, {200, plategaRateXML(now.AddDate(0, 0, -1))},
		{200, plategaRateXML(now) + strings.Repeat(" ", 256<<10)},
	} {
		client.Transport = plategaTransport(func(r *http.Request) (*http.Response, error) {
			require.Equal(t, "www.cbr.ru", r.URL.Host)
			return &http.Response{StatusCode: response.status, Header: http.Header{"Location": []string{"https://example.org/"}}, Body: io.NopCloser(strings.NewReader(response.body))}, nil
		})
		require.ErrorIs(t, refreshPlategaCBR(t.Context()), errCBR)
		require.Equal(t, q, storedPlategaQuote())
	}
}

func TestPlategaDollarCheckout(t *testing.T) {
	old := common.QuotaPerUnit
	t.Cleanup(func() { common.QuotaPerUnit = old })
	common.QuotaPerUnit = 500000
	cfg := plategaConfig{Minimum: 1, Rate: "99.995"}
	kopecks, quota, err := cfg.dollarCheckout(100)
	require.NoError(t, err)
	require.EqualValues(t, 10000, kopecks)
	require.Equal(t, 500000, quota)
	cfg.Rate = "100"
	for _, cents := range []int64{0, -1, 10_001, 1_000_001, 1<<63 - 1} {
		_, _, err := cfg.dollarCheckout(cents)
		require.Error(t, err)
	}
	for _, cents := range []int64{1, 10_000} {
		_, _, err := cfg.dollarCheckout(cents)
		require.NoError(t, err)
	}
	cfg.Minimum = 2
	_, _, err = cfg.dollarCheckout(1)
	require.Error(t, err)
	common.QuotaPerUnit = 2.5
	_, _, err = cfg.dollarCheckout(101)
	require.Error(t, err)
}

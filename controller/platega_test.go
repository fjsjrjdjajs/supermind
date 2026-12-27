package controller

import (
	"bytes"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/SuperMind/supermind/common"
	"github.com/SuperMind/supermind/model"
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
			require.NoError(t, db.AutoMigrate(&model.TopUp{}, &model.PlategaOrder{}, &model.PlategaAdjustment{}, &model.Log{}, &model.SystemTask{}))
			user := model.User{Username: "platega", Quota: 23}
			require.NoError(t, db.Create(&user).Error)
			merchant, secret, link, payment := uuid.NewString(), uuid.NewString(), uuid.NewString(), uuid.NewString()
			cfg := plategaConfig{Merchant: merchant, Secret: secret, Rate: "100", Minimum: 50, Enabled: true}
			var body []byte
			var trade string
			var attempts int
			status := "CONFIRMED"
			remoteAmount := 500.0
			expectedAmount := "500.00"
			client := *plategaHTTP
			client.Transport = plategaTransport(func(r *http.Request) (*http.Response, error) {
				assert.Equal(t, "https", r.URL.Scheme)
				assert.Equal(t, "api.payplatform.cc", r.URL.Host)
				assert.Equal(t, merchant, r.Header.Get("X-MerchantId"))
				assert.Equal(t, secret, r.Header.Get("X-Secret"))
				var out any
				if r.Method == "POST" {
					attempts++
					assert.Equal(t, "/v2/payment-links", r.URL.Path)
					raw, err := io.ReadAll(r.Body)
					assert.NoError(t, err)
					var data gin.H
					assert.NoError(t, common.Unmarshal(raw, &data))
					assert.Equal(t, expectedAmount, data["minAmount"])
					assert.Equal(t, data["minAmount"], data["maxAmount"])
					assert.Equal(t, float64(1), data["usageMode"])
					assert.Equal(t, float64(0), data["paymentMode"])
					assert.Equal(t, "RUB", data["currency"])
					assert.NotContains(t, data, "paymentMethod")
					assert.Equal(t, data["orderId"], data["payload"])
					assert.Equal(t, r.Header.Get("Idempotency-Key"), data["payload"])
					if attempts == 1 {
						body = raw
						trade = r.Header.Get("Idempotency-Key")
						assert.NotNil(t, model.GetTopUpByTradeNo(trade))
						return nil, io.ErrUnexpectedEOF
					}
					assert.Equal(t, body, raw)
					out = gin.H{"id": link, "url": "https://checkout.example/pay"}
				} else {
					assert.Equal(t, "/v2/payment-links/"+link+"/transactions", r.URL.Path)
					out = gin.H{"items": []gin.H{{"paymentLinkId": link, "id": payment, "status": status, "amount": remoteAmount, "currency": "RUB"}}, "totalCount": 1}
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
				var r struct {
					Success bool `json:"success"`
				}
				require.NoError(t, common.Unmarshal(w.Body.Bytes(), &r))
				require.Equal(t, success, r.Success, w.Body.String())
			}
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
			pay := gin.H{"request_id": uuid.NewString(), "rate": "100", "rubles": 49}
			request(RequestPlategaPay, pay, user.Id, false)
			pay["rubles"] = 500
			pay["rate"] = "95"
			request(RequestPlategaPay, pay, user.Id, false)
			require.Zero(t, attempts, "a stale quote must not create a checkout")
			pay["rate"] = "100"
			request(RequestPlategaPay, pay, user.Id, false)
			request(RequestPlategaPay, pay, user.Id, true)
			request(RequestPlategaPay, pay, user.Id, true)
			pay["rubles"] = 501
			request(RequestPlategaPay, pay, user.Id, false)
			require.Equal(t, 2, attempts)
			require.ErrorIs(t, model.ManualCompleteTopUp(trade, "", common.NewRequestId()), model.ErrPaymentMethodMismatch)
			request(CheckPlatega, gin.H{"trade_no": trade}, user.Id+1, false)
			cfg.Secret = ""
			cfg.Rate = "50"
			cfg.Enabled = false
			request(SavePlatega, cfg, user.Id, true)
			request(RequestPlategaPay, pay, user.Id, false)
			event := gin.H{"id": payment, "paymentLinkId": link, "payload": trade, "status": status, "amount": 500, "currency": "RUB"}
			hook := func() int { return call(PlategaWebhook, event, 0, secret).Code }
			balance := func(want int, state string) {
				var got model.User
				require.NoError(t, db.First(&got, user.Id).Error)
				require.Equal(t, want, got.Quota)
				require.Equal(t, state, model.GetTopUpByTradeNo(trade).Status)
			}
			require.Equal(t, 401, call(PlategaWebhook, event, 0, "").Code)
			event["amount"] = 500.001
			require.Equal(t, 400, hook())
			event["amount"] = 500
			event["currency"] = "USD"
			require.Equal(t, 400, hook())
			event["currency"] = "RUB"
			event["id"] = uuid.NewString()
			require.Equal(t, 503, hook())
			event["id"] = payment
			remoteAmount = 501
			require.Equal(t, 503, hook())
			remoteAmount = 500
			balance(23, "pending")
			status = "CANCELED"
			event["status"] = status
			require.Equal(t, 200, hook())
			balance(23, "failed")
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
			status = "DISPUTED"
			event["status"] = status
			require.Equal(t, 200, hook())
			balance(credit+23, "disputed")
			status = "CONFIRMED"
			event["status"] = status
			require.Equal(t, 200, hook())
			balance(credit+23, "success")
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
			event["refundId"] = uuid.NewString()
			event["refundedAmount"] = 300
			require.Equal(t, 200, hook())
			event["refundedAmount"] = 100
			require.Equal(t, 200, hook())
			balance(credit*2/5+23, "partially_refunded")
			status = "CHARGEBACKED"
			event["status"] = status
			delete(event, "refundId")
			delete(event, "refundedAmount")
			delete(event, "refundStatus")
			require.Equal(t, 200, hook())
			require.Equal(t, 200, hook())
			balance(23, "refunded")
			status = "CONFIRMED"
			event["status"] = status
			require.Equal(t, 200, hook())
			balance(23, "refunded")

			// Lost callback: an owner-initiated check alone must verify and credit once.
			trade = "SM-" + strings.ReplaceAll(uuid.NewString(), "-", "")
			link, payment = uuid.NewString(), uuid.NewString()
			order := &model.PlategaOrder{TradeNo: trade, MerchantID: merchant, Kopecks: 50000, ExpiresAt: common.GetTimestamp() + 60}
			top := &model.TopUp{UserId: user.Id, Amount: 123, Money: 500, TradeNo: trade, PaymentMethod: model.PaymentMethodPlatega, PaymentProvider: model.PaymentProviderPlatega, Status: common.TopUpStatusPending}
			require.NoError(t, model.ReservePlatega(order, top))
			require.NoError(t, model.SavePlategaLink(trade, link, "https://checkout.example/recover"))
			status = "PENDING"
			request(CheckPlatega, gin.H{"trade_no": trade}, user.Id, true)
			balance(23, "pending")
			status = "CONFIRMED"
			request(CheckPlatega, gin.H{"trade_no": trade}, user.Id, true)
			request(CheckPlatega, gin.H{"trade_no": trade}, user.Id, true)
			balance(146, "success")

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
			assert.Contains(t, info, `"maximum":834818`)
			tooHigh := cfg
			tooHigh.Minimum = 834_819
			request(SavePlatega, tooHigh, user.Id, false)
			assert.Equal(t, cfg.Minimum, plategaSettings().Minimum)
			link, payment = uuid.NewString(), uuid.NewString()
			attempts, expectedAmount, remoteAmount = 0, "834.82", 834.82
			usd := gin.H{"request_id": uuid.NewString(), "rate": "83.4818", "usd_cents": 1000}
			request(RequestPlategaPay, usd, user.Id, false)
			usd["expected_kopecks"] = 83481
			request(RequestPlategaPay, usd, user.Id, false)
			usd["expected_kopecks"] = 83482
			usd["rubles"] = 500
			request(RequestPlategaPay, usd, user.Id, false)
			delete(usd, "rubles")
			require.Zero(t, attempts)
			request(RequestPlategaPay, usd, user.Id, false)
			request(RequestPlategaPay, usd, user.Id, true)
			request(RequestPlategaPay, usd, user.Id, true)
			require.Equal(t, 2, attempts)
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
			event = gin.H{"id": payment, "paymentLinkId": link, "payload": trade, "status": status, "amount": 834.81, "currency": "RUB"}
			require.Equal(t, 400, hook())
			balance(146, "pending")
			event["amount"] = 834.82
			require.Equal(t, 200, hook())
			require.Equal(t, 200, hook())
			balance(146+2*credit, "success")
			status = "PARTIALLY_REFUNDED"
			event["status"], event["refundId"], event["refundStatus"], event["refundedAmount"] = status, uuid.NewString(), "Succeeded", 417.41
			require.Equal(t, 200, hook())
			require.Equal(t, 200, hook())
			balance(146+credit, "partially_refunded")
			cbr.Transport = plategaTransport(func(*http.Request) (*http.Response, error) { return nil, io.ErrUnexpectedEOF })
			request(SavePlatega, cfg, user.Id, false)
			cfg.AutoRate = false
			request(SavePlatega, cfg, user.Id, true)
			require.Equal(t, "50", plategaCheckoutSettings().Rate)
		})
	}
}

func TestPlategaInputs(t *testing.T) {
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
			err := (plategaConfig{}).request(t.Context(), "", "", input, &output)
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
		{1000000, "100", 5000000000},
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
	for _, cents := range []int64{0, -1, 1000001, 1<<63 - 1} {
		_, _, err := cfg.dollarCheckout(cents)
		require.Error(t, err)
	}
	for _, cents := range []int64{1, 1000000} {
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

package controller

import (
	"maps"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/SuperMind/supermind/common"
	"github.com/SuperMind/supermind/setting"
	"github.com/SuperMind/supermind/setting/operation_setting"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestFormatWaffoPancakeAmount_UsesDisplayPriceString(t *testing.T) {
	testCases := []struct {
		name     string
		amount   float64
		expected string
	}{
		{name: "whole amount", amount: 29, expected: "29.00"},
		{name: "decimal amount", amount: 29.9, expected: "29.90"},
		{name: "round half up to cents", amount: 29.999, expected: "30.00"},
	}

	for _, tc := range testCases {
		t.Run(tc.name, func(t *testing.T) {
			require.Equal(t, tc.expected, formatWaffoPancakeAmount(tc.amount))
		})
	}
}

func TestGetWaffoPancakePayMoney(t *testing.T) {
	originalUnitPrice := setting.WaffoPancakeUnitPrice
	originalQuotaDisplayType := operation_setting.GetGeneralSetting().QuotaDisplayType
	originalDiscounts := make(map[int]float64, len(operation_setting.GetPaymentSetting().AmountDiscount))
	maps.Copy(originalDiscounts, operation_setting.GetPaymentSetting().AmountDiscount)
	originalTopupGroupRatio := common.TopupGroupRatio2JSONString()

	t.Cleanup(func() {
		setting.WaffoPancakeUnitPrice = originalUnitPrice
		operation_setting.GetGeneralSetting().QuotaDisplayType = originalQuotaDisplayType
		operation_setting.GetPaymentSetting().AmountDiscount = originalDiscounts
		require.NoError(t, common.UpdateTopupGroupRatioByJSONString(originalTopupGroupRatio))
	})

	setting.WaffoPancakeUnitPrice = 2.5
	operation_setting.GetPaymentSetting().AmountDiscount = map[int]float64{
		10:                           0.8,
		int(common.QuotaPerUnit * 3): 0.5,
		20:                           0,
	}
	require.NoError(t, common.UpdateTopupGroupRatioByJSONString(`{"default":1,"vip":1.2}`))

	testCases := []struct {
		name             string
		amount           int64
		group            string
		quotaDisplayType string
		expected         float64
	}{
		{
			name:             "currency display applies unit price group ratio and discount",
			amount:           10,
			group:            "vip",
			quotaDisplayType: operation_setting.QuotaDisplayTypeUSD,
			expected:         24,
		},
		{
			name:             "tokens display converts quota to display units before pricing",
			amount:           int64(common.QuotaPerUnit * 3),
			group:            "vip",
			quotaDisplayType: operation_setting.QuotaDisplayTypeTokens,
			expected:         4.5,
		},
		{
			name:             "tokens display charges only the whole units that are credited",
			amount:           int64(common.QuotaPerUnit*3 + common.QuotaPerUnit/2),
			group:            "vip",
			quotaDisplayType: operation_setting.QuotaDisplayTypeTokens,
			expected:         9,
		},
		{
			name:             "non-positive discount falls back to no discount",
			amount:           20,
			group:            "default",
			quotaDisplayType: operation_setting.QuotaDisplayTypeUSD,
			expected:         50,
		},
	}

	for _, tc := range testCases {
		t.Run(tc.name, func(t *testing.T) {
			operation_setting.GetGeneralSetting().QuotaDisplayType = tc.quotaDisplayType
			amount, err := validateTopUpQuota(tc.amount, topUpMinimum{quantity: 1})
			require.NoError(t, err)
			actual := getWaffoPancakePayMoney(amount, tc.group)
			require.InDelta(t, tc.expected, actual, 0.000001)
		})
	}
}

// The catalog probe must take the merchant private key only from the JSON
// body; a key in the query string ends up in access and proxy logs.
func TestListWaffoPancakeCatalogTakesCredentialsFromBodyOnly(t *testing.T) {
	gin.SetMode(gin.TestMode)
	originalMerchantID, originalPrivateKey := setting.WaffoPancakeMerchantID, setting.WaffoPancakePrivateKey
	t.Cleanup(func() {
		setting.WaffoPancakeMerchantID, setting.WaffoPancakePrivateKey = originalMerchantID, originalPrivateKey
	})
	setting.WaffoPancakeMerchantID, setting.WaffoPancakePrivateKey = "", ""

	testCases := []struct {
		name     string
		target   string
		body     string
		expected string
	}{
		{
			name:     "query credentials are ignored",
			target:   "/api/option/waffo-pancake/catalog?merchant_id=MER_1&private_key=not-a-key",
			expected: "Waffo Pancake credentials are not configured",
		},
		{
			name:     "body credentials are used",
			target:   "/api/option/waffo-pancake/catalog",
			body:     `{"merchant_id":"MER_1","private_key":"not-a-key"}`,
			expected: "Failed to fetch the catalog",
		},
	}
	for _, tc := range testCases {
		t.Run(tc.name, func(t *testing.T) {
			recorder := httptest.NewRecorder()
			c, _ := gin.CreateTestContext(recorder)
			c.Request = httptest.NewRequest(http.MethodPost, tc.target, strings.NewReader(tc.body))
			c.Request.Header.Set("Content-Type", "application/json")

			ListWaffoPancakeCatalog(c)

			require.Equal(t, http.StatusOK, recorder.Code)
			var body map[string]any
			require.NoError(t, common.Unmarshal(recorder.Body.Bytes(), &body))
			assert.Equal(t, "error", body["message"])
			assert.Equal(t, tc.expected, body["data"])
		})
	}
}

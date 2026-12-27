package controller

import (
	"bytes"
	"fmt"
	"math"
	"net/http"
	"net/http/httptest"
	"os"
	"strconv"
	"strings"
	"testing"

	"github.com/SuperMind/supermind/common"
	"github.com/SuperMind/supermind/constant"
	"github.com/SuperMind/supermind/i18n"
	"github.com/SuperMind/supermind/middleware"
	"github.com/SuperMind/supermind/model"
	"github.com/SuperMind/supermind/pkg/billingexpr"
	"github.com/SuperMind/supermind/pkg/jsplugin"
	relaycommon "github.com/SuperMind/supermind/relay/common"
	"github.com/SuperMind/supermind/relay/helper"
	"github.com/SuperMind/supermind/relaykit/types"
	"github.com/SuperMind/supermind/service"
	"github.com/SuperMind/supermind/setting/config"
	"github.com/SuperMind/supermind/setting/operation_setting"
	"github.com/SuperMind/supermind/setting/ratio_setting"
	"github.com/alicebob/miniredis/v2"
	"github.com/gin-gonic/gin"
	"github.com/go-redis/redis/v8"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestBillingStatLookupErrors(t *testing.T) {
	previous := common.DisplayTokenStatEnabled
	t.Cleanup(func() { common.DisplayTokenStatEnabled = previous })
	for _, perKeyStats := range []bool{true, false} {
		common.DisplayTokenStatEnabled = perKeyStats
		for name, handler := range map[string]gin.HandlerFunc{"subscription": GetSubscription, "usage": GetUsage} {
			t.Run(fmt.Sprintf("%s/per-key stats %t", name, perKeyStats), func(t *testing.T) {
				rec := httptest.NewRecorder()
				ctx, _ := gin.CreateTestContext(rec)
				require.NotPanics(t, func() { handler(ctx) })
				var result struct{ Error types.OpenAIError }
				require.NoError(t, common.Unmarshal(rec.Body.Bytes(), &result))
				require.NotEmpty(t, result.Error.Type)
			})
		}
	}
}

// With per-key stats off, the OpenAI-compatible billing endpoints give the
// account's balance only to a key whose owner allowed it; any other key gets
// its own limit (OWASP ASVS 5.0.0 8.2.3, field-level access).
func TestBillingEndpointsShowAccountBalanceOnlyToAllowedKeys(t *testing.T) {
	database := modelManagementDB(t, "sqlite", "")
	require.NoError(t, database.AutoMigrate(&model.Token{}))
	generalSetting := operation_setting.GetGeneralSetting()
	previousStats, previousUnit, previousDisplay := common.DisplayTokenStatEnabled, common.QuotaPerUnit, generalSetting.QuotaDisplayType
	t.Cleanup(func() {
		common.DisplayTokenStatEnabled, common.QuotaPerUnit, generalSetting.QuotaDisplayType = previousStats, previousUnit, previousDisplay
	})
	common.QuotaPerUnit = 500000
	generalSetting.QuotaDisplayType = operation_setting.QuotaDisplayTypeUSD
	owner := model.User{Username: "balance-owner", AffCode: "balance-owner", Quota: 900000, UsedQuota: 100000}
	require.NoError(t, database.Create(&owner).Error)
	newKey := func(name string, allowBalance, unlimited bool) model.Token {
		token := model.Token{
			UserId: owner.Id, Name: name, Key: strings.Repeat(name[:1], 48), Status: common.TokenStatusEnabled,
			RemainQuota: 200000, UsedQuota: 50000, AllowUserQuotaQuery: allowBalance, UnlimitedQuota: unlimited,
		}
		require.NoError(t, database.Create(&token).Error)
		return token
	}
	allowed, private := newKey("allowed", true, false), newKey("private", false, false)
	// Each user's default key is unlimited and allowed (controller/user.go).
	unlimitedAllowed, unlimitedPrivate := newKey("default", true, true), newKey("no-limit private", false, true)
	const unlimitedKeyLimitUSD = 100000000

	tests := []struct {
		name         string
		perKeyStats  bool
		token        model.Token
		wantLimitUSD float64
		wantUsage    float64 // hundredths of a dollar
	}{
		{"per-key stats off, the key allows the balance", false, allowed, 2, 20},
		{"per-key stats off, the key keeps the balance private", false, private, 0.5, 10},
		{"per-key stats off, an unlimited key allows the balance", false, unlimitedAllowed, 2, 20},
		{"per-key stats off, an unlimited key keeps the balance private", false, unlimitedPrivate, unlimitedKeyLimitUSD, 10},
		{"per-key stats on, the key allows the balance", true, allowed, 0.5, 10},
		{"per-key stats on, the key keeps the balance private", true, private, 0.5, 10},
		{"per-key stats on, an unlimited key allows the balance", true, unlimitedAllowed, unlimitedKeyLimitUSD, 10},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			common.DisplayTokenStatEnabled = tc.perKeyStats
			call := func(handler gin.HandlerFunc) []byte {
				recorder := httptest.NewRecorder()
				ctx, _ := gin.CreateTestContext(recorder)
				ctx.Set("id", owner.Id)
				ctx.Set("token_id", tc.token.Id)
				ctx.Set("token_key", tc.token.Key)
				common.SetContextKey(ctx, constant.ContextKeyTokenShowsBalance, tc.token.AllowUserQuotaQuery)
				handler(ctx)
				require.Equal(t, http.StatusOK, recorder.Code)
				return recorder.Body.Bytes()
			}

			var subscription OpenAISubscriptionResponse
			require.NoError(t, common.Unmarshal(call(GetSubscription), &subscription))
			assert.InDelta(t, tc.wantLimitUSD, subscription.HardLimitUSD, 1e-9)

			var usage OpenAIUsageResponse
			require.NoError(t, common.Unmarshal(call(GetUsage), &usage))
			assert.InDelta(t, tc.wantUsage, usage.TotalUsage, 1e-9)
		})
	}
}

func TestBillingBalancesDatabaseMatrix(t *testing.T) {
	settings := operation_setting.GetGeneralSetting()
	previousStats, previousUnit, previousDisplay := common.DisplayTokenStatEnabled, common.QuotaPerUnit, settings.QuotaDisplayType
	t.Cleanup(func() {
		common.DisplayTokenStatEnabled, common.QuotaPerUnit, settings.QuotaDisplayType = previousStats, previousUnit, previousDisplay
	})
	common.DisplayTokenStatEnabled, common.QuotaPerUnit, settings.QuotaDisplayType = false, 500000, operation_setting.QuotaDisplayTypeUSD
	for _, dialect := range []struct{ kind, env string }{{"sqlite", ""}, {"mysql", "TEST_MYSQL_DSN"}, {"postgres", "TEST_POSTGRES_DSN"}} {
		t.Run(dialect.kind, func(t *testing.T) {
			if dialect.env != "" && os.Getenv(dialect.env) == "" {
				t.Skip("set " + dialect.env + " to run this database")
			}
			db := modelManagementDB(t, dialect.kind, os.Getenv(dialect.env))
			require.NoError(t, db.AutoMigrate(&model.Token{}))
			cache := miniredis.RunT(t)
			previousClient := common.RDB
			common.RedisEnabled = true
			common.RDB = redis.NewClient(&redis.Options{Addr: cache.Addr()})
			t.Cleanup(func() {
				_ = common.RDB.Close()
				common.RDB, common.RedisEnabled = previousClient, false
			})

			owner := model.User{Username: "balance", AffCode: "balance", Quota: 7500, Status: common.UserStatusEnabled, AuthVersion: 1}
			require.NoError(t, db.Create(&owner).Error)
			token := model.Token{UserId: owner.Id, Key: "usagekey", Status: common.TokenStatusEnabled, ExpiredTime: -1, RemainQuota: 15000, AllowUserQuotaQuery: true}
			require.NoError(t, db.Create(&token).Error)
			_, err := model.GetUserCache(owner.Id)
			require.NoError(t, err)
			_, err = model.GetTokenByKey(token.Key, false)
			require.NoError(t, err)

			// A charge committed while Redis DEL was unavailable.
			require.NoError(t, db.Model(&owner).Updates(map[string]any{"quota": 2500, "used_quota": 5000}).Error)
			require.NoError(t, db.Model(&token).Updates(map[string]any{"remain_quota": 10000, "used_quota": 5000}).Error)
			cached, err := model.GetUserQuota(owner.Id, false)
			require.NoError(t, err)
			require.Equal(t, 7500, cached)
			cachedKey, err := model.GetTokenByKey(token.Key, false)
			require.NoError(t, err)
			require.Equal(t, 15000, cachedKey.RemainQuota)

			const usagePath = "/api/usage/token/"
			const subscriptionPath = "/v1/dashboard/billing/subscription"
			const spentPath = "/v1/dashboard/billing/usage"
			router := gin.New()
			router.GET(usagePath, middleware.TokenAuthReadOnly(), GetTokenUsage)
			router.GET(subscriptionPath, middleware.TokenAuth(), GetSubscription)
			router.GET(spentPath, middleware.TokenAuth(), GetUsage)
			get := func(path string) []byte {
				t.Helper()
				recorder := httptest.NewRecorder()
				request := httptest.NewRequest(http.MethodGet, path, nil)
				request.Header.Set("Authorization", "Bearer sk-usagekey")
				router.ServeHTTP(recorder, request)
				require.Equal(t, http.StatusOK, recorder.Code)
				return recorder.Body.Bytes()
			}
			for _, balance := range []int{2500, 8500} {
				if balance == 8500 {
					// A later credit also missed invalidation.
					require.NoError(t, db.Model(&owner).Update("quota", balance).Error)
				}
				var usage struct {
					Data struct {
						Available int `json:"total_available"`
						Used      int `json:"total_used"`
						User      struct {
							Available int `json:"total_available"`
							Used      int `json:"total_used"`
						} `json:"user_quota"`
					}
				}
				require.NoError(t, common.Unmarshal(get(usagePath), &usage))
				assert.Equal(t, 10000, usage.Data.Available)
				assert.Equal(t, 5000, usage.Data.Used)
				assert.Equal(t, balance, usage.Data.User.Available)
				assert.Equal(t, 5000, usage.Data.User.Used)
				var subscription OpenAISubscriptionResponse
				require.NoError(t, common.Unmarshal(get(subscriptionPath), &subscription))
				assert.InDelta(t, float64(balance+5000)/common.QuotaPerUnit, subscription.HardLimitUSD, 1e-9)
			}

			require.NoError(t, db.Model(&token).Update("allow_user_quota_query", false).Error)
			private := string(get(usagePath))
			assert.Contains(t, private, "total_available")
			assert.NotContains(t, private, "user_quota")
			var subscription OpenAISubscriptionResponse
			require.NoError(t, common.Unmarshal(get(subscriptionPath), &subscription))
			assert.InDelta(t, 0.03, subscription.HardLimitUSD, 1e-9)

			// A grant made after the cached authorization must wait for refresh.
			cache.FlushAll()
			cachedKey, err = model.GetTokenByKey(token.Key, false)
			require.NoError(t, err)
			require.False(t, cachedKey.AllowUserQuotaQuery)
			require.NoError(t, db.Model(&token).Update("allow_user_quota_query", true).Error)
			private = string(get(usagePath))
			assert.Contains(t, private, "total_available")
			assert.NotContains(t, private, "user_quota")
			subscription = OpenAISubscriptionResponse{}
			require.NoError(t, common.Unmarshal(get(subscriptionPath), &subscription))
			assert.InDelta(t, 0.03, subscription.HardLimitUSD, 1e-9)

			require.NoError(t, db.Model(&token).Update("allow_ips", "203.0.113.0/24").Error)
			assert.NotContains(t, string(get(usagePath)), "total_available")
			assert.NotContains(t, string(get(subscriptionPath)), "hard_limit_usd")
			require.NoError(t, db.Model(&token).Update("allow_ips", "").Error)

			// A stale cache entry must not expose a replacement key's counters.
			require.NoError(t, db.Model(&token).Update("key", "USAGEKEY").Error)
			assert.NotContains(t, string(get(usagePath)), "total_available")
			assert.NotContains(t, string(get(subscriptionPath)), "hard_limit_usd")
			require.NoError(t, db.Model(&token).Update("key", "usagekey").Error)
			cache.FlushAll()
			assert.Contains(t, string(get(spentPath)), "total_usage")
			require.NoError(t, db.Delete(&owner).Error)
			assert.NotContains(t, string(get(spentPath)), "total_usage")
		})
	}
}

func TestCheckinRewardOptionAcceptsOnlyTypedCheckinFields(t *testing.T) {
	db := modelManagementDB(t, "sqlite", "")
	settings := operation_setting.GetCheckinSetting()
	previous, previousUnit := *settings, common.QuotaPerUnit
	t.Cleanup(func() { *settings, common.QuotaPerUnit = previous, previousUnit })
	common.QuotaPerUnit = 500_000
	*settings = operation_setting.CheckinSetting{MinQuota: 1000, MaxQuota: 2000}

	for _, tc := range []struct {
		value any
		ok    bool
	}{
		{map[string]any{"min_quota": 2500, "max_quota": 3000, "enabled": true}, true},
		{map[string]any{"min_quota": 1250, "enabled": "false"}, false},
		{map[string]any{"min_quota": nil, "max_quota": 4000}, false},
		{map[string]any{"max_quota": 4000, "unknown": 2}, false},
		{map[string]any{"enabled": false, "max_quota": 1.5}, false},
		{map[string]any{}, false},
		{"{}", false},
	} {
		var reply struct{ Success bool }
		modelManagementRequest(t, UpdateOption, http.MethodPut, "/api/option/", OptionUpdateRequest{
			Key: "checkin_setting.rewards", Value: tc.value,
		}, &reply)
		require.Equal(t, tc.ok, reply.Success, "submitted %v", tc.value)
		assert.Equal(t, operation_setting.CheckinSetting{Enabled: true, MinQuota: 2500, MaxQuota: 3000}, *settings)
	}
	var saved []model.Option
	require.NoError(t, db.Find(&saved).Error)
	assert.ElementsMatch(t, []model.Option{
		{Key: "checkin_setting.min_quota", Value: "2500"},
		{Key: "checkin_setting.max_quota", Value: "3000"},
		{Key: "checkin_setting.enabled", Value: "true"},
	}, saved)
}

func TestWalletReferralDisplayOption(t *testing.T) {
	database := modelManagementDB(t, "sqlite", "")
	settings := operation_setting.GetGeneralSetting()
	previous := settings.ShowWalletReferrals
	t.Cleanup(func() { settings.ShowWalletReferrals = previous })
	const key = "general_setting.show_wallet_referrals"
	assert.Equal(t, "true", config.GlobalConfig.ExportAllConfigs()[key])
	require.Error(t, model.UpdateOption(key, "not-a-boolean"))
	user := model.User{Username: "referrer", AffCode: "referrer", AffQuota: 400, AffHistoryQuota: 600}
	require.NoError(t, database.Create(&user).Error)
	for _, visible := range []bool{false, true} {
		require.NoError(t, model.UpdateOption(key, strconv.FormatBool(visible)))
		var saved model.Option
		require.NoError(t, database.First(&saved, &model.Option{Key: key}).Error)
		assert.Equal(t, strconv.FormatBool(visible), saved.Value)
		recorder := httptest.NewRecorder()
		ctx, _ := gin.CreateTestContext(recorder)
		ctx.Request = httptest.NewRequest(http.MethodGet, "/api/status", nil)
		GetStatus(ctx)
		var payload struct {
			Data map[string]any `json:"data"`
		}
		require.NoError(t, common.Unmarshal(recorder.Body.Bytes(), &payload))
		assert.Equal(t, visible, payload.Data["show_wallet_referrals"])
		var current model.User
		require.NoError(t, database.First(&current, user.Id).Error)
		assert.Equal(t, 400, current.AffQuota)
		assert.Equal(t, 600, current.AffHistoryQuota)
	}
}

func TestUpdateOptionRejectsInvalidTaskBillingExpressions(t *testing.T) {
	const pluginKey = "billing-save-probe"
	const modelName = "billing-save-model"
	source := `
export const meta = {
  apiVersion: 1, key: "billing-save-probe", name: "Billing Save Probe", version: "1.0.0", author: {name: "Test"},
  models: ["billing-save-model"], fetchMode: "per_task",
  usageSchema: {seconds: {type: "number", unit: "second"}}
};
export function buildSubmitRequest() { return {}; }
export function parseSubmitResponse() { return {}; }
export function buildQueryRequest() { return {}; }
export function parseTaskResult() { return {}; }
`
	_, err := jsplugin.DefaultRegistry.Register(source, jsplugin.Options{})
	require.NoError(t, err)
	t.Cleanup(func() { _ = jsplugin.DefaultRegistry.Unregister(pluginKey) })

	tests := []struct {
		name       string
		expression string
		errorText  string
	}{
		{
			name:       "invalid syntax",
			expression: `tier("base",`,
			errorText:  "expr compile error",
		},
		{
			name:       "undeclared usage key",
			expression: `tier("base", u("clips") * 0.1)`,
			errorText:  `usage key \"clips\" is not declared`,
		},
	}

	for _, testCase := range tests {
		t.Run(testCase.name, func(t *testing.T) {
			expressions, marshalErr := common.Marshal(map[string]string{modelName: testCase.expression})
			require.NoError(t, marshalErr)
			body, marshalErr := common.Marshal(OptionUpdateRequest{
				Key:   "billing_setting.billing_expr",
				Value: string(expressions),
			})
			require.NoError(t, marshalErr)
			recorder := httptest.NewRecorder()
			context, _ := gin.CreateTestContext(recorder)
			context.Request = httptest.NewRequest(http.MethodPut, "/api/option/", strings.NewReader(string(body)))

			UpdateOption(context)

			assert.Equal(t, http.StatusOK, recorder.Code)
			assert.Contains(t, recorder.Body.String(), `"success":false`)
			assert.Contains(t, recorder.Body.String(), modelName)
			assert.Contains(t, recorder.Body.String(), testCase.errorText)
		})
	}
}

func TestUpdateOptionRejectsUsageExpressionWithoutTaskPlugin(t *testing.T) {
	const modelName = "billing-save-model-without-plugin"
	expressions, err := common.Marshal(map[string]string{
		modelName: `u("mode") == "std" ? 1 : 2`,
	})
	require.NoError(t, err)
	body, err := common.Marshal(OptionUpdateRequest{
		Key:   "billing_setting.billing_expr",
		Value: string(expressions),
	})
	require.NoError(t, err)
	recorder := httptest.NewRecorder()
	context, _ := gin.CreateTestContext(recorder)
	context.Request = httptest.NewRequest(
		http.MethodPut,
		"/api/option/",
		strings.NewReader(string(body)),
	)

	UpdateOption(context)

	assert.Equal(t, http.StatusOK, recorder.Code)
	assert.Contains(t, recorder.Body.String(), `"success":false`)
	assert.Contains(t, recorder.Body.String(), modelName)
	assert.Contains(t, recorder.Body.String(), "mode")
	assert.Contains(t, recorder.Body.String(), "no task plugin usage schema")
}

func TestUpdateOptionAliasBillingExprUsesPluginSchema(t *testing.T) {
	database := modelManagementDB(t, "sqlite", "")
	require.NoError(t, database.AutoMigrate(&model.Log{}))
	const pluginKey = "billing-alias-probe"
	source := `
export const meta = {
  apiVersion: 1, key: "billing-alias-probe", name: "Billing Alias Probe", version: "1.0.0", author: {name: "Test"},
  models: ["declared-model"], fetchMode: "per_task",
  usageSchema: {seconds: {type: "number", unit: "second"}, image_count: {type: "number", unit: "count"}},
  usageProfiles: [{models: ["declared-model"], schema: {seconds: {type: "number", unit: "second"}}}]
};
export function buildSubmitRequest() { return {}; }
export function parseSubmitResponse() { return {}; }
export function buildQueryRequest() { return {}; }
export function parseTaskResult() { return {}; }
`
	_, err := jsplugin.DefaultRegistry.Register(source, jsplugin.Options{})
	require.NoError(t, err)
	t.Cleanup(func() { _ = jsplugin.DefaultRegistry.Unregister(pluginKey) })

	mapping := `{"alias-model":"declared-model"}`
	require.NoError(t, model.DB.Create(&model.Channel{
		Id:           1,
		Type:         54,
		Key:          "key-1",
		Status:       common.ChannelStatusEnabled,
		Name:         "ch-1",
		Group:        "default",
		Models:       "alias-model,declared-model",
		ModelMapping: &mapping,
	}).Error)
	model.InitChannelCache()

	saved := map[string]string{}
	require.NoError(t, config.GlobalConfig.SaveToDB(func(key, value string) error {
		saved[key] = value
		return nil
	}))
	t.Cleanup(func() {
		require.NoError(t, config.GlobalConfig.LoadFromDB(saved))
	})

	putExpr := func(modelName, expression string) *httptest.ResponseRecorder {
		t.Helper()
		expressions, marshalErr := common.Marshal(map[string]string{modelName: expression})
		require.NoError(t, marshalErr)
		body, marshalErr := common.Marshal(OptionUpdateRequest{
			Key:   "billing_setting.billing_expr",
			Value: string(expressions),
		})
		require.NoError(t, marshalErr)
		recorder := httptest.NewRecorder()
		context, _ := gin.CreateTestContext(recorder)
		context.Request = httptest.NewRequest(http.MethodPut, "/api/option/", strings.NewReader(string(body)))
		UpdateOption(context)
		return recorder
	}

	accepted := putExpr("alias-model", `u("seconds")`)
	assert.Equal(t, http.StatusOK, accepted.Code)
	assert.Contains(t, accepted.Body.String(), `"success":true`)

	rejectedKey := putExpr("alias-model", `u("image_count")`)
	assert.Equal(t, http.StatusOK, rejectedKey.Code)
	assert.Contains(t, rejectedKey.Body.String(), `"success":false`)
	assert.Contains(t, rejectedKey.Body.String(), `usage key \"image_count\" is not declared`)

	rejectedDeclared := putExpr("declared-model", `u("image_count")`)
	assert.Contains(t, rejectedDeclared.Body.String(), `"success":false`)
	assert.Contains(t, rejectedDeclared.Body.String(), `usage key \"image_count\" is not declared`)

	unresolvable := putExpr("unknown-alias-model", `u("seconds")`)
	assert.Equal(t, http.StatusOK, unresolvable.Code)
	assert.Contains(t, unresolvable.Body.String(), `"success":false`)
	assert.Contains(t, unresolvable.Body.String(), "no task plugin usage schema")
}

// Covers configuration persistence, validation, reservation and reconciliation
// through the same public entry points used by the relay.
func TestPreConsumePolicyDatabaseMatrix(t *testing.T) {
	previousConfig := config.GlobalConfig.ExportAllConfigs()
	previousUnit, previousBatch := common.QuotaPerUnit, common.BatchUpdateEnabled
	common.QuotaPerUnit, common.BatchUpdateEnabled = 500000, false
	t.Cleanup(func() {
		require.NoError(t, config.GlobalConfig.LoadFromDB(previousConfig))
		common.QuotaPerUnit, common.BatchUpdateEnabled = previousUnit, previousBatch
	})
	for _, dialect := range []struct{ kind, env string }{{"sqlite", ""}, {"mysql", "TEST_MYSQL_DSN"}, {"postgres", "TEST_POSTGRES_DSN"}} {
		t.Run(dialect.kind, func(t *testing.T) {
			if dialect.env != "" && os.Getenv(dialect.env) == "" {
				t.Skip("set " + dialect.env + " to run this database")
			}
			db := modelManagementDB(t, dialect.kind, os.Getenv(dialect.env))
			require.NoError(t, db.AutoMigrate(&model.Token{}, &model.WalletReservation{}))
			for key, value := range map[string]string{
				"quota_setting.trust_quota_usd":               "10.5",
				"quota_setting.pre_consume_multiplier":        "1.5",
				"quota_setting.pre_consume_completion_tokens": "2048",
			} {
				var response struct{ Success bool }
				modelManagementRequest(t, UpdateOption, http.MethodPut, "/api/option/", OptionUpdateRequest{Key: key, Value: value}, &response)
				require.True(t, response.Success)
				var saved model.Option
				require.NoError(t, db.Where(&model.Option{Key: key}).First(&saved).Error)
				assert.Equal(t, value, saved.Value)
			}
			var savedOptions []model.Option
			require.NoError(t, db.Find(&savedOptions).Error)
			stored := map[string]string{}
			for _, option := range savedOptions {
				stored[option.Key] = option.Value
			}
			for range 2 {
				operation_setting.GetQuotaSetting().TrustQuotaUSD = 10
				operation_setting.GetQuotaSetting().PreConsumeMultiplier = 1
				operation_setting.GetQuotaSetting().PreConsumeCompletionTokens = 4096
				require.NoError(t, config.GlobalConfig.LoadFromDB(stored))
				assert.Equal(t, 10.5, operation_setting.GetQuotaSetting().TrustQuotaUSD)
				assert.Equal(t, 1.5, operation_setting.GetQuotaSetting().PreConsumeMultiplier)
				assert.Equal(t, 2048, operation_setting.GetQuotaSetting().PreConsumeCompletionTokens)
			}
			for _, tc := range []struct{ key, value string }{
				{"trust_quota_usd", "-1"}, {"trust_quota_usd", "NaN"}, {"trust_quota_usd", "+Inf"},
				{"pre_consume_multiplier", "0"}, {"pre_consume_multiplier", "-0.5"},
				{"pre_consume_multiplier", "NaN"}, {"pre_consume_multiplier", "Inf"},
				{"pre_consume_multiplier", "1e309"}, {"pre_consume_multiplier", ""},
				{"pre_consume_completion_tokens", "-1"}, {"pre_consume_completion_tokens", "1.5"},
				{"pre_consume_completion_tokens", "1000001"}, {"pre_consume_completion_tokens", ""},
			} {
				key := "quota_setting." + tc.key
				var response struct{ Success bool }
				modelManagementRequest(t, UpdateOption, http.MethodPut, "/api/option/", OptionUpdateRequest{Key: key, Value: tc.value}, &response)
				assert.False(t, response.Success, "%s=%q", key, tc.value)
				var saved model.Option
				require.NoError(t, db.Where(&model.Option{Key: key}).First(&saved).Error)
				assert.Equal(t, stored[key], saved.Value, "invalid saves must preserve the previous value")
			}
			require.NoError(t, config.GlobalConfig.LoadFromDB(map[string]string{
				"billing_setting.billing_mode":    `{"policy-model":"tiered_expr"}`,
				"billing_setting.billing_expr":    `{"policy-model":"tier(\"base\", p * 3 + c * 15)"}`,
				"group_ratio_setting.group_ratio": `{"default":1}`,
			}))
			// p*3 + c*15 at QuotaPerUnit 500000: 1000 input tokens cost 1500 and
			// every 100 output tokens 750. Settlement bills 1000 in and 100 out.
			cases := []struct {
				name                  string
				threshold, multiplier float64
				wallet, token         int
				force, unlimited      bool
				defaultOutput         int
				requestOutput         int
				wantHeld              int
			}{
				{"above threshold", 10, 1, 5500000, 5500000, false, false, 0, 0, 0},
				{"custom threshold", 20, 1, 5500000, 5500000, false, false, 0, 0, 1500},
				{"zero disables bypass", 0, 1, 5500000, 5500000, false, false, 0, 0, 1500},
				{"wallet equals threshold", 10, 1, 5000000, 5500000, false, false, 0, 0, 1500},
				{"token equals threshold", 10, 1, 5500000, 5000000, false, false, 0, 0, 1500},
				{"fractional threshold", 10.5, 1, 5250001, 5250001, false, false, 0, 0, 0},
				{"unlimited token", 10, 1, 5500000, 0, false, true, 0, 0, 0},
				{"forced reservation", 10, 1, 5500000, 5500000, true, false, 0, 0, 1500},
				{"half input cost", 0, 0.5, 100000, 100000, false, false, 0, 0, 750},
				{"fractional multiple refunds excess", 0, 2.5, 100000, 100000, false, false, 0, 0, 3750},
				{"default output reserved", 0, 1, 100000, 100000, false, false, 100, 0, 2250},
				{"request output limit replaces default", 0, 1, 100000, 100000, false, false, 100, 200, 3000},
				{"multiplier covers output", 0, 2, 100000, 100000, false, false, 100, 0, 4500},
			}
			for i, tc := range cases {
				t.Run(tc.name, func(t *testing.T) {
					require.NoError(t, model.UpdateOption("quota_setting.trust_quota_usd", strconv.FormatFloat(tc.threshold, 'f', -1, 64)))
					require.NoError(t, model.UpdateOption("quota_setting.pre_consume_multiplier", strconv.FormatFloat(tc.multiplier, 'f', -1, 64)))
					require.NoError(t, model.UpdateOption("quota_setting.pre_consume_completion_tokens", strconv.Itoa(tc.defaultOutput)))
					user := model.User{Username: fmt.Sprintf("policy-user-%d", i), Quota: tc.wallet, Group: "default", AffCode: fmt.Sprintf("policy-aff-%d", i)}
					require.NoError(t, db.Create(&user).Error)
					token := model.Token{UserId: user.Id, Key: fmt.Sprintf("policy-token-%d", i), RemainQuota: tc.token, UnlimitedQuota: tc.unlimited}
					require.NoError(t, db.Create(&token).Error)
					ctx, _ := gin.CreateTestContext(httptest.NewRecorder())
					ctx.Request = httptest.NewRequest(http.MethodPost, "/v1/chat/completions", nil)
					ctx.Set("token_quota", tc.token)
					info := &relaycommon.RelayInfo{UserId: user.Id, TokenId: token.Id, TokenKey: token.Key, TokenUnlimited: tc.unlimited, ForcePreConsume: tc.force, OriginModelName: "policy-model", UserGroup: "default", UsingGroup: "default", BillingRequestInput: &billingexpr.RequestInput{}}
					info.UserSetting.BillingPreference = "wallet_only"
					info.SetRequestMaxOutputTokens(tc.requestOutput)
					price, err := helper.ModelPriceHelper(ctx, info, 1000)
					require.NoError(t, err)
					require.Nil(t, service.PreConsumeBilling(ctx, price.QuotaToPreConsume, info))
					assert.Equal(t, tc.wantHeld, info.FinalPreConsumedQuota)
					require.NoError(t, db.First(&user, user.Id).Error)
					assert.Equal(t, tc.wallet-tc.wantHeld, user.Quota)
					if !tc.unlimited {
						require.NoError(t, db.First(&token, token.Id).Error)
						assert.Equal(t, tc.token-tc.wantHeld, token.RemainQuota)
					}
					_, actual, _ := service.TryTieredSettle(info, billingexpr.TokenParams{P: 1000, C: 100, Len: 1000})
					assert.Equal(t, 2250, actual)
					require.NoError(t, info.Billing.Settle(actual))
					require.NoError(t, info.Billing.Settle(actual))
					require.NoError(t, db.First(&user, user.Id).Error)
					assert.Equal(t, tc.wallet-actual, user.Quota)
					if !tc.unlimited {
						require.NoError(t, db.First(&token, token.Id).Error)
						assert.Equal(t, tc.token-actual, token.RemainQuota)
					}
				})
			}

			// Parallel requests each hold their output reservation, so the
			// wallet admits only as many as it can pay for in full.
			t.Run("held reservations cap parallel requests", func(t *testing.T) {
				require.NoError(t, i18n.Init())
				require.NoError(t, model.UpdateOption("quota_setting.trust_quota_usd", "0"))
				require.NoError(t, model.UpdateOption("quota_setting.pre_consume_multiplier", "1"))
				require.NoError(t, model.UpdateOption("quota_setting.pre_consume_completion_tokens", "100"))
				user := model.User{Username: "policy-parallel", Quota: 5000, Group: "default", AffCode: "policy-parallel-aff"}
				require.NoError(t, db.Create(&user).Error)
				token := model.Token{UserId: user.Id, Key: "policy-parallel-token", UnlimitedQuota: true}
				require.NoError(t, db.Create(&token).Error)
				admitted := 0
				for range 4 {
					ctx, _ := gin.CreateTestContext(httptest.NewRecorder())
					ctx.Request = httptest.NewRequest(http.MethodPost, "/v1/chat/completions", nil)
					info := &relaycommon.RelayInfo{UserId: user.Id, TokenId: token.Id, TokenKey: token.Key, TokenUnlimited: true, OriginModelName: "policy-model", UserGroup: "default", UsingGroup: "default", BillingRequestInput: &billingexpr.RequestInput{}}
					info.UserSetting.BillingPreference = "wallet_only"
					price, err := helper.ModelPriceHelper(ctx, info, 1000)
					require.NoError(t, err)
					if service.PreConsumeBilling(ctx, price.QuotaToPreConsume, info) == nil {
						admitted++
					}
				}
				assert.Equal(t, 2, admitted, "a 5000 wallet pays for two reservations of 2250")
				require.NoError(t, db.First(&user, user.Id).Error)
				assert.Equal(t, 500, user.Quota)
			})
		})
	}
}

func TestPreConsumeMultiplierRejectsInvalidRuntimeAndOverflow(t *testing.T) {
	previous := config.GlobalConfig.ExportAllConfigs()
	t.Cleanup(func() { require.NoError(t, config.GlobalConfig.LoadFromDB(previous)) })
	require.NoError(t, config.GlobalConfig.LoadFromDB(map[string]string{
		"billing_setting.billing_mode":    `{"policy-overflow":"tiered_expr"}`,
		"billing_setting.billing_expr":    `{"policy-overflow":"tier(\"base\", p * 3)"}`,
		"group_ratio_setting.group_ratio": `{"default":1}`,
	}))
	for _, multiplier := range []float64{0, -0.5, math.NaN(), math.Inf(1), math.MaxFloat64} {
		operation_setting.GetQuotaSetting().PreConsumeMultiplier = multiplier
		ctx, _ := gin.CreateTestContext(httptest.NewRecorder())
		ctx.Request = httptest.NewRequest(http.MethodPost, "/v1/chat/completions", nil)
		info := &relaycommon.RelayInfo{OriginModelName: "policy-overflow", UserGroup: "default", UsingGroup: "default", BillingRequestInput: &billingexpr.RequestInput{}}
		_, err := helper.ModelPriceHelper(ctx, info, 1000)
		require.Error(t, err)
		assert.Nil(t, info.Billing)
	}
}

// A negative group ratio would turn a charge into a credit, whichever key
// carries it: the legacy option names or the group_ratio_setting fields.
func TestUpdateOptionRejectsNegativeGroupRatios(t *testing.T) {
	for _, test := range []struct{ key, value string }{
		{key: "GroupRatio", value: `{"vip":-0.5}`},
		{key: "group_ratio_setting.group_ratio", value: `{"vip":-0.5}`},
		{key: "GroupGroupRatio", value: `{"default":{"vip":-0.5}}`},
		{key: "group_ratio_setting.group_group_ratio", value: `{"default":{"vip":-0.5}}`},
	} {
		t.Run(test.key, func(t *testing.T) {
			body, err := common.Marshal(map[string]string{"key": test.key, "value": test.value})
			require.NoError(t, err)
			response := httptest.NewRecorder()
			ctx, _ := gin.CreateTestContext(response)
			ctx.Request = httptest.NewRequest(http.MethodPut, "/api/option/", bytes.NewReader(body))

			UpdateOption(ctx)

			var payload struct {
				Success bool   `json:"success"`
				Message string `json:"message"`
			}
			require.NoError(t, common.Unmarshal(response.Body.Bytes(), &payload))
			assert.False(t, payload.Success)
			assert.Contains(t, payload.Message, "vip")
			ratio, ok := ratio_setting.GetGroupGroupRatio("default", "vip")
			assert.False(t, ok && ratio < 0, "negative ratio was applied")
			assert.GreaterOrEqual(t, ratio_setting.GetGroupRatio("vip"), 0.0)
		})
	}
}

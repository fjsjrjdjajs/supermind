package helper

import (
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/MoeForge/moego/ojson"
	"github.com/SuperMind/supermind/common"
	"github.com/SuperMind/supermind/constant"
	"github.com/SuperMind/supermind/i18n"
	"github.com/SuperMind/supermind/pkg/billingexpr"
	relaycommon "github.com/SuperMind/supermind/relay/common"
	"github.com/SuperMind/supermind/relaykit/dto"
	"github.com/SuperMind/supermind/relaykit/types"
	"github.com/SuperMind/supermind/service"
	"github.com/SuperMind/supermind/setting/billing_setting"
	"github.com/SuperMind/supermind/setting/config"
	"github.com/SuperMind/supermind/setting/model_setting"
	"github.com/SuperMind/supermind/setting/operation_setting"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestModelPriceHelperTieredUsesPreloadedRequestInput(t *testing.T) {
	gin.SetMode(gin.TestMode)

	saved := map[string]string{}
	require.NoError(t, config.GlobalConfig.SaveToDB(func(key, value string) error {
		saved[key] = value
		return nil
	}))
	t.Cleanup(func() {
		require.NoError(t, config.GlobalConfig.LoadFromDB(saved))
	})

	require.NoError(t, config.GlobalConfig.LoadFromDB(map[string]string{
		"billing_setting.billing_mode": `{"tiered-test-model":"tiered_expr"}`,
		"billing_setting.billing_expr": `{"tiered-test-model":"param(\"stream\") == true ? tier(\"stream\", p * 3) : tier(\"base\", p * 2)"}`,
	}))

	recorder := httptest.NewRecorder()
	ctx, _ := gin.CreateTestContext(recorder)
	req := httptest.NewRequest(http.MethodPost, "/api/channel/test/1", nil)
	req.Body = nil
	req.ContentLength = 0
	req.Header.Set("Content-Type", "application/json")
	ctx.Request = req
	ctx.Set("group", "default")

	info := &relaycommon.RelayInfo{
		OriginModelName: "tiered-test-model",
		UserGroup:       "default",
		UsingGroup:      "default",
		RequestHeaders:  map[string]string{"Content-Type": "application/json"},
		BillingRequestInput: &billingexpr.RequestInput{
			Headers: map[string]string{"Content-Type": "application/json"},
			Body:    []byte(`{"stream":true}`),
		},
	}

	priceData, err := ModelPriceHelper(ctx, info, 1000)
	require.NoError(t, err)
	require.Equal(t, 1500, priceData.QuotaToPreConsume)
	require.NotNil(t, info.TieredBillingSnapshot)
	require.Equal(t, "stream", info.TieredBillingSnapshot.EstimatedTier)
	require.Equal(t, billing_setting.BillingModeTieredExpr, info.TieredBillingSnapshot.BillingMode)
	require.Equal(t, common.QuotaPerUnit, info.TieredBillingSnapshot.QuotaPerUnit)
}

// Request rules price the request that is forwarded: param() sees the fields
// the decoded request carries, header() sees the one value every forwarding
// path sends for a repeated header, and a body that readers could resolve
// differently (a repeated key, or a field name in other letter case) is
// rejected.
func TestModelPriceHelperRequestRulesPriceForwardedRequest(t *testing.T) {
	gin.SetMode(gin.TestMode)
	require.NoError(t, i18n.Init())
	saved := map[string]string{}
	require.NoError(t, config.GlobalConfig.SaveToDB(func(key, value string) error {
		saved[key] = value
		return nil
	}))
	t.Cleanup(func() { require.NoError(t, config.GlobalConfig.LoadFromDB(saved)) })
	require.NoError(t, config.GlobalConfig.LoadFromDB(map[string]string{
		"billing_setting.billing_mode": `{"tier-model":"tiered_expr","beta-model":"tiered_expr","priority-model":"tiered_expr"}`,
		"billing_setting.billing_expr": `{"tier-model":"param(\"service_tier\") == \"priority\" ? tier(\"priority\", p * 2) : (param(\"service_tier\") == \"flex\" ? tier(\"flex\", p * 0.5) : tier(\"base\", p))","beta-model":"has(header(\"anthropic-beta\"), \"fast-mode\") ? tier(\"fast\", p * 6) : tier(\"base\", p)","priority-model":"header(\"x-priority\") == \"high\" ? tier(\"high\", p * 2) : tier(\"base\", p)"}`,
	}))

	const messages = `"messages":[{"role":"user","content":"hi"}]`
	// The JSON escape of the underscore, spelled so the source holds it as is.
	const escapedUnderscore = "\\" + "u005f"
	for _, tc := range []struct {
		name        string
		model       string
		contentType string
		body        string
		// request is the DTO the relay decodes; nil means a chat request.
		request dto.Request
		headers [][2]string
		// header names the header the rule reads; empty means service_tier.
		header string
		// wantTier is the priced tier and forwarded the value sent upstream;
		// wantErr instead names the rejection.
		wantTier  string
		forwarded string
		wantErr   string
	}{
		{name: "single service_tier", model: "tier-model", contentType: "application/json", body: `{"model":"tier-model","service_tier":"priority",` + messages + `}`, wantTier: "priority", forwarded: "priority"},
		{name: "repeated service_tier is rejected", model: "tier-model", contentType: "application/json", body: `{"model":"tier-model","service_tier":"flex",` + messages + `,"service_tier":"priority"}`, wantErr: "repeats a JSON object key"},
		{name: "repeated escaped service_tier is rejected", model: "tier-model", contentType: "application/json", body: `{"model":"tier-model","service_tier":"flex",` + messages + `,"service` + escapedUnderscore + `tier":"priority"}`, wantErr: "repeats a JSON object key"},
		{name: "service_tier repeated in other case is rejected", model: "tier-model", contentType: "application/json", body: `{"model":"tier-model","service_tier":"flex","Service_Tier":"priority",` + messages + `}`, wantErr: "letter case"},
		{name: "service_tier in upper case is rejected", model: "tier-model", contentType: "application/json", body: `{"model":"tier-model","SERVICE_TIER":"priority",` + messages + `}`, wantErr: "letter case"},
		{name: "service_tier with a long s is rejected", model: "tier-model", contentType: "application/json", body: `{"model":"tier-model","ſervice_tier":"priority",` + messages + `}`, wantErr: "letter case"},
		{name: "service_tier emptied by a case variant is rejected", model: "tier-model", contentType: "application/json", body: `{"model":"tier-model","service_tier":"flex","SERVICE_TIER":"","input":"hi"}`, request: &dto.OpenAIResponsesRequest{}, wantErr: "letter case"},
		{name: "responses service_tier", model: "tier-model", contentType: "application/json", body: `{"model":"tier-model","service_tier":"flex","input":"hi"}`, request: &dto.OpenAIResponsesRequest{}, wantTier: "flex", forwarded: "flex"},
		{name: "nested field in other case is rejected", model: "tier-model", contentType: "application/json", body: `{"model":"tier-model","service_tier":"flex","messages":[{"ROLE":"user","content":"hi"}]}`, wantErr: "letter case"},
		{name: "multipart without boundary is priced as decoded JSON", model: "tier-model", contentType: "multipart/form-data", body: `{"model":"tier-model","service_tier":"priority",` + messages + `}`, wantTier: "priority", forwarded: "priority"},
		{name: "repeated Content-Type keeps the decoder's first value", model: "tier-model", contentType: "multipart/form-data", body: `{"model":"tier-model","service_tier":"priority",` + messages + `}`, headers: [][2]string{{"Content-Type", "application/json"}}, wantTier: "priority", forwarded: "priority"},
		{name: "repeated anthropic-beta header", model: "beta-model", contentType: "application/json", body: `{"model":"beta-model",` + messages + `}`, headers: [][2]string{{"anthropic-beta", "prompt-caching-2024-07-31"}, {"anthropic-beta", "fast-mode-2026-02-01"}}, header: "anthropic-beta", wantTier: "fast", forwarded: "prompt-caching-2024-07-31,fast-mode-2026-02-01"},
		{name: "single x-priority header", model: "priority-model", contentType: "application/json", body: `{"model":"priority-model",` + messages + `}`, headers: [][2]string{{"x-priority", "high"}}, header: "x-priority", wantTier: "high", forwarded: "high"},
		{name: "repeated x-priority header", model: "priority-model", contentType: "application/json", body: `{"model":"priority-model",` + messages + `}`, headers: [][2]string{{"x-priority", "high"}, {"x-priority", "low"}}, header: "x-priority", wantTier: "base", forwarded: "high,low"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			ctx, _ := gin.CreateTestContext(httptest.NewRecorder())
			ctx.Request = httptest.NewRequest(http.MethodPost, "/v1/chat/completions", strings.NewReader(tc.body))
			ctx.Request.Header.Set("Content-Type", tc.contentType)
			for _, header := range tc.headers {
				ctx.Request.Header.Add(header[0], header[1])
			}
			ctx.Set("group", "default")
			t.Cleanup(func() { common.CleanupBodyStorage(ctx) })
			// The relay prices and forwards the request it decoded.
			request := tc.request
			if request == nil {
				request = &dto.GeneralOpenAIRequest{}
			}
			require.NoError(t, common.UnmarshalBodyReusableNoCopy(ctx, request))
			info := relaycommon.GenRelayInfoOpenAI(ctx, request)
			info.OriginModelName = tc.model
			info.UserGroup = "default"
			info.UsingGroup = "default"
			info.RelayFormat = types.RelayFormatOpenAI

			_, err := ModelPriceHelper(ctx, info, 1000)
			if tc.wantErr != "" {
				var apiErr *types.SuperMindError
				require.ErrorAs(t, err, &apiErr)
				assert.Equal(t, http.StatusBadRequest, apiErr.StatusCode)
				assert.Equal(t, types.ErrorCodeInvalidRequest, apiErr.GetErrorCode())
				assert.True(t, types.IsSkipRetryError(apiErr))
				assert.Contains(t, apiErr.Error(), tc.wantErr)
				assert.Nil(t, info.TieredBillingSnapshot)
				return
			}
			require.NoError(t, err)
			require.NotNil(t, info.TieredBillingSnapshot)
			assert.Equal(t, tc.wantTier, info.TieredBillingSnapshot.EstimatedTier)

			if tc.header == "" {
				// A converted request is encoded from the decoded DTO.
				forwarded, err := common.Marshal(request)
				require.NoError(t, err)
				assert.Equal(t, tc.forwarded, ojson.GetBytes(forwarded, "service_tier").String())
				return
			}
			// Adaptors join every line (anthropic-beta) and passthrough rules
			// read the first one; the request now holds the one value both send.
			assert.Equal(t, []string{tc.forwarded}, ctx.Request.Header.Values(tc.header))
		})
	}
}

// Settlement prices the request as the channel that served it received it: a
// retry on a channel with other body settings, or an upstream model that takes
// thinking_budget, changes what param() sees from the estimate on the channel
// selected first.
func TestModelPriceHelperRequestRulesPriceServingChannel(t *testing.T) {
	gin.SetMode(gin.TestMode)
	require.NoError(t, i18n.Init())
	saved := map[string]string{}
	require.NoError(t, config.GlobalConfig.SaveToDB(func(key, value string) error {
		saved[key] = value
		return nil
	}))
	t.Cleanup(func() { require.NoError(t, config.GlobalConfig.LoadFromDB(saved)) })
	require.NoError(t, config.GlobalConfig.LoadFromDB(map[string]string{
		"billing_setting.billing_mode": `{"serve-model":"tiered_expr"}`,
		"billing_setting.billing_expr": `{"serve-model":"param(\"service_tier\") == \"priority\" ? tier(\"priority\", p * 2) : (param(\"thinking_budget\") != nil ? tier(\"thinking\", p * 3) : tier(\"base\", p))"}`,
	}))

	const priority = `{"model":"serve-model","messages":[{"role":"user","content":"hi"}],"service_tier":"priority"}`
	const thinking = `{"model":"serve-model","messages":[{"role":"user","content":"hi"}],"thinking_budget":1000}`
	allowTier := dto.ChannelOtherSettings{AllowServiceTier: true}
	passThrough := dto.ChannelSettings{PassThroughBodyEnabled: true}
	for _, tc := range []struct {
		name          string
		body          string
		selected      dto.ChannelOtherSettings
		served        dto.ChannelOtherSettings
		servedSetting dto.ChannelSettings
		upstreamModel string
		wantEstimate  string
		wantSettled   string
	}{
		{name: "retry on a channel that removes service_tier", body: priority, selected: allowTier, wantEstimate: "priority", wantSettled: "base"},
		{name: "retry on a channel that allows service_tier", body: priority, served: allowTier, wantEstimate: "base", wantSettled: "priority"},
		{name: "retry on a pass-through channel", body: priority, servedSetting: passThrough, wantEstimate: "base", wantSettled: "priority"},
		{name: "thinking_budget a converted request leaves out", body: thinking, wantEstimate: "base", wantSettled: "base"},
		{name: "thinking_budget for a model mapped to Qwen", body: thinking, upstreamModel: "qwen-max", wantEstimate: "base", wantSettled: "thinking"},
		{name: "thinking_budget on a pass-through channel", body: thinking, servedSetting: passThrough, wantEstimate: "base", wantSettled: "thinking"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			ctx, _ := gin.CreateTestContext(httptest.NewRecorder())
			ctx.Request = httptest.NewRequest(http.MethodPost, "/v1/chat/completions", strings.NewReader(tc.body))
			ctx.Request.Header.Set("Content-Type", "application/json")
			ctx.Set("group", "default")
			t.Cleanup(func() { common.CleanupBodyStorage(ctx) })
			common.SetContextKey(ctx, constant.ContextKeyChannelSetting, dto.ChannelSettings{})
			common.SetContextKey(ctx, constant.ContextKeyChannelOtherSetting, tc.selected)
			request := &dto.GeneralOpenAIRequest{}
			require.NoError(t, common.UnmarshalBodyReusableNoCopy(ctx, request))
			info := relaycommon.GenRelayInfoOpenAI(ctx, request)
			info.OriginModelName = "serve-model"
			info.UserGroup = "default"
			info.UsingGroup = "default"
			info.RelayFormat = types.RelayFormatOpenAI

			_, err := ModelPriceHelper(ctx, info, 1000)
			require.NoError(t, err)
			assert.Equal(t, tc.wantEstimate, info.TieredBillingSnapshot.EstimatedTier)

			// The attempt that serves the request runs on another channel.
			upstreamModel := tc.upstreamModel
			if upstreamModel == "" {
				upstreamModel = "serve-model"
			}
			info.ChannelMeta = &relaycommon.ChannelMeta{ChannelSetting: tc.servedSetting, ChannelOtherSettings: tc.served, UpstreamModelName: upstreamModel}
			ok, _, result := service.TryTieredSettle(info, billingexpr.TokenParams{P: 1000, Len: 1000})
			require.True(t, ok)
			require.NotNil(t, result)
			assert.Equal(t, tc.wantSettled, result.MatchedTier)
		})
	}
}

func TestFixedPricePreConsumeAndRealtimeRejection(t *testing.T) {
	saved := map[string]string{}
	require.NoError(t, config.GlobalConfig.SaveToDB(func(key, value string) error {
		saved[key] = value
		return nil
	}))
	t.Cleanup(func() { require.NoError(t, config.GlobalConfig.LoadFromDB(saved)) })
	require.NoError(t, config.GlobalConfig.LoadFromDB(map[string]string{
		"billing_setting.billing_mode":    `{"fixed-test":"tiered_expr"}`,
		"billing_setting.billing_expr":    `{"fixed-test":"len <= 32000 ? tier(\"short\", fixed(0.01)) : tier(\"long\", p * 2)"}`,
		"group_ratio_setting.group_ratio": `{"default":1.5}`,
	}))
	for _, tc := range []struct {
		name      string
		format    types.RelayFormat
		prompt    int
		wantError bool
	}{
		{"HTTP charges once", types.RelayFormatOpenAI, 0, false},
		{"Realtime rejects even unselected fixed branch", types.RelayFormatOpenAIRealtime, 50000, true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			ctx, _ := gin.CreateTestContext(httptest.NewRecorder())
			ctx.Request = httptest.NewRequest(http.MethodPost, "/v1/chat/completions", nil)
			info := &relaycommon.RelayInfo{OriginModelName: "fixed-test", UserGroup: "default", UsingGroup: "default", RelayFormat: tc.format, BillingRequestInput: &billingexpr.RequestInput{}}
			price, err := ModelPriceHelper(ctx, info, tc.prompt)
			if tc.wantError {
				require.ErrorContains(t, err, "Realtime")
				assert.Nil(t, info.TieredBillingSnapshot)
				return
			}
			require.NoError(t, err)
			assert.Equal(t, 7500, price.QuotaToPreConsume)
			require.NotNil(t, info.TieredBillingSnapshot)
			assert.Equal(t, billingexpr.BillingUnitRequest, info.TieredBillingSnapshot.EstimatedBillingUnit)
			require.NotNil(t, info.TieredBillingSnapshot.EstimatedFixedPrice)
			assert.Equal(t, 0.01, *info.TieredBillingSnapshot.EstimatedFixedPrice)
		})
	}
}

func TestModelPriceHelperTieredInputPreConsumeMultiplier(t *testing.T) {
	gin.SetMode(gin.TestMode)

	saved := map[string]string{}
	require.NoError(t, config.GlobalConfig.SaveToDB(func(key, value string) error {
		saved[key] = value
		return nil
	}))
	t.Cleanup(func() {
		require.NoError(t, config.GlobalConfig.LoadFromDB(saved))
	})

	require.NoError(t, config.GlobalConfig.LoadFromDB(map[string]string{
		"billing_setting.billing_mode":    `{"tiered-fallback-model":"tiered_expr"}`,
		"billing_setting.billing_expr":    `{"tiered-fallback-model":"len <= 1200 ? tier(\"base\", p * 3 + c * 15) : tier(\"long\", p * 30 + c * 150)"}`,
		"group_ratio_setting.group_ratio": `{"default":1,"free":0}`,
	}))

	// p*3 + c*15 at the test QuotaPerUnit: 1000 input tokens reserve 1500 and
	// every 100 output tokens 750. The context tier follows the input alone.
	cases := []struct {
		name          string
		group         string
		prompt        int
		maxTokens     int
		defaultOutput int
		multiplier    float64
		expected      int
	}{
		{"no output reserve when the default is zero", "default", 1000, 0, 0, 1, 1500},
		{"explicit output limit is reserved", "default", 1000, 100, 0, 1, 2250},
		{"default output reserved without a limit", "default", 1000, 0, 100, 1, 2250},
		{"explicit output limit replaces the default", "default", 1000, 200, 100, 1, 3000},
		{"output reserve keeps the input context tier", "default", 1000, 1000, 0, 1, 9000},
		{"fraction below one", "default", 1000, 0, 0, 0.5, 750},
		{"fraction above one preserves context tier", "default", 1000, 0, 0, 2.5, 3750},
		{"small input has no token floor", "default", 100, 0, 0, 1, 150},
		{"zero input still reserves output", "default", 0, 100, 0, 1, 750},
		{"free group", "free", 1000, 0, 100, 2.5, 0},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			recorder := httptest.NewRecorder()
			ctx, _ := gin.CreateTestContext(recorder)
			req := httptest.NewRequest(http.MethodPost, "/v1/chat/completions", nil)
			req.Header.Set("Content-Type", "application/json")
			ctx.Request = req
			ctx.Set("group", tc.group)

			info := &relaycommon.RelayInfo{
				OriginModelName: "tiered-fallback-model",
				UserGroup:       tc.group,
				UsingGroup:      tc.group,
				RequestHeaders:  map[string]string{"Content-Type": "application/json"},
				BillingRequestInput: &billingexpr.RequestInput{
					Headers: map[string]string{"Content-Type": "application/json"},
					Body:    []byte(`{}`),
				},
			}

			operation_setting.GetQuotaSetting().PreConsumeMultiplier = tc.multiplier
			operation_setting.GetQuotaSetting().PreConsumeCompletionTokens = tc.defaultOutput
			info.SetRequestMaxOutputTokens(tc.maxTokens)
			priceData, err := ModelPriceHelper(ctx, info, tc.prompt)
			require.NoError(t, err)
			assert.Equal(t, tc.expected, priceData.QuotaToPreConsume)
			require.NotNil(t, info.TieredBillingSnapshot)
			actual, err := billingexpr.ComputeTieredQuotaWithRequest(info.TieredBillingSnapshot, billingexpr.TokenParams{P: 1000, C: 100, Len: 1000}, *info.BillingRequestInput)
			require.NoError(t, err)
			wantActual := 2250
			if tc.group == "free" {
				wantActual = 0
			}
			assert.Equal(t, wantActual, actual.ActualQuotaAfterGroup, "reservation multiplier must not change settlement")
		})
	}
}

func TestModelPriceHelperTieredRejectsPreConsumeOverflow(t *testing.T) {
	gin.SetMode(gin.TestMode)

	saved := map[string]string{}
	require.NoError(t, config.GlobalConfig.SaveToDB(func(key, value string) error {
		saved[key] = value
		return nil
	}))
	t.Cleanup(func() {
		require.NoError(t, config.GlobalConfig.LoadFromDB(saved))
	})

	require.NoError(t, config.GlobalConfig.LoadFromDB(map[string]string{
		"billing_setting.billing_mode":    `{"tiered-overflow-model":"tiered_expr"}`,
		"billing_setting.billing_expr":    `{"tiered-overflow-model":"tier(\"overflow\", p * 100000000000000000)"}`,
		"group_ratio_setting.group_ratio": `{"default":1}`,
	}))

	recorder := httptest.NewRecorder()
	ctx, _ := gin.CreateTestContext(recorder)
	ctx.Request = httptest.NewRequest(http.MethodPost, "/v1/chat/completions", nil)
	ctx.Set("group", "default")
	info := &relaycommon.RelayInfo{
		OriginModelName: "tiered-overflow-model",
		UserGroup:       "default",
		UsingGroup:      "default",
		BillingRequestInput: &billingexpr.RequestInput{
			Body: []byte(`{}`),
		},
	}

	_, err := ModelPriceHelper(ctx, info, 1000)

	var clamp *common.QuotaClamp
	require.ErrorAs(t, err, &clamp)
	require.Equal(t, "QuotaRound", clamp.Op)
	require.Equal(t, common.QuotaClampOverflow, clamp.Kind)
}

// withPriceTestExprs prices each model by a distinct expression, so the
// selected billing model shows in the reservation snapshot.
func withPriceTestExprs(t *testing.T, exprs map[string]string) {
	t.Helper()
	gin.SetMode(gin.TestMode)
	require.NoError(t, i18n.Init())
	saved := config.GlobalConfig.ExportAllConfigs()
	t.Cleanup(func() { require.NoError(t, config.GlobalConfig.LoadFromDB(saved)) })
	modes := make(map[string]string, len(exprs))
	for name := range exprs {
		modes[name] = billing_setting.BillingModeTieredExpr
	}
	modeJSON, err := common.Marshal(modes)
	require.NoError(t, err)
	exprJSON, err := common.Marshal(exprs)
	require.NoError(t, err)
	require.NoError(t, config.GlobalConfig.LoadFromDB(map[string]string{
		"billing_setting.billing_mode":    string(modeJSON),
		"billing_setting.billing_expr":    string(exprJSON),
		"group_ratio_setting.group_ratio": `{"default":1}`,
	}))
}

// pricedExpr returns the expression ModelPriceHelper reserved origin with.
func pricedExpr(t *testing.T, info *relaycommon.RelayInfo) string {
	t.Helper()
	ctx, _ := gin.CreateTestContext(httptest.NewRecorder())
	ctx.Request = httptest.NewRequest(http.MethodPost, "/v1/chat/completions", nil)
	ctx.Set("group", "default")
	info.UserGroup, info.UsingGroup = "default", "default"
	info.BillingRequestInput = &billingexpr.RequestInput{Body: []byte(`{}`)}
	_, err := ModelPriceHelper(ctx, info, 1000)
	require.NoError(t, err, info.OriginModelName)
	require.NotNil(t, info.TieredBillingSnapshot)
	return info.TieredBillingSnapshot.ExprString
}

// Pricing identity is resolved once in ModelPriceHelper via the candidate
// ladder: raw name (only when it has no @ modifiers) → canonical
// base@effort:E@thinking:S → base@thinking:S → base.
func TestModelPriceHelperCanonicalBillingLadder(t *testing.T) {
	const full, thinking, base = `tier("full", p * 4)`, `tier("thinking", p * 3)`, `tier("base", p * 1.25)`
	for _, tc := range []struct {
		name, origin, wantName, wantExpr string
		exprs                            map[string]string
	}{
		{"level2 full form", "qwen3-max@thinking:on@effort:high@temperature:0.2", "qwen3-max@effort:high@thinking:on", full,
			map[string]string{"qwen3-max@effort:high@thinking:on": full, "qwen3-max@thinking:on": thinking}},
		{"level3 thinking form shuffled budget", "qwen3-max@temperature:0.3@thinking:8192", "qwen3-max@thinking:on", thinking,
			map[string]string{"qwen3-max@thinking:on": thinking}},
		{"level4 base fallback", "qwen3-max@thinking:off", "qwen3-max", base,
			map[string]string{"qwen3-max": base}},
		{"thinking minus one bills as on", "qwen3-max@thinking:-1", "qwen3-max@thinking:on", thinking,
			map[string]string{"qwen3-max@thinking:on": thinking, "qwen3-max": base}},
		{"modifier name falls back to base", "qwen3.8-max@thinking:on@temperature:0.2", "qwen3.8-max", base,
			map[string]string{"qwen3.8-max": base}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			withPriceTestExprs(t, tc.exprs)
			info := &relaycommon.RelayInfo{OriginModelName: tc.origin}
			assert.Equal(t, tc.wantExpr, pricedExpr(t, info))
			assert.Equal(t, tc.wantName, info.BillingModelName)
		})
	}
}

// A raw name with its own price bills verbatim, without a BillingModelName.
func TestModelPriceHelperKeepsRawPricedIdentity(t *testing.T) {
	settings := model_setting.GetGlobalSettings()
	originalBlacklist := append([]string(nil), settings.ThinkingModelBlacklist...)
	t.Cleanup(func() { settings.ThinkingModelBlacklist = originalBlacklist })
	settings.ThinkingModelBlacklist = append(originalBlacklist, "re:.*@sha256:.*")
	claudeSettings := model_setting.GetClaudeSettings()
	oldClaudeThinking := claudeSettings.ThinkingAdapterEnabled
	claudeSettings.ThinkingAdapterEnabled = true
	t.Cleanup(func() { claudeSettings.ThinkingAdapterEnabled = oldClaudeThinking })

	const own, other = `tier("own", p * 7)`, `tier("other", p * 1)`
	for _, tc := range []struct{ origin, sibling string }{
		{"claude-3-7-sonnet-thinking", "claude-3-7-sonnet"},
		{"opaque@sha256:deadbeef", "opaque"},
		{"gpt-5.1-codex-max", "gpt-5.1-codex"},
	} {
		t.Run(tc.origin, func(t *testing.T) {
			withPriceTestExprs(t, map[string]string{tc.origin: own, tc.sibling: other})
			info := &relaycommon.RelayInfo{OriginModelName: tc.origin}
			assert.Equal(t, own, pricedExpr(t, info))
			assert.Empty(t, info.BillingModelName)
			assert.Equal(t, tc.origin, info.GetBillingModelName())
		})
	}
}

func TestModelPriceHelperMigratesLegacyGeminiWildcardToCanonical(t *testing.T) {
	const thinking = `tier("thinking", p * 0.09)`
	withPriceTestExprs(t, map[string]string{"gemini-2.5-flash": `tier("base", p * 0.15)`, "gemini-2.5-flash@thinking:on": thinking})
	geminiSettings := model_setting.GetGeminiSettings()
	oldThinking := geminiSettings.ThinkingAdapterEnabled
	geminiSettings.ThinkingAdapterEnabled = true
	t.Cleanup(func() { geminiSettings.ThinkingAdapterEnabled = oldThinking })

	info := &relaycommon.RelayInfo{OriginModelName: "gemini-2.5-flash-thinking-8192"}
	assert.Equal(t, thinking, pricedExpr(t, info))
	assert.Equal(t, "gemini-2.5-flash@thinking:on", info.BillingModelName)
}

// DeepSeek thinking tails and @ modifiers bill at the base model's built-in
// expression; a name on the thinking-suffix blacklist stays opaque and needs
// its own price.
func TestModelPriceHelperDeepSeekThinkingTailsBillAtBase(t *testing.T) {
	gin.SetMode(gin.TestMode)
	require.NoError(t, i18n.Init())
	saved := map[string]string{}
	require.NoError(t, config.GlobalConfig.SaveToDB(func(key, value string) error {
		saved[key] = value
		return nil
	}))
	t.Cleanup(func() { require.NoError(t, config.GlobalConfig.LoadFromDB(saved)) })
	require.NoError(t, config.GlobalConfig.LoadFromDB(map[string]string{
		"billing_setting.billing_mode": `{}`,
		"billing_setting.billing_expr": `{}`,
	}))
	settings := model_setting.GetGlobalSettings()
	originalBlacklist := append([]string(nil), settings.ThinkingModelBlacklist...)
	t.Cleanup(func() { settings.ThinkingModelBlacklist = originalBlacklist })
	settings.ThinkingModelBlacklist = append(originalBlacklist, "deepseek-v4-pro-max")

	ctx, _ := gin.CreateTestContext(httptest.NewRecorder())
	ctx.Request = httptest.NewRequest(http.MethodPost, "/v1/chat/completions", nil)
	ctx.Set("group", "default")
	for origin, base := range map[string]string{
		"deepseek-flash-none":           "deepseek-flash",
		"deepseek-flash-low":            "deepseek-flash",
		"deepseek-flash-max":            "deepseek-flash",
		"deepseek-v4-pro-low":           "deepseek-v4-pro",
		"deepseek-flash@effort:max":     "deepseek-flash",
		"deepseek-flash-max@effort:low": "deepseek-flash",
		"deepseek-v4-pro@thinking:off":  "deepseek-v4-pro",
	} {
		info := &relaycommon.RelayInfo{
			OriginModelName: origin, UserGroup: "default", UsingGroup: "default",
			BillingRequestInput: &billingexpr.RequestInput{Body: []byte(`{}`)},
		}
		_, err := ModelPriceHelper(ctx, info, 1000)
		require.NoError(t, err, origin)
		assert.Equal(t, base, info.BillingModelName, origin)
		expression, _ := billing_setting.GetBuiltinBillingExpr(base)
		require.NotNil(t, info.TieredBillingSnapshot, origin)
		assert.Equal(t, expression, info.TieredBillingSnapshot.ExprString, origin)
	}

	info := &relaycommon.RelayInfo{OriginModelName: "deepseek-v4-pro-max", UserGroup: "default", UsingGroup: "default"}
	_, err := ModelPriceHelper(ctx, info, 1000)
	require.Error(t, err)
	assert.Equal(t, "deepseek-v4-pro-max", info.GetBillingModelName())
}

func TestModelPriceHelperNativeGeminiNoThinkingDoesNotAliasBillingModel(t *testing.T) {
	const base = `tier("base", p * 1.25)`
	withPriceTestExprs(t, map[string]string{"gemini-3-pro": base, "gemini-3-pro@thinking:off": `tier("off", p * 37.5)`})
	geminiSettings := model_setting.GetGeminiSettings()
	oldThinking := geminiSettings.ThinkingAdapterEnabled
	geminiSettings.ThinkingAdapterEnabled = true
	t.Cleanup(func() { geminiSettings.ThinkingAdapterEnabled = oldThinking })

	budget := 0
	info := &relaycommon.RelayInfo{
		OriginModelName: "gemini-3-pro",
		Request: &dto.GeminiChatRequest{
			GenerationConfig: dto.GeminiChatGenerationConfig{
				ThinkingConfig: &dto.GeminiThinkingConfig{ThinkingBudget: &budget},
			},
		},
	}
	assert.Equal(t, base, pricedExpr(t, info))
	assert.Empty(t, info.BillingModelName)
	assert.Equal(t, "gemini-3-pro", info.GetBillingModelName())
}

func TestInputPreConsumeMultiplierRequestPrices(t *testing.T) {
	previous := config.GlobalConfig.ExportAllConfigs()
	t.Cleanup(func() { require.NoError(t, config.GlobalConfig.LoadFromDB(previous)) })
	require.NoError(t, config.GlobalConfig.LoadFromDB(map[string]string{
		"billing_setting.billing_mode":    `{"fixed-input-policy":"tiered_expr","image-input-policy":"tiered_expr"}`,
		"billing_setting.billing_expr":    `{"fixed-input-policy":"tier(\"request\", fixed(0.01))","image-input-policy":"tier(\"image\", p * 3) * image_count"}`,
		"group_ratio_setting.group_ratio": `{"default":1}`,
	}))
	for _, tc := range []struct {
		model        string
		multiplier   float64
		prompt, want int
	}{
		{"fixed-input-policy", 2.5, 100, 5000},
		{"image-input-policy", 2.5, 100, 375},
	} {
		t.Run(tc.model+"/"+fmt.Sprint(tc.multiplier, "/", tc.prompt), func(t *testing.T) {
			operation_setting.GetQuotaSetting().PreConsumeMultiplier = tc.multiplier
			ctx, _ := gin.CreateTestContext(httptest.NewRecorder())
			ctx.Request = httptest.NewRequest(http.MethodPost, "/v1/chat/completions", nil)
			info := &relaycommon.RelayInfo{OriginModelName: tc.model, UserGroup: "default", UsingGroup: "default", BillingRequestInput: &billingexpr.RequestInput{}}
			price, err := ModelPriceHelper(ctx, info, tc.prompt)
			require.NoError(t, err)
			assert.Equal(t, tc.want, price.QuotaToPreConsume)
			if tc.model == "image-input-policy" {
				reservation := &priceTestReservation{held: price.QuotaToPreConsume}
				info.Billing = reservation
				operation_setting.GetQuotaSetting().PreConsumeMultiplier = 10
				require.Nil(t, service.PrepareImageBillingForRequest(ctx, info, 2))
				assert.Equal(t, 750, reservation.held, "retry must reuse the original fractional multiplier")
			}
		})
	}
}

// priceTestReservation observes the reservation requested before image submission.
type priceTestReservation struct{ held int }

func (s *priceTestReservation) Settle(int) error         { return nil }
func (s *priceTestReservation) Refund(*gin.Context)      {}
func (s *priceTestReservation) NeedsRefund() bool        { return false }
func (s *priceTestReservation) GetPreConsumedQuota() int { return s.held }
func (s *priceTestReservation) Reserve(quota int) error  { s.held = max(s.held, quota); return nil }

func (s *priceTestReservation) ReserveBeforeSubmit(quota int) error { return s.Reserve(quota) }

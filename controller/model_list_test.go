package controller

import (
	"context"
	"errors"
	"fmt"
	"io"
	"math"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/SuperMind/supermind/common"
	"github.com/SuperMind/supermind/constant"
	gatewaydto "github.com/SuperMind/supermind/dto"
	"github.com/SuperMind/supermind/i18n"
	"github.com/SuperMind/supermind/model"
	perfmetrics "github.com/SuperMind/supermind/pkg/perf_metrics"
	relaycommon "github.com/SuperMind/supermind/relay/common"
	"github.com/SuperMind/supermind/relaykit/dto"
	"github.com/SuperMind/supermind/relaykit/types"
	"github.com/SuperMind/supermind/service"
	"github.com/SuperMind/supermind/setting"
	"github.com/SuperMind/supermind/setting/config"
	"github.com/SuperMind/supermind/setting/model_setting"
	"github.com/SuperMind/supermind/setting/perf_metrics_setting"
	"github.com/SuperMind/supermind/setting/ratio_setting"
	"github.com/alicebob/miniredis/v2"
	"github.com/gin-gonic/gin"
	"github.com/glebarez/sqlite"
	"github.com/go-redis/redis/v8"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
)

type listModelsResponse struct {
	Success bool               `json:"success"`
	Data    []dto.OpenAIModels `json:"data"`
	Object  string             `json:"object"`
}

type userModelsResponse struct {
	UnavailableModels []string `json:"unavailable_models"`
	Success           bool     `json:"success"`
	Data              []string `json:"data"`
}

func setupModelListControllerTestDB(t *testing.T) *gorm.DB {
	t.Helper()

	initModelListColumnNames(t)

	gin.SetMode(gin.TestMode)
	common.SetDatabaseTypes(common.DatabaseTypeSQLite, common.DatabaseTypeSQLite)
	common.RedisEnabled = false

	dsn := fmt.Sprintf("file:%s?mode=memory&cache=shared", strings.ReplaceAll(t.Name(), "/", "_"))
	db, err := gorm.Open(sqlite.Open(dsn), &gorm.Config{})
	require.NoError(t, err)
	model.DB = db
	model.LOG_DB = db

	require.NoError(t, db.AutoMigrate(&model.User{}, &model.Channel{}, &model.ChannelCatalogSnapshot{}, &model.Ability{}, &model.Model{}, &model.Vendor{}))

	t.Cleanup(func() {
		sqlDB, err := db.DB()
		if err == nil {
			_ = sqlDB.Close()
		}
	})

	return db
}

func initModelListColumnNames(t *testing.T) {
	t.Helper()

	originalIsMasterNode := common.IsMasterNode
	originalSQLitePath := common.SQLitePath
	originalMainDatabaseType := common.MainDatabaseType()
	originalLogDatabaseType := common.LogDatabaseType()
	originalSQLDSN, hadSQLDSN := os.LookupEnv("SQL_DSN")
	defer func() {
		common.IsMasterNode = originalIsMasterNode
		common.SQLitePath = originalSQLitePath
		common.SetDatabaseTypes(originalMainDatabaseType, originalLogDatabaseType)
		if hadSQLDSN {
			require.NoError(t, os.Setenv("SQL_DSN", originalSQLDSN))
		} else {
			require.NoError(t, os.Unsetenv("SQL_DSN"))
		}
	}()

	common.IsMasterNode = false
	common.SQLitePath = fmt.Sprintf("file:%s_init?mode=memory&cache=shared", strings.ReplaceAll(t.Name(), "/", "_"))
	common.SetDatabaseTypes(common.DatabaseTypeSQLite, common.DatabaseTypeSQLite)
	require.NoError(t, os.Setenv("SQL_DSN", "local"))

	require.NoError(t, model.InitDB())
	if model.DB != nil {
		sqlDB, err := model.DB.DB()
		if err == nil {
			_ = sqlDB.Close()
		}
	}
}

func withTieredBillingConfig(t *testing.T, modes map[string]string, exprs map[string]string) {
	t.Helper()

	saved := map[string]string{}
	require.NoError(t, config.GlobalConfig.SaveToDB(func(key, value string) error {
		if strings.HasPrefix(key, "billing_setting.") {
			saved[key] = value
		}
		return nil
	}))
	t.Cleanup(func() {
		require.NoError(t, config.GlobalConfig.LoadFromDB(saved))
		model.InvalidatePricingCache()
	})

	modeBytes, err := common.Marshal(modes)
	require.NoError(t, err)
	exprBytes, err := common.Marshal(exprs)
	require.NoError(t, err)

	require.NoError(t, config.GlobalConfig.LoadFromDB(map[string]string{
		"billing_setting.billing_mode": string(modeBytes),
		"billing_setting.billing_expr": string(exprBytes),
	}))
	model.InvalidatePricingCache()
}

func decodeListModelsPayload(t *testing.T, recorder *httptest.ResponseRecorder) listModelsResponse {
	t.Helper()

	require.Equal(t, http.StatusOK, recorder.Code)
	var payload listModelsResponse
	require.NoError(t, common.Unmarshal(recorder.Body.Bytes(), &payload))
	require.True(t, payload.Success)
	require.Equal(t, "list", payload.Object)
	return payload
}

func decodeListModelsResponse(t *testing.T, recorder *httptest.ResponseRecorder) map[string]struct{} {
	t.Helper()

	payload := decodeListModelsPayload(t, recorder)
	ids := make(map[string]struct{}, len(payload.Data))
	for _, item := range payload.Data {
		ids[item.Id] = struct{}{}
	}
	return ids
}

func pricingByModelName(pricings []model.Pricing) map[string]model.Pricing {
	byName := make(map[string]model.Pricing, len(pricings))
	for _, pricing := range pricings {
		byName[pricing.ModelName] = pricing
	}
	return byName
}

func modelSquareData[T any](t *testing.T, handler gin.HandlerFunc, path, userGroup string) T {
	t.Helper()
	recorder := httptest.NewRecorder()
	ctx, _ := gin.CreateTestContext(recorder)
	ctx.Request = httptest.NewRequest(http.MethodGet, path, nil)
	if userGroup != "" {
		common.SetContextKey(ctx, constant.ContextKeyUserGroup, userGroup)
	}
	handler(ctx)
	require.Equal(t, http.StatusOK, recorder.Code)
	var response struct {
		Success bool `json:"success"`
		Data    T    `json:"data"`
	}
	require.NoError(t, common.Unmarshal(recorder.Body.Bytes(), &response))
	require.True(t, response.Success)
	return response.Data
}

func TestCatalogAvailabilityBeforeFirstRequest(t *testing.T) {
	for _, dialect := range []struct{ kind, env string }{{"sqlite", ""}, {"mysql", "TEST_MYSQL_DSN"}, {"postgres", "TEST_POSTGRES_DSN"}} {
		t.Run(dialect.kind, func(t *testing.T) {
			if dialect.env != "" && os.Getenv(dialect.env) == "" {
				t.Skip("set " + dialect.env + " to run this database")
			}
			db := modelManagementDB(t, dialect.kind, os.Getenv(dialect.env))
			groups := setting.UserUsableGroups2JSONString()
			t.Cleanup(func() {
				require.NoError(t, setting.UpdateUserUsableGroupsByJSONString(groups))
				model.InvalidatePricingCache()
			})
			require.NoError(t, setting.UpdateUserUsableGroupsByJSONString(`{"default":"Public"}`))
			mapping := `{"alias":"redirect","redirect":"vendor-name"}`
			public := model.Channel{Id: 5701, Type: constant.ChannelTypeOpenAI, Name: "local", Group: "default", Models: "alpha,missing,alias,one-of-two", ModelMapping: &mapping}
			reserve := model.Channel{Id: 5702, Type: constant.ChannelTypeOpenAI, Name: "reserve", Group: "default", Models: "one-of-two"}
			private := model.Channel{Id: 5703, Type: constant.ChannelTypeOpenAI, Name: "private", Group: "internal", Models: "missing"}
			for _, ch := range []*model.Channel{&public, &reserve, &private} {
				require.NoError(t, db.Create(ch).Error)
				require.NoError(t, ch.AddAbilities(nil))
			}
			model.InvalidatePricingCache()
			list := func(group string) map[string]model.Pricing {
				return pricingByModelName(modelSquareData[[]model.Pricing](t, GetPricing, "/api/pricing", group))
			}
			unprobed := list("default")
			require.NotNil(t, unprobed["alpha"].Availability)
			assert.Equal(t, "connected", unprobed["alpha"].Availability.State)
			now := time.Now()
			model.RecordModelCatalog(&public, []string{"alpha", "vendor-name"}, true, now)
			partial := list("default")
			assert.Equal(t, "listed", partial["alias"].Availability.State)
			assert.Equal(t, "connected", partial["missing"].Availability.State)
			model.RecordModelCatalog(&public, []string{"alpha", "vendor-name"}, false, now)
			model.RecordModelTest(&private, "missing", true, now, false)
			member := list("internal")
			require.NotNil(t, member["missing"].Availability)
			assert.Equal(t, "responding", member["missing"].Availability.State)
			assert.Equal(t, "unlisted", member["missing"].AvailabilityByGroup["default"].State)
			guest := list("default")
			assert.Equal(t, "unlisted", guest["missing"].Availability.State)
			assert.NotContains(t, guest["missing"].AvailabilityByGroup, "internal")
			assert.Equal(t, "connected", guest["one-of-two"].Availability.State)
			model.RecordModelTest(&reserve, "one-of-two", false, now, false)
			model.RecordModelTest(&public, "alpha", true, now, false)
			latest := list("default")
			assert.Equal(t, "failed", latest["one-of-two"].Availability.State)
			assert.Equal(t, "responding", latest["alpha"].Availability.State)
			assert.Equal(t, now.Unix(), latest["alpha"].Availability.CheckedAt)
			model.RecordModelCatalog(&public, []string{"alpha", "missing"}, false, time.Now())
			model.RecordModelCatalog(&public, []string{"alpha"}, false, now)
			assert.Equal(t, "listed", list("default")["missing"].Availability.State)
			inFlight := time.Now()
			require.NoError(t, public.Update())
			require.NoError(t, private.Update())
			require.NoError(t, reserve.Update())
			model.RecordModelTest(&public, "alpha", true, inFlight, false)
			assert.Equal(t, "connected", list("default")["alpha"].Availability.State)
			model.RecordModelTest(&public, "alpha", true, time.Now().Add(20*time.Minute), false)
			assert.Equal(t, "connected", list("default")["alpha"].Availability.State)
			// A second worker may be ahead within the allowed clock skew.
			// Even a newer-looking observation belongs to the old route.
			beforeEdit := time.Now().Add(3 * time.Second)
			model.RecordModelTest(&public, "alpha", true, beforeEdit, false)
			// A Redis cache disconnected at edit time can still contain the
			// previous account's answer when another node reads the channel.
			cache := miniredis.RunT(t)
			previousClient := common.RDB
			common.RDB = redis.NewClient(&redis.Options{Addr: cache.Addr()})
			t.Cleanup(func() {
				_ = common.RDB.Close()
				common.RDB = previousClient
			})
			common.RedisEnabled = true
			model.RecordModelTest(&public, "alpha", true, beforeEdit, false)
			assert.Equal(t, "responding", list("default")["alpha"].Availability.State)
			common.RedisEnabled = false
			rotated, err := model.UpdateChannelLocked(public.Id, func(channel *model.Channel) error {
				channel.Key = "replacement"
				return nil
			})
			require.NoError(t, err)
			assert.Equal(t, "connected", list("default")["alpha"].Availability.State)
			common.RedisEnabled = true
			assert.Equal(t, "connected", list("default")["alpha"].Availability.State, "old Redis observations must not survive the change")
			common.RedisEnabled = false
			// A scheduled batch or a cache can still hold the old channel when
			// starting a request after the key change.
			model.RecordModelCatalog(&public, []string{"alpha"}, false, time.Now())
			model.RecordModelTest(&public, "alpha", true, time.Now(), false)
			assert.Equal(t, "connected", list("default")["alpha"].Availability.State)
			model.RecordModelCatalog(rotated, []string{"alpha"}, false, time.Now())
			assert.Equal(t, "listed", list("default")["alpha"].Availability.State)
			model.RecordModelCatalog(rotated, []string{"replacement-model"}, false, time.Now())
			assert.Equal(t, "unlisted", list("default")["alpha"].Availability.State)

			// A persisted cache entry must not expose the rotated key or
			// upstream-only names, or require scheduled cleanup to expire.
			var saved model.ChannelCatalogSnapshot
			require.NoError(t, db.Take(&saved, rotated.Id).Error)
			assert.NotContains(t, saved.Payload, rotated.Key)
			assert.NotContains(t, saved.Payload, "vendor-name")
			require.NoError(t, db.Model(&saved).Update("payload", "invalid").Error)
			assert.Equal(t, "connected", list("default")["alpha"].Availability.State)
			model.RecordModelCatalog(rotated, []string{"alpha"}, false, time.Now())
			assert.Equal(t, "listed", list("default")["alpha"].Availability.State, "a fresh check replaces a damaged snapshot")
			require.NoError(t, db.Model(&saved).Updates(map[string]any{"expires_at": time.Now().Unix() - 1, "payload": "invalid"}).Error)
			assert.Equal(t, "connected", list("default")["alpha"].Availability.State)
			model.RecordModelCatalog(rotated, []string{"alpha"}, false, time.Now())
			assert.Equal(t, "listed", list("default")["alpha"].Availability.State, "a fresh check replaces expired data")
			require.NoError(t, db.Model(&saved).Update("expires_at", time.Now().Unix()-1).Error)
			require.NoError(t, model.DeleteExpiredCatalogChecks(t.Context()))
			var count int64
			require.NoError(t, db.Model(&saved).Where("channel_id = ?", rotated.Id).Count(&count).Error)
			assert.Zero(t, count)
			require.NoError(t, rotated.Update())

			t.Run("advanced route mapping follows the model and path", func(t *testing.T) {
				const chat = "/v1/chat/completions"
				custom := model.Channel{
					Id: 5704, Type: constant.ChannelTypeAdvancedCustom, Name: "custom", Group: "default",
					Models: "raw-only,mapped-only,both-routes", Status: common.ChannelStatusEnabled,
					ModelMapping: common.GetPointer(`{"raw-only":"working","mapped-only":"working","both-routes":"working"}`),
				}
				custom.SetOtherSettings(dto.ChannelOtherSettings{
					UpstreamModelUpdateCheckEnabled: true,
					AdvancedCustom: &dto.AdvancedCustomConfig{Routes: []dto.AdvancedCustomRoute{
						{IncomingPath: dto.AdvancedCustomModelListPath, UpstreamPath: dto.AdvancedCustomModelListPath},
						{IncomingPath: chat, UpstreamPath: chat, Models: []string{"raw-only", "both-routes"}, PassThroughBodyEnabled: true},
						{IncomingPath: chat, UpstreamPath: chat},
						{IncomingPath: "/v1/responses", UpstreamPath: "/v1/responses", Models: []string{"both-routes"}},
					}},
				})
				require.NoError(t, custom.ValidateSettings())
				require.NoError(t, db.Create(&custom).Error)
				require.NoError(t, custom.AddAbilities(nil))
				model.InvalidatePricingCache()
				model.RecordModelCatalog(&custom, []string{"working"}, false, time.Now())
				catalog := list("default")
				for _, name := range custom.GetModels() {
					require.NotNil(t, catalog[name].Availability)
				}
				assert.Equal(t, "unlisted", catalog["raw-only"].Availability.State)
				assert.Equal(t, "listed", catalog["mapped-only"].Availability.State)
				assert.Equal(t, "listed", catalog["both-routes"].Availability.State)
				model.RecordModelCatalog(&custom, []string{"raw-only", "both-routes"}, false, time.Now())
				catalog = list("default")
				assert.Equal(t, "listed", catalog["raw-only"].Availability.State)
				assert.Equal(t, "listed", catalog["both-routes"].Availability.State)
			})
		})
	}
}

func TestCatalogAvailabilityUsesExistingChannelTests(t *testing.T) {
	t.Run("protocol results", func(t *testing.T) {
		for _, tc := range []struct {
			format types.RelayFormat
			body   string
			want   bool
		}{
			{types.RelayFormatOpenAI, `{"choices":[{"message":{"role":"assistant","content":null,"reasoning":"work"},"finish_reason":"length"}]}`, true},
			{types.RelayFormatOpenAI, `{"choices":[{"message":{"reasoning_content":"work"}}]}`, true},
			{types.RelayFormatClaude, `{"type":"message","content":[{"type":"tool_use","name":"lookup"}]}`, true},
			{types.RelayFormatGemini, `{"candidates":[{"content":{"parts":[{"text":"ok"}]}}]}`, true},
			{types.RelayFormatOpenAIResponses, `{"status":"completed","output":[{"type":"message"}]}`, true},
			{types.RelayFormatOpenAIResponses, `{"status":"failed","output":[{"type":"message"}]}`, false},
			{types.RelayFormatOpenAIResponsesCompaction, `{"object":"response.compaction","output":[{"type":"compaction"}]}`, true},
			{types.RelayFormatEmbedding, `{"data":[{"embedding":[0.0]}]}`, true},
			{types.RelayFormatRerank, `{"results":[{"index":0,"relevance_score":0}]}`, true},
			{types.RelayFormatOpenAIImage, `{"data":[{"b64_json":"aQ=="}]}`, true},
			{types.RelayFormatOpenAIImage, `{"data":[{"revised_prompt":"hi"}]}`, false},
		} {
			assert.Equal(t, tc.want, catalogTestResponseConfirmed(&relaycommon.RelayInfo{RelayFormat: tc.format}, []byte(tc.body), 0), tc.body)
		}
	})
	db := modelManagementDB(t, "sqlite", "")
	require.NoError(t, db.AutoMigrate(&model.Log{}, &model.PerfMetric{}, &model.ChannelTestMetric{}))
	cache := miniredis.RunT(t)
	previousClient := common.RDB
	common.RedisEnabled = true
	common.RDB = redis.NewClient(&redis.Options{Addr: cache.Addr()})
	t.Cleanup(func() {
		_ = common.RDB.Close()
		common.RDB, common.RedisEnabled = previousClient, false
		model.InvalidatePricingCache()
	})
	service.InitHttpClient()
	withTieredBillingConfig(t, map[string]string{"checked-alias": "tiered_expr"}, map[string]string{"checked-alias": `tier("base", p * 1 + c * 1)`})
	root := model.User{Username: "tester", Role: common.RoleRootUser, Status: common.UserStatusEnabled, Group: "default"}
	require.NoError(t, db.Create(&root).Error)
	type probe struct {
		name, body           string
		status               int
		stream, priorSuccess bool
		wantState            string
	}
	probes := make(chan probe, 1)
	calls := make(chan string, 9)
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var req struct {
			Model string `json:"model"`
		}
		assert.NoError(t, common.DecodeJson(r.Body, &req))
		select {
		case test := <-probes:
			if test.stream {
				w.Header().Set("Content-Type", "text/event-stream")
			} else {
				w.Header().Set("Content-Type", "application/json")
			}
			w.WriteHeader(test.status)
			_, _ = io.WriteString(w, test.body)
			return
		default:
		}
		calls <- req.Model
		w.Header().Set("Content-Type", "application/json")
		switch len(calls) {
		case 1:
			_, _ = io.WriteString(w, "{}")
			return
		case 2:
			w.WriteHeader(http.StatusNotFound)
			_, _ = w.Write([]byte(`{"error":{"code":"model_not_found","message":"Unavailable"}}`))
			return
		case 4, 5:
			w.Header().Set("Content-Type", "text/event-stream")
			_, _ = fmt.Fprintf(w, "data: {\"choices\":[{\"index\":0,\"delta\":{\"content\":%q}}]}\n\n", strings.Repeat("x", 9<<10))
			if len(calls) == 4 {
				// The body excerpt ends inside the first event. The adaptor sees
				// the following upstream failure in the full stream.
				_, _ = io.WriteString(w, "data: {\"error\":{\"message\":\"stream failed\",\"type\":\"upstream_error\"}}\n\n")
			} else {
				_, _ = io.WriteString(w, "data: {\"choices\":[{\"index\":0,\"delta\":{},\"finish_reason\":\"stop\"}]}\n\n")
			}
			_, _ = io.WriteString(w, "data: [DONE]\n\n")
			return
		case 6:
			_, _ = io.WriteString(w, "{")
			return
		case 7:
			_, _ = io.WriteString(w, `{"error":{"type":"upstream_error","message":"Unavailable"}}`)
			return
		case 8:
			w.Header().Set("Content-Type", "text/event-stream")
			_, _ = io.WriteString(w, "data: {\"choices\":[{\"index\":0,\"delta\":{},\"finish_reason\":\"content_filter\"}]}\n\ndata: [DONE]\n\n")
			return
		}
		_, _ = w.Write([]byte(`{"id":"test","model":"provider-name","object":"chat.completion","choices":[{"index":0,"message":{"role":"assistant","content":"ok"},"finish_reason":"stop"}],"usage":{"completion_tokens":1,"prompt_tokens":1,"total_tokens":2}}`))
	}))
	defer upstream.Close()
	mapping := `{"checked-alias":"provider-name"}`
	channel := &model.Channel{Id: 5725, Type: constant.ChannelTypeOpenAI, Name: "inventory", Key: "local", BaseURL: &upstream.URL, Models: "checked-alias,untested", Group: "default", ModelMapping: &mapping}
	require.NoError(t, db.Create(channel).Error)
	require.NoError(t, channel.AddAbilities(nil))
	model.InvalidatePricingCache()
	list := func() map[string]model.Pricing {
		return pricingByModelName(modelSquareData[[]model.Pricing](t, GetPricing, "/api/pricing", "default"))
	}
	now := time.Now()
	model.RecordModelCatalog(channel, []string{"provider-name", "untested"}, false, now.Add(-time.Minute))
	model.RecordModelTest(channel, "untested", false, now.Add(-3600*time.Second), false)
	require.Equal(t, "listed", list()["untested"].Availability.State)
	assert.Empty(t, calls)
	first := testChannel(t.Context(), channel, root.Id, "", "", false)
	require.NoError(t, first.localErr, "preserve the existing channel-test API")
	require.Len(t, calls, 1)
	assert.Equal(t, "listed", list()["checked-alias"].Availability.State)
	const perfPath = "/api/perf-metrics?model=checked-alias"
	assert.Nil(t, modelSquareData[perfmetrics.QueryResult](t, GetPerfMetrics, perfPath, "default").ChannelTests)
	t.Run("chat tests require a result or confirmed generation at the output limit", func(t *testing.T) {
		for _, test := range []struct{ name, body string }{
			{"missing finish", `{"choices":[{"message":{"role":"assistant","reasoning":"partial"}}]}`},
			{"blank reasoning", `{"choices":[{"message":{"role":"assistant","reasoning":"  "},"finish_reason":"stop"}]}`},
			{"cancelled reasoning", `{"choices":[{"message":{"role":"assistant","reasoning":"partial"},"finish_reason":"cancelled"}]}`},
			{"empty stop", `{"choices":[{"message":{"role":"assistant","content":""},"finish_reason":"stop"}],"usage":{"completion_tokens":16}}`},
			{"missing output count", `{"choices":[{"message":{"role":"assistant","content":""},"finish_reason":"length"}],"usage":{"prompt_tokens":10,"total_tokens":26}}`},
			{"zero output", `{"choices":[{"message":{"role":"assistant","content":null},"finish_reason":"length"}],"usage":{"completion_tokens":0}}`},
			{"output above the transmitted limit", `{"choices":[{"message":{"role":"assistant","content":null},"finish_reason":"length"}],"usage":{"completion_tokens":1000000}}`},
			{"wrong role", `{"choices":[{"message":{"role":"user","content":null},"finish_reason":"length"}],"usage":{"completion_tokens":16}}`},
			{"refusal", `{"choices":[{"message":{"role":"assistant","refusal":"blocked"},"finish_reason":"length"}],"usage":{"completion_tokens":16}}`},
			{"policy filter", `{"choices":[{"message":{"role":"assistant","content":""},"finish_reason":"content_filter"}],"usage":{"completion_tokens":16}}`},
			{"refused reasoning", `{"choices":[{"message":{"role":"assistant","content":null,"reasoning":"partial","refusal":"blocked"},"finish_reason":"stop"}],"usage":{"completion_tokens":16}}`},
			{"user reasoning", `{"choices":[{"message":{"role":"user","content":null,"reasoning":"partial"},"finish_reason":"length"}],"usage":{"completion_tokens":16}}`},
			{"estimated output from another choice", `{"choices":[{"message":{"role":"assistant","content":""},"finish_reason":"length"},{"message":{"role":"assistant","content":"other choice"},"finish_reason":"stop"}]}`},
		} {
			probes <- probe{body: test.body, status: http.StatusOK}
			result := testChannel(t.Context(), channel, root.Id, "checked-alias", "", false)
			require.NoError(t, result.localErr, test.name)
			assert.False(t, result.measured, test.name)
		}
		assert.Nil(t, modelSquareData[perfmetrics.QueryResult](t, GetPerfMetrics, perfPath, "default").ChannelTests)
		assert.Equal(t, "listed", list()["checked-alias"].Availability.State)
	})
	rejected := testChannel(t.Context(), channel, root.Id, "", "", false)
	require.Error(t, rejected.localErr)
	assert.Equal(t, "failed", list()["checked-alias"].Availability.State)
	last := testChannel(t.Context(), channel, root.Id, "checked-alias", "", false)
	require.NoError(t, last.localErr)
	seen := list()
	assert.Equal(t, "responding", seen["checked-alias"].Availability.State)
	assert.Equal(t, "listed", seen["untested"].Availability.State)
	measured := modelSquareData[perfmetrics.QueryResult](t, GetPerfMetrics, perfPath, "default")
	assert.Nil(t, measured.Summary)
	require.NotNil(t, measured.ChannelTests)
	assert.Equal(t, int64(2), measured.ChannelTests.SampleCount)
	assert.Equal(t, 50.0, measured.ChannelTests.Summary.SuccessRate)
	assert.Nil(t, modelSquareData[perfmetrics.QueryResult](t, GetPerfMetrics, "/api/perf-metrics?model=untested", "default").ChannelTests)
	assert.Len(t, calls, 3)
	t.Run("a short chat probe can finish before visible text", func(t *testing.T) {
		model.RecordModelTest(channel, "checked-alias", false, time.Now(), false)
		probes <- probe{status: http.StatusOK, body: `{"object":"chat.completion","model":"provider-name","choices":[{"index":0,"message":{"role":"assistant","content":""},"finish_reason":"length"}],"usage":{"prompt_tokens":10,"completion_tokens":16,"total_tokens":26}}`}
		result := testChannel(t.Context(), channel, root.Id, "checked-alias", "", false)
		require.NoError(t, result.localErr)
		assert.Equal(t, "responding", list()["checked-alias"].Availability.State)
		details := modelSquareData[perfmetrics.QueryResult](t, GetPerfMetrics, perfPath, "default")
		require.NotNil(t, details.ChannelTests)
		assert.Equal(t, int64(3), details.ChannelTests.SampleCount)
		assert.Equal(t, 66.67, details.ChannelTests.Summary.SuccessRate)
		cards := modelSquareData[perfmetrics.SummaryAllResult](t, GetPerfMetricsSummary, "/api/perf-metrics/summary", "default")
		require.NotNil(t, cards.ChannelTests)
		require.Len(t, cards.ChannelTests.Models, 1)
		assert.Equal(t, "checked-alias", cards.ChannelTests.Models[0].ModelName)
		assert.Equal(t, int64(3), cards.ChannelTests.Models[0].SampleCount)
		assert.Equal(t, details.ChannelTests.Summary, cards.ChannelTests.Summary)
	})
	broken := testChannel(t.Context(), channel, root.Id, "checked-alias", "", true)
	require.NoError(t, broken.localErr, "the legacy API checks only the first 8 KiB")
	assert.Equal(t, "failed", list()["checked-alias"].Availability.State)
	completed := testChannel(t.Context(), channel, root.Id, "checked-alias", "", true)
	require.NoError(t, completed.localErr)
	assert.Equal(t, "responding", list()["checked-alias"].Availability.State)
	model.RecordModelTest(channel, "checked-alias", false, now, false)
	assert.Equal(t, "responding", list()["checked-alias"].Availability.State)
	malformed := testChannel(t.Context(), channel, root.Id, "checked-alias", "", false)
	require.Error(t, malformed.localErr)
	assert.Equal(t, "responding", list()["checked-alias"].Availability.State)
	embeddedError := testChannel(t.Context(), channel, root.Id, "checked-alias", "", false)
	require.Error(t, embeddedError.localErr)
	assert.Equal(t, "failed", list()["checked-alias"].Availability.State)
	testChannel(t.Context(), channel, root.Id, "checked-alias", "", true)
	assert.Equal(t, "failed", list()["checked-alias"].Availability.State, "a content filter did not generate an answer")
	global := model_setting.GetGlobalSettings()
	previousMode := global.PassThroughRequestEnabled
	t.Cleanup(func() { global.PassThroughRequestEnabled = previousMode })
	global.PassThroughRequestEnabled = true
	assert.Equal(t, "connected", list()["checked-alias"].Availability.State)
	model.RecordModelCatalog(channel, []string{"provider-name", "untested"}, false, time.Now())
	assert.Equal(t, "unlisted", list()["checked-alias"].Availability.State)
	mapped := testChannel(t.Context(), channel, root.Id, "checked-alias", "", false)
	require.NoError(t, mapped.localErr)
	assert.Equal(t, "unlisted", list()["checked-alias"].Availability.State, "the test used the mapped name but pass-through sends the alias")
	require.Len(t, calls, 9)
	for range 9 {
		assert.Equal(t, "provider-name", <-calls)
	}
	global.PassThroughRequestEnabled = previousMode
	inFlight := time.Now()
	require.NoError(t, channel.Update())
	model.RecordModelCatalog(channel, []string{"provider-name"}, false, inFlight)
	assert.Equal(t, "connected", list()["checked-alias"].Availability.State)
	t.Run("mapping changes while the catalog is being published", func(t *testing.T) {
		t.Cleanup(func() { global.PassThroughRequestEnabled = previousMode })
		query := db.Callback().Query()
		require.NoError(t, query.After("gorm:query").Register("change-pass-through", func(tx *gorm.DB) {
			if _, ok := tx.Statement.Dest.(*model.Channel); ok {
				global.PassThroughRequestEnabled = true
			}
		}))
		model.RecordModelCatalog(channel, []string{"provider-name"}, false, time.Now())
		require.NoError(t, query.Remove("change-pass-through"))
		require.True(t, global.PassThroughRequestEnabled)
		assert.Equal(t, "connected", list()["checked-alias"].Availability.State)
	})
	for _, test := range []probe{
		{"HTTP policy refusal", `{"error":{"code":"content_policy_violation","type":"invalid_request_error","message":"blocked"}}`, 400, false, true, "responding"},
		{"HTTP denied without error code", `{"error":{"type":"invalid_request_error","message":"Unauthorized"}}`, 401, false, true, "failed"},
		{"HTTP invalid provider key", `{"error":{"code":"invalid_api_key","type":"invalid_request_error","message":"invalid"}}`, 400, false, true, "failed"},
		{"embedded business error", `{"error":{"code":"context_length_exceeded","type":"invalid_request_error","message":"too long"}}`, 200, false, true, "responding"},
		{"terminal provider failure", `{"status":"failed","output":[]}`, 200, false, true, "failed"},
		{"filtered completion", `{"status":"incomplete","incomplete_details":{"reason":"content_filter"},"output":[]}`, 200, false, true, "responding"},
		{"unknown incomplete reason", `{"status":"incomplete","incomplete_details":{"reason":"upstream_error"},"output":[]}`, 200, false, true, "failed"},
		{"output limit with generated item", `{"status":"incomplete","incomplete_details":{"reason":"max_output_tokens"},"output":[{"type":"message","content":[{"type":"output_text","text":"ok"}]}]}`, 200, false, false, "responding"},
		{"truncated stream", "data: {\"type\":\"response.output_text.delta\",\"delta\":\"partial\"}\n\n", 200, true, true, "failed"},
		{"cancelled in done event", "data: {\"type\":\"response.done\",\"response\":{\"status\":\"canceled\"}}\n\n", 200, true, false, "failed"},
	} {
		t.Run(test.name, func(t *testing.T) {
			model.RecordModelTest(channel, "checked-alias", test.priorSuccess, time.Now(), false)
			probes <- test
			testChannel(t.Context(), channel, root.Id, "checked-alias", string(constant.EndpointTypeOpenAIResponse), test.stream)
			require.Empty(t, probes, "the stub must have received the test request")
			assert.Equal(t, test.wantState, list()["checked-alias"].Availability.State)
		})
	}
	t.Run("chat policy refusal after the body excerpt", func(t *testing.T) {
		model.RecordModelTest(channel, "checked-alias", true, time.Now(), false)
		body := fmt.Sprintf("data: {\"choices\":[{\"delta\":{\"content\":%q}}]}\n\n", strings.Repeat("x", 9<<10)) +
			`data: {"error":{"type":"invalid_request_error","code":"context_length_exceeded","message":"too long"}}` + "\n\ndata: [DONE]\n\n"
		probes <- probe{body: body, status: 200, stream: true}
		result := testChannel(t.Context(), channel, root.Id, "checked-alias", "", true)
		require.NoError(t, result.localErr)
		assert.Equal(t, "responding", list()["checked-alias"].Availability.State)
	})
	t.Run("a provider with normalized chat usage also needs original evidence", func(t *testing.T) {
		originalType := channel.Type
		t.Cleanup(func() {
			channel.Type = originalType
			require.NoError(t, channel.Update())
		})
		for _, kind := range []int{constant.ChannelTypeXai, constant.ChannelCloudflare} {
			channel.Type = kind
			require.NoError(t, channel.Update())
			for _, tc := range []struct {
				usage    string
				measured bool
			}{
				{`{"prompt_tokens":10,"total_tokens":26}`, false},
				{`{"completion_tokens":9223372036854775807}`, false},
				{`{"prompt_tokens":10,"completion_tokens":16,"total_tokens":26}`, true},
				{`{"completion_tokens":16}`, true},
				{`{"completion_tokens":16,"total_tokens":26}`, true},
			} {
				probes <- probe{status: http.StatusOK, body: `{"choices":[{"message":{"role":"assistant","content":null},"finish_reason":"length"}],"usage":` + tc.usage + `}`}
				result := testChannel(t.Context(), channel, root.Id, "checked-alias", "", false)
				require.NoError(t, result.localErr)
				require.Empty(t, probes)
				assert.Equal(t, tc.measured, result.measured, "channel %d, usage %s", kind, tc.usage)
			}
			assert.Equal(t, "responding", list()["checked-alias"].Availability.State)
			probes <- probe{status: http.StatusOK, body: `{"choices":[{"message":{"role":"assistant","reasoning":"partial","refusal":"blocked"},"finish_reason":"stop"}]}`}
			assert.False(t, testChannel(t.Context(), channel, root.Id, "checked-alias", "", false).measured)
			for _, body := range []string{
				`{"error":{"type":"server_error","message":"failed"},"choices":[{"message":{"role":"assistant","content":null},"finish_reason":"length"}],"usage":{"completion_tokens":16}}`,
				`{"choices":[{"message":{"role":"assistant","reasoning":"partial"},"finish_reason":"error"}]}`,
			} {
				probes <- probe{body: body, status: http.StatusOK}
				result := testChannel(t.Context(), channel, root.Id, "checked-alias", "", false)
				require.NoError(t, result.localErr, "preserve the existing channel health and settlement path")
				assert.True(t, result.chatFailed)
				assert.True(t, result.measured)
				assert.False(t, result.success)
				assert.Equal(t, "failed", list()["checked-alias"].Availability.State)
			}
			detail := modelSquareData[perfmetrics.QueryResult](t, GetPerfMetrics, perfPath, "default")
			require.NotNil(t, detail.ChannelTests)
			assert.Equal(t, int64(5), detail.ChannelTests.SampleCount)
			assert.Equal(t, 60.0, detail.ChannelTests.Summary.SuccessRate)
		}
	})
	t.Run("a direct provider stream can confirm the tested model", func(t *testing.T) {
		originalType := channel.Type
		t.Cleanup(func() {
			channel.Type = originalType
			require.NoError(t, channel.Update())
		})
		channel.Type = constant.ChannelTypeCohere
		require.NoError(t, channel.Update())
		const text = `{"event_type":"text-generation","text":"example response"}` + "\n"
		for _, test := range []struct{ finish, state string }{
			{"COMPLETE", "responding"},
			{"ERROR_TOXIC", "responding"},
			{"ERROR", "failed"},
		} {
			probes <- probe{body: text + fmt.Sprintf(`{"event_type":"stream-end","finish_reason":%q}`, test.finish) + "\n", status: 200, stream: true}
			result := testChannel(t.Context(), channel, root.Id, "checked-alias", "", true)
			require.NoError(t, result.localErr)
			require.Empty(t, probes)
			assert.Equal(t, test.state, list()["checked-alias"].Availability.State, test.finish)
		}
	})
	t.Run("a manual test uses the final override for its single choice", func(t *testing.T) {
		previous := channel.ParamOverride
		t.Cleanup(func() {
			channel.ParamOverride = previous
			require.NoError(t, channel.Update())
		})
		for _, tc := range []struct {
			limit int
			want  bool
		}{{8, false}, {64, true}} {
			channel.ParamOverride = common.GetPointer(fmt.Sprintf(`{"max_tokens":%d}`, tc.limit))
			require.NoError(t, channel.Update())
			probes <- probe{status: http.StatusOK, body: `{"choices":[{"message":{"role":"assistant","content":null},"finish_reason":"length"}],"usage":{"completion_tokens":32}}`}
			result := testChannel(t.Context(), channel, root.Id, "checked-alias", "", false)
			require.NoError(t, result.localErr)
			assert.Equal(t, tc.want, result.measured, "limit %d", tc.limit)
		}
	})
	t.Run("a model override cannot confirm a pass-through request", func(t *testing.T) {
		seen := make(chan string, 1)
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			var request struct {
				Model string `json:"model"`
			}
			assert.NoError(t, common.DecodeJson(r.Body, &request))
			seen <- request.Model
			w.Header().Set("Content-Type", "application/json")
			_, _ = fmt.Fprintf(w, `{"id":"test","model":%q,"object":"chat.completion","choices":[{"index":0,"message":{"role":"assistant","content":"ok"},"finish_reason":"stop"}],"usage":{"completion_tokens":1,"prompt_tokens":1,"total_tokens":2}}`, request.Model)
		}))
		defer srv.Close()
		channel.BaseURL = &srv.URL
		channel.SetSetting(dto.ChannelSettings{PassThroughBodyEnabled: true})
		channel.ModelMapping = common.GetPointer("{}")
		channel.ParamOverride = common.GetPointer(`{"model":"working"}`)
		require.NoError(t, channel.Update())
		result := testChannel(t.Context(), channel, root.Id, "checked-alias", "", false)
		require.NoError(t, result.localErr)
		require.Len(t, seen, 1)
		assert.Equal(t, "working", <-seen)
		assert.Equal(t, "connected", list()["checked-alias"].Availability.State)
		channel.ParamOverride = common.GetPointer(`{"user":"fixture"}`)
		require.NoError(t, channel.Update())
		result = testChannel(t.Context(), channel, root.Id, "checked-alias", "", false)
		require.NoError(t, result.localErr)
		require.Len(t, seen, 1)
		assert.Equal(t, "checked-alias", <-seen)
		assert.Equal(t, "responding", list()["checked-alias"].Availability.State)
	})
}

func TestScheduledPerformanceMeasuresWithoutCustomerUsage(t *testing.T) {
	require.NoError(t, i18n.Init())
	db := modelManagementDB(t, "sqlite", "")
	require.NoError(t, db.AutoMigrate(&model.Log{}, &model.PerfMetric{}, &model.ChannelTestMetric{}))
	settings := perf_metrics_setting.GetSetting()
	oldInterval := common.RequestInterval
	t.Cleanup(func() {
		common.RequestInterval = oldInterval
		common.OptionMapRWMutex.Lock()
		*config.GlobalConfig.Get("perf_metrics_setting").(*perf_metrics_setting.PerfMetricsSetting) = settings
		common.OptionMapRWMutex.Unlock()
	})
	common.RequestInterval = 0
	const enabled = "perf_metrics_setting.auto_test_models"
	require.NoError(t, model.UpdateOption("perf_metrics_setting.enabled", "true"))
	require.NoError(t, model.UpdateOption(enabled, "true"))
	service.InitHttpClient()
	withTieredBillingConfig(t, map[string]string{"unavailable": "tiered_expr"}, map[string]string{"unavailable": `tier("base", p + c)`})
	root := model.User{Username: "tester", Role: common.RoleRootUser, Status: common.UserStatusEnabled, Group: "default", Quota: 500}
	require.NoError(t, db.Create(&root).Error)
	var calls atomic.Int32
	started := make(chan struct{})
	disconnected := make(chan struct{})
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var req dto.GeneralOpenAIRequest
		assert.NoError(t, common.DecodeJson(r.Body, &req))
		assert.Equal(t, "/v1/chat/completions", r.URL.Path)
		assert.Equal(t, common.GetPointer(uint(16)), req.MaxTokens)
		if calls.Add(1) == 5 {
			close(started)
			<-r.Context().Done()
			close(disconnected)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		if req.Model == "out-of-range" {
			_, _ = io.WriteString(w, `{"model":"out-of-range","choices":[{"message":{"role":"assistant","content":null},"finish_reason":"length"}],"usage":{"completion_tokens":1000000}}`)
			return
		}
		if req.Model == "limited" {
			_, _ = io.WriteString(w, `{"model":"limited","choices":[{"message":{"role":"assistant","content":null},"finish_reason":"length"}],"usage":{"prompt_tokens":10,"completion_tokens":16,"total_tokens":26}}`)
			return
		}
		if req.Model == "unavailable" {
			w.WriteHeader(http.StatusServiceUnavailable)
			_, _ = io.WriteString(w, `{"error":{"code":"server_error","message":"Unavailable"}}`)
			return
		}
		assert.Equal(t, "provider-name", req.Model)
		_, _ = io.WriteString(w, `{"model":"provider-name","object":"chat.completion","choices":[{"index":0,"message":{"role":"assistant","content":"ok"},"finish_reason":"stop"}],"usage":{"completion_tokens":1,"prompt_tokens":1,"total_tokens":2}}`)
	}))
	defer upstream.Close()
	defer upstream.CloseClientConnections()
	channel := model.Channel{Type: constant.ChannelTypeOpenAI, Name: "local", Key: "local", BaseURL: &upstream.URL, Models: "checked,limited,out-of-range,unavailable", Group: "default", ModelMapping: common.GetPointer(`{"checked":"provider-name"}`)}
	require.NoError(t, db.Create(&channel).Error)
	require.NoError(t, channel.AddAbilities(nil))
	model.InvalidatePricingCache()
	// The administrator's ordinary test still enforces the retail price.
	manual := testChannel(t.Context(), &channel, root.Id, "checked", "", false)
	require.Error(t, manual.localErr)
	assert.Equal(t, types.ErrorCodeModelPriceError, manual.newAPIError.GetErrorCode())
	assert.Zero(t, calls.Load())
	h := modelPerformanceTestHandler{}
	report, err := h.run(t.Context(), testModelPerformance, func(int, int) {})
	require.NoError(t, err)
	assert.Equal(t, modelTestCounts{Attempted: 4, Succeeded: 2, Failed: 1, Unmeasured: 1}, report)
	assert.Equal(t, int32(4), calls.Load())
	metrics := modelSquareData[perfmetrics.SummaryAllResult](t, GetDashboardPerfMetricsSummary, "/api/data/perf-metrics/summary", "")
	require.NotNil(t, metrics.ChannelTests)
	require.Len(t, metrics.ChannelTests.Models, 3)
	assert.Equal(t, "checked", metrics.ChannelTests.Models[0].ModelName)
	assert.Equal(t, 100.0, metrics.ChannelTests.Models[0].SuccessRate)
	assert.Equal(t, "limited", metrics.ChannelTests.Models[1].ModelName)
	assert.Equal(t, 100.0, metrics.ChannelTests.Models[1].SuccessRate)
	assert.Equal(t, 0.0, metrics.ChannelTests.Models[2].SuccessRate)
	assert.Equal(t, 66.67, metrics.ChannelTests.Summary.SuccessRate)
	require.NoError(t, db.Take(&root).Error)
	assert.Equal(t, 500, root.Quota)
	assert.Zero(t, root.UsedQuota)
	assert.Zero(t, root.RequestCount)
	var entries int64
	require.NoError(t, db.Model(&model.Log{}).Count(&entries).Error)
	assert.Zero(t, entries)
	require.NoError(t, db.Take(&channel).Error)
	assert.Equal(t, common.ChannelStatusEnabled, channel.Status)
	assert.Zero(t, channel.UsedQuota)
	assert.Zero(t, channel.TestTime)

	// A lost task lease must interrupt an outstanding request without
	// turning cancellation into an apparent provider outage.
	ctx, cancel := context.WithCancel(t.Context())
	defer cancel()
	done := make(chan testResult, 1)
	go func() { done <- testModelPerformance(ctx, &channel, root.Id, "checked", constant.EndpointTypeOpenAI) }()
	select {
	case <-started:
	case <-time.After(5 * time.Second):
		t.Fatal("the test did not reach the upstream")
	}
	cancel()
	select {
	case <-disconnected:
	case <-time.After(5 * time.Second):
		t.Fatal("the cancelled test kept the upstream request open")
	}
	assert.False(t, (<-done).measured)
	require.NoError(t, db.Model(&model.ChannelTestMetric{}).Count(&entries).Error)
	assert.Equal(t, int64(3), entries)

	upstream.Close()
	unreachable := testModelPerformance(t.Context(), &channel, root.Id, "checked", constant.EndpointTypeOpenAI)
	require.Error(t, unreachable.localErr)
	assert.True(t, unreachable.measured)
	assert.False(t, unreachable.success)
	checked := modelSquareData[perfmetrics.QueryResult](t, GetPerfMetrics, "/api/perf-metrics?model=checked", "default")
	require.NotNil(t, checked.ChannelTests)
	assert.Equal(t, int64(2), checked.ChannelTests.SampleCount)
	assert.Equal(t, 50.0, checked.ChannelTests.Summary.SuccessRate)
}

func TestChannelTestTimingAndOutputBounds(t *testing.T) {
	sent := time.Unix(1_800_000_000, 0)
	info := &relaycommon.RelayInfo{RelayFormat: types.RelayFormatOpenAI, IsStream: true, FirstResponseTime: sent.Add(250 * time.Millisecond)}
	sample := channelTestMeasurement(info, sent, sent.Add(time.Second), true, 12)
	assert.Equal(t, sent.Add(time.Second).Unix(), sample.MeasuredAt)
	assert.Equal(t, int64(1000), sample.LatencyMs)
	assert.Equal(t, int64(250), sample.TtftMs)
	assert.Equal(t, int64(750), sample.GenerationMs)
	assert.Equal(t, int64(12), sample.OutputTokens)
	// A provider may omit the totals used by an adaptor to normalize usage.
	partial := &relaycommon.RelayInfo{RelayFormat: types.RelayFormatOpenAI, PerformanceOutputTokens: 16}
	for _, normalized := range []int{0, 26} {
		direct := channelTestMeasurement(partial, sent, sent.Add(1600*time.Millisecond), true, normalized)
		assert.Equal(t, int64(16), direct.OutputTokens)
		assert.Equal(t, int64(1600), direct.GenerationMs)
	}
	oversized := &relaycommon.RelayInfo{RelayFormat: types.RelayFormatOpenAI, PerformanceOutputTokens: math.MaxInt64}
	invalid := channelTestMeasurement(oversized, sent, sent.Add(time.Second), true, 0)
	assert.Zero(t, invalid.OutputTokens)
	assert.Zero(t, invalid.GenerationMs)
	assert.Equal(t, int64(1000), invalid.LatencyMs)
	multiple := &relaycommon.RelayInfo{RelayFormat: types.RelayFormatOpenAI, Request: &dto.GeneralOpenAIRequest{MaxTokens: common.GetPointer(uint(16)), N: common.GetPointer(2)}}
	assert.Equal(t, int64(24), channelTestMeasurement(multiple, sent, sent.Add(time.Second), true, 24).OutputTokens)

	failed := channelTestMeasurement(info, sent, sent.Add(time.Second), false, 12)
	assert.Zero(t, failed.OutputTokens)
	assert.Zero(t, failed.GenerationMs)
	assert.Zero(t, failed.TtftMs)
	_, safe := channelTestOutputLimit([]byte(`{"max_completion_tokens":16}`), types.RelayFormatOpenAI)
	assert.True(t, safe)
	for _, body := range []string{`{}`, `{"max_tokens":0}`, `{"max_output_tokens":4000}`, `{"max_tokens":16,"max_completion_tokens":1000}`} {
		_, safe := channelTestOutputLimit([]byte(body), types.RelayFormatOpenAI)
		assert.False(t, safe, body)
	}
}

func TestChannelTestPerformanceVisibility(t *testing.T) {
	originalGroups := setting.UserUsableGroups2JSONString()
	originalRatios := ratio_setting.GroupRatio2JSONString()
	t.Cleanup(func() {
		require.NoError(t, setting.UpdateUserUsableGroupsByJSONString(originalGroups))
		require.NoError(t, ratio_setting.UpdateGroupRatioByJSONString(originalRatios))
	})
	for _, dialect := range []struct{ kind, env string }{{"sqlite", ""}, {"mysql", "TEST_MYSQL_DSN"}, {"postgres", "TEST_POSTGRES_DSN"}} {
		t.Run(dialect.kind, func(t *testing.T) {
			if dialect.env != "" && os.Getenv(dialect.env) == "" {
				t.Skip("set " + dialect.env + " to run this database")
			}
			db := modelManagementDB(t, dialect.kind, os.Getenv(dialect.env))
			require.NoError(t, db.AutoMigrate(&model.PerfMetric{}, &model.ChannelTestMetric{}))
			perfmetrics.DiscardHotBuckets()
			t.Cleanup(perfmetrics.DiscardHotBuckets)
			require.NoError(t, setting.UpdateUserUsableGroupsByJSONString(`{"default":"Public"}`))
			require.NoError(t, ratio_setting.UpdateGroupRatioByJSONString(`{"default":1,"internal":2}`))
			for _, ch := range []model.Channel{
				{Id: 1, Group: "default,internal", Models: "alpha", Status: common.ChannelStatusEnabled},
				{Id: 2, Group: "internal", Models: "alpha", Status: common.ChannelStatusEnabled},
				{Id: 3, Group: "DEFAULT", Models: "restricted", Status: common.ChannelStatusEnabled},
			} {
				require.NoError(t, db.Create(&ch).Error)
				require.NoError(t, ch.AddAbilities(nil))
			}
			ts := time.Now().UTC().Truncate(time.Hour).Add(-time.Hour).Unix()
			require.NoError(t, db.Create(&[]model.ChannelTestMetric{
				{ChannelID: 1, ModelName: "alpha", MeasuredAt: ts, BucketTs: ts, Success: true, LatencyMs: 2000, TtftMs: 500, OutputTokens: 6, GenerationMs: 1500},
				{ChannelID: 2, ModelName: "alpha", MeasuredAt: ts, BucketTs: ts, LatencyMs: 100},
				{ChannelID: 3, ModelName: "restricted", MeasuredAt: ts, BucketTs: ts, LatencyMs: 150},
				{ChannelID: 1, ModelName: "alpha", MeasuredAt: ts - 86400, BucketTs: ts - 86400},
				{ChannelID: 1, ModelName: "ALPHA", MeasuredAt: ts, BucketTs: ts},
				{ChannelID: 1, ModelName: "alpha", MeasuredAt: ts, BucketTs: ts, PassThrough: true},
				{ChannelID: 1, ModelName: "alpha", MeasuredAt: ts, BucketTs: ts, CatalogEditedAt: 123},
			}).Error)
			const detail = "/api/perf-metrics?model=alpha"
			const summary = "/api/perf-metrics/summary?recent_model=alpha"
			public := modelSquareData[perfmetrics.QueryResult](t, GetPerfMetrics, detail, "default")
			require.NotNil(t, public.ChannelTests)
			assert.Nil(t, public.Summary)
			assert.Empty(t, public.Groups)
			assert.Equal(t, int64(1), public.ChannelTests.SampleCount)
			assert.Equal(t, &perfmetrics.Summary{SuccessRate: 100, AvgLatencyMs: 2000, AvgTps: 4}, public.ChannelTests.Summary)
			require.Len(t, public.ChannelTests.Groups, 1)
			assert.Equal(t, "default", public.ChannelTests.Groups[0].Group)
			assert.Equal(t, int64(500), public.ChannelTests.Groups[0].AvgTtftMs)
			cards := modelSquareData[perfmetrics.SummaryAllResult](t, GetPerfMetricsSummary, summary, "default")
			assert.Empty(t, cards.Models)
			require.NotNil(t, cards.ChannelTests)
			require.Len(t, cards.ChannelTests.Models, 1)
			assert.Equal(t, public.ChannelTests.Summary, cards.ChannelTests.Summary)
			assert.Nil(t, modelSquareData[perfmetrics.QueryResult](t, GetPerfMetrics, detail+"&group=internal", "default").ChannelTests)
			assert.Nil(t, modelSquareData[perfmetrics.QueryResult](t, GetPerfMetrics, "/api/perf-metrics?model=ALPHA", "default").ChannelTests)

			both := modelSquareData[perfmetrics.QueryResult](t, GetPerfMetrics, detail, "internal").ChannelTests
			require.NotNil(t, both)
			assert.Equal(t, int64(2), both.SampleCount)
			assert.Equal(t, &perfmetrics.Summary{SuccessRate: 50, AvgLatencyMs: 1050, AvgTps: 4}, both.Summary)
			require.Len(t, both.Series, 1)
			assert.Equal(t, 50.0, both.Series[0].SuccessRate)
			require.Len(t, both.Groups, 2)
			assert.Equal(t, 100.0, both.Groups[0].SuccessRate)
			assert.Equal(t, 50.0, both.Groups[1].SuccessRate)
			all := modelSquareData[perfmetrics.SummaryAllResult](t, GetPerfMetricsSummary, summary, "internal").ChannelTests
			require.NotNil(t, all)
			require.Len(t, all.Models, 1)
			assert.Equal(t, int64(2), all.Models[0].SampleCount)
			assert.Equal(t, both.Summary, all.Summary)
			assert.Equal(t, []perfmetrics.SuccessRatePoint{{Ts: ts, SuccessRate: 50}}, all.Models[0].RecentSuccessSeries)

			require.NoError(t, db.Create(&model.PerfMetric{ModelName: "alpha", Group: "default", BucketTs: ts, RequestCount: 4, SuccessCount: 3}).Error)
			mixed := modelSquareData[perfmetrics.QueryResult](t, GetPerfMetrics, detail, "internal")
			require.NotNil(t, mixed.Summary)
			assert.Equal(t, 75.0, mixed.Summary.SuccessRate)
			require.NotNil(t, mixed.ChannelTests)
			assert.Equal(t, both.SampleCount, mixed.ChannelTests.SampleCount)
			assert.Equal(t, both.Summary, mixed.ChannelTests.Summary)
			dashboard := modelSquareData[perfmetrics.SummaryAllResult](t, GetDashboardPerfMetricsSummary, summary, "")
			require.NotNil(t, dashboard.Summary)
			require.NotNil(t, dashboard.ChannelTests)
			assert.Equal(t, 75.0, dashboard.Summary.SuccessRate)
			assert.Equal(t, 33.33, dashboard.ChannelTests.Summary.SuccessRate)

			// Two probes in the same hourly bucket straddle the exact daily cutoff.
			end := ts - 2*86400 + 45*60
			cutoff := end - 86400
			dayStart := cutoff - cutoff%3600
			require.NoError(t, db.Create(&[]model.ChannelTestMetric{
				{ChannelID: 1, ModelName: "alpha", MeasuredAt: cutoff, BucketTs: dayStart},
				{ChannelID: 1, ModelName: "alpha", MeasuredAt: cutoff + 1, BucketTs: dayStart, Success: true},
			}).Error)
			atBoundary := perfmetrics.QueryResult{ModelName: "alpha", WindowStart: dayStart + 3600, WindowEnd: end}
			require.NoError(t, atBoundary.IncludeChannelTests(t.Context(), []string{"default"}))
			require.NotNil(t, atBoundary.ChannelTests)
			assert.Equal(t, int64(1), atBoundary.ChannelTests.SampleCount)
			assert.Equal(t, 100.0, atBoundary.ChannelTests.Summary.SuccessRate)
			wide := perfmetrics.SummaryAllResult{WindowStart: dayStart - 86400, WindowEnd: end}
			require.NoError(t, wide.IncludeChannelTests(t.Context(), nil))
			require.NotNil(t, wide.ChannelTests)
			require.Len(t, wide.ChannelTests.Models, 1)
			assert.Equal(t, []perfmetrics.SuccessRatePoint{{Ts: dayStart, SuccessRate: 100}}, wide.ChannelTests.Models[0].RecentSuccessSeries)
			expired := perfmetrics.SummaryAllResult{WindowStart: dayStart + 3600, WindowEnd: end + 1}
			require.NoError(t, expired.IncludeChannelTests(t.Context(), nil))
			assert.Nil(t, expired.ChannelTests)

			require.NoError(t, db.Model(&model.Channel{}).Where("id = ?", 1).Update("catalog_edited_at", time.Now().UnixNano()).Error)
			assert.Nil(t, modelSquareData[perfmetrics.QueryResult](t, GetPerfMetrics, detail, "default").ChannelTests)
			require.NoError(t, model.DeleteExpiredChannelTestMetrics(t.Context()))
			var count int64
			require.NoError(t, db.Model(&model.ChannelTestMetric{}).Count(&count).Error)
			assert.Equal(t, int64(6), count)

			// A gateway may be upgraded before the primary migrates the
			// optional series. Existing traffic is still usable in both views.
			require.NoError(t, db.Migrator().DropTable(&model.ChannelTestMetric{}))
			partial := modelSquareData[perfmetrics.QueryResult](t, GetPerfMetrics, detail, "default")
			require.True(t, partial.ChannelTestsUnavailable)
			assert.Nil(t, partial.ChannelTests)
			assert.Equal(t, mixed.Summary, partial.Summary)
			partialCards := modelSquareData[perfmetrics.SummaryAllResult](t, GetPerfMetricsSummary, summary, "default")
			require.True(t, partialCards.ChannelTestsUnavailable)
			assert.Nil(t, partialCards.ChannelTests)
			assert.Equal(t, mixed.Summary, partialCards.Summary)
		})
	}
}

func TestModelSquareGroupVisibility(t *testing.T) {
	originalGroups := setting.UserUsableGroups2JSONString()
	originalRatios := ratio_setting.GroupRatio2JSONString()
	t.Cleanup(func() {
		require.NoError(t, setting.UpdateUserUsableGroupsByJSONString(originalGroups))
		require.NoError(t, ratio_setting.UpdateGroupRatioByJSONString(originalRatios))
	})

	for _, dialect := range []struct{ kind, env string }{{"sqlite", ""}, {"mysql", "TEST_MYSQL_DSN"}, {"postgres", "TEST_POSTGRES_DSN"}} {
		t.Run(dialect.kind, func(t *testing.T) {
			if dialect.env != "" && os.Getenv(dialect.env) == "" {
				t.Skip("set " + dialect.env + " to run this database")
			}
			db := modelManagementDB(t, dialect.kind, os.Getenv(dialect.env))
			require.NoError(t, setting.UpdateUserUsableGroupsByJSONString(`{"default":"Public"}`))
			require.NoError(t, ratio_setting.UpdateGroupRatioByJSONString(`{"default":1,"internal":2}`))
			require.NoError(t, db.Create(&[]model.Ability{
				{Model: "shared", Group: "default", ChannelId: 1, Enabled: true},
				{Model: "shared", Group: "internal", ChannelId: 1, Enabled: true},
				{Model: "private-only", Group: "internal", ChannelId: 1, Enabled: true},
				{Model: "wildcard", Group: "all", ChannelId: 1, Enabled: true},
				{Model: "wildcard", Group: "internal", ChannelId: 1, Enabled: true},
			}).Error)
			model.InvalidatePricingCache()
			t.Cleanup(model.InvalidatePricingCache)

			guest := pricingByModelName(modelSquareData[[]model.Pricing](t, GetPricing, "/api/pricing", ""))
			assert.Equal(t, []string{"default"}, guest["shared"].EnableGroup)
			assert.Equal(t, []string{"all"}, guest["wildcard"].EnableGroup)
			assert.NotContains(t, guest, "private-only")
			member := pricingByModelName(modelSquareData[[]model.Pricing](t, GetPricing, "/api/pricing", "internal"))
			assert.ElementsMatch(t, []string{"default", "internal"}, member["shared"].EnableGroup)
			assert.Equal(t, []string{"internal"}, member["private-only"].EnableGroup)

			require.NoError(t, db.AutoMigrate(&model.PerfMetric{}, &model.ChannelTestMetric{}))
			perfmetrics.DiscardHotBuckets()
			t.Cleanup(perfmetrics.DiscardHotBuckets)
			ts := time.Now().Add(-time.Hour).Unix()
			require.NoError(t, db.Create(&[]model.PerfMetric{
				{ModelName: "shared", Group: "default", BucketTs: ts, RequestCount: 1, SuccessCount: 1},
				{ModelName: "shared", Group: "internal", BucketTs: ts, RequestCount: 1},
				{ModelName: "private-only", Group: "internal", BucketTs: ts, RequestCount: 1},
			}).Error)
			const detailPath = "/api/perf-metrics?model=shared"
			const summaryPath = "/api/perf-metrics/summary?recent_model=private-only"
			detail := modelSquareData[perfmetrics.QueryResult](t, GetPerfMetrics, detailPath, "")
			require.Len(t, detail.Groups, 1)
			assert.Equal(t, "default", detail.Groups[0].Group)
			denied := modelSquareData[perfmetrics.QueryResult](t, GetPerfMetrics, detailPath+"&group=internal", "")
			assert.Empty(t, denied.Groups)
			summary := modelSquareData[perfmetrics.SummaryAllResult](t, GetPerfMetricsSummary, summaryPath, "")
			require.Len(t, summary.Models, 1)
			assert.Equal(t, "shared", summary.Models[0].ModelName)
			assert.Equal(t, 100.0, summary.Models[0].SuccessRate)
			assert.NotContains(t, summary.RecentSuccessSeries, "private-only")
			allowed := modelSquareData[perfmetrics.QueryResult](t, GetPerfMetrics, detailPath+"&group=internal", "internal")
			require.Len(t, allowed.Groups, 1)
			assert.Equal(t, "internal", allowed.Groups[0].Group)

			require.NoError(t, setting.UpdateUserUsableGroupsByJSONString(`{}`))
			assert.Empty(t, modelSquareData[[]model.Pricing](t, GetPricing, "/api/pricing", ""))
			assert.Empty(t, modelSquareData[perfmetrics.QueryResult](t, GetPerfMetrics, detailPath, "").Groups)
			assert.Empty(t, modelSquareData[perfmetrics.SummaryAllResult](t, GetPerfMetricsSummary, summaryPath, "").Models)
			// A group may carry traffic without an explicit pricing multiplier.
			require.NoError(t, ratio_setting.UpdateGroupRatioByJSONString(`{}`))
			own := modelSquareData[perfmetrics.QueryResult](t, GetPerfMetrics, detailPath, "default")
			require.Len(t, own.Groups, 1)
			assert.Equal(t, "default", own.Groups[0].Group)
			cards := modelSquareData[perfmetrics.SummaryAllResult](t, GetPerfMetricsSummary, summaryPath+"&recent_model=shared", "default")
			require.Len(t, cards.Models, 1)
			assert.Equal(t, "shared", cards.Models[0].ModelName)
			assert.Equal(t, 100.0, cards.Models[0].SuccessRate)
			assert.Contains(t, cards.RecentSuccessSeries, "shared")
			assert.NotContains(t, cards.RecentSuccessSeries, "private-only")
			assert.Empty(t, modelSquareData[perfmetrics.QueryResult](t, GetPerfMetrics, detailPath+"&group=internal", "default").Groups)
			assert.Empty(t, modelSquareData[perfmetrics.SummaryAllResult](t, GetPerfMetricsSummary, summaryPath, "").Models)

			dashboard := modelSquareData[perfmetrics.SummaryAllResult](t, GetDashboardPerfMetricsSummary, "/api/data/perf-metrics/summary", "")
			assert.Len(t, dashboard.Models, 2)
			require.NotNil(t, dashboard.Summary)
			assert.Equal(t, 33.33, dashboard.Summary.SuccessRate)

			t.Run("filter summary and history by an exact visible group", func(t *testing.T) {
				const bucketOption = "perf_metrics_setting.bucket_time"
				previousBucket := perf_metrics_setting.GetSetting().BucketTime
				t.Cleanup(func() { require.NoError(t, model.UpdateOption(bucketOption, previousBucket)) })
				require.NoError(t, model.UpdateOption(bucketOption, "5min"))
				require.NoError(t, setting.UpdateUserUsableGroupsByJSONString(`{"default":"Public"}`))
				require.NoError(t, ratio_setting.UpdateGroupRatioByJSONString(`{"default":1,"internal":2}`))
				require.NoError(t, db.Create(&model.PerfMetric{
					ModelName: "case-only", Group: "DEFAULT", BucketTs: ts, RequestCount: 1,
				}).Error)
				const path = "/api/perf-metrics/summary?recent_model=shared&recent_model=case-only&recent_model=SHARED"
				allowed := modelSquareData[perfmetrics.SummaryAllResult](t, GetPerfMetricsSummary, path+"&group=default", "internal")
				require.Len(t, allowed.Models, 1)
				assert.Equal(t, "shared", allowed.Models[0].ModelName)
				assert.Equal(t, 100.0, allowed.Models[0].SuccessRate)
				require.Len(t, allowed.RecentSuccessSeries, 1)
				require.Len(t, allowed.RecentSuccessSeries["shared"], 1)
				assert.Equal(t, 100.0, allowed.RecentSuccessSeries["shared"][0].SuccessRate)
				detail := modelSquareData[perfmetrics.QueryResult](t, GetPerfMetrics, detailPath+"&group=default", "internal")
				assert.Equal(t, int64(300), detail.BucketSeconds)
				assert.Equal(t, detail.Summary, allowed.Summary)
				assert.Empty(t, modelSquareData[perfmetrics.QueryResult](t, GetPerfMetrics, "/api/perf-metrics?model=SHARED", "").Groups)
				for _, group := range []string{"unknown", "internal", "DEFAULT"} {
					denied := modelSquareData[perfmetrics.SummaryAllResult](t, GetPerfMetricsSummary, path+"&group="+group, "")
					assert.Nil(t, denied.Summary, group)
					assert.Empty(t, denied.Models, group)
					assert.Empty(t, denied.RecentSuccessSeries, group)
				}
				require.NoError(t, db.Create(&[]model.PerfMetric{
					{ModelName: "mixed-case", Group: "default", BucketTs: ts, RequestCount: 1, SuccessCount: 1},
					{ModelName: "MIXED-CASE", Group: "internal", BucketTs: ts, RequestCount: 1},
				}).Error)
				unfiltered := modelSquareData[perfmetrics.SummaryAllResult](t, GetPerfMetricsSummary, path+"&group=", "internal")
				rates := map[string]float64{}
				for _, item := range unfiltered.Models {
					rates[item.ModelName] = item.SuccessRate
				}
				assert.Equal(t, map[string]float64{"shared": 50, "private-only": 0, "mixed-case": 100, "MIXED-CASE": 0}, rates)
			})
		})
	}
}

func decodeUserModelsResponse(t *testing.T, recorder *httptest.ResponseRecorder) []string {
	t.Helper()

	require.Equal(t, http.StatusOK, recorder.Code)
	var payload userModelsResponse
	require.NoError(t, common.Unmarshal(recorder.Body.Bytes(), &payload))
	require.True(t, payload.Success)
	return payload.Data
}

func TestPlaygroundRouteRejectionIsScopedAndReversible(t *testing.T) {
	const userID, channelID = 1008, 8201
	const group, name = "default", "claude-opus-4-8"
	record := func(err *types.SuperMindError) {
		model.RecordPlaygroundRouteResult(userID, group, channelID, name, err)
	}
	t.Cleanup(func() { record(nil) })
	rejection := types.OpenAIError{Code: "model_not_found", Message: "Unknown model: " + name}
	for _, ignored := range []*types.SuperMindError{
		types.NewErrorWithStatusCode(errors.New("no route"), types.ErrorCodeModelNotFound, http.StatusNotFound),
		types.WithOpenAIError(types.OpenAIError{Code: "invalid_request_error", Message: rejection.Message}, http.StatusBadRequest),
		types.WithOpenAIError(rejection, http.StatusTooManyRequests),
		types.WithOpenAIError(rejection, http.StatusBadGateway),
	} {
		record(ignored)
		assert.True(t, model.PlaygroundRouteAvailable(userID, group, channelID, name))
	}
	for _, status := range []int{http.StatusBadRequest, http.StatusNotFound} {
		record(types.WithOpenAIError(rejection, status))
		require.False(t, model.PlaygroundRouteAvailable(userID, group, channelID, name))
		assert.True(t, model.PlaygroundRouteAvailable(userID, group, channelID+1, name))
		assert.True(t, model.PlaygroundRouteAvailable(userID, group, channelID, "claude-opus-4.8"))
		assert.True(t, model.PlaygroundRouteAvailable(userID, "vip", channelID, name))
		assert.True(t, model.PlaygroundRouteAvailable(userID+1, group, channelID, name))
		record(nil)
		assert.True(t, model.PlaygroundRouteAvailable(userID, group, channelID, name))
	}
}

func TestPlaygroundUpstreamErrors(t *testing.T) {
	const owner, group, name = 711, "default", "my-alias"
	for i, tc := range []struct {
		body                     string
		chat, multiKey, rejected bool
	}{
		{`{"error":{"message":"Unknown model: claude-opus-4-8."}}`, true, false, true},
		{`{"message":"Unknown model: claude-opus-4-8"}`, true, false, true},
		{`{"error":"Unknown model: claude-opus-4-8"}`, true, false, true},
		{`{"error":{"message":"Unknown model: different"}}`, true, false, false},
		{`{"error":{"message":"Unknown model: claude-opus-4-8","code":"invalid_parameter"}}`, true, false, false},
		{`{"error":{"message":"Unknown model: claude-opus-4-8"}}`, false, false, false},
		{`{"error":{"message":"Unknown model","code":"model_not_found"}}`, true, true, false},
	} {
		ctx, _ := gin.CreateTestContext(httptest.NewRecorder())
		ctx.Request = httptest.NewRequest(http.MethodPost, "/pg/chat/completions", nil)
		info := &relaycommon.RelayInfo{UserId: owner, TokenGroup: group, OriginModelName: name, IsPlayground: tc.chat,
			ChannelMeta: &relaycommon.ChannelMeta{ChannelId: 6734 + i, UpstreamModelName: "claude-opus-4-8", ChannelIsMultiKey: tc.multiKey}}
		resp := &http.Response{StatusCode: http.StatusNotFound, Body: io.NopCloser(strings.NewReader(tc.body))}
		err := service.ChatUpstreamError(ctx, info, resp)
		require.NotNil(t, err)
		assert.Equal(t, tc.rejected, !model.PlaygroundRouteAvailable(owner, group, info.ChannelId, name), tc.body)
		if tc.rejected {
			assert.Equal(t, types.ErrorCodeModelNotFound, err.GetErrorCode())
		}
		model.RecordPlaygroundRouteResult(owner, group, info.ChannelId, name, nil)
	}
}

func TestPlaygroundRetryPrefersRemainingChannel(t *testing.T) {
	db := setupModelListControllerTestDB(t)
	const user, name, group = 8033, "claude-fable-5-2", "default"
	// A stale enabled ability must not outrank a usable route.
	stale := &model.Channel{Id: 50, Type: constant.ChannelTypeOpenAI, Name: "offline", Status: common.ChannelStatusManuallyDisabled,
		Group: group, Models: name, Priority: common.GetPointer(int64(40))}
	require.NoError(t, db.Create(stale).Error)
	require.NoError(t, db.Create(&model.Ability{Group: group, Model: name, ChannelId: stale.Id, Enabled: true, Priority: stale.Priority}).Error)
	for i, priority := range []int64{30, 20, 10} {
		ch := &model.Channel{Id: 51 + i, Type: constant.ChannelTypeOpenAI, Name: fmt.Sprintf("chat-%d", i), Status: common.ChannelStatusEnabled,
			Group: group, Models: name, Priority: &priority}
		require.NoError(t, db.Create(ch).Error)
		require.NoError(t, ch.AddAbilities(nil))
	}
	memory := common.MemoryCacheEnabled
	t.Cleanup(func() { common.MemoryCacheEnabled = memory })
	for _, cached := range []bool{false, true} {
		t.Run(fmt.Sprintf("cached=%t", cached), func(t *testing.T) {
			common.MemoryCacheEnabled = cached
			model.InitChannelCache()
			ctx, _ := gin.CreateTestContext(httptest.NewRecorder())
			ctx.Set("id", user)
			service.GetChannelConstraints(ctx).AddFilter(gatewaydto.ChannelFilter{
				Kind: gatewaydto.FilterPlaygroundAvailability, PlaygroundUserID: user, PlaygroundGroup: group,
			})
			param := &service.RetryParam{Ctx: ctx, TokenGroup: group, ModelName: name, RequestPath: "/pg/chat/completions"}
			ch, _, err := service.CacheGetRandomSatisfiedChannel(param)
			require.NoError(t, err)
			require.NotNil(t, ch)
			require.Equal(t, 51, ch.Id)
			ctx.Set("channel_id", ch.Id)
			model.RecordPlaygroundRouteResult(user, group, 51, name, types.WithOpenAIError(types.OpenAIError{Code: "model_not_found"}, http.StatusNotFound))
			t.Cleanup(func() { model.RecordPlaygroundRouteResult(user, group, 51, name, nil) })
			param.IncreaseRetry()
			next, _, err := service.CacheGetRandomSatisfiedChannel(param)
			require.NoError(t, err)
			require.NotNil(t, next)
			assert.Equal(t, 52, next.Id)
			assert.Equal(t, 1, param.GetRetry(), "the retry still counts towards the request limit")
		})
	}
}

func TestPlaygroundFormatsMatchSelection(t *testing.T) {
	settings := model_setting.GetGlobalSettings()
	original := *settings
	t.Cleanup(func() { *settings = original })
	settings.PassThroughRequestEnabled = false
	settings.ChatCompletionsToResponsesPolicy = model_setting.ChatCompletionsToResponsesPolicy{
		Enabled: true, ChannelIDs: []int{100}, ModelPatterns: []string{"^chat-ready$"},
	}
	filters := []gatewaydto.ChannelFilter{{Kind: gatewaydto.FilterRequestPath, RequestPath: "/pg/chat/completions"}}
	ch := &model.Channel{Id: 100, Type: constant.ChannelTypeCodex}
	matches := func(modelName string) bool {
		ok, _ := model.ChannelSatisfiesFilters(ch, modelName, filters)
		return ok
	}
	assert.True(t, matches("chat-ready"))
	assert.False(t, matches("responses-only"))
	ch.SetSetting(dto.ChannelSettings{PassThroughBodyEnabled: true})
	assert.False(t, matches("chat-ready"))
	ch.Setting = nil
	settings.PassThroughRequestEnabled = true
	assert.False(t, matches("chat-ready"))
	ch.Type = constant.ChannelTypeOpenAI
	assert.True(t, matches("chat-ready"))
	assert.False(t, matches("text-embedding-test"))
	filters[0].RequestPath = "/v1/embeddings"
	assert.True(t, matches("text-embedding-test"))
}

func TestPlaygroundCatalogPreservesProviderVariants(t *testing.T) {
	for i, tc := range []struct {
		kind    int
		base    string
		variant string
	}{
		{constant.ChannelTypeXai, "grok-3", "grok-3-search"},
		{constant.ChannelTypeXai, "grok-3-mini", "grok-3-mini-high"},
		{constant.ChannelTypeXai, "grok-3-mini", "grok-3-mini-low"},
		{constant.ChannelTypeBaiduV2, "ernie-4.5", "ernie-4.5-search"},
		{constant.ChannelTypeVolcEngine, "deepseek-v3", "deepseek-v3-thinking"},
	} {
		ch := &model.Channel{Id: 9650 + i, Type: tc.kind, Status: common.ChannelStatusEnabled}
		local := []string{tc.base, tc.variant, "retired"}
		model.RecordPlaygroundCatalog(ch, local, []string{tc.base}, local[1:])
		t.Cleanup(func() { model.RecordPlaygroundCatalog(ch, local, local, nil) })
		filters := []gatewaydto.ChannelFilter{{Kind: gatewaydto.FilterPlaygroundAvailability, PlaygroundUserID: 10, PlaygroundGroup: "default"}}
		ok, _ := model.ChannelSatisfiesFilters(ch, tc.variant, filters)
		assert.True(t, ok, tc.variant)
		ok, _ = model.ChannelSatisfiesFilters(ch, "retired", filters)
		assert.False(t, ok, tc.variant)
	}
}

func TestChatModelListUsesAvailableRoutes(t *testing.T) {
	const owner, primary, backup = 8911, 8361, 8362
	const group = "default"
	const missing, shared = "claude-opus-4-8", "claude-fable-5-2"
	const healthy, embedding, disabled, alias = "claude-opus-4.8", "text-embedding-test", "disabled-model", "public-alias"
	for _, dialect := range []struct{ kind, env string }{{"sqlite", ""}, {"mysql", "TEST_MYSQL_DSN"}, {"postgres", "TEST_POSTGRES_DSN"}} {
		t.Run(dialect.kind, func(t *testing.T) {
			if dialect.env != "" && os.Getenv(dialect.env) == "" {
				t.Skip("set " + dialect.env + " to run this database")
			}
			db := modelManagementDB(t, dialect.kind, os.Getenv(dialect.env))
			modes, exprs := map[string]string{}, map[string]string{}
			for _, name := range []string{missing, shared, healthy, embedding, disabled, alias} {
				modes[name] = "tiered_expr"
				exprs[name] = `tier("base", p * 1)`
			}
			withTieredBillingConfig(t, modes, exprs)
			require.NoError(t, db.Create(&model.User{Id: owner, Username: "chat-route-owner", Group: group, Status: common.UserStatusEnabled}).Error)
			require.NoError(t, db.Create(&[]model.Channel{
				{Id: primary, Type: constant.ChannelTypeOpenAI, Name: "first", Status: common.ChannelStatusEnabled, ModelMapping: common.GetPointer(`{"public-alias":"real-upstream"}`)},
				{Id: backup, Type: constant.ChannelTypeAnthropic, Name: "second", Status: common.ChannelStatusEnabled},
				{Id: backup + 1, Type: constant.ChannelTypeOpenAI, Name: "disabled", Status: common.ChannelStatusManuallyDisabled},
				{Id: backup + 2, Type: constant.ChannelTypeAdvancedCustom, Name: "invalid", Status: common.ChannelStatusEnabled, OtherSettings: "not-settings"},
			}).Error)
			require.NoError(t, db.Create(&[]model.Ability{
				{Group: group, Model: missing, ChannelId: primary, Enabled: true},
				{Group: group, Model: shared, ChannelId: primary, Enabled: true},
				{Group: group, Model: shared, ChannelId: backup, Enabled: true},
				{Group: group, Model: healthy, ChannelId: backup, Enabled: true},
				{Group: group, Model: alias, ChannelId: primary, Enabled: true},
				{Group: group, Model: embedding, ChannelId: primary, Enabled: true},
				{Group: group, Model: "zz-unpriced-model", ChannelId: primary, Enabled: true},
				{Group: group, Model: disabled, ChannelId: backup + 1, Enabled: true},
				{Group: group, Model: disabled, ChannelId: backup + 2, Enabled: true},
				{Group: "private", Model: missing, ChannelId: backup, Enabled: true},
			}).Error)
			list := func(query string) userModelsResponse {
				recorder := httptest.NewRecorder()
				ctx, _ := gin.CreateTestContext(recorder)
				ctx.Request = httptest.NewRequest(http.MethodGet, "/api/user/models?"+query, nil)
				ctx.Set("id", owner)
				GetUserModels(ctx)
				require.Equal(t, http.StatusOK, recorder.Code)
				var result userModelsResponse
				require.NoError(t, common.Unmarshal(recorder.Body.Bytes(), &result))
				require.True(t, result.Success)
				return result
			}
			const query = "group=default&for_chat=true"
			assert.ElementsMatch(t, []string{missing, shared, healthy, alias}, list(query).Data)
			err := types.WithOpenAIError(types.OpenAIError{Code: "model_not_found", Message: "Unknown model"}, http.StatusNotFound)
			for _, name := range []string{missing, shared} {
				model.RecordPlaygroundRouteResult(owner, group, primary, name, err)
				t.Cleanup(func() { model.RecordPlaygroundRouteResult(owner, group, primary, name, nil) })
			}
			got := list(query)
			assert.ElementsMatch(t, []string{shared, healthy, alias}, got.Data)
			assert.Equal(t, []string{missing}, got.UnavailableModels)
			assert.Empty(t, list("group=private&for_chat=true").Data)
			assert.Empty(t, list("group=private&for_chat=true").UnavailableModels)
			general := list("group=default")
			assert.Contains(t, general.Data, missing)
			assert.Contains(t, general.Data, embedding)
			assert.Empty(t, general.UnavailableModels)
			model.RecordPlaygroundRouteResult(owner, group, primary, missing, nil)
			assert.Contains(t, list(query).Data, missing)
			var invalid model.Channel
			require.NoError(t, db.Select("settings").First(&invalid, backup+2).Error)
			assert.Equal(t, "not-settings", invalid.OtherSettings, "reading the model list must never rewrite channel settings")

			// Only the administrator's existing discovery operation may contact the provider.
			responses := make(chan string, 5)
			responses <- `{"data":[]}`
			responses <- `{"data":[{"id":"claude-fable-5-2"}],"has_more":true}`
			responses <- `{"data":[{"id":"claude-fable-5-2"}]}`
			responses <- `{"data":[{"id":"claude-opus-4-8"}],"has_more":true}`
			responses <- `{"data":[{"id":"claude-opus-4-8"},{"id":"claude-fable-5-2"}]}`
			close(responses)
			server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				assert.Equal(t, "/v1/models", r.URL.Path)
				_, _ = w.Write([]byte(<-responses))
			}))
			t.Cleanup(server.Close)
			var ch model.Channel
			require.NoError(t, db.First(&ch, primary).Error)
			ch.Models = strings.Join([]string{missing, shared, alias}, ",")
			ch.Key, ch.BaseURL = "local-fixture", &server.URL
			settings := dto.ChannelOtherSettings{UpstreamModelUpdateCheckEnabled: true}
			check := func() userModelsResponse {
				_, _, err := checkAndPersistChannelUpstreamModelUpdates(&ch, &settings, true, false)
				require.NoError(t, err)
				return list(query)
			}
			_, _, fetchErr := checkAndPersistChannelUpstreamModelUpdates(&ch, &settings, true, false)
			var notice *common.Message
			require.ErrorAs(t, fetchErr, &notice)
			assert.Equal(t, "The provider returned no valid model IDs.", notice.Key)
			assert.Contains(t, list(query).Data, missing, "an empty discovery result cannot disable every model")
			assert.Contains(t, check().Data, missing, "a partial page must not be used for removals")
			assert.Empty(t, settings.UpstreamModelUpdateLastRemovedModels)
			got = check()
			assert.ElementsMatch(t, []string{shared, healthy, alias}, got.Data)
			assert.Equal(t, []string{missing}, got.UnavailableModels)
			assert.Contains(t, list("group=default").Data, missing)
			assert.Contains(t, check().Data, missing, "a partial page can confirm that a missing ID is back")
			assert.Contains(t, check().Data, missing, "a corrected catalog restores the route immediately")

			model.RecordPlaygroundRouteResult(owner, group, primary, missing, err)
			ch.Group = group
			ch.Tag = common.GetPointer("chat-group-edit")
			ch.ModelMapping = common.GetPointer(`{"public-alias":"real-upstream","claude-opus-4-8":"replacement"}`)
			require.NoError(t, ch.Update())
			assert.Contains(t, list(query).Data, missing, "a saved edit can repair the route before the timeout")

			model.RecordPlaygroundRouteResult(owner, group, primary, missing, err)
			fixed := `{"claude-opus-4-8":"fixed-in-bulk"}`
			require.NoError(t, model.EditChannelByTag(*ch.Tag, nil, nil, &fixed, nil, nil, nil, nil, nil, nil))
			assert.Contains(t, list(query).Data, missing, "a tag edit must also release the repaired route")
		})
	}
}

func TestGetUserModelsFiltersByRequestedGroupAndPrice(t *testing.T) {
	withTieredBillingConfig(t, map[string]string{
		"zz-default-only-model": "tiered_expr",
		"zz-disabled-model":     "tiered_expr",
	}, map[string]string{
		"zz-default-only-model": `tier("base", p * 1 + c * 2)`,
		"zz-disabled-model":     `tier("base", p * 1 + c * 2)`,
	})
	db := setupModelListControllerTestDB(t)
	require.NoError(t, db.Create(&model.User{
		Id:       1002,
		Username: "playground-model-user",
		Password: "password",
		Group:    "default",
		Status:   common.UserStatusEnabled,
	}).Error)
	require.NoError(t, db.Create(&[]model.Ability{
		{Group: "default", Model: "zz-default-only-model", ChannelId: 1, Enabled: true},
		{Group: "default", Model: "zz-disabled-model", ChannelId: 1, Enabled: false},
		// The relay refuses a model without a price, so the chat must not offer it.
		{Group: "default", Model: "zz-unpriced-model", ChannelId: 1, Enabled: true},
	}).Error)

	defaultRecorder := httptest.NewRecorder()
	defaultContext, _ := gin.CreateTestContext(defaultRecorder)
	defaultContext.Request = httptest.NewRequest(http.MethodGet, "/api/user/models?group=default", nil)
	defaultContext.Set("id", 1002)

	GetUserModels(defaultContext)

	defaultModels := decodeUserModelsResponse(t, defaultRecorder)
	require.ElementsMatch(t, []string{"zz-default-only-model"}, defaultModels)

	vipRecorder := httptest.NewRecorder()
	vipContext, _ := gin.CreateTestContext(vipRecorder)
	vipContext.Request = httptest.NewRequest(http.MethodGet, "/api/user/models?group=vip", nil)
	vipContext.Set("id", 1002)

	GetUserModels(vipContext)

	require.Empty(t, decodeUserModelsResponse(t, vipRecorder))
}

func TestGetUserModelsExpandsAutoGroupsInConfiguredOrder(t *testing.T) {
	originalAutoGroups := setting.AutoGroups2JsonString()
	originalUsableGroups := setting.UserUsableGroups2JSONString()
	originalSpecialGroups := ratio_setting.GetGroupRatioSetting().GroupSpecialUsableGroup.ReadAll()
	// A group is selectable only with a ratio; set them here instead of
	// inheriting ratios left by an earlier test.
	originalRatios := ratio_setting.GroupRatio2JSONString()
	require.NoError(t, ratio_setting.UpdateGroupRatioByJSONString(`{"default":1,"vip":1,"unavailable":1}`))
	t.Cleanup(func() {
		require.NoError(t, ratio_setting.UpdateGroupRatioByJSONString(originalRatios))
		require.NoError(t, setting.UpdateAutoGroupsByJsonString(originalAutoGroups))
		require.NoError(t, setting.UpdateUserUsableGroupsByJSONString(originalUsableGroups))
		specialGroups := ratio_setting.GetGroupRatioSetting().GroupSpecialUsableGroup
		specialGroups.Clear()
		specialGroups.AddAll(originalSpecialGroups)
	})

	require.NoError(t, setting.UpdateAutoGroupsByJsonString(`["vip","default","unavailable"]`))
	require.NoError(t, setting.UpdateUserUsableGroupsByJSONString(`{"auto":"Auto group","default":"Default group","unavailable":"Unavailable group"}`))
	specialGroups := ratio_setting.GetGroupRatioSetting().GroupSpecialUsableGroup
	specialGroups.Clear()
	specialGroups.Set("default", map[string]string{
		"+:vip":         "VIP group",
		"-:unavailable": "",
	})

	const variant = "zz-default-model@effort:max"
	pricedModels := []string{"zz-vip-model", "zz-shared-model", "zz-default-model", "zz-unavailable-model", variant}
	modes, exprs := map[string]string{}, map[string]string{}
	for _, name := range pricedModels {
		modes[name] = "tiered_expr"
		exprs[name] = `tier("base", p * 1)`
	}
	withTieredBillingConfig(t, modes, exprs)

	db := setupModelListControllerTestDB(t)
	require.NoError(t, db.Create(&model.User{
		Id:       1003,
		Username: "playground-auto-model-user",
		Password: "password",
		Group:    "default",
		Status:   common.UserStatusEnabled,
	}).Error)
	require.NoError(t, db.Create(&[]model.Ability{
		{Group: "vip", Model: "zz-vip-model", ChannelId: 1, Enabled: true},
		{Group: "vip", Model: "zz-shared-model", ChannelId: 1, Enabled: true},
		{Group: "default", Model: "zz-default-model", ChannelId: 1, Enabled: true},
		{Group: "default", Model: "zz-shared-model", ChannelId: 2, Enabled: true},
		{Group: "unavailable", Model: "zz-unavailable-model", ChannelId: 1, Enabled: true},
	}).Error)

	recorder := httptest.NewRecorder()
	context, _ := gin.CreateTestContext(recorder)
	context.Request = httptest.NewRequest(http.MethodGet, "/api/user/models?group=auto", nil)
	context.Set("id", 1003)

	GetUserModels(context)

	models := decodeUserModelsResponse(t, recorder)
	require.Len(t, models, 3)
	assert.ElementsMatch(t, []string{"zz-vip-model", "zz-shared-model"}, models[:2])
	assert.Equal(t, "zz-default-model", models[2])

	// The empty-group query drives the group selector. A direct failure
	// must not block switching to a working automatic route.
	require.NoError(t, db.Create(&[]model.Channel{
		{Id: 1, Type: constant.ChannelTypeOpenAI, Status: common.ChannelStatusEnabled},
		{Id: 2, Type: constant.ChannelTypeOpenAI, Status: common.ChannelStatusEnabled},
	}).Error)
	denied := types.WithOpenAIError(types.OpenAIError{Code: "model_not_found"}, http.StatusNotFound)
	model.RecordPlaygroundRouteResult(1003, "default", 1, "zz-default-model", denied)
	t.Cleanup(func() { model.RecordPlaygroundRouteResult(1003, "default", 1, "zz-default-model", nil) })
	for _, group := range []string{"", "auto", "default"} {
		r := httptest.NewRecorder()
		c, _ := gin.CreateTestContext(r)
		c.Set("id", 1003)
		c.Request = httptest.NewRequest(http.MethodGet, "/api/user/models?for_chat=true&group="+group, nil)
		GetUserModels(c)
		names := decodeUserModelsResponse(t, r)
		if group == "default" {
			assert.NotContains(t, names, "zz-default-model")
		} else {
			assert.Contains(t, names, "zz-default-model", group)
		}
	}

	// A subsequent Auto request can use the base ID in a different group.
	// An in-flight retry must not silently switch groups when that is disabled.
	memory := common.MemoryCacheEnabled
	common.MemoryCacheEnabled = false
	t.Cleanup(func() { common.MemoryCacheEnabled = memory })
	require.NoError(t, db.Create(&model.Ability{Group: "vip", Model: variant, ChannelId: 2, Enabled: true}).Error)
	model.RecordPlaygroundRouteResult(1003, "auto", 2, variant, denied)
	t.Cleanup(func() { model.RecordPlaygroundRouteResult(1003, "auto", 2, variant, nil) })
	r := httptest.NewRecorder()
	ctx, _ := gin.CreateTestContext(r)
	ctx.Set("id", 1003)
	ctx.Request = httptest.NewRequest(http.MethodGet, "/api/user/models?for_chat=true&group=auto", nil)
	GetUserModels(ctx)
	assert.Contains(t, decodeUserModelsResponse(t, r), variant)

	ctx.Set("channel_id", 2)
	common.SetContextKey(ctx, constant.ContextKeyUserGroup, "default")
	common.SetContextKey(ctx, constant.ContextKeyTokenAutoGroups, []string{"vip", "default"})
	common.SetContextKey(ctx, constant.ContextKeyTokenCrossGroupRetry, false)
	service.GetChannelConstraints(ctx).AddFilter(gatewaydto.ChannelFilter{Kind: gatewaydto.FilterPlaygroundAvailability, PlaygroundUserID: 1003, PlaygroundGroup: "auto"})
	param := &service.RetryParam{Ctx: ctx, ModelName: variant, TokenGroup: "auto", RequestPath: "/pg/chat/completions"}
	param.SetRetry(1)
	ch, _, err := service.CacheGetRandomSatisfiedChannel(param)
	require.NoError(t, err)
	assert.Nil(t, ch)
	assert.Equal(t, 1, param.GetRetry())
	// Affinity can pick a later group without setting a group index.
	// In that case the backup must come from the group actually used.
	common.SetContextKey(ctx, constant.ContextKeyAutoGroup, "default")
	backup, selectedGroup, err := service.CacheGetRandomSatisfiedChannel(param)
	require.NoError(t, err)
	require.NotNil(t, backup)
	assert.Equal(t, 1, backup.Id)
	assert.Equal(t, "default", selectedGroup)
	assert.Equal(t, 1, param.GetRetry())
	param.SetRetry(0)
	ch, group, err := service.CacheGetRandomSatisfiedChannel(param)
	require.NoError(t, err)
	require.NotNil(t, ch)
	assert.Equal(t, 1, ch.Id)
	assert.Equal(t, "default", group)
}

func TestListModelsIncludesTieredBillingModel(t *testing.T) {
	withTieredBillingConfig(t, map[string]string{
		"zz-tiered-visible-model":      "tiered_expr",
		"zz-tiered-empty-expr-model":   "tiered_expr",
		"zz-tiered-missing-expr-model": "tiered_expr",
	}, map[string]string{
		"zz-tiered-visible-model":    `tier("base", p * 1 + c * 2)`,
		"zz-tiered-empty-expr-model": "   ",
	})

	db := setupModelListControllerTestDB(t)
	require.NoError(t, db.Create(&model.User{
		Id:       1001,
		Username: "model-list-user",
		Password: "password",
		Group:    "default",
		Status:   common.UserStatusEnabled,
	}).Error)
	require.NoError(t, db.Create(&[]model.Ability{
		{Group: "default", Model: "zz-tiered-visible-model", ChannelId: 1, Enabled: true},
		{Group: "default", Model: "zz-tiered-empty-expr-model", ChannelId: 1, Enabled: true},
		{Group: "default", Model: "zz-tiered-missing-expr-model", ChannelId: 1, Enabled: true},
		{Group: "default", Model: "zz-unpriced-model", ChannelId: 1, Enabled: true},
	}).Error)

	recorder := httptest.NewRecorder()
	ctx, _ := gin.CreateTestContext(recorder)
	ctx.Request = httptest.NewRequest(http.MethodGet, "/v1/models", nil)
	ctx.Set("id", 1001)

	ListModels(ctx, constant.ChannelTypeOpenAI)

	ids := decodeListModelsResponse(t, recorder)
	require.Contains(t, ids, "zz-tiered-visible-model")
	require.NotContains(t, ids, "zz-tiered-empty-expr-model")
	require.NotContains(t, ids, "zz-tiered-missing-expr-model")
	require.NotContains(t, ids, "zz-unpriced-model")

	pricingByName := pricingByModelName(model.GetPricing())
	visiblePricing, ok := pricingByName["zz-tiered-visible-model"]
	require.True(t, ok)
	require.Equal(t, "tiered_expr", visiblePricing.BillingMode)
	require.NotEmpty(t, visiblePricing.BillingExpr)

	emptyExprPricing, ok := pricingByName["zz-tiered-empty-expr-model"]
	require.True(t, ok)
	require.Empty(t, emptyExprPricing.BillingMode)
	require.Empty(t, emptyExprPricing.BillingExpr)

	missingExprPricing, ok := pricingByName["zz-tiered-missing-expr-model"]
	require.True(t, ok)
	require.Empty(t, missingExprPricing.BillingMode)
	require.Empty(t, missingExprPricing.BillingExpr)
}

func TestListModelsUsesAdvancedCustomEndpointTypesFromPricingCache(t *testing.T) {
	withTieredBillingConfig(t, map[string]string{"gemini-3.5-flash": "tiered_expr"}, map[string]string{"gemini-3.5-flash": `tier("base", p * 1)`})
	db := setupModelListControllerTestDB(t)

	originalMemoryCacheEnabled := common.MemoryCacheEnabled
	common.MemoryCacheEnabled = true
	t.Cleanup(func() {
		common.MemoryCacheEnabled = originalMemoryCacheEnabled
		model.InvalidatePricingCache()
	})

	require.NoError(t, db.Create(&model.User{
		Id:       1003,
		Username: "advanced-custom-model-list-user",
		Password: "password",
		Group:    "default",
		Status:   common.UserStatusEnabled,
	}).Error)

	channel := &model.Channel{
		Id:     701,
		Type:   constant.ChannelTypeAdvancedCustom,
		Key:    "advanced-custom-key",
		Status: common.ChannelStatusEnabled,
		Name:   "advanced-custom-channel",
		Group:  "default",
		Models: "gemini-3.5-flash",
	}
	channel.SetOtherSettings(dto.ChannelOtherSettings{
		AdvancedCustom: &dto.AdvancedCustomConfig{
			Routes: []dto.AdvancedCustomRoute{
				{
					IncomingPath: "/v1/chat/completions",
					UpstreamPath: "/v1/chat/completions",
				},
				{
					IncomingPath: "/v1/responses",
					UpstreamPath: "/v1beta/models/{model}:generateContent",
					Converter:    "openai_responses_to_gemini_generate_content",
					Models:       []string{"re:^gemini-"},
				},
			},
		},
	})
	require.NoError(t, db.Create(channel).Error)
	require.NoError(t, db.Create(&model.Ability{
		Group:     "default",
		Model:     "gemini-3.5-flash",
		ChannelId: 701,
		Enabled:   true,
	}).Error)

	model.InitChannelCache()
	model.GetPricing()

	recorder := httptest.NewRecorder()
	ctx, _ := gin.CreateTestContext(recorder)
	ctx.Request = httptest.NewRequest(http.MethodGet, "/v1/models", nil)
	ctx.Set("id", 1003)

	ListModels(ctx, constant.ChannelTypeOpenAI)

	payload := decodeListModelsPayload(t, recorder)
	require.Len(t, payload.Data, 1)
	require.Equal(t, "gemini-3.5-flash", payload.Data[0].Id)
	require.Equal(t, []constant.EndpointType{
		constant.EndpointTypeOpenAI,
		constant.EndpointTypeOpenAIResponse,
	}, payload.Data[0].SupportedEndpointTypes)
}

func TestListModelsTokenLimitIncludesTieredBillingModel(t *testing.T) {
	withTieredBillingConfig(t, map[string]string{
		"zz-token-tiered-visible-model":      "tiered_expr",
		"zz-token-tiered-empty-expr-model":   "tiered_expr",
		"zz-token-tiered-missing-expr-model": "tiered_expr",
	}, map[string]string{
		"zz-token-tiered-visible-model":    `tier("base", p * 1 + c * 2)`,
		"zz-token-tiered-empty-expr-model": "",
	})
	db := setupModelListControllerTestDB(t)
	require.NoError(t, db.Create(&[]model.Ability{
		{Group: "default", Model: "zz-token-tiered-visible-model", ChannelId: 1, Enabled: true},
		{Group: "default", Model: "zz-token-tiered-empty-expr-model", ChannelId: 1, Enabled: true},
		{Group: "default", Model: "zz-token-tiered-missing-expr-model", ChannelId: 1, Enabled: true},
		{Group: "default", Model: "zz-token-unpriced-model", ChannelId: 1, Enabled: true},
	}).Error)

	recorder := httptest.NewRecorder()
	ctx, _ := gin.CreateTestContext(recorder)
	ctx.Request = httptest.NewRequest(http.MethodGet, "/v1/models", nil)
	common.SetContextKey(ctx, constant.ContextKeyUserGroup, "default")
	common.SetContextKey(ctx, constant.ContextKeyTokenModelLimitEnabled, true)
	common.SetContextKey(ctx, constant.ContextKeyTokenModelLimit, map[string]bool{
		"zz-token-tiered-visible-model":      true,
		"zz-token-tiered-empty-expr-model":   true,
		"zz-token-tiered-missing-expr-model": true,
		"zz-token-unpriced-model":            true,
	})

	ListModels(ctx, constant.ChannelTypeOpenAI)

	ids := decodeListModelsResponse(t, recorder)
	require.Contains(t, ids, "zz-token-tiered-visible-model")
	require.NotContains(t, ids, "zz-token-tiered-empty-expr-model")
	require.NotContains(t, ids, "zz-token-tiered-missing-expr-model")
	require.NotContains(t, ids, "zz-token-unpriced-model")
}

func TestListModelsTokenLimitUsesResolvedCustomAutoGroups(t *testing.T) {
	originalMax := setting.GetMaxTokenAutoGroups()
	originalUsableGroups := setting.UserUsableGroups2JSONString()
	originalRatios := ratio_setting.GroupRatio2JSONString()
	require.NoError(t, setting.UpdateMaxTokenAutoGroups("5"))
	require.NoError(t, setting.UpdateUserUsableGroupsByJSONString(`{"default":"Default","vip":"VIP"}`))
	require.NoError(t, ratio_setting.UpdateGroupRatioByJSONString(`{"default":1,"vip":1}`))
	t.Cleanup(func() {
		require.NoError(t, setting.UpdateMaxTokenAutoGroups(fmt.Sprintf("%d", originalMax)))
		require.NoError(t, setting.UpdateUserUsableGroupsByJSONString(originalUsableGroups))
		require.NoError(t, ratio_setting.UpdateGroupRatioByJSONString(originalRatios))
	})

	withTieredBillingConfig(t, map[string]string{
		"zz-vip-allowed":              "tiered_expr",
		"zz-vip-denied":               "tiered_expr",
		"zz-default-outside-snapshot": "tiered_expr",
	}, map[string]string{
		"zz-vip-allowed":              `tier("base", p * 1)`,
		"zz-vip-denied":               `tier("base", p * 1)`,
		"zz-default-outside-snapshot": `tier("base", p * 1)`,
	})
	db := setupModelListControllerTestDB(t)
	require.NoError(t, db.Create(&[]model.Ability{
		{Group: "vip", Model: "zz-vip-allowed", ChannelId: 1, Enabled: true},
		{Group: "vip", Model: "zz-vip-denied", ChannelId: 1, Enabled: true},
		{Group: "default", Model: "zz-default-outside-snapshot", ChannelId: 1, Enabled: true},
	}).Error)

	recorder := httptest.NewRecorder()
	ctx, _ := gin.CreateTestContext(recorder)
	ctx.Request = httptest.NewRequest(http.MethodGet, "/v1/models", nil)
	common.SetContextKey(ctx, constant.ContextKeyUserGroup, "default")
	common.SetContextKey(ctx, constant.ContextKeyTokenGroup, "auto")
	common.SetContextKey(ctx, constant.ContextKeyTokenAutoGroups, []string{"vip"})
	common.SetContextKey(ctx, constant.ContextKeyTokenModelLimitEnabled, true)
	common.SetContextKey(ctx, constant.ContextKeyTokenModelLimit, map[string]bool{
		"zz-vip-allowed":              true,
		"zz-default-outside-snapshot": true,
		"zz-not-enabled":              true,
	})

	ListModels(ctx, constant.ChannelTypeOpenAI)
	ids := decodeListModelsResponse(t, recorder)
	require.Equal(t, map[string]struct{}{"zz-vip-allowed": {}}, ids)

	require.NoError(t, setting.UpdateUserUsableGroupsByJSONString(`{"default":"Default"}`))
	emptyRecorder := httptest.NewRecorder()
	emptyCtx, _ := gin.CreateTestContext(emptyRecorder)
	emptyCtx.Request = httptest.NewRequest(http.MethodGet, "/v1/models", nil)
	common.SetContextKey(emptyCtx, constant.ContextKeyUserGroup, "default")
	common.SetContextKey(emptyCtx, constant.ContextKeyTokenGroup, "auto")
	common.SetContextKey(emptyCtx, constant.ContextKeyTokenAutoGroups, []string{"vip"})
	common.SetContextKey(emptyCtx, constant.ContextKeyTokenModelLimitEnabled, true)
	common.SetContextKey(emptyCtx, constant.ContextKeyTokenModelLimit, map[string]bool{"zz-vip-allowed": true})

	require.NotPanics(t, func() {
		ListModels(emptyCtx, constant.ChannelTypeAnthropic)
	})
	var anthropicResponse struct {
		Data    []dto.AnthropicModel `json:"data"`
		FirstID string               `json:"first_id"`
		LastID  string               `json:"last_id"`
	}
	require.NoError(t, common.Unmarshal(emptyRecorder.Body.Bytes(), &anthropicResponse))
	require.Empty(t, anthropicResponse.Data)
	require.Empty(t, anthropicResponse.FirstID)
	require.Empty(t, anthropicResponse.LastID)
}

func TestSetupLoginDoesNotTouchPasswordWhenPasswordFieldOmitted(t *testing.T) {
	db := setupModelListControllerTestDB(t)
	require.NoError(t, db.AutoMigrate(&model.Log{}, &model.AuditLog{}, &model.UserSession{}, &model.TwoFA{}))

	hashedPassword, err := common.Password2Hash("CurrentPassword123")
	require.NoError(t, err)
	user := &model.User{
		Username: "twofa-user",
		Password: hashedPassword,
		Role:     common.RoleCommonUser,
		Status:   common.UserStatusEnabled,
		Group:    "default",
	}
	require.NoError(t, db.Create(user).Error)

	router := gin.New()
	router.GET("/", func(c *gin.Context) {
		setupLogin(&model.User{
			Id:          user.Id,
			AuthVersion: user.AuthVersion,
			Username:    user.Username,
			Role:        user.Role,
			Status:      user.Status,
			Group:       user.Group,
		}, c)
	})

	recorder := httptest.NewRecorder()
	request := httptest.NewRequest(http.MethodGet, "/", nil)
	router.ServeHTTP(recorder, request)

	require.Equal(t, http.StatusOK, recorder.Code)
	var stored model.User
	require.NoError(t, db.First(&stored, user.Id).Error)
	assert.Equal(t, hashedPassword, stored.Password)
}

func TestRetrieveModelUsesTheModelsListedForTheKey(t *testing.T) {
	withTieredBillingConfig(t, map[string]string{"zz-custom-model": "tiered_expr"}, map[string]string{"zz-custom-model": `tier("base", p * 1)`})
	db := setupModelListControllerTestDB(t)
	require.NoError(t, db.Create(&model.Ability{Group: "default", Model: "zz-custom-model", ChannelId: 1, Enabled: true}).Error)
	retrieve := func(modelType int, modelID string) *httptest.ResponseRecorder {
		recorder := httptest.NewRecorder()
		ctx, _ := gin.CreateTestContext(recorder)
		ctx.Request = httptest.NewRequest(http.MethodGet, "/v1/models/"+modelID, nil)
		ctx.Params = gin.Params{{Key: "model", Value: modelID}}
		common.SetContextKey(ctx, constant.ContextKeyUserGroup, "default")
		RetrieveModel(ctx, modelType)
		return recorder
	}

	found := retrieve(constant.ChannelTypeOpenAI, "zz-custom-model")
	require.Equal(t, http.StatusOK, found.Code)
	var openAIModel dto.OpenAIModels
	require.NoError(t, common.Unmarshal(found.Body.Bytes(), &openAIModel))
	assert.Equal(t, "zz-custom-model", openAIModel.Id)
	assert.Equal(t, "model", openAIModel.Object)

	missing := retrieve(constant.ChannelTypeOpenAI, "zz-missing-model")
	assert.Equal(t, http.StatusNotFound, missing.Code)
	assert.JSONEq(t, `{"error":{"message":"The model 'zz-missing-model' does not exist","type":"invalid_request_error","param":"model","code":"model_not_found"}}`, missing.Body.String())

	anthropicMissing := retrieve(constant.ChannelTypeAnthropic, "zz-missing-model")
	assert.Equal(t, http.StatusNotFound, anthropicMissing.Code)
	assert.JSONEq(t, `{"type":"error","error":{"type":"not_found_error","message":"The model 'zz-missing-model' does not exist"}}`, anthropicMissing.Body.String())
}

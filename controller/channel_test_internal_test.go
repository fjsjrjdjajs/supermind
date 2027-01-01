package controller

import (
	"bytes"
	"context"
	"fmt"
	"maps"
	"net/http"
	"net/http/httptest"
	"os"
	"sync/atomic"
	"testing"
	"time"

	"github.com/SuperMind/supermind/common"
	"github.com/SuperMind/supermind/constant"
	"github.com/SuperMind/supermind/model"
	"github.com/SuperMind/supermind/pkg/billingexpr"
	relaycommon "github.com/SuperMind/supermind/relay/common"
	"github.com/SuperMind/supermind/relaykit/dto"
	"github.com/SuperMind/supermind/service"
	"github.com/SuperMind/supermind/setting/config"
	"github.com/SuperMind/supermind/setting/operation_setting"
	"github.com/SuperMind/supermind/setting/perf_metrics_setting"
	"github.com/SuperMind/supermind/types"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestGetChannelDefaultBaseURLsUsesBuiltInDefaults(t *testing.T) {
	originalBaseURLs := constant.ChannelBaseURLs
	constant.ChannelBaseURLs = append([]string(nil), originalBaseURLs...)
	constant.ChannelBaseURLs[constant.ChannelTypeDeepSeek] = "https://deepseek.server.example"
	t.Cleanup(func() {
		constant.ChannelBaseURLs = originalBaseURLs
	})

	recorder := httptest.NewRecorder()
	c, _ := gin.CreateTestContext(recorder)
	c.Request = httptest.NewRequest(http.MethodGet, "/api/channel/default_base_urls", nil)
	GetChannelDefaultBaseURLs(c)

	require.Equal(t, http.StatusOK, recorder.Code)
	var response struct {
		Success bool           `json:"success"`
		Data    map[int]string `json:"data"`
	}
	require.NoError(t, common.Unmarshal(recorder.Body.Bytes(), &response))
	require.True(t, response.Success)
	assert.Equal(t, "https://deepseek.server.example", response.Data[constant.ChannelTypeDeepSeek])
	assert.Equal(t, "https://api.openai.com", response.Data[constant.ChannelTypeOpenAI])
	assert.NotContains(t, response.Data, constant.ChannelTypeAzure)
	assert.NotContains(t, response.Data, constant.ChannelTypeSuperMind)
	assert.NotContains(t, response.Data, constant.ChannelTypeTaskPlugin)
}

func TestValidateChannelProxy(t *testing.T) {
	tests := []struct {
		name    string
		proxy   string
		wantErr bool
	}{
		{name: "empty"},
		{name: "http", proxy: "http://proxy.example:8080"},
		{name: "https", proxy: "https://proxy.example:8443"},
		{name: "socks5", proxy: "socks5://proxy.example"},
		{name: "socks5h", proxy: "socks5h://proxy.example:1080/"},
		{name: "unsupported", proxy: "ftp://proxy.example", wantErr: true},
		{name: "path", proxy: "socks5://proxy.example:1080/path", wantErr: true},
	}

	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			setting, err := common.Marshal(dto.ChannelSettings{Proxy: test.proxy})
			require.NoError(t, err)
			channel := &model.Channel{
				Type:    constant.ChannelTypeOpenAI,
				Setting: common.GetPointer(string(setting)),
			}

			err = validateChannel(channel, false)

			if test.wantErr {
				require.ErrorContains(t, err, "invalid channel proxy")
				return
			}
			require.NoError(t, err)
		})
	}
}

func TestValidateChannelRequiresSuperMindBaseURL(t *testing.T) {
	tests := []struct {
		name    string
		baseURL *string
		wantErr bool
	}{
		{name: "missing", wantErr: true},
		{name: "blank", baseURL: common.GetPointer("  "), wantErr: true},
		{name: "configured", baseURL: common.GetPointer("https://supermind.example")},
	}

	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			channel := &model.Channel{
				Type:    constant.ChannelTypeSuperMind,
				BaseURL: test.baseURL,
			}

			err := validateChannel(channel, false)

			if test.wantErr {
				require.ErrorContains(t, err, "SuperMind channel base URL cannot be empty")
				return
			}
			require.NoError(t, err)
		})
	}
}

func TestSuperMindChannelRegistration(t *testing.T) {
	apiType, ok := common.ChannelType2APIType(constant.ChannelTypeSuperMind)

	require.True(t, ok)
	assert.Equal(t, constant.APITypeSuperMind, apiType)
	assert.Equal(t, "SuperMind", constant.GetChannelTypeName(constant.ChannelTypeSuperMind))
	require.Greater(t, len(constant.ChannelBaseURLs), constant.ChannelTypeSuperMind)
	assert.Empty(t, constant.ChannelBaseURLs[constant.ChannelTypeSuperMind])
}

func TestResponsesCompactChannelSupport(t *testing.T) {
	tests := []struct {
		name        string
		channelType int
		apiType     int
		want        bool
	}{
		{name: "OpenAI", channelType: constant.ChannelTypeOpenAI, apiType: constant.APITypeOpenAI, want: true},
		{name: "Azure", channelType: constant.ChannelTypeAzure, apiType: constant.APITypeOpenAI, want: true},
		{name: "Codex", channelType: constant.ChannelTypeCodex, apiType: constant.APITypeCodex, want: true},
		{name: "Custom", channelType: constant.ChannelTypeAdvancedCustom, apiType: constant.APITypeAdvancedCustom, want: true},
		{name: "Sub2API", channelType: constant.ChannelTypeSub2API, apiType: constant.APITypeSub2API, want: true},
		{name: "SuperMind", channelType: constant.ChannelTypeSuperMind, apiType: constant.APITypeSuperMind, want: true},
		{name: "Anthropic", channelType: constant.ChannelTypeAnthropic, apiType: constant.APITypeAnthropic, want: false},
	}

	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			assert.Equal(t, test.want, common.SupportsResponsesCompact(test.channelType, test.apiType))
		})
	}
}

func TestMultiprotocolGatewayEndpointTypes(t *testing.T) {
	want := []constant.EndpointType{
		constant.EndpointTypeOpenAI,
		constant.EndpointTypeOpenAIResponse,
		constant.EndpointTypeOpenAIResponseCompact,
		constant.EndpointTypeAnthropic,
		constant.EndpointTypeGemini,
		constant.EndpointTypeOpenAIAlphaSearch,
	}

	assert.Equal(t, want, common.GetEndpointTypesByChannelType(constant.ChannelTypeSuperMind, "gpt-5"))
	assert.Equal(t, want, common.GetEndpointTypesByChannelType(constant.ChannelTypeSub2API, "gpt-5"))
}

func TestCopyChannelRejectsInvalidLegacyProxySettings(t *testing.T) {
	db := setupModelListControllerTestDB(t)
	settingBytes, err := common.Marshal(dto.ChannelSettings{
		Proxy: "socks5://proxy.example/legacy-path",
	})
	require.NoError(t, err)
	setting := string(settingBytes)
	origin := &model.Channel{
		Type:    constant.ChannelTypeOpenAI,
		Name:    "legacy proxy channel",
		Key:     "test-key",
		Models:  "gpt-test",
		Group:   "default",
		Setting: &setting,
	}
	require.NoError(t, db.Create(origin).Error)

	recorder := httptest.NewRecorder()
	ctx, _ := gin.CreateTestContext(recorder)
	ctx.Params = gin.Params{{Key: "id", Value: fmt.Sprintf("%d", origin.Id)}}
	ctx.Request = httptest.NewRequest(http.MethodPost, "/api/channel/copy", nil)

	CopyChannel(ctx)

	assert.Contains(t, recorder.Body.String(), "invalid channel settings")
	var channelCount int64
	require.NoError(t, db.Model(&model.Channel{}).Count(&channelCount).Error)
	assert.Equal(t, int64(1), channelCount)
}

func TestDeleteChannelResetsProxyCacheWhenPreReadFails(t *testing.T) {
	db := setupModelListControllerTestDB(t)
	require.NoError(t, db.AutoMigrate(&model.Log{}, &model.AuditLog{}))
	service.ResetProxyClientCache()
	t.Cleanup(service.ResetProxyClientCache)

	proxyURL := "http://proxy.example:8080"
	beforeDelete, err := service.GetHttpClientWithProxy(proxyURL)
	require.NoError(t, err)

	recorder := httptest.NewRecorder()
	ctx, _ := gin.CreateTestContext(recorder)
	ctx.Params = gin.Params{{Key: "id", Value: "999999"}}
	ctx.Request = httptest.NewRequest(http.MethodDelete, "/api/channel/999999", nil)

	DeleteChannel(ctx)

	assert.Contains(t, recorder.Body.String(), `"success":true`)
	afterDelete, err := service.GetHttpClientWithProxy(proxyURL)
	require.NoError(t, err)
	assert.NotSame(t, beforeDelete, afterDelete)
}

func TestDeleteChannelBatchReportsAndAuditsActualDeletedCount(t *testing.T) {
	db := setupModelListControllerTestDB(t)
	require.NoError(t, db.AutoMigrate(&model.Log{}, &model.AuditLog{}))
	channel := &model.Channel{Name: "existing", Key: "test-key"}
	require.NoError(t, db.Create(channel).Error)

	requestBody, err := common.Marshal(ChannelBatch{Ids: []int{channel.Id, 999999}})
	require.NoError(t, err)
	recorder := httptest.NewRecorder()
	ctx, _ := gin.CreateTestContext(recorder)
	ctx.Request = httptest.NewRequest(http.MethodDelete, "/api/channel/batch", bytes.NewReader(requestBody))
	ctx.Request.Header.Set("Content-Type", "application/json")

	DeleteChannelBatch(ctx)

	var response struct {
		Success bool  `json:"success"`
		Data    int64 `json:"data"`
	}
	require.NoError(t, common.Unmarshal(recorder.Body.Bytes(), &response))
	assert.True(t, response.Success)
	assert.Equal(t, int64(1), response.Data)

	var auditLog model.AuditLog
	require.NoError(t, db.Order("id desc").First(&auditLog).Error)
	var auditData struct {
		Operation struct {
			Params map[string]any `json:"params"`
		} `json:"op"`
	}
	encodedAudit, err := common.Marshal(auditLog.Other)
	require.NoError(t, err)
	require.NoError(t, common.Unmarshal(encodedAudit, &auditData))
	assert.Equal(t, float64(1), auditData.Operation.Params["count"])
}

func TestSettleTestQuotaUsesTieredBilling(t *testing.T) {
	info := &relaycommon.RelayInfo{
		TieredBillingSnapshot: &billingexpr.BillingSnapshot{
			BillingMode:   "tiered_expr",
			ExprString:    `param("stream") == true ? tier("stream", p * 3) : tier("base", p * 2)`,
			ExprHash:      billingexpr.ExprHashString(`param("stream") == true ? tier("stream", p * 3) : tier("base", p * 2)`),
			GroupRatio:    1,
			EstimatedTier: "stream",
			QuotaPerUnit:  common.QuotaPerUnit,
			ExprVersion:   1,
		},
		BillingRequestInput: &billingexpr.RequestInput{
			Body: []byte(`{"stream":true}`),
		},
	}

	quota, result := settleTestQuota(info, &dto.Usage{
		PromptTokens: 1000,
	})

	require.Equal(t, 1500, quota)
	require.NotNil(t, result)
	require.Equal(t, "stream", result.MatchedTier)
}

func TestBuildTestLogOtherInjectsTieredInfo(t *testing.T) {
	gin.SetMode(gin.TestMode)
	ctx, _ := gin.CreateTestContext(httptest.NewRecorder())

	info := &relaycommon.RelayInfo{
		TieredBillingSnapshot: &billingexpr.BillingSnapshot{
			BillingMode: "tiered_expr",
			ExprString:  `tier("base", p * 2)`,
		},
		ChannelMeta: &relaycommon.ChannelMeta{},
		PriceData:   types.PriceData{GroupRatioInfo: types.GroupRatioInfo{GroupRatio: 1}},
	}
	usage := &dto.Usage{
		PromptTokensDetails: dto.InputTokenDetails{
			CachedTokens: 12,
		},
	}

	requestRules := []billingexpr.RequestRuleTrace{{
		Cond:       `param("service_tier") == "fast"`,
		Multiplier: 2,
		Matched:    true,
	}}
	other := buildTestLogOther(ctx, info, usage, &billingexpr.TieredResult{
		MatchedTier:  "base",
		RequestRules: requestRules,
	})

	fields := other.Snapshot()
	require.Equal(t, "tiered_expr", fields["billing_mode"])
	require.Equal(t, "base", fields["matched_tier"])
	require.Equal(t, requestRules, fields["request_rules"])
	require.NotEmpty(t, fields["expr_b64"])
}

func TestResolveChannelTestUserIDUsesRequestUser(t *testing.T) {
	gin.SetMode(gin.TestMode)
	ctx, _ := gin.CreateTestContext(httptest.NewRecorder())
	ctx.Set("id", 2)

	userID, err := resolveChannelTestUserID(ctx)

	require.NoError(t, err)
	require.Equal(t, 2, userID)
}

func TestSelectChannelsForAutomaticTestPassiveRecoveryOnlyUsesAutoDisabled(t *testing.T) {
	channels := []*model.Channel{
		{Id: 1, Status: common.ChannelStatusEnabled},
		{Id: 2, Status: common.ChannelStatusAutoDisabled},
		{Id: 3, Status: common.ChannelStatusManuallyDisabled},
	}

	selected := selectChannelsForAutomaticTest(channels, operation_setting.ChannelTestModePassiveRecovery)

	require.Len(t, selected, 1)
	require.Equal(t, 2, selected[0].Id)
}

func TestSelectChannelsForAutomaticTestScheduledSkipsManualDisabled(t *testing.T) {
	channels := []*model.Channel{
		{Id: 1, Status: common.ChannelStatusEnabled},
		{Id: 2, Status: common.ChannelStatusAutoDisabled},
		{Id: 3, Status: common.ChannelStatusManuallyDisabled},
	}

	selected := selectChannelsForAutomaticTest(channels, operation_setting.ChannelTestModeScheduledAll)

	require.Len(t, selected, 2)
	require.Equal(t, 1, selected[0].Id)
	require.Equal(t, 2, selected[1].Id)
}

func TestSelectChannelsForAutomaticTestAutoBanOnlyUsesEligibleChannels(t *testing.T) {
	autoBanEnabled := 1
	autoBanDisabled := 0
	channels := []*model.Channel{
		{Id: 1, Status: common.ChannelStatusEnabled, AutoBan: &autoBanEnabled},
		{Id: 2, Status: common.ChannelStatusEnabled, AutoBan: &autoBanDisabled},
		{Id: 3, Status: common.ChannelStatusAutoDisabled, AutoBan: &autoBanEnabled},
		{Id: 4, Status: common.ChannelStatusManuallyDisabled, AutoBan: &autoBanEnabled},
		{Id: 5, Status: common.ChannelStatusEnabled},
	}

	selected := selectChannelsForAutomaticTest(channels, operation_setting.ChannelTestModeAutoBanOnly)

	require.Len(t, selected, 2)
	require.Equal(t, 1, selected[0].Id)
	require.Equal(t, 3, selected[1].Id)
}

func TestChannelHealthSettingsDuringOptionReload(t *testing.T) {
	t.Setenv("CHANNEL_TEST_FREQUENCY", "")
	t.Setenv("CHANNEL_TEST_ENABLED", "")
	db := modelManagementDB(t, "sqlite", "")
	previous := model.CurrentRequestPolicy().Options
	maps.Copy(common.OptionMap, previous)
	options := []model.Option{
		{Key: "AutomaticEnableChannelEnabled", Value: "true"},
		{Key: "ChannelDisableThreshold", Value: "0.25"},
		{Key: "monitor_setting.channel_test_mode", Value: "scheduled_all"},
		{Key: operation_setting.ChannelTestConcurrencyOptionKey, Value: "2"},
	}
	t.Cleanup(func() {
		for _, option := range options {
			option.Value = previous[option.Key]
			assert.NoError(t, db.Save(&option).Error)
		}
		assert.NoError(t, model.LoadOptionsFromDatabase())
	})
	require.NoError(t, db.Create(&options).Error)
	require.NoError(t, model.LoadOptionsFromDatabase())
	running := operation_setting.GetMonitorSetting()
	require.NoError(t, db.Save(&model.Option{Key: operation_setting.ChannelTestConcurrencyOptionKey, Value: "7"}).Error)

	reloaded := make(chan error)
	go func() { reloaded <- model.LoadOptionsFromDatabase() }()
	enabled := service.ShouldEnableChannel(nil, common.ChannelStatusAutoDisabled)
	monitor := operation_setting.GetMonitorSetting()
	channels := []*model.Channel{{Status: common.ChannelStatusManuallyDisabled}}
	summary := performChannelTests(t.Context(), channels, 1, true, monitor.ChannelTestConcurrency, nil)
	require.NoError(t, <-reloaded)

	assert.True(t, enabled)
	assert.Empty(t, summary, "manually disabled channels remain untouched")
	assert.Equal(t, 2, running.ChannelTestConcurrency)
	assert.Equal(t, 7, operation_setting.GetMonitorSetting().ChannelTestConcurrency)
}

func TestRunChannelTestWorkersHonorsConfiguredConcurrency(t *testing.T) {
	originalInterval := common.RequestInterval
	common.RequestInterval = 0
	t.Cleanup(func() { common.RequestInterval = originalInterval })

	channels := []*model.Channel{
		{Id: 1, Status: common.ChannelStatusEnabled},
		{Id: 2, Status: common.ChannelStatusEnabled},
		{Id: 3, Status: common.ChannelStatusEnabled},
		{Id: 4, Status: common.ChannelStatusEnabled},
	}
	started := make(chan struct{}, len(channels))
	release := make(chan struct{})
	var active atomic.Int32
	var maxActive atomic.Int32
	progress := make([]int, 0, len(channels)+1)
	summaryResult := make(chan channelTestSummary, 1)

	go func() {
		summaryResult <- runChannelTestWorkers(
			context.Background(),
			channels,
			2,
			func(_ context.Context, _ *model.Channel) channelTestSummary {
				current := active.Add(1)
				defer active.Add(-1)
				for {
					observed := maxActive.Load()
					if current <= observed || maxActive.CompareAndSwap(observed, current) {
						break
					}
				}
				started <- struct{}{}
				<-release
				return channelTestSummary{Tested: 1, Succeeded: 1}
			},
			func(processed, _ int) {
				progress = append(progress, processed)
			},
		)
	}()

	<-started
	<-started
	select {
	case <-started:
		t.Fatal("started more channel tests than the configured concurrency")
	default:
	}
	close(release)

	summary := <-summaryResult

	assert.Equal(t, int32(2), maxActive.Load())
	assert.Equal(t, channelTestSummary{Tested: 4, Succeeded: 4}, summary)
	assert.Equal(t, []int{0, 1, 2, 3, 4}, progress)
}

func TestRunChannelTestWorkersRecoversAdaptorPanic(t *testing.T) {
	originalInterval := common.RequestInterval
	common.RequestInterval = 0
	t.Cleanup(func() { common.RequestInterval = originalInterval })

	channels := []*model.Channel{
		{Id: 1, Status: common.ChannelStatusEnabled},
		{Id: 2, Status: common.ChannelStatusEnabled},
		{Id: 3, Status: common.ChannelStatusEnabled},
	}
	summary := runChannelTestWorkers(context.Background(), channels, 2, func(_ context.Context, channel *model.Channel) channelTestSummary {
		if channel.Id == 2 {
			var response map[string]any
			_ = response["choices"].([]any)[0] // a malformed upstream answer
		}
		return channelTestSummary{Tested: 1, Succeeded: 1}
	}, nil)

	assert.Equal(t, channelTestSummary{Tested: 3, Succeeded: 2, Failed: 1}, summary, "a panicking test counts as failed and the others still run")
}

func TestRunChannelTestWorkersStopsAfterCancellation(t *testing.T) {
	originalInterval := common.RequestInterval
	common.RequestInterval = 0
	t.Cleanup(func() { common.RequestInterval = originalInterval })

	ctx, cancel := context.WithCancel(context.Background())
	channels := []*model.Channel{
		{Id: 1, Status: common.ChannelStatusEnabled},
		{Id: 2, Status: common.ChannelStatusEnabled},
		{Id: 3, Status: common.ChannelStatusEnabled},
		{Id: 4, Status: common.ChannelStatusEnabled},
	}
	started := make(chan struct{}, len(channels))
	progress := make([]int, 0, 1)
	summaryResult := make(chan channelTestSummary, 1)

	go func() {
		summaryResult <- runChannelTestWorkers(
			ctx,
			channels,
			2,
			func(ctx context.Context, _ *model.Channel) channelTestSummary {
				started <- struct{}{}
				<-ctx.Done()
				return channelTestSummary{Tested: 1, Succeeded: 1}
			},
			func(processed, _ int) {
				progress = append(progress, processed)
			},
		)
	}()

	<-started
	<-started
	cancel()

	summary := <-summaryResult

	select {
	case <-started:
		t.Fatal("started another channel test after cancellation")
	default:
	}
	assert.Equal(t, channelTestSummary{Tested: 2, Succeeded: 2}, summary)
	assert.Equal(t, []int{0}, progress)
}

func TestTestAllChannelsRejectsExistingActiveTask(t *testing.T) {
	db := setupModelListControllerTestDB(t)
	require.NoError(t, db.AutoMigrate(&model.SystemTask{}, &model.SystemTaskLock{}))

	existing, err := model.CreateSystemTask(model.SystemTaskTypeChannelTest, nil, nil)
	require.NoError(t, err)

	recorder := httptest.NewRecorder()
	ctx, _ := gin.CreateTestContext(recorder)
	ctx.Request = httptest.NewRequest(http.MethodPost, "/api/channel/test", nil)

	TestAllChannels(ctx)

	require.Equal(t, http.StatusConflict, recorder.Code)
	require.Contains(t, recorder.Body.String(), existing.TaskID)
	require.Contains(t, recorder.Body.String(), "A channel test task is already running or queued")
}

func TestScheduledModelPerformanceTests(t *testing.T) {
	for _, tc := range []struct {
		channelType int
		modelName   string
		want        constant.EndpointType
	}{
		{constant.ChannelTypeAws, "nova-micro-v1:0", constant.EndpointTypeOpenAI},
		{constant.ChannelTypeAws, "claude-sonnet-4-6", constant.EndpointTypeAnthropic},
		{constant.ChannelTypeVertexAi, "claude-sonnet-4-6", constant.EndpointTypeOpenAI},
		{constant.ChannelTypeVertexAi, "llama-3", constant.EndpointTypeOpenAI},
		{constant.ChannelTypeVertexAi, "gemini-2.5-flash", constant.EndpointTypeGemini},
		{constant.ChannelTypeXunfei, "spark", ""},
		{constant.ChannelTypeTaskPlugin, "custom-chat", ""},
	} {
		got := modelTestEndpoint(&model.Channel{Type: tc.channelType}, model.Pricing{ModelName: tc.modelName})
		assert.Equal(t, tc.want, got, tc.modelName)
	}
	for _, d := range []struct{ kind, env string }{{"sqlite", ""}, {"mysql", "TEST_MYSQL_DSN"}, {"postgres", "TEST_POSTGRES_DSN"}} {
		t.Run(d.kind, func(t *testing.T) {
			if d.env != "" && os.Getenv(d.env) == "" {
				t.Skip("set " + d.env + " to run this database")
			}
			testScheduledModelPerformance(t, d.kind, os.Getenv(d.env))
		})
	}
}

func testScheduledModelPerformance(t *testing.T, dialect, dsn string) {
	h := modelPerformanceTestHandler{}
	require.False(t, h.Enabled())
	require.Equal(t, time.Hour, h.Interval())
	old := perf_metrics_setting.GetSetting()
	settings := config.GlobalConfig.Get("perf_metrics_setting").(*perf_metrics_setting.PerfMetricsSetting)
	oldInterval := common.RequestInterval
	t.Cleanup(func() {
		common.RequestInterval = oldInterval
		common.OptionMapRWMutex.Lock()
		*settings = old
		common.OptionMapRWMutex.Unlock()
	})
	common.RequestInterval = 0
	common.OptionMapRWMutex.Lock()
	settings.ModelTestInterval = -1
	common.OptionMapRWMutex.Unlock()
	require.Equal(t, time.Hour, h.Interval())

	for _, option := range []struct{ key, value string }{
		{"model_test_interval", "4"}, {"model_test_interval", "1441"}, {"model_test_interval", "5.5"}, {"auto_test_models", "yes"},
	} {
		require.Error(t, model.UpdateOption("perf_metrics_setting."+option.key, option.value))
	}

	db := modelManagementDB(t, dialect, dsn)
	const intervalKey = "perf_metrics_setting.model_test_interval"
	for _, bound := range []int{5, 1440} {
		require.NoError(t, model.UpdateOption(intervalKey, fmt.Sprint(bound)))
		require.Equal(t, time.Duration(bound)*time.Minute, h.Interval())
	}
	require.NoError(t, db.Model(&model.Option{Key: intervalKey}).Update("value", "5.5").Error)
	require.NoError(t, model.LoadOptionsFromDatabase())
	require.Equal(t, 24*time.Hour, h.Interval())
	require.NoError(t, db.Create(&model.User{Id: 7, Username: "scheduler-root", Role: common.RoleRootUser}).Error)
	require.NoError(t, db.Create(&[]model.Channel{
		{Id: 1, Models: "probe-chat", Type: constant.ChannelTypeOpenAI, Status: common.ChannelStatusEnabled, Priority: common.GetPointer(int64(0))},
		{Id: 2, Models: "probe-chat,probe-embedding,probe-alias,deepseek-fetch,gpt-image-1,probe-hidden,opaque-media", Type: constant.ChannelTypeOpenAI, Status: common.ChannelStatusEnabled, Priority: common.GetPointer(int64(1)), ModelMapping: common.GetPointer(`{"probe-alias":"gpt-image-1"}`)},
		{Id: 3, Models: "probe-chat", Type: constant.ChannelTypeOpenAI, Status: common.ChannelStatusManuallyDisabled, Priority: common.GetPointer(int64(5))},
		{Id: 4, Models: "PROBE-CHAT", Type: constant.ChannelTypeOpenAI, Status: common.ChannelStatusEnabled, Priority: common.GetPointer(int64(5))},
		{Id: 5, Models: "probe-chat", Type: constant.ChannelTypeOpenAI, Status: common.ChannelStatusEnabled, Priority: common.GetPointer(int64(10)), ModelMapping: common.GetPointer(`{"probe-chat":"alias"}`), Setting: common.GetPointer(`{"pass_through_body_enabled":true}`)},
	}).Error)
	require.NoError(t, db.Create(&[]model.Ability{
		{ChannelId: 1, Group: "a", Model: "probe-chat", Enabled: true},
		{ChannelId: 2, Group: "b", Model: "probe-chat", Enabled: true},
		{ChannelId: 2, Group: "a", Model: "probe-chat", Enabled: true},
		{ChannelId: 3, Group: "a", Model: "probe-chat", Enabled: true},
		{ChannelId: 4, Group: "a", Model: "probe-chat", Enabled: true},
		{ChannelId: 5, Group: "a", Model: "probe-chat", Enabled: true},
		{ChannelId: 2, Group: "internal", Model: "probe-embedding", Enabled: true},
		{ChannelId: 2, Group: "internal", Model: "probe-alias", Enabled: true},
		{ChannelId: 2, Group: "a", Model: "deepseek-fetch", Enabled: true},
		{ChannelId: 2, Group: "a", Model: "gpt-image-1", Enabled: true},
		{ChannelId: 2, Group: "a", Model: "probe-hidden", Enabled: true},
		{ChannelId: 2, Group: "a", Model: "opaque-media", Enabled: true},
	}).Error)
	require.NoError(t, db.Create(&[]model.Model{
		{ModelName: "probe-hidden", Status: 2},
		{ModelName: "opaque-media", Endpoints: `{"image-generation":"/v1/images/generations"}`},
	}).Error)
	model.InvalidatePricingCache()
	t.Cleanup(model.InvalidatePricingCache)
	for _, tc := range []struct {
		name string
		want int
	}{
		{"enabled", 2}, {"automatic tests disabled", 0}, {"metrics disabled", 0},
		{"disable after first probe", 1}, {"cancel after first probe", 1},
		{"adaptor panic", 2}, {"channel disabled during pass", 1},
	} {
		t.Run(tc.name, func(t *testing.T) {
			common.OptionMapRWMutex.Lock()
			settings.AutoTestModels = tc.name != "automatic tests disabled"
			settings.Enabled = tc.name != "metrics disabled"
			common.OptionMapRWMutex.Unlock()
			ctx, cancel := context.WithCancel(t.Context())
			defer cancel()
			var names []string
			counts, err := h.run(ctx, func(reqCtx context.Context, ch *model.Channel, userID int, name string, endpoint constant.EndpointType) testResult {
				_, bounded := reqCtx.Deadline()
				assert.True(t, bounded)
				assert.Equal(t, 7, userID)
				assert.Equal(t, 2, ch.Id)
				switch name {
				case "probe-chat":
					assert.Equal(t, constant.EndpointTypeOpenAI, endpoint)
				case "probe-embedding":
					assert.Equal(t, constant.EndpointTypeEmbeddings, endpoint)
				default:
					t.Fatalf("unexpected probe %q", name)
				}
				names = append(names, name)
				if tc.name == "adaptor panic" && len(names) == 1 {
					panic("simulated adaptor panic")
				}
				if tc.name == "channel disabled during pass" {
					require.NoError(t, db.Model(ch).Update("status", common.ChannelStatusManuallyDisabled).Error)
				}
				if tc.name == "disable after first probe" {
					common.OptionMapRWMutex.Lock()
					settings.AutoTestModels = false
					common.OptionMapRWMutex.Unlock()
				}
				if tc.name == "cancel after first probe" {
					cancel()
				}
				return testResult{measured: true, success: true}
			}, func(int, int) {})
			if tc.name == "cancel after first probe" {
				require.ErrorIs(t, err, context.Canceled)
			} else {
				require.NoError(t, err)
			}
			assert.Len(t, names, tc.want)
			assert.Equal(t, tc.want, counts.Attempted)
			if tc.name == "adaptor panic" {
				assert.Equal(t, 1, counts.Unmeasured)
			}
			assert.Equal(t, tc.want-counts.Unmeasured, counts.Succeeded)
			if tc.want == 2 {
				assert.Equal(t, []string{"probe-chat", "probe-embedding"}, names)
			}
		})
	}
}

package controller

import (
	"bytes"
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/SuperMind/supermind/common"
	"github.com/SuperMind/supermind/constant"
	gatewaydto "github.com/SuperMind/supermind/dto"
	"github.com/SuperMind/supermind/i18n"
	"github.com/SuperMind/supermind/model"
	"github.com/SuperMind/supermind/relaykit/dto"
	"github.com/SuperMind/supermind/service"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func newAdvancedCustomModelListChannel(baseURL string, key string, upstreamPath string, auth *dto.AdvancedCustomRouteAuth) *model.Channel {
	config := &dto.AdvancedCustomConfig{
		Routes: []dto.AdvancedCustomRoute{
			{
				IncomingPath: dto.AdvancedCustomModelListPath,
				UpstreamPath: upstreamPath,
				Converter:    "none",
				Auth:         auth,
			},
		},
	}
	channel := &model.Channel{
		Type:    constant.ChannelTypeAdvancedCustom,
		Key:     key,
		BaseURL: &baseURL,
	}
	channel.SetOtherSettings(dto.ChannelOtherSettings{AdvancedCustom: config})
	return channel
}

func TestParseOpenAIModelIDsStrictResponseContract(t *testing.T) {
	tests := []struct {
		name      string
		body      string
		want      []string
		wantError string
	}{
		{name: "malformed JSON", body: `{"data":`, wantError: "invalid OpenAI Models response"},
		{name: "missing data", body: `{"object":"list"}`, wantError: "data is required"},
		{name: "null data", body: `{"data":null}`, wantError: "data is required"},
		{name: "empty data", body: `{"data":[]}`, wantError: "no valid model IDs"},
		{name: "all IDs empty", body: `{"data":[{"id":""},{"id":"   "}]}`, wantError: "no valid model IDs"},
		{
			name: "normalizes duplicate IDs without implying a partial list",
			body: `{"data":[{"id":" gpt-4.1 "},{"id":"gpt-4.1"},{"id":"o3"}]}`,
			want: []string{"gpt-4.1", "o3"},
		},
	}

	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			models, err := parseOpenAIModelIDs([]byte(test.body))
			if test.wantError != "" {
				require.ErrorContains(t, err, test.wantError)
				require.Nil(t, models)
				return
			}
			require.NoError(t, err)
			require.Equal(t, test.want, models)
		})
	}

	body := []byte(`{"data":[{"id":" gpt-4.1 "},{"id":""},{"id":"gpt-4.1"},{"id":"o3"}]}`)
	models, err := parseOpenAIModelIDs(body)
	require.ErrorIs(t, err, errPartialModelList)
	assert.Equal(t, []string{"gpt-4.1", "o3"}, models)
}

func TestFetchAdvancedCustomModelsAppliesHeaderOverrideAfterRouteAuth(t *testing.T) {
	type receivedRequest struct {
		Headers http.Header
		Host    string
	}
	received := make(chan receivedRequest, 1)
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		received <- receivedRequest{Headers: r.Header.Clone(), Host: r.Host}
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"data":[{"id":"gpt-4.1"}]}`))
	}))
	defer server.Close()

	channel := newAdvancedCustomModelListChannel(server.URL, "secret-key", "/provider/models", &dto.AdvancedCustomRouteAuth{
		Type:  dto.AdvancedCustomAuthTypeHeader,
		Name:  "X-Route-Key",
		Value: "route-{api_key}",
	})
	headerOverride := `{
		"X-Route-Key":"global-{api_key}",
		"X-Static":"static-value",
		"X-Client":"{client_header:X-Client}",
		"Host":"models.example.test",
		"*":""
	}`
	channel.HeaderOverride = &headerOverride

	models, err := fetchChannelUpstreamModelIDs(channel)
	require.NoError(t, err)
	require.Equal(t, []string{"gpt-4.1"}, models)

	request := <-received
	require.Equal(t, "global-secret-key", request.Headers.Get("X-Route-Key"))
	require.Equal(t, "static-value", request.Headers.Get("X-Static"))
	require.Empty(t, request.Headers.Get("X-Client"))
	require.Equal(t, "models.example.test", request.Host)
}

func TestFetchAdvancedCustomModelsUsesEnabledSavedMultiKey(t *testing.T) {
	authorization := make(chan string, 1)
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		authorization <- r.Header.Get("Authorization")
		_, _ = w.Write([]byte(`{"data":[{"id":"gpt-4.1-mini"}]}`))
	}))
	defer server.Close()

	channel := newAdvancedCustomModelListChannel(server.URL, "disabled-key\nenabled-key", "/v1/models", nil)
	channel.ChannelInfo = model.ChannelInfo{
		IsMultiKey: true,
		MultiKeyStatusList: map[int]int{
			0: common.ChannelStatusManuallyDisabled,
			1: common.ChannelStatusEnabled,
		},
	}

	models, err := fetchChannelUpstreamModelIDs(channel)
	require.NoError(t, err)
	require.Equal(t, []string{"gpt-4.1-mini"}, models)
	require.Equal(t, "Bearer enabled-key", <-authorization)
}

func TestFetchAdvancedCustomModelsRejectsNonOKResponse(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusBadGateway)
		_, _ = w.Write([]byte(`{"data":[{"id":"must-not-be-used"}]}`))
	}))
	defer server.Close()

	channel := newAdvancedCustomModelListChannel(server.URL, "secret-key", "/v1/models", nil)
	models, err := fetchChannelUpstreamModelIDs(channel)
	require.ErrorContains(t, err, "status code: 502")
	require.Nil(t, models)
}

func TestFetchAdvancedCustomModelsRedactsQueryKeyFromTransportErrors(t *testing.T) {
	const secret = "secret key/+"
	server := httptest.NewServer(http.HandlerFunc(func(http.ResponseWriter, *http.Request) {}))
	baseURL := server.URL
	server.Close()

	channel := newAdvancedCustomModelListChannel(baseURL, secret, "/v1/models", &dto.AdvancedCustomRouteAuth{
		Type:  dto.AdvancedCustomAuthTypeQuery,
		Name:  "custom-token",
		Value: "prefix-{api_key}",
	})

	_, err := fetchChannelUpstreamModelIDs(channel)
	require.Error(t, err)
	require.NotContains(t, err.Error(), secret)
	require.NotContains(t, err.Error(), "custom-token")
	require.NotContains(t, err.Error(), "prefix-")

	direct := sanitizeFetchModelsError(&url.Error{
		Op:  http.MethodGet,
		URL: baseURL + "/v1/models?custom-token=prefix-" + url.QueryEscape(secret),
		Err: errors.New("connection refused"),
	}, secret)
	require.EqualError(t, direct, "connection refused")

	queryValue := "prefix-" + secret
	queryError := sanitizeAdvancedCustomRequestError(
		errors.New("dial "+queryValue+": connection refused"),
		queryValue,
		baseURL+"/v1/models?custom-token="+url.QueryEscape(queryValue),
	)
	require.NotContains(t, queryError.Error(), queryValue)
	require.EqualError(t, queryError, "dial [REDACTED]: connection refused")
}

func TestFetchOrdinaryOpenAIModelsKeepsExistingEmptyDataBehavior(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		_, _ = w.Write([]byte(`{"object":"list"}`))
	}))
	defer server.Close()

	baseURL := server.URL
	channel := &model.Channel{
		Type:    constant.ChannelTypeOpenAI,
		Key:     "ordinary-key",
		BaseURL: &baseURL,
	}
	models, err := fetchChannelUpstreamModelIDs(channel)
	require.NoError(t, err)
	require.Empty(t, models)
}

func TestFetchModelsAdvancedCustomCreatePreview(t *testing.T) {
	receivedAuthorization := make(chan string, 1)
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		receivedAuthorization <- r.Header.Get("Authorization")
		_, _ = w.Write([]byte(`{"data":[{"id":"preview-model"}]}`))
	}))
	defer server.Close()

	config := dto.AdvancedCustomConfig{Routes: []dto.AdvancedCustomRoute{{
		IncomingPath: dto.AdvancedCustomModelListPath,
		UpstreamPath: "/preview/models",
		Converter:    "none",
	}}}
	configBytes, err := common.Marshal(config)
	require.NoError(t, err)
	rawConfig := string(configBytes)
	baseURL := server.URL
	emptyProxy := ""
	req := fetchModelsRequest{
		BaseURL:        &baseURL,
		Type:           constant.ChannelTypeAdvancedCustom,
		Key:            "create-preview-key",
		AdvancedCustom: &rawConfig,
		Proxy:          &emptyProxy,
	}
	body, err := common.Marshal(req)
	require.NoError(t, err)

	recorder := httptest.NewRecorder()
	ctx, _ := gin.CreateTestContext(recorder)
	ctx.Request = httptest.NewRequest(http.MethodPost, "/api/channel/fetch_models", bytes.NewReader(body))
	ctx.Request.Header.Set("Content-Type", "application/json")
	FetchModels(ctx)

	var response struct {
		Success bool     `json:"success"`
		Message string   `json:"message"`
		Data    []string `json:"data"`
	}
	require.NoError(t, common.Unmarshal(recorder.Body.Bytes(), &response))
	require.True(t, response.Success, response.Message)
	require.Equal(t, []string{"preview-model"}, response.Data)
	require.Equal(t, "Bearer create-preview-key", <-receivedAuthorization)
}

func TestFetchModelsAdvancedCustomEditPreviewUsesSavedKeyAndExplicitClears(t *testing.T) {
	db := setupModelListControllerTestDB(t)
	receivedHeaders := make(chan http.Header, 1)
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		receivedHeaders <- r.Header.Clone()
		_, _ = w.Write([]byte(`{"data":[{"id":"edited-preview-model"}]}`))
	}))
	defer server.Close()

	savedChannel := newAdvancedCustomModelListChannel("http://127.0.0.1:1", "disabled-saved-key\nenabled-saved-key", "/saved/models", nil)
	savedChannel.Name = "saved advanced channel"
	savedChannel.Models = "old-model"
	savedChannel.ChannelInfo = model.ChannelInfo{
		IsMultiKey: true,
		MultiKeyStatusList: map[int]int{
			0: common.ChannelStatusManuallyDisabled,
			1: common.ChannelStatusEnabled,
		},
	}
	savedHeaderOverride := `{"X-Saved":"must-not-be-sent"}`
	savedChannel.HeaderOverride = &savedHeaderOverride
	savedChannel.SetSetting(dto.ChannelSettings{Proxy: "http://127.0.0.1:1"})
	require.NoError(t, db.Create(savedChannel).Error)

	storedChannel, err := model.GetChannelById(savedChannel.Id, true)
	require.NoError(t, err)
	preserved, err := buildAdvancedCustomModelPreviewChannel(fetchModelsRequest{ChannelID: savedChannel.Id}, storedChannel)
	require.NoError(t, err)
	require.Equal(t, "http://127.0.0.1:1", preserved.GetBaseURL())
	require.Equal(t, savedHeaderOverride, *preserved.HeaderOverride)
	require.Equal(t, "http://127.0.0.1:1", preserved.GetSetting().Proxy)

	previewConfig := dto.AdvancedCustomConfig{Routes: []dto.AdvancedCustomRoute{{
		IncomingPath: dto.AdvancedCustomModelListPath,
		UpstreamPath: "/edited/models",
		Converter:    "none",
	}}}
	configBytes, err := common.Marshal(previewConfig)
	require.NoError(t, err)
	rawConfig := string(configBytes)
	baseURL := server.URL
	explicitEmpty := ""
	req := fetchModelsRequest{
		ChannelID:      savedChannel.Id,
		BaseURL:        &baseURL,
		Type:           constant.ChannelTypeAdvancedCustom,
		Key:            "request-key-must-be-ignored",
		AdvancedCustom: &rawConfig,
		HeaderOverride: &explicitEmpty,
		Proxy:          &explicitEmpty,
	}
	cleared, err := buildAdvancedCustomModelPreviewChannel(fetchModelsRequest{
		ChannelID:      savedChannel.Id,
		BaseURL:        &explicitEmpty,
		AdvancedCustom: &rawConfig,
		HeaderOverride: &explicitEmpty,
		Proxy:          &explicitEmpty,
	}, storedChannel)
	require.NoError(t, err)
	require.NotNil(t, cleared.BaseURL)
	require.Empty(t, *cleared.BaseURL)
	// FetchModels checks the preview's credential route against the row it was built from.
	require.Equal(t, "http://127.0.0.1:1", storedChannel.GetBaseURL())
	require.Equal(t, savedHeaderOverride, *storedChannel.HeaderOverride)
	require.Equal(t, "http://127.0.0.1:1", storedChannel.GetSetting().Proxy)
	require.NotNil(t, cleared.HeaderOverride)
	require.Empty(t, *cleared.HeaderOverride)
	require.Empty(t, cleared.GetSetting().Proxy)

	body, err := common.Marshal(req)
	require.NoError(t, err)

	recorder := httptest.NewRecorder()
	ctx, _ := gin.CreateTestContext(recorder)
	// Previewing a saved channel's key at another address needs permission to view its secrets.
	ctx.Set("id", 1)
	ctx.Set("role", common.RoleRootUser)
	ctx.Request = httptest.NewRequest(http.MethodPost, "/api/channel/fetch_models", bytes.NewReader(body))
	ctx.Request.Header.Set("Content-Type", "application/json")
	FetchModels(ctx)

	var response struct {
		Success bool     `json:"success"`
		Message string   `json:"message"`
		Data    []string `json:"data"`
	}
	require.NoError(t, common.Unmarshal(recorder.Body.Bytes(), &response))
	require.True(t, response.Success, response.Message)
	require.Equal(t, []string{"edited-preview-model"}, response.Data)
	require.NotContains(t, recorder.Body.String(), "enabled-saved-key")
	require.NotContains(t, recorder.Body.String(), "request-key-must-be-ignored")

	headers := <-receivedHeaders
	require.Equal(t, "Bearer enabled-saved-key", headers.Get("Authorization"))
	require.Empty(t, headers.Get("X-Saved"))
}

func TestFailedAdvancedCustomDetectionDoesNotStageFullRemoval(t *testing.T) {
	db := setupModelListControllerTestDB(t)
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		_, _ = w.Write([]byte(`{"data":[]}`))
	}))
	defer server.Close()

	channel := newAdvancedCustomModelListChannel(server.URL, "secret-key", "/v1/models", nil)
	channel.Name = "empty discovery response"
	channel.Models = "gpt-4.1,o3"
	settings := channel.GetOtherSettings()
	settings.UpstreamModelUpdateCheckEnabled = true
	settings.UpstreamModelUpdateAutoSyncEnabled = true
	channel.SetOtherSettings(settings)
	require.NoError(t, db.Create(channel).Error)

	modelsChanged, autoAdded, err := checkAndPersistChannelUpstreamModelUpdates(channel, &settings, true, true)
	require.ErrorContains(t, err, "no valid model IDs")
	require.False(t, modelsChanged)
	require.Zero(t, autoAdded)
	require.Empty(t, settings.UpstreamModelUpdateLastDetectedModels)
	require.Empty(t, settings.UpstreamModelUpdateLastRemovedModels)

	reloaded, err := model.GetChannelById(channel.Id, true)
	require.NoError(t, err)
	persistedSettings := reloaded.GetOtherSettings()
	require.Empty(t, persistedSettings.UpstreamModelUpdateLastDetectedModels)
	require.Empty(t, persistedSettings.UpstreamModelUpdateLastRemovedModels)
	require.Equal(t, "gpt-4.1,o3", reloaded.Models)
}

func TestFetchModelsUsesSharedChannelFetchBehavior(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/v1/models" {
			t.Errorf("unexpected path: %s", r.URL.Path)
		}
		if r.Header.Get("x-api-key") != "first-key" {
			t.Errorf("unexpected x-api-key header: %s", r.Header.Get("x-api-key"))
		}
		if r.Header.Get("Authorization") != "" {
			t.Errorf("unexpected Authorization header: %s", r.Header.Get("Authorization"))
		}
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"data":[{"id":" claude-sonnet "},{"id":"claude-sonnet"}]}`))
	}))
	t.Cleanup(server.Close)

	body, err := common.Marshal(map[string]any{
		"base_url": server.URL,
		"type":     constant.ChannelTypeAnthropic,
		"key":      "first-key\nsecond-key",
	})
	require.NoError(t, err)

	recorder := httptest.NewRecorder()
	ctx, _ := gin.CreateTestContext(recorder)
	ctx.Request = httptest.NewRequest(http.MethodPost, "/api/channel/fetch_models", bytes.NewReader(body))
	ctx.Request.Header.Set("Content-Type", "application/json")

	FetchModels(ctx)

	require.Equal(t, http.StatusOK, recorder.Code)
	require.JSONEq(t, `{"success":true,"message":"","data":["claude-sonnet"]}`, recorder.Body.String())
}

func TestFetchSuperMindModelsUsesOpenAIContract(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		assert.Equal(t, "/v1/models", r.URL.Path)
		assert.Equal(t, "Bearer supermind-key", r.Header.Get("Authorization"))
		w.Header().Set("Content-Type", "application/json")
		_, err := w.Write([]byte(`{"data":[{"id":"gpt-5"},{"id":" gpt-5-mini "}]}`))
		assert.NoError(t, err)
	}))
	t.Cleanup(server.Close)

	baseURL := server.URL
	channel := &model.Channel{
		Type:    constant.ChannelTypeSuperMind,
		Key:     "supermind-key",
		BaseURL: &baseURL,
	}

	models, err := fetchChannelUpstreamModelIDs(channel)

	require.NoError(t, err)
	require.Equal(t, []string{"gpt-5", "gpt-5-mini"}, models)
}

func TestNormalizeModelNames(t *testing.T) {
	result := normalizeModelNames([]string{
		" gpt-4o ",
		"",
		"gpt-4o",
		"gpt-4.1",
		"   ",
	})

	require.Equal(t, []string{"gpt-4o", "gpt-4.1"}, result)
}

func TestMergeModelNames(t *testing.T) {
	result := mergeModelNames(
		[]string{"gpt-4o", "gpt-4.1"},
		[]string{"gpt-4.1", " gpt-4.1-mini ", "gpt-4o"},
	)

	require.Equal(t, []string{"gpt-4o", "gpt-4.1", "gpt-4.1-mini"}, result)
}

func TestSubtractModelNames(t *testing.T) {
	result := subtractModelNames(
		[]string{"gpt-4o", "gpt-4.1", "gpt-4.1-mini"},
		[]string{"gpt-4.1", "not-exists"},
	)

	require.Equal(t, []string{"gpt-4o", "gpt-4.1-mini"}, result)
}

func TestIntersectModelNames(t *testing.T) {
	result := intersectModelNames(
		[]string{"gpt-4o", "gpt-4.1", "gpt-4.1", "not-exists"},
		[]string{"gpt-4.1", "gpt-4o-mini", "gpt-4o"},
	)

	require.Equal(t, []string{"gpt-4o", "gpt-4.1"}, result)
}

func TestApplySelectedModelChanges(t *testing.T) {
	t.Run("add and remove together", func(t *testing.T) {
		result := applySelectedModelChanges(
			[]string{"gpt-4o", "gpt-4.1", "claude-3"},
			[]string{"gpt-4.1-mini"},
			[]string{"claude-3"},
		)

		require.Equal(t, []string{"gpt-4o", "gpt-4.1", "gpt-4.1-mini"}, result)
	})

	t.Run("add wins when conflict with remove", func(t *testing.T) {
		result := applySelectedModelChanges(
			[]string{"gpt-4o"},
			[]string{"gpt-4.1"},
			[]string{"gpt-4.1"},
		)

		require.Equal(t, []string{"gpt-4o", "gpt-4.1"}, result)
	})
}

func TestCollectPendingApplyUpstreamModelChanges(t *testing.T) {
	settings := dto.ChannelOtherSettings{
		UpstreamModelUpdateLastDetectedModels: []string{" gpt-4o ", "gpt-4o", "gpt-4.1"},
		UpstreamModelUpdateLastRemovedModels:  []string{" old-model ", "", "old-model"},
	}

	pendingAddModels, pendingRemoveModels := collectPendingApplyUpstreamModelChanges(settings)

	require.Equal(t, []string{"gpt-4o", "gpt-4.1"}, pendingAddModels)
	require.Equal(t, []string{"old-model"}, pendingRemoveModels)
}

func TestNormalizeChannelModelMapping(t *testing.T) {
	modelMapping := `{
		" alias-model ": " upstream-model ",
		"": "invalid",
		"invalid-target": ""
	}`
	channel := &model.Channel{
		ModelMapping: &modelMapping,
	}

	result := normalizeChannelModelMapping(channel)
	require.Equal(t, map[string]string{
		"alias-model": "upstream-model",
	}, result)
}

func TestCollectPendingUpstreamModelChangesFromModels_WithModelMapping(t *testing.T) {
	pendingAddModels, pendingRemoveModels := collectPendingUpstreamModelChangesFromModels(
		[]string{"alias-model", "gpt-4o", "stale-model"},
		[]string{"gpt-4o", "gpt-4.1", "mapped-target"},
		[]string{"gpt-4.1"},
		map[string]string{
			"alias-model": "mapped-target",
		},
	)

	require.Equal(t, []string{}, pendingAddModels)
	require.Equal(t, []string{"stale-model"}, pendingRemoveModels)
}

func TestCollectPendingUpstreamModelChangesFromModels_WithIgnoredRegexPatterns(t *testing.T) {
	pendingAddModels, pendingRemoveModels := collectPendingUpstreamModelChangesFromModels(
		[]string{"gpt-4o"},
		[]string{"gpt-4o", "claude-3-5-sonnet", "sora-video", "gpt-4.1"},
		[]string{"regex:^sora-.*$", "gpt-4.1"},
		nil,
	)

	require.Equal(t, []string{"claude-3-5-sonnet"}, pendingAddModels)
	require.Equal(t, []string{}, pendingRemoveModels)
}

func TestBuildUpstreamModelUpdateTaskNotificationContent_OmitOverflowDetails(t *testing.T) {
	channelSummaries := make([]upstreamModelUpdateChannelSummary, 0, 12)
	for i := range 12 {
		channelSummaries = append(channelSummaries, upstreamModelUpdateChannelSummary{
			ChannelName: "channel-" + string(rune('A'+i)),
			AddCount:    i + 1,
			RemoveCount: i,
		})
	}

	require.NoError(t, i18n.Init())
	content := buildUpstreamModelUpdateTaskNotificationContent(
		i18n.LangEn,
		24,
		12,
		56,
		21,
		9,
		[]int{1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12},
		channelSummaries,
		[]string{
			"gpt-4.1", "gpt-4.1-mini", "o3", "o4-mini", "gemini-2.5-pro", "claude-3.7-sonnet",
			"qwen-max", "deepseek-r1", "llama-3.3-70b", "mistral-large", "command-r-plus", "doubao-pro-32k",
			"hunyuan-large",
		},
		[]string{
			"gpt-3.5-turbo", "claude-2.1", "gemini-1.5-pro", "mixtral-8x7b", "qwen-plus", "glm-4",
			"yi-large", "moonshot-v1", "doubao-lite",
		},
	)

	require.Contains(t, content, i18n.Translate(i18n.LangEn, i18n.MsgChannelUpstreamUpdateMoreChannels, map[string]any{"Count": 4}))
	require.Contains(t, content, i18n.Translate(i18n.LangEn, i18n.MsgChannelUpstreamUpdateMoreOmitted, map[string]any{"Count": 1}))
	require.Contains(t, content, i18n.Translate(i18n.LangEn, i18n.MsgChannelUpstreamUpdateFailedChannels, map[string]any{
		"Shown": 10,
		"Total": 12,
		"Ids":   "1, 2, 3, 4, 5, 6, 7, 8, 9, 10",
	}))
	require.Contains(t, content, i18n.Translate(i18n.LangEn, i18n.MsgChannelUpstreamUpdateMoreOmitted, map[string]any{"Count": 2}))
}

func TestShouldSendUpstreamModelUpdateNotification(t *testing.T) {
	channelUpstreamModelUpdateNotifyState.Lock()
	previous := channelUpstreamModelUpdateNotifyState.byMethod
	channelUpstreamModelUpdateNotifyState.byMethod = make(map[string]upstreamModelUpdateNotice)
	channelUpstreamModelUpdateNotifyState.Unlock()
	t.Cleanup(func() {
		channelUpstreamModelUpdateNotifyState.Lock()
		channelUpstreamModelUpdateNotifyState.byMethod = previous
		channelUpstreamModelUpdateNotifyState.Unlock()
	})

	baseTime := int64(2000000)

	require.True(t, shouldSendUpstreamModelUpdateNotification(dto.NotifyTypeWebhook, baseTime, 6, 0))
	require.False(t, shouldSendUpstreamModelUpdateNotification(dto.NotifyTypeWebhook, baseTime+3600, 6, 0))
	require.True(t, shouldSendUpstreamModelUpdateNotification(dto.NotifyTypeEmail, baseTime+3600, 6, 0))
	require.True(t, shouldSendUpstreamModelUpdateNotification(dto.NotifyTypeWebhook, baseTime+3600, 7, 0))
	require.False(t, shouldSendUpstreamModelUpdateNotification(dto.NotifyTypeWebhook, baseTime+7200, 7, 0))
	require.True(t, shouldSendUpstreamModelUpdateNotification(dto.NotifyTypeWebhook, baseTime+8000, 0, 3))
	require.False(t, shouldSendUpstreamModelUpdateNotification(dto.NotifyTypeWebhook, baseTime+9000, 0, 3))
	require.True(t, shouldSendUpstreamModelUpdateNotification(dto.NotifyTypeWebhook, baseTime+10000, 0, 4))
	require.True(t, shouldSendUpstreamModelUpdateNotification(dto.NotifyTypeWebhook, baseTime+90000, 7, 0))
	require.True(t, shouldSendUpstreamModelUpdateNotification(dto.NotifyTypeWebhook, baseTime+90001, 0, 0))
}

func TestDetectAllChannelUpstreamModelUpdatesRejectsExistingActiveTask(t *testing.T) {
	db := setupModelListControllerTestDB(t)
	require.NoError(t, db.AutoMigrate(&model.SystemTask{}, &model.SystemTaskLock{}))

	existing, err := model.CreateSystemTask(model.SystemTaskTypeModelUpdate, nil, nil)
	require.NoError(t, err)

	recorder := httptest.NewRecorder()
	ctx, _ := gin.CreateTestContext(recorder)
	ctx.Request = httptest.NewRequest(http.MethodPost, "/api/channel/upstream-models/detect-all", nil)

	DetectAllChannelUpstreamModelUpdates(ctx)

	require.Equal(t, http.StatusConflict, recorder.Code)
	require.Contains(t, recorder.Body.String(), existing.TaskID)
	require.Contains(t, recorder.Body.String(), "A model update task is already running or queued")
}

func TestScheduledCatalogProbeDoesNotChangeChannel(t *testing.T) {
	service.InitHttpClient()
	previousProbe, previousCursor := lastCatalogProbe.Swap(0), catalogCursor.Swap(0)
	t.Cleanup(func() {
		lastCatalogProbe.Store(previousProbe)
		catalogCursor.Store(previousCursor)
	})
	for _, dialect := range []struct{ kind, env string }{{"sqlite", ""}, {"mysql", "TEST_MYSQL_DSN"}, {"postgres", "TEST_POSTGRES_DSN"}} {
		t.Run(dialect.kind, func(t *testing.T) {
			if dialect.env != "" && os.Getenv(dialect.env) == "" {
				t.Skip("set " + dialect.env + " to run this database")
			}
			lastCatalogProbe.Store(0)
			db := modelManagementDB(t, dialect.kind, os.Getenv(dialect.env))
			var calls atomic.Int32
			server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				calls.Add(1)
				assert.Equal(t, http.MethodGet, r.Method)
				assert.Equal(t, "/v1/models", r.URL.Path)
				assert.Equal(t, "Bearer saved-key", r.Header.Get("Authorization"))
				assert.Equal(t, "wired", r.Header.Get("X-Catalog"))
				_, _ = w.Write([]byte(`{"data":[{"id":"listed"},{"id":"new-model"}]}`))
			}))
			t.Cleanup(server.Close)
			channel := model.Channel{Id: 869331, Name: "inventory", Type: constant.ChannelTypeOpenAI, Key: "saved-key", BaseURL: &server.URL, Group: "default", Status: common.ChannelStatusEnabled, Models: "listed,old", HeaderOverride: common.GetPointer(`{"X-Catalog":"wired"}`)}
			require.NoError(t, db.Create(&channel).Error)
			require.NoError(t, channel.AddAbilities(nil))
			model.InvalidatePricingCache()
			t.Cleanup(model.InvalidatePricingCache)
			require.NotEmpty(t, modelSquareData[[]model.Pricing](t, GetPricing, "/api/pricing", "default"))
			assert.Zero(t, calls.Load(), "opening the catalog must not contact the channel")
			t.Setenv("CHANNEL_CATALOG_AVAILABILITY_ENABLED", "false")
			runChannelUpstreamModelUpdateTaskOnce(t.Context(), false, true, nil)
			assert.Zero(t, calls.Load())
			t.Setenv("CHANNEL_CATALOG_AVAILABILITY_ENABLED", "true")
			runChannelUpstreamModelUpdateTaskOnce(t.Context(), true, false, nil)
			assert.Zero(t, calls.Load())
			for range 2 {
				summary := runChannelUpstreamModelUpdateTaskOnce(t.Context(), false, true, nil)
				assert.Equal(t, upstreamModelUpdateSummary{}, summary)
			}
			require.EqualValues(t, 1, calls.Load())
			var stored model.Channel
			require.NoError(t, db.First(&stored, channel.Id).Error)
			assert.Equal(t, channel.Models, stored.Models)
			assert.Equal(t, channel.OtherSettings, stored.OtherSettings)
			assert.Equal(t, channel.Status, stored.Status)
			prices := pricingByModelName(modelSquareData[[]model.Pricing](t, GetPricing, "/api/pricing", "default"))
			require.NotNil(t, prices["listed"].Availability)
			require.NotNil(t, prices["old"].Availability)
			assert.Equal(t, "listed", prices["listed"].Availability.State)
			assert.Equal(t, "unlisted", prices["old"].Availability.State)
			usable, _ := model.ChannelSatisfiesFilters(&stored, "old", []gatewaydto.ChannelFilter{
				{Kind: gatewaydto.FilterPlaygroundAvailability, PlaygroundUserID: 1, PlaygroundGroup: "default"},
			})
			assert.True(t, usable, "inventory observations are display-only")

			// A channel that already discovers updates needs only its ordinary GET.
			settings := channel.GetOtherSettings()
			settings.UpstreamModelUpdateCheckEnabled = true
			channel.SetOtherSettings(settings)
			require.NoError(t, db.Model(&channel).Updates(map[string]any{"settings": channel.OtherSettings, "models": "listed,new-model"}).Error)
			var cached model.Channel
			require.NoError(t, db.First(&cached, channel.Id).Error)
			lastCatalogProbe.Store(0)
			summary := runChannelUpstreamModelUpdateTaskOnce(t.Context(), false, true, nil)
			assert.Equal(t, 1, summary.CheckedChannels)
			assert.Zero(t, summary.FailedChannels)
			assert.EqualValues(t, 2, calls.Load())
			// A timestamp written by discovery must not make the cached route stale.
			model.RecordModelTest(&cached, "listed", true, time.Now(), false)
			prices = pricingByModelName(modelSquareData[[]model.Pricing](t, GetPricing, "/api/pricing", "default"))
			assert.Equal(t, "responding", prices["listed"].Availability.State)

			// A newly discovered name is already in this reply. Waiting for
			// the next scan to confirm it would leave it unverified for a cycle.
			settings.UpstreamModelUpdateAutoSyncEnabled = true
			cached.SetOtherSettings(settings)
			cached.Models = "listed"
			require.NoError(t, cached.Update())
			changed, added, err := checkAndPersistChannelUpstreamModelUpdates(&cached, &settings, true, true)
			require.NoError(t, err)
			require.True(t, changed)
			require.Equal(t, 1, added)
			model.InvalidatePricingCache()
			prices = pricingByModelName(modelSquareData[[]model.Pricing](t, GetPricing, "/api/pricing", "default"))
			require.NotNil(t, prices["new-model"].Availability)
			assert.Equal(t, "listed", prices["new-model"].Availability.State)
			assert.EqualValues(t, 3, calls.Load(), "the automatic addition must reuse the fetched list")
		})
	}
}

func TestCatalogProbePreservesUnknownModels(t *testing.T) {
	service.InitHttpClient()
	db := modelManagementDB(t, "sqlite", "")
	t.Cleanup(model.InvalidatePricingCache)
	var redirected atomic.Int32
	target := httptest.NewServer(http.HandlerFunc(func(http.ResponseWriter, *http.Request) {
		redirected.Add(1)
	}))
	t.Cleanup(target.Close)
	for i, tc := range []struct {
		name, status string
	}{
		{"partial", "listed"},
		{"mixed", "listed"},
		{"multikey", "listed"},
		{"oversize", "connected"},
		{"redirect", "connected"},
		{"host-override", "connected"},
		{"canceled", "connected"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			var calls atomic.Int32
			server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, req *http.Request) {
				calls.Add(1)
				assert.Equal(t, "Bearer enabled", req.Header.Get("Authorization"))
				switch tc.name {
				case "partial":
					_, _ = w.Write([]byte(`{"data":[{"id":"partial"}],"has_more":true}`))
				case "mixed":
					_, _ = w.Write([]byte(`{"data":[{},{"id":"mixed"}]}`))
				case "multikey":
					_, _ = w.Write([]byte(`{"data":[{"id":"multikey"}]}`))
				case "oversize":
					_, _ = w.Write([]byte(`{"data":[{"id":"oversize"}],"padding":"` + strings.Repeat("x", 2<<20) + `"}`))
				case "redirect":
					http.Redirect(w, req, target.URL, http.StatusFound)
				}
			}))
			t.Cleanup(server.Close)
			channel := model.Channel{Id: 869341 + i, Type: constant.ChannelTypeOpenAI, Name: tc.name, Group: "default", Models: tc.name + "," + tc.name + "-other", Status: common.ChannelStatusEnabled, BaseURL: &server.URL, Key: "enabled"}
			if tc.name == "host-override" {
				channel.HeaderOverride = common.GetPointer(`{"Host":"alternate.invalid"}`)
			}
			if tc.name == "multikey" {
				channel.Key = "disabled\nenabled"
				channel.ChannelInfo = model.ChannelInfo{IsMultiKey: true, MultiKeyMode: constant.MultiKeyModePolling, MultiKeyStatusList: map[int]int{0: common.ChannelStatusManuallyDisabled}}
			}
			require.NoError(t, db.Create(&channel).Error)
			require.NoError(t, channel.AddAbilities(nil))
			model.InvalidatePricingCache()
			ctx, cancel := context.WithCancel(t.Context())
			defer cancel()
			if tc.name == "canceled" {
				cancel()
			}
			probeChannelModelCatalog(ctx, &channel)
			if tc.name == "canceled" || tc.name == "host-override" {
				assert.Zero(t, calls.Load())
			} else {
				assert.EqualValues(t, 1, calls.Load())
			}
			assert.Zero(t, redirected.Load())
			assert.Zero(t, channel.ChannelInfo.MultiKeyPollingIndex)
			prices := pricingByModelName(modelSquareData[[]model.Pricing](t, GetPricing, "/api/pricing", "default"))
			require.NotNil(t, prices[tc.name].Availability)
			assert.Equal(t, tc.status, prices[tc.name].Availability.State)
			require.NotNil(t, prices[tc.name+"-other"].Availability)
			assert.Equal(t, "connected", prices[tc.name+"-other"].Availability.State)
		})
	}
}

func TestSavedDiscoveryKeepsModelsWhenSomeRecordsAreInvalid(t *testing.T) {
	service.InitHttpClient()
	db := modelManagementDB(t, "sqlite", "")
	t.Cleanup(model.InvalidatePricingCache)
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		_, _ = w.Write([]byte(`{"data":[{"id":"one"},null,{"id":"  "},{"id":"new"}]}`))
	}))
	t.Cleanup(server.Close)
	channel := model.Channel{Id: 869560, Type: constant.ChannelTypeOpenAI, Name: "incomplete", Group: "default",
		Models: "one,two", Status: common.ChannelStatusEnabled, BaseURL: &server.URL, Key: "saved"}
	require.NoError(t, db.Create(&channel).Error)
	require.NoError(t, channel.AddAbilities(nil))
	model.InvalidatePricingCache()
	settings := channel.GetOtherSettings()
	_, _, err := checkAndPersistChannelUpstreamModelUpdates(&channel, &settings, true, false)
	require.NoError(t, err)
	assert.Equal(t, []string{"new"}, settings.UpstreamModelUpdateLastDetectedModels)
	assert.Empty(t, settings.UpstreamModelUpdateLastRemovedModels)
	prices := pricingByModelName(modelSquareData[[]model.Pricing](t, GetPricing, "/api/pricing", channel.Group))
	require.NotNil(t, prices["one"].Availability)
	require.NotNil(t, prices["two"].Availability)
	assert.Equal(t, "listed", prices["one"].Availability.State)
	assert.Equal(t, "connected", prices["two"].Availability.State)
}

func TestCatalogPassPrioritizesConfiguredDiscoveryAndResumes(t *testing.T) {
	service.InitHttpClient()
	db := modelManagementDB(t, "sqlite", "")
	t.Setenv("CHANNEL_CATALOG_AVAILABILITY_ENABLED", "true")
	t.Setenv("CHANNEL_UPSTREAM_MODEL_UPDATE_MIN_CHECK_INTERVAL_SECONDS", "0")
	previousProbe, previousCursor := lastCatalogProbe.Swap(0), catalogCursor.Swap(0)
	t.Cleanup(func() {
		lastCatalogProbe.Store(previousProbe)
		catalogCursor.Store(previousCursor)
	})
	ctx, cancel := context.WithCancel(t.Context())
	defer cancel()
	var observed []string
	var mu sync.Mutex
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		mu.Lock()
		observed = append(observed, r.URL.Path)
		mu.Unlock()
		if r.URL.Path == "/first/v1/models" {
			cancel()
		}
		_, _ = w.Write([]byte(`{"data":[{"id":"listed"}]}`))
	}))
	t.Cleanup(server.Close)
	for i, route := range []struct {
		path string
		kind int
	}{
		{"first", constant.ChannelTypeVLLM},
		{"next", constant.ChannelTypeSGLang},
		{"configured", constant.ChannelTypeOpenAI},
	} {
		channel := model.Channel{Id: 869400 + i, Name: route.path, Type: route.kind, Key: "k", BaseURL: common.GetPointer(server.URL + "/" + route.path), Models: "listed", Status: common.ChannelStatusEnabled}
		channel.SetOtherSettings(dto.ChannelOtherSettings{UpstreamModelUpdateCheckEnabled: route.path == "configured"})
		require.NoError(t, db.Create(&channel).Error)
	}
	first := runChannelUpstreamModelUpdateTaskOnce(ctx, false, true, nil)
	require.Equal(t, 1, first.CheckedChannels)
	mu.Lock()
	assert.Equal(t, []string{"/configured/v1/models", "/first/v1/models"}, observed)
	observed = nil
	mu.Unlock()
	second := runChannelUpstreamModelUpdateTaskOnce(t.Context(), false, true, nil)
	require.Equal(t, 1, second.CheckedChannels)
	mu.Lock()
	defer mu.Unlock()
	require.GreaterOrEqual(t, len(observed), 2)
	assert.Equal(t, []string{"/configured/v1/models", "/next/v1/models"}, observed[:2])
}

func TestFetchSavedOpenAICatalogOrganization(t *testing.T) {
	service.InitHttpClient()
	for _, tc := range []struct {
		name, override, want string
		kind                 int
	}{
		{"configured", "", "org-configured", constant.ChannelTypeOpenAI},
		{"override", `{"OpenAI-Organization":"org-override"}`, "org-override", constant.ChannelTypeOpenAI},
		{"other provider", "", "", constant.ChannelTypeDeepSeek},
	} {
		t.Run(tc.name, func(t *testing.T) {
			server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				assert.Equal(t, tc.want, r.Header.Get("OpenAI-Organization"))
				_, _ = w.Write([]byte(`{"data":[{"id":"listed"}]}`))
			}))
			t.Cleanup(server.Close)
			channel := model.Channel{Type: tc.kind, BaseURL: &server.URL, Key: "k", OpenAIOrganization: common.GetPointer("org-configured"), HeaderOverride: &tc.override}
			ids, err := fetchChannelModelPage(&channel, true)
			require.NoError(t, err)
			assert.Equal(t, []string{"listed"}, ids)
		})
	}
}

func TestCatalogProbeNativeInventory(t *testing.T) {
	service.InitHttpClient()
	t.Cleanup(model.InvalidatePricingCache)
	for i, tc := range []struct {
		name        string
		kind        int
		first, next string
		models      string
		want        map[string]string
	}{
		{"gemini", constant.ChannelTypeGemini, `{"models":[{"name":"models/one"}],"nextPageToken":"a&key=secret"}`,
			`{"models":[{"name":"models/two"}]}`, "one,two,three", map[string]string{"one": "listed", "two": "listed", "three": "unlisted"}},
		{"broken-page", constant.ChannelTypeGemini, `{"models":[{"name":"models/one"}],"nextPageToken":"a&key=secret"}`,
			`{"error":"unavailable"}`, "one,three", map[string]string{"one": "listed", "three": "connected"}},
		{"repeated-token", constant.ChannelTypeGemini, `{"models":[{"name":"models/one"}],"nextPageToken":"a&key=secret"}`,
			`{"models":[{"name":"models/two"}],"nextPageToken":"a&key=secret"}`, "one,two,three", map[string]string{"one": "listed", "two": "listed", "three": "connected"}},
		{"ollama", constant.ChannelTypeOllama, `{"models":[{"name":"local:latest"}]}`, "", "local,local:latest,missing", map[string]string{"local": "listed", "local:latest": "listed", "missing": "unlisted"}},
		{"blank-before-valid", constant.ChannelTypeOllama, `{"models":[{},{"name":"local:latest"}]}`, "", "local,missing", map[string]string{"local": "listed", "missing": "connected"}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			db := modelManagementDB(t, "sqlite", "")
			var calls atomic.Int32
			server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				n := calls.Add(1)
				assert.Equal(t, http.MethodGet, r.Method)
				assert.Equal(t, "saved", r.Header.Get("X-Inventory"))
				if tc.kind == constant.ChannelTypeGemini {
					assert.Equal(t, "/v1beta/models", r.URL.Path)
					assert.Equal(t, "gem-key", r.Header.Get("x-goog-api-key"))
					assert.Empty(t, r.Header.Get("Authorization"))
				} else {
					assert.Equal(t, "/api/tags", r.URL.Path)
					assert.Empty(t, r.Header.Get("Authorization"))
				}
				if n == 1 {
					assert.Empty(t, r.URL.RawQuery)
					_, _ = w.Write([]byte(tc.first))
				} else {
					assert.Equal(t, url.Values{"pageToken": {"a&key=secret"}}, r.URL.Query())
					_, _ = w.Write([]byte(tc.next))
				}
			}))
			t.Cleanup(server.Close)
			channel := model.Channel{Id: 869510 + i, Name: tc.name, Type: tc.kind, Group: tc.name, Models: tc.models,
				Status: common.ChannelStatusEnabled, BaseURL: &server.URL, HeaderOverride: common.GetPointer(`{"X-Inventory":"saved"}`)}
			if tc.kind == constant.ChannelTypeGemini {
				channel.Key = "gem-key"
			}
			require.NoError(t, db.Create(&channel).Error)
			require.NoError(t, channel.AddAbilities(nil))
			model.InvalidatePricingCache()
			require.True(t, probeChannelModelCatalog(t.Context(), &channel))
			wantCalls := 1
			if tc.next != "" {
				wantCalls++
			}
			assert.EqualValues(t, wantCalls, calls.Load())
			prices := pricingByModelName(modelSquareData[[]model.Pricing](t, GetPricing, "/api/pricing", tc.name))
			for id, state := range tc.want {
				require.NotNil(t, prices[id].Availability)
				assert.Equal(t, state, prices[id].Availability.State, id)
			}
		})
	}
	assert.False(t, probeChannelModelCatalog(t.Context(), &model.Channel{Type: constant.ChannelTypeOllama, Models: "local"}))

	t.Run("native discovery cannot confirm a different tenant", func(t *testing.T) {
		for _, kind := range []int{constant.ChannelTypeCodex, constant.ChannelTypeGemini, constant.ChannelTypeOllama} {
			channel := model.Channel{Type: kind}
			assert.True(t, discoveryMatchesCatalogRoute(&channel), "type %d", kind)
			channel.HeaderOverride = common.GetPointer(`{"X-Tenant":"alternate"}`)
			assert.False(t, discoveryMatchesCatalogRoute(&channel), "type %d", kind)
		}
	})

	t.Run("saved Ollama names and overridden accounts", func(t *testing.T) {
		db := modelManagementDB(t, "sqlite", "")
		t.Setenv("CHANNEL_CATALOG_AVAILABILITY_ENABLED", "true")
		previousProbe, previousCursor := lastCatalogProbe.Swap(0), catalogCursor.Swap(0)
		t.Cleanup(func() {
			lastCatalogProbe.Store(previousProbe)
			catalogCursor.Store(previousCursor)
		})
		var reply atomic.Value
		reply.Store(`{"models":[{"name":"local:latest"}]}`)
		server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			assert.Equal(t, http.MethodGet, r.Method)
			assert.Equal(t, "/api/tags", r.URL.Path)
			if r.Header.Get("X-Inventory") == "other-account" {
				_, _ = w.Write([]byte(`{"models":[{"name":"alternate:latest"}]}`))
				return
			}
			_, _ = w.Write([]byte(reply.Load().(string)))
		}))
		t.Cleanup(server.Close)
		channel := model.Channel{Id: 869550, Type: constant.ChannelTypeOllama, Name: "local-inventory", Group: "ollama-saved",
			Models: "local,alternate", Status: common.ChannelStatusEnabled, BaseURL: &server.URL}
		channel.SetOtherSettings(dto.ChannelOtherSettings{UpstreamModelUpdateCheckEnabled: true})
		require.NoError(t, db.Create(&channel).Error)
		require.NoError(t, channel.AddAbilities(nil))
		model.InvalidatePricingCache()
		prices := func() map[string]model.Pricing {
			return pricingByModelName(modelSquareData[[]model.Pricing](t, GetPricing, "/api/pricing", channel.Group))
		}
		ids, err := fetchChannelModelPage(&channel, true)
		require.NoError(t, err)
		assert.Equal(t, []string{"local:latest"}, ids)
		assert.Equal(t, "listed", prices()["local"].Availability.State)
		for _, body := range []string{`{}`, `{"models":null}`, `{"models":[{}]}`} {
			reply.Store(body)
			_, _ = fetchChannelModelPage(&channel, true)
			assert.Equal(t, "listed", prices()["local"].Availability.State, "invalid response %s", body)
		}
		reply.Store(`{"models":[]}`)
		_, err = fetchChannelModelPage(&channel, true)
		require.NoError(t, err)
		assert.Equal(t, "unlisted", prices()["local"].Availability.State)
		reply.Store(`{"models":[{"name":"local:latest"}]}`)
		probeChannelModelCatalog(t.Context(), &channel)
		assert.Equal(t, "listed", prices()["local"].Availability.State)
		reply.Store(`{"models":[]}`)
		probeChannelModelCatalog(t.Context(), &channel)
		assert.Equal(t, "unlisted", prices()["local"].Availability.State)
		reply.Store(`{"models":[{"name":"local:latest"}]}`)
		channel.HeaderOverride = common.GetPointer(`{"X-Inventory":"other-account"}`)
		channel.SetOtherSettings(dto.ChannelOtherSettings{UpstreamModelUpdateCheckEnabled: true, UpstreamModelUpdateLastCheckTime: common.GetTimestamp()})
		require.NoError(t, channel.Update())
		settings := channel.GetOtherSettings()
		_, _, err = checkAndPersistChannelUpstreamModelUpdates(&channel, &settings, true, false)
		require.NoError(t, err)
		assert.Equal(t, "connected", prices()["local"].Availability.State, "the native list omitted the account header")
		usable, _ := model.ChannelSatisfiesFilters(&channel, "alternate", []gatewaydto.ChannelFilter{
			{Kind: gatewaydto.FilterPlaygroundAvailability, PlaygroundUserID: 1, PlaygroundGroup: channel.Group},
		})
		assert.True(t, usable, "another account's list cannot disable a chat model")
		// Even when this is the only channel and discovery is enabled, the
		// scheduled pass must check the account selected by the override.
		runChannelUpstreamModelUpdateTaskOnce(t.Context(), false, true, nil)
		after := prices()
		assert.Equal(t, "listed", after["alternate"].Availability.State)
		assert.Equal(t, "unlisted", after["local"].Availability.State)
		require.NoError(t, channel.Update())
	})
}

func TestCatalogContinuationUsesOneLeaseAndResumes(t *testing.T) {
	service.InitHttpClient()
	db := modelManagementDB(t, "sqlite", "")
	require.NoError(t, db.AutoMigrate(&model.SystemTaskLock{}))
	t.Setenv("CHANNEL_CATALOG_AVAILABILITY_ENABLED", "true")
	t.Setenv("CHANNEL_UPSTREAM_MODEL_UPDATE_TASK_ENABLED", "true")
	previousProbe, previousCursor := lastCatalogProbe.Swap(0), catalogCursor.Swap(0)
	interval := common.RequestInterval
	t.Cleanup(func() {
		lastCatalogProbe.Store(previousProbe)
		catalogCursor.Store(previousCursor)
		common.RequestInterval = interval
	})
	var mu sync.Mutex
	var paths []string
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		mu.Lock()
		paths = append(paths, r.URL.Path)
		mu.Unlock()
		_, _ = w.Write([]byte(`{"data":[{"id":"local"}]}`))
	}))
	t.Cleanup(server.Close)
	for i, path := range []string{"a", "b", "c"} {
		channel := model.Channel{Id: 869550 + i, Type: constant.ChannelTypeOpenAI, Name: path, Models: "local", Status: common.ChannelStatusEnabled, BaseURL: common.GetPointer(server.URL + "/" + path)}
		require.NoError(t, db.Create(&channel).Error)
	}
	common.RequestInterval = time.Minute // yields after the first request
	runCatalogInventoryPass(t.Context())
	task, err := model.GetActiveSystemTask(catalogInventoryTaskType)
	require.NoError(t, err)
	require.NotNil(t, task)
	var payload catalogInventoryTask
	require.NoError(t, task.DecodePayload(&payload))
	assert.Equal(t, 869550, payload.AfterID)
	lastCatalogProbe.Store(0) // another scheduler process has no local timestamp
	runCatalogInventoryPass(t.Context())
	var rows int64
	require.NoError(t, db.Model(&model.SystemTask{}).Count(&rows).Error)
	assert.EqualValues(t, 1, rows)
	common.RequestInterval = 0
	claimed, ok, err := model.ClaimSystemTask(task.ID, catalogInventoryTaskType, "inventory-test", common.GetTimestamp()+60)
	require.NoError(t, err)
	require.True(t, ok)
	payload.Run(t.Context(), claimed, "inventory-test")
	task, err = model.GetSystemTaskByTaskID(task.TaskID)
	require.NoError(t, err)
	require.Equal(t, model.SystemTaskStatusSucceeded, task.Status)
	runCatalogInventoryPass(t.Context()) // recently finished on another worker
	mu.Lock()
	defer mu.Unlock()
	assert.Equal(t, []string{"/a/v1/models", "/b/v1/models", "/c/v1/models"}, paths)
}

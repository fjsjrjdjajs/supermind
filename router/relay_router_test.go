package router

import (
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"sync/atomic"
	"testing"

	"github.com/SuperMind/supermind/common"
	"github.com/SuperMind/supermind/constant"
	"github.com/SuperMind/supermind/controller"
	"github.com/SuperMind/supermind/i18n"
	"github.com/SuperMind/supermind/model"
	"github.com/SuperMind/supermind/pkg/jsplugin"
	"github.com/SuperMind/supermind/plugins"
	"github.com/SuperMind/supermind/service"
	"github.com/SuperMind/supermind/setting"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestListModelsSupportsOpenAIAndGeminiAuthentication(t *testing.T) {
	setupRelayRouterTestDB(t)

	user := model.User{
		Username: "models-user",
		Status:   common.UserStatusEnabled,
		Group:    "default",
		Quota:    100,
	}
	require.NoError(t, model.DB.Create(&user).Error)
	require.NoError(t, model.DB.Create(&model.Token{
		UserId:         user.Id,
		Key:            "modelstestkey",
		Status:         common.TokenStatusEnabled,
		ExpiredTime:    -1,
		UnlimitedQuota: true,
	}).Error)

	engine := gin.New()
	SetRelayRouter(engine)

	tests := []struct {
		name           string
		path           string
		headerName     string
		expectedObject string
		expectedField  string
	}{
		{
			name:           "OpenAI bearer token",
			path:           "/v1/models",
			headerName:     "Authorization",
			expectedObject: "list",
			expectedField:  "data",
		},
		{
			name:          "Gemini API key header",
			path:          "/v1/models",
			headerName:    "x-goog-api-key",
			expectedField: "models",
		},
		{
			name:          "Gemini API key query",
			path:          "/v1/models?key=modelstestkey",
			expectedField: "models",
		},
	}

	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			recorder := httptest.NewRecorder()
			request := httptest.NewRequest(http.MethodGet, test.path, nil)
			if test.headerName != "" {
				value := "modelstestkey"
				if test.headerName == "Authorization" {
					value = "Bearer " + value
				}
				request.Header.Set(test.headerName, value)
			}

			engine.ServeHTTP(recorder, request)

			require.Equal(t, http.StatusOK, recorder.Code)
			var payload map[string]any
			require.NoError(t, common.Unmarshal(recorder.Body.Bytes(), &payload))
			assert.Contains(t, payload, test.expectedField)
			assert.NotContains(t, payload, "error")
			if test.expectedObject != "" {
				assert.Equal(t, test.expectedObject, payload["object"])
			}
		})
	}
}

func TestGeminiRelayHandsLongRunningPredictionToPluginRoute(t *testing.T) {
	setupRelayRouterTestDB(t)
	require.NoError(t, i18n.Init())
	user := model.User{Username: "veo-user", Status: common.UserStatusEnabled, Group: "default", Quota: 100}
	require.NoError(t, model.DB.Create(&user).Error)
	require.NoError(t, model.DB.Create(&model.Token{UserId: user.Id, Key: "veotestkey", Status: common.TokenStatusEnabled, ExpiredTime: -1, UnlimitedQuota: true}).Error)

	engine := gin.New()
	SetRelayRouter(engine)
	source, err := plugins.Source("google")
	require.NoError(t, err)
	registry := jsplugin.NewRegistry()
	_, err = registry.RegisterFactory(source, jsplugin.Options{Key: "google"})
	require.NoError(t, err)
	// The plugin route authenticates as in production, then names itself.
	handlers := func(generation *jsplugin.RoutingGeneration, group jsplugin.RouteGroup) []gin.HandlerFunc {
		production := productionPluginRouteHandlers(generation, group)
		return []gin.HandlerFunc{production[0], production[1], production[2], func(c *gin.Context) {
			c.String(http.StatusOK, "plugin %s for user %d", group.Bindings[0].Plugin.Meta.Key, c.GetInt("id"))
		}}
	}
	require.NoError(t, registry.SetGenerationPreparer(newPluginGenerationBuilder(engine.Routes(), nil, handlers).prepare))
	require.Empty(t, registry.RoutingErrors())
	previousRegistry := defaultPluginDispatcher.registry
	defaultPluginDispatcher.registry = registry
	t.Cleanup(func() { defaultPluginDispatcher.registry = previousRegistry })
	engine.NoRoute(defaultPluginDispatcher.dispatch)

	for _, testCase := range []struct {
		method   string
		path     string
		toPlugin bool
	}{
		{method: http.MethodPost, path: "/v1beta/models/veo-3.1-generate-preview:predictLongRunning", toPlugin: true},
		{method: http.MethodGet, path: "/v1beta/models/veo-3.1-generate-preview/operations/task_sample", toPlugin: true},
		{method: http.MethodPost, path: "/v1beta/models/gemini-2.5-flash:generateContent"},
	} {
		t.Run(testCase.path, func(t *testing.T) {
			request := httptest.NewRequest(testCase.method, testCase.path, strings.NewReader(`{}`))
			request.Header.Set("x-goog-api-key", "veotestkey")
			recorder := httptest.NewRecorder()
			engine.ServeHTTP(recorder, request)

			if testCase.toPlugin {
				assert.Equal(t, fmt.Sprintf("plugin google for user %d", user.Id), recorder.Body.String())
				return
			}
			// The relay looks for a Gemini channel serving the model; there is none.
			assert.Equal(t, http.StatusServiceUnavailable, recorder.Code)
			assert.Contains(t, recorder.Body.String(), `"code":"model_not_found"`)
		})
	}
}

// The playground and Midjourney submissions count against the model request
// rate limit like the /v1 relay routes; Midjourney task polling does not.
func TestPlaygroundAndMidjourneyApplyModelRequestRateLimit(t *testing.T) {
	setupRelayRouterTestDB(t)
	require.NoError(t, i18n.Init())
	require.NoError(t, model.DB.AutoMigrate(&model.Channel{}, &model.UserSession{}))
	previousSecret := common.SessionSecret
	previousEnabled, previousMinutes := setting.ModelRequestRateLimitEnabled, setting.ModelRequestRateLimitDurationMinutes
	previousTotal, previousSuccess := setting.ModelRequestRateLimitCount, setting.ModelRequestRateLimitSuccessCount
	t.Cleanup(func() {
		common.SessionSecret = previousSecret
		setting.ModelRequestRateLimitEnabled, setting.ModelRequestRateLimitDurationMinutes = previousEnabled, previousMinutes
		setting.ModelRequestRateLimitCount, setting.ModelRequestRateLimitSuccessCount = previousTotal, previousSuccess
	})
	common.SessionSecret = "relay-router-rate-limit-secret"
	setting.ModelRequestRateLimitEnabled, setting.ModelRequestRateLimitDurationMinutes = true, 1
	setting.ModelRequestRateLimitCount, setting.ModelRequestRateLimitSuccessCount = 1, 0

	// The in-memory limiter outlives the test database, so each run takes new user ids.
	newUser := func(name string) *model.User {
		user := &model.User{
			Id:       7300000 + int(relayRouterRateLimitUsers.Add(1)),
			Username: name, Role: common.RoleCommonUser, Status: common.UserStatusEnabled,
			Group: "default", Quota: 100, AuthVersion: 1, AffCode: name,
		}
		require.NoError(t, model.DB.Create(user).Error)
		return user
	}
	mjUser := newUser("mj-rate-limit")
	require.NoError(t, model.DB.Create(&model.Token{
		UserId: mjUser.Id, Key: "mjratelimitkey", Status: common.TokenStatusEnabled, ExpiredTime: -1, UnlimitedQuota: true,
	}).Error)
	pgUser := newUser("pg-rate-limit")
	session, err := service.CreateLoginSession(pgUser.Id, "password", "127.0.0.1", "relay-router-test")
	require.NoError(t, err)
	channel := &model.Channel{
		Type: constant.ChannelTypeOpenAI, Key: "unused", Status: common.ChannelStatusEnabled,
		Name: "playground", Models: "pg-rate-limit-model", Group: "default", BaseURL: common.GetPointer("http://127.0.0.1:1"),
	}
	require.NoError(t, model.DB.Create(channel).Error)
	require.NoError(t, channel.AddAbilities(nil))

	engine := gin.New()
	SetRelayRouter(engine)
	send := func(method, path, authorization, body string) *httptest.ResponseRecorder {
		request := httptest.NewRequest(method, path, strings.NewReader(body))
		request.Header.Set("Content-Type", "application/json")
		request.Header.Set("Authorization", authorization)
		recorder := httptest.NewRecorder()
		engine.ServeHTTP(recorder, request)
		return recorder
	}

	mjAuthorization := "Bearer sk-mjratelimitkey"
	imagine := `{"prompt":"a lighthouse"}`
	first := send(http.MethodPost, "/mj/submit/imagine", mjAuthorization, imagine)
	require.NotEqual(t, http.StatusTooManyRequests, first.Code, first.Body.String())
	limited := send(http.MethodPost, "/mj/submit/imagine", mjAuthorization, imagine)
	assert.Equal(t, http.StatusTooManyRequests, limited.Code, limited.Body.String())
	assert.Contains(t, limited.Body.String(), `"error"`)
	polled := send(http.MethodGet, "/mj/task/missing/fetch", mjAuthorization, "")
	assert.NotEqual(t, http.StatusTooManyRequests, polled.Code, polled.Body.String())

	pgAuthorization := "Bearer " + session.AccessToken
	chat := `{"model":"pg-rate-limit-model","messages":[{"role":"user","content":"hi"}]}`
	first = send(http.MethodPost, "/pg/chat/completions", pgAuthorization, chat)
	require.NotEqual(t, http.StatusTooManyRequests, first.Code, first.Body.String())
	limited = send(http.MethodPost, "/pg/chat/completions", pgAuthorization, chat)
	assert.Equal(t, http.StatusTooManyRequests, limited.Code, limited.Body.String())
	assert.Contains(t, limited.Body.String(), `"error"`)

	// Task submissions on the generic task API and video remixes count like a
	// plugin's native submit routes; task polling does not.
	SetVideoRouter(engine)
	SetTaskRouter(engine)
	for _, submit := range []struct{ name, path string }{
		{name: "task-api", path: "/v1/tasks/vendor"},
		{name: "video-remix", path: "/v1/videos/missing-video/remix"},
	} {
		user := newUser(submit.name + "-rate-limit")
		key := strings.ReplaceAll(submit.name, "-", "") + "ratelimitkey"
		require.NoError(t, model.DB.Create(&model.Token{
			UserId: user.Id, Key: key, Status: common.TokenStatusEnabled, ExpiredTime: -1, UnlimitedQuota: true,
		}).Error)
		authorization := "Bearer sk-" + key
		first = send(http.MethodPost, submit.path, authorization, `{}`)
		require.NotEqual(t, http.StatusTooManyRequests, first.Code, first.Body.String())
		limited = send(http.MethodPost, submit.path, authorization, `{}`)
		assert.Equal(t, http.StatusTooManyRequests, limited.Code, submit.name+": "+limited.Body.String())
		polled = send(http.MethodGet, "/v1/tasks/missing-task", authorization, "")
		assert.NotEqual(t, http.StatusTooManyRequests, polled.Code, polled.Body.String())
	}
}

var relayRouterRateLimitUsers atomic.Int64

func TestMain(m *testing.M) {
	// Saving a channel through the API starts a background price fill against
	// the channel's upstream; left running, it outlives its test and calls a
	// real upstream.
	controller.DisableChannelPriceFillsForTest()
	m.Run()
}

func setupRelayRouterTestDB(t *testing.T) {
	t.Helper()

	gin.SetMode(gin.TestMode)
	originalIsMasterNode := common.IsMasterNode
	originalRedisEnabled := common.RedisEnabled
	originalSQLitePath := common.SQLitePath
	originalMainDatabaseType := common.MainDatabaseType()
	originalLogDatabaseType := common.LogDatabaseType()
	originalSQLDSN, hadSQLDSN := os.LookupEnv("SQL_DSN")

	common.IsMasterNode = false
	common.RedisEnabled = false
	common.SQLitePath = fmt.Sprintf("file:%s?mode=memory&cache=shared", strings.ReplaceAll(t.Name(), "/", "_"))
	common.SetDatabaseTypes(common.DatabaseTypeSQLite, common.DatabaseTypeSQLite)
	require.NoError(t, os.Setenv("SQL_DSN", "local"))
	require.NoError(t, model.InitDB())
	model.LOG_DB = model.DB
	require.NoError(t, model.DB.AutoMigrate(&model.User{}, &model.Token{}, &model.Ability{}))

	t.Cleanup(func() {
		if sqlDB, err := model.DB.DB(); err == nil {
			_ = sqlDB.Close()
		}
		common.IsMasterNode = originalIsMasterNode
		common.RedisEnabled = originalRedisEnabled
		common.SQLitePath = originalSQLitePath
		common.SetDatabaseTypes(originalMainDatabaseType, originalLogDatabaseType)
		if hadSQLDSN {
			require.NoError(t, os.Setenv("SQL_DSN", originalSQLDSN))
		} else {
			require.NoError(t, os.Unsetenv("SQL_DSN"))
		}
	})
}

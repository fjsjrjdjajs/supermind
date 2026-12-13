package router

import (
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"testing"

	"github.com/SuperMind/supermind/common"
	"github.com/SuperMind/supermind/constant"
	"github.com/SuperMind/supermind/controller"
	"github.com/SuperMind/supermind/model"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// Every page load restores the session through /auth/refresh. Those calls
// must not use up the brute-force budget that protects sign-in.
func TestSessionRefreshDoesNotConsumeSignInRateLimit(t *testing.T) {
	previousEnable, previousGlobal, previousRedis := common.CriticalRateLimitEnable, common.GlobalApiRateLimitEnable, common.RedisEnabled
	common.CriticalRateLimitEnable, common.GlobalApiRateLimitEnable, common.RedisEnabled = true, false, false
	t.Cleanup(func() {
		common.CriticalRateLimitEnable, common.GlobalApiRateLimitEnable, common.RedisEnabled = previousEnable, previousGlobal, previousRedis
	})
	gin.SetMode(gin.TestMode)
	engine := gin.New()
	SetApiRouter(engine)
	send := func(path string) int {
		recorder := httptest.NewRecorder()
		request := httptest.NewRequest(http.MethodPost, path, strings.NewReader(`{}`))
		request.RemoteAddr = "198.51.100.73:4321"
		request.Header.Set("Content-Type", "application/json")
		engine.ServeHTTP(recorder, request)
		return recorder.Code
	}

	reloads := common.CriticalRateLimitNum * 3
	for i := range reloads {
		require.NotEqual(t, http.StatusTooManyRequests, send("/api/user/auth/refresh"), "page load %d", i+1)
	}
	assert.NotEqual(t, http.StatusTooManyRequests, send("/api/user/login"))

	// Refresh keeps its own, larger limit.
	for range common.SessionRefreshRateLimitNum - reloads {
		send("/api/user/auth/refresh")
	}
	assert.Equal(t, http.StatusTooManyRequests, send("/api/user/auth/refresh"))
}

// One exhausted sensitive action group, such as password reset, must not
// block sign-in from the same IP.
func TestCriticalRateLimitScopesDoNotShareBudget(t *testing.T) {
	previousEnable, previousGlobal, previousRedis := common.CriticalRateLimitEnable, common.GlobalApiRateLimitEnable, common.RedisEnabled
	common.CriticalRateLimitEnable, common.GlobalApiRateLimitEnable, common.RedisEnabled = true, false, false
	t.Cleanup(func() {
		common.CriticalRateLimitEnable, common.GlobalApiRateLimitEnable, common.RedisEnabled = previousEnable, previousGlobal, previousRedis
	})
	gin.SetMode(gin.TestMode)
	engine := gin.New()
	SetApiRouter(engine)
	send := func(path string) *httptest.ResponseRecorder {
		recorder := httptest.NewRecorder()
		request := httptest.NewRequest(http.MethodPost, path, strings.NewReader(`{}`))
		request.RemoteAddr = "198.51.100.74:4321"
		request.Header.Set("Content-Type", "application/json")
		engine.ServeHTTP(recorder, request)
		return recorder
	}

	for range common.CriticalRateLimitNum {
		send("/api/user/reset")
	}
	rejected := send("/api/user/reset")
	require.Equal(t, http.StatusTooManyRequests, rejected.Code)
	retryAfter, err := strconv.ParseInt(rejected.Header().Get("Retry-After"), 10, 64)
	require.NoError(t, err)
	assert.Positive(t, retryAfter)
	assert.LessOrEqual(t, retryAfter, common.CriticalRateLimitDuration)

	for range common.CriticalRateLimitNum {
		require.NotEqual(t, http.StatusTooManyRequests, send("/api/user/login").Code)
	}
	assert.Equal(t, http.StatusTooManyRequests, send("/api/user/login").Code)
}

// Management routes cap request bodies at MAX_REQUEST_BODY_MB before any
// handler decodes them.
func TestApiRoutesRejectOversizedBodies(t *testing.T) {
	previousMaxMB := constant.MaxRequestBodyMB
	constant.MaxRequestBodyMB = 1
	t.Cleanup(func() { constant.MaxRequestBodyMB = previousMaxMB })
	gin.SetMode(gin.TestMode)
	engine := gin.New()
	SetApiRouter(engine)

	recorder := httptest.NewRecorder()
	request := httptest.NewRequest(http.MethodPost, "/api/user/login", strings.NewReader(`{"username":"`+strings.Repeat("a", 2<<20)+`"}`))
	request.RemoteAddr = "198.51.100.75:4321"
	request.Header.Set("Content-Type", "application/json")
	engine.ServeHTTP(recorder, request)

	assert.Equal(t, http.StatusRequestEntityTooLarge, recorder.Code)
}

// Until setup is done, POST /api/setup creates the root account. A page on
// another site must not do that through the user's browser, for example to the
// desktop app's fixed loopback address with a text/plain no-cors fetch, which
// the JSON binding still decodes. Same-origin pages and clients that send no
// browser origin headers keep working.
func TestSetupRefusesRequestsFromOtherSites(t *testing.T) {
	setupRelayRouterTestDB(t)
	require.NoError(t, model.DB.AutoMigrate(&model.Option{}, &model.Setup{}, &model.SystemTask{}))
	previousSetup, previousOptions, previousGlobal := constant.Setup.Load(), common.OptionMap, common.GlobalApiRateLimitEnable
	constant.Setup.Store(false)
	common.OptionMap, common.GlobalApiRateLimitEnable = map[string]string{}, false
	t.Cleanup(func() {
		constant.Setup.Store(previousSetup)
		common.OptionMap, common.GlobalApiRateLimitEnable = previousOptions, previousGlobal
	})
	// Every request carries the valid setup token, so a refusal below comes
	// from the origin check and not from the token.
	t.Setenv("SETUP_TOKEN", "router-test-setup-token")
	controller.InitSetupToken()
	engine := gin.New()
	SetApiRouter(engine)
	send := func(headers map[string]string) *httptest.ResponseRecorder {
		request := httptest.NewRequest(http.MethodPost, "/api/setup", strings.NewReader(`{"username":"owner","password":"Forest7!Lake","confirmPassword":"Forest7!Lake","setup_token":"router-test-setup-token"}`))
		request.Host = "127.0.0.1:3000"
		request.RemoteAddr = "127.0.0.1:4321"
		for name, value := range headers {
			request.Header.Set(name, value)
		}
		recorder := httptest.NewRecorder()
		engine.ServeHTTP(recorder, request)
		return recorder
	}

	refused := map[string]int{}
	for name, headers := range map[string]map[string]string{
		"cross-site no-cors fetch":       {"Content-Type": "text/plain;charset=UTF-8", "Origin": "https://evil.example", "Sec-Fetch-Site": "cross-site"},
		"same-site page":                 {"Content-Type": "application/json", "Origin": "http://127.0.0.1:8080", "Sec-Fetch-Site": "same-site"},
		"browser without fetch metadata": {"Content-Type": "text/plain", "Origin": "https://evil.example"},
		"sandboxed frame":                {"Content-Type": "text/plain", "Origin": "null"},
	} {
		refused[name] = send(headers).Code
	}
	assert.Equal(t, map[string]int{
		"cross-site no-cors fetch":       http.StatusForbidden,
		"same-site page":                 http.StatusForbidden,
		"browser without fetch metadata": http.StatusForbidden,
		"sandboxed frame":                http.StatusForbidden,
	}, refused)
	var roots int64
	require.NoError(t, model.DB.Model(&model.User{}).Where("role = ?", common.RoleRootUser).Count(&roots).Error)
	require.Zero(t, roots)
	require.False(t, constant.Setup.Load())

	accepted := send(map[string]string{"Content-Type": "application/json", "Origin": "http://127.0.0.1:3000", "Sec-Fetch-Site": "same-origin"})
	require.Equal(t, http.StatusOK, accepted.Code)
	assert.Contains(t, accepted.Body.String(), `"success":true`)
	require.NoError(t, model.DB.Model(&model.User{}).Where("role = ? AND username = ?", common.RoleRootUser, "owner").Count(&roots).Error)
	assert.EqualValues(t, 1, roots)
}

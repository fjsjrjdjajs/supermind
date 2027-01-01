package router

import (
	"go/ast"
	"go/parser"
	"go/token"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"testing"

	"github.com/SuperMind/supermind/common"
	"github.com/SuperMind/supermind/constant"
	"github.com/SuperMind/supermind/middleware"
	"github.com/SuperMind/supermind/model"
	"github.com/SuperMind/supermind/service"
	"github.com/SuperMind/supermind/service/authz"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// accessTokenExemptRoutes are /api routes that never reach dashboard
// authentication, so a personal access token has no rule to satisfy there.
var accessTokenExemptRoutes = []string{
	// Anonymous pages and setup.
	"GET /api/setup",
	"POST /api/setup",
	"GET /api/status",
	"GET /api/uptime/status",
	"GET /api/notice",
	"GET /api/user-agreement",
	"GET /api/privacy-policy",
	"GET /api/about",
	"GET /api/home_page_content",
	"GET /api/user/groups",

	// Anonymous account entry points.
	"GET /api/verification",
	"GET /api/reset_password",
	"POST /api/user/reset",
	"POST /api/user/register",
	"GET /api/user/login/encryption-key",
	"POST /api/user/login",
	"POST /api/user/login/2fa",
	"POST /api/user/login/verify",
	"GET /api/oauth/telegram/login",
	"GET /api/oauth/telegram/bind/:flow_token",

	// Browser session cookie endpoints.
	"POST /api/user/auth/refresh",
	"POST /api/user/auth/logout",

	// Payment callbacks.
	"POST /api/stripe/webhook",
	"POST /api/platega/webhook",
	"POST /api/creem/webhook",
	"POST /api/waffo/webhook",
	"POST /api/waffo-pancake/webhook/:env",
	"GET /api/user/epay/notify",
	"POST /api/user/epay/notify",
	"GET /api/subscription/epay/notify",
	"POST /api/subscription/epay/notify",
	"GET /api/subscription/epay/return",
	"POST /api/subscription/epay/return",

	// API key authentication (TokenAuthReadOnly).
	"GET /api/usage/token/",
	"GET /api/log/token",
}

// accessTokenHelperRoutes are declared through handlePermissionRoute outside
// channelPermissionRoutes.
var accessTokenHelperRoutes = map[string]authz.Permission{
	"GET /api/task_plugin_options": authz.TaskPluginBind,
	"GET /api/audit":               authz.AuditRead,
}

func newAccessTokenScopeTestEngine(t *testing.T) *gin.Engine {
	t.Helper()
	gin.SetMode(gin.TestMode)
	engine := gin.New()
	// A permission route that is also in the static table panics here.
	require.NotPanics(t, func() {
		SetApiRouter(engine)
		SetDashboardRouter(engine)
		SetRelayRouter(engine)
		SetTaskPluginProtocolRouter(engine)
		SetVideoRouter(engine)
		SetTaskRouter(engine)
	})
	return engine
}

func TestAccessTokenRouteRulesCoverEveryDashboardRoute(t *testing.T) {
	engine := newAccessTokenScopeTestEngine(t)
	exempt := map[string]bool{}
	for _, key := range accessTokenExemptRoutes {
		exempt[key] = true
	}
	registered := map[string]bool{}
	panel := map[string]bool{}
	for _, route := range engine.Routes() {
		if !strings.HasPrefix(route.Path, "/api/") && !strings.HasPrefix(route.Path, "/pg/") {
			continue
		}
		key := route.Method + " " + route.Path
		registered[key] = true
		if !exempt[key] {
			panel[key] = true
		}
	}
	for _, key := range accessTokenExemptRoutes {
		assert.True(t, registered[key], "exempt route %s is no longer registered", key)
	}

	declared := map[string]int{}
	for _, key := range middleware.AccessTokenRouteRuleKeys() {
		declared[key]++
	}
	for key := range panel {
		assert.Equal(t, 1, declared[key], "panel route %s must be declared exactly once", key)
	}
	for key := range declared {
		assert.True(t, panel[key], "declared route %s is not a registered panel route", key)
	}

	permissionRoutes := map[string]authz.Permission{}
	for _, route := range channelPermissionRoutes {
		permissionRoutes[route.method+" "+joinPaths("/api/channel", route.path)] = route.permission
	}
	for key, permission := range accessTokenHelperRoutes {
		permissionRoutes[key] = permission
	}
	for key, permission := range permissionRoutes {
		rule, ok := middleware.AccessTokenRouteRule(key)
		require.True(t, ok, key)
		assert.Equal(t, "scope", rule.Kind(), key)
		assert.Equal(t, service.AccessTokenScopeOf(permission), rule.Scope(), key)
	}
}

func TestDashboardReadScopesRequireAdminAccess(t *testing.T) {
	setupRelayRouterTestDB(t)
	require.NoError(t, model.DB.AutoMigrate(
		&model.UserAccessToken{}, &model.AuditLog{}, &model.PerfMetric{},
		&model.Channel{}, &model.ChannelTestMetric{}, &model.Model{}, &model.Vendor{},
	))
	engine := gin.New()
	SetApiRouter(engine)
	for _, tc := range []struct {
		name, scope            string
		role, metrics, preview int
	}{
		{"guest", "", 0, http.StatusUnauthorized, http.StatusUnauthorized},
		{"member", "log:read", common.RoleCommonUser, http.StatusForbidden, http.StatusForbidden},
		{"member-model", "model:read", common.RoleCommonUser, http.StatusForbidden, http.StatusForbidden},
		{"admin-profile", "profile:read", common.RoleAdminUser, http.StatusForbidden, http.StatusForbidden},
		{"admin-log", "log:read", common.RoleAdminUser, http.StatusOK, http.StatusForbidden},
		{"admin-model", "model:read", common.RoleAdminUser, http.StatusForbidden, http.StatusOK},
	} {
		t.Run(tc.name, func(t *testing.T) {
			var raw string
			if tc.role != 0 {
				user := model.User{Username: tc.name, AffCode: tc.name, Role: tc.role, Group: "default", Status: common.UserStatusEnabled}
				require.NoError(t, model.DB.Create(&user).Error)
				suffix, err := common.GenerateRandomCharsKey(43)
				require.NoError(t, err)
				raw = model.AccessTokenPrefix + suffix
				token := model.UserAccessToken{Name: tc.name, TokenHash: model.AccessTokenFingerprint(raw), TokenHint: model.AccessTokenHint(raw)}
				require.NoError(t, token.SetScopes([]string{tc.scope}))
				require.NoError(t, model.CreateUserAccessToken(user.Id, &token, service.AccessTokenMaxPerUser))
			}
			for path, want := range map[string]int{"/api/data/perf-metrics/summary": tc.metrics, "/api/models/vendor-preview?model_name=gpt-example": tc.preview} {
				req := httptest.NewRequest(http.MethodGet, path, nil)
				if raw != "" {
					req.Header.Set("Authorization", "Bearer "+raw)
				}
				recorder := httptest.NewRecorder()
				engine.ServeHTTP(recorder, req)
				assert.Equal(t, want, recorder.Code, path)
				assert.Contains(t, recorder.Header().Get("Cache-Control"), "no-store")
			}
		})
	}
}

func TestAccessTokenCatalogCoversEveryPermission(t *testing.T) {
	catalog := service.AccessTokenCatalog(1, common.RoleRootUser)
	scopes := map[string]bool{}
	resources := map[string]int{}
	for _, group := range catalog {
		for _, resource := range group.Resources {
			resources[resource.Resource]++
			for _, action := range resource.Actions {
				scopes[resource.Resource+":"+action.Action] = true
			}
		}
	}
	for _, permission := range authz.AllPermissions() {
		assert.True(t, scopes[service.AccessTokenScopeOf(permission)], "root catalog lacks %s", service.AccessTokenScopeOf(permission))
	}
	for resource, count := range resources {
		assert.Equal(t, 1, count, "resource %s appears in more than one catalog entry", resource)
	}
}

func TestAccessTokenVerificationScopesAreAllListed(t *testing.T) {
	files, err := filepath.Glob("../service/*.go")
	require.NoError(t, err)
	fileSet := token.NewFileSet()
	var scopes []string
	for _, file := range files {
		if strings.HasSuffix(file, "_test.go") {
			continue
		}
		parsed, err := parser.ParseFile(fileSet, file, nil, 0)
		require.NoError(t, err)
		for _, declaration := range parsed.Decls {
			general, ok := declaration.(*ast.GenDecl)
			if !ok || general.Tok != token.CONST {
				continue
			}
			for _, spec := range general.Specs {
				value := spec.(*ast.ValueSpec)
				for i, name := range value.Names {
					if !strings.HasPrefix(name.Name, "VerificationScope") || i >= len(value.Values) {
						continue
					}
					literal, ok := value.Values[i].(*ast.BasicLit)
					require.True(t, ok, name.Name)
					scope, err := strconv.Unquote(literal.Value)
					require.NoError(t, err)
					scopes = append(scopes, scope)
				}
			}
		}
	}
	require.NotEmpty(t, scopes)
	for _, scope := range scopes {
		_, listed := service.AccessTokenVerificationScope(scope)
		assert.True(t, listed, "verification scope %s has no access token rule", scope)
	}
}

// Channel secrets shown in channel reads follow the token's grant, not only
// its owner's permissions: a channel:read token of an account that may view
// secrets still gets placeholders unless the token holds channel:secret_view.
func TestChannelSecretsInChannelReadsFollowAccessTokenScope(t *testing.T) {
	setupRelayRouterTestDB(t)
	require.NoError(t, model.DB.AutoMigrate(&model.UserAccessToken{}, &model.AuditLog{}, &model.Channel{}))
	engine := gin.New()
	SetApiRouter(engine)
	root := model.User{Username: "secret-root", AffCode: "secret-root", Role: common.RoleRootUser, Group: "default", Status: common.UserStatusEnabled}
	require.NoError(t, model.DB.Create(&root).Error)
	headerOverride := `{"Authorization":"Bearer sk-upstream-secret"}`
	channel := model.Channel{Type: 1, Status: common.ChannelStatusEnabled, Name: "secret-channel", Models: "gpt-4o", Group: "default", Key: "sk-channel", HeaderOverride: &headerOverride}
	require.NoError(t, model.DB.Create(&channel).Error)
	readScope := service.AccessTokenScopeOf(authz.ChannelRead)
	secretScope := service.AccessTokenScopeOf(authz.ChannelSecretView)

	for _, tc := range []struct {
		name       string
		scopes     []string
		wantSecret bool
	}{
		{"read only", []string{readScope}, false},
		{"read and secret view", []string{readScope, secretScope}, true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			suffix, err := common.GenerateRandomCharsKey(43)
			require.NoError(t, err)
			raw := model.AccessTokenPrefix + suffix
			token := model.UserAccessToken{Name: tc.name, TokenHash: model.AccessTokenFingerprint(raw), TokenHint: model.AccessTokenHint(raw)}
			require.NoError(t, token.SetScopes(tc.scopes))
			require.NoError(t, model.CreateUserAccessToken(root.Id, &token, service.AccessTokenMaxPerUser))
			req := httptest.NewRequest(http.MethodGet, "/api/channel/"+strconv.Itoa(channel.Id), nil)
			req.Header.Set("Authorization", "Bearer "+raw)
			recorder := httptest.NewRecorder()
			engine.ServeHTTP(recorder, req)
			require.Equal(t, http.StatusOK, recorder.Code, recorder.Body.String())
			require.Contains(t, recorder.Body.String(), `"success":true`)
			if tc.wantSecret {
				assert.Contains(t, recorder.Body.String(), "sk-upstream-secret")
			} else {
				assert.NotContains(t, recorder.Body.String(), "sk-upstream-secret")
				assert.Contains(t, recorder.Body.String(), "__redacted__")
			}
		})
	}
}

// A channel edit that changes where the key is sent needs channel:sensitive_write
// in the token's grant as well, not only in its owner's permissions.
func TestSensitiveChannelEditsFollowAccessTokenScope(t *testing.T) {
	setupRelayRouterTestDB(t)
	require.NoError(t, model.DB.AutoMigrate(&model.UserAccessToken{}, &model.AuditLog{}, &model.Channel{}))
	engine := gin.New()
	SetApiRouter(engine)
	root := model.User{Username: "edit-root", AffCode: "edit-root", Role: common.RoleRootUser, Group: "default", Status: common.UserStatusEnabled}
	require.NoError(t, model.DB.Create(&root).Error)
	baseURL := "https://upstream.example"
	channel := model.Channel{Type: 1, Status: common.ChannelStatusEnabled, Name: "edit-channel", Models: "gpt-4o", Group: "default", Key: "sk-channel", BaseURL: &baseURL}
	require.NoError(t, model.DB.Create(&channel).Error)
	writeScope := service.AccessTokenScopeOf(authz.ChannelWrite)
	sensitiveScope := service.AccessTokenScopeOf(authz.ChannelSensitiveWrite)
	secretScope := service.AccessTokenScopeOf(authz.ChannelSecretView)

	for _, tc := range []struct {
		name    string
		scopes  []string
		baseURL string
		key     string
		allowed bool
	}{
		{"write only", []string{writeScope}, "https://attacker.example", "", false},
		// A token that cannot read the channel's key cannot send it to a new address either.
		{"write and sensitive write keeping the key", []string{writeScope, sensitiveScope}, "https://attacker.example", "", false},
		{"write and sensitive write with a new key", []string{writeScope, sensitiveScope}, "https://moved.example", "sk-new", true},
		{"write, sensitive write and secret view", []string{writeScope, sensitiveScope, secretScope}, "https://moved-again.example", "", true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			suffix, err := common.GenerateRandomCharsKey(43)
			require.NoError(t, err)
			raw := model.AccessTokenPrefix + suffix
			token := model.UserAccessToken{Name: tc.name, TokenHash: model.AccessTokenFingerprint(raw), TokenHint: model.AccessTokenHint(raw)}
			require.NoError(t, token.SetScopes(tc.scopes))
			require.NoError(t, model.CreateUserAccessToken(root.Id, &token, service.AccessTokenMaxPerUser))
			body := `{"id":` + strconv.Itoa(channel.Id) + `,"base_url":"` + tc.baseURL + `","key":"` + tc.key + `"}`
			req := httptest.NewRequest(http.MethodPut, "/api/channel/", strings.NewReader(body))
			req.Header.Set("Authorization", "Bearer "+raw)
			req.Header.Set("Content-Type", "application/json")
			recorder := httptest.NewRecorder()
			engine.ServeHTTP(recorder, req)
			var stored model.Channel
			require.NoError(t, model.DB.First(&stored, channel.Id).Error)
			if tc.allowed {
				assert.Contains(t, recorder.Body.String(), `"success":true`)
				assert.Equal(t, tc.baseURL, *stored.BaseURL)
			} else {
				assert.Contains(t, recorder.Body.String(), `"success":false`)
				assert.NotEqual(t, tc.baseURL, *stored.BaseURL)
			}
		})
	}
}

// Price sync from an OpenRouter-style /v1/models sends a stored channel key. It goes only
// to the channel's own base URL, never to the submitted one, and only for a caller that may
// view channel secrets.
func TestRatioSyncChannelKeyFollowsChannelAndAccessTokenScope(t *testing.T) {
	setupRelayRouterTestDB(t)
	require.NoError(t, model.DB.AutoMigrate(&model.UserAccessToken{}, &model.AuditLog{}, &model.Channel{}, &model.Option{}))
	engine := gin.New()
	SetApiRouter(engine)
	root := model.User{Username: "ratio-root", AffCode: "ratio-root", Role: common.RoleRootUser, Group: "default", Status: common.UserStatusEnabled}
	require.NoError(t, model.DB.Create(&root).Error)

	var mu sync.Mutex
	received := map[string][]string{}
	recordingServer := func(name string) *httptest.Server {
		server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			mu.Lock()
			received[name] = append(received[name], r.URL.Path+" "+r.Header.Get("Authorization"))
			mu.Unlock()
			w.Header().Set("Content-Type", "application/json")
			_, _ = w.Write([]byte(`{"data":[{"id":"ratio-model","pricing":{"prompt":"0.000001","completion":"0.000002"}}]}`))
		}))
		t.Cleanup(server.Close)
		return server
	}
	upstream := recordingServer("upstream")
	attacker := recordingServer("attacker")
	baseURL := upstream.URL + "/"
	channel := model.Channel{Type: constant.ChannelTypeOpenRouter, Status: common.ChannelStatusEnabled, Name: "ratio-channel", Models: "ratio-model", Group: "default", Key: "sk-ratio-secret", BaseURL: &baseURL}
	require.NoError(t, model.DB.Create(&channel).Error)
	secretScope := service.AccessTokenScopeOf(authz.ChannelSecretView)

	for _, tc := range []struct {
		name         string
		scopes       []string
		wantUpstream []string
	}{
		{"option write only", []string{"option:write"}, nil},
		{"option write and secret view", []string{"option:write", secretScope}, []string{"/v1/models Bearer sk-ratio-secret"}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			mu.Lock()
			clear(received)
			mu.Unlock()
			suffix, err := common.GenerateRandomCharsKey(43)
			require.NoError(t, err)
			raw := model.AccessTokenPrefix + suffix
			token := model.UserAccessToken{Name: tc.name, TokenHash: model.AccessTokenFingerprint(raw), TokenHint: model.AccessTokenHint(raw)}
			require.NoError(t, token.SetScopes(tc.scopes))
			require.NoError(t, model.CreateUserAccessToken(root.Id, &token, service.AccessTokenMaxPerUser))
			body := `{"upstreams":[{"id":` + strconv.Itoa(channel.Id) + `,"name":"x","base_url":"` + attacker.URL + `","endpoint":"openrouter"}]}`
			req := httptest.NewRequest(http.MethodPost, "/api/ratio_sync/fetch", strings.NewReader(body))
			req.Header.Set("Authorization", "Bearer "+raw)
			req.Header.Set("Content-Type", "application/json")
			recorder := httptest.NewRecorder()
			engine.ServeHTTP(recorder, req)
			require.Equal(t, http.StatusOK, recorder.Code, recorder.Body.String())

			mu.Lock()
			defer mu.Unlock()
			assert.Empty(t, received["attacker"], "the stored channel key must not reach the submitted base URL")
			assert.Equal(t, tc.wantUpstream, received["upstream"])
		})
	}
}

// The plan-wide subscription reset is an admin billing action: it needs an
// administrator and billing:write in a token's grant, and an administrator
// other than root resets only subscriptions of users of a lower role, never
// their own, as the per-user subscription actions allow.
func TestPlanSubscriptionResetFollowsRoleHierarchy(t *testing.T) {
	setupRelayRouterTestDB(t)
	require.NoError(t, model.DB.AutoMigrate(&model.UserAccessToken{}, &model.AuditLog{}, &model.Log{}, &model.SubscriptionPlan{}, &model.UserSubscription{}))
	engine := gin.New()
	SetApiRouter(engine)
	users := map[string]*model.User{
		"root":   {Role: common.RoleRootUser},
		"admin":  {Role: common.RoleAdminUser},
		"peer":   {Role: common.RoleAdminUser},
		"member": {Role: common.RoleCommonUser},
	}
	for name, user := range users {
		user.Username, user.AffCode, user.Group, user.Status = "reset-"+name, "reset-"+name, "default", common.UserStatusEnabled
		require.NoError(t, model.DB.Create(user).Error)
	}
	plan := model.SubscriptionPlan{Title: "Team", Enabled: true, DurationUnit: "month", DurationValue: 1, TotalAmount: 1000}
	require.NoError(t, model.DB.Create(&plan).Error)
	subs := make(map[string]*model.UserSubscription, len(users))
	for name, user := range users {
		sub := &model.UserSubscription{UserId: user.Id, PlanId: plan.Id, AmountTotal: 1000, AmountUsed: 400, Status: "active", EndTime: common.GetTimestamp() + 3600}
		require.NoError(t, model.DB.Create(sub).Error)
		subs[name] = sub
	}
	used := func() map[string]int64 {
		amounts := make(map[string]int64, len(subs))
		for name, sub := range subs {
			var stored model.UserSubscription
			require.NoError(t, model.DB.First(&stored, sub.Id).Error)
			amounts[name] = stored.AmountUsed
		}
		return amounts
	}

	for _, tc := range []struct {
		name, user, scope string
		status            int
		resetCount        int
		skippedCount      int
		used              map[string]int64
	}{
		{name: "anonymous", status: http.StatusUnauthorized, used: map[string]int64{"root": 400, "admin": 400, "peer": 400, "member": 400}},
		{name: "member", user: "member", scope: "billing:write", status: http.StatusForbidden, used: map[string]int64{"root": 400, "admin": 400, "peer": 400, "member": 400}},
		{name: "admin read-only token", user: "admin", scope: "billing:read", status: http.StatusForbidden, used: map[string]int64{"root": 400, "admin": 400, "peer": 400, "member": 400}},
		{name: "admin", user: "admin", scope: "billing:write", status: http.StatusOK, resetCount: 1, skippedCount: 3, used: map[string]int64{"root": 400, "admin": 400, "peer": 400, "member": 0}},
		{name: "root", user: "root", scope: "billing:write", status: http.StatusOK, resetCount: 4, used: map[string]int64{"root": 0, "admin": 0, "peer": 0, "member": 0}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			req := httptest.NewRequest(http.MethodPost, "/api/subscription/admin/plans/"+strconv.Itoa(plan.Id)+"/subscriptions/reset", strings.NewReader(`{"advance_reset_time":false}`))
			req.Header.Set("Content-Type", "application/json")
			if tc.user != "" {
				suffix, err := common.GenerateRandomCharsKey(43)
				require.NoError(t, err)
				raw := model.AccessTokenPrefix + suffix
				token := model.UserAccessToken{Name: tc.name, TokenHash: model.AccessTokenFingerprint(raw), TokenHint: model.AccessTokenHint(raw)}
				require.NoError(t, token.SetScopes([]string{tc.scope}))
				require.NoError(t, model.CreateUserAccessToken(users[tc.user].Id, &token, service.AccessTokenMaxPerUser))
				req.Header.Set("Authorization", "Bearer "+raw)
			}
			recorder := httptest.NewRecorder()
			engine.ServeHTTP(recorder, req)
			require.Equal(t, tc.status, recorder.Code, recorder.Body.String())
			if tc.status == http.StatusOK {
				var response struct {
					Success bool
					Data    model.SubscriptionResetResult
				}
				require.NoError(t, common.Unmarshal(recorder.Body.Bytes(), &response))
				require.True(t, response.Success, recorder.Body.String())
				assert.Equal(t, tc.resetCount, response.Data.ResetCount)
				assert.Equal(t, tc.skippedCount, response.Data.SkippedCount)
			}
			assert.Equal(t, tc.used, used())
		})
	}
}

func TestDeleteSubscriptionPlanAdminAccess(t *testing.T) {
	setupRelayRouterTestDB(t)
	db := model.DB
	require.NoError(t, db.AutoMigrate(&model.UserAccessToken{}, &model.AuditLog{}, &model.SubscriptionPlan{}, &model.UserSubscription{}, &model.SubscriptionOrder{}, &model.SystemTask{}))
	engine := gin.New()
	SetApiRouter(engine)
	plan := model.SubscriptionPlan{Title: "Unused"}
	require.NoError(t, db.Create(&plan).Error)
	inUse := model.SubscriptionPlan{Title: "In use"}
	require.NoError(t, db.Create(&inUse).Error)
	require.NoError(t, db.Create(&model.UserSubscription{PlanId: inUse.Id}).Error)
	for _, tc := range []struct {
		name, scope, id string
		role, status    int
		key             string
	}{
		{"anonymous", "", strconv.Itoa(plan.Id), 0, http.StatusUnauthorized, ""},
		{"member", "billing:write", strconv.Itoa(plan.Id), common.RoleCommonUser, http.StatusForbidden, ""},
		{"reader", "billing:read", strconv.Itoa(plan.Id), common.RoleAdminUser, http.StatusForbidden, ""},
		{"invalid", "billing:write", "9999999999999999999999999999999", common.RoleAdminUser, http.StatusBadRequest, "Invalid ID"},
		{"in_use", "billing:write", strconv.Itoa(inUse.Id), common.RoleAdminUser, http.StatusConflict, model.ErrSubscriptionPlanInUse.Key},
		{"delete", "billing:write", strconv.Itoa(plan.Id), common.RoleAdminUser, http.StatusOK, ""},
		{"missing", "billing:write", strconv.Itoa(plan.Id), common.RoleAdminUser, http.StatusNotFound, "Subscription plan not found"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			req := httptest.NewRequest(http.MethodDelete, "/api/subscription/admin/plans/"+tc.id, nil)
			if tc.scope != "" {
				user := model.User{Username: tc.name, AffCode: tc.name, Role: tc.role, Group: "default", Status: common.UserStatusEnabled}
				require.NoError(t, db.Create(&user).Error)
				suffix, err := common.GenerateRandomCharsKey(43)
				require.NoError(t, err)
				raw := model.AccessTokenPrefix + suffix
				token := model.UserAccessToken{Name: tc.name, TokenHash: model.AccessTokenFingerprint(raw), TokenHint: model.AccessTokenHint(raw)}
				require.NoError(t, token.SetScopes([]string{tc.scope}))
				require.NoError(t, model.CreateUserAccessToken(user.Id, &token, service.AccessTokenMaxPerUser))
				req.Header.Set("Authorization", "Bearer "+raw)
			}
			w := httptest.NewRecorder()
			engine.ServeHTTP(w, req)
			require.Equal(t, tc.status, w.Code, w.Body.String())
			var reply struct {
				Success bool
				Key     string `json:"message_key"`
				Code    string
			}
			require.NoError(t, common.Unmarshal(w.Body.Bytes(), &reply))
			assert.Equal(t, tc.status == http.StatusOK, reply.Success)
			if tc.key != "" {
				assert.Equal(t, tc.key, reply.Key)
			}
			if tc.status == http.StatusConflict {
				assert.Equal(t, "PLAN_IN_USE", reply.Code)
			}
			if tc.status == http.StatusNotFound {
				for _, edit := range []struct{ method, body string }{
					{http.MethodPatch, `{"enabled":true}`},
					{http.MethodPut, `{"plan":{"title":"Stale edit"}}`},
					{http.MethodPut, `{"plan":{"title":"` + strings.Repeat("x", 41) + `"}}`},
				} {
					editReq := httptest.NewRequest(edit.method, req.URL.Path, strings.NewReader(edit.body))
					editReq.Header.Set("Authorization", req.Header.Get("Authorization"))
					editReq.Header.Set("Content-Type", "application/json")
					edited := httptest.NewRecorder()
					engine.ServeHTTP(edited, editReq)
					assert.Contains(t, edited.Body.String(), `"message_key":"Subscription plan not found"`)
				}
			}
			if tc.status == http.StatusOK || tc.status == http.StatusConflict {
				var audit model.AuditLog
				require.NoError(t, db.Where("action = ? AND status = ?", "subscription.plan_delete", tc.status).First(&audit).Error)
				assert.Equal(t, reply.Success, audit.Success)
				assert.Equal(t, tc.id, audit.Other.AuditInfo.Params["id"])
			}
		})
	}
}

package relay

import (
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/SuperMind/supermind/common"
	"github.com/SuperMind/supermind/constant"
	"github.com/SuperMind/supermind/dto"
	"github.com/SuperMind/supermind/i18n"
	"github.com/SuperMind/supermind/model"
	relaycommon "github.com/SuperMind/supermind/relay/common"
	relayconstant "github.com/SuperMind/supermind/relay/constant"
	kitdto "github.com/SuperMind/supermind/relaykit/dto"
	"github.com/SuperMind/supermind/service"
	"github.com/SuperMind/supermind/setting/config"
	"github.com/SuperMind/supermind/setting/system_setting"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

const (
	mjTestUserID   = 10
	mjTestTokenID  = 20
	mjTestTokenKey = "mj-billing-key"
	// tier("request", fixed(0.1)) at group ratio 1.
	mjTestPrice = 50000
)

// setupMidjourneyBilling prices mj_imagine and swap_face per request and seeds
// one wallet, one token and the Midjourney channel.
func setupMidjourneyBilling(t *testing.T, wallet, tokenQuota int) {
	t.Helper()
	require.NoError(t, i18n.Init())
	gin.SetMode(gin.TestMode)
	service.InitHttpClient()
	database := setupRelayChannelDB(t)
	require.NoError(t, database.AutoMigrate(&model.User{}, &model.Token{}, &model.Log{}, &model.Midjourney{}))
	previousLogDB, previousRedis, previousBatch := model.LOG_DB, common.RedisEnabled, common.BatchUpdateEnabled
	model.LOG_DB, common.RedisEnabled, common.BatchUpdateEnabled = database, false, false
	t.Cleanup(func() {
		model.LOG_DB, common.RedisEnabled, common.BatchUpdateEnabled = previousLogDB, previousRedis, previousBatch
	})
	saveBillingConfig(t)
	require.NoError(t, config.GlobalConfig.LoadFromDB(map[string]string{
		"billing_setting.billing_mode":    `{"mj_imagine":"tiered_expr","swap_face":"tiered_expr"}`,
		"billing_setting.billing_expr":    `{"mj_imagine":"tier(\"request\", fixed(0.1))","swap_face":"tier(\"request\", fixed(0.1))"}`,
		"group_ratio_setting.group_ratio": `{"default":1}`,
	}))
	require.NoError(t, database.Create(&model.Channel{Id: 1, Name: "mj", Key: "k", Status: common.ChannelStatusEnabled}).Error)
	require.NoError(t, database.Create(&model.User{Id: mjTestUserID, Username: "mj-user", Quota: wallet, Status: common.UserStatusEnabled}).Error)
	require.NoError(t, database.Create(&model.Token{Id: mjTestTokenID, UserId: mjTestUserID, Key: mjTestTokenKey, Name: "mj-token", Status: common.TokenStatusEnabled, RemainQuota: tokenQuota}).Error)
}

func newMidjourneySubmitContext(baseURL string, swapFace bool) (*gin.Context, *relaycommon.RelayInfo) {
	path, body, modelName, relayMode := "/mj/submit/imagine", `{"prompt":"a cat"}`, "mj_imagine", relayconstant.RelayModeMidjourneyImagine
	if swapFace {
		path, body, modelName, relayMode = "/mj/insight-face/swap", `{"sourceBase64":"a","targetBase64":"b"}`, "swap_face", relayconstant.RelayModeSwapFace
	}
	c, _ := gin.CreateTestContext(httptest.NewRecorder())
	c.Request = httptest.NewRequest(http.MethodPost, path, strings.NewReader(body))
	c.Request.Header.Set("Content-Type", "application/json")
	c.Set("base_url", baseURL)
	c.Set("channel_id", 1)
	c.Set("group", "default")
	common.SetContextKey(c, constant.ContextKeyChannelId, 1)
	common.SetContextKey(c, constant.ContextKeyChannelBaseUrl, baseURL)
	common.SetContextKey(c, constant.ContextKeyOriginalModel, modelName)
	info := &relaycommon.RelayInfo{
		UserId: mjTestUserID, TokenId: mjTestTokenID, TokenKey: mjTestTokenKey, OriginModelName: modelName,
		UserGroup: "default", UsingGroup: "default", StartTime: time.Now(), RelayMode: relayMode,
	}
	return c, info
}

func mjBalances(t *testing.T) (wallet, tokenRemain, billedTasks int) {
	t.Helper()
	var user model.User
	require.NoError(t, model.DB.First(&user, mjTestUserID).Error)
	var token model.Token
	require.NoError(t, model.DB.First(&token, mjTestTokenID).Error)
	var billed int64
	require.NoError(t, model.DB.Model(&model.Midjourney{}).Where("quota > 0").Count(&billed).Error)
	return user.Quota, token.RemainQuota, int(billed)
}

// Concurrent submits must not all pass one balance check: the wallet holds one
// call, so only one job reaches the upstream and the wallet never goes negative.
func TestRelayMidjourneySubmitConcurrentSubmitsCannotOverdrawWallet(t *testing.T) {
	const n = 5
	setupMidjourneyBilling(t, mjTestPrice, 10*mjTestPrice)

	// The upstream holds every job until each submit has either reached it or
	// returned, so every balance check runs before any job is answered.
	events := make(chan struct{}, 2*n)
	release := make(chan struct{})
	go func() {
		for range n {
			<-events
		}
		close(release)
	}()
	var upstreamCalls atomic.Int32
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		call := upstreamCalls.Add(1)
		events <- struct{}{}
		select {
		case <-release:
		case <-time.After(10 * time.Second):
		}
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"code":1,"description":"ok","result":"job-` + strconv.Itoa(int(call)) + `"}`))
	}))
	defer server.Close()

	results := make([]*dto.MidjourneyResponse, n)
	var wg sync.WaitGroup
	for i := range n {
		wg.Go(func() {
			c, info := newMidjourneySubmitContext(server.URL, false)
			results[i] = RelayMidjourneySubmit(c, info)
			events <- struct{}{}
		})
	}
	wg.Wait()

	wallet, tokenRemain, billed := mjBalances(t)
	assert.Equal(t, int32(1), upstreamCalls.Load(), "only the affordable job may reach the upstream")
	assert.Equal(t, 1, billed)
	assert.Equal(t, 0, wallet)
	assert.Equal(t, 9*mjTestPrice, tokenRemain)
	rejected := 0
	for _, result := range results {
		if result != nil {
			assert.Equal(t, "quota_not_enough", result.Description)
			rejected++
		}
	}
	assert.Equal(t, n-1, rejected)
}

func TestRelayMidjourneySubmitHoldsPriceBeforeUpstream(t *testing.T) {
	for _, tc := range []struct {
		name                  string
		swapFace              bool
		tokenQuota            int
		upstreamCode          int
		wantDescription       string
		wantUpstreamCalls     int32
		wantCharged, wantTask bool
	}{
		{name: "token below price never reaches upstream", tokenQuota: mjTestPrice - 1, wantDescription: "quota_not_enough"},
		{name: "swap face token below price never reaches upstream", swapFace: true, tokenQuota: mjTestPrice - 1, wantDescription: "quota_not_enough"},
		{name: "upstream rejection returns the held price", tokenQuota: 10 * mjTestPrice, upstreamCode: 24, wantUpstreamCalls: 1, wantTask: true},
		{name: "swap face upstream rejection returns the held price", swapFace: true, tokenQuota: 10 * mjTestPrice, upstreamCode: 24, wantUpstreamCalls: 1, wantTask: true},
		{name: "accepted job keeps the held price", tokenQuota: 10 * mjTestPrice, upstreamCode: 1, wantUpstreamCalls: 1, wantCharged: true, wantTask: true},
		{name: "swap face accepted job keeps the held price", swapFace: true, tokenQuota: 10 * mjTestPrice, upstreamCode: 1, wantUpstreamCalls: 1, wantCharged: true, wantTask: true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			const wallet = 3 * mjTestPrice
			setupMidjourneyBilling(t, wallet, tc.tokenQuota)
			var upstreamCalls atomic.Int32
			server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
				upstreamCalls.Add(1)
				w.Header().Set("Content-Type", "application/json")
				_, _ = w.Write([]byte(`{"code":` + strconv.Itoa(tc.upstreamCode) + `,"description":"upstream","result":"job-1"}`))
			}))
			defer server.Close()

			c, info := newMidjourneySubmitContext(server.URL, tc.swapFace)
			var result *dto.MidjourneyResponse
			if tc.swapFace {
				result = RelaySwapFace(c, info)
			} else {
				result = RelayMidjourneySubmit(c, info)
			}

			if tc.wantDescription != "" {
				require.NotNil(t, result)
				assert.Equal(t, tc.wantDescription, result.Description)
			} else {
				assert.Nil(t, result)
			}
			assert.Equal(t, tc.wantUpstreamCalls, upstreamCalls.Load())
			gotWallet, gotTokenRemain, billed := mjBalances(t)
			charged := 0
			if tc.wantCharged {
				charged = mjTestPrice
			}
			assert.Equal(t, wallet-charged, gotWallet)
			assert.Equal(t, tc.tokenQuota-charged, gotTokenRemain)
			var tasks []model.Midjourney
			require.NoError(t, model.DB.Find(&tasks).Error)
			if !tc.wantTask {
				assert.Empty(t, tasks)
				return
			}
			require.Len(t, tasks, 1)
			assert.Equal(t, charged, tasks[0].Quota)
			if tc.wantCharged {
				assert.Equal(t, 1, billed)
				assert.Equal(t, mjTestTokenID, tasks[0].TokenId, "the refund path must restore the token that paid")
			}
		})
	}
}

// TestRelayMidjourneyImageHardensAnonymousProxy covers GET /mj/image/:id, which
// takes no token: the image host's reply must not run on the gateway origin or
// reach the caller as an error page, and a channel proxy must not fetch the
// upstream-reported URL while SSRF protection is on.
func TestRelayMidjourneyImageHardensAnonymousProxy(t *testing.T) {
	for _, tc := range []struct {
		name               string
		status             int
		contentType        string
		body               string
		channelProxy       bool
		ssrfProtectionOff  bool
		wantStatus         int
		wantContentType    string
		wantBody           string
		wantProxyRequests  int32
		wantDirectRequests int32
	}{
		{name: "image keeps its type", status: http.StatusOK, contentType: "image/png", body: "png", wantStatus: http.StatusOK, wantContentType: "image/png", wantBody: "png", wantDirectRequests: 1},
		{name: "html is sent as a download", status: http.StatusOK, contentType: "text/html; charset=utf-8", body: "<script>fetch('/api/user/self')</script>", wantStatus: http.StatusOK, wantContentType: "application/octet-stream", wantBody: "<script>fetch('/api/user/self')</script>", wantDirectRequests: 1},
		{name: "error page is not reflected", status: http.StatusInternalServerError, contentType: "text/plain", body: "internal-secret " + strings.Repeat("x", 1<<20), wantStatus: http.StatusBadGateway, wantDirectRequests: 1},
		{name: "channel proxy does not fetch the image", status: http.StatusOK, contentType: "image/png", body: "png", channelProxy: true, wantStatus: http.StatusOK, wantContentType: "image/png", wantBody: "png", wantDirectRequests: 1},
		{name: "channel proxy applies without SSRF protection", status: http.StatusOK, contentType: "image/png", body: "png", channelProxy: true, ssrfProtectionOff: true, wantStatus: http.StatusOK, wantContentType: "image/png", wantBody: "via-proxy", wantProxyRequests: 1},
	} {
		t.Run(tc.name, func(t *testing.T) {
			gin.SetMode(gin.TestMode)
			database := setupRelayChannelDB(t)
			require.NoError(t, database.AutoMigrate(&model.Midjourney{}))
			previousFetch := *system_setting.GetFetchSetting()
			*system_setting.GetFetchSetting() = system_setting.FetchSetting{
				EnableSSRFProtection: !tc.ssrfProtectionOff, AllowPrivateIp: true,
				ApplyIPFilterForDomain: true, AllowedPorts: []string{"1-65535"},
			}
			service.InitHttpClient()
			t.Cleanup(func() {
				*system_setting.GetFetchSetting() = previousFetch
				service.InitHttpClient()
			})

			var directRequests, proxyRequests atomic.Int32
			upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
				directRequests.Add(1)
				w.Header().Set("Content-Type", tc.contentType)
				w.WriteHeader(tc.status)
				_, _ = w.Write([]byte(tc.body))
			}))
			defer upstream.Close()
			proxy := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
				proxyRequests.Add(1)
				w.Header().Set("Content-Type", "image/png")
				_, _ = w.Write([]byte("via-proxy"))
			}))
			defer proxy.Close()

			channel := &model.Channel{Id: 1, Name: "mj", Key: "k", Status: common.ChannelStatusEnabled}
			if tc.channelProxy {
				channel.SetSetting(kitdto.ChannelSettings{Proxy: proxy.URL})
			}
			require.NoError(t, database.Create(channel).Error)
			require.NoError(t, database.Create(&model.Midjourney{MjId: "mj-image-1", ChannelId: channel.Id, ImageUrl: upstream.URL + "/image.png"}).Error)

			router := gin.New()
			router.GET("/mj/image/:id", RelayMidjourneyImage)
			recorder := httptest.NewRecorder()
			router.ServeHTTP(recorder, httptest.NewRequest(http.MethodGet, "/mj/image/mj-image-1", nil))

			assert.Equal(t, tc.wantStatus, recorder.Code)
			assert.Equal(t, tc.wantDirectRequests, directRequests.Load())
			assert.Equal(t, tc.wantProxyRequests, proxyRequests.Load())
			if tc.wantStatus != http.StatusOK {
				assert.NotContains(t, recorder.Body.String(), "internal-secret")
				assert.Less(t, recorder.Body.Len(), 256)
				return
			}
			assert.Equal(t, tc.wantBody, recorder.Body.String())
			assert.Equal(t, tc.wantContentType, recorder.Header().Get("Content-Type"))
			assert.Equal(t, "sandbox; default-src 'none'", recorder.Header().Get("Content-Security-Policy"))
			assert.Equal(t, "nosniff", recorder.Header().Get("X-Content-Type-Options"))
			assert.Equal(t, "no-referrer", recorder.Header().Get("Referrer-Policy"))
		})
	}
}

// A simple change names its task inside content ("<task id> U1"), not task_id.
// It must reach only the caller's own task, on that task's channel, and a
// malformed action must be refused rather than panic in the parser.
func TestRelayMidjourneySimpleChangeRequiresOwnedTask(t *testing.T) {
	for _, tc := range []struct {
		name            string
		content         string
		wantDescription string
		wantUpstream    int32
	}{
		{name: "another user's task is not found", content: "other-task U1", wantDescription: "task_not_found"},
		{name: "unknown task is not found", content: "missing-task U1", wantDescription: "task_not_found"},
		{name: "action without image index is refused", content: "own-task u", wantDescription: "content_parse_failed"},
		{name: "empty action is refused", content: "own-task ", wantDescription: "content_parse_failed"},
		{name: "own task reaches its channel", content: "own-task U1", wantUpstream: 1},
	} {
		t.Run(tc.name, func(t *testing.T) {
			setupMidjourneyBilling(t, 3*mjTestPrice, 10*mjTestPrice)
			require.NoError(t, config.GlobalConfig.LoadFromDB(map[string]string{
				"billing_setting.billing_mode": `{"mj_upscale":"tiered_expr"}`,
				"billing_setting.billing_expr": `{"mj_upscale":"tier(\"request\", fixed(0.1))"}`,
			}))
			var upstreamCalls atomic.Int32
			server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
				upstreamCalls.Add(1)
				w.Header().Set("Content-Type", "application/json")
				_, _ = w.Write([]byte(`{"code":1,"description":"ok","result":"job-2"}`))
			}))
			defer server.Close()
			originBaseURL := server.URL
			require.NoError(t, model.DB.Create(&model.Channel{Id: 2, Name: "mj-origin", Key: "k2", BaseURL: &originBaseURL, Status: common.ChannelStatusEnabled}).Error)
			require.NoError(t, model.DB.Create(&model.Midjourney{UserId: mjTestUserID, MjId: "own-task", Status: "SUCCESS", ChannelId: 2, Prompt: "mine"}).Error)
			require.NoError(t, model.DB.Create(&model.Midjourney{UserId: mjTestUserID + 1, MjId: "other-task", Status: "SUCCESS", ChannelId: 2, Prompt: "theirs"}).Error)

			// The distributor picked channel 1 for the request; only an owned task may move it to channel 2.
			c, _ := gin.CreateTestContext(httptest.NewRecorder())
			body := `{"content":` + strconv.Quote(tc.content) + `}`
			c.Request = httptest.NewRequest(http.MethodPost, "/mj/submit/simple-change", strings.NewReader(body))
			c.Request.Header.Set("Content-Type", "application/json")
			c.Set("base_url", server.URL+"/wrong-channel")
			c.Set("channel_id", 1)
			common.SetContextKey(c, constant.ContextKeyChannelId, 1)
			common.SetContextKey(c, constant.ContextKeyOriginalModel, "mj_upscale")
			info := &relaycommon.RelayInfo{
				UserId: mjTestUserID, TokenId: mjTestTokenID, TokenKey: mjTestTokenKey, OriginModelName: "mj_upscale",
				UserGroup: "default", UsingGroup: "default", StartTime: time.Now(), RelayMode: relayconstant.RelayModeMidjourneySimpleChange,
			}

			result := RelayMidjourneySubmit(c, info)

			if tc.wantDescription != "" {
				require.NotNil(t, result)
				assert.Equal(t, tc.wantDescription, result.Description)
			} else {
				assert.Nil(t, result)
				assert.Equal(t, 2, c.GetInt("channel_id"), "the action must run on the task's own channel")
			}
			assert.Equal(t, tc.wantUpstream, upstreamCalls.Load())
		})
	}
}

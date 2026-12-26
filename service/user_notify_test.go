package service

import (
	"bytes"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/SuperMind/supermind/common"
	"github.com/SuperMind/supermind/constant"
	"github.com/SuperMind/supermind/i18n"
	"github.com/SuperMind/supermind/logger"
	"github.com/SuperMind/supermind/model"
	relaycommon "github.com/SuperMind/supermind/relay/common"
	"github.com/SuperMind/supermind/relaykit/dto"
	"github.com/SuperMind/supermind/relaykit/types"
	"github.com/SuperMind/supermind/setting/system_setting"

	"github.com/gin-gonic/gin"
	"github.com/glebarez/sqlite"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
)

func TestOptionalNoticesSkipUnavailableDestinations(t *testing.T) {
	options, server, from, account := common.OptionMap, common.SMTPServer, common.SMTPFrom, common.SMTPAccount
	redis, limit, window := common.RedisEnabled, constant.NotifyLimitCount, constant.NotificationLimitDurationMinute
	t.Cleanup(func() {
		common.OptionMap, common.SMTPServer, common.SMTPFrom, common.SMTPAccount = options, server, from, account
		common.RedisEnabled, constant.NotifyLimitCount, constant.NotificationLimitDurationMinute = redis, limit, window
	})
	common.RedisEnabled, constant.NotifyLimitCount, constant.NotificationLimitDurationMinute = false, 1, 60
	common.SMTPServer, common.SMTPFrom, common.SMTPAccount = "", "", ""
	notice := dto.NewNotify(dto.NotifyTypeChannelUpdate, "Models", "New models", nil)
	for i, tc := range []struct {
		name     string
		provider string
		settings dto.UserSetting
	}{
		{name: "default email"},
		{name: "explicit email", provider: "smtp", settings: dto.UserSetting{NotifyType: dto.NotifyTypeEmail, NotificationEmail: "notice@example.com"}},
		{name: "Resend without credentials", provider: "resend"},
		{name: "empty webhook", settings: dto.UserSetting{NotifyType: dto.NotifyTypeWebhook}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			common.OptionMap = map[string]string{"EmailProvider": tc.provider}
			id := 910701 + i
			t.Cleanup(func() { notifyLimitStore.Delete(fmt.Sprintf("%d:%s", id, notice.Type)) })
			assert.NoError(t, NotifyUser(id, "admin@example.com", tc.settings, notice))
			allowed, err := CheckNotificationLimit(id, notice.Type)
			require.NoError(t, err)
			assert.True(t, allowed, "a skipped notice must not consume the next delivery")
		})
	}

	common.OptionMap = map[string]string{"EmailProvider": "smtp"}
	common.SMTPServer, common.SMTPFrom = "smtp.example.invalid", "sender@example.invalid"
	t.Cleanup(func() { notifyLimitStore.Delete("910706:" + notice.Type) })
	require.NoError(t, NotifyUser(910706, "", dto.UserSetting{}, notice))
	allowed, err := CheckNotificationLimit(910706, notice.Type)
	require.NoError(t, err)
	assert.True(t, allowed, "no address is available even though the provider is configured")
}

// A low-balance reminder goes out once, on the charge that takes a wallet or
// subscription balance below the threshold. A balance already below it earns
// nothing more until a top-up lifts it back above the line. The site switch
// and the user's switch both turn reminders off; a user who never chose gets
// them.
func TestQuotaReminderFiresOncePerDrop(t *testing.T) {
	previousEnabled, previousThreshold := common.QuotaRemindEnabled, common.QuotaRemindThreshold
	t.Cleanup(func() {
		common.QuotaRemindEnabled, common.QuotaRemindThreshold = previousEnabled, previousThreshold
	})
	common.QuotaRemindThreshold = 1000
	on, off := true, false
	// changes move the balance from start: negative ones are charges, which
	// may remind; positive ones are top-ups. want holds one entry per charge.
	for _, tc := range []struct {
		name        string
		siteEnabled bool
		setting     dto.UserSetting
		start       int64
		changes     []int64
		want        []bool
	}{
		{
			name:        "never chosen: one reminder per drop, again after a top-up",
			siteEnabled: true,
			start:       1500,
			changes:     []int64{-400, -200, -300, +1500, -1200},
			want:        []bool{false, true, false, true},
		},
		{
			name:        "switched on with its own threshold",
			siteEnabled: true,
			setting:     dto.UserSetting{QuotaWarningEnabled: &on, QuotaWarningThreshold: 5000},
			start:       6000,
			changes:     []int64{-500, -600, -2000},
			want:        []bool{false, true, false},
		},
		{
			name:        "a charge that lands exactly on the threshold does not remind",
			siteEnabled: true,
			start:       1200,
			changes:     []int64{-200, -1},
			want:        []bool{false, true},
		},
		{
			name:        "user switched off",
			siteEnabled: true,
			setting:     dto.UserSetting{QuotaWarningEnabled: &off},
			start:       1500,
			changes:     []int64{-600},
			want:        []bool{false},
		},
		{
			name:    "site switched off",
			setting: dto.UserSetting{QuotaWarningEnabled: &on},
			start:   1500,
			changes: []int64{-600},
			want:    []bool{false},
		},
	} {
		t.Run(tc.name, func(t *testing.T) {
			common.QuotaRemindEnabled = tc.siteEnabled
			got := make([]bool, 0, len(tc.want))
			balance := tc.start
			for _, change := range tc.changes {
				if change < 0 {
					got = append(got, quotaReminderDue(tc.setting, balance, balance+change))
				}
				balance += change
			}
			assert.Equal(t, tc.want, got)
		})
	}
}

// Whether a charge earns a reminder is decided when the charge settles; only
// the sending happens later. An administrator switching reminders off right
// after does not take back the reminder of a charge that crossed the threshold
// while they were on.
func TestQuotaReminderIsDecidedWhenTheChargeSettles(t *testing.T) {
	previousEnabled, previousThreshold := common.QuotaRemindEnabled, common.QuotaRemindThreshold
	previousRedis, previousNotifyLimit := common.RedisEnabled, constant.NotifyLimitCount
	previousClient, previousWorker := httpClient, system_setting.WorkerUrl
	fetch := system_setting.GetFetchSetting()
	previousFetch := *fetch
	t.Cleanup(func() {
		common.QuotaRemindEnabled, common.QuotaRemindThreshold = previousEnabled, previousThreshold
		common.RedisEnabled, constant.NotifyLimitCount = previousRedis, previousNotifyLimit
		httpClient, system_setting.WorkerUrl = previousClient, previousWorker
		*fetch = previousFetch
	})
	common.QuotaRemindThreshold = 1000
	common.RedisEnabled, constant.NotifyLimitCount = false, 100

	received := make(chan WebhookPayload, 1)
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var payload WebhookPayload
		if err := common.DecodeJson(r.Body, &payload); err == nil {
			// A late delivery after a failed wait must not block the server's close.
			select {
			case received <- payload:
			default:
			}
		}
		w.WriteHeader(http.StatusNoContent)
	}))
	t.Cleanup(server.Close)
	httpClient, system_setting.WorkerUrl = server.Client(), ""
	fetch.EnableSSRFProtection = false
	setting := dto.UserSetting{NotifyType: dto.NotifyTypeWebhook, WebhookUrl: server.URL}

	// Each charge takes a balance of 1500 to 900, across the threshold.
	for _, tc := range []struct {
		name   string
		charge func()
	}{
		{
			name: "wallet",
			charge: func() {
				checkAndSendQuotaNotify(&relaycommon.RelayInfo{UserId: 1, UserQuota: 1500, UserSetting: setting}, 600, 0)
			},
		},
		{
			name: "subscription",
			charge: func() {
				checkAndSendSubscriptionQuotaNotify(&relaycommon.RelayInfo{
					UserId:                                1,
					UserSetting:                           setting,
					SubscriptionId:                        1,
					SubscriptionAmountTotal:               2000,
					SubscriptionAmountUsedAfterPreConsume: 1100,
					SubscriptionPreConsumed:               600,
				})
			},
		},
	} {
		t.Run(tc.name, func(t *testing.T) {
			common.QuotaRemindEnabled = true
			tc.charge()
			common.QuotaRemindEnabled = false

			select {
			case payload := <-received:
				assert.Equal(t, dto.NotifyTypeQuotaExceed, payload.Type)
				// The balance it reports is the one the charge left.
				assert.Contains(t, payload.Values, logger.FormatQuota(900))
			case <-time.After(5 * time.Second):
				require.Fail(t, "the reminder of a charge that crossed the threshold was not sent")
			}
		})
	}
}

// Channel notices go to every enabled administrator whose channel switch is
// on, in that administrator's saved language. Until an administrator chooses,
// root receives them and other administrators do not; other users never do.
func TestChannelNoticesFollowEachAdministratorsSwitch(t *testing.T) {
	previousDB := model.DB
	previousCache, previousRedis := common.MemoryCacheEnabled, common.RedisEnabled
	previousNotifyLimit := constant.NotifyLimitCount
	previousClient, previousWorker := httpClient, system_setting.WorkerUrl
	fetch := system_setting.GetFetchSetting()
	previousFetch := *fetch
	t.Cleanup(func() {
		model.DB = previousDB
		common.MemoryCacheEnabled, common.RedisEnabled = previousCache, previousRedis
		constant.NotifyLimitCount = previousNotifyLimit
		httpClient, system_setting.WorkerUrl = previousClient, previousWorker
		*fetch = previousFetch
	})
	database, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	require.NoError(t, err)
	sqlDB, err := database.DB()
	require.NoError(t, err)
	sqlDB.SetMaxOpenConns(1)
	t.Cleanup(func() { require.NoError(t, sqlDB.Close()) })
	require.NoError(t, database.AutoMigrate(&model.Channel{}, &model.Ability{}, &model.User{}, &model.SystemTask{}))
	model.DB = database
	common.MemoryCacheEnabled, common.RedisEnabled = false, false
	constant.NotifyLimitCount = 100

	var mutex sync.Mutex
	received := map[string][]string{}
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var payload WebhookPayload
		if err := common.DecodeJson(r.Body, &payload); err == nil {
			mutex.Lock()
			recipient := strings.TrimPrefix(r.URL.Path, "/")
			received[recipient] = append(received[recipient], payload.Type+" "+payload.Title)
			mutex.Unlock()
		}
		w.WriteHeader(http.StatusNoContent)
	}))
	t.Cleanup(server.Close)
	httpClient, system_setting.WorkerUrl = server.Client(), ""
	fetch.EnableSSRFProtection = false

	on, off := true, false
	for _, user := range []struct {
		name     string
		role     int
		status   int
		receives *bool
		language string
	}{
		{"root-never-chose", common.RoleRootUser, common.UserStatusEnabled, nil, ""},
		{"root-turned-off", common.RoleRootUser, common.UserStatusEnabled, &off, ""},
		{"admin-never-chose", common.RoleAdminUser, common.UserStatusEnabled, nil, ""},
		{"admin-turned-on", common.RoleAdminUser, common.UserStatusEnabled, &on, "ru"},
		{"disabled-admin-turned-on", common.RoleAdminUser, common.UserStatusDisabled, &on, ""},
		{"user-with-switch-stored-on", common.RoleCommonUser, common.UserStatusEnabled, &on, ""},
	} {
		setting, err := common.Marshal(dto.UserSetting{
			NotifyType:           dto.NotifyTypeWebhook,
			WebhookUrl:           server.URL + "/" + user.name,
			ChannelNotifyEnabled: user.receives,
			Language:             user.language,
		})
		require.NoError(t, err)
		require.NoError(t, database.Create(&model.User{Username: user.name, Role: user.role, Status: user.status, Setting: string(setting), AffCode: user.name}).Error)
	}
	channel := &model.Channel{Name: "notice-review", Key: "fixture-key", Type: 1, Status: common.ChannelStatusEnabled, Group: "default", Models: "test-model"}
	require.NoError(t, channel.Insert())

	DisableChannel(types.ChannelError{ChannelId: channel.Id, ChannelName: channel.Name, AutoBan: true}, "upstream failed")
	EnableChannel(channel.Id, "", channel.Name)
	NotifyChannelWatchers(dto.NotifyTypeChannelTest, func(lang string) (string, string) {
		return i18n.Translate(lang, i18n.MsgChannelTestCompletedSubject), i18n.Translate(lang, i18n.MsgChannelTestCompletedContent)
	})

	disabledType := formatNotifyType(channel.Id, common.ChannelStatusAutoDisabled)
	enabledType := formatNotifyType(channel.Id, common.ChannelStatusEnabled)
	assert.Equal(t, map[string][]string{
		"root-never-chose": {
			fmt.Sprintf(`%s Channel "notice-review" (#%d) has been disabled`, disabledType, channel.Id),
			fmt.Sprintf(`%s Channel "notice-review" (#%d) has been enabled`, enabledType, channel.Id),
			"channel_test Channel test completed",
		},
		"admin-turned-on": {
			fmt.Sprintf(`%s Channel "notice-review" (#%d) has been disabled`, disabledType, channel.Id),
			fmt.Sprintf(`%s Channel "notice-review" (#%d) has been enabled`, enabledType, channel.Id),
			"channel_test Channel test completed",
		},
	}, received)

	t.Run("upstream updates count only delivered notices", func(t *testing.T) {
		options, host, from, account := common.OptionMap, common.SMTPServer, common.SMTPFrom, common.SMTPAccount
		t.Cleanup(func() {
			common.OptionMap, common.SMTPServer, common.SMTPFrom, common.SMTPAccount = options, host, from, account
		})
		common.OptionMap = map[string]string{"EmailProvider": "smtp"}
		common.SMTPServer, common.SMTPFrom, common.SMTPAccount = "", "", ""
		for i, setting := range []dto.UserSetting{
			{},
			{NotifyType: dto.NotifyTypeWebhook},
			{NotifyType: dto.NotifyTypeWebhook, WebhookUrl: server.URL + "/updates"},
			{NotifyType: dto.NotifyTypeWebhook, WebhookUrl: server.URL + "/more"},
		} {
			name := fmt.Sprintf("watcher%d", i)
			user := model.User{Username: name, Email: name + "@example.com", Role: common.RoleAdminUser, Status: common.UserStatusEnabled, AffCode: name}
			setting.UpstreamModelUpdateNotifyEnabled = true
			user.SetSetting(setting)
			require.NoError(t, database.Create(&user).Error)
		}
		var logs bytes.Buffer
		common.LogWriterMu.Lock()
		previousWriter := gin.DefaultWriter
		gin.DefaultWriter = &logs
		common.LogWriterMu.Unlock()
		t.Cleanup(func() {
			common.LogWriterMu.Lock()
			gin.DefaultWriter = previousWriter
			common.LogWriterMu.Unlock()
		})
		var methods []string
		NotifyUpstreamModelUpdateWatchers(func(method string) bool {
			methods = append(methods, method)
			return true
		}, func(string) (string, string) { return "Update", "New models" })
		assert.Equal(t, []string{dto.NotifyTypeWebhook}, methods)
		assert.NotContains(t, logs.String(), "failed to send notice")
		assert.Contains(t, logs.String(), "upstream model update notifications sent: 2")
		assert.Equal(t, []string{"channel_update Update"}, received["updates"])
		assert.Equal(t, []string{"channel_update Update"}, received["more"])

		logs.Reset()
		NotifyUpstreamModelUpdateWatchers(func(string) bool { return false }, func(string) (string, string) {
			t.Fatal("a suppressed batch should not render any notices")
			return "", ""
		})
		assert.NotContains(t, logs.String(), "notifications sent:")
	})
}

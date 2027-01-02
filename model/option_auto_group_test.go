package model

import (
	"strings"
	"sync"
	"testing"

	"github.com/SuperMind/supermind/common"
	"github.com/SuperMind/supermind/setting/operation_setting"
	"github.com/SuperMind/supermind/setting/perf_metrics_setting"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestMetricIntervalsRejectInvalidWritesAndKeepLegacyDataLongEnough(t *testing.T) {
	const days = "perf_metrics_setting.retention_days"
	const minutes = "perf_metrics_setting.flush_interval"
	oldOptions := common.OptionMap
	original := perf_metrics_setting.GetSetting()
	common.OptionMap = make(map[string]string)
	t.Cleanup(func() {
		_ = updateOptionMap(days, common.Interface2String(original.RetentionDays))
		_ = updateOptionMap(minutes, common.Interface2String(original.FlushInterval))
		common.OptionMap = oldOptions
	})
	for _, key := range []string{days, minutes} {
		for _, invalid := range []string{"", "-1", "1.5", "NaN", "Inf", "999999999999999"} {
			assert.Error(t, validateOptionValue(key, invalid), "%s=%q", key, invalid)
		}
		assert.NoError(t, validateOptionValue(key, "1"))
	}
	assert.NoError(t, validateOptionValue(days, "0"))
	assert.Error(t, validateOptionValue(minutes, "0"))
	assert.Error(t, validateOptionValue(days, "106752"))

	require.NoError(t, updateOptionMap(days, "1.5"))
	assert.Equal(t, "2", common.OptionMap[days])
	assert.Equal(t, 2, perf_metrics_setting.GetSetting().RetentionDays)
	require.NoError(t, updateOptionMap(days, "0.5"))
	assert.Equal(t, 1, perf_metrics_setting.GetSetting().RetentionDays)
	require.Error(t, updateOptionMap(days, "106752"))
	assert.Equal(t, 1, perf_metrics_setting.GetSetting().RetentionDays)
	require.NoError(t, updateOptionMap(minutes, "7.000000"))
	assert.Equal(t, 7, perf_metrics_setting.GetFlushIntervalMinutes())
}

func TestValidateOptionValueRejectsInvalidMaxTokenAutoGroups(t *testing.T) {
	for _, value := range []string{"", "0", "-1", "1.5", "invalid"} {
		t.Run(value, func(t *testing.T) {
			assert.Error(t, validateOptionValue("MaxTokenAutoGroups", value))
		})
	}
	require.NoError(t, validateOptionValue("MaxTokenAutoGroups", "999999"))
}

func TestValidateOptionValueRejectsSystemTaskRetentionBelowOneDay(t *testing.T) {
	for _, value := range []string{"", "0", "-1", "1.5", "invalid"} {
		t.Run(value, func(t *testing.T) {
			assert.Error(t, validateOptionValue("system_task_setting.retention_days", value))
		})
	}
	require.NoError(t, validateOptionValue("system_task_setting.retention_days", "1"))
	require.NoError(t, validateOptionValue("system_task_setting.retention_days", "30"))
}

// Usage is a share of what is available, so a threshold above 100% would never trip.
func TestValidateOptionValueBoundsMonitorThresholds(t *testing.T) {
	for _, resource := range []string{"cpu", "memory", "disk"} {
		key := "performance_setting.monitor_" + resource + "_threshold"
		for _, value := range []string{"-1", "101", "150", "abc"} {
			assert.Error(t, validateOptionValue(key, value), "%s=%s", key, value)
		}
		for _, value := range []string{"0", "90", "100"} {
			assert.NoError(t, validateOptionValue(key, value), "%s=%s", key, value)
		}
	}
}

func TestValidateOptionValueRejectsUnusableNumbersAndAddresses(t *testing.T) {
	for _, tc := range []struct{ key, value string }{
		{"QuotaPerUnit", "0"},
		{"QuotaPerUnit", "-1"},
		{"QuotaPerUnit", ""},
		{"QuotaPerUnit", "Inf"},
		{"Price", "abc"},
		{"Price", "-9"},
		{"USDExchangeRate", "NaN"},
		{"MinTopUp", "1.5"},
		{"QuotaForNewUser", "-100"},
		{"RetryTimes", "many"},
		{"ServerAddress", "javascript:alert(1)"},
		{"TopUpLink", "javascript:alert(1)"},
		{"PayAddress", "ftp://pay.example.com"},
		{"general_setting.docs_link", "javascript:alert(1)"},
		{"general_setting.docs_link", "docs.example.com"},
		{"legal.support_contact", "https://t.me/+invite"},
		{"legal.support_contact", "support@example.com?bcc=other@example.com"},
		{"legal.support_contact", "support@example.com\n"},
		{"legal.support_contact", "@group/invite"},
	} {
		assert.Error(t, validateOptionValue(tc.key, tc.value), "%s=%q", tc.key, tc.value)
	}
	for _, tc := range []struct{ key, value string }{
		{"QuotaPerUnit", "500000"},
		{"Price", "7.3"},
		{"Price", ""},
		{"MinTopUp", "0"},
		{"RetryTimes", "2"},
		{"ChannelDisableThreshold", "5.5"},
		{"ServerAddress", ""},
		{"ServerAddress", "https://gateway.example.com"},
		{"TopUpLink", "http://shop.example.com/buy"},
		{"general_setting.docs_link", ""},
		{"general_setting.docs_link", "https://docs.example.com/start"},
		{"legal.support_contact", ""},
		{"legal.support_contact", "@support_agent"},
		{"legal.support_contact", "support+payments@example.com"},
	} {
		assert.NoError(t, validateOptionValue(tc.key, tc.value), "%s=%q", tc.key, tc.value)
	}
}

func TestValidateOptionValueBoundsWalletSettings(t *testing.T) {
	previous := common.QuotaPerUnit
	general := operation_setting.GetGeneralSetting()
	previousDisplay := general.QuotaDisplayType
	t.Cleanup(func() {
		common.QuotaPerUnit = previous
		general.QuotaDisplayType = previousDisplay
	})
	general.QuotaDisplayType = operation_setting.QuotaDisplayTypeUSD
	common.QuotaPerUnit = 500_000
	for _, key := range []string{"QuotaForNewUser", "QuotaForInviter", "QuotaForInvitee", "checkin_setting.min_quota", "checkin_setting.max_quota"} {
		t.Run(key, func(t *testing.T) {
			for _, value := range []string{"-1", "1.5", "invalid"} {
				assert.Error(t, validateOptionValue(key, value), value)
			}
			require.NoError(t, validateOptionValue(key, "0"))
			require.NoError(t, validateOptionValue(key, "5000000000"))
			var message *common.Message
			require.ErrorAs(t, validateOptionValue(key, "5000000001"), &message)
			assert.Equal(t, 5_000_000_000, message.Quotas["amount"])
		})
	}
	common.QuotaPerUnit = 2.12345
	require.Error(t, validateOptionValue("checkin_setting.min_quota", ""))
	require.Error(t, validateOptionValue("checkin_setting.max_quota", ""))
	require.NoError(t, validateOptionValue("checkin_setting.enabled", "false"))
	require.NoError(t, validateOptionValue("QuotaForNewUser", "21234"))
	require.Error(t, validateOptionValue("QuotaForNewUser", "21235"))
	for _, key := range []string{"MinTopUp", "StripeMinTopUp", "WaffoMinTopUp", "WaffoPancakeMinTopUp"} {
		t.Run(key, func(t *testing.T) {
			require.NoError(t, validateOptionValue(key, "10000"))
			for _, value := range []string{"-1", "1.5"} {
				assert.Error(t, validateOptionValue(key, value), value)
			}
			require.ErrorContains(t, validateOptionValue(key, "10001"), "10000")
		})
	}
	general.QuotaDisplayType = operation_setting.QuotaDisplayTypeTokens
	common.QuotaPerUnit = 2.10006
	for _, key := range []string{"MinTopUp", "StripeMinTopUp"} {
		require.NoError(t, validateOptionValue(key, "9999"))
		require.ErrorContains(t, validateOptionValue(key, "10000"), "9999")
	}
	common.QuotaPerUnit = 500_000
	for _, key := range []string{"WaffoMinTopUp", "WaffoPancakeMinTopUp"} {
		require.NoError(t, validateOptionValue(key, "5000000000"))
		require.Error(t, validateOptionValue(key, "5000000001"))
	}
	for _, key := range []string{"MinTopUp", "StripeMinTopUp"} {
		var message *common.Message
		require.ErrorAs(t, validateOptionValue(key, "10001"), &message)
		assert.Equal(t, 5_000_000_000, message.Quotas["amount"])
	}
}

func TestWalletLimitsDuringOptionRefresh(t *testing.T) {
	oldOptions, oldUnit := common.OptionMap, common.QuotaPerUnit
	checkin := operation_setting.GetCheckinSetting()
	oldCheckin := *checkin
	t.Cleanup(func() {
		common.OptionMap, common.QuotaPerUnit = oldOptions, oldUnit
		*checkin = oldCheckin
	})
	common.OptionMap = map[string]string{}
	common.QuotaPerUnit = 500_000
	*checkin = operation_setting.CheckinSetting{Enabled: true, MinQuota: 100, MaxQuota: 200}

	var wg sync.WaitGroup
	var updateErr, limitErr error
	var lower, upper int
	start := make(chan struct{})
	wg.Go(func() {
		<-start
		updateErr = updateOptionMap("checkin_setting.max_quota", "300")
		if updateErr == nil {
			updateErr = updateOptionMap("QuotaPerUnit", "500001")
		}
	})
	wg.Go(func() {
		<-start
		rewards := operation_setting.EffectiveCheckinSetting()
		lower, upper = rewards.MinQuota, rewards.MaxQuota
		limitErr = (&Redemption{Quota: 5_100_000_000}).ValidateAmount(1)
	})
	close(start)
	wg.Wait()
	require.NoError(t, updateErr)
	assert.Equal(t, 100, lower)
	assert.Contains(t, []int{200, 300}, upper)
	var message *common.Message
	require.ErrorAs(t, limitErr, &message)
	assert.Contains(t, []int{5_000_000_000, 5_000_010_000}, message.Quotas["amount"])
	require.NoError(t, (&Redemption{Quota: 5_000_010_000}).ValidateAmount(1))
}

func TestCheckinRewardRangeDatabaseMatrix(t *testing.T) {
	const low, high, enabled = "checkin_setting.min_quota", "checkin_setting.max_quota", "checkin_setting.enabled"
	for _, dialect := range []string{"sqlite", "mysql", "postgres"} {
		t.Run(dialect, func(t *testing.T) {
			db := useMatrixDatabase(t, dialect, "checkin_range_", &Option{}, &SystemTask{}, &User{}, &Checkin{})
			settings := operation_setting.GetCheckinSetting()
			oldSettings, oldMap, oldUnit, oldRedis := *settings, common.OptionMap, common.QuotaPerUnit, common.RedisEnabled
			t.Cleanup(func() {
				*settings, common.OptionMap, common.QuotaPerUnit, common.RedisEnabled = oldSettings, oldMap, oldUnit, oldRedis
			})
			common.OptionMap, common.QuotaPerUnit, common.RedisEnabled = map[string]string{}, 500_000, false
			*settings = operation_setting.CheckinSetting{Enabled: true, MinQuota: 1250, MaxQuota: 2500}
			require.NoError(t, UpdateOptionsBulk(map[string]string{low: "1250", high: "2500"}))
			require.ErrorContains(t, UpdateOption(low, "3001"), "minimum check-in reward")
			require.Error(t, UpdateOption(high, "1249"))
			require.Error(t, UpdateOptionsBulk(map[string]string{low: "2", high: "1", enabled: "false"}))
			require.Error(t, UpdateOptionsBulk(map[string]string{low: "1", high: "5000000001"}))
			require.Error(t, UpdateOption(enabled, "invalid"))
			var rows []Option
			require.NoError(t, db.Order(commonKeyCol).Find(&rows).Error)
			assert.Equal(t, []Option{{Key: high, Value: "2500"}, {Key: low, Value: "1250"}}, rows)
			assert.Equal(t, operation_setting.CheckinSetting{Enabled: true, MinQuota: 1250, MaxQuota: 2500}, *settings)

			// A second node may have committed a lower cap since our last refresh.
			require.NoError(t, db.Model(&Option{}).Where(commonKeyCol+" = ?", high).Update("value", "1800.000000").Error)
			require.Error(t, UpdateOption(low, "2000"))
			require.NoError(t, UpdateOption(low, "1500"))
			assert.Equal(t, operation_setting.CheckinSetting{Enabled: true, MinQuota: 1500, MaxQuota: 1800}, *settings)
			assert.Equal(t, "1800.000000", common.OptionMap[high])

			// A site can move both bounds past the old maximum in one save.
			require.NoError(t, UpdateOptionsBulk(map[string]string{low: "3001", high: "4000"}))
			assert.Equal(t, 3001, settings.MinQuota)
			assert.Equal(t, 4000, settings.MaxQuota)
			require.NoError(t, UpdateOptionsBulk(map[string]string{low: "0", high: "0"}))
			assert.Zero(t, settings.MinQuota)
			assert.Zero(t, settings.MaxQuota)

			// Previously stored inverted ranges must respect the configured ceiling.
			require.NoError(t, db.Model(&Option{}).Where(commonKeyCol+" = ?", low).Update("value", "3001").Error)
			require.NoError(t, db.Model(&Option{}).Where(commonKeyCol+" = ?", high).Update("value", "2500").Error)
			require.NoError(t, LoadOptionsFromDatabase())
			member := User{Username: "checkin-range"}
			require.NoError(t, db.Create(&member).Error)
			history, err := GetUserCheckinStats(member.Id, "2000-01")
			require.NoError(t, err)
			assert.Equal(t, false, history["checked_in_today"])
			assert.NotContains(t, history, "today_quota")

			reward, err := UserCheckin(member.Id)
			require.NoError(t, err)
			assert.Equal(t, 2500, reward.QuotaAwarded)
			history, err = GetUserCheckinStats(member.Id, "2000-01")
			require.NoError(t, err)
			assert.Equal(t, true, history["checked_in_today"])
			assert.Equal(t, reward.CheckinDate, history["today"])
			assert.Equal(t, 2500, history["today_quota"])
			assert.Empty(t, history["records"], "today's award must not appear in a different month")
			assert.EqualValues(t, 1, history["total_checkins"])
			assert.EqualValues(t, 2500, history["total_quota"])
			require.NoError(t, db.Create(&Checkin{UserId: member.Id + 1, CheckinDate: reward.CheckinDate, QuotaAwarded: 0}).Error)
			zero, err := GetUserCheckinStats(member.Id+1, reward.CheckinDate[:7])
			require.NoError(t, err)
			assert.Equal(t, true, zero["checked_in_today"])
			assert.Equal(t, 0, zero["today_quota"])
			require.NoError(t, db.First(&member, member.Id).Error)
			assert.Equal(t, 2500, member.Quota)
			require.NoError(t, UpdateOption(enabled, "false"))
			require.Error(t, UpdateOption(enabled, "true"))
			assert.False(t, settings.Enabled)
			require.NoError(t, UpdateOptionsBulk(map[string]string{low: "2600", high: "2700"}))
			require.NoError(t, UpdateOption(enabled, "true"))
			assert.True(t, settings.Enabled)
		})
	}
}

func TestValidateOptionValueBoundsSystemName(t *testing.T) {
	assert.Error(t, validateOptionValue("SystemName", strings.Repeat("Ж", 65)))
	assert.Error(t, validateOptionValue("SystemName", "Super\nMind"))
	assert.Error(t, validateOptionValue("SystemName", ""))
	assert.Error(t, validateOptionValue("SystemName", "   "))
	assert.NoError(t, validateOptionValue("SystemName", strings.Repeat("Ж", 64)))
	assert.NoError(t, validateOptionValue("SystemName", "SuperMind"))
}

// The setting is a list of port strings with ranges; a value the server
// cannot apply must be refused instead of being stored and ignored.
func TestValidateOptionValueRequiresApplicableAllowedPorts(t *testing.T) {
	for _, value := range []string{`[80,443]`, `["http"]`, `["9000-8000"]`, `["70000"]`, `80,443`} {
		assert.Error(t, validateOptionValue("fetch_setting.allowed_ports", value), value)
	}
	assert.NoError(t, validateOptionValue("fetch_setting.allowed_ports", `["80","443","8000-9000"]`))
	assert.NoError(t, validateOptionValue("fetch_setting.allowed_ports", `[]`))
}

// A setting that cannot be saved must not take effect in memory and report success,
// or it would be lost at the next restart while the console says it was saved.
func TestUpdateOptionReportsAFailedSaveAndKeepsTheRunningValue(t *testing.T) {
	db := useMatrixDatabase(t, "sqlite", "option_save_failure_", &User{})
	require.False(t, db.Migrator().HasTable(&Option{}))
	common.OptionMapRWMutex.Lock()
	previousMap := common.OptionMap
	common.OptionMap = map[string]string{"SystemName": "Before"}
	common.OptionMapRWMutex.Unlock()
	previousName := common.SystemName
	t.Cleanup(func() {
		common.OptionMapRWMutex.Lock()
		common.OptionMap = previousMap
		common.OptionMapRWMutex.Unlock()
		common.SystemName = previousName
	})

	assert.Error(t, UpdateOption("SystemName", "After"))
	common.OptionMapRWMutex.RLock()
	defer common.OptionMapRWMutex.RUnlock()
	assert.Equal(t, "Before", common.OptionMap["SystemName"])
	assert.Equal(t, previousName, common.SystemName)
}

func TestModelJSONOptionWrites(t *testing.T) {
	for _, tc := range []struct {
		key     string
		valid   []string
		invalid []string
	}{
		{
			key:     "global.thinking_model_blacklist",
			valid:   []string{"[]", `["name","re:^test-"]`},
			invalid: []string{`{"name":true}`, `[null]`},
		},
		{
			key:     "global.chat_completions_to_responses_policy",
			valid:   []string{"{}", `{"enabled":false,"all_channels":true,"channel_ids":[1],"channel_types":[],"model_patterns":["^test-"]}`},
			invalid: []string{`[]`, `{"enabled":null}`, `{"channel_ids":[null]}`, `{"model_patterns":"test"}`},
		},
		{
			key:     "gemini.safety_settings",
			valid:   []string{"{}", `{"default":"OFF","test":""}`},
			invalid: []string{`{"default":"unknown"}`, `{"test":null}`},
		},
		{
			key:     "gemini.version_settings",
			valid:   []string{"{}", `{"default":"v1beta"}`},
			invalid: []string{`["v1"]`, `{"default":null}`},
		},
		{
			key:     "gemini.supported_imagine_models",
			valid:   []string{"[]", `["test"]`},
			invalid: []string{`{}`, `[123]`},
		},
		{
			key:     "claude.model_headers_settings",
			valid:   []string{"{}", `{"test":{"X-Test":["a","b"],"X-Empty":[]}}`},
			invalid: []string{`["test"]`, `{"test":null}`, `{"test":{"X-Test":null}}`, `{"test":{"X-Test":[null]}}`},
		},
		{
			key:     "claude.default_max_tokens",
			valid:   []string{"{}", `{"default":8192,"test":0}`},
			invalid: []string{`{"default":-1}`, `{"test":1.5}`, `{"test":null}`},
		},
	} {
		t.Run(tc.key, func(t *testing.T) {
			for _, value := range tc.valid {
				assert.NoError(t, validateOptionValue(tc.key, value), value)
			}
			for _, value := range append(tc.invalid, "null", "{") {
				assert.Error(t, validateOptionValue(tc.key, value), value)
			}
		})
	}
}

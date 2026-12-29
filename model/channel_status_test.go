package model

import (
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync/atomic"
	"testing"

	"github.com/SuperMind/supermind/common"
	"github.com/SuperMind/supermind/constant"
	"github.com/SuperMind/supermind/pkg/jsplugin"
	"github.com/SuperMind/supermind/relaykit/dto"
	"github.com/glebarez/sqlite"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/driver/mysql"
	"gorm.io/driver/postgres"
	"gorm.io/gorm"
	"gorm.io/gorm/schema"
)

func TestBatchSetChannelTagDatabaseMatrix(t *testing.T) {
	for _, dialect := range []string{"sqlite", "mysql", "postgres"} {
		t.Run(dialect, func(t *testing.T) {
			var driver gorm.Dialector
			switch dialect {
			case "sqlite":
				driver = sqlite.Open(filepath.Join(t.TempDir(), "channel-tags.db"))
			case "mysql":
				dsn := os.Getenv("TEST_MYSQL_DSN")
				if dsn == "" {
					t.Skip("TEST_MYSQL_DSN is not configured")
				}
				driver = mysql.Open(dsn)
			case "postgres":
				dsn := os.Getenv("TEST_POSTGRES_DSN")
				if dsn == "" {
					t.Skip("TEST_POSTGRES_DSN is not configured")
				}
				driver = postgres.Open(dsn)
			}
			db, err := gorm.Open(driver, &gorm.Config{NamingStrategy: schema.NamingStrategy{TablePrefix: "channel_tag_test_"}})
			require.NoError(t, err)
			sqlDB, err := db.DB()
			require.NoError(t, err)
			sqlDB.SetMaxOpenConns(2)
			previousDB, previousType := DB, common.MainDatabaseType()
			DB = db
			common.SetMainDatabaseType(common.DatabaseType(dialect))
			initCol()
			t.Cleanup(func() {
				DB = previousDB
				common.SetMainDatabaseType(previousType)
				initCol()
				assert.NoError(t, db.Migrator().DropTable(&Ability{}, &Channel{}, &SystemTask{}))
				assert.NoError(t, sqlDB.Close())
			})
			require.NoError(t, db.AutoMigrate(&Channel{}, &Ability{}, &SystemTask{}))
			var version string
			versionQuery := "SELECT version()"
			if dialect == "sqlite" {
				versionQuery = "SELECT sqlite_version()"
			}
			require.NoError(t, db.Raw(versionQuery).Scan(&version).Error)
			t.Logf("database version: %s", version)

			oldTag, newTag := "old-tag", "new-tag"
			priority, weight := int64(7), uint(23)
			channels := []Channel{
				{Name: "enabled", Status: common.ChannelStatusEnabled},
				{Name: "disabled", Status: common.ChannelStatusAutoDisabled},
				{Name: "unselected", Status: common.ChannelStatusEnabled},
			}
			for i := range channels {
				channel := &channels[i]
				channel.Models, channel.Group = "model-a,model-b", "default,second"
				channel.Tag, channel.Priority, channel.Weight = &oldTag, &priority, &weight
				require.NoError(t, db.Create(channel).Error)
				require.NoError(t, channel.AddAbilities(db))
			}
			ids := []int{channels[0].Id, channels[1].Id}
			for _, tc := range []struct {
				name string
				tag  *string
			}{
				{name: "set", tag: &newTag},
				{name: "clear", tag: nil},
			} {
				t.Run(tc.name, func(t *testing.T) {
					require.NoError(t, BatchSetChannelTag(ids, tc.tag))
					for i, channel := range channels {
						wantTag := tc.tag
						if i == 2 {
							wantTag = &oldTag
						}
						var stored Channel
						require.NoError(t, db.First(&stored, channel.Id).Error)
						assert.Equal(t, wantTag, stored.Tag, channel.Name)
						assert.Equal(t, channel.Status, stored.Status, channel.Name)
						var abilities []Ability
						require.NoError(t, db.Where("channel_id = ?", channel.Id).Find(&abilities).Error)
						require.Len(t, abilities, 4)
						for _, ability := range abilities {
							assert.Equal(t, wantTag, ability.Tag, channel.Name)
							assert.Equal(t, channel.Status == common.ChannelStatusEnabled, ability.Enabled, channel.Name)
							assert.Equal(t, channel.Priority, ability.Priority, channel.Name)
							assert.Equal(t, weight, ability.Weight, channel.Name)
						}
					}
				})
			}

			// EditChannelByTag writes only the tagged channels its check saw. A channel moved into
			// the tag after the read is moved on the reading connection, so the move lands before
			// the write on every database; another connection would wait for the row lock.
			t.Run("edit by tag", func(t *testing.T) {
				editTag, renamedTag, lateTag := "edit-tag", "renamed-tag", "late-tag"
				storedParams := `{"operations":[{"mode":"set","path":"temperature","value":0.2}]}`
				edited := []Channel{{Name: "edited-a"}, {Name: "edited-b"}}
				late := Channel{Name: "late", Tag: &lateTag}
				for _, channel := range []*Channel{&edited[0], &edited[1], &late} {
					if channel.Tag == nil {
						channel.Tag = &editTag
					}
					channel.Status, channel.Models, channel.Group = common.ChannelStatusEnabled, "model-a", "default"
					channel.Priority, channel.Weight, channel.ParamOverride = &priority, &weight, &storedParams
					require.NoError(t, db.Create(channel).Error)
					require.NoError(t, channel.AddAbilities(db))
				}
				// A refused check writes nothing.
				refused := errors.New("refused")
				require.ErrorIs(t, EditChannelByTag(editTag, func([]*Channel) error { return refused },
					nil, nil, nil, nil, nil, nil, common.GetPointer("{}"), nil), refused)
				var unchanged Channel
				require.NoError(t, db.First(&unchanged, edited[0].Id).Error)
				assert.Equal(t, storedParams, *unchanged.ParamOverride)

				var moved atomic.Bool
				require.NoError(t, db.Callback().Query().After("gorm:query").Register("test:move_into_tag", func(tx *gorm.DB) {
					if !strings.HasSuffix(tx.Statement.Table, "channels") || !slices.Contains(tx.Statement.Vars, any(editTag)) ||
						!moved.CompareAndSwap(false, true) {
						return
					}
					require.NoError(t, tx.Session(&gorm.Session{NewDB: true}).Model(&Channel{}).
						Where("id = ?", late.Id).Update("tag", editTag).Error)
				}))
				t.Cleanup(func() { _ = db.Callback().Query().Remove("test:move_into_tag") })

				editedParams, newPriority, models := `{"operations":[]}`, int64(9), "model-a,model-b"
				var checked []int
				require.NoError(t, EditChannelByTag(editTag, func(tagged []*Channel) error {
					for _, channel := range tagged {
						checked = append(checked, channel.Id)
					}
					return nil
				}, &renamedTag, nil, &models, nil, &newPriority, nil, &editedParams, nil))
				require.True(t, moved.Load())
				assert.ElementsMatch(t, []int{edited[0].Id, edited[1].Id}, checked)

				// Without a models or group change the abilities are updated in place.
				newPriority = 11
				zero := uint(0)
				require.NoError(t, EditChannelByTag(renamedTag, nil, nil, nil, nil, nil, &newPriority, &zero, nil, nil))
				for _, channel := range edited {
					var stored Channel
					require.NoError(t, db.First(&stored, channel.Id).Error)
					assert.Equal(t, renamedTag, stored.GetTag())
					assert.Equal(t, &zero, stored.Weight)
					assert.Equal(t, editedParams, *stored.ParamOverride)
					assert.Equal(t, models, stored.Models)
					var abilities []Ability
					require.NoError(t, db.Where("channel_id = ?", channel.Id).Find(&abilities).Error)
					require.Len(t, abilities, 2)
					for _, ability := range abilities {
						assert.Equal(t, renamedTag, *ability.Tag)
						assert.Equal(t, newPriority, *ability.Priority)
						assert.Zero(t, ability.Weight, "routing must use the weight stored on the channel")
					}
				}
				var stored Channel
				require.NoError(t, db.First(&stored, late.Id).Error)
				assert.Equal(t, editTag, stored.GetTag())
				assert.Equal(t, storedParams, *stored.ParamOverride)
				assert.Equal(t, "model-a", stored.Models)
				assert.Equal(t, priority, *stored.Priority)
				assert.Equal(t, &weight, stored.Weight)
			})
		})
	}
}

// channelsRevision is the id of the newest channels sync task, 0 without one.
func channelsRevision(t *testing.T) int64 {
	t.Helper()
	revisions, err := GetLatestSyncRevisions()
	require.NoError(t, err)
	return revisions[SyncTopicChannels]
}

func setupChannelStatusTest(t *testing.T) {
	t.Helper()
	truncateTables(t)
	require.NoError(t, DB.Exec("DELETE FROM abilities").Error)
	require.NoError(t, DB.Exec("DELETE FROM channels").Error)

	memoryCacheEnabled := common.MemoryCacheEnabled
	common.MemoryCacheEnabled = false
	t.Cleanup(func() {
		common.MemoryCacheEnabled = memoryCacheEnabled
	})
}

func TestUpdateChannelStatusPersistsMultiKeyState(t *testing.T) {
	setupChannelStatusTest(t)

	channel := Channel{
		Name:   "multi-key-status",
		Key:    "key-a\nkey-b",
		Status: common.ChannelStatusEnabled,
		ChannelInfo: ChannelInfo{
			IsMultiKey:           true,
			MultiKeySize:         2,
			MultiKeyMode:         constant.MultiKeyModePolling,
			MultiKeyPollingIndex: 1,
		},
	}
	require.NoError(t, DB.Create(&channel).Error)

	changed := UpdateChannelStatus(channel.Id, "key-a", common.ChannelStatusAutoDisabled, "provider rejected key")
	require.True(t, changed)

	var stored Channel
	require.NoError(t, DB.First(&stored, channel.Id).Error)
	assert.Equal(t, common.ChannelStatusEnabled, stored.Status)
	assert.Equal(t, common.ChannelStatusAutoDisabled, stored.ChannelInfo.MultiKeyStatusList[0])
	assert.Equal(t, "provider rejected key", stored.ChannelInfo.MultiKeyDisabledReason[0])
	assert.NotZero(t, stored.ChannelInfo.MultiKeyDisabledTime[0])
	assert.Equal(t, 1, stored.ChannelInfo.MultiKeyPollingIndex)
}

// writeAfterNextChannelRead stands for another node: right after the next
// read of the channel, before the writer under test writes, it stores the
// columns write returns for the channel it reads.
func writeAfterNextChannelRead(t *testing.T, channelID int, write func(stored *Channel) map[string]any) {
	t.Helper()
	var done atomic.Bool
	require.NoError(t, DB.Callback().Query().After("gorm:query").Register("test:other_node_write", func(tx *gorm.DB) {
		if !strings.HasSuffix(tx.Statement.Table, "channels") || !done.CompareAndSwap(false, true) {
			return
		}
		var stored Channel
		require.NoError(t, DB.First(&stored, "id = ?", channelID).Error)
		require.NoError(t, DB.Model(&Channel{}).Where("id = ?", channelID).Updates(write(&stored)).Error)
	}))
	t.Cleanup(func() { _ = DB.Callback().Query().Remove("test:other_node_write") })
}

// A writer of other_info writes back only while no other writer, on any node,
// changed it since the read; otherwise it reads again, so both changes are
// kept. It writes its own columns only, so a stale read never puts back the
// key, counters, models or channel_info another writer stored.
func TestChannelOtherInfoWritesKeepConcurrentChanges(t *testing.T) {
	useScheduledChannelDatabase(t)
	common.MemoryCacheEnabled = false

	t.Run("a status change and a balance query of another node", func(t *testing.T) {
		channel := Channel{Name: "status-race", Key: "original-key", Status: common.ChannelStatusEnabled, Models: "original-model", Group: "default", UsedQuota: 100}
		require.NoError(t, channel.Insert())
		concurrentInfo := ChannelInfo{MultiKeyMode: constant.MultiKeyModePolling, MultiKeyPollingIndex: 1}
		writeAfterNextChannelRead(t, channel.Id, func(stored *Channel) map[string]any {
			info := stored.GetOtherInfo()
			info[channelBalanceDetailKey] = map[string]any{"amount": 7, "currency": "USD"}
			stored.SetOtherInfo(info)
			return map[string]any{
				"other_info":   stored.OtherInfo,
				"key":          "rotated-key",
				"used_quota":   gorm.Expr("used_quota + ?", 250),
				"models":       "concurrent-model",
				"channel_info": concurrentInfo,
			}
		})

		require.True(t, UpdateChannelStatus(channel.Id, "", common.ChannelStatusManuallyDisabled, "manual operation"))

		var stored Channel
		require.NoError(t, DB.First(&stored, channel.Id).Error)
		assert.Equal(t, common.ChannelStatusManuallyDisabled, stored.Status)
		assert.Equal(t, "manual operation", stored.GetOtherInfo()["status_reason"])
		detail := stored.GetBalanceDetail()
		require.NotNil(t, detail, stored.OtherInfo)
		require.NotNil(t, detail.Amount)
		assert.Equal(t, 7.0, *detail.Amount)
		assert.Equal(t, "rotated-key", stored.Key)
		assert.Equal(t, int64(350), stored.UsedQuota)
		assert.Equal(t, "concurrent-model", stored.Models)
		assert.Equal(t, concurrentInfo, stored.ChannelInfo)
	})

	t.Run("a balance query and a status change of another node", func(t *testing.T) {
		channel := Channel{Name: "balance-race", Key: "key", Status: common.ChannelStatusEnabled, Models: "balance-model", Group: "default"}
		require.NoError(t, channel.Insert())
		// A channel stored before other_info was written has it NULL.
		require.NoError(t, DB.Model(&Channel{}).Where("id = ?", channel.Id).Update("other_info", gorm.Expr("NULL")).Error)
		writeAfterNextChannelRead(t, channel.Id, func(stored *Channel) map[string]any {
			info := stored.GetOtherInfo()
			info["status_reason"] = "other node"
			stored.SetOtherInfo(info)
			return map[string]any{"other_info": stored.OtherInfo, "status": common.ChannelStatusManuallyDisabled}
		})
		amount := 3.5
		detail, err := UpdateChannelBalanceDetail(channel.Id, func(*ChannelBalanceDetail) (*ChannelBalanceDetail, *float64) {
			return &ChannelBalanceDetail{BalanceResult: jsplugin.BalanceResult{Amount: &amount, Currency: "USD"}}, &amount
		})
		require.NoError(t, err)
		require.NotNil(t, detail)

		var stored Channel
		require.NoError(t, DB.First(&stored, channel.Id).Error)
		assert.Equal(t, common.ChannelStatusManuallyDisabled, stored.Status)
		assert.Equal(t, "other node", stored.GetOtherInfo()["status_reason"])
		assert.Equal(t, 3.5, stored.Balance)
		assert.NotZero(t, stored.BalanceUpdatedTime)
		require.NotNil(t, stored.GetBalanceDetail())
		assert.Equal(t, 3.5, *stored.GetBalanceDetail().Amount)

		// Storing the same failure twice writes the same values again, which
		// MySQL reports as no changed row.
		for range 2 {
			_, err = UpdateChannelBalanceDetail(channel.Id, func(stored *ChannelBalanceDetail) (*ChannelBalanceDetail, *float64) {
				stored.Error = "upstream failed"
				return stored, nil
			})
			require.NoError(t, err)
		}
		require.NoError(t, DB.First(&stored, channel.Id).Error)
		assert.Equal(t, "upstream failed", stored.GetBalanceDetail().Error)
		assert.Equal(t, "other node", stored.GetOtherInfo()["status_reason"])
	})
}

func TestAutoDisableKeepsManualDisable(t *testing.T) {
	for _, cacheEnabled := range []bool{false, true} {
		for _, tc := range []struct {
			name          string
			multiKey      bool
			initialStatus int
			wantChanged   bool
			wantStatus    int
		}{
			{name: "single key manual disable is kept", initialStatus: common.ChannelStatusManuallyDisabled, wantStatus: common.ChannelStatusManuallyDisabled},
			{name: "multi key manual disable is kept", multiKey: true, initialStatus: common.ChannelStatusManuallyDisabled, wantStatus: common.ChannelStatusManuallyDisabled},
			{name: "single key enabled is auto disabled", initialStatus: common.ChannelStatusEnabled, wantChanged: true, wantStatus: common.ChannelStatusAutoDisabled},
			{name: "multi key enabled is auto disabled", multiKey: true, initialStatus: common.ChannelStatusEnabled, wantChanged: true, wantStatus: common.ChannelStatusAutoDisabled},
		} {
			t.Run(fmt.Sprintf("cache=%t/%s", cacheEnabled, tc.name), func(t *testing.T) {
				setupChannelStatusTest(t)
				common.MemoryCacheEnabled = cacheEnabled

				channel := Channel{Name: t.Name(), Key: "key-a", Status: tc.initialStatus, Models: "test-model", Group: "default"}
				usingKey := "key-a"
				if tc.multiKey {
					// key-b already failed, so a failure on key-a disables every key.
					channel.Key = "key-a\nkey-b"
					channel.ChannelInfo = ChannelInfo{IsMultiKey: true, MultiKeySize: 2, MultiKeyStatusList: map[int]int{1: common.ChannelStatusAutoDisabled}}
				}
				channel.SetOtherInfo(map[string]any{"status_reason": "manual operation", "status_time": int64(1234)})
				require.NoError(t, channel.Insert())
				InitChannelCache()

				changed := UpdateChannelStatus(channel.Id, usingKey, common.ChannelStatusAutoDisabled, "provider rejected key")
				assert.Equal(t, tc.wantChanged, changed)

				stored, err := GetChannelById(channel.Id, true)
				require.NoError(t, err)
				assert.Equal(t, tc.wantStatus, stored.Status)
				if !tc.wantChanged {
					assert.Equal(t, "manual operation", stored.GetOtherInfo()["status_reason"])
					assert.Equal(t, float64(1234), stored.GetOtherInfo()["status_time"])
					assert.Equal(t, channel.ChannelInfo.MultiKeyStatusList, stored.ChannelInfo.MultiKeyStatusList)
				}
				var abilities []Ability
				require.NoError(t, DB.Where("channel_id = ?", channel.Id).Find(&abilities).Error)
				require.NotEmpty(t, abilities)
				for _, ability := range abilities {
					assert.False(t, ability.Enabled)
				}
				if cacheEnabled {
					cached, err := CacheGetChannel(channel.Id)
					require.NoError(t, err)
					assert.Equal(t, tc.wantStatus, cached.Status)
					assert.Equal(t, stored.ChannelInfo.MultiKeyStatusList, cached.ChannelInfo.MultiKeyStatusList)
				}
			})
		}
	}
}

// Requests read a cached channel without a lock, and a concurrent map write
// aborts the process, so a status change publishes a changed copy: a channel a
// request already holds keeps its key statuses and status.
func TestStatusChangeKeepsChannelsRequestsHold(t *testing.T) {
	setupChannelStatusTest(t)
	common.MemoryCacheEnabled = true
	multi := Channel{Name: "held-multi", Key: "key-a\nkey-b", Status: common.ChannelStatusEnabled, Models: "held-model", Group: "default",
		ChannelInfo: ChannelInfo{IsMultiKey: true, MultiKeySize: 2, MultiKeyMode: constant.MultiKeyModePolling,
			MultiKeyStatusList: map[int]int{1: common.ChannelStatusAutoDisabled}}}
	single := Channel{Name: "held-single", Key: "key-a", Status: common.ChannelStatusEnabled, Models: "held-model", Group: "default"}
	require.NoError(t, multi.Insert())
	require.NoError(t, single.Insert())
	InitChannelCache()

	heldMulti, err := CacheGetChannel(multi.Id)
	require.NoError(t, err)
	heldSingle, err := CacheGetChannel(single.Id)
	require.NoError(t, err)

	require.True(t, UpdateChannelStatus(multi.Id, "key-a", common.ChannelStatusAutoDisabled, "provider rejected key"))
	require.True(t, UpdateChannelStatus(single.Id, "key-a", common.ChannelStatusAutoDisabled, "provider rejected key"))

	assert.Equal(t, map[int]int{1: common.ChannelStatusAutoDisabled}, heldMulti.ChannelInfo.MultiKeyStatusList)
	assert.Empty(t, heldMulti.ChannelInfo.MultiKeyDisabledReason)
	assert.Equal(t, common.ChannelStatusEnabled, heldMulti.Status)
	assert.Equal(t, common.ChannelStatusEnabled, heldSingle.Status)

	cachedMulti, err := CacheGetChannel(multi.Id)
	require.NoError(t, err)
	assert.Equal(t, map[int]int{0: common.ChannelStatusAutoDisabled, 1: common.ChannelStatusAutoDisabled}, cachedMulti.ChannelInfo.MultiKeyStatusList)
	assert.Equal(t, "provider rejected key", cachedMulti.ChannelInfo.MultiKeyDisabledReason[0])
	assert.Equal(t, common.ChannelStatusAutoDisabled, cachedMulti.Status)
	cachedSingle, err := CacheGetChannel(single.Id)
	require.NoError(t, err)
	assert.Equal(t, common.ChannelStatusAutoDisabled, cachedSingle.Status)
	selected, err := GetRandomSatisfiedChannel("default", "held-model", 0, nil)
	require.NoError(t, err)
	assert.Nil(t, selected)
}

// A channel sync whose database read fails keeps the cached channels: an empty
// cache would route no request and would report every channel as deleted, which
// task polling answers by failing and refunding the channel's pending tasks.
func TestInitChannelCacheKeepsChannelsWhenDatabaseReadFails(t *testing.T) {
	setupChannelStatusTest(t)
	common.MemoryCacheEnabled = true
	channel := Channel{Name: t.Name(), Key: "key-a", Status: common.ChannelStatusEnabled, Models: "sync-model", Group: "default"}
	require.NoError(t, channel.Insert())
	InitChannelCache()

	broken, err := gorm.Open(sqlite.Open(filepath.Join(t.TempDir(), "closed.db")), &gorm.Config{})
	require.NoError(t, err)
	brokenSQL, err := broken.DB()
	require.NoError(t, err)
	require.NoError(t, brokenSQL.Close())
	healthy := DB
	DB = broken
	InitChannelCache()
	DB = healthy

	cached, err := CacheGetChannel(channel.Id)
	require.NoError(t, err)
	assert.Equal(t, channel.Id, cached.Id)
	selected, err := GetRandomSatisfiedChannel("default", "sync-model", 0, nil)
	require.NoError(t, err)
	require.NotNil(t, selected)
	assert.Equal(t, channel.Id, selected.Id)
}

// A status set by hand reaches every node at once through the channels topic.
// An automatic change, made for the key a request or a channel test used, is
// left to the periodic channel sync and bumps nothing.
func TestUpdateChannelStatusBumpsChannelsOnlyForChangesByHand(t *testing.T) {
	for _, cacheEnabled := range []bool{false, true} {
		t.Run(fmt.Sprintf("cache=%t", cacheEnabled), func(t *testing.T) {
			setupChannelStatusTest(t)
			common.MemoryCacheEnabled = cacheEnabled
			revision := func() int64 { return channelsRevision(t) }
			single := Channel{Name: "status-single", Key: "key-a", Status: common.ChannelStatusEnabled, Models: "status-model", Group: "default"}
			multi := Channel{Name: "status-multi", Key: "key-a\nkey-b", Status: common.ChannelStatusEnabled, Models: "status-model", Group: "default",
				ChannelInfo: ChannelInfo{IsMultiKey: true, MultiKeySize: 2, MultiKeyMode: constant.MultiKeyModePolling}}
			require.NoError(t, single.Insert())
			require.NoError(t, multi.Insert())
			InitChannelCache()

			for _, step := range []struct {
				name     string
				id       int
				usingKey string
				status   int
				bump     bool
			}{
				{name: "a request disables a key", id: multi.Id, usingKey: "key-a", status: common.ChannelStatusAutoDisabled},
				{name: "a request disables a single-key channel", id: single.Id, usingKey: "key-a", status: common.ChannelStatusAutoDisabled},
				{name: "a test re-enables the channel", id: single.Id, usingKey: "key-a", status: common.ChannelStatusEnabled},
				{name: "an admin disables a channel", id: single.Id, status: common.ChannelStatusManuallyDisabled, bump: true},
				{name: "an admin disables it again", id: single.Id, status: common.ChannelStatusManuallyDisabled},
				{name: "an admin enables a channel", id: single.Id, status: common.ChannelStatusEnabled, bump: true},
				{name: "an admin disables a multi-key channel", id: multi.Id, status: common.ChannelStatusManuallyDisabled, bump: true},
			} {
				before := revision()
				changed := UpdateChannelStatus(step.id, step.usingKey, step.status, step.name)
				assert.Equal(t, step.bump || step.usingKey != "", changed, step.name)
				assert.Equal(t, step.bump, before != revision(), step.name)
			}
		})
	}
}

// The master runs a plugin's scheduled hook when a key is disabled
// automatically, so a follower's automatic disable of such a key bumps the
// channels topic; the master's own, or one for a plugin without the hook,
// does not.
func TestAutoDisableOfAScheduledPluginKeyBumpsChannelsOnFollowers(t *testing.T) {
	setupChannelStatusTest(t)
	master := common.IsMasterNode
	t.Cleanup(func() { common.IsMasterNode = master })
	for key, hooks := range map[string]string{
		"status-scheduled": `export function scheduled() { return {next: 3600}; }`,
		"status-plain":     "",
	} {
		_, err := jsplugin.DefaultRegistry.Register(`export const meta = {apiVersion: 1, key: "`+key+`", name: "Status", version: "1.0.0", author: {name: "Test"}, relay: [{incoming_path: "/v1/chat/completions", upstream_path: "/chat"}]};`+hooks, jsplugin.Options{})
		require.NoError(t, err)
		t.Cleanup(func() { require.NoError(t, jsplugin.DefaultRegistry.Unregister(key)) })
	}
	revision := func() int64 { return channelsRevision(t) }

	for _, tc := range []struct {
		plugin string
		master bool
		bump   bool
	}{
		{plugin: "status-scheduled", bump: true},
		{plugin: "status-scheduled", master: true},
		{plugin: "status-plain"},
	} {
		t.Run(fmt.Sprintf("%s/master=%t", tc.plugin, tc.master), func(t *testing.T) {
			common.IsMasterNode = tc.master
			channel := Channel{Type: constant.ChannelTypeTaskPlugin, Name: t.Name(), Key: "key-a", Status: common.ChannelStatusEnabled, Models: "status-model", Group: "default"}
			channel.SetSetting(dto.ChannelSettings{TaskPluginKey: tc.plugin})
			require.NoError(t, channel.Insert())

			before := revision()
			require.True(t, UpdateChannelStatus(channel.Id, "key-a", common.ChannelStatusAutoDisabled, "quota"))
			assert.Equal(t, tc.bump, before != revision())
		})
	}
}

// The cache reads channels and abilities in separate queries, so a channel can
// name a group whose last ability another node deleted in between (the channel
// was deleted or moved to another group). The periodic sync must not panic on
// it: that would stop the whole process. The group is not routable, as the
// abilities read says.
func TestInitChannelCacheSkipsGroupsWithoutAbilities(t *testing.T) {
	setupChannelStatusTest(t)
	common.MemoryCacheEnabled = true
	t.Cleanup(InitChannelCache)
	routed := Channel{Name: "routed", Key: "key-a", Status: common.ChannelStatusEnabled, Models: "cache-model", Group: "default"}
	require.NoError(t, routed.Insert())
	// Written without abilities, as the channels read sees it mid-delete.
	orphan := Channel{Name: "orphan", Key: "key-b", Status: common.ChannelStatusEnabled, Models: "cache-model", Group: "default,orphan-group"}
	require.NoError(t, DB.Create(&orphan).Error)

	require.NotPanics(t, InitChannelCache)

	selected, err := GetRandomSatisfiedChannel("orphan-group", "cache-model", 0, nil)
	require.NoError(t, err)
	assert.Nil(t, selected)
	selected, err = GetRandomSatisfiedChannel("default", "cache-model", 0, nil)
	require.NoError(t, err)
	require.NotNil(t, selected)
}

// Abilities left behind by deleting disabled channels would come back to life
// when their tag is enabled, listing the deleted channel's models as available.
func TestDeleteDisabledChannelRemovesAbilitiesDatabaseMatrix(t *testing.T) {
	for _, dialect := range []string{"sqlite", "mysql", "postgres"} {
		t.Run(dialect, func(t *testing.T) {
			var driver gorm.Dialector
			switch dialect {
			case "sqlite":
				driver = sqlite.Open(filepath.Join(t.TempDir(), "channel-delete.db"))
			case "mysql":
				dsn := os.Getenv("TEST_MYSQL_DSN")
				if dsn == "" {
					t.Skip("TEST_MYSQL_DSN is not configured")
				}
				driver = mysql.Open(dsn)
			case "postgres":
				dsn := os.Getenv("TEST_POSTGRES_DSN")
				if dsn == "" {
					t.Skip("TEST_POSTGRES_DSN is not configured")
				}
				driver = postgres.Open(dsn)
			}
			db, err := gorm.Open(driver, &gorm.Config{NamingStrategy: schema.NamingStrategy{TablePrefix: "channel_delete_test_"}})
			require.NoError(t, err)
			sqlDB, err := db.DB()
			require.NoError(t, err)
			previousDB, previousType := DB, common.MainDatabaseType()
			DB = db
			common.SetMainDatabaseType(common.DatabaseType(dialect))
			initCol()
			t.Cleanup(func() {
				DB = previousDB
				common.SetMainDatabaseType(previousType)
				initCol()
				assert.NoError(t, db.Migrator().DropTable(&Ability{}, &Channel{}, &SystemTask{}))
				assert.NoError(t, sqlDB.Close())
			})
			require.NoError(t, db.AutoMigrate(&Channel{}, &Ability{}, &SystemTask{}))

			tag := "delete-tag"
			priority, weight := int64(0), uint(1)
			disabled := Channel{Name: "disabled", Status: common.ChannelStatusEnabled, Models: "gone-model", Group: "default", Tag: &tag, Priority: &priority, Weight: &weight}
			kept := Channel{Name: "kept", Status: common.ChannelStatusEnabled, Models: "kept-model", Group: "default", Priority: &priority, Weight: &weight}
			for _, channel := range []*Channel{&disabled, &kept} {
				require.NoError(t, db.Create(channel).Error)
				require.NoError(t, channel.AddAbilities(db))
			}
			require.NoError(t, DisableChannelByTag(tag))

			deleted, err := DeleteDisabledChannel()
			require.NoError(t, err)
			assert.EqualValues(t, 1, deleted)
			var orphans int64
			require.NoError(t, db.Model(&Ability{}).Where("channel_id = ?", disabled.Id).Count(&orphans).Error)
			assert.Zero(t, orphans)

			require.NoError(t, EnableChannelByTag(tag))
			var enabledModels []string
			require.NoError(t, db.Model(&Ability{}).Where("enabled = ?", true).Distinct("model").Pluck("model", &enabledModels).Error)
			assert.ElementsMatch(t, []string{"kept-model"}, enabledModels)
		})
	}
}

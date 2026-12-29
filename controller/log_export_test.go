package controller

import (
	"context"
	"fmt"
	"math"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/SuperMind/supermind/common"
	"github.com/SuperMind/supermind/model"
	"github.com/SuperMind/supermind/relaykit/dto"
	"github.com/SuperMind/supermind/relaykit/types"
	"github.com/SuperMind/supermind/service"
	"github.com/SuperMind/supermind/setting/operation_setting"

	"github.com/alicebob/miniredis/v2"
	"github.com/gin-gonic/gin"
	"github.com/go-redis/redis/v8"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
)

// callLogHandler runs a log handler as the given user and returns the JSON
// lines of the response.
func callLogHandler(t *testing.T, handler gin.HandlerFunc, userId int, role int, query string) []map[string]any {
	t.Helper()
	recorder := httptest.NewRecorder()
	ctx, _ := gin.CreateTestContext(recorder)
	ctx.Request = httptest.NewRequest(http.MethodGet, "/api/log?"+query, nil)
	ctx.Set("id", userId)
	ctx.Set("role", role)
	handler(ctx)
	var lines []map[string]any
	for line := range strings.SplitSeq(strings.TrimSpace(recorder.Body.String()), "\n") {
		var value map[string]any
		require.NoError(t, common.UnmarshalJsonStr(line, &value))
		lines = append(lines, value)
	}
	return lines
}

func exportedRequestIds(lines []map[string]any) []any {
	ids := make([]any, 0, len(lines))
	for _, line := range lines[:len(lines)-1] {
		ids = append(ids, line["request_id"])
	}
	return ids
}

// seedExportLogs stores logs of two users: three in the last hour and one
// from 400 days ago.
func seedExportLogs(t *testing.T, mainDB *gorm.DB, logDB *gorm.DB, now int64) {
	t.Helper()
	require.NoError(t, mainDB.Create(&model.Channel{Id: 9, Name: "primary"}).Error)
	logs := []model.Log{
		{UserId: 1, Username: "alice", CreatedAt: now - 3600, Type: model.LogTypeConsume, ModelName: "gpt-a", ChannelId: 9, Quota: 10, RequestId: "a-1", Other: `{"admin_info":{"use_channel":["9"]}}`},
		{UserId: 2, Username: "bob", CreatedAt: now - 1800, Type: model.LogTypeConsume, ModelName: "gpt-b", ChannelId: 9, Quota: 20, RequestId: "b-1"},
		{UserId: 1, Username: "alice", CreatedAt: now - 60, Type: model.LogTypeError, ModelName: "gpt-a", RequestId: "a-2"},
		{UserId: 1, Username: "alice", CreatedAt: now - 400*24*3600, Type: model.LogTypeConsume, ModelName: "gpt-a", RequestId: "a-old"},
	}
	for i := range logs {
		require.NoError(t, logDB.Create(&logs[i]).Error)
	}
}

func useLogExportDatabases(t *testing.T, mainDB *gorm.DB, logDB *gorm.DB, mainType common.DatabaseType, logType common.DatabaseType) {
	t.Helper()
	previousDB, previousLogDB := model.DB, model.LOG_DB
	previousMain, previousLog := common.MainDatabaseType(), common.LogDatabaseType()
	previousRedis, previousMemory := common.RedisEnabled, common.MemoryCacheEnabled
	model.DB, model.LOG_DB = mainDB, logDB
	common.SetDatabaseTypes(mainType, logType)
	common.RedisEnabled, common.MemoryCacheEnabled = false, false
	t.Cleanup(func() {
		model.DB, model.LOG_DB = previousDB, previousLogDB
		common.SetDatabaseTypes(previousMain, previousLog)
		common.RedisEnabled, common.MemoryCacheEnabled = previousRedis, previousMemory
	})
}

func TestLogExportDatabaseMatrix(t *testing.T) {
	gin.SetMode(gin.TestMode)
	previousMaster := common.IsMasterNode
	common.IsMasterNode = true
	t.Cleanup(func() { common.IsMasterNode = previousMaster })
	for _, tc := range []struct {
		kind, env string
		typ       common.DatabaseType
	}{
		{"sqlite", "", common.DatabaseTypeSQLite},
		{"mysql", "AUDIT_MYSQL_DSN", common.DatabaseTypeMySQL},
		{"postgres", "AUDIT_POSTGRES_DSN", common.DatabaseTypePostgreSQL},
		{"clickhouse", "AUDIT_CLICKHOUSE_DSN", common.DatabaseTypeClickHouse},
	} {
		t.Run(tc.kind, func(t *testing.T) {
			dsn := os.Getenv(tc.env)
			if tc.env != "" && dsn == "" {
				t.Skip(tc.env + " is not configured")
			}
			db, isolatedDSN := newAuditTestDatabase(t, tc.kind, dsn)
			mainDB, mainType := db, tc.typ
			if tc.kind == "clickhouse" {
				mainDB, _ = newAuditTestDatabase(t, "sqlite", "")
				mainType = common.DatabaseTypeSQLite
			}
			useLogExportDatabases(t, mainDB, db, mainType, tc.typ)
			require.NoError(t, mainDB.AutoMigrate(&model.Channel{}))
			if tc.kind == "clickhouse" {
				t.Setenv("LOG_SQL_DSN", isolatedDSN)
				require.NoError(t, model.InitLogDB())
			} else {
				require.NoError(t, db.AutoMigrate(&model.Log{}))
			}
			versionSQL := "SELECT version()"
			if tc.kind == "sqlite" {
				versionSQL = "SELECT sqlite_version()"
			}
			var version string
			require.NoError(t, model.LOG_DB.Raw(versionSQL).Scan(&version).Error)
			t.Logf("log database: %s %s", tc.kind, version)
			now := time.Now().Unix()
			seedExportLogs(t, mainDB, model.LOG_DB, now)
			query := fmt.Sprintf("start_timestamp=%d&end_timestamp=%d", now-2*24*3600, now+3600)

			// A malformed ID must not widen a channel-specific read to all channels.
			for _, handler := range []gin.HandlerFunc{GetAllLogs, GetLogsStat, GetLogsSelfStat, ExportAllLogs} {
				for _, invalid := range []string{
					"12x", "1.5", "-1", "9223372036854775808",
					"0&channel=9", "&channel=9", "9&channel=7",
				} {
					rejected := callLogHandler(t, handler, 3, common.RoleAdminUser, query+"&channel="+invalid)
					require.Len(t, rejected, 1)
					assert.Equal(t, false, rejected[0]["success"])
					assert.Equal(t, "Invalid channel ID", rejected[0]["message"])
				}
				malformed := callLogHandler(t, handler, 3, common.RoleAdminUser, query+"&channel=9%")
				require.Len(t, malformed, 1)
				assert.Equal(t, false, malformed[0]["success"])
				assert.Equal(t, "Invalid parameters", malformed[0]["message"])
			}
			restricted := callLogHandler(t, ExportAllLogs, 3, common.RoleAdminUser, query+"&channel=9")
			require.Len(t, restricted, 3)
			assert.Equal(t, []any{"b-1", "a-1"}, exportedRequestIds(restricted))
			legacy := callLogHandler(t, ExportAllLogs, 3, common.RoleAdminUser, query+"&channel=0")
			require.Len(t, legacy, 4)
			assert.Equal(t, []any{"a-2", "b-1", "a-1"}, exportedRequestIds(legacy))

			listed := callLogHandler(t, GetUserLogs, 1, common.RoleCommonUser, query)[0]
			require.Equal(t, true, listed["success"])
			assert.EqualValues(t, 2, listed["data"].(map[string]any)["total"])
			listed = callLogHandler(t, GetAllLogs, 3, common.RoleAdminUser, query+"&username=alice")[0]
			require.Equal(t, true, listed["success"])
			assert.EqualValues(t, 2, listed["data"].(map[string]any)["total"])

			own := callLogHandler(t, ExportUserLogs, 1, common.RoleCommonUser, query)
			require.Len(t, own, 3)
			assert.Equal(t, []any{"a-2", "a-1"}, exportedRequestIds(own))
			assert.Equal(t, map[string]any{"success": true, "message": "", "data": map[string]any{"count": float64(2)}}, own[2])
			assert.Equal(t, float64(1), own[0]["id"], "user exports carry list positions, not row ids")
			assert.Empty(t, own[1]["channel_name"])
			assert.NotContains(t, own[1]["other"], "admin_info")

			all := callLogHandler(t, ExportAllLogs, 3, common.RoleAdminUser, query+"&model_name=gpt-%25")
			require.Len(t, all, 4)
			assert.Equal(t, []any{"a-2", "b-1", "a-1"}, exportedRequestIds(all))
			assert.Equal(t, "primary", all[2]["channel_name"])
			assert.Contains(t, all[2]["other"], "admin_info")
			assert.Equal(t, true, all[3]["success"])

			// A request ID can appear on multiple accounts. Each total must
			// use the caller's scope, even when a username is supplied.
			for _, log := range []model.Log{
				{UserId: 1, Username: "alice", CreatedAt: now, Type: model.LogTypeConsume, ChannelId: 9, RequestId: "shared", UpstreamRequestId: "up-a", Quota: 3, PromptTokens: 7, CompletionTokens: 2},
				{UserId: 2, Username: "bob", CreatedAt: now, Type: model.LogTypeConsume, ChannelId: 10, RequestId: "shared", UpstreamRequestId: "up-b", Quota: 4, PromptTokens: 8, CompletionTokens: 3},
				{UserId: 1, Username: "alice", CreatedAt: now, Type: model.LogTypeConsume, RequestId: "other", Quota: 5, PromptTokens: 6},
				{UserId: 1, Username: "alice", CreatedAt: now, Type: model.LogTypeError, RequestId: "shared", PromptTokens: 5},
			} {
				require.NoError(t, model.LOG_DB.Create(&log).Error)
			}
			for _, test := range []struct {
				handler gin.HandlerFunc
				role    int
				filter  string
				want    model.Stat
			}{
				{GetLogsSelfStat, common.RoleCommonUser, "request_id=shared&username=bob", model.Stat{Quota: 3, Rpm: 1, Tpm: 9}},
				{GetLogsSelfStat, common.RoleCommonUser, "request_id=shared&channel=10&username=bob", model.Stat{}},
				{GetLogsSelfStat, common.RoleAdminUser, "request_id=shared&upstream_request_id=up-b", model.Stat{}},
				{GetLogsSelfStat, common.RoleCommonUser, "request_id=missing", model.Stat{}},
				{GetLogsSelfStat, common.RoleCommonUser, "request_id=a-1", model.Stat{Quota: 10}},
				{GetLogsStat, common.RoleAdminUser, "request_id=shared", model.Stat{Quota: 7, Rpm: 2, Tpm: 20}},
				{GetLogsStat, common.RoleAdminUser, "request_id=shared&username=bob", model.Stat{Quota: 4, Rpm: 1, Tpm: 11}},
				{GetLogsStat, common.RoleAdminUser, "upstream_request_id=up-a", model.Stat{Quota: 3, Rpm: 1, Tpm: 9}},
				{GetLogsStat, common.RoleAdminUser, "request_id=missing", model.Stat{}},
			} {
				result := callLogHandler(t, test.handler, 1, test.role, query+"&"+test.filter)[0]
				assert.Equal(t, map[string]any{
					"success": true,
					"message": "",
					"data": map[string]any{
						"quota": float64(test.want.Quota),
						"rpm":   float64(test.want.Rpm),
						"tpm":   float64(test.want.Tpm),
					},
				}, result, test.filter)
			}
		})
	}
}

func TestLogAffinityStatsKeepExactRuleNames(t *testing.T) {
	policy, err := model.BuildRequestPolicy(map[string]string{
		"channel_affinity_setting.enabled":             "true",
		"channel_affinity_setting.default_ttl_seconds": "60",
		"channel_affinity_setting.rules": `[
			{"name":"chat","model_regex":["^one$"],"key_sources":[{"type":"request_header","key":"X-Session"}],"include_rule_name":true},
			{"name":"chat ","model_regex":["^two$"],"key_sources":[{"type":"request_header","key":"X-Session"}],"include_rule_name":true}
		]`,
	})
	require.NoError(t, err)
	session := common.GetUUID()
	var fingerprint string
	for i, modelName := range []string{"one", "two"} {
		ctx, _ := gin.CreateTestContext(httptest.NewRecorder())
		ctx.Request = httptest.NewRequest(http.MethodPost, "/v1/responses", nil)
		ctx.Request.Header.Set("X-Session", session)
		service.RequestPolicy(ctx).ChannelRoutingPolicy = policy.ChannelRoutingPolicy
		service.GetPreferredChannelByAffinity(ctx, modelName, "default")
		stats, ok := service.GetChannelAffinityStatsContext(ctx)
		require.True(t, ok)
		fingerprint = stats.KeyFingerprint
		usage := &dto.Usage{PromptTokens: 10, PromptTokensDetails: dto.InputTokenDetails{CachedTokens: i}}
		service.ObserveChannelAffinityUsageCacheByRelayFormat(ctx, usage, types.RelayFormatOpenAI)
	}

	for i, name := range []string{"chat", "chat "} {
		query := "rule_name=" + url.QueryEscape(name) + "&using_group=default&key_fp=" + fingerprint
		result := callLogHandler(t, GetChannelAffinityUsageCacheStats, 1, common.RoleAdminUser, query)[0]
		require.Equal(t, true, result["success"])
		stats, ok := result["data"].(map[string]any)
		require.True(t, ok)
		assert.Equal(t, name, stats["rule_name"])
		assert.EqualValues(t, 1, stats["total"])
		assert.EqualValues(t, i, stats["hit"])
	}
}

func TestLogExportRules(t *testing.T) {
	gin.SetMode(gin.TestMode)
	db, _ := newAuditTestDatabase(t, "sqlite", "")
	useLogExportDatabases(t, db, db, common.DatabaseTypeSQLite, common.DatabaseTypeSQLite)
	require.NoError(t, db.AutoMigrate(&model.Channel{}, &model.Log{}, &model.QuotaData{}))
	now := time.Now().Unix()
	seedExportLogs(t, db, db, now)
	logSetting := operation_setting.GetLogSetting()
	previousSetting := *logSetting
	t.Cleanup(func() { *logSetting = previousSetting })
	recent := fmt.Sprintf("start_timestamp=%d&end_timestamp=%d", now-2*24*3600, now)
	tooLong := fmt.Sprintf("start_timestamp=%d&end_timestamp=%d", now-366*24*3600, now)

	t.Run("time range", func(t *testing.T) {
		rejected := callLogHandler(t, ExportAllLogs, 3, common.RoleAdminUser, tooLong)
		require.Len(t, rejected, 1)
		assert.Equal(t, false, rejected[0]["success"])
		assert.Equal(t, "The time range cannot exceed {{days}} days", rejected[0]["message_key"])
		assert.Equal(t, map[string]any{"days": float64(365)}, rejected[0]["message_params"])

		assert.Equal(t, false, callLogHandler(t, GetUserLogs, 1, common.RoleCommonUser, tooLong)[0]["success"])
		assert.Equal(t, false, callLogHandler(t, GetLogsSelfStat, 1, common.RoleCommonUser, tooLong)[0]["success"])
		assert.Equal(t, true, callLogHandler(t, GetUserLogs, 3, common.RoleAdminUser, tooLong)[0]["success"], "administrators search their own logs without a limit")

		// The dashboard follows the same range instead of its old one-month limit.
		fortyDays := fmt.Sprintf("start_timestamp=%d&end_timestamp=%d", now-40*24*3600, now)
		for _, handler := range []gin.HandlerFunc{GetUserQuotaDates, GetUserFlowQuotaDates} {
			assert.Equal(t, "The time range cannot exceed {{days}} days", callLogHandler(t, handler, 1, common.RoleCommonUser, tooLong)[0]["message_key"])
			assert.Equal(t, true, callLogHandler(t, handler, 1, common.RoleCommonUser, fortyDays)[0]["success"])
		}

		// Without a start, a user's search reaches back the whole range.
		listed := callLogHandler(t, GetUserLogs, 1, common.RoleCommonUser, "")[0]
		assert.Equal(t, true, listed["success"])
		assert.EqualValues(t, 2, listed["data"].(map[string]any)["total"])

		logSetting.MaxRangeDays = 400
		assert.Equal(t, true, callLogHandler(t, GetUserLogs, 1, common.RoleCommonUser, tooLong)[0]["success"])
		logSetting.MaxRangeDays = previousSetting.MaxRangeDays
	})

	t.Run("self stat counts only the caller's logs", func(t *testing.T) {
		// A username is user-chosen and may hold LIKE wildcards; it must not widen the scope.
		for _, username := range []string{"%", "bob", "alice"} {
			recorder := httptest.NewRecorder()
			ctx, _ := gin.CreateTestContext(recorder)
			ctx.Request = httptest.NewRequest(http.MethodGet, "/api/log/self/stat?"+recent, nil)
			ctx.Set("id", 1)
			ctx.Set("role", common.RoleCommonUser)
			ctx.Set("username", username)
			GetLogsSelfStat(ctx)
			var result struct {
				Success bool
				Data    struct{ Quota int }
			}
			require.NoError(t, common.Unmarshal(recorder.Body.Bytes(), &result))
			require.True(t, result.Success, recorder.Body.String())
			assert.Equal(t, 10, result.Data.Quota, "username %q", username)
		}
	})

	t.Run("user export switch", func(t *testing.T) {
		logSetting.UserExportEnabled = false
		t.Cleanup(func() { logSetting.UserExportEnabled = previousSetting.UserExportEnabled })
		disabled := callLogHandler(t, ExportUserLogs, 1, common.RoleCommonUser, recent)
		require.Len(t, disabled, 1)
		assert.Equal(t, "Log export is disabled", disabled[0]["message_key"])
		assert.Equal(t, true, callLogHandler(t, ExportUserLogs, 3, common.RoleAdminUser, recent)[0]["success"], "administrators export their own logs even when users cannot")
	})

	t.Run("one export per user", func(t *testing.T) {
		release, ok, err := service.AcquireLogExportLock(1)
		require.NoError(t, err)
		require.True(t, ok)
		busy := callLogHandler(t, ExportUserLogs, 1, common.RoleCommonUser, recent)
		require.Len(t, busy, 1)
		assert.Equal(t, "Another log export is running. Try again after it finishes.", busy[0]["message_key"])
		other := callLogHandler(t, ExportUserLogs, 2, common.RoleCommonUser, recent)
		assert.Equal(t, true, other[len(other)-1]["success"], "other users are not blocked")
		release()
		assert.Len(t, callLogHandler(t, ExportUserLogs, 1, common.RoleCommonUser, recent), 3)
	})
}

func TestAcquireLogExportLock(t *testing.T) {
	for _, useRedis := range []bool{false, true} {
		t.Run(fmt.Sprintf("redis=%v", useRedis), func(t *testing.T) {
			previousRedis, previousClient := common.RedisEnabled, common.RDB
			common.RedisEnabled = useRedis
			if useRedis {
				server := miniredis.RunT(t)
				common.RDB = redis.NewClient(&redis.Options{Addr: server.Addr()})
				require.NoError(t, common.RDB.Ping(context.Background()).Err())
			}
			t.Cleanup(func() { common.RedisEnabled, common.RDB = previousRedis, previousClient })

			release, ok, err := service.AcquireLogExportLock(1)
			require.NoError(t, err)
			require.True(t, ok)
			_, ok, err = service.AcquireLogExportLock(1)
			require.NoError(t, err)
			assert.False(t, ok, "a second export of the same user must wait")
			releaseOther, ok, err := service.AcquireLogExportLock(2)
			require.NoError(t, err)
			assert.True(t, ok)
			releaseOther()
			release()
			releaseAgain, ok, err := service.AcquireLogExportLock(1)
			require.NoError(t, err)
			assert.True(t, ok, "a finished export frees the user")
			releaseAgain()
		})
	}
}

// A list request cannot turn pagination off: GORM drops LIMIT for a negative page size, so the
// page size stays between 1 and 100 whatever the client sends.
func TestLogListPageSizeIsBounded(t *testing.T) {
	gin.SetMode(gin.TestMode)
	db, _ := newAuditTestDatabase(t, "sqlite", "")
	useLogExportDatabases(t, db, db, common.DatabaseTypeSQLite, common.DatabaseTypeSQLite)
	require.NoError(t, db.AutoMigrate(&model.Log{}))
	now := time.Now().Unix()
	for i := range 120 {
		require.NoError(t, db.Create(&model.Log{UserId: 1, Username: "alice", CreatedAt: now - int64(i), Type: model.LogTypeConsume, ModelName: "gpt-a"}).Error)
	}

	for _, tc := range []struct {
		query    string
		pageSize int
	}{
		{"page_size=-1", common.ItemsPerPage},
		{"page_size=-1&ps=-1&size=-1", common.ItemsPerPage},
		{"page_size=-1&ps=7", 7},
		{"page_size=1000", 100},
	} {
		listed := callLogHandler(t, GetUserLogs, 1, common.RoleCommonUser, tc.query)[0]
		require.Equal(t, true, listed["success"], tc.query)
		data := listed["data"].(map[string]any)
		assert.EqualValues(t, 120, data["total"], tc.query)
		assert.EqualValues(t, tc.pageSize, data["page_size"], tc.query)
		assert.Len(t, data["items"], tc.pageSize, tc.query)
	}

	// A page below 1 is the first page; a huge page is bounded instead of
	// overflowing the offset into a negative one, which GORM drops.
	for _, tc := range []struct {
		query string
		page  int
		items int
	}{
		{"p=-3&page_size=50", 1, 50},
		{"p=0&page_size=50", 1, 50},
		{"p=3&page_size=50", 3, 20},
		{"p=9223372036854775807&page_size=100", math.MaxInt32 / 100, 0},
	} {
		listed := callLogHandler(t, GetUserLogs, 1, common.RoleCommonUser, tc.query)[0]
		require.Equal(t, true, listed["success"], tc.query)
		data := listed["data"].(map[string]any)
		assert.EqualValues(t, tc.page, data["page"], tc.query)
		assert.Len(t, data["items"], tc.items, tc.query)
	}
}

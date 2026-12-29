package controller

import (
	"fmt"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"

	"github.com/SuperMind/supermind/common"
	"github.com/SuperMind/supermind/constant"
	"github.com/SuperMind/supermind/model"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
)

func setupChannelCreateTest(t *testing.T) int {
	t.Helper()
	previousDB, previousLogDB := model.DB, model.LOG_DB
	previousType, previousLogType := common.MainDatabaseType(), common.LogDatabaseType()
	previousMaster, previousCache, previousRedis, previousSQLite := common.IsMasterNode, common.MemoryCacheEnabled, common.RedisEnabled, common.SQLitePath
	t.Cleanup(func() {
		model.DB, model.LOG_DB = previousDB, previousLogDB
		common.SetDatabaseTypes(previousType, previousLogType)
		common.IsMasterNode, common.MemoryCacheEnabled, common.RedisEnabled, common.SQLitePath = previousMaster, previousCache, previousRedis, previousSQLite
	})
	t.Setenv("SQL_DSN", os.Getenv("TEST_CHANNEL_SQL_DSN"))
	t.Setenv("LOG_SQL_DSN", "")
	common.IsMasterNode, common.MemoryCacheEnabled, common.RedisEnabled = false, false, false
	common.SQLitePath = filepath.Join(t.TempDir(), "channel.db")
	require.NoError(t, model.InitDB())
	database := model.DB
	sqlDB, err := database.DB()
	require.NoError(t, err)
	t.Cleanup(func() { require.NoError(t, sqlDB.Close()) })
	model.LOG_DB = database
	common.SetLogDatabaseType(common.MainDatabaseType())
	require.NoError(t, database.AutoMigrate(&model.Channel{}, &model.Ability{}, &model.User{}, &model.Log{}, &model.AuditLog{}))
	// TEST_CHANNEL_SQL_DSN names an isolated database shared by the tests of a run: start each
	// test without the channels earlier tests left, as a fresh SQLite file does.
	for _, table := range []any{&model.Ability{}, &model.Channel{}} {
		require.NoError(t, database.Session(&gorm.Session{AllowGlobalUpdate: true}).Unscoped().Delete(table).Error)
	}
	root := &model.User{Username: "channel-create-review-root", Role: common.RoleRootUser, Status: common.UserStatusEnabled}
	require.NoError(t, database.Create(root).Error)
	t.Cleanup(func() { require.NoError(t, database.Unscoped().Delete(root).Error) })
	versionQuery := "SELECT VERSION()"
	if common.UsingMainDatabase(common.DatabaseTypeSQLite) {
		versionQuery = "SELECT sqlite_version()"
	}
	var version string
	require.NoError(t, database.Raw(versionQuery).Scan(&version).Error)
	t.Logf("database=%s version=%s", common.MainDatabaseType(), version)
	return root.Id
}

func TestAddChannelImmediatelyRoutableWithCache(t *testing.T) {
	rootID := setupChannelCreateTest(t)
	require.NoError(t, model.DB.AutoMigrate(&model.SystemTask{}))
	common.MemoryCacheEnabled = true
	model.InitChannelCache()

	response := postAddChannel(t, rootID, common.RoleRootUser,
		`{"mode":"single","channel":{"type":1,"name":"instant-route","key":"test-only","models":"instant-model","group":"default"}}`)
	require.Equal(t, http.StatusOK, response.Code)
	var result struct {
		Success bool `json:"success"`
		Data    struct {
			ID int `json:"id"`
		} `json:"data"`
	}
	require.NoError(t, common.Unmarshal(response.Body.Bytes(), &result))
	require.True(t, result.Success, response.Body.String())
	require.Positive(t, result.Data.ID)
	t.Cleanup(func() {
		_, err := model.BatchDeleteChannels([]int{result.Data.ID})
		require.NoError(t, err)
		model.InitChannelCache()
	})
	channel, err := model.GetRandomSatisfiedChannel("default", "instant-model", 0, nil)
	require.NoError(t, err)
	require.NotNil(t, channel)
	assert.Equal(t, result.Data.ID, channel.Id)
}

func TestAddChannelReturnsCreatedIDs(t *testing.T) {
	rootID := setupChannelCreateTest(t)
	const firstKey, secondKey = "sk-create-id-first", "sk-create-id-second"
	const vertexArray = `["", {"project_id":"one"}, " \n ", " {\"project_id\":\"two\"} ", {"project_id":"one"}, null, 42]`
	vertexKeys := []string{`{"project_id":"one"}`, `{"project_id":"two"}`, `{"project_id":"one"}`, "null", "42"}
	const vertexSingle = `{
  "project_id": "single",
  "type": "service_account"
}`
	batchKeys := make([]string, 51)
	batchIndices := make([]int, len(batchKeys))
	for i := range batchKeys {
		batchKeys[i] = fmt.Sprintf("sk-create-id-%02d", i)
		batchIndices[i] = i + 1
	}
	for _, tc := range []struct {
		name             string
		mode             string
		key              string
		channelType      int
		settings         string
		wantKeys         []string
		wantInputIndices []int
	}{
		{name: "single", mode: "single", key: firstKey, wantKeys: []string{firstKey}, wantInputIndices: []int{0}},
		{name: "batch duplicate keys", mode: "batch", key: "\n" + firstKey + "\n\n" + firstKey + "\n" + secondKey, wantKeys: []string{firstKey, firstKey, secondKey}, wantInputIndices: []int{1, 3, 4}},
		{name: "batch one channel", mode: "batch", key: firstKey + "\n", wantKeys: []string{firstKey}, wantInputIndices: []int{0}},
		{name: "batch preserves whitespace", mode: "batch", key: "\n \n" + firstKey, wantKeys: []string{" ", firstKey}, wantInputIndices: []int{1, 2}},
		{name: "multi to single", mode: "multi_to_single", key: "\n " + firstKey + " \n\n" + secondKey + "\n", wantKeys: []string{firstKey + "\n" + secondKey}, wantInputIndices: []int{1, 3}},
		{name: "multi preserves trimmed blank", mode: "multi_to_single", key: firstKey + "\n \n" + secondKey, wantKeys: []string{firstKey + "\n\n" + secondKey}, wantInputIndices: []int{0, 1, 2}},
		{name: "multi whitespace only", mode: "multi_to_single", key: " ", wantKeys: []string{}, wantInputIndices: []int{}},
		{name: "multiple chunks", mode: "batch", key: "\n" + strings.Join(batchKeys, "\n"), wantKeys: batchKeys, wantInputIndices: batchIndices},
		{name: "empty batch", mode: "batch", key: "\n", wantKeys: []string{}, wantInputIndices: []int{}},
		{name: "vertex array", mode: "batch", key: vertexArray, channelType: constant.ChannelTypeVertexAi, wantKeys: vertexKeys, wantInputIndices: []int{1, 3, 4, 5, 6}},
		{name: "vertex multi", mode: "multi_to_single", key: vertexArray, channelType: constant.ChannelTypeVertexAi, wantKeys: []string{strings.Join(vertexKeys, "\n")}, wantInputIndices: []int{1, 3, 4, 5, 6}},
		{name: "single multiline json", mode: "single", key: vertexSingle, channelType: constant.ChannelTypeVertexAi, wantKeys: []string{vertexSingle}, wantInputIndices: []int{0}},
		{name: "vertex api key batch", mode: "batch", key: "\n" + firstKey + "\n\n" + secondKey, channelType: constant.ChannelTypeVertexAi, settings: `{"vertex_key_type":"api_key"}`, wantKeys: []string{firstKey, secondKey}, wantInputIndices: []int{1, 3}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			name := "created-id-" + tc.name
			existing := &model.Channel{Name: name, Type: 1, Key: firstKey, Models: "test-model", Group: "default"}
			require.NoError(t, existing.Insert())
			t.Cleanup(func() {
				var ids []int
				require.NoError(t, model.DB.Model(&model.Channel{}).Where("name = ?", name).Pluck("id", &ids).Error)
				_, err := model.BatchDeleteChannels(ids)
				require.NoError(t, err)
			})
			channel := &model.Channel{Name: name, Type: tc.channelType, Key: tc.key, Models: "test-model", Group: "default", OtherSettings: tc.settings}
			if channel.Type == 0 {
				channel.Type = constant.ChannelTypeOpenAI
			}
			if channel.Type == constant.ChannelTypeVertexAi {
				channel.Other = `{"default":"us-central1"}`
			}
			request, err := common.Marshal(AddChannelRequest{Mode: tc.mode, Channel: channel})
			require.NoError(t, err)
			response := postAddChannel(t, rootID, common.RoleRootUser, string(request))
			require.Equal(t, http.StatusOK, response.Code)
			var result struct {
				Success bool   `json:"success"`
				Message string `json:"message"`
				Data    struct {
					ID      *int  `json:"id"`
					IDs     []int `json:"ids"`
					Results []struct {
						InputIndex int `json:"input_index"`
						ChannelID  int `json:"channel_id"`
					} `json:"results"`
				} `json:"data"`
			}
			require.NoError(t, common.Unmarshal(response.Body.Bytes(), &result))
			require.True(t, result.Success, response.Body.String())
			assert.Empty(t, result.Message)
			require.NotNil(t, result.Data.IDs, "empty creations must return an array, not null")
			require.Len(t, result.Data.IDs, len(tc.wantKeys))
			assert.NotContains(t, result.Data.IDs, existing.Id)
			var created []model.Channel
			require.NoError(t, model.DB.Where("name = ? AND id <> ?", name, existing.Id).Order("id").Find(&created).Error)
			require.Len(t, created, len(tc.wantKeys))
			for i, channel := range created {
				assert.Positive(t, result.Data.IDs[i])
				assert.Equal(t, channel.Id, result.Data.IDs[i])
				assert.Equal(t, tc.wantKeys[i], channel.Key)
				assert.Equal(t, tc.mode == "multi_to_single", channel.ChannelInfo.IsMultiKey)
			}
			require.NotNil(t, result.Data.Results, "empty creations must return an empty results array")
			require.Len(t, result.Data.Results, len(tc.wantInputIndices))
			results := make([]map[string]int, 0, len(tc.wantInputIndices))
			for i, inputIndex := range tc.wantInputIndices {
				channelIndex := i
				if tc.mode == "multi_to_single" {
					channelIndex = 0
				}
				assert.Equal(t, inputIndex, result.Data.Results[i].InputIndex)
				assert.Equal(t, created[channelIndex].Id, result.Data.Results[i].ChannelID)
				results = append(results, map[string]int{"input_index": inputIndex, "channel_id": created[channelIndex].Id})
			}
			if tc.mode == "multi_to_single" && len(created) == 1 {
				assert.Equal(t, len(tc.wantInputIndices), created[0].ChannelInfo.MultiKeySize)
			}
			data := map[string]any{"ids": result.Data.IDs, "results": results}
			if len(created) == 1 {
				require.NotNil(t, result.Data.ID)
				assert.Equal(t, created[0].Id, *result.Data.ID)
				data["id"] = created[0].Id
			} else {
				assert.Nil(t, result.Data.ID)
			}
			expected, err := common.Marshal(map[string]any{"success": true, "message": "", "data": data})
			require.NoError(t, err)
			assert.JSONEq(t, string(expected), response.Body.String(), "the response must contain only IDs, not channel credentials")
		})
	}
}

func TestAddChannelInvalidVertexBatchDoesNotReturnResults(t *testing.T) {
	rootID := setupChannelCreateTest(t)
	for _, mode := range []string{"batch", "multi_to_single"} {
		for _, key := range []string{"[]", `["", "  "]`, "[{"} {
			t.Run(mode+"/"+key, func(t *testing.T) {
				request, err := common.Marshal(AddChannelRequest{Mode: mode, Channel: &model.Channel{
					Name: "invalid-vertex-array", Type: constant.ChannelTypeVertexAi, Key: key,
					Models: "test-model", Group: "default", Other: `{"default":"us-central1"}`,
				}})
				require.NoError(t, err)
				response := postAddChannel(t, rootID, common.RoleRootUser, string(request))
				assert.Equal(t, http.StatusOK, response.Code)
				var result map[string]any
				require.NoError(t, common.Unmarshal(response.Body.Bytes(), &result))
				assert.Equal(t, false, result["success"])
				assert.NotEmpty(t, result["message"])
				assert.NotContains(t, result, "data")
				var count int64
				require.NoError(t, model.DB.Model(&model.Channel{}).Where("name = ?", "invalid-vertex-array").Count(&count).Error)
				assert.Zero(t, count)
			})
		}
	}
}

func TestAddChannelRollbackDoesNotReturnIDs(t *testing.T) {
	rootID := setupChannelCreateTest(t)
	// Force a real database error in the second chunk, after the first 50 rows
	// received IDs. This constraint exists only in the isolated test database.
	column := `"key"`
	if common.UsingMainDatabase(common.DatabaseTypeMySQL) {
		column = "`key`(191)"
	}
	const indexName = "channel_create_test_unique_key"
	require.NoError(t, model.DB.Exec("CREATE UNIQUE INDEX "+indexName+" ON channels ("+column+")").Error)
	t.Cleanup(func() { require.NoError(t, model.DB.Migrator().DropIndex(&model.Channel{}, indexName)) })
	keys := make([]string, 51)
	for i := range keys[:50] {
		keys[i] = fmt.Sprintf("sk-create-rollback-%02d", i)
	}
	keys[50] = keys[0]
	request, err := common.Marshal(AddChannelRequest{Mode: "batch", Channel: &model.Channel{
		Name: "created-id-rollback", Type: 1, Key: strings.Join(keys, "\n"), Models: "test-model", Group: "default",
	}})
	require.NoError(t, err)
	response := postAddChannel(t, rootID, common.RoleRootUser, string(request))
	assert.Equal(t, http.StatusOK, response.Code)
	var result map[string]any
	require.NoError(t, common.Unmarshal(response.Body.Bytes(), &result))
	assert.Equal(t, false, result["success"])
	assert.NotEmpty(t, result["message"])
	assert.NotContains(t, result, "data")
	var channels, abilities int64
	require.NoError(t, model.DB.Model(&model.Channel{}).Where("name = ?", "created-id-rollback").Count(&channels).Error)
	require.NoError(t, model.DB.Model(&model.Ability{}).Count(&abilities).Error)
	assert.Zero(t, channels)
	assert.Zero(t, abilities)
}

func TestAddChannelPanicRollsBackWithoutSuccess(t *testing.T) {
	rootID := setupChannelCreateTest(t)
	database := model.DB
	channelCreates := 0
	const callback = "test:channel-create-panic"
	require.NoError(t, database.Callback().Create().Before("gorm:create").Register(callback, func(tx *gorm.DB) {
		if tx.Statement.Table == "channels" {
			channelCreates++
			if channelCreates == 2 {
				panic("second channel chunk failed")
			}
		}
	}))
	t.Cleanup(func() { require.NoError(t, database.Callback().Create().Remove(callback)) })
	keys := make([]string, 51)
	for i := range keys {
		keys[i] = fmt.Sprintf("sk-create-panic-%02d", i)
	}
	request, err := common.Marshal(AddChannelRequest{Mode: "batch", Channel: &model.Channel{
		Name: "created-id-panic", Type: 1, Key: strings.Join(keys, "\n"), Models: "test-model", Group: "default",
	}})
	require.NoError(t, err)
	require.PanicsWithValue(t, "second channel chunk failed", func() {
		postAddChannel(t, rootID, common.RoleRootUser, string(request))
	}, "a rolled-back transaction must not reach the success response")
	assert.Equal(t, 2, channelCreates)
	var channels, abilities int64
	require.NoError(t, database.Model(&model.Channel{}).Where("name = ?", "created-id-panic").Count(&channels).Error)
	require.NoError(t, database.Model(&model.Ability{}).Count(&abilities).Error)
	assert.Zero(t, channels)
	assert.Zero(t, abilities)
}

// Channel search paginates in memory: the page size must be bounded like every other list, and a
// huge page must give an empty page instead of an overflowed, negative slice index.
func TestSearchChannelsPageSizeIsBounded(t *testing.T) {
	setupChannelCreateTest(t)
	const channels = 150
	for i := range channels {
		baseURL := "https://upstream.example"
		require.NoError(t, model.DB.Create(&model.Channel{Type: constant.ChannelTypeOpenAI, Key: fmt.Sprintf("sk-search-%d", i), Status: common.ChannelStatusEnabled,
			Name: fmt.Sprintf("search-%d", i), Models: "m", Group: "default", BaseURL: &baseURL}).Error)
	}
	for _, tc := range []struct {
		query string
		items int
	}{
		{"page_size=100000", 100},
		{"p=2&page_size=100000", channels - 100},
		{"p=3&page_size=4611686018427387904", 0},
		{"p=9223372036854775807&page_size=100", 0},
	} {
		response, body := callChannelAPI(t, SearchChannels, http.MethodGet, "/api/channel/search?"+tc.query, "")
		require.True(t, response.Success, body)
		var data struct {
			Items []common.RawMessage `json:"items"`
			Total int                 `json:"total"`
		}
		require.NoError(t, common.Unmarshal(response.Data, &data), tc.query)
		assert.Equal(t, channels, data.Total, tc.query)
		assert.Len(t, data.Items, tc.items, tc.query)
	}
}

func TestAddChannelSeparatesBatchNamesAndBoundsText(t *testing.T) {
	rootID := setupChannelCreateTest(t)
	require.NoError(t, model.DB.AutoMigrate(&model.SystemTask{}))
	name := strings.Repeat("я", 119)
	// The third suffix hits the eight-byte limit inside a multibyte character.
	base := model.Channel{Name: name, Type: constant.ChannelTypeOpenAI, Key: "firstkey-input\nnext-key-input\nexampleПоле-теста", Models: "test-model", Group: "default"}
	for _, channel := range []model.Channel{
		{Name: name + "x", Key: base.Key},
		{Name: "short", Key: base.Key, Remark: common.GetPointer(strings.Repeat("🚀", 256))},
		{Name: "short", Key: base.Key, Tag: common.GetPointer(strings.Repeat("x", 65))},
	} {
		channel.Type, channel.Models, channel.Group = base.Type, base.Models, base.Group
		input, err := common.Marshal(AddChannelRequest{Mode: "batch", Channel: &channel, BatchAddSetKeyPrefix2Name: true})
		require.NoError(t, err)
		response := postAddChannel(t, rootID, common.RoleRootUser, string(input))
		assert.False(t, decodeAPIResponse(t, response).Success)
	}
	input, err := common.Marshal(AddChannelRequest{Mode: "batch", Channel: &base, BatchAddSetKeyPrefix2Name: true})
	require.NoError(t, err)
	response := postAddChannel(t, rootID, common.RoleRootUser, string(input))
	require.True(t, decodeAPIResponse(t, response).Success)
	var names []string
	require.NoError(t, model.DB.Model(&model.Channel{}).Where("models = ?", "test-model").Order("id").Pluck("name", &names).Error)
	assert.Equal(t, []string{name + " firstkey", name + " next-key", name + " example"}, names)

	// A terminal newline does not create another channel or require a suffix.
	base.Name = strings.Repeat("я", 128)
	base.Key = "\nonly-key-input\n"
	input, err = common.Marshal(AddChannelRequest{Mode: "batch", Channel: &base, BatchAddSetKeyPrefix2Name: true})
	require.NoError(t, err)
	response = postAddChannel(t, rootID, common.RoleRootUser, string(input))
	result := decodeAPIResponse(t, response)
	require.True(t, result.Success)
	var output struct {
		Results []struct {
			InputIndex int `json:"input_index"`
			ChannelID  int `json:"channel_id"`
		} `json:"results"`
	}
	require.NoError(t, common.Unmarshal(result.Data, &output))
	require.Len(t, output.Results, 1)
	assert.Equal(t, 1, output.Results[0].InputIndex)
	var single model.Channel
	require.NoError(t, model.DB.First(&single, output.Results[0].ChannelID).Error)
	assert.Equal(t, base.Name, single.Name)
}

func TestChannelModelMappingChanges(t *testing.T) {
	setupChannelCreateTest(t)
	require.NoError(t, model.DB.AutoMigrate(&model.SystemTask{}))
	created, _ := callChannelAPI(t, AddChannel, http.MethodPost, "/api/channel",
		`{"mode":"single","channel":{"type":1,"name":"invalid","key":"fixture-only","models":"alpha","group":"default","model_mapping":"[]"}}`)
	assert.False(t, created.Success)

	// A legacy value must not prevent a rename or an explicit repair.
	legacy := "[]"
	channel := model.Channel{Name: "original", Type: constant.ChannelTypeOpenAI, Key: "fixture-only", Models: "alpha",
		Status: common.ChannelStatusEnabled, Group: "default", ModelMapping: &legacy}
	require.NoError(t, channel.Insert())
	// Another administrator repairs the mapping between the rename's initial
	// read and the write. Use the same connection to make the order deterministic.
	const repair = `{"alpha":"fixed"}`
	const callback = "test:repair_mapping"
	var repaired atomic.Bool
	require.NoError(t, model.DB.Callback().Query().After("gorm:query").Register(callback, func(db *gorm.DB) {
		read, ok := db.Statement.Dest.(*model.Channel)
		if !ok || read.Id != channel.Id || !repaired.CompareAndSwap(false, true) {
			return
		}
		require.NoError(t, db.Session(&gorm.Session{NewDB: true}).Model(&model.Channel{}).
			Where("id = ?", channel.Id).Update("model_mapping", repair).Error)
	}))
	t.Cleanup(func() { _ = model.DB.Callback().Query().Remove(callback) })
	for _, tc := range []struct {
		name, mapping, wantName, wantMapping string
		success                              bool
	}{
		{"renamed", legacy, "renamed", repair, true},
		{"invalid", `{"alpha":3}`, "renamed", repair, false},
		{"updated", `{"alpha":"new"}`, "updated", `{"alpha":"new"}`, true},
	} {
		body, err := common.Marshal(map[string]any{
			"id": channel.Id, "type": channel.Type, "models": channel.Models, "group": channel.Group,
			"name": tc.name, "model_mapping": tc.mapping,
		})
		require.NoError(t, err)
		result, _ := callChannelAPI(t, UpdateChannel, http.MethodPut, "/api/channel", string(body))
		require.True(t, repaired.Load())
		assert.Equal(t, tc.success, result.Success, tc.name)
		stored, err := model.GetChannelById(channel.Id, false)
		require.NoError(t, err)
		assert.Equal(t, tc.wantName, stored.Name)
		assert.Equal(t, tc.wantMapping, stored.GetModelMapping())
	}

	// Choosing more models leaves their existing redirects to the server.
	body, err := common.Marshal(map[string]any{
		"id": channel.Id, "type": channel.Type, "group": channel.Group,
		"name": "updated", "models": "alpha,beta",
	})
	require.NoError(t, err)
	result, _ := callChannelAPI(t, UpdateChannel, http.MethodPut, "/api/channel", string(body))
	require.True(t, result.Success)
	stored, err := model.GetChannelById(channel.Id, false)
	require.NoError(t, err)
	assert.Equal(t, "alpha,beta", stored.Models)
	assert.Equal(t, `{"alpha":"new"}`, stored.GetModelMapping())
}

func TestEditTagChannelsValidatesMappingBeforeWriting(t *testing.T) {
	setupChannelCreateTest(t)
	require.NoError(t, model.DB.AutoMigrate(&model.SystemTask{}))
	tag := "mapping"
	initial := []string{`{"m":"first"}`, `{"m":"second"}`}
	for i := range initial {
		channel := model.Channel{
			Name: fmt.Sprintf("route-%d", i), Type: constant.ChannelTypeOpenAI,
			Tag: &tag, Status: common.ChannelStatusEnabled, Models: "m", Group: "default",
			ModelMapping: &initial[i],
		}
		require.NoError(t, channel.Insert())
	}
	for _, invalid := range []string{" ", "[]", "null", `{"m":1}`, `{"m":null}`, `{" ":"x"}`, `{"m":" "}`} {
		body, err := common.Marshal(map[string]string{"tag": tag, "new_tag": "moved", "model_mapping": invalid})
		require.NoError(t, err)
		result, _ := callChannelAPI(t, EditTagChannels, http.MethodPut, "/api/channel/tag", string(body))
		assert.False(t, result.Success, "mapping %q", invalid)
	}
	for _, tc := range []struct {
		payload string
		want    []string
	}{
		{`{"tag":"mapping","priority":2}`, initial},
		{`{"tag":"mapping","model_mapping":null}`, initial},
		{`{"tag":"mapping","model_mapping":""}`, []string{"", ""}},
		{`{"tag":"mapping","model_mapping":"{\"m\":\"new\"}"}`, []string{`{"m":"new"}`, `{"m":"new"}`}},
		{`{"tag":"mapping","model_mapping":"{}"}`, []string{"{}", "{}"}},
	} {
		result, _ := callChannelAPI(t, EditTagChannels, http.MethodPut, "/api/channel/tag", tc.payload)
		require.True(t, result.Success, tc.payload)
		var got []string
		require.NoError(t, model.DB.Model(&model.Channel{}).Where("tag = ?", tag).Order("id").Pluck("model_mapping", &got).Error)
		require.Equal(t, tc.want, got)
	}
}

func TestChannelCopyAndTagLimits(t *testing.T) {
	setupChannelCreateTest(t)
	require.NoError(t, model.DB.AutoMigrate(&model.SystemTask{}))
	tag := strings.Repeat("x", 65)
	channel := model.Channel{Name: "Original", Tag: &tag, Status: common.ChannelStatusEnabled, Type: constant.ChannelTypeOpenAI, Key: "dummy-for-test-only", Models: "alpha,beta", Group: "default"}
	require.NoError(t, channel.Insert())
	response, _ := callChannelAPI(t, CopyChannel, http.MethodPost, "/api/channel/copy", "", idParam(channel.Id))
	assert.False(t, response.Success, "copying an old overlong label must not create another")
	var count int64
	require.NoError(t, model.DB.Model(&model.Channel{}).Count(&count).Error)
	assert.Equal(t, int64(1), count)
	// Tags in rows created before input normalization may have outer spaces.
	// They must not block editing unrelated fields or exempt another long tag.
	spaced := " " + tag
	require.NoError(t, model.DB.Model(&model.Channel{}).Where("id = ?", channel.Id).Update("tag", spaced).Error)
	update := func(submitted string) bool {
		payload, err := common.Marshal(map[string]any{
			"id": channel.Id, "name": "Edited", "type": channel.Type,
			"models": channel.Models, "group": channel.Group, "tag": submitted,
		})
		require.NoError(t, err)
		result, _ := callChannelAPI(t, UpdateChannel, http.MethodPut, "/api/channel", string(payload))
		return result.Success
	}
	assert.False(t, update(spaced+"x"))
	require.True(t, update(spaced))
	edited, err := model.GetChannelById(channel.Id, false)
	require.NoError(t, err)
	assert.Equal(t, "Edited", edited.Name)
	assert.Equal(t, tag, edited.GetTag())
	edit := func(newTag string) bool {
		body, err := common.Marshal(map[string]string{"tag": tag, "new_tag": newTag})
		require.NoError(t, err)
		result, _ := callChannelAPI(t, EditTagChannels, http.MethodPut, "/api/channel/tag", string(body))
		return result.Success
	}
	assert.False(t, edit(strings.Repeat("🚀", 65)))
	require.True(t, edit(""))
	stored, err := model.GetChannelById(channel.Id, false)
	require.NoError(t, err)
	assert.Empty(t, stored.GetTag())
	assert.Equal(t, channel.Group, stored.Group)
	assert.Equal(t, channel.Models, stored.Models)
	var abilities []model.Ability
	require.NoError(t, model.DB.Where("channel_id = ?", channel.Id).Find(&abilities).Error)
	require.Len(t, abilities, 2)
	for _, ability := range abilities {
		assert.Empty(t, ability.Tag)
	}
}

package service

import (
	"fmt"
	"maps"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/SuperMind/supermind/common"
	"github.com/SuperMind/supermind/constant"
	"github.com/SuperMind/supermind/dto"
	"github.com/SuperMind/supermind/model"
	"github.com/SuperMind/supermind/setting"
	"github.com/SuperMind/supermind/setting/ratio_setting"
	"github.com/gin-gonic/gin"
	"github.com/glebarez/sqlite"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
)

func setupChannelSelectAutoGroupsTest(t *testing.T) *gorm.DB {
	t.Helper()

	originalDB := model.DB
	originalMemoryCacheEnabled := common.MemoryCacheEnabled
	originalAutoGroups := setting.AutoGroups2JsonString()
	originalUsableGroups := setting.UserUsableGroups2JSONString()
	originalGroupRatios := ratio_setting.GroupRatio2JSONString()
	originalMaxTokenAutoGroups := setting.GetMaxTokenAutoGroups()

	dsn := fmt.Sprintf("file:%s?mode=memory&cache=shared", strings.ReplaceAll(t.Name(), "/", "_"))
	db, err := gorm.Open(sqlite.Open(dsn), &gorm.Config{})
	require.NoError(t, err)
	require.NoError(t, db.AutoMigrate(&model.Channel{}, &model.Ability{}))
	model.DB = db
	common.MemoryCacheEnabled = true

	require.NoError(t, setting.UpdateAutoGroupsByJsonString(`[]`))
	require.NoError(t, setting.UpdateUserUsableGroupsByJSONString(`{"default":"Default","vip":"VIP"}`))
	require.NoError(t, ratio_setting.UpdateGroupRatioByJSONString(`{"default":1,"vip":2}`))
	require.NoError(t, setting.UpdateMaxTokenAutoGroups("2"))

	t.Cleanup(func() {
		model.DB = originalDB
		common.MemoryCacheEnabled = originalMemoryCacheEnabled
		require.NoError(t, setting.UpdateAutoGroupsByJsonString(originalAutoGroups))
		require.NoError(t, setting.UpdateUserUsableGroupsByJSONString(originalUsableGroups))
		require.NoError(t, ratio_setting.UpdateGroupRatioByJSONString(originalGroupRatios))
		require.NoError(t, setting.UpdateMaxTokenAutoGroups(fmt.Sprintf("%d", originalMaxTokenAutoGroups)))

		if originalMemoryCacheEnabled && originalDB != nil &&
			originalDB.Migrator().HasTable(&model.Channel{}) && originalDB.Migrator().HasTable(&model.Ability{}) {
			model.InitChannelCache()
		}
		sqlDB, err := db.DB()
		if err == nil {
			require.NoError(t, sqlDB.Close())
		}
	})

	return db
}

func createChannelSelectAutoGroupsChannel(t *testing.T, db *gorm.DB, id int, group, modelName string) {
	t.Helper()
	priority := int64(0)
	weight := uint(100)
	require.NoError(t, db.Create(&model.Channel{
		Id:       id,
		Type:     constant.ChannelTypeOpenAI,
		Key:      fmt.Sprintf("key-%d", id),
		Status:   common.ChannelStatusEnabled,
		Name:     fmt.Sprintf("channel-%d", id),
		Weight:   &weight,
		Models:   modelName,
		Group:    group,
		Priority: &priority,
	}).Error)
	require.NoError(t, db.Create(&model.Ability{
		Group:     group,
		Model:     modelName,
		ChannelId: id,
		Enabled:   true,
		Priority:  &priority,
		Weight:    weight,
	}).Error)
}

func TestCacheGetRandomSatisfiedChannelUsesTokenAutoGroupsWhenGlobalAutoIsEmpty(t *testing.T) {
	db := setupChannelSelectAutoGroupsTest(t)
	const modelName = "auto-groups-runtime-model"
	createChannelSelectAutoGroupsChannel(t, db, 2101, "vip", modelName)
	createChannelSelectAutoGroupsChannel(t, db, 2102, "default", modelName)
	model.InitChannelCache()

	gin.SetMode(gin.TestMode)
	ctx, _ := gin.CreateTestContext(httptest.NewRecorder())
	RequestPolicy(ctx).RetryTimes = 0
	common.SetContextKey(ctx, constant.ContextKeyUserGroup, "default")
	common.SetContextKey(ctx, constant.ContextKeyTokenAutoGroups, []string{"vip", "default"})
	common.SetContextKey(ctx, constant.ContextKeyTokenCrossGroupRetry, true)

	retry := 0
	param := &RetryParam{
		Ctx:         ctx,
		TokenGroup:  "auto",
		ModelName:   modelName,
		RequestPath: "/v1/chat/completions",
		Retry:       &retry,
	}

	first, selectedGroup, err := CacheGetRandomSatisfiedChannel(param)
	require.NoError(t, err)
	require.NotNil(t, first)
	assert.Equal(t, 2101, first.Id)
	assert.Equal(t, "vip", selectedGroup)
	assert.Equal(t, "vip", common.GetContextKeyString(ctx, constant.ContextKeyAutoGroup))
	assert.Empty(t, setting.GetAutoGroups(), "the selection must not depend on the global Auto list")

	param.IncreaseRetry()
	second, selectedGroup, err := CacheGetRandomSatisfiedChannel(param)
	require.NoError(t, err)
	require.NotNil(t, second)
	assert.Equal(t, 2102, second.Id)
	assert.Equal(t, "default", selectedGroup)
	assert.Equal(t, "default", common.GetContextKeyString(ctx, constant.ContextKeyAutoGroup))
}

func TestAutoGroupRetryBudgetDuringOptionReload(t *testing.T) {
	db := setupChannelSelectAutoGroupsTest(t)
	require.NoError(t, db.AutoMigrate(&model.Option{}))
	const modelName = "retry-reload"
	createChannelSelectAutoGroupsChannel(t, db, 2101, "vip", modelName)
	createChannelSelectAutoGroupsChannel(t, db, 2102, "default", modelName)
	model.InitChannelCache()

	previousOptions := common.OptionMap
	previous := model.CurrentRequestPolicy()
	common.OptionMap = maps.Clone(previous.Options)
	option := model.Option{Key: "RetryTimes", Value: "1"}
	groups := model.Option{Key: "AutoGroups", Value: `["vip","default"]`}
	t.Cleanup(func() {
		option.Value = previous.Options[option.Key]
		assert.NoError(t, db.Save(&option).Error)
		assert.NoError(t, model.LoadOptionsFromDatabase())
		common.OptionMap = previousOptions
	})
	require.NoError(t, db.Create(&[]model.Option{option, groups}).Error)
	require.NoError(t, model.LoadOptionsFromDatabase())
	newRequest := func() *RetryParam {
		ctx, _ := gin.CreateTestContext(httptest.NewRecorder())
		common.SetContextKey(ctx, constant.ContextKeyUserGroup, "default")
		common.SetContextKey(ctx, constant.ContextKeyTokenCrossGroupRetry, true)
		return &RetryParam{Ctx: ctx, TokenGroup: "auto", ModelName: modelName}
	}

	inFlight := newRequest()
	reloaded := make(chan error)
	go func() { reloaded <- model.LoadOptionsFromDatabase() }()
	_, group, err := CacheGetRandomSatisfiedChannel(inFlight)
	require.NoError(t, <-reloaded)
	require.NoError(t, err)
	require.Equal(t, "vip", group)
	inFlight.IncreaseRetry()

	// Change the inherited order while an earlier request is retrying.
	groups.Value = `["default","vip"]`
	require.NoError(t, db.Save(&groups).Error)
	option.Value = "2"
	require.NoError(t, db.Save(&option).Error)
	require.NoError(t, model.LoadOptionsFromDatabase())
	explicit := newRequest()
	common.SetContextKey(explicit.Ctx, constant.ContextKeyTokenAutoGroups, []string{"vip", "default"})
	for _, tc := range []struct {
		request *RetryParam
		groups  []string
	}{
		{inFlight, []string{"vip", "default"}},
		{newRequest(), []string{"default", "default", "default", "vip"}},
		{explicit, []string{"vip", "vip", "vip", "default"}},
	} {
		for _, want := range tc.groups {
			_, group, err := CacheGetRandomSatisfiedChannel(tc.request)
			require.NoError(t, err)
			assert.Equal(t, want, group)
			tc.request.IncreaseRetry()
		}
	}

	// Only the order is pinned. Revoked groups immediately stop being eligible.
	require.NoError(t, setting.UpdateUserUsableGroupsByJSONString(`{"default":"Default"}`))
	assert.Equal(t, []string{"default"}, GetRequestAutoGroups(inFlight.Ctx, "default"))
}

// A channel pinned by the task a request continues must offer the model in the
// group the request is billed in, as a selected channel must; only an
// administrator's token pin may force a channel outside it.
func TestSelectChannelForRequestKeepsOriginTaskPinInsideRequestGroup(t *testing.T) {
	db := setupChannelSelectAutoGroupsTest(t)
	const modelName = "origin-pin-group-model"
	createChannelSelectAutoGroupsChannel(t, db, 2201, "vip", modelName)
	createChannelSelectAutoGroupsChannel(t, db, 2202, "default", modelName)
	model.InitChannelCache()
	gin.SetMode(gin.TestMode)

	for _, tc := range []struct {
		name           string
		source         dto.ChannelPinSource
		channelID      int
		usingGroup     string
		tokenAuto      []string
		wantGroup      string
		wantAutoGroup  string
		wantRefused    bool
		wantStatusCode int
	}{
		{name: "origin channel in the request group", source: dto.PinSourceOriginTask, channelID: 2202, usingGroup: "default", wantGroup: "default"},
		{name: "origin channel only in another group", source: dto.PinSourceOriginTask, channelID: 2201, usingGroup: "default", wantRefused: true, wantStatusCode: 403},
		{name: "auto group that offers the origin channel", source: dto.PinSourceOriginTask, channelID: 2201, usingGroup: "auto", tokenAuto: []string{"default", "vip"}, wantGroup: "vip", wantAutoGroup: "vip"},
		{name: "auto groups that do not offer the origin channel", source: dto.PinSourceOriginTask, channelID: 2201, usingGroup: "auto", tokenAuto: []string{"default"}, wantRefused: true, wantStatusCode: 403},
		{name: "administrator token pin outside the group", source: dto.PinSourceToken, channelID: 2201, usingGroup: "default"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			ctx, _ := gin.CreateTestContext(httptest.NewRecorder())
			ctx.Request = httptest.NewRequest("POST", "/v1/videos", nil)
			common.SetContextKey(ctx, constant.ContextKeyUserGroup, "default")
			common.SetContextKey(ctx, constant.ContextKeyUsingGroup, tc.usingGroup)
			if tc.tokenAuto != nil {
				common.SetContextKey(ctx, constant.ContextKeyTokenAutoGroups, tc.tokenAuto)
			}
			GetChannelConstraints(ctx).AddPin(dto.ChannelPin{ChannelId: tc.channelID, Source: tc.source, RetryMode: dto.PinRetrySameChannel})
			retry := 0

			channel, group, selectErr := SelectChannelForRequest(ctx, modelName, &RetryParam{
				Ctx: ctx, TokenGroup: tc.usingGroup, ModelName: modelName, RequestPath: "/v1/videos", Retry: &retry,
			})

			if tc.wantRefused {
				require.NotNil(t, selectErr)
				assert.Equal(t, tc.wantStatusCode, selectErr.StatusCode)
				assert.Equal(t, "origin_task_channel_not_in_group", string(selectErr.Code))
				assert.Nil(t, channel)
				assert.Empty(t, common.GetContextKeyString(ctx, constant.ContextKeyAutoGroup))
				return
			}
			require.Nil(t, selectErr)
			require.NotNil(t, channel)
			assert.Equal(t, tc.channelID, channel.Id)
			assert.Equal(t, tc.wantGroup, group)
			assert.Equal(t, tc.wantAutoGroup, common.GetContextKeyString(ctx, constant.ContextKeyAutoGroup))
		})
	}
}

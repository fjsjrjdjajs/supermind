package controller

import (
	"bytes"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/SuperMind/supermind/common"
	"github.com/SuperMind/supermind/model"
	"github.com/SuperMind/supermind/pkg/jsplugin"
	"github.com/SuperMind/supermind/service/authz"
	"github.com/SuperMind/supermind/setting/billing_setting"
	"github.com/SuperMind/supermind/setting/config"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
)

func modelManagementDB(t *testing.T, kind, dsn string) *gorm.DB {
	t.Helper()
	_, isolatedDSN := newAuditTestDatabase(t, kind, dsn)
	previousDB, previousLogDB := model.DB, model.LOG_DB
	previousMain, previousLog := common.MainDatabaseType(), common.LogDatabaseType()
	previousMaster, previousSQLite := common.IsMasterNode, common.SQLitePath
	previousRedis, previousMemory := common.RedisEnabled, common.MemoryCacheEnabled
	previousOptions := common.OptionMap
	previousConfig := config.GlobalConfig.ExportAllConfigs()
	common.IsMasterNode = false
	common.RedisEnabled, common.MemoryCacheEnabled = false, false
	common.OptionMap = map[string]string{}
	if kind == "sqlite" {
		common.SQLitePath = isolatedDSN
		isolatedDSN = "local"
	}
	t.Setenv("SQL_DSN", isolatedDSN)
	t.Setenv("LOG_SQL_DSN", "")
	require.NoError(t, model.InitDB())
	database := model.DB
	model.LOG_DB = database
	require.NoError(t, database.AutoMigrate(&model.Model{}, &model.Vendor{}, &model.Channel{}, &model.ChannelCatalogSnapshot{}, &model.Ability{}, &model.Option{}, &model.User{}, &model.AuditLog{}, &model.SystemTask{}))
	_ = config.UpdateConfigFromMap(config.GlobalConfig.Get("billing_setting"), map[string]string{"billing_mode": "{}", "billing_expr": "{}", "plugin_billing_expr": "{}"})
	var version string
	query := "SELECT version()"
	if kind == "sqlite" {
		query = "SELECT sqlite_version()"
	}
	require.NoError(t, database.Raw(query).Scan(&version).Error)
	t.Logf("database version: %s", version)
	t.Cleanup(func() {
		_ = config.UpdateConfigFromMap(config.GlobalConfig.Get("billing_setting"), map[string]string{"billing_mode": previousConfig["billing_setting.billing_mode"], "billing_expr": previousConfig["billing_setting.billing_expr"], "plugin_billing_expr": previousConfig[billing_setting.PluginBillingExprOption]})
		common.OptionMap = previousOptions
		common.IsMasterNode, common.SQLitePath = previousMaster, previousSQLite
		common.RedisEnabled, common.MemoryCacheEnabled = previousRedis, previousMemory
		common.SetDatabaseTypes(previousMain, previousLog)
		connection, err := database.DB()
		if err == nil {
			require.NoError(t, connection.Close())
		}
		model.DB, model.LOG_DB = previousDB, previousLogDB
	})
	return database
}

func exprPricing(expression string) model.PricingValues {
	return model.PricingValues{"billing_setting.billing_mode": billing_setting.BillingModeTieredExpr, "billing_setting.billing_expr": expression}
}

func modelManagementRequest(t *testing.T, handler gin.HandlerFunc, method, path string, body any, output any) *httptest.ResponseRecorder {
	t.Helper()
	encoded, err := common.Marshal(body)
	require.NoError(t, err)
	recorder := httptest.NewRecorder()
	context, _ := gin.CreateTestContext(recorder)
	context.Request = httptest.NewRequest(method, path, bytes.NewReader(encoded))
	context.Set("role", common.RoleRootUser)
	handler(context)
	if output != nil {
		require.NoError(t, common.Unmarshal(recorder.Body.Bytes(), output), recorder.Body.String())
	}
	return recorder
}

func TestPrefillGroupTextDatabaseMatrix(t *testing.T) {
	for _, dialect := range []struct{ kind, env string }{{"sqlite", ""}, {"mysql", "TEST_MYSQL_DSN"}, {"postgres", "TEST_POSTGRES_DSN"}} {
		t.Run(dialect.kind, func(t *testing.T) {
			if dialect.env != "" && os.Getenv(dialect.env) == "" {
				t.Skip("set " + dialect.env + " to run this database")
			}
			db := modelManagementDB(t, dialect.kind, os.Getenv(dialect.env))
			require.NoError(t, db.AutoMigrate(&model.PrefillGroup{}))
			const path = "/api/prefill_group/"
			name, description := strings.Repeat("🚀", 64), strings.Repeat("я", 255)
			good := gin.H{"name": name, "description": description, "type": "model", "items": []string{"example"}}
			var created struct {
				Success bool
				Data    model.PrefillGroup
			}
			modelManagementRequest(t, CreatePrefillGroup, http.MethodPost, path, good, &created)
			require.True(t, created.Success)
			require.Positive(t, created.Data.Id)
			for _, bad := range []struct{ name, description string }{
				{"  ", ""}, {name + "x", ""}, {"different", description + "a"},
			} {
				body := gin.H{"type": "model", "name": bad.name, "description": bad.description, "items": []string{"example"}}
				var result struct{ Success bool }
				modelManagementRequest(t, CreatePrefillGroup, http.MethodPost, path, body, &result)
				assert.False(t, result.Success)
				body["id"] = created.Data.Id
				modelManagementRequest(t, UpdatePrefillGroup, http.MethodPut, path, body, &result)
				assert.False(t, result.Success)
			}
			var groups []model.PrefillGroup
			require.NoError(t, db.Find(&groups).Error)
			require.Len(t, groups, 1)
			assert.Equal(t, name, groups[0].Name)
			assert.Equal(t, description, groups[0].Description)

			// The old API stored whitespace verbatim. Editing only the items in
			// the web console must not rename the group to an existing neighbor.
			plain := model.PrefillGroup{Name: "Main", Type: "model"}
			spaced := model.PrefillGroup{Name: " Main", Description: " legacy ", Type: "model"}
			require.NoError(t, plain.Insert())
			require.NoError(t, spaced.Insert())
			body := gin.H{"id": spaced.Id, "type": "model", "name": spaced.Name, "description": spaced.Description, "items": []string{"new"}}
			var changed struct{ Success bool }
			modelManagementRequest(t, UpdatePrefillGroup, http.MethodPut, path, body, &changed)
			require.True(t, changed.Success)
			var preserved model.PrefillGroup
			require.NoError(t, db.First(&preserved, spaced.Id).Error)
			assert.Equal(t, spaced.Name, preserved.Name)
			assert.Equal(t, spaced.Description, preserved.Description)
			assert.JSONEq(t, `["new"]`, string(preserved.Items))
			assert.Equal(t, spaced.CreatedTime, preserved.CreatedTime)

			// A deliberate edit to remove the spaces must resolve conflicts
			// normally, then persist exactly what was accepted.
			body["name"], body["description"] = plain.Name, "legacy"
			modelManagementRequest(t, UpdatePrefillGroup, http.MethodPut, path, body, &changed)
			require.False(t, changed.Success)
			require.NoError(t, db.Model(&plain).Update("name", "Other").Error)
			modelManagementRequest(t, UpdatePrefillGroup, http.MethodPut, path, body, &changed)
			require.True(t, changed.Success)
			require.NoError(t, db.First(&preserved, spaced.Id).Error)
			assert.Equal(t, "Main", preserved.Name)
			assert.Equal(t, "legacy", preserved.Description)

			// A legacy name consisting entirely of spaces can be retained
			// while editing items, but cannot be assigned to another group.
			blank := model.PrefillGroup{Name: " ", Type: "model"}
			require.NoError(t, blank.Insert())
			body["id"], body["name"] = blank.Id, blank.Name
			modelManagementRequest(t, UpdatePrefillGroup, http.MethodPut, path, body, &changed)
			require.True(t, changed.Success)
			var edited model.PrefillGroup
			require.NoError(t, db.First(&edited, blank.Id).Error)
			assert.Equal(t, blank.Name, edited.Name)
			assert.JSONEq(t, `["new"]`, string(edited.Items))

			// SQLite previously accepted labels longer than the declared sizes.
			if dialect.kind == "sqlite" {
				legacy := name + "x"
				require.NoError(t, db.Model(&groups[0]).Update("name", legacy).Error)
				var result struct{ Success bool }
				good["id"], good["name"], good["items"] = created.Data.Id, legacy, []string{"new"}
				modelManagementRequest(t, UpdatePrefillGroup, http.MethodPut, path, good, &result)
				require.True(t, result.Success)
				var updated model.PrefillGroup
				require.NoError(t, db.First(&updated, created.Data.Id).Error)
				assert.Equal(t, legacy, updated.Name)
				assert.JSONEq(t, `["new"]`, string(updated.Items))
				assert.Equal(t, created.Data.CreatedTime, updated.CreatedTime)
			}
		})
	}
}

func TestModelManagementDatabaseMatrix(t *testing.T) {
	_, err := jsplugin.DefaultRegistry.Register(`
export const meta = {apiVersion: 1, key: "model-management-task", name: "Management task fixture", version: "1.0.0", author: {name: "Test"}, models: ["matrix-task"], fetchMode: "per_task", usageSchema: {seconds: {type: "number", unit: "second"}}};
export function buildSubmitRequest() { return {}; }
export function parseSubmitResponse() { return {}; }
export function buildQueryRequest() { return {}; }
export function parseTaskResult() { return {}; }
`, jsplugin.Options{})
	require.NoError(t, err)
	t.Cleanup(func() { _ = jsplugin.DefaultRegistry.Unregister("model-management-task") })
	for _, dialect := range []struct{ kind, env string }{{"sqlite", ""}, {"mysql", "TEST_MYSQL_DSN"}, {"postgres", "TEST_POSTGRES_DSN"}} {
		t.Run(dialect.kind, func(t *testing.T) {
			if dialect.env != "" && os.Getenv(dialect.env) == "" {
				t.Skip("set " + dialect.env + " to run this database")
			}
			db := modelManagementDB(t, dialect.kind, os.Getenv(dialect.env))

			t.Run("square_states_follow_catalog_policy", func(t *testing.T) {
				records := []model.Model{
					{ModelName: "square-visible", Status: 1},
					{ModelName: "square-hidden", Status: 0},
					{ModelName: "square-catalog", Status: 1},
					{ModelName: "square-hidden-catalog", Status: 0},
					{ModelName: "square-partial-", NameRule: model.NameRulePrefix, Status: 1},
					{ModelName: "square-partial-hidden", Status: 0},
					{ModelName: "square-hidden-", NameRule: model.NameRulePrefix, Status: 0},
					{ModelName: "square-hidden-override", Status: 1},
					{ModelName: "square-off-", NameRule: model.NameRulePrefix, Status: 0},
					{ModelName: "square-empty", NameRule: model.NameRulePrefix, Status: 1},
					{ModelName: "square-empty-hidden", NameRule: model.NameRulePrefix, Status: 0},
					{ModelName: "-ending", NameRule: model.NameRuleSuffix, Status: 1},
					{ModelName: "square-prefix-", NameRule: model.NameRulePrefix, Status: 0},
					{ModelName: "square-contains", NameRule: model.NameRuleContains, Status: 0},
				}
				ids := make([]int, 0, len(records))
				for i := range records {
					require.NoError(t, records[i].Insert())
					ids = append(ids, records[i].Id)
				}
				active := model.Channel{Name: "Square active", Type: 1, Key: "fixture", Group: "default", Status: common.ChannelStatusEnabled,
					Models: "square-visible,square-hidden,square-bare,square-partial-on,square-partial-hidden,square-hidden-child,square-hidden-override,square-prefix-ending,square-contains-ending"}
				inactive := model.Channel{Name: "Square inactive", Type: 1, Key: "fixture", Group: "default", Status: common.ChannelStatusManuallyDisabled,
					Models: "square-disabled,square-partial-off,square-off-child"}
				for _, channel := range []*model.Channel{&active, &inactive} {
					require.NoError(t, channel.Insert())
				}
				t.Cleanup(func() {
					require.NoError(t, db.Where("channel_id IN ?", []int{active.Id, inactive.Id}).Delete(&model.Ability{}).Error)
					require.NoError(t, db.Where("id IN ?", []int{active.Id, inactive.Id}).Delete(&model.Channel{}).Error)
					require.NoError(t, db.Unscoped().Where("id IN ?", ids).Delete(&model.Model{}).Error)
					model.RefreshPricing()
				})
				var response struct {
					Success bool
					Data    struct{ Items []model.Model }
				}
				modelManagementRequest(t, SearchModelsMeta, "GET", "/api/models/search?include_channel_models=true&keyword=square-&page_size=100", nil, &response)
				require.True(t, response.Success)
				byName := make(map[string]model.Model)
				for _, row := range response.Data.Items {
					byName[row.ModelName] = row
				}
				catalog := make(map[string]bool)
				model.RefreshPricing()
				for _, row := range model.GetPricing() {
					catalog[row.ModelName] = true
				}
				expected := map[string]model.ModelSquareState{
					"square-visible":         model.ModelSquareVisible,
					"square-hidden":          model.ModelSquareHidden,
					"square-catalog":         model.ModelSquareUnavailable,
					"square-hidden-catalog":  model.ModelSquareHidden,
					"square-bare":            model.ModelSquareVisible,
					"square-disabled":        model.ModelSquareUnavailable,
					"square-partial-":        model.ModelSquarePartial,
					"square-partial-hidden":  model.ModelSquareHidden,
					"square-partial-on":      model.ModelSquareVisible,
					"square-partial-off":     model.ModelSquareUnavailable,
					"square-hidden-":         model.ModelSquarePartial,
					"square-hidden-child":    model.ModelSquareHidden,
					"square-hidden-override": model.ModelSquareVisible,
					"square-off-":            model.ModelSquareHidden,
					"square-off-child":       model.ModelSquareHidden,
					"square-empty":           model.ModelSquareUnavailable,
					"square-empty-hidden":    model.ModelSquareHidden,
					"square-prefix-ending":   model.ModelSquareHidden,
					"square-contains-ending": model.ModelSquareVisible,
					"square-contains":        model.ModelSquareVisible,
					"square-prefix-":         model.ModelSquareHidden,
				}
				for name, state := range expected {
					row, exists := byName[name]
					require.True(t, exists, name)
					assert.Equal(t, state, row.SquareState, name)
					if row.NameRule == model.NameRuleExact {
						assert.Equal(t, state == model.ModelSquareVisible, catalog[name], name)
					}
				}
				assert.Zero(t, byName["square-bare"].Id)
				assert.Zero(t, byName["square-hidden-child"].Id)
				t.Run("filter_square_state_before_pagination", func(t *testing.T) {
					type filteredResponse struct {
						Success bool
						Data    struct {
							Items []model.Model
							Total int
						}
					}
					for _, state := range []model.ModelSquareState{model.ModelSquareVisible, model.ModelSquareUnavailable, model.ModelSquareHidden, model.ModelSquarePartial} {
						t.Run(string(state), func(t *testing.T) {
							expectedNames := []string{}
							for name, expectedState := range expected {
								if expectedState == state {
									expectedNames = append(expectedNames, name)
								}
							}
							actualNames := []string{}
							for page := 1; page <= (len(expectedNames)+1)/2; page++ {
								var result filteredResponse
								path := fmt.Sprintf("/api/models/search?include_channel_models=true&keyword=square-&square_state=%s&page_size=2&p=%d", state, page)
								modelManagementRequest(t, SearchModelsMeta, "GET", path, nil, &result)
								require.True(t, result.Success)
								assert.Equal(t, len(expectedNames), result.Data.Total)
								for _, row := range result.Data.Items {
									assert.Equal(t, state, row.SquareState)
									actualNames = append(actualNames, row.ModelName)
								}
							}
							assert.ElementsMatch(t, expectedNames, actualNames)
							var beyondLastPage filteredResponse
							modelManagementRequest(t, SearchModelsMeta, "GET", "/api/models/search?include_channel_models=true&keyword=square-&square_state="+string(state)+"&page_size=2&p=99", nil, &beyondLastPage)
							require.True(t, beyondLastPage.Success)
							assert.Equal(t, len(expectedNames), beyondLastPage.Data.Total)
							assert.Empty(t, beyondLastPage.Data.Items)
						})
					}
					for _, test := range []struct {
						name    string
						handler gin.HandlerFunc
						query   string
						names   []string
					}{
						{"list", GetAllModelsMeta, "?include_channel_models=true&square_state=visible", []string{"square-visible", "square-bare", "square-partial-on", "square-hidden-override", "square-contains-ending", "square-contains"}},
						{"metadata_only", SearchModelsMeta, "?keyword=square-&square_state=visible", []string{"square-visible", "square-hidden-override", "square-contains"}},
						{"keyword", SearchModelsMeta, "?include_channel_models=true&keyword=square-partial&square_state=hidden", []string{"square-partial-hidden"}},
						{"policy", SearchModelsMeta, "?include_channel_models=true&keyword=square-&square_state=partial&status=disabled", []string{"square-hidden-"}},
						{"vendor_and_sync", SearchModelsMeta, "?include_channel_models=true&keyword=square-&square_state=partial&vendor=0&sync_official=no", []string{"square-hidden-", "square-partial-"}},
						{"no_matches", SearchModelsMeta, "?include_channel_models=true&keyword=square-bare&square_state=hidden", []string{}},
					} {
						t.Run(test.name, func(t *testing.T) {
							var result filteredResponse
							modelManagementRequest(t, test.handler, "GET", "/api/models/"+test.query+"&page_size=100", nil, &result)
							require.True(t, result.Success)
							names := []string{}
							for _, row := range result.Data.Items {
								names = append(names, row.ModelName)
							}
							assert.Equal(t, len(test.names), result.Data.Total)
							assert.ElementsMatch(t, test.names, names)
						})
					}
					for _, handler := range []gin.HandlerFunc{GetAllModelsMeta, SearchModelsMeta} {
						var result filteredResponse
						recorder := modelManagementRequest(t, handler, "GET", "/api/models/?square_state=unknown", nil, &result)
						assert.Equal(t, http.StatusBadRequest, recorder.Code)
						assert.False(t, result.Success)
					}
					recorder := modelManagementRequest(t, SearchModelsMeta, "GET", "/api/models/search?square_state=visible&p=-1", nil, nil)
					assert.Equal(t, http.StatusBadRequest, recorder.Code)
					// A negative page size gets the default page, as on every other list endpoint.
					var negativePageSize struct {
						Success bool
						Data    struct {
							PageSize int `json:"page_size"`
						}
					}
					modelManagementRequest(t, SearchModelsMeta, "GET", "/api/models/search?square_state=visible&page_size=-1", nil, &negativePageSize)
					require.True(t, negativePageSize.Success)
					assert.Equal(t, common.ItemsPerPage, negativePageSize.Data.PageSize)
					var oversizedPage filteredResponse
					modelManagementRequest(t, SearchModelsMeta, "GET", "/api/models/search?square_state=visible&keyword=square-&p="+strconv.Itoa(int(^uint(0)>>1)), nil, &oversizedPage)
					require.True(t, oversizedPage.Success)
					assert.Equal(t, 3, oversizedPage.Data.Total)
					assert.Empty(t, oversizedPage.Data.Items)
				})
				var detail struct {
					Success bool
					Data    model.Model
				}
				modelManagementRequest(t, func(c *gin.Context) {
					c.Params = gin.Params{{Key: "id", Value: strconv.Itoa(records[4].Id)}}
					GetModelMeta(c)
				}, "GET", "/api/models/"+strconv.Itoa(records[4].Id), nil, &detail)
				require.True(t, detail.Success)
				assert.Equal(t, model.ModelSquarePartial, detail.Data.SquareState)
			})
			t.Run("channel_model_listing", func(t *testing.T) {
				exact := model.Model{ModelName: "listing-exact", Status: 1, SyncOfficial: 1}
				catalog := model.Model{ModelName: "listing-catalog", Status: 1}
				rule := model.Model{ModelName: "listing-rule-", NameRule: model.NameRulePrefix, Status: 1}
				for _, item := range []*model.Model{&exact, &catalog, &rule} {
					require.NoError(t, item.Insert())
				}
				active := model.Channel{Name: "Listing active", Type: 1, Key: "fixture", Models: "listing-exact, listing-new,listing-rule-child,listing-new, ,", Group: "default", Status: common.ChannelStatusEnabled}
				inactive := model.Channel{Name: "Listing inactive", Type: 1, Key: "fixture", Models: "listing-new,listing-disabled", Group: "default", Status: common.ChannelStatusManuallyDisabled}
				for _, channel := range []*model.Channel{&active, &inactive} {
					require.NoError(t, channel.Insert())
				}
				t.Cleanup(func() {
					require.NoError(t, db.Where("channel_id IN ?", []int{active.Id, inactive.Id}).Delete(&model.Ability{}).Error)
					require.NoError(t, db.Where("id IN ?", []int{active.Id, inactive.Id}).Delete(&model.Channel{}).Error)
					require.NoError(t, db.Unscoped().Where("model_name LIKE ?", "listing-%").Delete(&model.Model{}).Error)
					model.RefreshPricing()
				})
				type listingResponse struct {
					Success bool
					Data    struct {
						Items []model.Model
						Total int
					}
				}
				var response listingResponse
				modelManagementRequest(t, SearchModelsMeta, "GET", "/api/models/search?include_channel_models=true&keyword=listing-", nil, &response)
				require.True(t, response.Success)
				require.Equal(t, 6, response.Data.Total)
				names := make([]string, 0)
				byName := make(map[string]model.Model)
				for _, item := range response.Data.Items {
					names = append(names, item.ModelName)
					byName[item.ModelName] = item
				}
				assert.Equal(t, []string{"listing-rule-", "listing-catalog", "listing-exact", "listing-disabled", "listing-new", "listing-rule-child"}, names)
				assert.True(t, byName[exact.ModelName].HasMetadata)
				assert.False(t, byName["listing-new"].HasMetadata)
				assert.Zero(t, byName["listing-new"].Id)
				assert.Equal(t, 2, byName["listing-new"].ConfiguredChannelCount)
				assert.Equal(t, 1, byName["listing-disabled"].ConfiguredChannelCount)
				assert.Empty(t, byName["listing-disabled"].BoundChannels)
				assert.Zero(t, byName[catalog.ModelName].ConfiguredChannelCount)
				for _, tc := range []struct {
					query string
					total int
					names []string
				}{
					{"&p=2&page_size=2", 6, []string{"listing-exact", "listing-disabled"}},
					{"&p=9&page_size=2", 6, []string{}},
					{"&status=enabled", 3, []string{"listing-rule-", "listing-catalog", "listing-exact"}},
					{"&sync_official=no", 2, []string{"listing-rule-", "listing-catalog"}},
					{"&vendor=0", 6, []string{"listing-rule-", "listing-catalog", "listing-exact", "listing-disabled", "listing-new", "listing-rule-child"}},
					{"&vendor=999", 0, []string{}},
				} {
					var page listingResponse
					modelManagementRequest(t, SearchModelsMeta, "GET", "/api/models/search?include_channel_models=true&keyword=listing-"+tc.query, nil, &page)
					require.True(t, page.Success)
					assert.Equal(t, tc.total, page.Data.Total)
					actual := make([]string, 0)
					for _, item := range page.Data.Items {
						actual = append(actual, item.ModelName)
					}
					assert.Equal(t, tc.names, actual)
				}
				var legacy listingResponse
				modelManagementRequest(t, SearchModelsMeta, "GET", "/api/models/search?keyword=listing-", nil, &legacy)
				assert.Equal(t, 3, legacy.Data.Total)
				var count int64
				require.NoError(t, db.Model(&model.Model{}).Where("model_name LIKE ?", "listing-%").Count(&count).Error)
				assert.EqualValues(t, 3, count)
				prices, err := model.GetModelPricingSnapshot([]string{"listing-new"})
				require.NoError(t, err)
				require.NoError(t, model.UpdateModelPricing([]model.ModelPricingChange{{ModelName: "listing-new", ExpectedVersion: prices.Entries[0].Version, Pricing: exprPricing(`tier("request", fixed(0))`)}}))
				t.Cleanup(func() {
					snapshot, err := model.GetModelPricingSnapshot([]string{"listing-new"})
					require.NoError(t, err)
					require.NoError(t, model.UpdateModelPricing([]model.ModelPricingChange{{ModelName: "listing-new", ExpectedVersion: snapshot.Entries[0].Version, Reset: true}}))
				})
				require.NoError(t, db.Model(&model.Model{}).Where("model_name = ?", "listing-new").Count(&count).Error)
				assert.Zero(t, count)
				for _, price := range model.GetPricing() {
					assert.NotEqual(t, catalog.ModelName, price.ModelName)
				}
				created := model.Model{ModelName: "listing-new", Status: 1}
				require.NoError(t, created.Insert())
				var after listingResponse
				modelManagementRequest(t, SearchModelsMeta, "GET", "/api/models/search?include_channel_models=true&keyword=listing-new", nil, &after)
				require.Len(t, after.Data.Items, 1)
				assert.Equal(t, created.Id, after.Data.Items[0].Id)
				require.NoError(t, created.Delete())
				after = listingResponse{}
				modelManagementRequest(t, SearchModelsMeta, "GET", "/api/models/search?include_channel_models=true&keyword=listing-new", nil, &after)
				require.Len(t, after.Data.Items, 1)
				assert.False(t, after.Data.Items[0].HasMetadata)
				require.NoError(t, db.Callback().Query().Before("gorm:query").Register("fail_listing_channels", func(tx *gorm.DB) {
					if tx.Statement.Table == "channels" {
						_ = tx.AddError(errors.New("channel lookup failed"))
					}
				}))
				var failed listingResponse
				modelManagementRequest(t, GetAllModelsMeta, "GET", "/api/models/?include_channel_models=true", nil, &failed)
				require.NoError(t, db.Callback().Query().Remove("fail_listing_channels"))
				assert.False(t, failed.Success, "a channel lookup failure must not look like an empty configuration")

			})

			t.Run("pricing_saves_zero_rejects_legacy_modes_and_stale_batches", func(t *testing.T) {
				const free, other = `tier("request", fixed(0))`, `tier("base", p * 2 + cc * 2.5)`
				before, err := model.GetModelPricingSnapshot([]string{"matrix-priced", "matrix-other"})
				require.NoError(t, err)
				changes := []model.ModelPricingChange{
					{ModelName: "matrix-priced", ExpectedVersion: before.EmptyVersion, Pricing: exprPricing(free)},
					{ModelName: "matrix-other", ExpectedVersion: before.EmptyVersion, Pricing: exprPricing(other)},
				}
				require.NoError(t, model.UpdateModelPricing(changes))
				loaded, err := model.GetModelPricingSnapshot([]string{"matrix-priced"})
				require.NoError(t, err)
				assert.Equal(t, free, loaded.Entries[0].Effective["billing_setting.billing_expr"])
				stale := changes[0]
				changes[0].ExpectedVersion = loaded.Entries[0].Version
				changes[0].Pricing = exprPricing(`tier("base", p * 2 + c * 8 + cr * 0 + cc * 2.5)`)
				require.NoError(t, model.UpdateModelPricing(changes[:1]))
				loaded, err = model.GetModelPricingSnapshot([]string{"matrix-priced", "matrix-other"})
				require.NoError(t, err)
				assert.Equal(t, other, loaded.Entries[0].Configured["billing_setting.billing_expr"])
				assert.Equal(t, changes[0].Pricing, loaded.Entries[1].Configured)
				otherChange := model.ModelPricingChange{ModelName: "matrix-other", ExpectedVersion: loaded.Entries[0].Version, Pricing: exprPricing(`tier("base", p * 9)`)}
				err = model.UpdateModelPricing([]model.ModelPricingChange{otherChange, stale})
				assert.ErrorIs(t, err, model.ErrModelPricingConflict)
				after, err := model.GetModelPricingSnapshot([]string{"matrix-priced", "matrix-other"})
				require.NoError(t, err)
				assert.Equal(t, loaded.Entries, after.Entries)
				invalid := otherChange
				invalid.Pricing = model.PricingValues{"billing_setting.billing_mode": "ratio"}
				assert.Error(t, model.UpdateModelPricing([]model.ModelPricingChange{invalid}))
				// A physical failure after earlier option writes must roll back all
				// rows and leave the previously published runtime price intact.
				writes := 0
				require.NoError(t, db.Callback().Update().Before("gorm:update").Register("fail_pricing_matrix", func(tx *gorm.DB) {
					if tx.Statement.Table == "options" {
						writes++
						if writes == 2 {
							_ = tx.AddError(errors.New("injected write failure"))
						}
					}
				}))
				err = model.UpdateModelPricing([]model.ModelPricingChange{otherChange})
				require.Error(t, err)
				require.NoError(t, db.Callback().Update().Remove("fail_pricing_matrix"))
				after, err = model.GetModelPricingSnapshot([]string{"matrix-priced", "matrix-other"})
				require.NoError(t, err)
				assert.Equal(t, loaded.Entries, after.Entries)
				runtime, _ := billing_setting.GetBillingExpr("matrix-other")
				assert.Equal(t, other, runtime)
				// Two saves based on the same version cannot both succeed.
				var wg sync.WaitGroup
				results := make(chan error, 2)
				for _, value := range []int{3, 4} {
					wg.Go(func() {
						change := otherChange
						change.Pricing = exprPricing(fmt.Sprintf(`tier("base", p * %d)`, value))
						results <- model.UpdateModelPricing([]model.ModelPricingChange{change})
					})
				}
				wg.Wait()
				close(results)
				successes, conflicts := 0, 0
				for err := range results {
					if err == nil {
						successes++
					} else if errors.Is(err, model.ErrModelPricingConflict) {
						conflicts++
					} else {
						require.NoError(t, err)
					}
				}
				assert.Equal(t, 1, successes)
				assert.Equal(t, 1, conflicts)
			})
			t.Run("task_usage_and_builtin_reset", func(t *testing.T) {
				snapshot, err := model.GetModelPricingSnapshot([]string{"matrix-task"})
				require.NoError(t, err)
				assert.Contains(t, snapshot.Entries[0].UsageSchema, "seconds")
				expression := `tier("base", u("seconds") * 0.25)`
				change := model.ModelPricingChange{ModelName: "matrix-task", ExpectedVersion: snapshot.Entries[0].Version, Pricing: model.PricingValues{"billing_setting.billing_mode": "tiered_expr", "billing_setting.billing_expr": expression}}
				require.NoError(t, model.UpdateModelPricing([]model.ModelPricingChange{change}))
				snapshot, err = model.GetModelPricingSnapshot([]string{"matrix-task"})
				require.NoError(t, err)
				assert.Equal(t, expression, snapshot.Entries[0].Effective["billing_setting.billing_expr"])
				change.ExpectedVersion = snapshot.Entries[0].Version
				change.Pricing["billing_setting.billing_expr"] = `tier("base", u("undeclared") * 1)`
				assert.Error(t, model.UpdateModelPricing([]model.ModelPricingChange{change}))
				{
					const name = "gpt-6-astra"
					builtin, exists := billing_setting.GetBuiltinBillingExpr(name)
					require.True(t, exists)
					before, err := model.GetModelPricingSnapshot([]string{name})
					require.NoError(t, err)
					require.Empty(t, before.Entries[0].Configured)
					change = model.ModelPricingChange{ModelName: name, ExpectedVersion: before.Entries[0].Version, Pricing: exprPricing(`tier("request", fixed(0))`)}
					require.NoError(t, model.UpdateModelPricing([]model.ModelPricingChange{change}))
					custom, err := model.GetModelPricingSnapshot([]string{name})
					require.NoError(t, err)
					assert.Equal(t, `tier("request", fixed(0))`, custom.Entries[0].Effective["billing_setting.billing_expr"])
					change.ExpectedVersion, change.Pricing, change.Reset = custom.Entries[0].Version, nil, true
					require.NoError(t, model.UpdateModelPricing([]model.ModelPricingChange{change}))
					reset, err := model.GetModelPricingSnapshot([]string{name})
					require.NoError(t, err)
					assert.Empty(t, reset.Entries[0].Configured)
					assert.Equal(t, builtin, reset.Entries[0].Effective["billing_setting.billing_expr"])
				}
			})
			t.Run("concurrent_import_creates_one_record", func(t *testing.T) {
				update := model.MetadataSyncUpdate{MetadataSyncSelection: model.MetadataSyncSelection{ModelName: "matrix-concurrent-import", RecordVersion: model.MetadataRecordVersion(nil, nil, nil), Create: true}, Values: model.MetadataValues{Description: "Imported", Status: 1}}
				var wg sync.WaitGroup
				results := make(chan error, 2)
				for range 2 {
					wg.Go(func() {
						_, err := model.ApplyMetadataSync([]model.MetadataSyncUpdate{update}, nil)
						results <- err
					})
				}
				wg.Wait()
				close(results)
				successes, conflicts := 0, 0
				for err := range results {
					if err == nil {
						successes++
					} else if errors.Is(err, model.ErrMetadataSyncConflict) {
						conflicts++
					} else {
						require.NoError(t, err)
					}
				}
				assert.Equal(t, 1, successes)
				assert.Equal(t, 1, conflicts)
				var count int64
				require.NoError(t, db.Model(&model.Model{}).Where("model_name = ?", update.ModelName).Count(&count).Error)
				assert.EqualValues(t, 1, count)
			})
			t.Run("metadata_keeps_pricing_and_channel_identity", func(t *testing.T) {
				active := model.Channel{Name: "Active route", Type: 1, Status: common.ChannelStatusEnabled}
				disabled := model.Channel{Name: "Disabled route", Type: 1, Status: common.ChannelStatusManuallyDisabled}
				require.NoError(t, db.Create(&active).Error)
				require.NoError(t, db.Create(&disabled).Error)
				require.NoError(t, db.Create(&[]model.Ability{
					{Model: "matrix-hidden-unpriced", Group: "available", ChannelId: active.Id, Enabled: true},
					{Model: "matrix-hidden-unpriced", Group: "disabled", ChannelId: disabled.Id, Enabled: true},
					{Model: "matrix-hidden-unpriced", Group: "inactive", ChannelId: active.Id, Enabled: false},
				}).Error)
				exact := &model.Model{ModelName: "matrix-hidden-unpriced", Status: 0, SyncOfficial: 0}
				require.NoError(t, exact.Insert())
				rule := &model.Model{ModelName: "matrix-hidden-", NameRule: model.NameRulePrefix}
				_ = enrichModels([]*model.Model{exact, rule})
				assert.Equal(t, []string{"available"}, exact.EnableGroups)
				assert.Equal(t, []model.BoundChannel{{Name: "Active route", Type: 1}}, exact.BoundChannels)
				assert.Equal(t, []string{"matrix-hidden-unpriced"}, rule.MatchedModels)
				assert.Empty(t, exact.Endpoints, "inferred endpoints must not become stored configuration")
				priceBefore, err := model.GetModelPricingSnapshot([]string{"matrix-hidden-unpriced"})
				require.NoError(t, err)
				require.NoError(t, model.UpdateModelPricing([]model.ModelPricingChange{{ModelName: exact.ModelName, ExpectedVersion: priceBefore.Entries[0].Version, Pricing: exprPricing(`tier("request", fixed(0))`)}}))
				exact.ModelName = "matrix-renamed"
				exact.Endpoints = `{"openai":{"path":"/v1/chat/completions","method":"POST"}}`
				response := modelManagementRequest(t, UpdateModelMeta, http.MethodPut, "/api/models/", exact, nil)
				assert.Contains(t, response.Body.String(), `"success":true`)
				var reloaded model.Model
				require.NoError(t, db.First(&reloaded, exact.Id).Error)
				_ = enrichModels([]*model.Model{&reloaded})
				assert.Equal(t, exact.Endpoints, reloaded.Endpoints)
				assert.Empty(t, reloaded.BoundChannels)
				prices, err := model.GetModelPricingSnapshot([]string{"matrix-hidden-unpriced", "matrix-renamed"})
				require.NoError(t, err)
				assert.Equal(t, `tier("request", fixed(0))`, prices.Entries[0].Configured["billing_setting.billing_expr"])
				assert.Empty(t, prices.Entries[1].Configured)
				require.NoError(t, reloaded.Delete())
				require.NoError(t, model.UpdateModelPricing([]model.ModelPricingChange{{ModelName: "matrix-hidden-unpriced", ExpectedVersion: prices.Entries[0].Version, Reset: true}}))
				prices, err = model.GetModelPricingSnapshot([]string{"matrix-hidden-unpriced"})
				require.NoError(t, err)
				assert.Empty(t, prices.Entries[0].Configured)
				var ability model.Ability
				require.NoError(t, db.Where("model = ? AND channel_id = ? AND enabled = ?", "matrix-hidden-unpriced", active.Id, true).First(&ability).Error)
			})
			t.Run("metadata_preview_selection_versions_and_transaction", func(t *testing.T) {
				local := &model.Model{ModelName: "matrix-existing", Description: "Local description", Tags: "keep", Status: 1, SyncOfficial: 1}
				require.NoError(t, local.Insert())
				blocked := &model.Model{ModelName: "matrix-blocked", Status: 1, SyncOfficial: 0}
				require.NoError(t, blocked.Insert())
				require.NoError(t, db.Create(&model.Ability{Model: "matrix-new", Group: "default", ChannelId: 1, Enabled: true}).Error)
				var revision atomic.Int32
				var failVendors atomic.Bool
				upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
					assert.Contains(t, r.URL.Path, "/api/i18n/zh/supermind/")
					var payload any
					if strings.HasSuffix(r.URL.Path, "vendors.json") {
						if failVendors.Load() {
							w.WriteHeader(http.StatusServiceUnavailable)
							return
						}
						payload = []upstreamVendor{{Name: "Matrix vendor", Status: 1}}
					} else {
						payload = []upstreamModel{
							{ModelName: "matrix-existing", Description: fmt.Sprintf("Upstream %d", revision.Load()), VendorName: new("Matrix vendor"), Tags: "changed", Status: 0, Endpoints: []byte(`{"openai":{"path":"/v1/chat/completions","method":"POST"}}`)},
							{ModelName: "matrix-new", Description: "New model", VendorName: new(" matrix VENDOR "), Status: 0, Endpoints: []byte(`{"openai":"/v1/chat/completions"}`)},
							{ModelName: "matrix-blocked", Description: "Do not overwrite", Status: 1},
							{ModelName: "matrix-catalog", Description: "Catalog only", Status: 1},
						}
					}
					encoded, err := common.Marshal(payload)
					require.NoError(t, err)
					_, _ = w.Write(encoded)
				}))
				defer upstream.Close()
				t.Setenv("SYNC_UPSTREAM_BASE", upstream.URL)
				t.Setenv("SYNC_HTTP_RETRY", "1")
				var preview struct {
					Success bool
					Data    struct {
						Source     metadataSyncSource
						Candidates []metadataSyncCandidate
					}
				}
				response := modelManagementRequest(t, SyncUpstreamPreview, "GET", "/api/models/sync_upstream/preview?locale=zh", nil, &preview)
				require.Equal(t, http.StatusOK, response.Code)
				require.True(t, preview.Success, response.Body.String())
				byName := make(map[string]metadataSyncCandidate)
				for _, candidate := range preview.Data.Candidates {
					byName[candidate.ModelName] = candidate
				}
				assert.Equal(t, "site", byName["matrix-new"].Scope)
				assert.Equal(t, "catalog", byName["matrix-catalog"].Scope)
				assert.Equal(t, "blocked", byName["matrix-blocked"].Kind)
				var count int64
				require.NoError(t, db.Model(&model.Vendor{}).Count(&count).Error)
				assert.Zero(t, count)
				body := map[string]any{"locale": "zh", "source_version": preview.Data.Source.Version, "selections": []model.MetadataSyncSelection{
					{ModelName: "matrix-existing", RecordVersion: byName["matrix-existing"].RecordVersion, Fields: []string{"description", "endpoints"}},
					{ModelName: "matrix-new", RecordVersion: byName["matrix-new"].RecordVersion, Create: true},
				}}
				beforePricing, err := model.GetModelPricingSnapshot([]string{"matrix-priced"})
				require.NoError(t, err)
				// A failed model insert must also undo the earlier metadata update
				// and the newly inserted supplier.
				require.NoError(t, db.Callback().Create().Before("gorm:create").Register("fail_metadata_matrix", func(tx *gorm.DB) {
					if tx.Statement.Table == "models" {
						_ = tx.AddError(errors.New("injected metadata failure"))
					}
				}))
				response = modelManagementRequest(t, SyncUpstreamModels, "POST", "/api/models/sync_upstream", body, nil)
				assert.NotEqual(t, http.StatusOK, response.Code)
				require.NoError(t, db.Callback().Create().Remove("fail_metadata_matrix"))
				var persisted model.Model
				require.NoError(t, db.First(&persisted, local.Id).Error)
				assert.Equal(t, "Local description", persisted.Description)
				require.NoError(t, db.Model(&model.Vendor{}).Count(&count).Error)
				assert.Zero(t, count)
				var result struct {
					Success bool
					Data    model.MetadataSyncResult
				}
				response = modelManagementRequest(t, SyncUpstreamModels, "POST", "/api/models/sync_upstream", body, &result)
				require.Equal(t, http.StatusOK, response.Code, response.Body.String())
				require.True(t, result.Success)
				assert.Equal(t, []string{"matrix-new"}, result.Data.CreatedModels)
				assert.Equal(t, []string{"Matrix vendor"}, result.Data.CreatedVendors)
				require.NoError(t, db.First(&persisted, local.Id).Error)
				assert.Equal(t, "Upstream 0", persisted.Description)
				assert.Equal(t, "keep", persisted.Tags)
				assert.Equal(t, 1, persisted.Status)
				assert.Zero(t, persisted.VendorID)
				assert.JSONEq(t, `{"openai":{"path":"/v1/chat/completions","method":"POST"}}`, persisted.Endpoints)
				var created model.Model
				require.NoError(t, db.Where("model_name = ?", "matrix-new").First(&created).Error)
				assert.Equal(t, 1, created.SyncOfficial)
				assert.Zero(t, created.Status)
				preview.Data.Candidates = nil
				modelManagementRequest(t, SyncUpstreamPreview, "GET", "/api/models/sync_upstream/preview?locale=zh", nil, &preview)
				var repeat string
				for _, candidate := range preview.Data.Candidates {
					if candidate.ModelName == created.ModelName {
						repeat = candidate.Kind
					}
				}
				assert.Equal(t, "unchanged", repeat, "a different capitalization must not create a perpetual diff")
				afterPricing, err := model.GetModelPricingSnapshot([]string{"matrix-priced"})
				require.NoError(t, err)
				assert.Equal(t, beforePricing.Entries, afterPricing.Entries)
				response = modelManagementRequest(t, SyncUpstreamModels, "POST", "/api/models/sync_upstream", body, nil)
				assert.Equal(t, http.StatusConflict, response.Code)
				response = modelManagementRequest(t, SyncUpstreamModels, "POST", "/api/models/sync_upstream", map[string]any{}, nil)
				assert.Equal(t, http.StatusBadRequest, response.Code)
				body["selections"] = []model.MetadataSyncSelection{{ModelName: "matrix-blocked", RecordVersion: byName["matrix-blocked"].RecordVersion, Fields: []string{"description"}}}
				response = modelManagementRequest(t, SyncUpstreamModels, "POST", "/api/models/sync_upstream", body, nil)
				assert.Equal(t, http.StatusBadRequest, response.Code)
				revision.Add(1)
				response = modelManagementRequest(t, SyncUpstreamModels, "POST", "/api/models/sync_upstream", body, nil)
				assert.Equal(t, http.StatusConflict, response.Code)
				failVendors.Store(true)
				modelManagementRequest(t, SyncUpstreamPreview, "GET", "/api/models/sync_upstream/preview?locale=zh", nil, &preview)
				assert.False(t, preview.Success)
			})

			t.Run("imported_model_ids_that_differ_in_case", func(t *testing.T) {
				const lower, upper = "matrix-case", "Matrix-Case"
				var imports []model.MetadataSyncUpdate
				for _, name := range []string{lower, upper} {
					imports = append(imports, model.MetadataSyncUpdate{
						MetadataSyncSelection: model.MetadataSyncSelection{
							ModelName: name, RecordVersion: model.MetadataRecordVersion(nil, nil, nil), Create: true,
						},
						Values: model.MetadataValues{Description: name, Status: 1},
					})
				}
				_, err := model.ApplyMetadataSync(imports, nil)
				require.NoError(t, err)
				records, _, err := model.GetMetadataSyncState(db)
				require.NoError(t, err)
				require.NotNil(t, records[upper])
				edit := records[upper]
				edit.RecordVersion = model.MetadataRecordVersion(edit, nil, nil)
				edit.Description = "Edited"
				require.NoError(t, edit.Update())
				edit.ModelName = lower
				require.EqualError(t, edit.Update(), "Model name already exists")

				saved, _, err := model.GetMetadataSyncState(db)
				require.NoError(t, err)
				require.NotNil(t, saved[upper])
				require.NotNil(t, saved[lower])
				assert.Equal(t, "Edited", saved[upper].Description)
				assert.Equal(t, lower, saved[lower].Description)

				// A prior import may already occupy this same clock tick.
				stamp := time.Date(2026, 3, 5, 6, 7, 8, 0, time.UTC)
				archive := model.Model{ModelName: "MATRIX-CASE", DeletedAt: gorm.DeletedAt{Time: stamp, Valid: true}}
				require.NoError(t, db.Create(&archive).Error)
				model.DB = db.Session(&gorm.Session{NowFunc: func() time.Time { return stamp }})
				t.Cleanup(func() { model.DB = db })
				ids := []int{saved[upper].Id, saved[lower].Id}
				result, err := model.DeleteModelMetadata(ids, false, false)
				require.NoError(t, err)
				assert.Equal(t, 2, result.DeletedCount)
				var history []model.Model
				require.NoError(t, db.Unscoped().Where("id IN ?", append(ids, archive.Id)).Find(&history).Error)
				require.Len(t, history, 3)
				for _, row := range history {
					assert.True(t, row.DeletedAt.Valid)
					if row.Id == archive.Id {
						assert.True(t, stamp.Equal(row.DeletedAt.Time))
					}
				}
			})

			t.Run("missing_models_can_follow_name_rules", func(t *testing.T) {
				// Names start with "mm-" so rows other subtests leave behind do not count.
				abilities := []model.Ability{
					{Model: "mm-plain", Group: "default", ChannelId: 9101, Enabled: true},
					{Model: "mm-zeta", Group: "default", ChannelId: 9101, Enabled: true},
					{Model: "mm-zeta", Group: "default", ChannelId: 9102, Enabled: true},
					{Model: "mm-ruled-a", Group: "default", ChannelId: 9101, Enabled: true},
					{Model: "mm-x-suffixmm", Group: "default", ChannelId: 9101, Enabled: true},
					{Model: "mm-has-containsmm-in", Group: "default", ChannelId: 9101, Enabled: true},
					{Model: "mm-exact", Group: "default", ChannelId: 9101, Enabled: true},
					{Model: "mm-hidden", Group: "default", ChannelId: 9101, Enabled: true},
					{Model: "mm-deleted", Group: "default", ChannelId: 9101, Enabled: true},
					{Model: "mm-disabled", Group: "default", ChannelId: 9102, Enabled: false},
				}
				require.NoError(t, db.Create(&abilities).Error)
				records := []model.Model{
					{ModelName: "mm-ruled-", NameRule: model.NameRulePrefix, Status: 1},
					{ModelName: "-suffixmm", NameRule: model.NameRuleSuffix, Status: 1},
					{ModelName: "containsmm", NameRule: model.NameRuleContains, Status: 1},
					{ModelName: "mm-exact", Status: 1},
					// Hidden from the catalog, but described: nothing to fill in.
					{ModelName: "mm-hidden", Status: 0},
					{ModelName: "mm-deleted", Status: 1},
				}
				names := make([]string, 0, len(records))
				for i := range records {
					require.NoError(t, records[i].Insert())
					names = append(names, records[i].ModelName)
				}
				require.NoError(t, db.Delete(&records[len(records)-1]).Error)
				t.Cleanup(func() {
					require.NoError(t, db.Where("channel_id IN ?", []int{9101, 9102}).Delete(&model.Ability{}).Error)
					require.NoError(t, db.Unscoped().Where("model_name IN ?", names).Delete(&model.Model{}).Error)
				})
				missing := func(path string) []string {
					var response struct {
						Success bool     `json:"success"`
						Data    []string `json:"data"`
					}
					modelManagementRequest(t, GetMissingModels, "GET", path, nil, &response)
					require.True(t, response.Success)
					ours := make([]string, 0)
					for _, name := range response.Data {
						if strings.HasPrefix(name, "mm-") {
							ours = append(ours, name)
						}
					}
					return ours
				}
				// As the catalog resolves metadata: rules count, a deleted
				// record does not, and only enabled routes are listed, once.
				assert.Equal(t, []string{"mm-deleted", "mm-plain", "mm-zeta"}, missing("/api/models/missing?match_rules=true"))
				assert.Equal(t, []string{"mm-deleted", "mm-plain", "mm-zeta"}, missing("/api/models/missing?match_rules=1"))
				// Without the parameter the endpoint keeps its exact-name answer,
				// which metadata sync previews rely on.
				assert.ElementsMatch(t, []string{"mm-plain", "mm-zeta", "mm-ruled-a", "mm-x-suffixmm", "mm-has-containsmm-in", "mm-deleted"}, missing("/api/models/missing"))
			})
		})
	}
}

func TestMetadataSyncLocaleAndEndpointValidation(t *testing.T) {
	t.Setenv("SYNC_UPSTREAM_BASE", "")
	for _, locale := range []struct{ input, expected string }{{"zh", "zh"}, {"zh-CN", "zh"}, {"en", "en"}, {"ja", "ja"}} {
		t.Run(locale.input, func(t *testing.T) {
			normalized, ok := normalizeLocale(locale.input)
			require.True(t, ok)
			assert.Equal(t, locale.expected, normalized)
			// The catalog publishes both resources under the NewAPI format.
			sources := metadataCatalogSources(normalized)
			require.Len(t, sources, 1)
			base := "https://basellm.github.io/llm-metadata/api/i18n/" + locale.expected + "/newapi/"
			assert.Equal(t, base+"models.json", sources[0].ModelsURL)
			assert.Equal(t, base+"vendors.json", sources[0].VendorsURL)
		})
	}
	_, valid := normalizeLocale("invalid")
	assert.False(t, valid)
	for _, endpoint := range []string{`1`, `null`, `{"openai":false}`, `{"openai":{"path":"invalid"}}`} {
		assert.Error(t, model.ValidateModelEndpoints(endpoint))
	}
}

func TestMetadataSyncMirrorUsesOneCatalogForBothFiles(t *testing.T) {
	t.Setenv("SYNC_HTTP_RETRY", "1")
	var serveLocalModels atomic.Bool
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/mirror/api/i18n/en/supermind/models.json":
			if serveLocalModels.Load() {
				_, _ = w.Write([]byte(`[{"model_name":"private","status":1}]`))
				return
			}
			http.NotFound(w, r)
		case "/mirror/api/i18n/en/newapi/models.json":
			_, _ = w.Write([]byte(`{"success":true,"data":[{"model_name":"example","vendor_name":"Example","status":1,"endpoints":null}]}`))
		case "/mirror/api/i18n/en/newapi/vendors.json":
			_, _ = w.Write([]byte(`{"success":true,"data":[{"name":"Example","status":1}]}`))
		default:
			http.NotFound(w, r)
		}
	}))
	defer upstream.Close()
	t.Setenv("SYNC_UPSTREAM_BASE", upstream.URL+"/mirror/")
	c, _ := gin.CreateTestContext(httptest.NewRecorder())
	c.Request = httptest.NewRequest(http.MethodGet, "/", nil)
	source, models, vendors, err := fetchMetadataCatalog(c, "en")
	require.NoError(t, err)
	assert.Equal(t, upstream.URL+"/mirror/api/i18n/en/newapi/models.json", source.ModelsURL)
	assert.Equal(t, upstream.URL+"/mirror/api/i18n/en/newapi/vendors.json", source.VendorsURL)
	assert.Equal(t, "Example", models["example"].Vendor)
	assert.Contains(t, vendors, "Example")

	// A partial private catalog must not be silently replaced or combined
	// with a different provider's vendor directory.
	serveLocalModels.Store(true)
	_, _, _, err = fetchMetadataCatalog(c, "en")
	require.Error(t, err)
	assert.NotContains(t, err.Error(), upstream.URL)
	assert.Contains(t, err.Error(), "404")
}

func TestMetadataSyncRejectsFailedResponsesAndRefreshesTheCache(t *testing.T) {
	t.Setenv("SYNC_HTTP_RETRY", "1")
	var revision, revalidated atomic.Int32
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if strings.HasSuffix(r.URL.Path, "/vendors.json") {
			_, _ = w.Write([]byte("[]"))
			return
		}
		switch revision.Load() {
		case 0:
			w.Header().Set("ETag", `"failed"`)
			_, _ = w.Write([]byte(`{"success":false,"data":[]}`))
		case 1:
			_, _ = w.Write([]byte(`{}`))
		case 2:
			if r.Header.Get("If-None-Match") == `"first"` {
				revalidated.Add(1)
				w.WriteHeader(http.StatusNotModified)
				return
			}
			w.Header().Set("ETag", `"first"`)
			_, _ = w.Write([]byte(`[{"model_name":"first","status":1}]`))
		case 3:
			_, _ = w.Write([]byte(`[{"model_name":"second","status":1}]`))
		}
	}))
	defer upstream.Close()
	t.Setenv("SYNC_UPSTREAM_BASE", upstream.URL)
	c, _ := gin.CreateTestContext(httptest.NewRecorder())
	c.Request = httptest.NewRequest(http.MethodGet, "/", nil)
	for _, step := range []struct {
		revision int32
		want     string
	}{{0, ""}, {1, ""}, {2, "first"}, {2, "first"}, {3, "second"}, {2, "first"}} {
		revision.Store(step.revision)
		_, models, _, err := fetchMetadataCatalog(c, "en")
		if step.want == "" {
			assert.Error(t, err, "invalid response %d", step.revision)
			continue
		}
		require.NoError(t, err)
		require.Len(t, models, 1)
		assert.Contains(t, models, step.want)
	}
	assert.Equal(t, int32(1), revalidated.Load(), "only the second fetch of the first revision should reuse its ETag")
}

func TestVendorManagementDatabaseMatrix(t *testing.T) {
	for _, dialect := range []struct{ kind, env string }{{"sqlite", ""}, {"mysql", "TEST_MYSQL_DSN"}, {"postgres", "TEST_POSTGRES_DSN"}} {
		t.Run(dialect.kind, func(t *testing.T) {
			if dialect.env != "" && os.Getenv(dialect.env) == "" {
				t.Skip("set " + dialect.env)
			}
			db := modelManagementDB(t, dialect.kind, os.Getenv(dialect.env))

			t.Run("pricing_reads_keep_default_brands_without_writing_vendors", func(t *testing.T) {
				channel := model.Channel{Name: "Vendor fixture", Type: 1, Status: common.ChannelStatusEnabled}
				require.NoError(t, db.Create(&channel).Error)
				require.NoError(t, db.Create(&model.Ability{Model: "gemini-vendor-fixture", Group: "default", ChannelId: channel.Id, Enabled: true}).Error)
				model.RefreshPricing()
				before, vendors, _ := model.GetPricingCatalog()
				require.Len(t, before, 1)
				require.Len(t, vendors, 1)
				assert.Equal(t, "Google", vendors[0].Name)
				assert.Equal(t, "Gemini.Color", vendors[0].Icon)
				assert.Negative(t, vendors[0].ID)
				var count int64
				require.NoError(t, db.Model(&model.Vendor{}).Count(&count).Error)
				assert.Zero(t, count)
				saved := model.Vendor{Name: "Google", Icon: "Gemini.Color"}
				require.NoError(t, saved.Insert())
				after, directory, _ := model.GetPricingCatalog()
				require.Len(t, after, 1)
				require.Len(t, directory, 1)
				assert.Equal(t, saved.Id, directory[0].ID)
				assert.Equal(t, directory[0].ID, after[0].VendorID)
				assert.Equal(t, vendors[0].ID, before[0].VendorID)
				assert.NotEqual(t, after[0].VendorID, before[0].VendorID)
				// A failed refresh must not replace a saved assignment with a guessed one.
				require.NoError(t, db.Callback().Query().Before("gorm:query").Register("fail_vendor_read", func(tx *gorm.DB) {
					if tx.Statement.Table == "vendors" {
						_ = tx.AddError(errors.New("injected vendor read failure"))
					}
				}))
				model.RefreshPricing()
				require.NoError(t, db.Callback().Query().Remove("fail_vendor_read"))
				assert.Equal(t, saved.Id, model.GetPricing()[0].VendorID)
				require.NoError(t, saved.Delete())
				assert.Equal(t, vendors[0].ID, model.GetVendors()[0].ID)
				require.NoError(t, db.Model(&model.Vendor{}).Count(&count).Error)
				assert.Zero(t, count, "refresh must not recreate a deleted vendor")
			})
			t.Run("metadata_ownership_preview_merge_delete_and_rollback", func(t *testing.T) {
				source := model.Vendor{Name: "  Vendor Source  ", Icon: "Gemini.Color"}
				target := model.Vendor{Name: "Vendor Target", Description: "Keep target", Icon: "OpenAI"}
				require.NoError(t, source.Insert())
				require.NoError(t, target.Insert())
				assert.Equal(t, "Vendor Source", source.Name)
				assert.Error(t, (&model.Vendor{Name: "vendor source"}).Insert())
				assert.Error(t, (&model.Vendor{Name: " "}).Insert())
				require.NoError(t, db.Model(&model.Vendor{}).Where("id = ?", source.Id).Update("status", 0).Error)
				loaded, err := model.GetVendorByID(source.Id)
				require.NoError(t, err)
				staleVersion := loaded.Version
				edit := model.Vendor{Id: source.Id, Name: source.Name, Description: "Updated source", Icon: source.Icon, Version: loaded.Version}
				require.NoError(t, edit.Update())
				updated, err := model.GetVendorByID(source.Id)
				require.NoError(t, err)
				assert.Equal(t, loaded.CreatedTime, updated.CreatedTime)
				assert.Zero(t, updated.Status)
				edit.Version = staleVersion
				assert.ErrorIs(t, edit.Update(), model.ErrVendorConflict)

				one := model.Model{ModelName: "vendor-model-one", VendorID: source.Id, Icon: "Custom", Description: "Preserve description", Status: 0, SyncOfficial: 0}
				rule := model.Model{ModelName: "vendor-rule-", VendorID: source.Id, NameRule: model.NameRulePrefix, Status: 1, SyncOfficial: 1}
				require.NoError(t, one.Insert())
				require.NoError(t, rule.Insert())
				priceBefore, err := model.GetModelPricingSnapshot([]string{one.ModelName})
				require.NoError(t, err)
				require.NoError(t, model.UpdateModelPricing([]model.ModelPricingChange{{ModelName: one.ModelName, ExpectedVersion: priceBefore.Entries[0].Version, Pricing: exprPricing(`tier("request", fixed(0.25))`)}}))
				priceBefore, err = model.GetModelPricingSnapshot([]string{one.ModelName})
				require.NoError(t, err)
				channel := model.Channel{Name: "Unchanged vendor channel", Type: 1, Status: common.ChannelStatusEnabled}
				require.NoError(t, db.Create(&channel).Error)
				ability := model.Ability{Model: one.ModelName, Group: "default", ChannelId: channel.Id, Enabled: true}
				require.NoError(t, db.Create(&ability).Error)
				linked, total, err := model.SearchVendors("", 0, 20, "linked")
				require.NoError(t, err)
				require.Len(t, linked, 1)
				assert.EqualValues(t, 1, total)
				assert.EqualValues(t, 2, linked[0].ModelCount)
				unlinked, _, err := model.SearchVendors("Vendor Target", 0, 20, "unlinked")
				require.NoError(t, err)
				require.Len(t, unlinked, 1)
				var references *model.VendorReferenceError
				err = model.DeleteVendors([]int{source.Id, target.Id})
				require.ErrorAs(t, err, &references)
				assert.EqualValues(t, 2, references.Counts[source.Id])
				_, err = model.GetVendorByID(target.Id)
				require.NoError(t, err, "bulk delete must not partially delete unreferenced vendors")
				var response struct {
					Success         bool
					Code            string
					ReferenceCounts map[int]int64 `json:"reference_counts"`
				}
				recorder := modelManagementRequest(t, PreviewVendorOperation, http.MethodPost, "/api/vendors/operations/preview", model.VendorOperation{Action: "delete", VendorIDs: []int{source.Id}}, &response)
				assert.Equal(t, http.StatusConflict, recorder.Code)
				assert.Equal(t, "VENDOR_REFERENCED", response.Code)
				assert.EqualValues(t, 2, response.ReferenceCounts[source.Id])

				disappearing := model.Vendor{Name: "Preview target"}
				require.NoError(t, disappearing.Insert())
				staleAssignment := model.VendorOperation{Action: "assign", ModelIDs: []int{one.Id}, TargetVendorID: disappearing.Id}
				stalePreview, err := model.PreviewVendorOperation(staleAssignment)
				require.NoError(t, err)
				staleAssignment.ExpectedVersion = stalePreview.Version
				require.NoError(t, disappearing.Delete())
				recorder = modelManagementRequest(t, ApplyVendorOperation, http.MethodPost, "/api/vendors/operations", staleAssignment, &response)
				assert.Equal(t, http.StatusConflict, recorder.Code)
				assert.Equal(t, "VENDOR_CONFLICT", response.Code)

				assign := model.VendorOperation{Action: "assign", ModelIDs: []int{one.Id}, TargetVendorID: target.Id}
				preview, err := model.PreviewVendorOperation(assign)
				require.NoError(t, err)
				require.Len(t, preview.Models, 1)
				assign.ExpectedVersion = preview.Version
				one.Description = "Updated in the same timestamp"
				require.NoError(t, db.Model(&model.Model{}).Where("id = ?", one.Id).Update("description", one.Description).Error)
				_, err = model.ApplyVendorOperation(assign)
				assert.ErrorIs(t, err, model.ErrVendorConflict)
				preview, err = model.PreviewVendorOperation(assign)
				require.NoError(t, err)
				assign.ExpectedVersion = preview.Version
				target.Description = "New target description"
				require.NoError(t, target.Update())
				_, err = model.ApplyVendorOperation(assign)
				assert.ErrorIs(t, err, model.ErrVendorConflict)
				preview, err = model.PreviewVendorOperation(assign)
				require.NoError(t, err)
				assign.ExpectedVersion = preview.Version
				result, err := model.ApplyVendorOperation(assign)
				require.NoError(t, err)
				assert.Equal(t, []int{one.Id}, result.UpdatedModels)
				var after model.Model
				after = model.Model{}
				require.NoError(t, db.First(&after, one.Id).Error)
				assert.Equal(t, target.Id, after.VendorID)
				assert.Equal(t, one.Description, after.Description)
				assert.Equal(t, one.Icon, after.Icon)
				assert.Equal(t, one.Status, after.Status)
				after = model.Model{}
				require.NoError(t, db.First(&after, rule.Id).Error)
				assert.Equal(t, source.Id, after.VendorID)
				assign.TargetVendorID = 0
				preview, err = model.PreviewVendorOperation(assign)
				require.NoError(t, err)
				assign.ExpectedVersion = preview.Version
				_, err = model.ApplyVendorOperation(assign)
				require.NoError(t, err)
				after = model.Model{}
				require.NoError(t, db.First(&after, one.Id).Error)
				assert.Zero(t, after.VendorID)
				after.VendorID = -1001
				assert.Error(t, after.Update(), "display-only vendors cannot become stored references")

				merge := model.VendorOperation{Action: "merge", VendorIDs: []int{source.Id}, TargetVendorID: target.Id}
				preview, err = model.PreviewVendorOperation(merge)
				require.NoError(t, err)
				merge.ExpectedVersion = preview.Version
				require.NoError(t, db.Callback().Delete().Before("gorm:delete").Register("vendor_delete_failure", func(tx *gorm.DB) {
					if tx.Statement.Table == "vendors" {
						_ = tx.AddError(errors.New("injected vendor delete failure"))
					}
				}))
				_, err = model.ApplyVendorOperation(merge)
				require.Error(t, err)
				require.NoError(t, db.Callback().Delete().Remove("vendor_delete_failure"))
				after = model.Model{}
				require.NoError(t, db.First(&after, rule.Id).Error)
				assert.Equal(t, source.Id, after.VendorID, "ownership updates roll back when deletion fails")
				_, err = model.GetVendorByID(source.Id)
				require.NoError(t, err)
				_, err = model.ApplyVendorOperation(merge)
				require.NoError(t, err)
				_, err = model.GetVendorByID(source.Id)
				assert.ErrorIs(t, err, gorm.ErrRecordNotFound)
				retained, err := model.GetVendorByID(target.Id)
				require.NoError(t, err)
				assert.Equal(t, target.Description, retained.Description)
				assert.Equal(t, "OpenAI", retained.Icon)
				assert.EqualValues(t, 1, retained.ModelCount)
				after = one
				after.VendorID = source.Id
				assert.Error(t, after.Update(), "deleted vendors cannot acquire new references")
				priceAfter, err := model.GetModelPricingSnapshot([]string{one.ModelName})
				require.NoError(t, err)
				assert.Equal(t, priceBefore.Entries[0], priceAfter.Entries[0], "assignment and merge preserve model pricing")
				var retainedChannel model.Channel
				require.NoError(t, db.First(&retainedChannel, channel.Id).Error)
				assert.Equal(t, channel.Name, retainedChannel.Name)
				assert.Equal(t, channel.Status, retainedChannel.Status)
				var retainedAbility model.Ability
				require.NoError(t, db.Where("model = ? AND channel_id = ?", one.ModelName, channel.Id).First(&retainedAbility).Error)
				assert.Equal(t, ability.Group, retainedAbility.Group)
				assert.Equal(t, ability.Enabled, retainedAbility.Enabled)
			})
			t.Run("concurrent_create_and_delete_never_orphan_model", func(t *testing.T) {
				vendor := model.Vendor{Name: "Concurrent owner"}
				require.NoError(t, vendor.Insert())
				var createErr, deleteErr error
				var wg sync.WaitGroup
				wg.Add(2)
				go func() {
					defer wg.Done()
					createErr = (&model.Model{ModelName: "concurrent-owned-model", VendorID: vendor.Id}).Insert()
				}()
				go func() { defer wg.Done(); deleteErr = vendor.Delete() }()
				wg.Wait()
				if createErr == nil {
					require.Error(t, deleteErr)
				} else {
					require.NoError(t, deleteErr)
				}
				var models []model.Model
				require.NoError(t, db.Where("model_name = ?", "concurrent-owned-model").Find(&models).Error)
				if len(models) != 0 {
					_, err := model.GetVendorByID(models[0].VendorID)
					require.NoError(t, err)
				}
			})
			t.Run("vendor_modes_after_edit_and_assignment", func(t *testing.T) {
				const name = "gpt-vendor-mode-fixture"
				channel := model.Channel{Name: "Local vendor modes", Type: 1, Status: common.ChannelStatusEnabled}
				require.NoError(t, db.Create(&channel).Error)
				require.NoError(t, db.Create(&model.Ability{Model: name, Group: "default", ChannelId: channel.Id, Enabled: true}).Error)
				visibleVendor := func() int {
					t.Helper()
					for _, item := range model.GetPricing() {
						if item.ModelName == name {
							return item.VendorID
						}
					}
					t.Fatal("model disappeared from catalog")
					return 0
				}
				model.RefreshPricing()
				initial := visibleVendor()
				require.Negative(t, initial)
				var result struct {
					Success bool
					Data    model.Model
				}
				body := gin.H{"model_name": name, "status": 1, "vendor_auto": true, "description": "Edited"}
				modelManagementRequest(t, CreateModelMeta, "POST", "/api/models/", body, &result)
				require.True(t, result.Success)
				require.Equal(t, initial, visibleVendor(), "adding a description must keep the automatic supplier")
				assert.Zero(t, result.Data.VendorID)
				delete(body, "vendor_auto")
				body["id"] = result.Data.Id
				body["vendor_id"] = 0
				body["description"] = "Older client"
				modelManagementRequest(t, UpdateModelMeta, "PUT", "/api/models/", body, &result)
				require.True(t, result.Success)
				assert.Equal(t, initial, visibleVendor())

				manual := model.Vendor{Name: "auto"}
				require.NoError(t, manual.Insert())
				body["vendor_id"] = manual.Id
				modelManagementRequest(t, UpdateModelMeta, "PUT", "/api/models/", body, &result)
				require.True(t, result.Success)
				assert.Equal(t, manual.Id, visibleVendor())
				var filtered struct{ Data struct{ Items []model.Model } }
				modelManagementRequest(t, SearchModelsMeta, "GET", "/api/models/search?keyword="+name+"&vendor=auto", nil, &filtered)
				assert.Len(t, filtered.Data.Items, 1, "vendor still searches saved names")
				delete(body, "vendor_id")
				modelManagementRequest(t, UpdateModelMeta, "PUT", "/api/models/", body, &result)
				require.True(t, result.Success)
				assert.Equal(t, manual.Id, visibleVendor(), "missing ID is not a request to unassign")
				body["vendor_auto"], body["vendor_id"] = true, manual.Id
				modelManagementRequest(t, UpdateModelMeta, "PUT", "/api/models/", body, &result)
				assert.False(t, result.Success)
				assert.Equal(t, manual.Id, visibleVendor())
				delete(body, "vendor_auto")
				body["vendor_id"] = 0
				modelManagementRequest(t, UpdateModelMeta, "PUT", "/api/models/", body, &result)
				require.True(t, result.Success)
				require.Zero(t, visibleVendor())

				operation := gin.H{"action": "assign", "model_ids": []int{body["id"].(int)}, "target_vendor_id": 0, "target_vendor_auto": true}
				var preview struct{ Data model.VendorOperationPreview }
				modelManagementRequest(t, PreviewVendorOperation, "POST", "/api/vendors/operations/preview", operation, &preview)
				require.NotEmpty(t, preview.Data.Version)
				operation["expected_version"] = preview.Data.Version
				operation["target_vendor_auto"] = false
				assert.Equal(t, http.StatusConflict, modelManagementRequest(t, ApplyVendorOperation, "POST", "/api/vendors/operations", operation, nil).Code)
				operation["target_vendor_auto"] = true
				require.Equal(t, http.StatusOK, modelManagementRequest(t, ApplyVendorOperation, "POST", "/api/vendors/operations", operation, nil).Code)
				assert.Equal(t, initial, visibleVendor())
				assert.Equal(t, http.StatusConflict, modelManagementRequest(t, ApplyVendorOperation, "POST", "/api/vendors/operations", operation, nil).Code)
			})
			t.Run("rules_resolve_per_name_and_detect_changes", func(t *testing.T) {
				rule := model.Model{ModelName: "auto-family-", NameRule: model.NameRulePrefix, Status: 1, VendorAuto: new(true), Icon: "Claude.Color"}
				require.NoError(t, rule.Insert())
				names := []string{"auto-family-claude", "auto-family-gemini", "auto-family-xyz"}
				channel := model.Channel{Name: "Rule channel", Type: 1, Status: common.ChannelStatusEnabled, Models: strings.Join(names, ",")}
				require.NoError(t, db.Create(&channel).Error)
				for _, name := range names {
					require.NoError(t, db.Create(&model.Ability{Model: name, ChannelId: channel.Id, Group: "default", Enabled: true}).Error)
				}
				model.RefreshPricing()
				labels := map[int]string{}
				for _, v := range model.GetVendors() {
					labels[v.ID] = v.Name
				}
				visible := map[string]string{}
				for _, v := range model.GetPricing() {
					visible[v.ModelName] = labels[v.VendorID]
				}
				assert.Equal(t, "Anthropic", visible[names[0]])
				assert.Equal(t, "Google", visible[names[1]])
				require.Contains(t, visible, names[2])
				assert.Empty(t, visible[names[2]])
				var listing struct{ Data struct{ Items []model.Model } }
				modelManagementRequest(t, SearchModelsMeta, "GET", "/api/models/search?keyword=auto-family-&include_channel_models=true&vendor_mode=auto", nil, &listing)
				require.Len(t, listing.Data.Items, 4)
				for _, row := range listing.Data.Items {
					assert.True(t, row.UsesAutoVendor())
					assert.Equal(t, rule.Icon, row.Icon, row.ModelName)
					if row.ModelName == names[0] {
						require.NotNil(t, row.DisplayVendor)
						assert.Equal(t, "Anthropic", row.DisplayVendor.Name)
					}
				}
				var preview struct{ Data model.ModelVendorPreview }
				modelManagementRequest(t, PreviewModelVendor, "GET", "/api/models/vendor-preview?model_name="+names[0], nil, &preview)
				require.NotNil(t, preview.Data.InheritedRule)
				require.Equal(t, rule.Id, preview.Data.InheritedRule.Id)
				require.NotEmpty(t, preview.Data.InheritedVersion)
				rule.VendorAuto = new(false)
				require.NoError(t, rule.Update())
				response := modelManagementRequest(t, CreateModelMeta, "POST", "/api/models/", gin.H{"model_name": names[0], "status": 1, "vendor_auto": true, "inherited_version": preview.Data.InheritedVersion}, nil)
				assert.Equal(t, http.StatusConflict, response.Code)
				var count int64
				require.NoError(t, db.Model(&model.Model{}).Where("model_name = ?", names[0]).Count(&count).Error)
				assert.Zero(t, count)
				supplier := model.Vendor{Name: "Alibaba"}
				require.NoError(t, supplier.Insert())
				var duplicate struct {
					Data struct {
						ID int `json:"existing_vendor_id"`
					}
				}
				response = modelManagementRequest(t, CreateVendorMeta, "POST", "/api/vendors/", gin.H{"name": " 阿里巴巴 "}, &duplicate)
				assert.Equal(t, http.StatusBadRequest, response.Code)
				assert.Equal(t, supplier.Id, duplicate.Data.ID)
				legacy := model.Vendor{Name: "阿里巴巴", Status: 1}
				require.NoError(t, db.Create(&legacy).Error)
				legacy.Description = "No rename"
				assert.NoError(t, legacy.Update())
				assert.Equal(t, supplier.Id, model.AutomaticVendor("qwen", map[int]*model.Vendor{legacy.Id: &legacy, supplier.Id: &supplier}).Id)
				old := model.Model{ModelName: "legacy-unassigned-vendor"}
				require.NoError(t, db.Create(&old).Error)
				require.NoError(t, db.Model(&old).Update("vendor_id", nil).Error)
				modelManagementRequest(t, SearchModelsMeta, "GET", "/api/models/search?keyword=legacy-unassigned-vendor&vendor_mode=none", nil, &listing)
				assert.Len(t, listing.Data.Items, 1)
			})
			t.Run("sync_preserves_inherited_and_omitted_vendors", func(t *testing.T) {
				v := model.Vendor{Name: "Family supplier"}
				require.NoError(t, v.Insert())
				rule := model.Model{ModelName: "sync-series-", NameRule: model.NameRulePrefix, Status: 1, VendorID: v.Id}
				require.NoError(t, rule.Insert())
				existing := model.Model{ModelName: "gpt-sync-existing", Status: 1, SyncOfficial: 1, VendorAuto: new(true)}
				require.NoError(t, existing.Insert())
				const child = "sync-series-gpt"
				var explicit atomic.Bool
				upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
					if strings.HasSuffix(r.URL.Path, "vendors.json") {
						_, _ = w.Write([]byte("[]"))
						return
					}
					entry := gin.H{"model_name": existing.ModelName, "status": 1}
					if explicit.Load() {
						entry["vendor_name"] = ""
					}
					encoded, err := common.Marshal([]gin.H{entry, {"model_name": child, "status": 1}})
					assert.NoError(t, err)
					_, _ = w.Write(encoded)
				}))
				defer upstream.Close()
				t.Setenv("SYNC_UPSTREAM_BASE", upstream.URL)
				t.Setenv("SYNC_HTTP_RETRY", "1")
				preview := func() (string, map[string]metadataSyncCandidate) {
					t.Helper()
					var output struct {
						Success bool
						Data    struct {
							Source     metadataSyncSource
							Candidates []metadataSyncCandidate
						}
					}
					r := modelManagementRequest(t, SyncUpstreamPreview, "GET", "/api/models/sync_upstream/preview", nil, &output)
					require.True(t, output.Success, r.Body.String())
					all := map[string]metadataSyncCandidate{}
					for _, c := range output.Data.Candidates {
						all[c.ModelName] = c
					}
					return output.Data.Source.Version, all
				}
				source, candidates := preview()
				require.Equal(t, "unchanged", candidates[existing.ModelName].Kind)
				importChild := func(version string, selection metadataSyncCandidate) int {
					t.Helper()
					body := gin.H{"source_version": version, "selections": []model.MetadataSyncSelection{{ModelName: child, RecordVersion: selection.RecordVersion, Create: true}}}
					return modelManagementRequest(t, SyncUpstreamModels, "POST", "/api/models/sync_upstream", body, nil).Code
				}
				explicit.Store(true)
				next, changed := preview()
				require.NotEqual(t, source, next, "omitted vendor and explicit empty are not interchangeable")
				require.Equal(t, "update", changed[existing.ModelName].Kind)
				require.Equal(t, http.StatusConflict, importChild(source, candidates[child]))
				rule.Description = "Changed after preview"
				require.NoError(t, rule.Update())
				require.Equal(t, http.StatusConflict, importChild(next, changed[child]))
				// A legacy rule can point to an old display ID or a removed supplier.
				// Neither may become a new persisted relationship during import.
				for _, broken := range []int{-1012, 987654} {
					require.NoError(t, db.Model(&rule).Update("vendor_id", broken).Error)
					brokenSource, rows := preview()
					assert.Equal(t, "invalid_inherited_vendor", rows[child].Kind)
					assert.NotEqual(t, http.StatusOK, importChild(brokenSource, rows[child]))
					var total int64
					require.NoError(t, db.Model(&model.Model{}).Where("model_name = ?", child).Count(&total).Error)
					require.Zero(t, total)
				}
				require.NoError(t, db.Model(&rule).Update("vendor_id", v.Id).Error)
				next, changed = preview()
				require.Equal(t, http.StatusOK, importChild(next, changed[child]))
				var saved model.Model
				require.NoError(t, db.Where("model_name = ?", child).First(&saved).Error)
				assert.Equal(t, v.Id, saved.VendorID)
				clearBody := gin.H{"source_version": next, "selections": []model.MetadataSyncSelection{{ModelName: existing.ModelName, RecordVersion: changed[existing.ModelName].RecordVersion, Fields: []string{"vendor"}}}}
				require.Equal(t, http.StatusOK, modelManagementRequest(t, SyncUpstreamModels, "POST", "/api/models/sync_upstream", clearBody, nil).Code)
				var cleared model.Model
				require.NoError(t, db.First(&cleared, existing.Id).Error)
				assert.False(t, cleared.UsesAutoVendor())
			})
		})
	}
}

func TestModelDeletionDatabaseMatrix(t *testing.T) {
	for _, dialect := range []struct{ kind, env string }{{"sqlite", ""}, {"mysql", "TEST_MYSQL_DSN"}, {"postgres", "TEST_POSTGRES_DSN"}} {
		t.Run(dialect.kind, func(t *testing.T) {
			if dialect.env != "" && os.Getenv(dialect.env) == "" {
				t.Skip("set " + dialect.env + " to run this database")
			}
			db := modelManagementDB(t, dialect.kind, os.Getenv(dialect.env))

			var response struct {
				Success bool
				Data    model.ModelDeleteResult
			}
			metadataOnly := model.Model{ModelName: "metadata-only", Status: 1}
			require.NoError(t, metadataOnly.Insert())
			channel := model.Channel{Name: "Retained channel", Type: 1, Key: "fixture-key", Models: metadataOnly.ModelName, Group: "default", Status: common.ChannelStatusEnabled}
			require.NoError(t, db.Create(&channel).Error)
			require.NoError(t, channel.UpdateAbilities(db))
			recorder := modelManagementRequest(t, func(c *gin.Context) {
				c.Params = gin.Params{{Key: "id", Value: strconv.Itoa(metadataOnly.Id)}}
				DeleteModelMeta(c)
			}, http.MethodDelete, "/api/models/"+strconv.Itoa(metadataOnly.Id), nil, &response)
			require.True(t, response.Success, recorder.Body.String())
			assert.Equal(t, model.ModelDeleteResult{DeletedCount: 1}, response.Data)
			var retained model.Channel
			require.NoError(t, db.First(&retained, channel.Id).Error)
			assert.Equal(t, channel.Models, retained.Models)
			var count int64
			require.NoError(t, db.Model(&model.Ability{}).Where("channel_id = ?", channel.Id).Count(&count).Error)
			assert.EqualValues(t, 1, count)

			for _, rule := range []int{model.NameRuleExact, model.NameRulePrefix, model.NameRuleContains, model.NameRuleSuffix} {
				t.Run(fmt.Sprintf("rule_%d_exact_names_only_atomic_and_cached", rule), func(t *testing.T) {
					name := fmt.Sprintf("delete-rule-%d", rule)
					first := model.Model{ModelName: name, NameRule: rule, Status: 1}
					second := model.Model{ModelName: name + "-second", Status: 1}
					require.NoError(t, first.Insert())
					require.NoError(t, second.Insert())
					mapping := `{"` + name + `":"upstream-name"}`
					priority, weight := int64(7), uint(9)
					channels := []model.Channel{
						{Name: "Enabled", Type: 1, Key: "fixture-key", Models: name + "," + name + "-keep," + second.ModelName, Group: "default,vip", Status: common.ChannelStatusEnabled, ModelMapping: &mapping, Priority: &priority, Weight: &weight},
						{Name: "Disabled", Type: 1, Models: name + ",prefix-" + name, Group: "disabled-group", Status: common.ChannelStatusManuallyDisabled},
						{Name: "Last model", Type: 1, Models: name, Group: "last-model-group", Status: common.ChannelStatusEnabled},
						{Name: "Case-sensitive name", Type: 1, Models: strings.ToUpper(name), Group: "case-group", Status: common.ChannelStatusEnabled},
					}
					for i := range channels {
						require.NoError(t, db.Create(&channels[i]).Error)
						require.NoError(t, channels[i].UpdateAbilities(db))
					}
					common.MemoryCacheEnabled = true
					model.InitChannelCache()
					cached, err := model.GetRandomSatisfiedChannel("default", name, 0, nil)
					require.NoError(t, err)
					require.NotNil(t, cached)
					baseline, err := model.GetModelPricingSnapshot([]string{name})
					require.NoError(t, err)
					require.NoError(t, model.UpdateModelPricing([]model.ModelPricingChange{{ModelName: name, ExpectedVersion: baseline.EmptyVersion, Pricing: exprPricing(`tier("request", fixed(2))`)}}))
					pricingBefore, err := model.GetModelPricingSnapshot([]string{name, second.ModelName})
					require.NoError(t, err)
					if rule != model.NameRuleExact {
						_, err := model.DeleteModelMetadata([]int{first.Id, second.Id}, true, true)
						require.EqualError(t, err, "only exact-match models can be removed from channels")
						after, err := model.GetModelPricingSnapshot([]string{name, second.ModelName})
						require.NoError(t, err)
						assert.Equal(t, pricingBefore, after)
						require.NoError(t, db.Model(&model.Model{}).Where("id IN ?", []int{first.Id, second.Id}).Count(&count).Error)
						assert.EqualValues(t, 2, count)
						for _, original := range channels {
							var after model.Channel
							require.NoError(t, db.First(&after, original.Id).Error)
							assert.Equal(t, original, after)
						}
						return
					}
					body := map[string]any{"model_ids": []int{first.Id, second.Id, first.Id}, "remove_from_channels": true}
					// A failure at the final metadata delete must undo every earlier
					// channel/ability write and keep the published cache intact.
					require.NoError(t, db.Callback().Delete().Before("gorm:delete").Register("fail_model_deletion", func(tx *gorm.DB) {
						if tx.Statement.Table == "models" {
							_ = tx.AddError(errors.New("injected model deletion failure"))
						}
					}))
					result, err := model.DeleteModelMetadata([]int{first.Id, second.Id}, true, false)
					require.Error(t, err)
					assert.Zero(t, result)
					require.NoError(t, db.Callback().Delete().Remove("fail_model_deletion"))
					for _, original := range channels {
						var after model.Channel
						require.NoError(t, db.First(&after, original.Id).Error)
						assert.Equal(t, original, after)
					}
					cached, err = model.GetRandomSatisfiedChannel("default", name, 0, nil)
					require.NoError(t, err)
					require.NotNil(t, cached)
					recorder := modelManagementRequest(t, BatchDeleteModelMeta, http.MethodPost, "/api/models/delete", body, &response)
					require.True(t, response.Success, recorder.Body.String())
					assert.Equal(t, model.ModelDeleteResult{DeletedCount: 2, UpdatedChannels: 3}, response.Data)
					for i, original := range channels {
						var after model.Channel
						require.NoError(t, db.First(&after, original.Id).Error)
						original.Models = []string{name + "-keep", "prefix-" + name, "", strings.ToUpper(name)}[i]
						assert.Equal(t, original, after, "only the model list changes")
					}
					var abilities []model.Ability
					require.NoError(t, db.Where("channel_id IN ?", []int{channels[0].Id, channels[1].Id, channels[2].Id, channels[3].Id}).Find(&abilities).Error)
					assert.Len(t, abilities, 4)
					for _, ability := range abilities {
						assert.NotEqual(t, name, ability.Model)
						assert.NotEqual(t, second.ModelName, ability.Model)
						assert.NotEmpty(t, ability.Model)
						if ability.ChannelId == channels[0].Id {
							assert.Equal(t, &priority, ability.Priority)
							assert.Equal(t, weight, ability.Weight)
							assert.True(t, ability.Enabled)
						}
						if ability.ChannelId == channels[1].Id {
							assert.False(t, ability.Enabled)
						}
					}
					for _, group := range []string{"default", "vip", "last-model-group"} {
						cached, _ = model.GetRandomSatisfiedChannel(group, name, 0, nil)
						assert.Nil(t, cached)
					}
					cached, err = model.GetRandomSatisfiedChannel("default", name+"-keep", 0, nil)
					require.NoError(t, err)
					require.NotNil(t, cached)
					pricingAfter, err := model.GetModelPricingSnapshot([]string{name, second.ModelName})
					require.NoError(t, err)
					assert.Equal(t, pricingBefore, pricingAfter)
					require.NoError(t, db.Model(&model.Model{}).Where("id IN ?", []int{first.Id, second.Id}).Count(&count).Error)
					assert.Zero(t, count)
					_, err = model.DeleteModelMetadata([]int{first.Id}, true, false)
					assert.Error(t, err, "stale selections cannot delete newly created records")
				})
			}
			for _, removeChannels := range []bool{false, true} {
				t.Run(fmt.Sprintf("pricing_removal_channels_%t", removeChannels), func(t *testing.T) {
					name := fmt.Sprintf("remove-pricing-%t", removeChannels)
					metadata := model.Model{ModelName: name, NameRule: model.NameRuleExact, Status: 1}
					require.NoError(t, metadata.Insert())
					keep := name + "-keep"
					channel := model.Channel{Name: "Independent pricing removal", Type: 1, Models: name + "," + keep, Group: "pricing-removal", Status: common.ChannelStatusEnabled}
					require.NoError(t, db.Create(&channel).Error)
					require.NoError(t, channel.UpdateAbilities(db))
					model.InitChannelCache()
					baseline, err := model.GetModelPricingSnapshot([]string{name, keep})
					require.NoError(t, err)
					pricing := exprPricing(`tier("base", p * 2 + c * 4)`)
					require.NoError(t, model.UpdateModelPricing([]model.ModelPricingChange{
						{ModelName: name, ExpectedVersion: baseline.EmptyVersion, Pricing: pricing},
						{ModelName: keep, ExpectedVersion: baseline.EmptyVersion, Pricing: exprPricing(`tier("request", fixed(9))`)},
					}))
					before, err := model.GetModelPricingSnapshot([]string{name, keep})
					require.NoError(t, err)
					body := map[string]any{"model_ids": []int{metadata.Id}, "remove_from_channels": removeChannels, "remove_pricing": true}
					for _, single := range []bool{false, true} {
						recorder := modelManagementRequest(t, func(c *gin.Context) {
							c.Set("role", common.RoleAdminUser)
							if single {
								c.Params = gin.Params{{Key: "id", Value: strconv.Itoa(metadata.Id)}}
								DeleteModelMeta(c)
							} else {
								BatchDeleteModelMeta(c)
							}
						}, http.MethodPost, "/api/models/delete?remove_pricing=true", body, nil)
						assert.Equal(t, http.StatusForbidden, recorder.Code, "pricing permissions cannot be bypassed through deletion")
					}
					updates := 0
					require.NoError(t, db.Callback().Update().Before("gorm:update").Register("fail_deleted_pricing", func(tx *gorm.DB) {
						if tx.Statement.Table == "options" {
							updates++
							if updates == 3 {
								_ = tx.AddError(errors.New("injected pricing deletion failure"))
							}
						}
					}))
					_, err = model.DeleteModelMetadata([]int{metadata.Id}, removeChannels, true)
					require.Error(t, err)
					require.NoError(t, db.Callback().Update().Remove("fail_deleted_pricing"))
					after, err := model.GetModelPricingSnapshot([]string{name, keep})
					require.NoError(t, err)
					assert.Equal(t, before, after, "partial option writes roll back")
					assert.Equal(t, billing_setting.BillingModeTieredExpr, billing_setting.GetBillingMode(name), "failed deletion must not publish new runtime pricing")
					var retained model.Model
					require.NoError(t, db.First(&retained, metadata.Id).Error)
					var channelAfter model.Channel
					require.NoError(t, db.First(&channelAfter, channel.Id).Error)
					assert.Equal(t, channel.Models, channelAfter.Models)
					_, err = model.DeleteModelMetadata([]int{metadata.Id, 999999}, removeChannels, true)
					assert.Error(t, err, "a missing model aborts the whole batch")
					recorder := modelManagementRequest(t, BatchDeleteModelMeta, http.MethodPost, "/api/models/delete", body, &response)
					require.True(t, response.Success, recorder.Body.String())
					after, err = model.GetModelPricingSnapshot([]string{name, keep})
					require.NoError(t, err)
					assert.Empty(t, after.Entries[0].Configured)
					assert.Equal(t, before.Entries[1], after.Entries[1], "name rules do not expand pricing deletion")
					assert.Empty(t, billing_setting.GetBillingMode(name))
					_, hasExpr := billing_setting.GetBillingExpr(name)
					assert.False(t, hasExpr)
					require.NoError(t, db.First(&channelAfter, channel.Id).Error)
					expectedModels := channel.Models
					if removeChannels {
						expectedModels = keep
					}
					assert.Equal(t, expectedModels, channelAfter.Models)
					require.NoError(t, db.Model(&model.Model{}).Where("id = ?", metadata.Id).Count(&count).Error)
					assert.Zero(t, count)
				})
			}
			// Removing models from channels edits channel model lists, so it needs channel.write
			// from the user and, for a personal access token, the channel:write scope too.
			t.Run("channel_removal_requires_channel_write", func(t *testing.T) {
				require.NoError(t, db.AutoMigrate(&model.CasbinRule{}, &model.AuthzRole{}))
				common.IsMasterNode = true
				require.NoError(t, authz.Init(db))
				const deniedAdmin, tokenAdmin = 501, 502
				require.NoError(t, authz.SetUserPermissions(deniedAdmin, authz.PermissionsMap{"channel": {"write": false, "sensitive_write": false, "operate": false}}))
				type caller struct {
					id     int
					scopes []string
				}
				callAs := func(who caller, single bool, metadataID int) *httptest.ResponseRecorder {
					body := map[string]any{"model_ids": []int{metadataID}, "remove_from_channels": true}
					return modelManagementRequest(t, func(c *gin.Context) {
						c.Set("id", who.id)
						c.Set("role", common.RoleAdminUser)
						if who.scopes != nil {
							c.Set("use_access_token", true)
							c.Set("access_token_scopes", who.scopes)
						}
						if single {
							c.Params = gin.Params{{Key: "id", Value: strconv.Itoa(metadataID)}}
							DeleteModelMeta(c)
						} else {
							BatchDeleteModelMeta(c)
						}
					}, http.MethodPost, "/api/models/delete?remove_from_channels=true", body, nil)
				}
				for _, single := range []bool{false, true} {
					name := fmt.Sprintf("channel-write-gate-%t", single)
					metadata := model.Model{ModelName: name, NameRule: model.NameRuleExact, Status: 1}
					require.NoError(t, metadata.Insert())
					channel := model.Channel{Name: "Channel write gate", Type: 1, Key: "fixture-key", Models: name + ",kept-model", Group: "default", Status: common.ChannelStatusEnabled}
					require.NoError(t, db.Create(&channel).Error)
					require.NoError(t, channel.UpdateAbilities(db))
					for label, who := range map[string]caller{
						"admin denied channel.write":    {id: deniedAdmin},
						"token scoped to model:write":   {id: tokenAdmin, scopes: []string{"model:write"}},
						"denied admin with full scopes": {id: deniedAdmin, scopes: []string{"model:write", "channel:write"}},
					} {
						recorder := callAs(who, single, metadata.Id)
						assert.Equal(t, http.StatusForbidden, recorder.Code, label)
						var stored model.Channel
						require.NoError(t, db.First(&stored, channel.Id).Error)
						assert.Equal(t, channel.Models, stored.Models, label)
						require.NoError(t, db.Model(&model.Ability{}).Where("channel_id = ? AND model = ?", channel.Id, name).Count(&count).Error)
						assert.EqualValues(t, 1, count, label)
						require.NoError(t, db.Model(&model.Model{}).Where("id = ?", metadata.Id).Count(&count).Error)
						assert.EqualValues(t, 1, count, label)
					}
					recorder := callAs(caller{id: tokenAdmin, scopes: []string{"model:write", "channel:write"}}, single, metadata.Id)
					require.Equal(t, http.StatusOK, recorder.Code)
					assert.Contains(t, recorder.Body.String(), `"updated_channels":1`)
					var stored model.Channel
					require.NoError(t, db.First(&stored, channel.Id).Error)
					assert.Equal(t, "kept-model", stored.Models)
				}
			})
			// The model list and a model's details name the channels that serve it only to callers
			// who may read channels; the others still get the counts.
			t.Run("bound_channels_require_channel_read", func(t *testing.T) {
				require.NoError(t, db.AutoMigrate(&model.CasbinRule{}, &model.AuthzRole{}))
				common.IsMasterNode = true
				require.NoError(t, authz.Init(db))
				const deniedReader, tokenAdmin = 503, 504
				require.NoError(t, authz.SetUserPermissions(deniedReader, authz.PermissionsMap{"channel": {"read": false}}))
				metadata := model.Model{ModelName: "channel-read-gate", NameRule: model.NameRuleExact, Status: 1}
				require.NoError(t, metadata.Insert())
				channel := model.Channel{Name: "Secret upstream route", Type: 1, Key: "fixture-key", Models: metadata.ModelName, Group: "default", Status: common.ChannelStatusEnabled}
				require.NoError(t, db.Create(&channel).Error)
				require.NoError(t, channel.UpdateAbilities(db))
				type caller struct {
					id     int
					scopes []string
				}
				read := func(who caller, single bool) model.Model {
					var response struct {
						Success bool `json:"success"`
						Data    struct {
							model.Model
							Items []model.Model `json:"items"`
						} `json:"data"`
					}
					path := "/api/models/?include_channel_models=true&keyword=" + metadata.ModelName
					modelManagementRequest(t, func(c *gin.Context) {
						c.Set("id", who.id)
						c.Set("role", common.RoleAdminUser)
						if who.scopes != nil {
							c.Set("use_access_token", true)
							c.Set("access_token_scopes", who.scopes)
						}
						if single {
							c.Params = gin.Params{{Key: "id", Value: strconv.Itoa(metadata.Id)}}
							GetModelMeta(c)
						} else {
							SearchModelsMeta(c)
						}
					}, http.MethodGet, path, nil, &response)
					require.True(t, response.Success)
					if single {
						return response.Data.Model
					}
					require.Len(t, response.Data.Items, 1)
					return response.Data.Items[0]
				}
				for _, single := range []bool{false, true} {
					for label, who := range map[string]caller{
						"admin denied channel.read":     {id: deniedReader},
						"token scoped to model:read":    {id: tokenAdmin, scopes: []string{"model:read"}},
						"denied admin with full scopes": {id: deniedReader, scopes: []string{"model:read", "channel:read"}},
					} {
						listed := read(who, single)
						assert.Empty(t, listed.BoundChannels, label)
						assert.Equal(t, 1, listed.AvailableChannelCount, label)
						assert.Equal(t, 1, listed.ConfiguredChannelCount, label)
					}
					listed := read(caller{id: tokenAdmin, scopes: []string{"model:read", "channel:read"}}, single)
					assert.Equal(t, []model.BoundChannel{{Name: "Secret upstream route", Type: 1}}, listed.BoundChannels)
					assert.Equal(t, 1, listed.AvailableChannelCount)
				}
			})
			for _, ids := range [][]int{nil, {0}, {-1}, make([]int, 1001)} {
				_, err := model.DeleteModelMetadata(ids, true, false)
				assert.Error(t, err)
			}
		})
	}
}

func TestSharedModelPluginPricingDatabaseMatrix(t *testing.T) {
	const name = "shared-model::priced"
	const base = `tier("base", u("seconds") * 0.4)`
	const variant = `tier("beta", u("credits") * 2)`
	for _, dialect := range []struct{ kind, env string }{{"sqlite", ""}, {"mysql", "TEST_MYSQL_DSN"}, {"postgres", "TEST_POSTGRES_DSN"}} {
		t.Run(dialect.kind, func(t *testing.T) {
			if dialect.env != "" && os.Getenv(dialect.env) == "" {
				t.Skip("set " + dialect.env + " to run this database")
			}
			db := modelManagementDB(t, dialect.kind, os.Getenv(dialect.env))
			for _, spec := range []struct{ key, field, unit string }{{"matrix-alpha", "seconds", "second"}, {"matrix-beta", "credits", "credit"}} {
				source := fmt.Sprintf(`
		export const meta = {apiVersion:1,key:%q,name:%q,version:"1.0.0",author:{name:"Test"},models:[%q],fetchMode:"per_task",usageSchema:{%s:{type:"number",unit:%q}}};
		export function buildSubmitRequest(){return {};}
		export function parseSubmitResponse(){return {};}
		export function buildQueryRequest(){return {};}
		export function parseTaskResult(){return {};}
		`, spec.key, spec.key, name, spec.field, spec.unit)
				_, err := jsplugin.DefaultRegistry.Register(source, jsplugin.Options{})
				require.NoError(t, err)
				t.Cleanup(func() { _ = jsplugin.DefaultRegistry.Unregister(spec.key) })
				if spec.key == "matrix-alpha" {
					single, err := model.GetModelPricingSnapshot([]string{name})
					require.NoError(t, err)
					require.Len(t, single.Entries[0].PluginVariants, 1, "a sole provider must expose its separate pricing editor")
					assert.Equal(t, "matrix-alpha", single.Entries[0].PluginVariants[0].PluginKey)
				}
			}

			// Representative existing options have no plugin-expression row.
			baseJSON, err := common.Marshal(map[string]string{name: base})
			require.NoError(t, err)
			modeJSON, err := common.Marshal(map[string]string{name: "tiered_expr"})
			require.NoError(t, err)
			require.NoError(t, db.Create(&[]model.Option{
				{Key: "ModelPrice", Value: `{"unrelated-model":0.75}`},
				{Key: "billing_setting.billing_expr", Value: string(baseJSON)},
				{Key: "billing_setting.billing_mode", Value: string(modeJSON)},
			}).Error)
			require.NoError(t, config.GlobalConfig.LoadFromDB(map[string]string{
				"billing_setting.billing_expr": string(baseJSON), "billing_setting.billing_mode": string(modeJSON),
			}))
			before, err := model.GetModelPricingSnapshot([]string{name})
			require.NoError(t, err)
			require.Len(t, before.Entries, 1)
			require.Len(t, before.Entries[0].PluginVariants, 2)
			assert.True(t, before.Entries[0].PluginVariants[0].Compatible)
			assert.False(t, before.Entries[0].PluginVariants[1].Compatible)
			assert.Equal(t, base, before.Entries[0].PluginVariants[1].Effective)
			change := model.ModelPricingChange{ModelName: name, ExpectedVersion: before.Entries[0].Version, Pricing: model.PricingValues{
				"billing_setting.billing_mode": "tiered_expr", "billing_setting.billing_expr": base,
				billing_setting.PluginBillingExprOption: map[string]any{"matrix-beta": variant},
			}}
			require.NoError(t, model.UpdateModelPricing([]model.ModelPricingChange{change}))
			loaded, err := model.GetModelPricingSnapshot([]string{name})
			require.NoError(t, err)
			assert.Equal(t, change.Pricing, loaded.Entries[0].Configured)
			require.Len(t, loaded.Entries[0].PluginVariants, 2)
			assert.True(t, loaded.Entries[0].PluginVariants[0].Compatible)
			assert.Equal(t, base, loaded.Entries[0].PluginVariants[0].Effective)
			assert.True(t, loaded.Entries[0].PluginVariants[1].Compatible)
			assert.Equal(t, variant, loaded.Entries[0].PluginVariants[1].Configured)
			// Ordinary relay pricing and the existing plugin expressions are
			// saved together without changing either plugin's billing contract.
			ordinary := model.ModelPricingChange{ModelName: name, ExpectedVersion: loaded.Entries[0].Version, Pricing: model.PricingValues{
				"billing_setting.billing_mode": "tiered_expr", "billing_setting.billing_expr": `tier("image", fixed(0.04)) * image_count`,
				billing_setting.PluginBillingExprOption: map[string]any{"matrix-alpha": base, "matrix-beta": variant},
			}}
			require.NoError(t, model.UpdateModelPricing([]model.ModelPricingChange{ordinary}))
			separate, err := model.GetModelPricingSnapshot([]string{name})
			require.NoError(t, err)
			assert.Equal(t, ordinary.Pricing, separate.Entries[0].Configured)
			assert.Equal(t, base, separate.Entries[0].PluginVariants[0].Effective)
			assert.Equal(t, variant, separate.Entries[0].PluginVariants[1].Effective)
			// Keep exercising the pre-existing plugin-default configuration below.
			change.ExpectedVersion = separate.Entries[0].Version
			require.NoError(t, model.UpdateModelPricing([]model.ModelPricingChange{change}))
			var flat map[string]string
			require.NoError(t, common.UnmarshalJsonStr(loaded.Options[billing_setting.PluginBillingExprOption], &flat))
			assert.Equal(t, map[string]string{"matrix-beta::" + name: variant}, flat)
			all, err := model.GetModelPricingSnapshot(nil)
			require.NoError(t, err)
			for _, entry := range all.Entries {
				assert.NotEqual(t, "matrix-beta::"+name, entry.ModelName)
			}
			unrelated, err := model.GetModelPricingSnapshot([]string{"unrelated-model"})
			require.NoError(t, err)
			assert.Empty(t, unrelated.Entries[0].Configured, "a removed legacy price row is not pricing")
			assert.NotContains(t, billing_setting.GetPricingSyncData(), "plugin_billing_expr")
			assert.NotContains(t, billing_setting.GetPricingSyncData()["billing_expr"], "matrix-beta::"+name)
			// Restart/re-read is idempotent; a second save based on its version succeeds.
			require.NoError(t, db.AutoMigrate(&model.Option{}))
			change.ExpectedVersion = loaded.Entries[0].Version
			require.NoError(t, model.UpdateModelPricing([]model.ModelPricingChange{change}))
			repeated, err := model.GetModelPricingSnapshot([]string{name})
			require.NoError(t, err)
			assert.Equal(t, loaded.Entries[0].Version, repeated.Entries[0].Version)
			// Changing only the provider price changes the model version.
			change.Pricing[billing_setting.PluginBillingExprOption] = map[string]any{"matrix-beta": `tier("free", u("credits") * 0)`}
			require.NoError(t, model.UpdateModelPricing([]model.ModelPricingChange{change}))
			updated, err := model.GetModelPricingSnapshot([]string{name})
			require.NoError(t, err)
			assert.NotEqual(t, loaded.Entries[0].Version, updated.Entries[0].Version)
			assert.ErrorIs(t, model.UpdateModelPricing([]model.ModelPricingChange{change}), model.ErrModelPricingConflict)
			// The legacy option API validates the full draft and cannot drop a required override.
			response := modelManagementRequest(t, UpdateOption, http.MethodPut, "/api/option/", OptionUpdateRequest{Key: billing_setting.PluginBillingExprOption, Value: `{}`}, nil)
			assert.Contains(t, response.Body.String(), `"success":false`)
			assert.Contains(t, response.Body.String(), "matrix-beta")
			afterFailure, err := model.GetModelPricingSnapshot([]string{name})
			require.NoError(t, err)
			assert.Equal(t, updated.Entries[0].Version, afterFailure.Entries[0].Version)
			// Model-level legacy saves also skip providers with a stored override.
			response = modelManagementRequest(t, UpdateOption, http.MethodPut, "/api/option/", OptionUpdateRequest{Key: "billing_setting.billing_expr", Value: string(baseJSON)}, nil)
			assert.Contains(t, response.Body.String(), `"success":true`)
			flat["matrix-beta::"+name] = variant
			raw, err := common.Marshal(flat)
			require.NoError(t, err)
			response = modelManagementRequest(t, UpdateOption, http.MethodPut, "/api/option/", OptionUpdateRequest{Key: billing_setting.PluginBillingExprOption, Value: string(raw)}, nil)
			assert.Contains(t, response.Body.String(), `"success":true`)
			final, err := model.GetModelPricingSnapshot([]string{name})
			require.NoError(t, err)
			assert.Equal(t, variant, final.Entries[0].PluginVariants[1].Effective)
			// A provider may disappear without making every legacy price save fail.
			require.NoError(t, jsplugin.DefaultRegistry.Unregister("matrix-beta"))
			stale, err := model.GetModelPricingSnapshot([]string{name})
			require.NoError(t, err)
			require.Len(t, stale.Entries[0].PluginVariants, 2)
			assert.True(t, stale.Entries[0].PluginVariants[1].Stale)
			assert.Equal(t, variant, stale.Entries[0].PluginVariants[1].Configured)
			assert.Empty(t, stale.Entries[0].PluginVariants[1].Effective)
			_, err = model.PreviewModelPricing(name, stale.Entries[0].Configured)
			require.NoError(t, err)
			response = modelManagementRequest(t, UpdateOption, http.MethodPut, "/api/option/", OptionUpdateRequest{Key: "billing_setting.billing_expr", Value: string(baseJSON)}, nil)
			assert.Contains(t, response.Body.String(), `"success":true`)
			final, err = model.GetModelPricingSnapshot([]string{name})
			require.NoError(t, err)
			assert.Equal(t, variant, final.Entries[0].PluginVariants[1].Configured)
			// The versioned save also preserves an unchanged stale expression.
			change = model.ModelPricingChange{ModelName: name, ExpectedVersion: final.Entries[0].Version, Pricing: final.Entries[0].Configured}
			require.NoError(t, model.UpdateModelPricing([]model.ModelPricingChange{change}))
			change.Pricing[billing_setting.PluginBillingExprOption] = map[string]any{"matrix-beta": "1"}
			// Even if this process's cache is ahead of storage, a changed stale
			// override is validated against the locked database value.
			tamperedJSON, err := common.Marshal(map[string]string{"matrix-beta::" + name: "1"})
			require.NoError(t, err)
			require.NoError(t, config.GlobalConfig.LoadFromDB(map[string]string{billing_setting.PluginBillingExprOption: string(tamperedJSON)}))
			require.ErrorContains(t, model.UpdateModelPricing([]model.ModelPricingChange{change}), "does not declare this model")
			require.NoError(t, config.GlobalConfig.LoadFromDB(map[string]string{billing_setting.PluginBillingExprOption: final.Options[billing_setting.PluginBillingExprOption]}))
			// Updating a plugin to stop declaring this model also leaves the
			// stored override visible and inert, even with no active providers.
			_, err = jsplugin.DefaultRegistry.Register(`
export const meta = {apiVersion:1,key:"matrix-beta",name:"Beta updated",version:"2.0.0",author:{name:"Test"},models:["replacement-model"],fetchMode:"per_task",usageSchema:{credits:{type:"number",unit:"credit"}}};
export function buildSubmitRequest(){return {};}
export function parseSubmitResponse(){return {};}
export function buildQueryRequest(){return {};}
export function parseTaskResult(){return {};}
`, jsplugin.Options{})
			require.NoError(t, err)
			require.NoError(t, jsplugin.DefaultRegistry.Unregister("matrix-alpha"))
			stale, err = model.GetModelPricingSnapshot([]string{name})
			require.NoError(t, err)
			require.Len(t, stale.Entries[0].PluginVariants, 1)
			assert.True(t, stale.Entries[0].PluginVariants[0].Stale)
			assert.Equal(t, "Beta updated", stale.Entries[0].PluginVariants[0].PluginName)
			require.NoError(t, model.UpdateModelPricingOptions(map[string]string{"billing_setting.billing_expr": string(baseJSON)}))
			// Removing just the stale override succeeds and leaves other prices.
			response = modelManagementRequest(t, UpdateOption, http.MethodPut, "/api/option/", OptionUpdateRequest{Key: billing_setting.PluginBillingExprOption, Value: `{}`}, nil)
			assert.Contains(t, response.Body.String(), `"success":true`)
			final, err = model.GetModelPricingSnapshot([]string{name})
			require.NoError(t, err)
			assert.Empty(t, final.Entries[0].PluginVariants)
			assert.Equal(t, base, final.Entries[0].Configured["billing_setting.billing_expr"])
			// A complete reset removes all provider keys, including models containing ::.
			require.NoError(t, model.UpdateModelPricing([]model.ModelPricingChange{{ModelName: name, ExpectedVersion: final.Entries[0].Version, Reset: true}}))
			final, err = model.GetModelPricingSnapshot([]string{name})
			require.NoError(t, err)
			assert.Empty(t, final.Entries[0].Configured)
			assert.Equal(t, "{}", final.Options[billing_setting.PluginBillingExprOption])
		})
	}
}

func TestCatalogNamesAreTrimmedBoundedAndFreeOfHiddenCharacters(t *testing.T) {
	for _, dialect := range []struct{ kind, env string }{{"sqlite", ""}, {"mysql", "TEST_MYSQL_DSN"}, {"postgres", "TEST_POSTGRES_DSN"}} {
		t.Run(dialect.kind, func(t *testing.T) {
			if dialect.env != "" && os.Getenv(dialect.env) == "" {
				t.Skip("set " + dialect.env + " to run this database")
			}
			testCatalogNames(t, modelManagementDB(t, dialect.kind, os.Getenv(dialect.env)))
		})
	}
}

func testCatalogNames(t *testing.T, database *gorm.DB) {
	require.NoError(t, database.AutoMigrate(&model.SubscriptionPlan{}))
	type response struct {
		Success bool   `json:"success"`
		Message string `json:"message"`
	}
	for name, invalid := range map[string]string{
		"blank":          " ",
		"too long":       strings.Repeat("m", 129),
		"direction swap": "\u202eevil",
		"control":        "bad\x00name",
		"line break":     "two\nlines",
	} {
		var modelResult, planResult response
		modelManagementRequest(t, CreateModelMeta, http.MethodPost, "/api/models/", map[string]any{"model_name": invalid}, &modelResult)
		modelManagementRequest(t, AdminCreateSubscriptionPlan, http.MethodPost, "/api/subscription/admin/plans", map[string]any{"plan": map[string]any{"title": invalid, "price_amount": 1, "duration_unit": "month", "duration_value": 1}}, &planResult)
		assert.False(t, modelResult.Success, "model %s", name)
		assert.False(t, planResult.Success, "plan %s", name)
	}
	var count int64
	require.NoError(t, database.Model(&model.Model{}).Count(&count).Error)
	assert.Zero(t, count)
	require.NoError(t, database.Model(&model.SubscriptionPlan{}).Count(&count).Error)
	assert.Zero(t, count)

	var created response
	modelManagementRequest(t, CreateModelMeta, http.MethodPost, "/api/models/", map[string]any{"model_name": "  gpt-catalog  "}, &created)
	require.True(t, created.Success, created.Message)
	var stored model.Model
	require.NoError(t, database.First(&stored).Error)
	assert.Equal(t, "gpt-catalog", stored.ModelName)

	// The longest accepted name fits the column on every database.
	longest := strings.Repeat("ж", common.CatalogNameMaxLength)
	modelManagementRequest(t, CreateModelMeta, http.MethodPost, "/api/models/", map[string]any{"model_name": longest}, &created)
	require.True(t, created.Success, created.Message)
	var storedLongest model.Model
	require.NoError(t, database.Where("model_name = ?", longest).First(&storedLongest).Error)
	assert.Equal(t, longest, storedLongest.ModelName)
}

func TestModelIconAndTagsAreBoundedToTheirColumns(t *testing.T) {
	for _, dialect := range []struct{ kind, env string }{{"sqlite", ""}, {"mysql", "TEST_MYSQL_DSN"}, {"postgres", "TEST_POSTGRES_DSN"}} {
		t.Run(dialect.kind, func(t *testing.T) {
			if dialect.env != "" && os.Getenv(dialect.env) == "" {
				t.Skip("set " + dialect.env + " to run this database")
			}
			database := modelManagementDB(t, dialect.kind, os.Getenv(dialect.env))
			type response struct {
				Success    bool   `json:"success"`
				Message    string `json:"message"`
				MessageKey string `json:"message_key"`
			}
			for name, tc := range map[string]struct {
				body map[string]any
				key  string
			}{
				"icon": {map[string]any{"model_name": "long-icon", "icon": strings.Repeat("i", model.ModelIconMaxLength+1)}, "Icon must be {{count}} characters or fewer"},
				"tags": {map[string]any{"model_name": "long-tags", "tags": strings.Repeat("t,", 128)}, "Tags must be {{count}} characters or fewer in total"},
			} {
				var result response
				modelManagementRequest(t, CreateModelMeta, http.MethodPost, "/api/models/", tc.body, &result)
				assert.False(t, result.Success, name)
				assert.Equal(t, tc.key, result.MessageKey, name)
			}
			var count int64
			require.NoError(t, database.Model(&model.Model{}).Count(&count).Error)
			assert.Zero(t, count)

			// The longest accepted values fit the columns on every database.
			icon := strings.Repeat("ж", model.ModelIconMaxLength)
			tags := strings.Repeat("ж", model.ModelTagsMaxLength)
			var created response
			modelManagementRequest(t, CreateModelMeta, http.MethodPost, "/api/models/", map[string]any{"model_name": "longest", "icon": icon, "tags": tags}, &created)
			require.True(t, created.Success, created.Message)
			var stored model.Model
			require.NoError(t, database.Where("model_name = ?", "longest").First(&stored).Error)
			assert.Equal(t, icon, stored.Icon)
			assert.Equal(t, tags, stored.Tags)

			var updated response
			modelManagementRequest(t, UpdateModelMeta, http.MethodPut, "/api/models/", map[string]any{"id": stored.Id, "model_name": "longest", "tags": tags + "x"}, &updated)
			assert.False(t, updated.Success)
			require.NoError(t, database.First(&stored, stored.Id).Error)
			assert.Equal(t, tags, stored.Tags)
		})
	}
}

// Removing a model's pricing is a pricing change. A root access token needs
// option:write for it, as for every other pricing change; model:write is not enough.
func TestRemovingModelPricingNeedsTheOptionWriteScope(t *testing.T) {
	for _, single := range []bool{false, true} {
		recorder := httptest.NewRecorder()
		c, _ := gin.CreateTestContext(recorder)
		c.Request = httptest.NewRequest(http.MethodPost, "/api/models/delete?remove_pricing=true", strings.NewReader(`{"model_ids":[1],"remove_pricing":true}`))
		c.Set("role", common.RoleRootUser)
		c.Set("use_access_token", true)
		c.Set("access_token_scopes", []string{"model:write"})
		if single {
			c.Params = gin.Params{{Key: "id", Value: "1"}}
			DeleteModelMeta(c)
		} else {
			BatchDeleteModelMeta(c)
		}
		assert.Equal(t, http.StatusForbidden, recorder.Code, "single=%t", single)
	}
}

func TestModelMetadataEditsAcrossSessions(t *testing.T) {
	for _, dialect := range []struct{ kind, env string }{{"sqlite", ""}, {"mysql", "TEST_MYSQL_DSN"}, {"postgres", "TEST_POSTGRES_DSN"}} {
		t.Run(dialect.kind, func(t *testing.T) {
			if dialect.env != "" && os.Getenv(dialect.env) == "" {
				t.Skip("set " + dialect.env + " to run this database")
			}
			db := modelManagementDB(t, dialect.kind, os.Getenv(dialect.env))
			type response struct {
				Success bool
				Code    string
				Data    struct {
					ID      int
					Version string `json:"record_version"`
				}
			}
			const path = "/api/models/"
			body := gin.H{"model_name": "two-editors", "description": "First", "status": 1}
			var created response
			modelManagementRequest(t, CreateModelMeta, http.MethodPost, path, body, &created)
			require.True(t, created.Success)
			id := created.Data.ID
			get := func(c *gin.Context) {
				c.Params = gin.Params{{Key: "id", Value: strconv.Itoa(id)}}
				GetModelMeta(c)
			}
			var opened response
			modelManagementRequest(t, get, http.MethodGet, path+strconv.Itoa(id), nil, &opened)
			require.True(t, opened.Success)
			require.NotEmpty(t, opened.Data.Version)
			assert.Equal(t, created.Data.Version, opened.Data.Version)

			body["id"] = id
			body["record_version"] = opened.Data.Version
			body["description"] = "Second"
			var edited response
			modelManagementRequest(t, UpdateModelMeta, http.MethodPut, path, body, &edited)
			require.True(t, edited.Success)
			require.NotEmpty(t, edited.Data.Version)
			assert.NotEqual(t, opened.Data.Version, edited.Data.Version)
			conflict := func() {
				t.Helper()
				var result response
				r := modelManagementRequest(t, UpdateModelMeta, http.MethodPut, path, body, &result)
				assert.Equal(t, http.StatusConflict, r.Code)
				assert.Equal(t, "MODEL_CONFLICT", result.Code)
				assert.False(t, result.Success)
			}
			body["description"], body["tags"] = "First", "gold"
			conflict()
			var saved model.Model
			require.NoError(t, db.First(&saved, id).Error)
			assert.Equal(t, "Second", saved.Description)
			assert.Empty(t, saved.Tags)

			body["description"], body["record_version"] = "Second", edited.Data.Version
			var retried response
			modelManagementRequest(t, UpdateModelMeta, http.MethodPut, path, body, &retried)
			require.True(t, retried.Success)
			require.NotEmpty(t, retried.Data.Version)
			body["record_version"] = retried.Data.Version
			visibility := func() (int, response) {
				t.Helper()
				var result response
				r := modelManagementRequest(t, UpdateModelMeta, http.MethodPut, path+"?status_only=true", gin.H{"id": id, "status": 0}, &result)
				return r.Code, result
			}
			for range 2 {
				code, result := visibility()
				require.Equal(t, http.StatusOK, code)
				require.True(t, result.Success)
			}
			conflict()
			require.NoError(t, db.First(&saved, id).Error)
			assert.Equal(t, 0, saved.Status)
			assert.Equal(t, "gold", saved.Tags)

			delete(body, "record_version")
			body["tags"] = "legacy"
			var legacy response
			modelManagementRequest(t, UpdateModelMeta, http.MethodPut, path, body, &legacy)
			require.True(t, legacy.Success)
			require.NoError(t, db.First(&saved, id).Error)
			assert.Equal(t, "legacy", saved.Tags)
			require.NoError(t, db.Delete(&saved).Error)
			replacement := model.Model{ModelName: saved.ModelName, Description: "Replacement", Status: 1}
			require.NoError(t, replacement.Insert())
			body["record_version"] = legacy.Data.Version
			conflict()
			code, result := visibility()
			assert.Equal(t, http.StatusConflict, code)
			assert.False(t, result.Success)
			assert.Equal(t, "MODEL_CONFLICT", result.Code)
			require.NoError(t, db.First(&replacement, replacement.Id).Error)
			assert.Equal(t, "Replacement", replacement.Description)
			assert.Equal(t, 1, replacement.Status)
		})
	}
}

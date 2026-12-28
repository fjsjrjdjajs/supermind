package controller

import (
	"bytes"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/SuperMind/supermind/common"
	"github.com/SuperMind/supermind/model"
	"github.com/SuperMind/supermind/setting/console_setting"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestConsoleListSaveRejectsStaleContent(t *testing.T) {
	db := setupManageUserTestDB(t)
	require.NoError(t, db.AutoMigrate(&model.Option{}, &model.SystemTask{}))
	previous, config := common.OptionMap, *console_setting.GetConsoleSetting()
	common.OptionMap = map[string]string{}
	t.Cleanup(func() { common.OptionMap = previous; *console_setting.GetConsoleSetting() = config })
	for _, tc := range []struct{ key, entry string }{
		{"console_setting.faq", `[{"question":"Q","answer":"A"}]`},
		{"console_setting.announcements", `[{"content":"New","publishDate":"2020-04-02T10:00:00Z"}]`},
		{"console_setting.api_info", `[{"url":"https://host.example","route":"EU","description":"EU API","color":"blue"}]`},
		{"console_setting.uptime_kuma_groups", `[{"categoryName":"East","url":"https://example.com","slug":"eu"}]`},
	} {
		t.Run(tc.key, func(t *testing.T) {
			save := func(from, to string) *httptest.ResponseRecorder {
				body, err := common.Marshal(map[string]string{"key": tc.key, "value": to, "expected_value": from})
				require.NoError(t, err)
				rec := httptest.NewRecorder()
				ctx, _ := gin.CreateTestContext(rec)
				ctx.Request = httptest.NewRequest(http.MethodPut, "/api/option/", bytes.NewReader(body))
				ctx.Set("id", 1)
				ctx.Set("role", common.RoleRootUser)
				UpdateOption(ctx)
				return rec
			}
			first := save("", tc.entry)
			require.Contains(t, first.Body.String(), `"success":true`)
			stale := save("", "[]")
			assert.Equal(t, http.StatusConflict, stale.Code)
			assert.Contains(t, stale.Body.String(), `"success":false`)
			assert.Equal(t, tc.entry, common.OptionMap[tc.key])
			var stored model.Option
			require.NoError(t, db.Where(&model.Option{Key: tc.key}).First(&stored).Error)
			assert.Equal(t, tc.entry, stored.Value)
			require.Contains(t, save(tc.entry, "[]").Body.String(), `"success":true`)
		})
	}
}

package controller

import (
	"bytes"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"

	"github.com/SuperMind/supermind/common"
	"github.com/SuperMind/supermind/middleware"
	"github.com/SuperMind/supermind/model"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestRedemptionCleanupStatus(t *testing.T) {
	for _, dialect := range []string{"sqlite", "mysql", "postgres"} {
		t.Run(dialect, func(t *testing.T) {
			dsn := os.Getenv("TEST_" + strings.ToUpper(dialect) + "_DSN")
			if dialect != "sqlite" && dsn == "" {
				t.Skip("test database not configured")
			}
			db, _ := newAuditTestDatabase(t, dialect, dsn)
			require.NoError(t, db.AutoMigrate(&model.Redemption{}))
			previous := model.DB
			model.DB = db
			t.Cleanup(func() { model.DB = previous })

			now := common.GetTimestamp()
			status, err := model.GetRedemptionCleanupStatus(now)
			require.NoError(t, err)
			assert.False(t, status.HasInvalid)
			assert.Zero(t, status.NextExpiryIn)

			expires := now + 3600
			require.NoError(t, db.Create(&[]model.Redemption{
				{Key: "permanent", Status: common.RedemptionCodeStatusEnabled},
				{Key: "later", Status: common.RedemptionCodeStatusEnabled, ExpiredTime: expires + 60},
				{Key: "first", Status: common.RedemptionCodeStatusEnabled, ExpiredTime: expires},
			}).Error)
			status, err = model.GetRedemptionCleanupStatus(expires)
			require.NoError(t, err)
			assert.False(t, status.HasInvalid)
			assert.EqualValues(t, 1, status.NextExpiryIn)
			status, err = model.GetRedemptionCleanupStatus(expires + 1)
			require.NoError(t, err)
			assert.True(t, status.HasInvalid)

			for _, code := range []model.Redemption{
				{Key: "expired", Status: common.RedemptionCodeStatusEnabled, ExpiredTime: now - 1},
				{Key: "used", Status: common.RedemptionCodeStatusUsed},
				{Key: "disabled", Status: common.RedemptionCodeStatusDisabled, ExpiredTime: expires},
			} {
				require.NoError(t, db.Create(&code).Error)
				status, err = model.GetRedemptionCleanupStatus(now)
				require.NoError(t, err)
				assert.True(t, status.HasInvalid)
				assert.EqualValues(t, 3601, status.NextExpiryIn, "a removable code must not hide another code's upcoming expiry")
				removed, err := model.DeleteInvalidRedemptions()
				require.NoError(t, err)
				assert.EqualValues(t, 1, removed)
				status, err = model.GetRedemptionCleanupStatus(now)
				require.NoError(t, err)
				assert.False(t, status.HasInvalid)
				assert.EqualValues(t, 3601, status.NextExpiryIn)
			}
		})
	}
}

func TestDeleteRedemptionBatch(t *testing.T) {
	for _, dialect := range []string{"sqlite", "mysql", "postgres"} {
		t.Run(dialect, func(t *testing.T) {
			dbType := common.DatabaseTypeSQLite
			dsn := ""
			switch dialect {
			case "mysql":
				dsn = os.Getenv("TEST_MYSQL_DSN")
				dbType = common.DatabaseTypeMySQL
			case "postgres":
				dsn = os.Getenv("TEST_POSTGRES_DSN")
				dbType = common.DatabaseTypePostgreSQL
			}
			if dialect != "sqlite" && dsn == "" {
				t.Skip("TEST_" + strings.ToUpper(dialect) + "_DSN is not configured")
			}
			// Each case gets its own main and log databases, so the audit rows
			// must reach the configured log store.
			db, _ := newAuditTestDatabase(t, dialect, dsn)
			logDB, _ := newAuditTestDatabase(t, dialect, dsn)
			var version string
			query := "SELECT version()"
			if dialect == "sqlite" {
				query = "SELECT sqlite_version()"
			}
			require.NoError(t, db.Raw(query).Scan(&version).Error)
			t.Logf("database version: %s", version)
			previousDB, previousLogDB := model.DB, model.LOG_DB
			previousMain, previousLog := common.MainDatabaseType(), common.LogDatabaseType()
			previousRedis := common.RedisEnabled
			model.DB, model.LOG_DB = db, logDB
			common.SetDatabaseTypes(dbType, dbType)
			common.RedisEnabled = false
			t.Cleanup(func() {
				model.DB, model.LOG_DB = previousDB, previousLogDB
				common.SetDatabaseTypes(previousMain, previousLog)
				common.RedisEnabled = previousRedis
			})
			require.NoError(t, db.AutoMigrate(&model.User{}, &model.UserAccessToken{}, &model.Redemption{}))
			require.NoError(t, logDB.AutoMigrate(&model.AuditLog{}))
			admin := model.User{Username: "redemption-audit-admin", Password: "unused", Role: common.RoleAdminUser, Status: common.UserStatusEnabled, Group: "default"}
			require.NoError(t, db.Create(&admin).Error)
			token, _ := createScopedAccessToken(t, admin.Id, 0, "redemption:write")
			codes := make([]model.Redemption, 16)
			for index := range codes {
				codes[index] = model.Redemption{Name: "selected", Key: fmt.Sprintf("%032d", index+1), Quota: 100, Status: common.RedemptionCodeStatusEnabled}
			}
			codes[1].Status = common.RedemptionCodeStatusUsed
			codes[15].Name = "unselected"
			codes[15].Status = common.RedemptionCodeStatusDisabled
			require.NoError(t, model.DB.Create(&codes).Error)
			router := gin.New()
			router.Use(middleware.RequestId())
			router.POST("/api/redemption/batch", middleware.AdminAuth(), DeleteRedemptionBatch)

			overLimit := make([]int, 1001)
			for index := range overLimit {
				overLimit[index] = codes[0].Id
			}
			oversized, err := common.Marshal(map[string]any{"ids": overLimit})
			require.NoError(t, err)
			for _, body := range []string{"{}", `{"ids":[]}`, `{"ids":null}`, `{"ids":[0]}`, `{"ids":[1,-1]}`, `{"ids":["1"]}`, "{", string(oversized)} {
				t.Run("invalid_"+body[:min(len(body), 30)], func(t *testing.T) {
					response := httptest.NewRecorder()
					request := httptest.NewRequest(http.MethodPost, "/api/redemption/batch", bytes.NewBufferString(body))
					request.Header.Set("Authorization", "Bearer "+token)
					router.ServeHTTP(response, request)
					var result struct {
						Success bool `json:"success"`
					}
					require.NoError(t, common.Unmarshal(response.Body.Bytes(), &result))
					assert.False(t, result.Success)
					var count int64
					require.NoError(t, model.DB.Model(&model.Redemption{}).Count(&count).Error)
					assert.EqualValues(t, 16, count)
					var events []model.AuditLog
					require.NoError(t, logDB.Where("request_id = ? AND category = ?", response.Header().Get(common.RequestIdKey), model.AuditCategoryOperation).Find(&events).Error)
					require.Len(t, events, 1)
					assert.False(t, events[0].Success)
					assert.Equal(t, "redemption.delete_batch", events[0].Action)
				})
			}
			_, err = model.BatchDeleteRedemptions(nil)
			require.Error(t, err)
			requestedIDs := make([]int, 0, 17)
			for _, code := range codes[:15] {
				requestedIDs = append(requestedIDs, code.Id)
			}
			requestedIDs = append(requestedIDs, codes[0].Id, 999999)
			payload, err := common.Marshal(map[string]any{"ids": requestedIDs})
			require.NoError(t, err)
			for _, expectedCount := range []int64{15, 0} {
				response := httptest.NewRecorder()
				request := httptest.NewRequest(http.MethodPost, "/api/redemption/batch", bytes.NewReader(payload))
				request.Header.Set("Authorization", "Bearer "+token)
				router.ServeHTTP(response, request)
				assert.Equal(t, http.StatusOK, response.Code)
				var result struct {
					Success bool  `json:"success"`
					Data    int64 `json:"data"`
				}
				require.NoError(t, common.Unmarshal(response.Body.Bytes(), &result))
				assert.True(t, result.Success)
				assert.Equal(t, expectedCount, result.Data)
				var events []model.AuditLog
				require.NoError(t, logDB.Where("request_id = ? AND category = ?", response.Header().Get(common.RequestIdKey), model.AuditCategoryOperation).Find(&events).Error)
				require.Len(t, events, 1, "one operation event, without a duplicate single-delete fallback")
				event := events[0]
				assert.Equal(t, "redemption.delete_batch", event.Action)
				assert.Equal(t, fmt.Sprintf("Batch deleted %d redemption codes", expectedCount), event.Content)
				assert.True(t, event.Success)
				assert.Equal(t, admin.Id, event.UserId)
				assert.Equal(t, "/api/redemption/batch", event.Route)
				require.NotNil(t, event.Other.Op)
				encoded, err := common.Marshal(event.Other.Op.Params)
				require.NoError(t, err)
				var params struct {
					Count int64 `json:"count"`
					Total int   `json:"total"`
					IDs   []int `json:"requested_redemption_ids"`
				}
				require.NoError(t, common.Unmarshal(encoded, &params))
				assert.Equal(t, expectedCount, params.Count)
				assert.Equal(t, len(requestedIDs), params.Total)
				assert.Equal(t, requestedIDs, params.IDs)
				encoded, err = common.Marshal(event)
				require.NoError(t, err)
				assert.NotContains(t, string(encoded), token)
				for _, code := range codes {
					assert.NotContains(t, string(encoded), code.Key)
				}
			}
			var active []model.Redemption
			require.NoError(t, model.DB.Find(&active).Error)
			require.Len(t, active, 1)
			assert.Equal(t, codes[15], active[0])
			var all []model.Redemption
			require.NoError(t, model.DB.Unscoped().Order("id").Find(&all).Error)
			require.Len(t, all, 16)
			for _, code := range all[:15] {
				assert.True(t, code.DeletedAt.Valid)
			}
			assert.False(t, all[15].DeletedAt.Valid)
		})
	}
}

// A failed redemption is logged for investigation, but never with the code: a
// code that failed for a transient reason is still worth its quota to anyone
// who can read the server log.
func TestFailedRedemptionDoesNotLogTheCode(t *testing.T) {
	db := setupManageUserTestDB(t)
	require.NoError(t, db.AutoMigrate(&model.Redemption{}))
	user := model.User{Username: "redeem-log-user", Password: "unused", Role: common.RoleCommonUser, Status: common.UserStatusEnabled, Group: "default"}
	require.NoError(t, db.Create(&user).Error)
	const code = "0123456789abcdef0123456789abcdef"
	require.NoError(t, db.Create(&model.Redemption{Key: code, Name: "expired", Status: common.RedemptionCodeStatusEnabled, Quota: 100, ExpiredTime: 1}).Error)

	var logs bytes.Buffer
	previousWriter, previousErrorWriter := gin.DefaultWriter, gin.DefaultErrorWriter
	gin.DefaultWriter, gin.DefaultErrorWriter = &logs, &logs
	t.Cleanup(func() { gin.DefaultWriter, gin.DefaultErrorWriter = previousWriter, previousErrorWriter })

	recorder := httptest.NewRecorder()
	ctx, _ := gin.CreateTestContext(recorder)
	ctx.Request = httptest.NewRequest(http.MethodPost, "/api/user/topup", strings.NewReader(`{"key":"`+code+`"}`))
	ctx.Request.Header.Set("Content-Type", "application/json")
	ctx.Set("id", user.Id)
	TopUp(ctx)

	assert.Contains(t, recorder.Body.String(), `"success":false`)
	assert.Contains(t, logs.String(), "failed to redeem")
	assert.NotContains(t, logs.String(), code)
}

// A redemption code credits quota the way a direct adjustment does: an administrator's code
// cannot credit the administrator or an account of the same or a higher role, while root's codes
// and codes redeemed by common users work as before. An administrator who edits a code becomes
// its issuer, so re-enabling or raising a code root issued does not let them redeem it either.
func TestRedemptionCodesCannotCreditTheIssuerOrHigherRoles(t *testing.T) {
	db := setupManageUserTestDB(t)
	require.NoError(t, db.AutoMigrate(&model.Redemption{}))
	account := func(name string, role int) model.User {
		user := model.User{Username: name, Password: "unused", Role: role, Status: common.UserStatusEnabled, Group: "default", AffCode: name}
		require.NoError(t, db.Create(&user).Error)
		return user
	}
	root := account("redeem-root", common.RoleRootUser)
	admin := account("redeem-admin", common.RoleAdminUser)
	peer := account("redeem-peer", common.RoleAdminUser)
	member := account("redeem-member", common.RoleCommonUser)
	codes := 0
	issue := func(issuer int) string {
		codes++
		key := fmt.Sprintf("%032d", codes)
		require.NoError(t, db.Create(&model.Redemption{UserId: issuer, Key: key, Name: "role-rule", Status: common.RedemptionCodeStatusEnabled, Quota: 100}).Error)
		return key
	}
	for _, tc := range []struct {
		name             string
		issuer, redeemer int
		allowed          bool
	}{
		{"an administrator redeems their own code", admin.Id, admin.Id, false},
		{"a peer administrator redeems it", admin.Id, peer.Id, false},
		{"root redeems an administrator's code", admin.Id, root.Id, false},
		{"a common user redeems an administrator's code", admin.Id, member.Id, true},
		{"a common user redeems a code whose issuer is gone", 0, member.Id, true},
		{"an administrator redeems a code whose issuer is gone", 0, admin.Id, false},
		{"an administrator redeems root's code", root.Id, admin.Id, true},
		{"root redeems its own code", root.Id, root.Id, true},
	} {
		quota, err := model.Redeem(issue(tc.issuer), tc.redeemer)
		if tc.allowed {
			assert.NoError(t, err, tc.name)
			assert.Equal(t, 100, quota, tc.name)
		} else {
			assert.ErrorIs(t, err, model.ErrRedeemFailed, tc.name)
		}
	}
	var credited model.User
	require.NoError(t, db.First(&credited, admin.Id).Error)
	assert.Equal(t, 100, credited.Quota, "only root's code credited the administrator")

	update := func(query, body string) string {
		recorder := httptest.NewRecorder()
		ctx, _ := gin.CreateTestContext(recorder)
		ctx.Request = httptest.NewRequest(http.MethodPut, "/api/redemption/"+query, strings.NewReader(body))
		ctx.Request.Header.Set("Content-Type", "application/json")
		ctx.Set("id", admin.Id)
		ctx.Set("role", common.RoleAdminUser)
		UpdateRedemption(ctx)
		return recorder.Body.String()
	}

	// A used code cannot be switched back on, so nobody can redeem it a second time and its
	// redeemer and redemption time are kept.
	used := issue(root.Id)
	_, err := model.Redeem(used, member.Id)
	require.NoError(t, err)
	var usedCode model.Redemption
	require.NoError(t, db.Where(&model.Redemption{Key: used}).First(&usedCode).Error)
	require.Equal(t, common.RedemptionCodeStatusUsed, usedCode.Status)
	for _, status := range []int{common.RedemptionCodeStatusEnabled, common.RedemptionCodeStatusDisabled} {
		body := update("?status_only=1", fmt.Sprintf(`{"id":%d,"status":%d}`, usedCode.Id, status))
		assert.Contains(t, body, `"success":false`, status)
	}
	var afterRefusal model.Redemption
	require.NoError(t, db.First(&afterRefusal, usedCode.Id).Error)
	assert.Equal(t, common.RedemptionCodeStatusUsed, afterRefusal.Status)
	assert.Equal(t, member.Id, afterRefusal.UsedUserId)
	assert.Equal(t, usedCode.RedeemedTime, afterRefusal.RedeemedTime)
	assert.Equal(t, root.Id, afterRefusal.UserId, "a refused change does not make the administrator its issuer")
	for _, redeemer := range []int{admin.Id, member.Id} {
		_, err := model.Redeem(used, redeemer)
		assert.ErrorIs(t, err, model.ErrRedeemFailed)
	}

	// The administrator raises a code root issued; it no longer credits them.
	raised := issue(root.Id)
	var raisedCode model.Redemption
	require.NoError(t, db.Where(&model.Redemption{Key: raised}).First(&raisedCode).Error)
	require.Contains(t, update("", fmt.Sprintf(`{"id":%d,"name":"raised","quota":500}`, raisedCode.Id)), `"success":true`)
	_, err = model.Redeem(raised, admin.Id)
	assert.ErrorIs(t, err, model.ErrRedeemFailed)
	quota, err := model.Redeem(raised, member.Id)
	assert.NoError(t, err)
	assert.Equal(t, 500, quota)
	require.NoError(t, db.First(&credited, admin.Id).Error)
	assert.Equal(t, 100, credited.Quota)
}

// A code's name is trimmed and must keep 1 to 20 characters on create and edit, and the
// status switch accepts only enabled and disabled.
func TestRedemptionNameAndStatusAreValidated(t *testing.T) {
	db := setupManageUserTestDB(t)
	require.NoError(t, db.AutoMigrate(&model.Redemption{}))
	admin := model.User{Username: "redemption-validate", Password: "unused", Role: common.RoleRootUser, Status: common.UserStatusEnabled, Group: "default", AffCode: "redemption-validate"}
	require.NoError(t, db.Create(&admin).Error)
	call := func(handler gin.HandlerFunc, method, target, body string) string {
		recorder := httptest.NewRecorder()
		ctx, _ := gin.CreateTestContext(recorder)
		ctx.Request = httptest.NewRequest(method, target, strings.NewReader(body))
		ctx.Request.Header.Set("Content-Type", "application/json")
		ctx.Set("id", admin.Id)
		ctx.Set("role", common.RoleRootUser)
		handler(ctx)
		return recorder.Body.String()
	}

	assert.Contains(t, call(AddRedemption, http.MethodPost, "/api/redemption/", `{"name":"   ","count":1,"quota":100}`), `"success":false`)
	require.Contains(t, call(AddRedemption, http.MethodPost, "/api/redemption/", `{"name":"  promo  ","count":1,"quota":100}`), `"success":true`)
	var code model.Redemption
	require.NoError(t, db.First(&code).Error)
	assert.Equal(t, "promo", code.Name)

	limit := common.WalletOperationQuotaLimit()
	for _, quota := range []int{limit + 1, common.MaxWalletQuota + 1} {
		oversized := fmt.Sprintf(`{"id":%d,"name":"oversized","count":1,"quota":%d}`, code.Id, quota)
		for _, response := range []string{
			call(AddRedemption, http.MethodPost, "/api/redemption/", oversized),
			call(UpdateRedemption, http.MethodPut, "/api/redemption/", oversized),
		} {
			assert.Contains(t, response, `"success":false`)
			assert.Contains(t, response, fmt.Sprintf(`"message_quotas":{"amount":%d}`, limit))
		}
	}
	overBatch := fmt.Sprintf(`{"name":"batch","count":2,"quota":%d}`, limit/2+1)
	assert.Contains(t, call(AddRedemption, http.MethodPost, "/api/redemption/", overBatch), `"success":false`)
	var count int64
	require.NoError(t, db.Model(&model.Redemption{}).Count(&count).Error)
	assert.EqualValues(t, 1, count, "a rejected batch must not issue even one code")
	validBatch := fmt.Sprintf(`{"name":"batch","count":2,"quota":%d}`, limit/2)
	require.Contains(t, call(AddRedemption, http.MethodPost, "/api/redemption/", validBatch), `"success":true`)
	require.NoError(t, db.Model(&model.Redemption{}).Where("name = ?", "batch").Count(&count).Error)
	assert.EqualValues(t, 2, count)
	require.Contains(t, call(UpdateRedemption, http.MethodPut, "/api/redemption/",
		fmt.Sprintf(`{"id":%d,"name":"promo","quota":%d}`, code.Id, limit)), `"success":true`)

	for _, body := range []string{
		fmt.Sprintf(`{"id":%d,"name":"","quota":100}`, code.Id),
		fmt.Sprintf(`{"id":%d,"name":"%s","quota":100}`, code.Id, strings.Repeat("я", 21)),
	} {
		assert.Contains(t, call(UpdateRedemption, http.MethodPut, "/api/redemption/", body), `"success":false`, body)
	}
	for _, status := range []int{0, common.RedemptionCodeStatusUsed, 77} {
		body := fmt.Sprintf(`{"id":%d,"status":%d}`, code.Id, status)
		assert.Contains(t, call(UpdateRedemption, http.MethodPut, "/api/redemption/?status_only=1", body), `"success":false`, body)
	}
	require.Contains(t, call(UpdateRedemption, http.MethodPut, "/api/redemption/?status_only=1", fmt.Sprintf(`{"id":%d,"status":%d}`, code.Id, common.RedemptionCodeStatusDisabled)), `"success":true`)
	require.NoError(t, db.First(&code, code.Id).Error)
	assert.Equal(t, "promo", code.Name)
	assert.Equal(t, common.RedemptionCodeStatusDisabled, code.Status)
}

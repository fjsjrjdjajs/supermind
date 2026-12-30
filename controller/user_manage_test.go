package controller

import (
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"sort"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/SuperMind/supermind/common"
	"github.com/SuperMind/supermind/constant"
	"github.com/SuperMind/supermind/i18n"
	"github.com/SuperMind/supermind/middleware"
	"github.com/SuperMind/supermind/model"
	"github.com/SuperMind/supermind/relaykit/dto"
	"github.com/SuperMind/supermind/service"
	"github.com/SuperMind/supermind/service/authz"
	"github.com/SuperMind/supermind/setting/operation_setting"
	"github.com/alicebob/miniredis/v2"
	"github.com/go-redis/redis/v8"

	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
)

func TestAccountCreationUsernameLimit(t *testing.T) {
	for name, handler := range map[string]gin.HandlerFunc{"registration": Register, "admin": CreateUser} {
		t.Run(name, func(t *testing.T) {
			recorder := httptest.NewRecorder()
			ctx, _ := gin.CreateTestContext(recorder)
			ctx.Request = httptest.NewRequest(http.MethodPost, "/", strings.NewReader(`{"username":"abcdefghijklmnopqrstuvwx","password":"test-password"}`))
			handler(ctx)
			require.JSONEq(t, `{"success":false,"message":"Username must be 20 characters or fewer","message_key":"Username must be {{max}} characters or fewer","message_params":{"max":20}}`, recorder.Body.String())
		})
	}
}

// useSetupToken sets the token the setup endpoint requires for one test.
func useSetupToken(t *testing.T, token string) {
	t.Helper()
	previous := setupToken
	setupToken = token
	t.Cleanup(func() { setupToken = previous })
}

func TestSetupUsernameLimitCountsCharacters(t *testing.T) {
	setupManageUserTestDB(t)
	useSetupToken(t, "test-setup-token")
	for _, tc := range []struct {
		length  int
		message string
	}{
		{12, "Passwords do not match"},
		{13, "Username must be 12 characters or fewer"},
	} {
		body, err := common.Marshal(SetupRequest{Username: strings.Repeat("я", tc.length), Password: "sample-password", SetupToken: "test-setup-token"})
		require.NoError(t, err)
		recorder := httptest.NewRecorder()
		ctx, _ := gin.CreateTestContext(recorder)
		ctx.Request = httptest.NewRequest(http.MethodPost, "/api/setup", strings.NewReader(string(body)))
		PostSetup(ctx)
		require.Contains(t, recorder.Body.String(), tc.message)
	}
}

func TestSetupConcurrentSubmissionsInitializeOnce(t *testing.T) {
	db := setupManageUserTestDB(t)
	require.NoError(t, db.AutoMigrate(&model.Option{}, &model.Setup{}))
	previousSetup, previousOptions := constant.Setup.Load(), common.OptionMap
	previousDemo := operation_setting.DemoSiteEnabled
	constant.Setup.Store(false)
	common.OptionMap = map[string]string{}
	t.Cleanup(func() {
		constant.Setup.Store(previousSetup)
		common.OptionMap = previousOptions
		operation_setting.DemoSiteEnabled = previousDemo
	})
	gin.SetMode(gin.TestMode)

	useSetupToken(t, "test-setup-token")
	const submissions = 4
	bodies := make([]string, submissions)
	var start, done sync.WaitGroup
	start.Add(1)
	for i := range submissions {
		done.Go(func() {
			recorder := httptest.NewRecorder()
			ctx, _ := gin.CreateTestContext(recorder)
			ctx.Request = httptest.NewRequest(http.MethodPost, "/api/setup", strings.NewReader(`{"username":"root","password":"Forest7!Lake","confirmPassword":"Forest7!Lake","setup_token":"test-setup-token"}`))
			start.Wait()
			PostSetup(ctx)
			bodies[i] = recorder.Body.String()
		})
	}
	start.Done()
	done.Wait()

	successes := 0
	for _, body := range bodies {
		if strings.Contains(body, `"success":true`) {
			successes++
			continue
		}
		assert.Contains(t, body, "The system is already initialized")
	}
	assert.Equal(t, 1, successes, bodies)
	var roots, setups int64
	require.NoError(t, db.Model(&model.User{}).Where("role = ?", common.RoleRootUser).Count(&roots).Error)
	require.NoError(t, db.Model(&model.Setup{}).Count(&setups).Error)
	assert.EqualValues(t, 1, roots)
	assert.EqualValues(t, 1, setups)
}

// Whoever submits the first-run setup becomes root, so it takes the token from
// SETUP_TOKEN or the server log; without it nothing is created.
func TestSetupRequiresTheSetupToken(t *testing.T) {
	db := setupManageUserTestDB(t)
	require.NoError(t, db.AutoMigrate(&model.Option{}, &model.Setup{}))
	previousSetup, previousOptions := constant.Setup.Load(), common.OptionMap
	previousDemo := operation_setting.DemoSiteEnabled
	constant.Setup.Store(false)
	common.OptionMap = map[string]string{}
	t.Cleanup(func() {
		constant.Setup.Store(previousSetup)
		common.OptionMap = previousOptions
		operation_setting.DemoSiteEnabled = previousDemo
	})
	gin.SetMode(gin.TestMode)
	useSetupToken(t, "")
	t.Setenv("SETUP_TOKEN", " operator-chosen-token ")
	InitSetupToken()
	assert.Equal(t, "operator-chosen-token", setupToken)

	submit := func(token string) string {
		recorder := httptest.NewRecorder()
		ctx, _ := gin.CreateTestContext(recorder)
		ctx.Request = httptest.NewRequest(http.MethodPost, "/api/setup", strings.NewReader(fmt.Sprintf(`{"username":"root","password":"Forest7!Lake","confirmPassword":"Forest7!Lake","setup_token":%q}`, token)))
		PostSetup(ctx)
		return recorder.Body.String()
	}
	for _, token := range []string{"", "operator-chosen-tokem", "operator-chosen-token-and-more"} {
		assert.Contains(t, submit(token), "Invalid setup token")
	}
	var roots int64
	require.NoError(t, db.Model(&model.User{}).Where("role = ?", common.RoleRootUser).Count(&roots).Error)
	assert.Zero(t, roots)
	assert.False(t, constant.Setup.Load())

	assert.Contains(t, submit("operator-chosen-token"), `"success":true`)
	require.NoError(t, db.Model(&model.User{}).Where("role = ?", common.RoleRootUser).Count(&roots).Error)
	assert.EqualValues(t, 1, roots)

	// Without SETUP_TOKEN each start of an uninitialized system makes a random
	// token for the log.
	t.Setenv("SETUP_TOKEN", "")
	require.NoError(t, db.Where("1 = 1").Delete(&model.Setup{}).Error)
	constant.Setup.Store(false)
	InitSetupToken()
	first := setupToken
	InitSetupToken()
	assert.Len(t, first, 26)
	assert.NotEqual(t, first, setupToken)
}

// A node started before another node ran the setup has not seen it; the
// stored setup record still closes the anonymous setup endpoint there.
func TestSetupCompletedOnAnotherNodeClosesSetup(t *testing.T) {
	db := setupManageUserTestDB(t)
	require.NoError(t, db.AutoMigrate(&model.Option{}, &model.Setup{}))
	previousSetup, previousOptions := constant.Setup.Load(), common.OptionMap
	previousDemo := operation_setting.DemoSiteEnabled
	constant.Setup.Store(false)
	common.OptionMap = map[string]string{}
	t.Cleanup(func() {
		constant.Setup.Store(previousSetup)
		common.OptionMap = previousOptions
		operation_setting.DemoSiteEnabled = previousDemo
	})
	gin.SetMode(gin.TestMode)
	require.NoError(t, db.Create(&model.User{Username: "root", Password: "x", Role: common.RoleRootUser, Status: common.UserStatusEnabled}).Error)
	require.NoError(t, db.Create(&model.Setup{InitializedAt: 1}).Error)

	recorder := httptest.NewRecorder()
	ctx, _ := gin.CreateTestContext(recorder)
	ctx.Request = httptest.NewRequest(http.MethodPost, "/api/setup", strings.NewReader(`{"DemoSiteEnabled":true}`))
	PostSetup(ctx)
	assert.Contains(t, recorder.Body.String(), "The system is already initialized")
	var setups, demoOptions int64
	require.NoError(t, db.Model(&model.Setup{}).Count(&setups).Error)
	require.NoError(t, db.Model(&model.Option{}).Where(map[string]any{"key": "DemoSiteEnabled"}).Count(&demoOptions).Error)
	assert.EqualValues(t, 1, setups)
	assert.Zero(t, demoOptions)

	recorder = httptest.NewRecorder()
	ctx, _ = gin.CreateTestContext(recorder)
	ctx.Request = httptest.NewRequest(http.MethodGet, "/api/setup", nil)
	GetSetup(ctx)
	assert.JSONEq(t, `{"success":true,"data":{"status":true,"root_init":false,"database_type":""}}`, recorder.Body.String())
}

func setupManageUserTestDB(t *testing.T) *gorm.DB {
	t.Helper()
	require.NoError(t, i18n.Init())
	previousDB, previousLogDB := model.DB, model.LOG_DB
	previousRedisEnabled, previousSecret := common.RedisEnabled, common.SessionSecret
	previousMainDatabaseType, previousLogDatabaseType := common.MainDatabaseType(), common.LogDatabaseType()
	dialect := os.Getenv("TEST_MANAGE_USER_DIALECT")
	if dialect == "" {
		dialect = "sqlite"
	}
	databaseTypes := map[string]common.DatabaseType{
		"sqlite": common.DatabaseTypeSQLite, "mysql": common.DatabaseTypeMySQL, "postgres": common.DatabaseTypePostgreSQL,
	}
	require.Contains(t, databaseTypes, dialect)
	dsn := os.Getenv("TEST_" + strings.ToUpper(dialect) + "_DSN")
	db, _ := newAuditTestDatabase(t, dialect, dsn)
	logDB := db
	if os.Getenv("TEST_MANAGE_USER_SEPARATE_LOG_DB") == "1" {
		logDB, _ = newAuditTestDatabase(t, dialect, dsn)
	}
	model.DB, model.LOG_DB = db, logDB
	common.RedisEnabled = false
	common.SessionSecret = "manage-user-test-secret"
	common.SetDatabaseTypes(databaseTypes[dialect], databaseTypes[dialect])

	t.Cleanup(func() {
		model.DB, model.LOG_DB = previousDB, previousLogDB
		common.RedisEnabled, common.SessionSecret = previousRedisEnabled, previousSecret
		common.SetDatabaseTypes(previousMainDatabaseType, previousLogDatabaseType)
		sqlDB, err := db.DB()
		if err == nil {
			_ = sqlDB.Close()
		}
		if logDB != db {
			sqlLogDB, err := logDB.DB()
			if err == nil {
				_ = sqlLogDB.Close()
			}
		}
	})
	require.NoError(t, db.AutoMigrate(&model.User{}, &model.UserSession{}, &model.CasbinRule{}, &model.AuthzRole{}, &model.AuthFlow{}, &model.TwoFA{}, &model.UserAccessToken{}, &model.PlaygroundConversation{}))
	require.NoError(t, logDB.AutoMigrate(&model.Log{}, &model.AuditLog{}))
	versionQuery := "SELECT version()"
	if dialect == "sqlite" {
		versionQuery = "SELECT sqlite_version()"
	}
	var version string
	require.NoError(t, db.Raw(versionQuery).Scan(&version).Error)
	t.Logf("database: %s %s, separate log database: %v", dialect, version, logDB != db)
	return db
}

func performManageUserRequest(t *testing.T, body string) *httptest.ResponseRecorder {
	t.Helper()
	return performVerifiedManageUserRequest(t, body, service.AuthIdentity{UserID: 9999}, "")
}

// performVerifiedManageUserRequest drives ManageUser as the root operator from
// a dashboard login session, carrying the step-up proof status or role changes need.
func performVerifiedManageUserRequest(t *testing.T, body string, identity service.AuthIdentity, proof string) *httptest.ResponseRecorder {
	t.Helper()
	gin.SetMode(gin.TestMode)
	recorder := httptest.NewRecorder()
	c, _ := gin.CreateTestContext(recorder)
	c.Request = httptest.NewRequest(http.MethodPost, "/api/user/manage", strings.NewReader(body))
	c.Request.Header.Set("Content-Type", "application/json")
	if proof != "" {
		c.Request.Header.Set("X-Security-Proof", proof)
	}
	c.Set("id", identity.UserID)
	c.Set("role", common.RoleRootUser)
	c.Set("username", "root-operator")
	c.Set("session_id", identity.SessionID)
	c.Set("auth_version", identity.UserAuthVersion)
	c.Set("session_version", identity.SessionVersion)
	c.Set(common.RequestIdKey, "quota-test-request")
	ManageUser(c)
	return recorder
}

// manageUserProof signs the root operator in and issues a password-method proof
// bound to one ManageUser operation.
func manageUserProof(t *testing.T, db *gorm.DB, operation service.VerificationOperation) (service.AuthIdentity, string) {
	t.Helper()
	operator := createQuotaTestOperator(t, db, common.RoleRootUser)
	require.NoError(t, model.PublishUserAuthCache(operator.Id))
	bundle, err := service.CreateLoginSession(operator.Id, "password", "127.0.0.1", "manage-user-test")
	require.NoError(t, err)
	identity, err := service.ParseAccessToken(bundle.AccessToken)
	require.NoError(t, err)
	binding, err := service.BindVerificationOperation(operation)
	require.NoError(t, err)
	proof, _, err := service.IssueSecurityProof(identity, service.VerificationMethodPassword, binding)
	require.NoError(t, err)
	return identity, proof
}

func TestManageUserDisableAdvancesAuthVersionOnceAndRevokesSession(t *testing.T) {
	db := setupManageUserTestDB(t)
	now := time.Now().Unix()
	user := model.User{
		Username: "managed-disable-user", Password: "password", Role: common.RoleCommonUser,
		Status: common.UserStatusEnabled, Group: "default", AuthVersion: 1,
	}
	require.NoError(t, db.Create(&user).Error)
	require.NoError(t, db.Create(&model.UserSession{
		SID: "managed-disable-session", UserID: user.Id, Version: 1, UserAuthVersion: 1,
		Status: model.UserSessionStatusActive, RefreshHash: "refresh-hash", LoginMethod: "password",
		LastActiveAt: now, ExpiresAt: now + 3600,
	}).Error)

	identity, proof := manageUserProof(t, db, service.VerificationOperation{Scope: service.VerificationScopeAdminUserManage, Context: []byte(fmt.Sprintf(`{"user_id":%d,"action":"disable"}`, user.Id))})
	recorder := performVerifiedManageUserRequest(t, fmt.Sprintf(`{"id":%d,"action":"disable"}`, user.Id), identity, proof)
	assert.Equal(t, http.StatusOK, recorder.Code)
	assert.Contains(t, recorder.Body.String(), `"success":true`)

	var updated model.User
	require.NoError(t, db.First(&updated, user.Id).Error)
	assert.Equal(t, common.UserStatusDisabled, updated.Status)
	assert.EqualValues(t, 2, updated.AuthVersion)
	var session model.UserSession
	require.NoError(t, db.First(&session, "sid = ?", "managed-disable-session").Error)
	assert.Equal(t, model.UserSessionStatusRevoked, session.Status)
}

// A handler that reads the user row and later saves it must not put back a
// password or email change that committed between the read and the save.
func TestUserWritesKeepChangesCommittedAfterTheRead(t *testing.T) {
	for _, tc := range []struct {
		name   string
		action func(t *testing.T, db *gorm.DB, userID int) *httptest.ResponseRecorder
		check  func(t *testing.T, updated model.User)
	}{
		{
			name: "admin disables the user",
			action: func(t *testing.T, db *gorm.DB, userID int) *httptest.ResponseRecorder {
				identity, proof := manageUserProof(t, db, service.VerificationOperation{Scope: service.VerificationScopeAdminUserManage, Context: fmt.Appendf(nil, `{"user_id":%d,"action":"disable"}`, userID)})
				return performVerifiedManageUserRequest(t, fmt.Sprintf(`{"id":%d,"action":"disable"}`, userID), identity, proof)
			},
			check: func(t *testing.T, updated model.User) {
				assert.Equal(t, common.UserStatusDisabled, updated.Status)
			},
		},
		{
			name: "user reads the invitation code for the first time",
			action: func(t *testing.T, db *gorm.DB, userID int) *httptest.ResponseRecorder {
				recorder := httptest.NewRecorder()
				c, _ := gin.CreateTestContext(recorder)
				c.Request = httptest.NewRequest(http.MethodGet, "/api/user/aff", nil)
				c.Set("id", userID)
				GetAffCode(c)
				return recorder
			},
			check: func(t *testing.T, updated model.User) {
				assert.Len(t, updated.AffCode, 4)
			},
		},
	} {
		t.Run(tc.name, func(t *testing.T) {
			db := setupManageUserTestDB(t)
			gin.SetMode(gin.TestMode)
			user := model.User{
				Username: "concurrent-change-user", Password: "old-password-hash", Email: "old@example.com",
				Role: common.RoleCommonUser, Status: common.UserStatusEnabled, Group: "default", AuthVersion: 1,
			}
			require.NoError(t, db.Create(&user).Error)

			// The first read of the user's row arms a change made by another
			// request, as if the user changed both secrets while the handler ran.
			var changed sync.Once
			require.NoError(t, db.Callback().Query().After("gorm:query").Register("test:concurrent_change", func(tx *gorm.DB) {
				if tx.Statement.Table != "users" || tx.Statement.Dest == nil {
					return
				}
				if read, ok := tx.Statement.Dest.(*model.User); !ok || read.Id != user.Id {
					return
				}
				changed.Do(func() {
					require.NoError(t, db.Session(&gorm.Session{NewDB: true}).Model(&model.User{}).Where("id = ?", user.Id).
						Updates(map[string]any{"password": "new-password-hash", "email": "new@example.com"}).Error)
				})
			}))

			recorder := tc.action(t, db, user.Id)
			assert.Contains(t, recorder.Body.String(), `"success":true`)

			var updated model.User
			require.NoError(t, db.First(&updated, user.Id).Error)
			assert.Equal(t, "new-password-hash", updated.Password)
			assert.Equal(t, "new@example.com", updated.Email)
			tc.check(t, updated)
		})
	}
}

func TestManageUserRejectsMissingUserID(t *testing.T) {
	setupManageUserTestDB(t)
	recorder := performManageUserRequest(t, `{"action":"enable"}`)
	assert.Contains(t, recorder.Body.String(), `"success":false`)
	assert.Contains(t, recorder.Body.String(), "Invalid parameters")
}

func TestManageUserDemoteAdvancesAuthVersionAndRevokesSessionsOnce(t *testing.T) {
	db := setupManageUserTestDB(t)
	previousMaster := common.IsMasterNode
	common.IsMasterNode = false
	t.Cleanup(func() { common.IsMasterNode = previousMaster })
	require.NoError(t, authz.Init(db))

	now := time.Now().Unix()
	user := model.User{
		Username: "managed-demote-user", Password: "password", Role: common.RoleAdminUser,
		Status: common.UserStatusEnabled, Group: "default", AuthVersion: 1,
	}
	require.NoError(t, db.Create(&user).Error)
	for _, sid := range []string{"managed-demote-session-one", "managed-demote-session-two"} {
		require.NoError(t, db.Create(&model.UserSession{
			SID: sid, UserID: user.Id, Version: 1, UserAuthVersion: 1,
			Status: model.UserSessionStatusActive, RefreshHash: "refresh-" + sid, LoginMethod: "password",
			LastActiveAt: now, ExpiresAt: now + 3600,
		}).Error)
	}

	sessionUpdateCount := 0
	require.NoError(t, db.Callback().Update().Before("gorm:update").Register("test:count_demote_session_updates", func(tx *gorm.DB) {
		if tx.Statement != nil && tx.Statement.Table == "user_sessions" {
			sessionUpdateCount++
		}
	}))

	identity, proof := manageUserProof(t, db, service.VerificationOperation{Scope: service.VerificationScopeAdminUserManage, Context: []byte(fmt.Sprintf(`{"user_id":%d,"action":"demote"}`, user.Id))})
	recorder := performVerifiedManageUserRequest(t, fmt.Sprintf(`{"id":%d,"action":"demote"}`, user.Id), identity, proof)
	assert.Equal(t, http.StatusOK, recorder.Code)
	assert.Contains(t, recorder.Body.String(), `"success":true`)

	var updated model.User
	require.NoError(t, db.First(&updated, user.Id).Error)
	assert.Equal(t, common.RoleCommonUser, updated.Role)
	assert.EqualValues(t, 2, updated.AuthVersion)
	var sessions []model.UserSession
	require.NoError(t, db.Where("user_id = ?", user.Id).Order("sid asc").Find(&sessions).Error)
	require.Len(t, sessions, 2)
	for _, session := range sessions {
		assert.Equal(t, model.UserSessionStatusRevoked, session.Status)
		assert.Equal(t, "admin_demote", session.RevokedReason)
	}
	assert.Equal(t, 1, sessionUpdateCount)
}

func TestManageUserDeleteReturnsImmediatelyAndUnknownActionFails(t *testing.T) {
	db := setupManageUserTestDB(t)
	deleted := model.User{
		Username: "managed-delete-user", Password: "password", Role: common.RoleCommonUser,
		Status: common.UserStatusEnabled, Group: "default", AuthVersion: 1, AffCode: "delete-aff",
	}
	require.NoError(t, db.Create(&deleted).Error)

	identity, proof := manageUserProof(t, db, service.VerificationOperation{Scope: service.VerificationScopeAdminUserDelete, Context: []byte(fmt.Sprintf(`{"user_id":%d}`, deleted.Id))})
	recorder := performVerifiedManageUserRequest(t, fmt.Sprintf(`{"id":%d,"action":"delete"}`, deleted.Id), identity, proof)
	assert.Contains(t, recorder.Body.String(), `"success":true`)
	var deletedCount int64
	require.NoError(t, db.Unscoped().Model(&model.User{}).Where("id = ? AND deleted_at IS NOT NULL", deleted.Id).Count(&deletedCount).Error)
	assert.EqualValues(t, 1, deletedCount)

	unchanged := model.User{
		Username: "managed-unknown-user", Password: "password", Role: common.RoleCommonUser,
		Status: common.UserStatusEnabled, Group: "default", AuthVersion: 1, AffCode: "unknown-aff",
	}
	require.NoError(t, db.Create(&unchanged).Error)
	recorder = performManageUserRequest(t, fmt.Sprintf(`{"id":%d,"action":"unknown"}`, unchanged.Id))
	assert.Contains(t, recorder.Body.String(), `"success":false`)
	require.NoError(t, db.First(&unchanged, unchanged.Id).Error)
	assert.EqualValues(t, 1, unchanged.AuthVersion)
	assert.Equal(t, common.UserStatusEnabled, unchanged.Status)
}

// Per-user permission overrides end with the account: hard and soft deletion remove them, and a
// promotion starts from the admin baseline, so an account that later holds the same id (MySQL 5.7
// reuses the highest id after a restart) never inherits grants root gave someone else.
func TestUserPermissionOverridesDoNotOutliveTheAccount(t *testing.T) {
	db := setupManageUserTestDB(t)
	require.NoError(t, db.AutoMigrate(&model.ExternalIdentityClaim{}, &model.TwoFABackupCode{}, &model.Token{}, &model.SystemTask{}))
	previousMaster := common.IsMasterNode
	common.IsMasterNode = true
	t.Cleanup(func() { common.IsMasterNode = previousMaster })
	require.NoError(t, authz.Init(db))

	newUser := func(name string, role int) model.User {
		user := model.User{Username: name, Password: "password", Role: role, Status: common.UserStatusEnabled,
			Group: "default", AuthVersion: 1, AffCode: name + "-aff"}
		require.NoError(t, db.Create(&user).Error)
		require.NoError(t, authz.SetUserPermissions(user.Id, authz.PermissionsMap{"channel": {"sensitive_write": true, "secret_view": true}}))
		require.True(t, authz.Can(user.Id, common.RoleAdminUser, authz.ChannelSensitiveWrite))
		return user
	}
	assertNoOverrides := func(t *testing.T, id int) {
		var rules int64
		require.NoError(t, db.Model(&model.CasbinRule{}).Where("v0 = ?", authz.UserSubject(id)).Count(&rules).Error)
		assert.Zero(t, rules)
		assert.False(t, authz.Can(id, common.RoleAdminUser, authz.ChannelSensitiveWrite))
		assert.False(t, authz.Can(id, common.RoleAdminUser, authz.ChannelSecretView))
		assert.True(t, authz.Can(id, common.RoleAdminUser, authz.ChannelRead), "the admin baseline still applies")
	}
	hardDeleted := newUser("override-hard-delete", common.RoleAdminUser)
	softDeleted := newUser("override-soft-delete", common.RoleAdminUser)
	promoted := newUser("override-promote", common.RoleCommonUser)

	identity, proof := manageUserProof(t, db, service.VerificationOperation{Scope: service.VerificationScopeAdminUserDelete, Context: []byte(fmt.Sprintf(`{"user_id":%d}`, softDeleted.Id))})
	proofFor := func(operation service.VerificationOperation) string {
		binding, err := service.BindVerificationOperation(operation)
		require.NoError(t, err)
		proof, _, err := service.IssueSecurityProof(identity, service.VerificationMethodPassword, binding)
		require.NoError(t, err)
		return proof
	}

	recorder := performVerifiedManageUserRequest(t, fmt.Sprintf(`{"id":%d,"action":"delete"}`, softDeleted.Id), identity, proof)
	require.Contains(t, recorder.Body.String(), `"success":true`)
	assertNoOverrides(t, softDeleted.Id)

	recorder = httptest.NewRecorder()
	c, _ := gin.CreateTestContext(recorder)
	c.Request = httptest.NewRequest(http.MethodDelete, fmt.Sprintf("/api/user/%d", hardDeleted.Id), nil)
	c.Request.Header.Set("X-Security-Proof", proofFor(service.VerificationOperation{Scope: service.VerificationScopeAdminUserDelete, Context: []byte(fmt.Sprintf(`{"user_id":%d}`, hardDeleted.Id))}))
	c.Params = gin.Params{{Key: "id", Value: strconv.Itoa(hardDeleted.Id)}}
	c.Set("id", identity.UserID)
	c.Set("role", common.RoleRootUser)
	c.Set("session_id", identity.SessionID)
	c.Set("auth_version", identity.UserAuthVersion)
	c.Set("session_version", identity.SessionVersion)
	DeleteUser(c)
	require.Contains(t, recorder.Body.String(), `"success":true`)
	assertNoOverrides(t, hardDeleted.Id)

	recorder = performVerifiedManageUserRequest(t, fmt.Sprintf(`{"id":%d,"action":"promote"}`, promoted.Id), identity,
		proofFor(service.VerificationOperation{Scope: service.VerificationScopeAdminUserManage, Context: []byte(fmt.Sprintf(`{"user_id":%d,"action":"promote"}`, promoted.Id))}))
	require.Contains(t, recorder.Body.String(), `"success":true`)
	var stored model.User
	require.NoError(t, db.First(&stored, promoted.Id).Error)
	assert.Equal(t, common.RoleAdminUser, stored.Role)
	assertNoOverrides(t, promoted.Id)
}

func createQuotaTestOperator(t *testing.T, db *gorm.DB, role int) model.User {
	t.Helper()
	if role == 0 {
		role = common.RoleRootUser
	}
	operator := model.User{Id: 9999, Username: "root-operator", Password: "root-operator-hash", Role: role, Status: common.UserStatusEnabled, AuthVersion: 1, AffCode: "root-operator-aff"}
	require.NoError(t, db.Create(&operator).Error)
	return operator
}

func TestManageUserQuotaRecordsTopupAndAudit(t *testing.T) {
	for _, tc := range []struct {
		name, mode, action, content string
		before, value, wantQuota    int
	}{
		{"add", "add", "user.quota_add", "Increased user quota by 500", 1000, 500, 1500},
		{"subtract", "subtract", "user.quota_subtract", "Decreased user quota by 500", 1000, 500, 500},
		{"override_up", "override", "user.quota_override", "Overrode user quota from 1000 to 1500", 1000, 1500, 1500},
		{"override_down", "override", "user.quota_override", "Overrode user quota from 1000 to 500", 1000, 500, 500},
		{"override_unchanged", "override", "user.quota_override", "Overrode user quota from 1000 to 1000", 1000, 1000, 1000},
		{"override_zero", "override", "user.quota_override", "Overrode user quota from 1000 to 0", 1000, 0, 0},
		{"override_negative", "override", "user.quota_override", "Overrode user quota from 1000 to -1", 1000, -1, -1},
		{"large_add", "add", "user.quota_add", "Increased user quota by 50000000000", 50_000_994_654, 50_000_000_000, 100_000_994_654},
		{"large_subtract", "subtract", "user.quota_subtract", "Decreased user quota by 50000000000", 50_000_994_654, 50_000_000_000, 994_654},
		{"large_override", "override", "user.quota_override", "Overrode user quota from 50000994654 to 50000000", 50_000_994_654, 50_000_000, 50_000_000},
		{"override_up_across_zero", "override", "user.quota_override", "Overrode user quota from -1 to 5000000000", -1, 5_000_000_000, 5_000_000_000},
		{"override_down_to_zero", "override", "user.quota_override", "Overrode user quota from 5000000001 to 0", 5_000_000_001, 0, 0},
		{"override_extremes", "override", "user.quota_override", "Overrode user quota from 9007199254740991 to -9007199254740991", common.MaxWalletQuota, -common.MaxWalletQuota, -common.MaxWalletQuota},
	} {
		t.Run(tc.name, func(t *testing.T) {
			db := setupManageUserTestDB(t)
			user := model.User{Username: "quota-owner", Role: common.RoleCommonUser, Quota: tc.before, AffCode: "quota-owner-aff"}
			require.NoError(t, db.Create(&user).Error)
			createQuotaTestOperator(t, db, common.RoleRootUser)

			recorder := performManageUserRequest(t, fmt.Sprintf(`{"id":%d,"action":"add_quota","mode":%q,"value":%d}`, user.Id, tc.mode, tc.value))
			assert.Equal(t, http.StatusOK, recorder.Code)
			require.Contains(t, recorder.Body.String(), `"success":true`)
			require.NoError(t, db.First(&user, user.Id).Error)
			assert.Equal(t, tc.wantQuota, user.Quota)

			logs, total, err := model.GetAllLogs(model.LogFilter{Type: model.LogTypeTopup}, 0, 20)
			require.NoError(t, err)
			assert.EqualValues(t, 1, total)
			require.Len(t, logs, 1)
			assert.Equal(t, user.Id, logs[0].UserId)
			assert.Equal(t, user.Username, logs[0].Username)
			assert.Equal(t, tc.content, logs[0].Content)
			model.FormatAdminLogs(logs)
			var other model.AuditOther
			require.NoError(t, common.UnmarshalJsonStr(logs[0].Other, &other))
			assert.Equal(t, &model.AuditAdminInfo{AdminID: 9999, AdminUsername: "root-operator", AdminRole: common.RoleRootUser, AuthMethod: "session"}, other.AdminInfo)

			logs, total, err = model.GetUserLogs(user.Id, model.LogFilter{Type: model.LogTypeTopup}, 0, 20)
			require.NoError(t, err)
			assert.EqualValues(t, 1, total)
			require.Len(t, logs, 1)
			other = model.AuditOther{}
			require.NoError(t, common.UnmarshalJsonStr(logs[0].Other, &other))
			assert.Nil(t, other.AdminInfo)
			require.NotNil(t, other.Op)
			assert.Equal(t, tc.action, other.Op.Action)
			params, err := common.Marshal(other.Op.Params)
			require.NoError(t, err)
			expectedParams := model.AuditFields{"target_user_id": user.Id, "target_username": user.Username, "mode": tc.mode, "requested_quota": tc.value, "from": tc.before, "to": tc.wantQuota}
			if tc.mode != "override" {
				expectedParams["quota"] = tc.value
			}
			expected, err := common.Marshal(expectedParams)
			require.NoError(t, err)
			assert.JSONEq(t, string(expected), string(params))
			assert.Equal(t, "quota-test-request", logs[0].RequestId)
			assert.Empty(t, logs[0].Ip, "recipient logs must not disclose the administrator IP")

			logs, total, err = model.GetUserLogs(9999, model.LogFilter{Type: model.LogTypeTopup}, 0, 20)
			require.NoError(t, err)
			assert.Zero(t, total)
			assert.Empty(t, logs)
			var audits []model.AuditLog
			require.NoError(t, model.LOG_DB.Find(&audits).Error)
			require.Len(t, audits, 1)
			assert.Equal(t, 9999, audits[0].UserId)
			assert.Equal(t, "root-operator", audits[0].Username)
			assert.Equal(t, tc.action, audits[0].Action)
			assert.True(t, audits[0].Success)
			params, err = common.Marshal(audits[0].Other.Op.Params)
			require.NoError(t, err)
			assert.JSONEq(t, string(expected), string(params))
			assert.Equal(t, "quota-test-request", audits[0].RequestId)
		})
	}
}

func TestManageUserQuotaFailuresDoNotRecordTopup(t *testing.T) {
	for _, tc := range []struct {
		name, mode string
		value      int
		failUpdate bool
	}{
		{"zero_add", "add", 0, false},
		{"negative_subtract", "subtract", -1, false},
		{"invalid_mode", "invalid", 500, false},
		{"add_update_error", "add", 500, true},
		{"subtract_update_error", "subtract", 500, true},
		{"override_update_error", "override", 500, true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			db := setupManageUserTestDB(t)
			createQuotaTestOperator(t, db, common.RoleRootUser)
			user := model.User{Username: "quota-owner", Role: common.RoleCommonUser, Quota: 1000}
			require.NoError(t, db.Create(&user).Error)
			if tc.failUpdate {
				require.NoError(t, db.Callback().Update().Before("gorm:update").Register("test:fail_quota_update", func(tx *gorm.DB) {
					if tx.Statement.Table == "users" {
						_ = tx.AddError(errors.New("quota update unavailable"))
					}
				}))
			}
			recorder := performManageUserRequest(t, fmt.Sprintf(`{"id":%d,"action":"add_quota","mode":%q,"value":%d}`, user.Id, tc.mode, tc.value))
			assert.Contains(t, recorder.Body.String(), `"success":false`)
			require.NoError(t, db.First(&user, user.Id).Error)
			assert.Equal(t, 1000, user.Quota)
			var logCount, auditCount int64
			require.NoError(t, model.LOG_DB.Model(&model.Log{}).Count(&logCount).Error)
			require.NoError(t, model.LOG_DB.Model(&model.AuditLog{}).Count(&auditCount).Error)
			assert.Zero(t, logCount)
			assert.EqualValues(t, 1, auditCount)
			var audit model.AuditLog
			require.NoError(t, model.LOG_DB.First(&audit).Error)
			assert.False(t, audit.Success)
			params, err := common.Marshal(audit.Other.Op.Params)
			require.NoError(t, err)
			assert.NotContains(t, string(params), `"from"`)
			assert.NotContains(t, string(params), `"to"`)
			assert.NotContains(t, string(params), `"target_username"`)
			assert.NotContains(t, string(params), "quota update unavailable")
			reason := "invalid_parameters"
			if tc.failUpdate {
				reason = "database_error"
			}
			assert.Contains(t, string(params), `"failure_reason":"`+reason+`"`)
			assert.Contains(t, string(params), fmt.Sprintf(`"requested_quota":%d`, tc.value))
		})
	}
}

func TestManageUserQuotaLogFailureKeepsSuccessfulAdjustment(t *testing.T) {
	for _, failedTable := range []string{"logs", "audit_logs"} {
		t.Run(failedTable, func(t *testing.T) {
			db := setupManageUserTestDB(t)
			createQuotaTestOperator(t, db, common.RoleRootUser)
			user := model.User{Username: "quota-owner", Role: common.RoleCommonUser, Quota: 1000}
			require.NoError(t, db.Create(&user).Error)
			require.NoError(t, model.LOG_DB.Callback().Create().Before("gorm:create").Register("test:fail_quota_log", func(tx *gorm.DB) {
				if tx.Statement.Table == failedTable {
					_ = tx.AddError(errors.New("quota log unavailable"))
				}
			}))
			recorder := performManageUserRequest(t, fmt.Sprintf(`{"id":%d,"action":"add_quota","mode":"add","value":500}`, user.Id))
			assert.Contains(t, recorder.Body.String(), `"success":true`)
			require.NoError(t, db.First(&user, user.Id).Error)
			assert.Equal(t, 1500, user.Quota)
			var logCount, auditCount int64
			require.NoError(t, model.LOG_DB.Model(&model.Log{}).Count(&logCount).Error)
			require.NoError(t, model.LOG_DB.Model(&model.AuditLog{}).Count(&auditCount).Error)
			if failedTable == "logs" {
				assert.Zero(t, logCount)
				assert.EqualValues(t, 1, auditCount)
			} else {
				assert.EqualValues(t, 1, logCount)
				assert.Zero(t, auditCount)
			}
		})
	}
}

func TestManageUserQuotaTargetsAndWalletBounds(t *testing.T) {
	for _, tc := range []struct {
		name, mode, reason                                string
		before, value, targetID, targetRole, operatorRole int
		deleted, failRead                                 bool
	}{
		{name: "zero_id", mode: "add", value: 1, reason: "invalid_parameters"},
		{name: "negative_id", mode: "subtract", value: 1, targetID: -1, reason: "invalid_parameters"},
		{name: "missing", mode: "override", value: 1, targetID: 12345, reason: "target_not_found"},
		{name: "deleted", mode: "add", value: 1, targetID: 1, deleted: true, reason: "target_not_found"},
		{name: "peer_admin", mode: "add", value: 1, targetID: 1, targetRole: common.RoleAdminUser, operatorRole: common.RoleAdminUser, reason: "permission_denied"},
		{name: "higher_role", mode: "override", value: 1, targetID: 1, targetRole: common.RoleRootUser, operatorRole: common.RoleAdminUser, reason: "permission_denied"},
		{name: "read_error", mode: "add", value: 1, targetID: 1, failRead: true, reason: "database_error"},
		{name: "add_overflow", mode: "add", before: common.MaxWalletQuota, value: 1, targetID: 1, reason: "quota_limit_exceeded"},
		{name: "subtract_underflow", mode: "subtract", before: -common.MaxWalletQuota, value: 1, targetID: 1, reason: "quota_limit_exceeded"},
		{name: "oversized_add", mode: "add", value: common.MaxWalletQuota + 1, targetID: 1, reason: "quota_limit_exceeded"},
		{name: "oversized_subtract", mode: "subtract", value: common.MaxWalletQuota + 1, targetID: 1, reason: "quota_limit_exceeded"},
		{name: "oversized_override", mode: "override", value: -common.MaxWalletQuota - 1, targetID: 1, reason: "quota_limit_exceeded"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			db := setupManageUserTestDB(t)
			createQuotaTestOperator(t, db, tc.operatorRole)
			user := model.User{Id: 1, Username: "private-target-name", Role: tc.targetRole, Quota: tc.before}
			require.NoError(t, db.Create(&user).Error)
			if tc.deleted {
				require.NoError(t, db.Delete(&user).Error)
			}
			if tc.failRead {
				require.NoError(t, db.Callback().Query().Before("gorm:query").Register("test:quota_read_error", func(tx *gorm.DB) {
					if tx.Statement.Table == "users" && len(tx.Statement.Selects) == 0 {
						_ = tx.AddError(errors.New("private database error"))
					}
				}))
			}
			recorder := httptest.NewRecorder()
			c, _ := gin.CreateTestContext(recorder)
			c.Request = httptest.NewRequest(http.MethodPost, "/api/user/manage", strings.NewReader(fmt.Sprintf(`{"id":%d,"action":"add_quota","mode":%q,"value":%d}`, tc.targetID, tc.mode, tc.value)))
			role := tc.operatorRole
			if role == 0 {
				role = common.RoleRootUser
			}
			c.Set("id", 9999)
			c.Set("role", role)
			ManageUser(c)
			require.Contains(t, recorder.Body.String(), `"success":false`)
			if tc.failRead {
				require.NoError(t, db.Callback().Query().Remove("test:quota_read_error"))
			}
			require.NoError(t, db.Unscoped().First(&user, user.Id).Error)
			assert.Equal(t, tc.before, user.Quota)
			var audits []model.AuditLog
			require.NoError(t, model.LOG_DB.Find(&audits).Error)
			require.Len(t, audits, 1)
			assert.False(t, audits[0].Success)
			params, err := common.Marshal(audits[0].Other.Op.Params)
			require.NoError(t, err)
			expected, err := common.Marshal(model.AuditFields{"target_user_id": tc.targetID, "mode": tc.mode, "requested_quota": tc.value, "failure_reason": tc.reason})
			require.NoError(t, err)
			assert.JSONEq(t, string(expected), string(params))
			assert.NotContains(t, audits[0].Content, user.Username)
			var count int64
			require.NoError(t, model.LOG_DB.Model(&model.Log{}).Count(&count).Error)
			assert.Zero(t, count)
		})
	}
}

func TestManageUserQuotaMiddlewareKeepsOneOperationPerRequest(t *testing.T) {
	db := setupManageUserTestDB(t)
	operator := model.User{Id: 9999, Username: "root-operator", Role: common.RoleRootUser, Status: common.UserStatusEnabled, AuthVersion: 1, Quota: 50_000_994_654}
	require.NoError(t, db.Create(&operator).Error)
	pat, _ := createScopedAccessToken(t, operator.Id, 0, "user:write")
	router := gin.New()
	router.Use(middleware.RequestId(), middleware.AccessTokenAudit())
	router.POST("/api/user/manage", middleware.AdminAuth(), ManageUser)
	for _, tc := range []struct {
		body, action string
		success      bool
	}{
		{`{"id":9999,"action":"add_quota","mode":"override","value":50000000,"original_quota":50000994654}`, "user.quota_override", true},
		{`{"id":9999,"action":"add_quota","mode":"override","value":100,"original_quota":0}`, "user.quota_override", false},
		{`{"id":9999,"action":"add_quota","mode":"override"}`, "user.quota_override", false},
		{`{"id":9999,"action":"add_quota","mode":"override","value":null}`, "user.quota_override", false},
		{`{"id":9999,"action":"add_quota","mode":"add","value":5000000001}`, "user.quota_add", true},
		{`{"id":9999,"action":"add_quota","mode":"subtract","value":5000000001}`, "user.quota_subtract", true},
		{`{"id":9999,"action":"add_quota","mode":"subtract","value":0}`, "user.quota_subtract", false},
		{`{"id":9999,"action":"add_quota","mode":"invalid","value":1}`, "generic", false},
		{`{"id":`, "generic", false},
	} {
		recorder := httptest.NewRecorder()
		request := httptest.NewRequest(http.MethodPost, "/api/user/manage", strings.NewReader(tc.body))
		request.Header.Set("Authorization", "Bearer "+pat)
		request.Header.Set("Content-Type", "application/json")
		router.ServeHTTP(recorder, request)
		assert.Equal(t, http.StatusOK, recorder.Code)
		assert.Contains(t, recorder.Body.String(), fmt.Sprintf(`"success":%t`, tc.success))
		requestID := recorder.Header().Get(common.RequestIdKey)
		require.NotEmpty(t, requestID)
		var audits []model.AuditLog
		require.NoError(t, model.LOG_DB.Where("request_id = ?", requestID).Find(&audits).Error)
		require.Len(t, audits, 2, "one operation audit and one PAT request audit")
		for _, audit := range audits {
			assert.Equal(t, tc.success, audit.Success)
			if audit.Category != model.AuditCategoryOperation {
				continue
			}
			assert.Equal(t, tc.action, audit.Action)
			assert.Equal(t, operator.Id, audit.UserId)
			assert.Equal(t, "/api/user/manage", audit.Route)
			if tc.success {
				params, err := common.Marshal(audit.Other.Op.Params)
				require.NoError(t, err)
				assert.Contains(t, string(params), `"target_user_id":9999`)
				assert.Contains(t, string(params), `"target_username":"root-operator"`)
			}
		}
		var count int64
		require.NoError(t, model.LOG_DB.Model(&model.Log{}).Where("request_id = ?", requestID).Count(&count).Error)
		if tc.success {
			assert.EqualValues(t, 1, count)
		} else {
			assert.Zero(t, count)
		}
	}
	require.NoError(t, db.First(&operator, operator.Id).Error)
	assert.Equal(t, 50_000_000, operator.Quota)
}

func TestManageUserQuotaConcurrentSnapshots(t *testing.T) {
	db := setupManageUserTestDB(t)
	user := model.User{Username: "concurrent-quota", Quota: 1000}
	require.NoError(t, db.Create(&user).Error)
	var ready sync.WaitGroup
	ready.Add(2)
	release := make(chan struct{})
	require.NoError(t, db.Callback().Query().Before("gorm:query").Register("test:concurrent_quota_start", func(tx *gorm.DB) {
		if tx.Statement.Table == "users" {
			ready.Done()
			<-release
		}
	}))
	type result struct {
		adjustment *model.UserQuotaAdjustment
		err        error
		value      int
	}
	results := make(chan result, 2)
	for _, value := range []int{10, 20} {
		go func(value int) {
			adjustment, err := model.AdjustUserQuota(user.Id, common.RoleRootUser, "add", value)
			results <- result{adjustment, err, value}
		}(value)
	}
	ready.Wait()
	close(release)
	var committed []model.UserQuotaAdjustment
	for range 2 {
		result := <-results
		if result.err != nil {
			require.True(t, common.UsingMainDatabase(common.DatabaseTypeSQLite), "row-locking databases must serialize both adjustments: %v", result.err)
			assert.Contains(t, strings.ToLower(result.err.Error()), "locked")
			assert.Nil(t, result.adjustment)
			continue
		}
		require.NotNil(t, result.adjustment)
		assert.Equal(t, result.value, result.adjustment.After-result.adjustment.Before)
		committed = append(committed, *result.adjustment)
	}
	require.NoError(t, db.Callback().Query().Remove("test:concurrent_quota_start"))
	require.NotEmpty(t, committed)
	sort.Slice(committed, func(i, j int) bool { return committed[i].Before < committed[j].Before })
	balance := 1000
	for _, adjustment := range committed {
		assert.Equal(t, balance, adjustment.Before)
		balance = adjustment.After
	}
	require.NoError(t, db.First(&user, user.Id).Error)
	assert.Equal(t, balance, user.Quota)
}

// The cached balance is never adjusted by a delta: a concurrent request may
// already have refilled it from the committed row. A committed adjustment
// drops it, so the next read loads the committed balance.
func TestManageUserQuotaCacheReloadsCommittedBalance(t *testing.T) {
	previousUnit := common.QuotaPerUnit
	t.Cleanup(func() { common.QuotaPerUnit = previousUnit })
	common.QuotaPerUnit = 500_000
	for _, tc := range []struct {
		name, mode                          string
		before, cached, value, after        int
		failUpdate, failCache, missingCache bool
	}{
		{name: "add", mode: "add", before: 1000, cached: 900, value: 500, after: 1500},
		{name: "subtract", mode: "subtract", before: 1000, cached: 900, value: 500, after: 500},
		{name: "override", mode: "override", before: 1000, cached: 900, value: 2000, after: 2000},
		{name: "large_balance_at_limit", mode: "override", before: common.MaxWalletQuota, cached: 1000, value: common.MaxWalletQuota - 5_000_000_000, after: common.MaxWalletQuota - 5_000_000_000},
		{name: "add_at_limit", mode: "add", before: 1000, cached: 900, value: 5_000_000_000, after: 5_000_001_000},
		{name: "subtract_at_limit", mode: "subtract", before: 1000, cached: 900, value: 5_000_000_000, after: -4_999_999_000},
		{name: "rollback_does_not_change_cache", mode: "subtract", before: 1000, cached: 900, value: 500, after: 1000, failUpdate: true},
		{name: "cache_error_keeps_committed_change", mode: "add", before: 1000, value: 500, after: 1500, failCache: true},
		{name: "missing_cache_is_not_partially_created", mode: "add", before: 1000, value: 500, after: 1500, missingCache: true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			db := setupManageUserTestDB(t)
			operator := createQuotaTestOperator(t, db, common.RoleRootUser)
			server := miniredis.RunT(t)
			oldRDB := common.RDB
			common.RDB = redis.NewClient(&redis.Options{Addr: server.Addr(), MaxRetries: -1})
			common.RedisEnabled = true
			t.Cleanup(func() { _ = common.RDB.Close(); common.RDB = oldRDB })
			user := model.User{Username: "cached-quota", Quota: tc.before, AuthVersion: 1}
			require.NoError(t, db.Create(&user).Error)
			cache, err := model.GetUserCache(user.Id)
			require.NoError(t, err)
			assert.Equal(t, tc.before, cache.Quota)
			_, err = model.GetUserCache(operator.Id)
			require.NoError(t, err)
			keys := server.Keys()
			var quotaKey string
			for _, key := range keys {
				if server.HGet(key, "Id") == strconv.Itoa(user.Id) && server.HGet(key, "Quota") != "" {
					quotaKey = key
					break
				}
			}
			require.NotEmpty(t, quotaKey)
			server.HSet(quotaKey, "Quota", strconv.Itoa(tc.cached))
			if tc.missingCache {
				server.Del(quotaKey)
			}
			if tc.failCache {
				server.SetError("ERR quota cache unavailable")
			}
			if tc.failUpdate {
				require.NoError(t, db.Callback().Update().After("gorm:update").Register("test:cache_quota_rollback", func(tx *gorm.DB) {
					if tx.Statement.Table == "users" {
						_ = tx.AddError(errors.New("quota rollback"))
					}
				}))
			}
			recorder := performManageUserRequest(t, fmt.Sprintf(`{"id":%d,"action":"add_quota","mode":%q,"value":%d}`, user.Id, tc.mode, tc.value))
			assert.Contains(t, recorder.Body.String(), fmt.Sprintf(`"success":%t`, !tc.failUpdate))
			require.NoError(t, db.First(&user, user.Id).Error)
			assert.Equal(t, tc.after, user.Quota)
			if tc.failCache {
				return
			}
			if tc.failUpdate {
				assert.Equal(t, strconv.Itoa(tc.cached), server.HGet(quotaKey, "Quota"))
				return
			}
			// Log username lookup may hydrate the whole user after commit.
			if server.Exists(quotaKey) {
				assert.Equal(t, strconv.Itoa(user.Id), server.HGet(quotaKey, "Id"))
				assert.NotEmpty(t, server.HGet(quotaKey, "CacheSchema"))
				assert.Equal(t, strconv.Itoa(tc.after), server.HGet(quotaKey, "Quota"))
			}
			cache, err = model.GetUserCache(user.Id)
			require.NoError(t, err)
			assert.Equal(t, tc.after, cache.Quota)
		})
	}
}

func TestSelfUserDataOmitsLegacySidebar(t *testing.T) {
	user := model.User{Id: 1, Role: common.RoleRootUser, Setting: `{"sidebar_modules":"legacy","language":"ru","quota_warning_enabled":false,"billing_preference":"wallet_only","future_option":0}`}
	data := buildSelfUserData(&user, user.Role)
	assert.NotContains(t, data, "sidebar_modules")
	assert.NotContains(t, data["permissions"], "sidebar_settings")
	assert.NotContains(t, data["permissions"], "sidebar_modules")
	assert.Contains(t, data["permissions"], "admin_permissions")
	require.IsType(t, "", data["setting"])
	assert.JSONEq(t, `{"language":"ru","quota_warning_enabled":false,"billing_preference":"wallet_only","future_option":0}`, data["setting"].(string))
}

// The webhook secret signs the owner's notifications; administrators reading
// another account must not receive it, while the owner still does.
func TestAdminUserViewsOmitWebhookSecret(t *testing.T) {
	db := setupManageUserTestDB(t)
	require.NoError(t, db.AutoMigrate(&model.SubscriptionPlan{}, &model.UserSubscription{}))
	member := model.User{Username: "webhook-member", Role: common.RoleCommonUser, Status: common.UserStatusEnabled, AffCode: "webhook-member-aff",
		Setting: `{"notify_type":"webhook","webhook_url":"https://hooks.example.com/x","webhook_secret":"whsec-owner-only"}`}
	require.NoError(t, db.Create(&member).Error)

	for _, tc := range []struct {
		name    string
		handler gin.HandlerFunc
		target  string
		params  gin.Params
	}{
		{name: "user detail", handler: GetUser, target: "/api/user/" + strconv.Itoa(member.Id), params: gin.Params{{Key: "id", Value: strconv.Itoa(member.Id)}}},
		{name: "user list", handler: GetAllUsers, target: "/api/user/?p=1&page_size=10"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			recorder := httptest.NewRecorder()
			c, _ := gin.CreateTestContext(recorder)
			c.Request = httptest.NewRequest(http.MethodGet, tc.target, nil)
			c.Params = tc.params
			c.Set("id", 999)
			c.Set("role", common.RoleAdminUser)
			tc.handler(c)
			require.Contains(t, recorder.Body.String(), "hooks.example.com", recorder.Body.String())
			assert.NotContains(t, recorder.Body.String(), "whsec-owner-only")
		})
	}

	self := buildSelfUserData(&member, member.Role)
	assert.Contains(t, self["setting"], "whsec-owner-only")
}

// The admin user list and search show an administrator below root only the accounts GetUser
// shows them, so a search cannot read or probe the email of root or another administrator.
func TestAdminUserListHidesSameOrHigherRoles(t *testing.T) {
	db := setupManageUserTestDB(t)
	require.NoError(t, db.AutoMigrate(&model.SubscriptionPlan{}, &model.UserSubscription{}))
	for _, user := range []model.User{
		{Username: "list-root", Role: common.RoleRootUser, Email: "root-owner@example.com"},
		{Username: "list-admin", Role: common.RoleAdminUser, Email: "admin-self@example.com"},
		{Username: "list-peer", Role: common.RoleAdminUser, Email: "admin-peer@example.com"},
		{Username: "list-member", Role: common.RoleCommonUser, Email: "member@example.com"},
	} {
		user.Status, user.AffCode = common.UserStatusEnabled, user.Username
		require.NoError(t, db.Create(&user).Error)
	}
	list := func(role int, handler gin.HandlerFunc, target string) []string {
		recorder := httptest.NewRecorder()
		c, _ := gin.CreateTestContext(recorder)
		c.Request = httptest.NewRequest(http.MethodGet, target, nil)
		c.Set("id", 999)
		c.Set("role", role)
		handler(c)
		var response struct {
			Success bool `json:"success"`
			Data    struct {
				Total int                  `json:"total"`
				Items []model.UserListItem `json:"items"`
			} `json:"data"`
		}
		require.NoError(t, common.Unmarshal(recorder.Body.Bytes(), &response), recorder.Body.String())
		require.True(t, response.Success, recorder.Body.String())
		names := make([]string, 0, len(response.Data.Items))
		for _, item := range response.Data.Items {
			names = append(names, item.Username)
		}
		sort.Strings(names)
		assert.Len(t, names, response.Data.Total)
		return names
	}
	assert.Equal(t, []string{"list-member"}, list(common.RoleAdminUser, GetAllUsers, "/api/user/?p=1&page_size=10"))
	assert.Empty(t, list(common.RoleAdminUser, SearchUsers, "/api/user/search?keyword=root-owner"))
	assert.Empty(t, list(common.RoleAdminUser, SearchUsers, fmt.Sprintf("/api/user/search?role=%d", common.RoleRootUser)))
	assert.Equal(t, []string{"list-member"}, list(common.RoleAdminUser, SearchUsers, "/api/user/search?keyword=example.com"))
	assert.Equal(t, []string{"list-admin", "list-member", "list-peer", "list-root"}, list(common.RoleRootUser, GetAllUsers, "/api/user/?p=1&page_size=10"))
	assert.Equal(t, []string{"list-root"}, list(common.RoleRootUser, SearchUsers, "/api/user/search?keyword=root-owner"))
}

func TestUpdateSelfRejectsSidebarOnlyRequest(t *testing.T) {
	recorder := httptest.NewRecorder()
	c, _ := gin.CreateTestContext(recorder)
	c.Set("id", 1)
	c.Request = httptest.NewRequest(http.MethodPut, "/api/user/self", strings.NewReader(`{"sidebar_modules":"legacy"}`))
	UpdateSelf(c)
	var response struct {
		Success bool   `json:"success"`
		Message string `json:"message"`
	}
	require.NoError(t, common.Unmarshal(recorder.Body.Bytes(), &response))
	assert.False(t, response.Success)
	assert.Equal(t, "Invalid parameters", response.Message)
}

func TestLegacySidebarDroppedOnSettingsWrite(t *testing.T) {
	user := model.User{Setting: `{"sidebar_modules":"legacy","language":"ru","quota_warning_enabled":false}`}
	settings := user.GetSetting()
	settings.Language = "en"
	user.SetSetting(settings)
	assert.JSONEq(t, `{"language":"en","quota_warning_enabled":false}`, user.Setting)
}

// Saving notification settings starts from what the user stored: fields the
// form does not manage stay, and switches an older client leaves out keep
// their stored values. Only administrators change the channel and upstream
// switches, and a threshold of 0 means the site default.
func TestUpdateUserSettingRejectsNonHTTPWebhookURLs(t *testing.T) {
	db := setupManageUserTestDB(t)
	user := model.User{Username: "webhook-owner", Role: common.RoleCommonUser, Status: common.UserStatusEnabled, AffCode: "webhook-owner-aff"}
	require.NoError(t, db.Create(&user).Error)
	for _, webhookURL := range []string{"javascript:alert(1)", "file:///etc/passwd", "ftp://example.com/hook", "http:///no-host"} {
		body, err := common.Marshal(map[string]any{"notify_type": dto.NotifyTypeWebhook, "webhook_url": webhookURL})
		require.NoError(t, err)
		recorder := httptest.NewRecorder()
		c, _ := gin.CreateTestContext(recorder)
		c.Request = httptest.NewRequest(http.MethodPut, "/api/user/setting", strings.NewReader(string(body)))
		c.Request.Header.Set("Content-Type", "application/json")
		c.Set("id", user.Id)

		UpdateUserSetting(c)

		assert.Contains(t, recorder.Body.String(), `"message":"Invalid Webhook URL"`, webhookURL)
		require.NoError(t, db.First(&user, user.Id).Error)
		assert.Empty(t, user.GetSetting().WebhookUrl, webhookURL)
	}
}

func TestUpdateUserSettingValidatesTheNotificationEmail(t *testing.T) {
	db := setupManageUserTestDB(t)
	user := model.User{Username: "email-owner", Role: common.RoleCommonUser, Status: common.UserStatusEnabled, AffCode: "email-owner-aff"}
	require.NoError(t, db.Create(&user).Error)
	for _, tc := range []struct{ email, stored string }{
		{"a@", ""},
		{"@example.com", ""},
		{"two@@example.com", ""},
		{"no spaces@example.com", ""},
		{"  alerts@example.com ", "alerts@example.com"},
	} {
		body, err := common.Marshal(map[string]any{"notify_type": dto.NotifyTypeEmail, "notification_email": tc.email})
		require.NoError(t, err)
		recorder := httptest.NewRecorder()
		c, _ := gin.CreateTestContext(recorder)
		c.Request = httptest.NewRequest(http.MethodPut, "/api/user/setting", strings.NewReader(string(body)))
		c.Request.Header.Set("Content-Type", "application/json")
		c.Set("id", user.Id)

		UpdateUserSetting(c)

		if tc.stored == "" {
			assert.Contains(t, recorder.Body.String(), `"message":"Invalid email address"`, tc.email)
		} else {
			assert.Contains(t, recorder.Body.String(), `"success":true`, tc.email)
		}
		require.NoError(t, db.First(&user, user.Id).Error)
		assert.Equal(t, tc.stored, user.GetSetting().NotificationEmail, tc.email)
	}
}

func TestUpdateUserSettingKeepsWhatTheRequestLeavesOut(t *testing.T) {
	on, off := true, false
	stored := dto.UserSetting{
		NotifyType:                       dto.NotifyTypeEmail,
		NotificationEmail:                "stored@example.com",
		QuotaWarningThreshold:            500000,
		QuotaWarningEnabled:              &off,
		ChannelNotifyEnabled:             &on,
		UpstreamModelUpdateNotifyEnabled: true,
		Language:                         "zhCN",
		BillingPreference:                "wallet_only",
	}
	kept := func(setting dto.UserSetting) dto.UserSetting {
		setting.Language, setting.BillingPreference = stored.Language, stored.BillingPreference
		return setting
	}
	switchesChanged := `{"notify_type":"email","quota_warning_threshold":0,"quota_warning_enabled":true,"channel_notify_enabled":false,"upstream_model_update_notify_enabled":false}`
	for _, tc := range []struct {
		name        string
		role        int
		body        string
		wantSuccess bool
		want        dto.UserSetting
	}{
		{
			name:        "a delayed threshold edit does not re-enable a reminder or change its destination",
			role:        common.RoleAdminUser,
			body:        `{"changed_fields":["quota_warning_threshold"],"quota_warning_enabled":true,"quota_warning_threshold":1875000,"notify_type":"email","notification_email":"old@example.com","channel_notify_enabled":false}`,
			wantSuccess: true,
			want:        kept(dto.UserSetting{NotifyType: dto.NotifyTypeEmail, NotificationEmail: "stored@example.com", QuotaWarningThreshold: 1875000, QuotaWarningEnabled: &off, ChannelNotifyEnabled: &on, UpstreamModelUpdateNotifyEnabled: true}),
		},
		{
			name:        "a delayed switch edit keeps the new threshold and explicit false",
			role:        common.RoleAdminUser,
			body:        `{"changed_fields":["channel_notify_enabled"],"channel_notify_enabled":false,"quota_warning_threshold":0,"notify_type":"email"}`,
			wantSuccess: true,
			want:        kept(dto.UserSetting{NotifyType: dto.NotifyTypeEmail, NotificationEmail: "stored@example.com", QuotaWarningThreshold: 500000, QuotaWarningEnabled: &off, ChannelNotifyEnabled: &off, UpstreamModelUpdateNotifyEnabled: true}),
		},
		{
			name:        "older client without the new switches",
			role:        common.RoleAdminUser,
			body:        `{"notify_type":"webhook","quota_warning_threshold":2000,"webhook_url":"https://example.com/hook","webhook_secret":"hook-secret"}`,
			wantSuccess: true,
			want: kept(dto.UserSetting{
				NotifyType: dto.NotifyTypeWebhook, WebhookUrl: "https://example.com/hook", WebhookSecret: "hook-secret",
				QuotaWarningThreshold: 2000, QuotaWarningEnabled: &off, ChannelNotifyEnabled: &on, UpstreamModelUpdateNotifyEnabled: true,
			}),
		},
		{
			name:        "administrator changes the switches and uses the site default threshold",
			role:        common.RoleAdminUser,
			body:        switchesChanged,
			wantSuccess: true,
			want:        kept(dto.UserSetting{NotifyType: dto.NotifyTypeEmail, QuotaWarningEnabled: &on, ChannelNotifyEnabled: &off}),
		},
		{
			name:        "user cannot change the administrator switches",
			role:        common.RoleCommonUser,
			body:        switchesChanged,
			wantSuccess: true,
			want:        kept(dto.UserSetting{NotifyType: dto.NotifyTypeEmail, QuotaWarningEnabled: &on, ChannelNotifyEnabled: &on, UpstreamModelUpdateNotifyEnabled: true}),
		},
		{
			name: "negative threshold",
			role: common.RoleCommonUser,
			body: `{"notify_type":"email","quota_warning_threshold":-1}`,
			want: stored,
		},
	} {
		t.Run(tc.name, func(t *testing.T) {
			db := setupManageUserTestDB(t)
			setting, err := common.Marshal(stored)
			require.NoError(t, err)
			user := model.User{Username: "setting-owner", Role: tc.role, Status: common.UserStatusEnabled, AffCode: "setting-owner-aff", Setting: string(setting)}
			require.NoError(t, db.Create(&user).Error)

			recorder := httptest.NewRecorder()
			c, _ := gin.CreateTestContext(recorder)
			c.Request = httptest.NewRequest(http.MethodPut, "/api/user/setting", strings.NewReader(tc.body))
			c.Request.Header.Set("Content-Type", "application/json")
			c.Set("id", user.Id)
			UpdateUserSetting(c)

			assert.Contains(t, recorder.Body.String(), fmt.Sprintf(`"success":%t`, tc.wantSuccess))
			require.NoError(t, db.First(&user, user.Id).Error)
			assert.Equal(t, tc.want, user.GetSetting())
		})
	}
}

func TestUpdateUserSettingDoesNotMixWebhookChangesAcrossSessions(t *testing.T) {
	db := setupManageUserTestDB(t)
	owner := model.User{Username: "hook-owner", Role: common.RoleCommonUser, Status: common.UserStatusEnabled, AffCode: "hook-owner-aff"}
	original := dto.UserSetting{NotifyType: dto.NotifyTypeWebhook, WebhookUrl: "https://one.invalid/hook", WebhookSecret: "prior-sample", QuotaWarningThreshold: 500000}
	owner.SetSetting(original)
	require.NoError(t, db.Create(&owner).Error)

	save := func(request map[string]any, status int, want dto.UserSetting) {
		t.Helper()
		recorder := httptest.NewRecorder()
		c, _ := gin.CreateTestContext(recorder)
		body, err := common.Marshal(request)
		require.NoError(t, err)
		c.Request = httptest.NewRequest(http.MethodPut, "/api/user/setting", strings.NewReader(string(body)))
		c.Request.Header.Set("Content-Type", "application/json")
		c.Set("id", owner.Id)
		UpdateUserSetting(c)
		assert.Equal(t, status, recorder.Code)
		assert.NotContains(t, recorder.Body.String(), "prior-sample")
		assert.NotContains(t, recorder.Body.String(), "rotated-sample")
		var reread model.User
		require.NoError(t, db.First(&reread, owner.Id).Error)
		assert.Equal(t, want, reread.GetSetting())
	}
	edited := original
	edited.WebhookUrl = "https://two.invalid/hook"
	initialPair := map[string]string{"notify_type": "webhook", "webhook_url": original.WebhookUrl, "webhook_secret": original.WebhookSecret}
	changeAddress := map[string]any{
		"notify_type": "webhook", "webhook_url": edited.WebhookUrl, "webhook_secret": original.WebhookSecret,
		"changed_fields": []string{"webhook_url"}, "expected_delivery": initialPair,
	}
	save(changeAddress, http.StatusOK, edited)
	// A lost response can make the browser repeat a completed save.
	save(changeAddress, http.StatusOK, edited)
	changeAddress["changed_fields"] = []string{"webhook_url", "quota_warning_threshold"}
	changeAddress["quota_warning_threshold"] = 100
	save(changeAddress, http.StatusConflict, edited)
	save(map[string]any{
		"notify_type": "webhook", "webhook_url": original.WebhookUrl, "webhook_secret": "rotated-sample",
		"quota_warning_threshold": 100, "changed_fields": []string{"webhook_secret", "quota_warning_threshold"},
		"expected_delivery": initialPair,
	}, http.StatusConflict, edited)
	save(map[string]any{
		"notify_type": "webhook", "webhook_url": original.WebhookUrl, "webhook_secret": "rotated-sample",
		"changed_fields":    []string{"webhook_url"},
		"expected_delivery": map[string]string{"notify_type": "webhook", "webhook_url": edited.WebhookUrl, "webhook_secret": "rotated-sample"},
	}, http.StatusConflict, edited)
}

func TestUsernamesAreUniqueRegardlessOfLetterCase(t *testing.T) {
	db := setupManageUserTestDB(t)
	existing := model.User{Username: "usera", Password: "existing-password-1", Status: common.UserStatusEnabled, Role: common.RoleCommonUser}
	require.NoError(t, existing.Insert(0))

	taken, err := model.CheckUserExistOrDeleted("UserA", "")
	require.NoError(t, err)
	assert.True(t, taken, "registration must see usera as taken")

	twin := model.User{Username: "UserA", Password: "twin-password-1", Status: common.UserStatusEnabled, Role: common.RoleCommonUser}
	assert.ErrorIs(t, twin.Insert(0), model.ErrUsernameTaken)

	other := model.User{Username: "userb", Password: "other-password-1", Status: common.UserStatusEnabled, Role: common.RoleCommonUser}
	require.NoError(t, other.Insert(0))
	other.Username = "USERA"
	assert.ErrorIs(t, other.Edit(false), model.ErrUsernameTaken)

	existing.Username = "UserA"
	require.NoError(t, existing.Edit(false), "changing only the letter case of one's own name is allowed")
	var count int64
	require.NoError(t, db.Model(&model.User{}).Where("LOWER(username) = ?", "usera").Count(&count).Error)
	assert.EqualValues(t, 1, count)
}

func TestUpdateUserProfileFromTwoDrawers(t *testing.T) {
	db := setupManageUserTestDB(t)
	user := model.User{
		Username: "casey", DisplayName: "Casey", Remark: "Old note", Group: "default",
		Role: common.RoleCommonUser, Status: common.UserStatusEnabled, Quota: 12345, AuthVersion: 1,
	}
	require.NoError(t, db.Create(&user).Error)
	save := func(displayName, note string, withOriginal bool) bool {
		body := gin.H{"id": user.Id, "username": "casey", "display_name": displayName, "remark": note, "group": "default"}
		if withOriginal {
			body["original_profile"] = gin.H{"username": "casey", "display_name": "Casey", "remark": "Old note", "group": "default"}
		}
		raw, err := common.Marshal(body)
		require.NoError(t, err)
		recorder := httptest.NewRecorder()
		c, _ := gin.CreateTestContext(recorder)
		c.Request = httptest.NewRequest(http.MethodPut, "/api/user/", strings.NewReader(string(raw)))
		c.Set("role", common.RoleAdminUser)
		c.Set("id", 9999)
		UpdateUser(c)
		var result struct {
			Success bool `json:"success"`
		}
		require.NoError(t, common.DecodeJson(recorder.Body, &result))
		return result.Success
	}

	// Both editors opened Casey's original profile. One renames, the other clears the note.
	require.True(t, save("CASEY", "Old note", true))
	require.True(t, save("Casey", "", true))
	var got model.User
	require.NoError(t, db.First(&got, user.Id).Error)
	assert.Equal(t, "CASEY", got.DisplayName)
	assert.Empty(t, got.Remark)
	assert.Equal(t, user.Quota, got.Quota)
	assert.Equal(t, user.AuthVersion, got.AuthVersion)

	// A repeated edit with the same result is harmless. A different edit to the
	// same field must not silently overwrite what the first editor saved.
	assert.True(t, save("CASEY", "Old note", true))
	assert.False(t, save("Another", "Old note", true))
	require.NoError(t, db.First(&got, user.Id).Error)
	assert.Equal(t, "CASEY", got.DisplayName)
	assert.Empty(t, got.Remark)

	require.True(t, save("Legacy", "Replaced", false))
	require.NoError(t, db.First(&got, user.Id).Error)
	assert.Equal(t, "Legacy", got.DisplayName)
	assert.Equal(t, "Replaced", got.Remark)
}

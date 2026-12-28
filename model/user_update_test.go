package model

import (
	"errors"
	"fmt"
	"runtime"
	"strconv"
	"testing"
	"time"

	"github.com/SuperMind/supermind/common"
	"github.com/SuperMind/supermind/relaykit/dto"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
)

func setupUserUpdateTestState(t *testing.T) {
	t.Helper()
	truncateTables(t)
	require.NoError(t, DB.Exec("DELETE FROM users").Error)

	oldRedisEnabled := common.RedisEnabled
	oldBatchUpdateEnabled := common.BatchUpdateEnabled
	common.RedisEnabled = false
	common.BatchUpdateEnabled = false
	t.Cleanup(func() {
		common.RedisEnabled = oldRedisEnabled
		common.BatchUpdateEnabled = oldBatchUpdateEnabled
	})
}

func TestUserUpdateDoesNotOverwriteConcurrentAccountingChanges(t *testing.T) {
	setupUserUpdateTestState(t)

	user := User{
		Id:              1,
		Username:        "quota-race-user",
		Password:        "password",
		DisplayName:     "before",
		Status:          common.UserStatusEnabled,
		Quota:           1000,
		UsedQuota:       20,
		RequestCount:    3,
		AffCount:        2,
		AffQuota:        800,
		AffHistoryQuota: 1200,
	}
	require.NoError(t, DB.Create(&user).Error)

	staleUser, err := GetUserById(user.Id, true)
	require.NoError(t, err)

	require.NoError(t, DB.Model(&User{}).Where("id = ?", user.Id).Updates(map[string]any{
		"quota":         gorm.Expr("quota - ?", 400),
		"used_quota":    gorm.Expr("used_quota + ?", 400),
		"request_count": gorm.Expr("request_count + ?", 1),
		"aff_count":     gorm.Expr("aff_count + ?", 1),
		"aff_quota":     gorm.Expr("aff_quota - ?", 500),
		"aff_history":   gorm.Expr("aff_history + ?", 500),
	}).Error)

	staleUser.DisplayName = "after"
	require.NoError(t, staleUser.Update(false))

	var got User
	require.NoError(t, DB.First(&got, user.Id).Error)
	assert.Equal(t, "after", got.DisplayName)
	assert.Equal(t, 600, got.Quota)
	assert.Equal(t, 420, got.UsedQuota)
	assert.Equal(t, 4, got.RequestCount)
	assert.Equal(t, 3, got.AffCount)
	assert.Equal(t, 300, got.AffQuota)
	assert.Equal(t, 1700, got.AffHistoryQuota)
}

func TestUsageAccountingSupportsSignedDirectAndBatchDeltas(t *testing.T) {
	setupUserUpdateTestState(t)
	resetBatchUpdateTestState(t)

	user := User{
		Id:           10,
		Username:     "usage-adjustment-user",
		Password:     "password",
		Status:       common.UserStatusEnabled,
		UsedQuota:    1000,
		RequestCount: 3,
	}
	channel := Channel{
		Id:        10,
		Name:      "usage-adjustment-channel",
		Key:       "sk-test",
		Status:    common.ChannelStatusEnabled,
		UsedQuota: 1000,
	}
	require.NoError(t, DB.Create(&user).Error)
	require.NoError(t, DB.Create(&channel).Error)

	UpdateUserUsedQuota(user.Id, -200)
	UpdateUserUsedQuota(user.Id, 50)
	UpdateChannelUsedQuota(channel.Id, -200)
	UpdateChannelUsedQuota(channel.Id, 50)

	var got User
	require.NoError(t, DB.Select("used_quota", "request_count").First(&got, user.Id).Error)
	assert.Equal(t, 850, got.UsedQuota)
	assert.Equal(t, 3, got.RequestCount)
	var gotChannel Channel
	require.NoError(t, DB.Select("used_quota").First(&gotChannel, channel.Id).Error)
	assert.Equal(t, int64(850), gotChannel.UsedQuota)

	common.BatchUpdateEnabled = true
	UpdateUserUsedQuota(user.Id, 400)
	UpdateUserUsedQuota(user.Id, -100)
	UpdateChannelUsedQuota(channel.Id, 400)
	UpdateChannelUsedQuota(channel.Id, -100)

	require.NoError(t, DB.Select("used_quota", "request_count").First(&got, user.Id).Error)
	assert.Equal(t, 850, got.UsedQuota, "batch deltas must remain queued until flush")
	assert.Equal(t, 3, got.RequestCount)
	require.NoError(t, DB.Select("used_quota").First(&gotChannel, channel.Id).Error)
	assert.Equal(t, int64(850), gotChannel.UsedQuota, "batch deltas must remain queued until flush")

	batchUpdate()
	require.NoError(t, DB.Select("used_quota", "request_count").First(&got, user.Id).Error)
	assert.Equal(t, 1150, got.UsedQuota)
	assert.Equal(t, 3, got.RequestCount)
	require.NoError(t, DB.Select("used_quota").First(&gotChannel, channel.Id).Error)
	assert.Equal(t, int64(1150), gotChannel.UsedQuota)
}

func TestBatchUpdateRequeuesUsageWhenDatabaseWriteFails(t *testing.T) {
	setupUserUpdateTestState(t)
	resetBatchUpdateTestState(t)

	user := User{
		Id:       11,
		Username: "batch-retry-user",
		Password: "password",
		Status:   common.UserStatusEnabled,
	}
	require.NoError(t, DB.Create(&user).Error)

	common.BatchUpdateEnabled = true
	UpdateUserUsedQuotaAndRequestCount(user.Id, 10)

	writeFailure := errors.New("batch user update failed")
	require.NoError(t, DB.Callback().Update().Before("gorm:update").Register("test:fail_batch_user_update", func(tx *gorm.DB) {
		if tx.Statement.Table == "users" {
			_ = tx.AddError(writeFailure)
		}
	}))
	t.Cleanup(func() {
		require.NoError(t, DB.Callback().Update().Remove("test:fail_batch_user_update"))
	})

	batchUpdate()

	batchUpdateLocks[BatchUpdateTypeUsedQuota].Lock()
	assert.Equal(t, 10, batchUpdateStores[BatchUpdateTypeUsedQuota][user.Id])
	batchUpdateLocks[BatchUpdateTypeUsedQuota].Unlock()
	batchUpdateLocks[BatchUpdateTypeRequestCount].Lock()
	assert.Equal(t, 1, batchUpdateStores[BatchUpdateTypeRequestCount][user.Id])
	batchUpdateLocks[BatchUpdateTypeRequestCount].Unlock()
}

func TestUpdateUserSettingOnlyUpdatesSetting(t *testing.T) {
	setupUserUpdateTestState(t)

	user := User{
		Id:           2,
		Username:     "setting-user",
		Password:     "password",
		Status:       common.UserStatusEnabled,
		Quota:        1000,
		UsedQuota:    20,
		RequestCount: 3,
	}
	require.NoError(t, DB.Create(&user).Error)

	require.NoError(t, DB.Model(&User{}).Where("id = ?", user.Id).Updates(map[string]any{
		"quota":         gorm.Expr("quota - ?", 250),
		"used_quota":    gorm.Expr("used_quota + ?", 250),
		"request_count": gorm.Expr("request_count + ?", 1),
	}).Error)

	require.NoError(t, UpdateUserSetting(user.Id, func(s *dto.UserSetting, _ int) error {
		s.Language = "zh"
		return nil
	}))

	var got User
	require.NoError(t, DB.First(&got, user.Id).Error)
	assert.Equal(t, 750, got.Quota)
	assert.Equal(t, 270, got.UsedQuota)
	assert.Equal(t, 4, got.RequestCount)
	assert.Equal(t, "zh", got.GetSetting().Language)
}

func TestEnsureEmailAvailableRejectsExistingEmailCaseInsensitive(t *testing.T) {
	setupUserUpdateTestState(t)

	require.NoError(t, DB.Create(&User{
		Username: "existing",
		Password: "old-password",
		Email:    "Taken@Example.com",
		Status:   common.UserStatusEnabled,
	}).Error)

	err := EnsureEmailAvailable(" taken@example.COM ", 0)
	require.ErrorIs(t, err, ErrEmailAlreadyTaken)

	user, err := GetUniqueUserByEmail("TAKEN@example.com")
	require.NoError(t, err)
	assert.Equal(t, "existing", user.Username)

	require.NoError(t, EnsureEmailAvailable("taken@example.com", user.Id))
}

func TestInsertRejectsDuplicateEmailWithoutUniqueIndex(t *testing.T) {
	setupUserUpdateTestState(t)

	require.NoError(t, DB.Create(&User{
		Username: "existing",
		Password: "old-password",
		Email:    "taken@example.com",
		Status:   common.UserStatusEnabled,
	}).Error)

	user := &User{
		Username: "oauth-user",
		Email:    "TAKEN@example.com",
		Role:     common.RoleCommonUser,
		Status:   common.UserStatusEnabled,
	}

	err := user.Insert(0)
	require.ErrorIs(t, err, ErrEmailAlreadyTaken)

	var count int64
	require.NoError(t, DB.Model(&User{}).Where("username = ?", "oauth-user").Count(&count).Error)
	assert.Zero(t, count)
}

func TestInsertKeepsBlankPasswordForPasswordlessUser(t *testing.T) {
	setupUserUpdateTestState(t)

	user := &User{
		Username: "passwordless-user",
		Role:     common.RoleCommonUser,
		Status:   common.UserStatusEnabled,
	}

	require.NoError(t, user.Insert(0))

	var stored User
	require.NoError(t, DB.Where("username = ?", user.Username).First(&stored).Error)
	assert.Empty(t, stored.Password)
}

func TestValidateAndFillRejectsPasswordlessUser(t *testing.T) {
	setupUserUpdateTestState(t)

	require.NoError(t, DB.Create(&User{
		Username: "passwordless-user",
		Password: "",
		Status:   common.UserStatusEnabled,
	}).Error)

	loginUser := User{
		Username: "passwordless-user",
		Password: "NewPassword123",
	}
	err := loginUser.ValidateAndFill()
	require.ErrorIs(t, err, ErrInvalidCredentials)

	var stored User
	require.NoError(t, DB.Where("username = ?", "passwordless-user").First(&stored).Error)
	assert.Empty(t, stored.Password)
}

// Sign-ins that name no account, or one without a password, run the same
// memory-hard password hashing as a wrong password, so response times do not
// reveal which accounts exist. The work is observed through the memory the
// Argon2id parameters require rather than through timing.
func TestVerifyLoginPasswordHashesForUnknownAccounts(t *testing.T) {
	t.Setenv("ACCOUNT_PASSWORD_HASH_ALGORITHM", "argon2id")
	hash, err := common.HashAccountPassword("right-password")
	require.NoError(t, err)
	hashingBytes := func(user *User) uint64 {
		var before, after runtime.MemStats
		runtime.ReadMemStats(&before)
		assert.ErrorIs(t, VerifyLoginPassword(user, "wrong-password"), ErrInvalidCredentials)
		runtime.ReadMemStats(&after)
		return after.TotalAlloc - before.TotalAlloc
	}
	known := hashingBytes(&User{Password: hash, Status: common.UserStatusEnabled})
	require.Greater(t, known, uint64(16<<20))
	for name, user := range map[string]*User{"unknown": nil, "passwordless": {Status: common.UserStatusEnabled}} {
		assert.GreaterOrEqual(t, hashingBytes(user), known*9/10, name)
	}
}

func TestResetUserPasswordByEmailRequiresSingleActiveMatch(t *testing.T) {
	setupUserUpdateTestState(t)

	require.NoError(t, DB.Create(&User{
		Username: "duplicate-1",
		Password: "old-1",
		Email:    "legacy@example.com",
		AffCode:  "dupe1",
		Status:   common.UserStatusEnabled,
	}).Error)
	require.NoError(t, DB.Create(&User{
		Username: "duplicate-2",
		Password: "old-2",
		Email:    "LEGACY@example.com",
		AffCode:  "dupe2",
		Status:   common.UserStatusEnabled,
	}).Error)

	// Neither address is spelled as typed, so neither account is reset.
	err := ResetUserPasswordByEmail("Legacy@example.com", "NewPassword123")
	require.ErrorIs(t, err, ErrEmailAmbiguous)

	var duplicates []User
	require.NoError(t, DB.Where("LOWER(email) = ?", "legacy@example.com").Order("username asc").Find(&duplicates).Error)
	require.Len(t, duplicates, 2)
	assert.Equal(t, "old-1", duplicates[0].Password)
	assert.Equal(t, "old-2", duplicates[1].Password)

	require.NoError(t, DB.Create(&User{
		Username: "unique",
		Password: "old",
		Email:    "unique@example.com",
		AffCode:  "unique",
		Status:   common.UserStatusEnabled,
	}).Error)

	require.NoError(t, ResetUserPasswordByEmail("UNIQUE@example.com", "NewPassword123"))

	var unique User
	require.NoError(t, DB.Where("username = ?", "unique").First(&unique).Error)
	assert.True(t, common.ValidatePasswordAndHash("NewPassword123", unique.Password))

	err = ResetUserPasswordByEmail("missing@example.com", "NewPassword123")
	require.True(t, errors.Is(err, ErrEmailNotFound))
}

func createAccessTokenTestUser(t *testing.T, username string) User {
	t.Helper()
	user := User{
		Username:    username,
		Password:    "unused-password-hash",
		Role:        common.RoleCommonUser,
		Status:      common.UserStatusEnabled,
		Group:       "default",
		AuthVersion: 1,
		AffCode:     username + "-aff",
	}
	require.NoError(t, DB.Create(&user).Error)
	return user
}

func createTestUserAccessToken(t *testing.T, userID int, raw string, expiresAt int64) UserAccessToken {
	t.Helper()
	token := UserAccessToken{Name: raw, TokenHash: AccessTokenFingerprint(raw), TokenHint: AccessTokenHint(raw), ExpiresAt: expiresAt}
	require.NoError(t, token.SetScopes([]string{"profile:read"}))
	require.NoError(t, CreateUserAccessToken(userID, &token, 20))
	return token
}

func TestUserAccessTokenLimitAndOwnership(t *testing.T) {
	setupUserUpdateTestState(t)
	owner := createAccessTokenTestUser(t, "token-owner")
	other := createAccessTokenTestUser(t, "token-other")

	var first UserAccessToken
	for i := range 20 {
		token := createTestUserAccessToken(t, owner.Id, "nap_limit_"+strconv.Itoa(i), 0)
		if i == 0 {
			first = token
		}
	}
	extra := UserAccessToken{TokenHash: AccessTokenFingerprint("nap_limit_extra")}
	require.ErrorIs(t, CreateUserAccessToken(owner.Id, &extra, 20), ErrAccessTokenLimit)
	var count int64
	require.NoError(t, DB.Model(&UserAccessToken{}).Where("user_id = ?", owner.Id).Count(&count).Error)
	assert.EqualValues(t, 20, count)

	_, err := UpdateUserAccessToken(other.Id, first.Id, "stolen", []string{"profile:read"})
	require.ErrorIs(t, err, ErrAccessTokenNotFound)
	_, err = DeleteUserAccessToken(other.Id, first.Id)
	require.ErrorIs(t, err, ErrAccessTokenNotFound)
	stored, err := GetUserAccessToken(owner.Id, first.Id)
	require.NoError(t, err)
	assert.Equal(t, first.Name, stored.Name)

	assert.Equal(t, first.Scopes, stored.Scopes)

	renamed, err := UpdateUserAccessToken(owner.Id, first.Id, "renamed", nil)
	require.NoError(t, err)
	assert.Equal(t, "renamed", renamed.Name)
	assert.Equal(t, first.Scopes, renamed.Scopes, "a rename keeps the grant")
	regranted, err := UpdateUserAccessToken(owner.Id, first.Id, "regranted", []string{"usage:read"})
	require.NoError(t, err)
	assert.Equal(t, "regranted", regranted.Name)
	assert.Equal(t, []string{"usage:read"}, regranted.GetScopes())
	deleted, err := DeleteUserAccessToken(owner.Id, first.Id)
	require.NoError(t, err)
	assert.Equal(t, first.TokenHash, deleted.TokenHash)
	found, err := FindUserAccessTokenByHash(first.TokenHash)
	require.NoError(t, err)
	assert.Nil(t, found)
}

func TestDisablingUserKeepsAccessTokensAndDeletingRemovesThem(t *testing.T) {
	setupUserUpdateTestState(t)
	user := createAccessTokenTestUser(t, "token-lifecycle-user")
	createTestUserAccessToken(t, user.Id, "nap_lifecycle_one", 0)
	createTestUserAccessToken(t, user.Id, "nap_lifecycle_two", time.Now().Add(time.Hour).Unix())
	countTokens := func() int64 {
		var count int64
		require.NoError(t, DB.Model(&UserAccessToken{}).Where("user_id = ?", user.Id).Count(&count).Error)
		return count
	}

	user.Status = common.UserStatusDisabled
	require.NoError(t, user.Update(false))
	assert.EqualValues(t, 2, countTokens())

	revoked, err := user.Delete()
	require.NoError(t, err)
	assert.EqualValues(t, 2, revoked)
	assert.Zero(t, countTokens())

	hardDeleted := createAccessTokenTestUser(t, "token-hard-delete-user")
	createTestUserAccessToken(t, hardDeleted.Id, "nap_hard_delete", 0)
	revoked, err = hardDeleted.HardDelete()
	require.NoError(t, err)
	assert.EqualValues(t, 1, revoked)
	var remaining int64
	require.NoError(t, DB.Model(&UserAccessToken{}).Where("user_id = ?", hardDeleted.Id).Count(&remaining).Error)
	assert.Zero(t, remaining)
}

func TestValidateAuthSessionWithTxChecksAccessTokenIdentity(t *testing.T) {
	setupUserUpdateTestState(t)
	now := time.Now()

	tests := []struct {
		name    string
		prepare func(user *User, token *UserAccessToken, identity *AuthSessionIdentity)
		wantErr bool
	}{
		{name: "active token", prepare: func(*User, *UserAccessToken, *AuthSessionIdentity) {}},
		{name: "expired token", wantErr: true, prepare: func(_ *User, token *UserAccessToken, _ *AuthSessionIdentity) {
			require.NoError(t, DB.Model(token).Update("expires_at", now.Add(-time.Second).Unix()).Error)
		}},
		{name: "deleted token", wantErr: true, prepare: func(user *User, token *UserAccessToken, _ *AuthSessionIdentity) {
			_, err := DeleteUserAccessToken(user.Id, token.Id)
			require.NoError(t, err)
		}},
		{name: "another user's token", wantErr: true, prepare: func(_ *User, _ *UserAccessToken, identity *AuthSessionIdentity) {
			other := createAccessTokenTestUser(t, "token-identity-other")
			identity.UserID = other.Id
		}},
		{name: "stale auth version", wantErr: true, prepare: func(user *User, _ *UserAccessToken, _ *AuthSessionIdentity) {
			require.NoError(t, DB.Model(user).Update("auth_version", 2).Error)
		}},
		{name: "disabled user", wantErr: true, prepare: func(user *User, _ *UserAccessToken, _ *AuthSessionIdentity) {
			require.NoError(t, DB.Model(user).Update("status", common.UserStatusDisabled).Error)
		}},
		{name: "unexpected session version", wantErr: true, prepare: func(_ *User, _ *UserAccessToken, identity *AuthSessionIdentity) {
			identity.SessionVersion = 2
		}},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			require.NoError(t, DB.Exec("DELETE FROM user_access_tokens").Error)
			require.NoError(t, DB.Exec("DELETE FROM users").Error)
			user := createAccessTokenTestUser(t, "token-identity-user")
			token := createTestUserAccessToken(t, user.Id, "nap_identity_token", now.Add(time.Hour).Unix())
			identity := AuthSessionIdentity{
				UserID: user.Id, SessionID: AccessTokenSessionID(token.Id),
				UserAuthVersion: 1, SessionVersion: AccessTokenSessionVersion,
			}
			tt.prepare(&user, &token, &identity)

			txErr := DB.Transaction(func(tx *gorm.DB) error { return ValidateAuthSessionWithTx(tx, identity) })
			plainErr := ValidateAccessTokenIdentity(identity)
			if !tt.wantErr {
				assert.NoError(t, txErr)
				assert.NoError(t, plainErr)
				return
			}
			assert.ErrorIs(t, txErr, ErrUserSessionInactive)
			assert.ErrorIs(t, plainErr, ErrUserSessionInactive)
		})
	}
}

// Account addresses match ignoring letter case the same way on every database:
// sign-in, password reset, the availability check on sign-up and checkout, and
// the administrator's user search. Of older accounts whose addresses differ only
// in case, the one spelled exactly as typed is chosen, and when none or several
// are, the lookup fails like an unknown address rather than picking one.
func TestEmailLookupsIgnoreCaseDatabaseMatrix(t *testing.T) {
	for _, dialect := range []string{"sqlite", "mysql", "postgres"} {
		t.Run(dialect, func(t *testing.T) {
			// The user search and the MySQL address lock name their tables in
			// SQL, so these tables keep their own names.
			db := useMatrixDatabase(t, dialect, "", &User{}, &UserSession{}, &UserAccessToken{}, &TopUp{}, &Log{}, &SubscriptionPlan{}, &UserSubscription{}, &TwoFA{})
			previousRedis, previousBatch, previousQuota := common.RedisEnabled, common.BatchUpdateEnabled, common.QuotaForNewUser
			common.RedisEnabled, common.BatchUpdateEnabled, common.QuotaForNewUser = false, false, 0
			t.Cleanup(func() {
				common.RedisEnabled, common.BatchUpdateEnabled, common.QuotaForNewUser = previousRedis, previousBatch, previousQuota
			})
			// Rows are written directly, as older versions stored them.
			users := map[string]*User{
				"mixed":    {Username: "mixed", Email: "Mixed@Example.com"},
				"lower":    {Username: "dup-lower", Email: "dup@example.com"},
				"upper":    {Username: "dup-upper", Email: "DUP@example.com"},
				"squatter": {Username: "mixed@example.com"},
				"buyer":    {Username: "buyer"},
			}
			for name, user := range users {
				user.Status, user.AffCode = common.UserStatusEnabled, name+"-aff"
				require.NoError(t, db.Create(user).Error)
			}

			for identifier, want := range map[string]string{
				"mixed@EXAMPLE.com":   "mixed",
				" Mixed@Example.com ": "mixed",
				"MIXED@example.com":   "mixed",
				"dup@example.com":     "dup-lower",
				"DUP@example.com":     "dup-upper",
				"Dup@example.com":     "",
				"nobody@example.com":  "",
				"dup-upper":           "dup-upper",
				"mixed":               "mixed",
				"buyer@example.com":   "",
			} {
				user, err := FindLoginUser(identifier)
				require.NoError(t, err, identifier)
				if want == "" {
					assert.Nil(t, user, identifier)
					continue
				}
				require.NotNil(t, user, identifier)
				assert.Equal(t, want, user.Username, identifier)
			}

			for email, want := range map[string]string{"MIXED@example.COM": "mixed", "dup@example.com": "dup-lower", "DUP@example.com": "dup-upper"} {
				user, err := GetUniqueUserByEmail(email)
				require.NoError(t, err, email)
				assert.Equal(t, want, user.Username, email)
			}
			_, err := GetUniqueUserByEmail("Dup@Example.com")
			assert.ErrorIs(t, err, ErrEmailAmbiguous)
			_, err = GetUniqueUserByEmail("nobody@example.com")
			assert.ErrorIs(t, err, ErrEmailNotFound)

			// A reset names one account; an ambiguous address resets none.
			require.ErrorIs(t, ResetUserPasswordByEmail("Dup@example.com", "NewPassword123"), ErrEmailAmbiguous)
			require.NoError(t, ResetUserPasswordByEmail("DUP@example.com", "NewPassword123"))
			var lower, upper User
			require.NoError(t, db.First(&lower, users["lower"].Id).Error)
			require.NoError(t, db.First(&upper, users["upper"].Id).Error)
			assert.Empty(t, lower.Password)
			assert.True(t, common.ValidatePasswordAndHash("NewPassword123", upper.Password))

			assert.ErrorIs(t, EnsureEmailAvailable(" mixed@EXAMPLE.com ", 0), ErrEmailAlreadyTaken)
			assert.NoError(t, EnsureEmailAvailable("MIXED@example.com", users["mixed"].Id))
			fresh := &User{Username: "fresh", Email: " Fresh@Example.COM ", Role: common.RoleCommonUser, Status: common.UserStatusEnabled}
			require.NoError(t, fresh.Insert(0))
			var stored User
			require.NoError(t, db.Where("username = ?", "fresh").First(&stored).Error)
			assert.Equal(t, "fresh@example.com", stored.Email)
			again := &User{Username: "fresh-again", Email: "FRESH@example.com", Role: common.RoleCommonUser, Status: common.UserStatusEnabled}
			assert.ErrorIs(t, again.Insert(0), ErrEmailAlreadyTaken)

			matches, total, err := ListUsers(UserListFilters{Keyword: "DUP@EXAMPLE"}, &common.PageInfo{Page: 1, PageSize: 20}, NewUserSortOptions("id", "asc"))
			require.NoError(t, err)
			assert.EqualValues(t, 2, total)
			require.Len(t, matches, 2)
			assert.ElementsMatch(t, []string{"dup-lower", "dup-upper"}, []string{matches[0].Username, matches[1].Username})

			// A checkout address is stored lowercase, and one another account
			// uses in any case is not copied; the payment is credited either way.
			for i, email := range []string{"Dup@EXAMPLE.com", " Buyer@Example.com "} {
				order := TopUp{UserId: users["buyer"].Id, Amount: 5, Money: 1, TradeNo: fmt.Sprintf("creem-email-%d", i), PaymentProvider: PaymentProviderCreem, PaymentMethod: PaymentMethodCreem, CreateTime: common.GetTimestamp(), Status: common.TopUpStatusPending}
				require.NoError(t, db.Create(&order).Error)
				require.NoError(t, RechargeCreem(order.TradeNo, email, "Buyer", "127.0.0.1"))
			}
			var buyer User
			require.NoError(t, db.First(&buyer, users["buyer"].Id).Error)
			assert.Equal(t, 10, buyer.Quota)
			assert.Equal(t, "buyer@example.com", buyer.Email)
		})
	}
}

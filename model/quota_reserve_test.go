package model

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/SuperMind/supermind/common"
	"github.com/SuperMind/supermind/setting/operation_setting"
	"github.com/glebarez/sqlite"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/driver/mysql"
	"gorm.io/driver/postgres"
	"gorm.io/gorm"
	"gorm.io/gorm/schema"
)

func TestBillingAdjustmentsDatabaseMatrix(t *testing.T) {
	// The adjustments log to the package's shared log database.
	truncateTables(t)
	for _, dialect := range []string{"sqlite", "mysql", "postgres"} {
		t.Run(dialect, func(t *testing.T) {
			var driver gorm.Dialector
			switch dialect {
			case "sqlite":
				driver = sqlite.Open(filepath.Join(t.TempDir(), "quota.db") + "?_pragma=journal_mode(WAL)")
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
			db, err := gorm.Open(driver, &gorm.Config{NamingStrategy: schema.NamingStrategy{TablePrefix: "billing_adjust_test_"}})
			require.NoError(t, err)
			sqlDB, err := db.DB()
			require.NoError(t, err)
			oldDB, oldType := DB, common.MainDatabaseType()
			DB = db
			common.SetMainDatabaseType(common.DatabaseType(dialect))
			initCol()
			tables := []any{&WalletReservation{}, &Channel{}, &Task{}, &UserSubscription{}, &SubscriptionPreConsumeRecord{}, &SubscriptionPlan{}, &User{}, &Token{}}
			t.Cleanup(func() {
				DB = oldDB
				common.SetMainDatabaseType(oldType)
				initCol()
				assert.NoError(t, db.Migrator().DropTable(tables...))
				assert.NoError(t, sqlDB.Close())
			})
			require.NoError(t, db.AutoMigrate(tables...))
			versionQuery := "SELECT version()"
			if dialect == "sqlite" {
				versionQuery = "SELECT sqlite_version()"
			}
			var version string
			require.NoError(t, db.Raw(versionQuery).Scan(&version).Error)
			t.Logf("database version: %s", version)
			t.Run("refund_rollback_and_retry", testSubscriptionRefundRollback)
			t.Run("quota_rows", testQuotaAdjustmentRows)
			t.Run("durable_wallet", testDurableWallet)
			t.Run("token_status_after_refund", testTokenStatusAfterRefund)
			t.Run("cached_token_quota", testCachedTokenQuota)
			t.Run("token_settings_during_reservation", testTokenSettingsDuringReservation)
			t.Run("subscription_settle_overuse", testSubscriptionSettleOveruse)
			t.Run("subscription_expiry", testSubscriptionExpiry)
			t.Run("subscription_refund_after_reset", testSubscriptionRefundAfterReset)
			t.Run("aff_quota_transfer", testAffQuotaTransfer)
			t.Run("usage_overflow", testSubscriptionUsageOverflow)
			t.Run("reservation_retry", testSubscriptionReservationRetry)
			t.Run("subscription_lookup_error", testSubscriptionLookupError)
			for _, mode := range []string{"direct", "batch"} {
				t.Run(mode, func(t *testing.T) {
					resetBatchUpdateTestState(t)
					common.BatchUpdateEnabled = mode == "batch"
					testQuotaWriteBoundaries(t)
				})
			}
		})
	}
}

func TestWalletRewardLimitDatabaseMatrix(t *testing.T) {
	// A site can have old rewards above the current cap, including after a
	// change in the number of wallet units per dollar.
	const limit = 5_000_000_000
	oldUnits, oldRedis := common.QuotaPerUnit, common.RedisEnabled
	oldBonus, oldInviter, oldInvitee := common.QuotaForNewUser, common.QuotaForInviter, common.QuotaForInvitee
	checkin := operation_setting.GetCheckinSetting()
	oldCheckin := *checkin
	t.Cleanup(func() {
		common.QuotaPerUnit, common.RedisEnabled = oldUnits, oldRedis
		common.QuotaForNewUser, common.QuotaForInviter, common.QuotaForInvitee = oldBonus, oldInviter, oldInvitee
		*checkin = oldCheckin
	})
	common.QuotaPerUnit, common.RedisEnabled = 500_000, false
	common.QuotaForNewUser, common.QuotaForInviter, common.QuotaForInvitee = limit+1, limit+2, limit+3
	*checkin = operation_setting.CheckinSetting{Enabled: true, MinQuota: limit + 4, MaxQuota: limit + 4}
	for _, dialect := range []string{"sqlite", "mysql", "postgres"} {
		t.Run(dialect, func(t *testing.T) {
			db := useMatrixDatabase(t, dialect, "wallet_reward_", &User{}, &Log{}, &Checkin{})
			inviter := User{Username: "reward-inviter", AffCode: "abcd"}
			require.NoError(t, db.Create(&inviter).Error)
			user := User{Username: "reward-member"}
			require.NoError(t, user.Insert(inviter.Id))
			assert.Equal(t, limit, user.Quota)
			require.NoError(t, db.First(&inviter, inviter.Id).Error)
			assert.Equal(t, limit, inviter.AffQuota)
			assert.Equal(t, limit, inviter.AffHistoryQuota)
			reward, err := UserCheckin(user.Id)
			require.NoError(t, err)
			assert.Equal(t, limit, reward.QuotaAwarded)
			require.NoError(t, db.First(&user, user.Id).Error)
			assert.Equal(t, 3*limit, user.Quota, "separate grants can accumulate")
			require.NoError(t, db.Model(&User{}).Where("id = ?", inviter.Id).Update("quota", common.MaxWalletQuota).Error)
			_, err = UserCheckin(inviter.Id)
			require.Error(t, err)
			used, err := HasCheckedInToday(inviter.Id)
			require.NoError(t, err)
			assert.False(t, used)
		})
	}
}

func testTokenSettingsDuringReservation(t *testing.T) {
	previousRedis := common.RedisEnabled
	common.RedisEnabled = false
	t.Cleanup(func() { common.RedisEnabled = previousRedis })
	stale := createReserveTestToken(t, 100)
	held, err := TryReserveTokenQuota(stale.Id, stale.Key, 40, false)
	require.NoError(t, err)
	require.True(t, held)
	live := getTokenFromDB(t, stale.Id)
	live.Status = common.TokenStatusDisabled
	require.NoError(t, live.UpdateStatus())

	stale.Name = "renamed"
	stale.UnlimitedQuota = true
	require.NoError(t, stale.UpdateSettings(true))
	updated := getTokenFromDB(t, stale.Id)
	assert.Equal(t, "renamed", updated.Name)
	assert.Equal(t, common.TokenStatusDisabled, updated.Status)
	assert.False(t, updated.UnlimitedQuota)
	assert.Equal(t, 60, updated.RemainQuota)
	assert.Equal(t, 40, updated.UsedQuota)
	require.NoError(t, IncreaseTokenQuota(stale.Id, stale.Key, 40))
	assert.Equal(t, 100, getTokenFromDB(t, stale.Id).RemainQuota)

	stale.RemainQuota = 0
	require.NoError(t, stale.UpdateSettings(false))
	updated = getTokenFromDB(t, stale.Id)
	assert.True(t, updated.UnlimitedQuota)
	assert.Zero(t, updated.RemainQuota)
	assert.Equal(t, common.TokenStatusDisabled, updated.Status)
}

func testCachedTokenQuota(t *testing.T) {
	server := useUserCacheMiniRedis(t)
	token := createReserveTestToken(t, 0)
	_, err := ValidateUserToken(token.Key)
	require.ErrorIs(t, err, ErrTokenInvalid)
	cacheKey := getTokenCacheKey(token.Key)
	server.FastForward(500 * time.Millisecond)
	ttl := server.TTL(cacheKey)
	require.Positive(t, ttl)

	// A refund committed without evicting the zero. Use the complete live
	// record, including its access restrictions, without refreshing the hash.
	require.NoError(t, DB.Model(&token).Updates(map[string]any{
		"remain_quota": 5000, "group": "restricted", "allow_ips": "127.0.0.1", "allow_user_quota_query": true,
	}).Error)
	current, err := ValidateUserToken(token.Key)
	require.NoError(t, err)
	assert.Equal(t, 5000, current.RemainQuota)
	assert.Equal(t, "restricted", current.Group)
	require.NotNil(t, current.AllowIps)
	assert.Equal(t, "127.0.0.1", *current.AllowIps)
	assert.True(t, current.AllowUserQuotaQuery)
	assert.Equal(t, ttl, server.TTL(cacheKey))
	cached, err := cacheGetTokenByKey(token.Key)
	require.NoError(t, err)
	assert.Zero(t, cached.RemainQuota)
	require.NoError(t, common.RDB.HSet(t.Context(), cacheKey, "RemainQuota", -1).Err())
	current, err = ValidateUserToken(token.Key)
	require.NoError(t, err)
	assert.Equal(t, 5000, current.RemainQuota)

	for _, tc := range []struct {
		name, column string
		value        any
	}{
		{"disabled", "status", common.TokenStatusDisabled},
		{"stored_exhausted", "status", common.TokenStatusExhausted},
		{"expired", "expired_time", common.GetTimestamp() - 1},
		{"changed_owner", "user_id", 2},
		{"deleted", "deleted_at", time.Now()},
	} {
		t.Run(tc.name, func(t *testing.T) {
			stale := createReserveTestToken(t, 0)
			_, err := cacheInitToken(stale)
			require.NoError(t, err)
			changes := map[string]any{"remain_quota": 5000, tc.column: tc.value}
			require.NoError(t, DB.Model(&Token{}).Where("id = ?", stale.Id).Updates(changes).Error)
			_, err = ValidateUserToken(stale.Key)
			assert.ErrorIs(t, err, ErrTokenInvalid)
		})
	}

	t.Run("changed_key_case", func(t *testing.T) {
		stale := createReserveTestToken(t, 0)
		_, err := cacheInitToken(stale)
		require.NoError(t, err)
		require.NoError(t, DB.Model(&Token{}).Where("id = ?", stale.Id).Updates(map[string]any{
			"remain_quota": 5000, "key": strings.ToUpper(stale.Key),
		}).Error)
		_, err = ValidateUserToken(stale.Key)
		assert.ErrorIs(t, err, ErrTokenInvalid)
	})

	t.Run("database_unavailable", func(t *testing.T) {
		positive := createReserveTestToken(t, 1)
		unlimited := createReserveTestToken(t, 0)
		require.NoError(t, DB.Model(&unlimited).Update("unlimited_quota", true).Error)
		for _, key := range []string{positive.Key, unlimited.Key} {
			_, err := ValidateUserToken(key)
			require.NoError(t, err)
		}
		db := DB
		ctx, cancel := context.WithCancel(t.Context())
		cancel()
		DB = db.WithContext(ctx)
		t.Cleanup(func() { DB = db })
		_, err := ValidateUserToken(token.Key)
		assert.ErrorIs(t, err, ErrDatabase)
		for _, key := range []string{positive.Key, unlimited.Key} {
			_, err := ValidateUserToken(key)
			assert.NoError(t, err)
		}
	})
}

func testTokenStatusAfterRefund(t *testing.T) {
	previousRedis := common.RedisEnabled
	common.RedisEnabled = false
	t.Cleanup(func() { common.RedisEnabled = previousRedis })

	const amount = 5000
	token := createReserveTestToken(t, amount)
	reserved, err := TryReserveTokenQuota(token.Id, token.Key, amount, false)
	require.NoError(t, err)
	require.True(t, reserved)

	// Another request arrives while the first one holds the entire balance.
	_, err = ValidateUserToken(token.Key)
	require.ErrorIs(t, err, ErrTokenInvalid)
	held, err := GetTokenById(token.Id)
	require.NoError(t, err)
	assert.Zero(t, held.RemainQuota)
	assert.Equal(t, common.TokenStatusEnabled, held.Status)

	require.NoError(t, IncreaseTokenQuota(token.Id, token.Key, amount))
	for range 2 {
		restored, err := ValidateUserToken(token.Key)
		require.NoError(t, err)
		assert.Equal(t, amount, restored.RemainQuota)
		assert.Zero(t, restored.UsedQuota)
		assert.Equal(t, common.TokenStatusEnabled, restored.Status)
	}

	for _, tc := range []struct {
		name         string
		status, want int
		expiry       int64
	}{
		{"disabled", common.TokenStatusDisabled, common.TokenStatusDisabled, -1},
		{"expired", common.TokenStatusEnabled, common.TokenStatusExpired, common.GetTimestamp() - 1},
		{"stored_exhausted", common.TokenStatusExhausted, common.TokenStatusExhausted, -1},
	} {
		t.Run(tc.name, func(t *testing.T) {
			token := createReserveTestToken(t, amount)
			reserved, err := TryReserveTokenQuota(token.Id, token.Key, amount, false)
			require.NoError(t, err)
			require.True(t, reserved)
			require.NoError(t, DB.Model(&token).Updates(map[string]any{"status": tc.status, "expired_time": tc.expiry}).Error)
			require.NoError(t, IncreaseTokenQuota(token.Id, token.Key, amount))
			_, err = ValidateUserToken(token.Key)
			require.ErrorIs(t, err, ErrTokenInvalid)
			restored, err := GetTokenById(token.Id)
			require.NoError(t, err)
			assert.Equal(t, amount, restored.RemainQuota)
			assert.Equal(t, tc.want, restored.Status)
		})
	}
}

func testQuotaWriteBoundaries(t *testing.T) {
	useUserCacheMiniRedis(t)
	user := createReserveTestUser(t, 100)
	token := createReserveTestToken(t, 100)
	require.NoError(t, populateUserCache(user))
	_, err := cacheInitToken(token)
	require.NoError(t, err)

	writeFailure := errors.New("write rejected")
	fail := true
	require.NoError(t, DB.Callback().Update().Before("gorm:update").Register("test:reject_quota_write", func(tx *gorm.DB) {
		if fail {
			_ = tx.AddError(writeFailure)
		}
	}))
	t.Cleanup(func() { assert.NoError(t, DB.Callback().Update().Remove("test:reject_quota_write")) })
	assert.ErrorIs(t, DecreaseUserQuota(user.Id, 7, false), writeFailure)
	assert.ErrorIs(t, IncreaseUserQuota(user.Id, 3, false), writeFailure)
	assert.ErrorIs(t, DecreaseTokenQuota(token.Id, token.Key, 9), writeFailure)
	assert.ErrorIs(t, IncreaseTokenQuota(token.Id, token.Key, 2), writeFailure)
	reserved, err := TryReserveUserQuota(user.Id, 11)
	assert.False(t, reserved)
	assert.ErrorIs(t, err, writeFailure)
	for _, unlimited := range []bool{false, true} {
		reserved, err = TryReserveTokenQuota(token.Id, token.Key, 13, unlimited)
		assert.False(t, reserved)
		assert.ErrorIs(t, err, writeFailure)
	}
	cachedUser, err := cacheGetUserBase(user.Id)
	require.NoError(t, err)
	assert.Equal(t, 100, cachedUser.Quota)
	cachedToken, err := cacheGetTokenByKey(token.Key)
	require.NoError(t, err)
	assert.Equal(t, 100, cachedToken.RemainQuota)
	assert.Zero(t, cachedToken.UsedQuota)

	fail = false
	require.NoError(t, DecreaseUserQuota(user.Id, 7, false))
	require.NoError(t, IncreaseUserQuota(user.Id, 3, false))
	require.NoError(t, DecreaseTokenQuota(token.Id, token.Key, 9))
	require.NoError(t, IncreaseTokenQuota(token.Id, token.Key, 2))
	reserved, err = TryReserveUserQuota(user.Id, 11)
	require.NoError(t, err)
	require.True(t, reserved)
	for _, unlimited := range []bool{false, true} {
		reserved, err = TryReserveTokenQuota(token.Id, token.Key, 13, unlimited)
		require.NoError(t, err)
		require.True(t, reserved)
	}
	// The SQL state already includes every acknowledged change before any flush.
	// Flushing afterwards must not replay either rejected or committed money.
	for range 2 {
		assert.Equal(t, 85, getUserQuotaFromDB(t, user.Id))
		saved := getTokenFromDB(t, token.Id)
		assert.Equal(t, 67, saved.RemainQuota)
		assert.Equal(t, 33, saved.UsedQuota)
		batchUpdate()
	}

	// Model a lost acknowledgement *after* the database committed. The caller
	// cannot infer rollback from the error; the worker must never retry it.
	ackLost := errors.New("commit acknowledgement lost")
	require.NoError(t, DB.Callback().Update().After("gorm:commit_or_rollback_transaction").Register("test:lose_quota_ack", func(tx *gorm.DB) {
		_ = tx.AddError(ackLost)
	}))
	t.Cleanup(func() { assert.NoError(t, DB.Callback().Update().Remove("test:lose_quota_ack")) })
	assert.ErrorIs(t, DecreaseUserQuota(user.Id, 5, false), ackLost)
	assert.ErrorIs(t, DecreaseTokenQuota(token.Id, token.Key, 4), ackLost)
	batchUpdate()
	assert.Equal(t, 80, getUserQuotaFromDB(t, user.Id))
	saved := getTokenFromDB(t, token.Id)
	assert.Equal(t, 63, saved.RemainQuota)
	assert.Equal(t, 37, saved.UsedQuota)
}

func testSubscriptionRefundRollback(t *testing.T) {
	sub := UserSubscription{AmountUsed: 70, AmountTotal: 100}
	require.NoError(t, DB.Create(&sub).Error)
	record := SubscriptionPreConsumeRecord{RequestId: "refund-test", UserSubscriptionId: sub.Id, PreConsumed: 20, Status: "consumed"}
	require.NoError(t, DB.Create(&record).Error)

	writeFailure := errors.New("refund marker write failed")
	fail := true
	require.NoError(t, DB.Callback().Update().Before("gorm:update").Register("test:fail_refund_marker", func(tx *gorm.DB) {
		if _, ok := tx.Statement.Model.(*SubscriptionPreConsumeRecord); ok && fail {
			_ = tx.AddError(writeFailure)
		}
	}))
	require.ErrorIs(t, RefundSubscriptionPreConsume(record.RequestId), writeFailure)
	require.NoError(t, DB.First(&sub, sub.Id).Error)
	require.NoError(t, DB.First(&record, record.Id).Error)
	assert.EqualValues(t, 70, sub.AmountUsed)
	assert.Equal(t, "consumed", record.Status)

	fail = false
	for range 2 { // Successful retry, then replay of the same request.
		require.NoError(t, RefundSubscriptionPreConsume(record.RequestId))
		require.NoError(t, DB.First(&sub, sub.Id).Error)
		require.NoError(t, DB.First(&record, record.Id).Error)
		assert.EqualValues(t, 50, sub.AmountUsed)
		assert.Equal(t, "refunded", record.Status)
	}
}

func testQuotaAdjustmentRows(t *testing.T) {
	user := User{Username: "quota-row", Quota: common.MaxWalletQuota, UsedQuota: 37}
	require.NoError(t, DB.Create(&user).Error)
	token := createReserveTestToken(t, 20)
	assert.ErrorIs(t, IncreaseUserQuota(user.Id, 1, true), ErrWalletQuotaLimitExceeded)
	require.NoError(t, IncreaseUserQuota(user.Id, 0, true))
	require.NoError(t, DecreaseUserQuota(user.Id, 0, true))
	require.NoError(t, DecreaseUserQuota(user.Id, 2, true))
	require.NoError(t, IncreaseUserQuota(user.Id, 1, true))
	quota, err := GetUserQuota(user.Id, true)
	require.NoError(t, err)
	assert.Equal(t, int(common.MaxWalletQuota)-1, quota)
	remaining, used, err := GetUserQuotaSnapshot(user.Id)
	require.NoError(t, err)
	assert.Equal(t, quota, remaining)
	assert.Equal(t, 37, used)
	require.NoError(t, DecreaseTokenQuota(token.Id, token.Key, 2))
	require.NoError(t, IncreaseTokenQuota(token.Id, token.Key, 1))
	require.NoError(t, IncreaseTokenQuota(token.Id, token.Key, 0))
	require.NoError(t, DecreaseTokenQuota(token.Id, token.Key, 0))
	saved := getTokenFromDB(t, token.Id)
	assert.Equal(t, 19, saved.RemainQuota)
	assert.Equal(t, 1, saved.UsedQuota)
	remaining, unlimited, err := GetTokenQuotaSnapshot(token.Id, token.UserId)
	require.NoError(t, err)
	assert.Equal(t, 19, remaining)
	assert.False(t, unlimited)
	_, _, err = GetTokenQuotaSnapshot(token.Id, token.UserId+1)
	assert.ErrorIs(t, err, gorm.ErrRecordNotFound)

	require.NoError(t, DB.Delete(&user).Error)
	require.NoError(t, DB.Delete(&token).Error)
	_, _, err = GetTokenQuotaSnapshot(token.Id, token.UserId)
	assert.ErrorIs(t, err, gorm.ErrRecordNotFound)
	_, _, err = GetUserQuotaSnapshot(user.Id)
	assert.ErrorIs(t, err, gorm.ErrRecordNotFound)
	_, err = GetUserQuota(user.Id, true)
	assert.ErrorIs(t, err, gorm.ErrRecordNotFound)
	assert.ErrorIs(t, IncreaseUserQuota(user.Id, 1, true), gorm.ErrRecordNotFound)
	assert.ErrorIs(t, DecreaseUserQuota(user.Id, 1, true), gorm.ErrRecordNotFound)
	assert.ErrorIs(t, IncreaseTokenQuota(token.Id, token.Key, 1), gorm.ErrRecordNotFound)
	assert.ErrorIs(t, DecreaseTokenQuota(token.Id, token.Key, 1), gorm.ErrRecordNotFound)
}

// Settlement past a subscription's total is never dropped: a wallet-overflow
// subscription takes what the wallet balance covers, the rest is overuse, and
// both reset paths keep overuse beyond the allowances of the passed periods.
func testSubscriptionSettleOveruse(t *testing.T) {
	plan := SubscriptionPlan{Id: 9701, Title: "overuse", TotalAmount: 100, QuotaResetPeriod: SubscriptionResetCustom, QuotaResetCustomSeconds: 3600}
	require.NoError(t, DB.Create(&plan).Error)
	now := GetDBTimestamp()

	// Wallet overflow: the part past the plan total is charged to the wallet in full, into debt if needed.
	user := createReserveTestUser(t, 30)
	sub := UserSubscription{UserId: user.Id, PlanId: plan.Id, AmountTotal: 100, AmountUsed: 90, AllowWalletOverflow: true, Status: "active", StartTime: now - 60, EndTime: now + 86400}
	require.NoError(t, DB.Create(&sub).Error)
	assert.Error(t, ReserveUserSubscriptionDelta(sub.Id, sub.QuotaPeriod, 20))
	charged, err := PostConsumeUserSubscriptionDelta(sub.Id, 0, 50)
	require.NoError(t, err)
	assert.EqualValues(t, 40, charged)
	assert.Equal(t, -10, getUserQuotaFromDB(t, user.Id))
	require.NoError(t, DB.First(&sub, sub.Id).Error)
	assert.EqualValues(t, 100, sub.AmountUsed)
	// A refund on a full subscription is never refused.
	charged, err = PostConsumeUserSubscriptionDelta(sub.Id, 0, -5)
	require.NoError(t, err)
	assert.Zero(t, charged)
	require.NoError(t, DB.First(&sub, sub.Id).Error)
	assert.EqualValues(t, 95, sub.AmountUsed)

	// Without wallet overflow the excess stays on the subscription, and a reset carries it over.
	strictUser := createReserveTestUser(t, 30)
	strict := UserSubscription{UserId: strictUser.Id, PlanId: plan.Id, AmountTotal: 100, AmountUsed: 90, Status: "active", StartTime: now - 60, EndTime: now + 86400}
	require.NoError(t, DB.Create(&strict).Error)
	charged, err = PostConsumeUserSubscriptionDelta(strict.Id, 0, 20)
	require.NoError(t, err)
	assert.Zero(t, charged)
	assert.Equal(t, 30, getUserQuotaFromDB(t, strictUser.Id))
	require.NoError(t, DB.First(&strict, strict.Id).Error)
	assert.EqualValues(t, 110, strict.AmountUsed)
	_, err = AdminResetUserSubscriptionsByPlan(strictUser.Id, plan.Id, false)
	require.NoError(t, err)
	require.NoError(t, DB.First(&strict, strict.Id).Error)
	assert.EqualValues(t, 10, strict.AmountUsed)

	// Three reset boundaries have passed: 350 used leaves 50 owed in the new period.
	other := createReserveTestUser(t, 0)
	lagging := UserSubscription{UserId: other.Id, PlanId: plan.Id, AmountTotal: 100, AmountUsed: 350, Status: "active", StartTime: now - 4*3600, EndTime: now + 86400,
		LastResetTime: now - 3*3600 - 10, NextResetTime: now - 2*3600 - 10}
	require.NoError(t, DB.Create(&lagging).Error)
	_, err = PreConsumeUserSubscription("overuse-carry-1", other.Id, "m", 0, 51)
	require.Error(t, err)
	res, err := PreConsumeUserSubscription("overuse-carry-2", other.Id, "m", 0, 50)
	require.NoError(t, err)
	assert.EqualValues(t, 50, res.AmountUsedBefore)
	assert.EqualValues(t, 100, res.AmountUsedAfter)
}

// Expiry is all or nothing per user: a failed lookup keeps the subscription
// active and the group upgraded for the next run to retry. Overuse that no
// remaining reset period pays off is charged to the wallet when the
// subscription expires, and so is a settlement that arrives after expiry.
// A request that reserved quota before a reset and fails after it must not
// credit the new period: the reset already cleared the usage the reservation
// was counted in. Scheduled and administrator resets both start a period.
func testSubscriptionRefundAfterReset(t *testing.T) {
	plan := SubscriptionPlan{Id: 9703, Title: "reset refund", TotalAmount: 100, QuotaResetPeriod: SubscriptionResetCustom, QuotaResetCustomSeconds: 3600}
	require.NoError(t, DB.Create(&plan).Error)
	InvalidateSubscriptionPlanCache(plan.Id)
	now := GetDBTimestamp()
	user := createReserveTestUser(t, 0)
	sub := UserSubscription{UserId: user.Id, PlanId: plan.Id, AmountTotal: 100, Status: "active",
		StartTime: now - 1800, EndTime: now + 7*24*3600, LastResetTime: now - 1800, NextResetTime: now + 1800}
	require.NoError(t, DB.Create(&sub).Error)
	used := func() int64 {
		t.Helper()
		var stored UserSubscription
		require.NoError(t, DB.First(&stored, sub.Id).Error)
		return stored.AmountUsed
	}
	reserve := func(requestId string, amount int64) {
		t.Helper()
		_, err := PreConsumeUserSubscription(requestId, user.Id, "", 0, amount)
		require.NoError(t, err)
	}

	reserve("reset-refund-old", 40)
	require.EqualValues(t, 40, used())
	require.NoError(t, DB.Model(&UserSubscription{}).Where("id = ?", sub.Id).
		Updates(map[string]any{"last_reset_time": now - 3700, "next_reset_time": now - 100}).Error)
	n, err := ResetDueSubscriptions(10)
	require.NoError(t, err)
	require.Equal(t, 1, n)
	require.Zero(t, used())

	reserve("reset-refund-new", 30)
	require.NoError(t, RefundSubscriptionPreConsume("reset-refund-old"))
	assert.EqualValues(t, 30, used(), "the old period's reservation must not credit the new period")
	require.NoError(t, RefundSubscriptionPreConsume("reset-refund-old"))
	assert.EqualValues(t, 30, used())
	var record SubscriptionPreConsumeRecord
	require.NoError(t, DB.Where("request_id = ?", "reset-refund-old").First(&record).Error)
	assert.Equal(t, "refunded", record.Status)
	require.NoError(t, RefundSubscriptionPreConsume("reset-refund-new"))
	assert.Zero(t, used(), "a reservation in the current period is refunded")

	// An administrator's reset that keeps the reset schedule starts a period too.
	reserve("admin-reset-old", 20)
	require.NoError(t, DB.Transaction(func(tx *gorm.DB) error {
		var locked UserSubscription
		if err := tx.First(&locked, sub.Id).Error; err != nil {
			return err
		}
		return resetUserSubscriptionTx(tx, &locked, &plan, GetDBTimestamp(), false)
	}))
	reserve("admin-reset-new", 10)
	require.NoError(t, RefundSubscriptionPreConsume("admin-reset-old"))
	assert.EqualValues(t, 10, used())

	// Settlement and task refunds go through PostConsumeUserSubscriptionDelta with the period of
	// the request's reservation. A negative delta from a closed period changes nothing; one from
	// the current period and any positive delta still apply.
	stale, err := PreConsumeUserSubscription("delta-old", user.Id, "", 0, 50)
	require.NoError(t, err)
	require.EqualValues(t, 60, used())
	require.NoError(t, DB.Transaction(func(tx *gorm.DB) error {
		var locked UserSubscription
		if err := tx.First(&locked, sub.Id).Error; err != nil {
			return err
		}
		return resetUserSubscriptionTx(tx, &locked, &plan, GetDBTimestamp(), false)
	}))
	current, err := PreConsumeUserSubscription("delta-new", user.Id, "", 0, 40)
	require.NoError(t, err)
	require.Equal(t, stale.QuotaPeriod+1, current.QuotaPeriod)
	charged, err := PostConsumeUserSubscriptionDelta(sub.Id, stale.QuotaPeriod, -45)
	require.NoError(t, err)
	assert.Zero(t, charged)
	assert.EqualValues(t, 40, used(), "a settlement refund from the closed period must not credit the new one")
	charged, err = PostConsumeUserSubscriptionDelta(sub.Id, stale.QuotaPeriod, 5)
	require.NoError(t, err)
	assert.Zero(t, charged)
	assert.EqualValues(t, 45, used(), "a late charge from the closed period is still taken")
	charged, err = PostConsumeUserSubscriptionDelta(sub.Id, current.QuotaPeriod, -15)
	require.NoError(t, err)
	assert.Zero(t, charged)
	assert.EqualValues(t, 30, used(), "a refund in the current period is credited")
}

func testSubscriptionExpiry(t *testing.T) {
	plan := SubscriptionPlan{Id: 9702, Title: "expiry", TotalAmount: 100, QuotaResetPeriod: SubscriptionResetCustom, QuotaResetCustomSeconds: 3600}
	require.NoError(t, DB.Create(&plan).Error)
	now := GetDBTimestamp()
	userGroup := func(id int) string {
		var user User
		require.NoError(t, DB.Select(commonGroupCol).First(&user, id).Error)
		return user.Group
	}
	subStatus := func(id int) string {
		var sub UserSubscription
		require.NoError(t, DB.First(&sub, id).Error)
		return sub.Status
	}

	upgraded := createReserveTestUser(t, 0)
	require.NoError(t, DB.Model(&User{}).Where("id = ?", upgraded.Id).Update(commonGroupCol, "premium").Error)
	// No reset boundary falls before the end, so 30 of overuse is left.
	elevating := UserSubscription{UserId: upgraded.Id, PlanId: plan.Id, AmountTotal: 100, AmountUsed: 130, Status: "active",
		StartTime: now - 1800, EndTime: now - 10, UpgradeGroup: "premium", PrevUserGroup: "default"}
	require.NoError(t, DB.Create(&elevating).Error)
	require.NoError(t, LOG_DB.Where("user_id = ?", upgraded.Id).Delete(&Log{}).Error)

	lookupFailure := errors.New("transient lookup failure")
	fired := false
	require.NoError(t, DB.Callback().Query().After("gorm:query").Register("test:fail_expired_lookup", func(tx *gorm.DB) {
		if !fired && strings.Contains(tx.Statement.SQL.String(), "downgrade_group <> ") {
			fired = true
			_ = tx.AddError(lookupFailure)
		}
	}))
	t.Cleanup(func() { assert.NoError(t, DB.Callback().Query().Remove("test:fail_expired_lookup")) })
	_, err := ExpireDueSubscriptions(10)
	require.ErrorIs(t, err, lookupFailure)
	assert.Equal(t, "active", subStatus(elevating.Id))
	assert.Equal(t, "premium", userGroup(upgraded.Id))
	assert.Equal(t, 0, getUserQuotaFromDB(t, upgraded.Id))

	n, err := ExpireDueSubscriptions(10)
	require.NoError(t, err)
	assert.Equal(t, 1, n)
	assert.Equal(t, "expired", subStatus(elevating.Id))
	assert.Equal(t, "default", userGroup(upgraded.Id))
	assert.Equal(t, -30, getUserQuotaFromDB(t, upgraded.Id))
	var chargeLogs int64
	require.NoError(t, LOG_DB.Model(&Log{}).Where("user_id = ? AND type = ?", upgraded.Id, LogTypeSystem).Count(&chargeLogs).Error)
	assert.EqualValues(t, 1, chargeLogs)
	// A later run finds nothing due and charges nothing again.
	n, err = ExpireDueSubscriptions(10)
	require.NoError(t, err)
	assert.Zero(t, n)
	assert.Equal(t, -30, getUserQuotaFromDB(t, upgraded.Id))

	// Expiry itself cannot start another allowance, even if a stored
	// schedule still points to that boundary.
	for _, hours := range []int64{1, 2} {
		owner := createReserveTestUser(t, 100)
		end := now - 10
		start := end - hours*3600
		sub := UserSubscription{UserId: owner.Id, PlanId: plan.Id, AmountTotal: 100, AmountUsed: 100*hours + 30,
			Status: "active", StartTime: start, LastResetTime: start, NextResetTime: start + 3600, EndTime: end}
		require.NoError(t, DB.Create(&sub).Error)
		n, err := ExpireDueSubscriptions(10)
		require.NoError(t, err)
		assert.Equal(t, 1, n)
		assert.Equal(t, 70, getUserQuotaFromDB(t, owner.Id), "a %d-hour subscription owes 30 at expiry", hours)
	}

	// A reset boundary passed before the end but was not applied yet: its allowance pays off
	// 100 of the 250 used, leaving 50 of overuse. A subscription within its total costs nothing.
	user := createReserveTestUser(t, 100)
	lagging := UserSubscription{UserId: user.Id, PlanId: plan.Id, AmountTotal: 100, AmountUsed: 250, Status: "active",
		StartTime: now - 7200, EndTime: now - 10, LastResetTime: now - 7200, NextResetTime: now - 3600}
	require.NoError(t, DB.Create(&lagging).Error)
	within := UserSubscription{UserId: user.Id, PlanId: plan.Id, AmountTotal: 100, AmountUsed: 100, Status: "active",
		StartTime: now - 1800, EndTime: now - 10}
	require.NoError(t, DB.Create(&within).Error)
	n, err = ExpireDueSubscriptions(10)
	require.NoError(t, err)
	assert.Equal(t, 2, n)
	assert.Equal(t, 50, getUserQuotaFromDB(t, user.Id))
	require.NoError(t, DB.First(&lagging, lagging.Id).Error)
	assert.Equal(t, "expired", lagging.Status)
	assert.EqualValues(t, 150, lagging.AmountUsed)

	// A request reserved before expiry settles after it: the excess goes to the wallet.
	charged, err := PostConsumeUserSubscriptionDelta(lagging.Id, 0, 20)
	require.NoError(t, err)
	assert.EqualValues(t, 20, charged)
	assert.Equal(t, 30, getUserQuotaFromDB(t, user.Id))
	charged, err = PostConsumeUserSubscriptionDelta(within.Id, 0, -10)
	require.NoError(t, err)
	assert.Zero(t, charged)
	charged, err = PostConsumeUserSubscriptionDelta(within.Id, 0, 10)
	require.NoError(t, err)
	assert.Zero(t, charged)
	assert.Equal(t, 30, getUserQuotaFromDB(t, user.Id))
	// The late charge stays recorded as paid overuse, so a refund of all 70 paid returns all of it.
	require.NoError(t, DB.First(&lagging, lagging.Id).Error)
	assert.EqualValues(t, 170, lagging.AmountUsed)
	charged, err = PostConsumeUserSubscriptionDelta(lagging.Id, 0, -70)
	require.NoError(t, err)
	assert.Zero(t, charged)
	assert.Equal(t, 100, getUserQuotaFromDB(t, user.Id))

	// No overuse at expiry while A (60) and B (40) are running. A settles 10 more after expiry and
	// pays it from the wallet; B then fails. Real usage is 70 of 100, so B's refund returns the 10.
	late := createReserveTestUser(t, 0)
	lateSub := UserSubscription{UserId: late.Id, PlanId: plan.Id, AmountTotal: 100, Status: "active",
		StartTime: now - 1800, EndTime: now + 3600}
	require.NoError(t, DB.Create(&lateSub).Error)
	for _, reservation := range []struct {
		requestId string
		amount    int64
	}{{"expiry-late-a", 60}, {"expiry-late-b", 40}} {
		_, err := PreConsumeUserSubscription(reservation.requestId, late.Id, "", 0, reservation.amount)
		require.NoError(t, err)
	}
	require.NoError(t, DB.Model(&UserSubscription{}).Where("id = ?", lateSub.Id).Update("end_time", now-10).Error)
	n, err = ExpireDueSubscriptions(10)
	require.NoError(t, err)
	assert.Equal(t, 1, n)
	assert.Zero(t, getUserQuotaFromDB(t, late.Id))
	charged, err = PostConsumeUserSubscriptionDelta(lateSub.Id, 0, 10)
	require.NoError(t, err)
	assert.EqualValues(t, 10, charged)
	assert.Equal(t, -10, getUserQuotaFromDB(t, late.Id))
	require.NoError(t, RefundSubscriptionPreConsume("expiry-late-b"))
	assert.Zero(t, getUserQuotaFromDB(t, late.Id))
	require.NoError(t, DB.First(&lateSub, lateSub.Id).Error)
	assert.EqualValues(t, 70, lateSub.AmountUsed)

	// Requests still running at expiry: A reserved 50, B 30, C 20 and settled 50 more, so expiry
	// charges 50 of overuse. B then fails and A settles 40 below its reservation; real usage is 80
	// of 100, so both refunds give the expiry charge back to the wallet.
	inflight := createReserveTestUser(t, 0)
	require.NoError(t, LOG_DB.Where("user_id = ?", inflight.Id).Delete(&Log{}).Error)
	running := UserSubscription{UserId: inflight.Id, PlanId: plan.Id, AmountTotal: 100, Status: "active",
		StartTime: now - 1800, EndTime: now + 3600}
	require.NoError(t, DB.Create(&running).Error)
	for _, reservation := range []struct {
		requestId string
		amount    int64
	}{{"expiry-inflight-a", 50}, {"expiry-inflight-b", 30}, {"expiry-inflight-c", 20}} {
		_, err := PreConsumeUserSubscription(reservation.requestId, inflight.Id, "", 0, reservation.amount)
		require.NoError(t, err)
	}
	charged, err = PostConsumeUserSubscriptionDelta(running.Id, 0, 50)
	require.NoError(t, err)
	assert.Zero(t, charged)
	require.NoError(t, DB.Model(&UserSubscription{}).Where("id = ?", running.Id).Update("end_time", now-10).Error)
	n, err = ExpireDueSubscriptions(10)
	require.NoError(t, err)
	assert.Equal(t, 1, n)
	assert.Equal(t, -50, getUserQuotaFromDB(t, inflight.Id))

	require.NoError(t, RefundSubscriptionPreConsume("expiry-inflight-b"))
	assert.Equal(t, -20, getUserQuotaFromDB(t, inflight.Id))
	require.NoError(t, RefundSubscriptionPreConsume("expiry-inflight-b"))
	assert.Equal(t, -20, getUserQuotaFromDB(t, inflight.Id))
	charged, err = PostConsumeUserSubscriptionDelta(running.Id, 0, -40)
	require.NoError(t, err)
	assert.Zero(t, charged)
	assert.Equal(t, 0, getUserQuotaFromDB(t, inflight.Id))
	require.NoError(t, DB.First(&running, running.Id).Error)
	assert.EqualValues(t, 80, running.AmountUsed)
	var returnLogs int64
	require.NoError(t, LOG_DB.Model(&Log{}).Where("user_id = ? AND type = ?", inflight.Id, LogTypeSystem).Count(&returnLogs).Error)
	assert.EqualValues(t, 3, returnLogs)
	// Refunds within the plan total have nothing left to give back.
	charged, err = PostConsumeUserSubscriptionDelta(running.Id, 0, -30)
	require.NoError(t, err)
	assert.Zero(t, charged)
	assert.Equal(t, 0, getUserQuotaFromDB(t, inflight.Id))

	// A wallet that cannot take the return keeps the paid overuse on the subscription, so a later
	// refund can still return it; an unpaid late overflow is never recorded as paid overuse.
	capped := createReserveTestUser(t, common.MaxWalletQuota)
	paid := UserSubscription{UserId: capped.Id, PlanId: plan.Id, AmountTotal: 100, AmountUsed: 130, Status: "expired",
		StartTime: now - 1800, EndTime: now - 10}
	require.NoError(t, DB.Create(&paid).Error)
	_, err = PostConsumeUserSubscriptionDelta(paid.Id, 0, -20)
	require.NoError(t, err)
	assert.Equal(t, common.MaxWalletQuota, getUserQuotaFromDB(t, capped.Id))
	require.NoError(t, DB.First(&paid, paid.Id).Error)
	assert.EqualValues(t, 130, paid.AmountUsed)
	require.NoError(t, DB.Model(&User{}).Where("id = ?", capped.Id).Update("quota", 0).Error)
	_, err = PostConsumeUserSubscriptionDelta(paid.Id, 0, -20)
	require.NoError(t, err)
	assert.Equal(t, 20, getUserQuotaFromDB(t, capped.Id))
	require.NoError(t, DB.First(&paid, paid.Id).Error)
	assert.EqualValues(t, 110, paid.AmountUsed)

	orphan := UserSubscription{UserId: capped.Id + 1000, PlanId: plan.Id, AmountTotal: 100, AmountUsed: 110, Status: "expired",
		StartTime: now - 1800, EndTime: now - 10}
	require.NoError(t, DB.Create(&orphan).Error)
	charged, err = PostConsumeUserSubscriptionDelta(orphan.Id, 0, 20)
	require.NoError(t, err)
	assert.Zero(t, charged)
	require.NoError(t, DB.First(&orphan, orphan.Id).Error)
	assert.EqualValues(t, 110, orphan.AmountUsed)
}

// A referral transfer moves quota only while the referral balance covers it and
// the wallet stays within its ceiling, and the cache then reloads the committed row.
func testAffQuotaTransfer(t *testing.T) {
	useUserCacheMiniRedis(t)
	transfer := common.QuotaFromFloat(common.QuotaPerUnit)
	newUser := func(quota int) User {
		user := createReserveTestUser(t, quota)
		require.NoError(t, DB.Model(&User{}).Where("id = ?", user.Id).Update("aff_quota", 2*transfer).Error)
		return user
	}
	affQuota := func(id int) int {
		var user User
		require.NoError(t, DB.Select("aff_quota").First(&user, id).Error)
		return user.AffQuota
	}

	user := newUser(7)
	require.NoError(t, populateUserCache(user))
	require.NoError(t, user.TransferAffQuotaToQuota(transfer))
	assert.Equal(t, 7+transfer, getUserQuotaFromDB(t, user.Id))
	assert.Equal(t, transfer, affQuota(user.Id))
	cached, err := GetUserCache(user.Id)
	require.NoError(t, err)
	assert.Equal(t, 7+transfer, cached.Quota)

	var message *common.Message
	require.ErrorAs(t, user.TransferAffQuotaToQuota(transfer+1), &message)
	assert.Equal(t, "Not enough referral rewards for this transfer", message.Key)
	assert.Equal(t, transfer, affQuota(user.Id))

	limit := common.WalletOperationQuotaLimit()
	grantee := newUser(19)
	require.NoError(t, DB.Model(&User{}).Where("id = ?", grantee.Id).Update("aff_quota", limit+1).Error)
	require.ErrorAs(t, grantee.TransferAffQuotaToQuota(limit+1), &message)
	assert.Equal(t, limit, message.Quotas["amount"])
	assert.Equal(t, 19, getUserQuotaFromDB(t, grantee.Id))
	assert.Equal(t, limit+1, affQuota(grantee.Id))
	require.NoError(t, grantee.TransferAffQuotaToQuota(limit))
	assert.Equal(t, limit+19, getUserQuotaFromDB(t, grantee.Id))
	assert.Equal(t, 1, affQuota(grantee.Id))

	full := newUser(common.MaxWalletQuota - transfer + 1)
	assert.ErrorIs(t, full.TransferAffQuotaToQuota(transfer), ErrWalletQuotaLimitExceeded)
	assert.Equal(t, common.MaxWalletQuota-transfer+1, getUserQuotaFromDB(t, full.Id))
	assert.Equal(t, 2*transfer, affQuota(full.Id))
}

func createReserveTestUser(t *testing.T, quota int) User {
	t.Helper()
	user := User{
		Username:    "reserve-user-" + common.GetRandomString(6),
		Password:    "unused-password-hash",
		Role:        common.RoleCommonUser,
		Status:      common.UserStatusEnabled,
		Group:       "default",
		AuthVersion: 1,
		Quota:       quota,
		AffCode:     "reserve-aff-" + common.GetRandomString(8),
	}
	require.NoError(t, DB.Create(&user).Error)
	return user
}

func createReserveTestToken(t *testing.T, remainQuota int) Token {
	t.Helper()
	token := Token{
		UserId:      1,
		Key:         "reserve-token-" + common.GetRandomString(8),
		Name:        "reserve-test",
		Status:      common.TokenStatusEnabled,
		ExpiredTime: -1,
		RemainQuota: remainQuota,
	}
	require.NoError(t, token.Insert())
	return token
}

func getUserQuotaFromDB(t *testing.T, id int) int {
	t.Helper()
	var user User
	require.NoError(t, DB.Select("quota").First(&user, id).Error)
	return user.Quota
}

func getTokenFromDB(t *testing.T, id int) Token {
	t.Helper()
	var token Token
	require.NoError(t, DB.First(&token, id).Error)
	return token
}

func resetBatchUpdateTestState(t *testing.T) {
	t.Helper()
	oldBatchEnabled := common.BatchUpdateEnabled
	common.BatchUpdateEnabled = false
	for i := range BatchUpdateTypeCount {
		batchUpdateLocks[i].Lock()
		batchUpdateStores[i] = make(map[int]int)
		batchUpdateLocks[i].Unlock()
	}
	t.Cleanup(func() {
		common.BatchUpdateEnabled = oldBatchEnabled
		for i := range BatchUpdateTypeCount {
			batchUpdateLocks[i].Lock()
			batchUpdateStores[i] = make(map[int]int)
			batchUpdateLocks[i].Unlock()
		}
	})
}

func TestTryReserveQuotaWithoutRedis(t *testing.T) {
	truncateTables(t)
	resetBatchUpdateTestState(t)

	user := createReserveTestUser(t, 100)
	reserved, err := TryReserveUserQuota(user.Id, 60)
	require.NoError(t, err)
	assert.True(t, reserved)
	assert.Equal(t, 40, getUserQuotaFromDB(t, user.Id))

	reserved, err = TryReserveUserQuota(user.Id, 41)
	require.NoError(t, err)
	assert.False(t, reserved)
	assert.Equal(t, 40, getUserQuotaFromDB(t, user.Id))

	token := createReserveTestToken(t, 80)
	reserved, err = TryReserveTokenQuota(token.Id, token.Key, 25, false)
	require.NoError(t, err)
	assert.True(t, reserved)
	reloaded := getTokenFromDB(t, token.Id)
	assert.Equal(t, 55, reloaded.RemainQuota)
	assert.Equal(t, 25, reloaded.UsedQuota)

	reserved, err = TryReserveTokenQuota(token.Id, token.Key, 56, false)
	require.NoError(t, err)
	assert.False(t, reserved)
	assert.Equal(t, 55, getTokenFromDB(t, token.Id).RemainQuota)
}

func TestRedisBatchReserveUsesCommittedBalance(t *testing.T) {
	truncateTables(t)
	resetBatchUpdateTestState(t)
	useUserCacheMiniRedis(t)
	common.BatchUpdateEnabled = true

	user := createReserveTestUser(t, 10)
	require.NoError(t, populateUserCache(user))
	reserved, err := TryReserveUserQuota(user.Id, 8)
	require.NoError(t, err)
	assert.True(t, reserved)
	assert.Equal(t, 2, getUserQuotaFromDB(t, user.Id))
	cachedUser, err := GetUserCache(user.Id)
	require.NoError(t, err)
	assert.Equal(t, 2, cachedUser.Quota)
	require.NoError(t, common.RDB.HSet(t.Context(), getUserCacheKey(user.Id), "Quota", user.Quota).Err())

	reserved, err = TryReserveUserQuota(user.Id, 3)
	require.NoError(t, err)
	assert.False(t, reserved, "stale Redis balance must not authorize a second spend")

	token := createReserveTestToken(t, 9)
	reserved, err = TryReserveTokenQuota(token.Id, token.Key, 7, false)
	require.NoError(t, err)
	assert.True(t, reserved)
	_, err = cacheInitToken(token) // Redis holds the pre-reservation snapshot.
	require.NoError(t, err)
	reserved, err = TryReserveTokenQuota(token.Id, token.Key, 3, false)
	require.NoError(t, err)
	assert.False(t, reserved)
	assert.Equal(t, 2, getTokenFromDB(t, token.Id).RemainQuota)

	batchUpdate()
	assert.Equal(t, 2, getUserQuotaFromDB(t, user.Id))
	reloadedToken := getTokenFromDB(t, token.Id)
	assert.Equal(t, 2, reloadedToken.RemainQuota)
	assert.Equal(t, 7, reloadedToken.UsedQuota)
}

func TestBatchModePersistsTwoMaximumRequestCharges(t *testing.T) {
	truncateTables(t)
	resetBatchUpdateTestState(t)
	common.BatchUpdateEnabled = true

	user := createReserveTestUser(t, common.MaxQuota*2+100)
	require.NoError(t, DecreaseUserQuota(user.Id, common.MaxQuota, false))
	require.NoError(t, DecreaseUserQuota(user.Id, common.MaxQuota, false))

	assert.Equal(t, 100, getUserQuotaFromDB(t, user.Id))
}

func TestBatchBalancesSurviveProcessExitBeforeFlush(t *testing.T) {
	const childArg = "--write-quota-and-exit"
	if os.Args[len(os.Args)-1] == childArg {
		db, err := gorm.Open(sqlite.Open("crash.db?mode=rw"), &gorm.Config{})
		require.NoError(t, err)
		DB = db
		common.BatchUpdateEnabled = true
		require.NoError(t, DecreaseUserQuota(1, 7, false))
		require.NoError(t, DecreaseTokenQuota(1, "crash-test", 9))
		UpdateUserUsedQuotaAndRequestCount(1, 7)
		os.Exit(0) // No graceful shutdown, deferred cleanup or batch flush.
	}
	path := filepath.Join(t.TempDir(), "crash.db")
	db, err := gorm.Open(sqlite.Open(path), &gorm.Config{})
	require.NoError(t, err)
	sqlDB, err := db.DB()
	require.NoError(t, err)
	t.Cleanup(func() { assert.NoError(t, sqlDB.Close()) })
	require.NoError(t, db.AutoMigrate(&User{}, &Token{}))
	user := User{Id: 1, Username: "crash-user", Quota: 100}
	token := Token{Id: 1, Key: "crash-test", RemainQuota: 100}
	require.NoError(t, db.Create(&user).Error)
	require.NoError(t, db.Create(&token).Error)
	binary, err := os.Executable()
	require.NoError(t, err)
	cmd := exec.CommandContext(t.Context(), binary, "-test.run=^TestBatchBalancesSurviveProcessExitBeforeFlush$", "--", childArg)
	cmd.Dir = filepath.Dir(path)
	output, err := cmd.CombinedOutput()
	require.NoError(t, err, "%s", output)
	require.NoError(t, db.First(&user, user.Id).Error)
	require.NoError(t, db.First(&token, token.Id).Error)
	assert.Equal(t, 93, user.Quota)
	assert.Zero(t, user.RequestCount)
	assert.Zero(t, user.UsedQuota)
	assert.Equal(t, 91, token.RemainQuota)
	assert.Equal(t, 9, token.UsedQuota)
}

func TestBatchUpdateAccumulatorSaturatesOverflow(t *testing.T) {
	resetBatchUpdateTestState(t)

	addNewRecord(BatchUpdateTypeUsedQuota, 1, math.MaxInt)
	addNewRecord(BatchUpdateTypeUsedQuota, 1, 1)
	assert.Equal(t, math.MaxInt, batchUpdateStores[BatchUpdateTypeUsedQuota][1])

	addNewRecord(BatchUpdateTypeUsedQuota, 2, math.MinInt)
	addNewRecord(BatchUpdateTypeUsedQuota, 2, -1)
	assert.Equal(t, math.MinInt, batchUpdateStores[BatchUpdateTypeUsedQuota][2])
}

func TestReserveSucceedsWhenPostCommitInvalidationFails(t *testing.T) {
	truncateTables(t)
	resetBatchUpdateTestState(t)
	server := useUserCacheMiniRedis(t)

	user := createReserveTestUser(t, 20)
	require.NoError(t, populateUserCache(user))
	server.Close()

	reserved, err := TryReserveUserQuota(user.Id, 5)
	require.NoError(t, err)
	assert.True(t, reserved)
	assert.Equal(t, 15, getUserQuotaFromDB(t, user.Id))

	reserved, err = TryReserveUserQuota(user.Id, 16)
	require.NoError(t, err)
	assert.False(t, reserved)
	assert.Equal(t, 15, getUserQuotaFromDB(t, user.Id))
}

func TestRetryCommittedQuotaInvalidation(t *testing.T) {
	truncateTables(t)
	resetBatchUpdateTestState(t)
	server := useUserCacheMiniRedis(t)
	common.SyncFrequency = 60
	user := createReserveTestUser(t, 0)
	token := createReserveTestToken(t, 0)
	userKey, tokenKey := getUserCacheKey(user.Id), getTokenCacheKey(token.Key)
	userFence, tokenFence := getUserAuthFenceKey(user.Id), getTokenCacheFenceKey(token.Key)
	for round := 1; round <= 2; round++ {
		require.NoError(t, populateUserCache(user))
		_, err := cacheInitToken(token)
		require.NoError(t, err)
		require.NoError(t, server.Set(userFence, "protected"))
		require.NoError(t, server.Set(tokenFence, "protected"))
		server.SetError("ERR temporary outage")
		require.NoError(t, IncreaseUserQuota(user.Id, 5, false))
		require.NoError(t, IncreaseTokenQuota(token.Id, token.Key, 5))
		require.True(t, server.Exists(userKey))
		require.True(t, server.Exists(tokenKey))
		server.SetError("")
		require.Eventually(t, func() bool {
			return !server.Exists(userKey) && !server.Exists(tokenKey)
		}, 4*time.Second, 25*time.Millisecond)
		assert.True(t, server.Exists(userFence))
		assert.True(t, server.Exists(tokenFence))
		assert.Equal(t, round*5, getUserQuotaFromDB(t, user.Id))
		assert.Equal(t, round*5, getTokenFromDB(t, token.Id).RemainQuota)
		server.Del(userFence)
		server.Del(tokenFence)
	}
}

func TestDeletedBalancesCannotReserveFromStaleCache(t *testing.T) {
	truncateTables(t)
	resetBatchUpdateTestState(t)
	useUserCacheMiniRedis(t)

	user := createReserveTestUser(t, 10)
	require.NoError(t, populateUserCache(user))
	require.NoError(t, DB.Delete(&user).Error)

	reserved, err := TryReserveUserQuota(user.Id, 6)
	assert.False(t, reserved)
	assert.ErrorIs(t, err, gorm.ErrRecordNotFound)
	cached, cacheErr := cacheGetUserBase(user.Id)
	require.NoError(t, cacheErr)
	assert.Equal(t, 10, cached.Quota)

	token := createReserveTestToken(t, 12)
	_, err = GetTokenByKey(token.Key, true)
	require.NoError(t, err)
	require.NoError(t, DB.Delete(&token).Error)
	reserved, err = TryReserveTokenQuota(token.Id, token.Key, 7, false)
	assert.False(t, reserved)
	assert.ErrorIs(t, err, gorm.ErrRecordNotFound)
	cachedToken, cacheErr := cacheGetTokenByKey(token.Key)
	require.NoError(t, cacheErr)
	assert.Equal(t, 12, cachedToken.RemainQuota)
	assert.Zero(t, cachedToken.UsedQuota)
}

func TestTokenCacheInitPreservesLiveQuotaAndFenceBlocksStaleSnapshot(t *testing.T) {
	truncateTables(t)
	resetBatchUpdateTestState(t)
	server := useUserCacheMiniRedis(t)

	token := createReserveTestToken(t, 100)
	loaded, err := GetTokenByKey(token.Key, true)
	require.NoError(t, err)
	stale := *loaded

	require.NoError(t, common.RDB.HSet(t.Context(), getTokenCacheKey(token.Key), "RemainQuota", 30, "UsedQuota", 70).Err())

	// Only refresh the TTL on an existing hash; a database snapshot must not overwrite a balance reduced by an atomic reservation.
	code, err := cacheInitToken(stale)
	require.NoError(t, err)
	assert.Equal(t, 2, code)
	cached, err := cacheGetTokenByKey(token.Key)
	require.NoError(t, err)
	assert.Equal(t, 30, cached.RemainQuota)

	// During an update, the fence evicts the cache entry and blocks stale snapshots held by concurrent readers.
	require.NoError(t, invalidateTokenCacheForMutation(token.Key))
	code, err = cacheInitToken(stale)
	require.NoError(t, err)
	assert.Zero(t, code, "the pre-mutation snapshot must not be published while fenced")
	_, err = cacheGetTokenByKey(token.Key)
	assert.Error(t, err)

	// Once the fence expires, the cache can be populated from the database again.
	server.FastForward(time.Duration(tokenCacheFenceSeconds+1) * time.Second)
	fresh, err := GetTokenByKey(token.Key, false)
	require.NoError(t, err)
	assert.Equal(t, 100, fresh.RemainQuota)
	cached, err = cacheGetTokenByKey(token.Key)
	require.NoError(t, err)
	assert.Equal(t, 100, cached.RemainQuota)
}

type cacheQuotaResult int

const (
	cacheQuotaInsufficient cacheQuotaResult = iota
	cacheQuotaOK
	cacheQuotaMiss
)

func quotaResultFromLua(result int, err error) (cacheQuotaResult, error) {
	if err != nil {
		return cacheQuotaMiss, err
	}
	switch result {
	case 1:
		return cacheQuotaOK, nil
	case 0:
		return cacheQuotaInsufficient, nil
	default:
		return cacheQuotaMiss, nil
	}
}

// Cache-integrity tests exercise hashes populated by older Redis-first nodes.
// Keep their legacy reservation script in the fixture, outside the billing path.
func cacheTryReserveTokenQuota(id int, key string, amount int64) (cacheQuotaResult, error) {
	const script = `
if tonumber(redis.call('HGET', KEYS[1], 'Id') or '0') ~= tonumber(ARGV[2])
  or redis.call('HEXISTS', KEYS[1], 'RemainQuota') == 0
  or redis.call('HEXISTS', KEYS[1], 'UsedQuota') == 0 then
  return -1
end
local remain = tonumber(redis.call('HGET', KEYS[1], 'RemainQuota'))
if remain == nil or remain < tonumber(ARGV[1]) then
  return 0
end
redis.call('HINCRBY', KEYS[1], 'RemainQuota', -tonumber(ARGV[1]))
redis.call('HINCRBY', KEYS[1], 'UsedQuota', tonumber(ARGV[1]))
redis.call('HSET', KEYS[1], 'AccessedTime', ARGV[3])
return 1`
	result, err := common.RDB.Eval(context.Background(), script, []string{getTokenCacheKey(key)}, amount, id, common.GetTimestamp()).Int()
	return quotaResultFromLua(result, err)
}

// TestConcurrentBillingWritesDatabaseMatrix races billing writes on MySQL and
// PostgreSQL through a pool of several connections, where SQLite's single
// test connection would serialize them: each contract holds only through its
// row lock or conditional update.
func TestConcurrentBillingWritesDatabaseMatrix(t *testing.T) {
	for _, dialect := range []string{"mysql", "postgres"} {
		t.Run(dialect, func(t *testing.T) {
			var driver gorm.Dialector
			switch dialect {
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
			db, err := gorm.Open(driver, &gorm.Config{NamingStrategy: schema.NamingStrategy{TablePrefix: "concurrent_billing_test_"}})
			require.NoError(t, err)
			sqlDB, err := db.DB()
			require.NoError(t, err)
			sqlDB.SetMaxOpenConns(8)
			previousDB, previousType := DB, common.MainDatabaseType()
			DB = db
			common.SetMainDatabaseType(common.DatabaseType(dialect))
			initCol()
			tables := []any{&User{}, &Token{}, &Task{}, &TopUp{}, &SubscriptionPlan{}, &UserSubscription{}, &SubscriptionPreConsumeRecord{}}
			t.Cleanup(func() {
				DB = previousDB
				common.SetMainDatabaseType(previousType)
				initCol()
				assert.NoError(t, db.Migrator().DropTable(tables...))
				assert.NoError(t, sqlDB.Close())
			})
			require.NoError(t, db.Migrator().DropTable(tables...))
			require.NoError(t, db.AutoMigrate(tables...))
			var version string
			require.NoError(t, db.Raw("SELECT version()").Scan(&version).Error)
			t.Logf("database version: %s", version)

			t.Run("quota reservations stop at the balance", testConcurrentQuotaReservations)
			t.Run("one task status update wins", testConcurrentTaskStatusUpdate)
			t.Run("an order is credited once", testConcurrentRecharge)
			t.Run("subscription reservations stop at the total", testConcurrentSubscriptionPreConsume)
			t.Run("identical subscription retries share one reservation", testConcurrentSubscriptionRetry)
			t.Run("overflow settlement releases the subscription before the wallet", testSubscriptionOverflowSettleLockOrder)
			t.Run("subscription expiry locks the user row before the subscriptions", testSubscriptionExpiryLockOrder)
			t.Run("admin subscription changes lock the user row before the subscription", testAdminSubscriptionLockOrder)
		})
	}
}

// testSubscriptionExpiryLockOrder holds a user row as a purchase does while expiry charges the
// user's overuse, then locks the expiring subscription as the purchase would next. Expiry must wait
// for the user row before it locks any subscription, or the two deadlock.
func testSubscriptionExpiryLockOrder(t *testing.T) {
	plan := SubscriptionPlan{Title: "expiry-lock-order", TotalAmount: 100, QuotaResetPeriod: SubscriptionResetNever}
	require.NoError(t, DB.Create(&plan).Error)
	user := createReserveTestUser(t, 1000)
	now := time.Now().Unix()
	sub := UserSubscription{UserId: user.Id, PlanId: plan.Id, AmountTotal: 100, AmountUsed: 130, Status: "active",
		StartTime: now - 1800, EndTime: now - 10}
	require.NoError(t, DB.Create(&sub).Error)

	tx := DB.Begin()
	require.NoError(t, tx.Error)
	committed := false
	t.Cleanup(func() {
		if !committed {
			tx.Rollback()
		}
	})
	var locked User
	require.NoError(t, lockForUpdate(tx).Where("id = ?", user.Id).First(&locked).Error)

	type expired struct {
		count int
		err   error
	}
	done := make(chan expired, 1)
	go func() {
		count, err := ExpireDueSubscriptions(10)
		done <- expired{count, err}
	}()

	waitForUserRowLockWait(t, "expiry did not wait for the user row")
	// The purchase side can take the subscription row next without a deadlock.
	var relocked UserSubscription
	require.NoError(t, lockForUpdate(tx).Where("id = ?", sub.Id).First(&relocked).Error)
	require.NoError(t, tx.Commit().Error)
	committed = true

	select {
	case result := <-done:
		require.NoError(t, result.err)
		assert.Equal(t, 1, result.count)
	case <-time.After(10 * time.Second):
		t.Fatal("expiry did not finish after the user row was released")
	}
	var reloaded UserSubscription
	require.NoError(t, DB.First(&reloaded, sub.Id).Error)
	assert.Equal(t, "expired", reloaded.Status)
	assert.Equal(t, 970, getUserQuotaFromDB(t, user.Id))
}

// testAdminSubscriptionLockOrder holds a user row as expiry and purchases do while an admin cancels
// or deletes a subscription that reverts the user's group, then locks that subscription and buys
// another subscription to the same group, as a purchase would. The admin change must wait for the
// user row before it locks the subscription, or the two deadlock, and must then see the purchase,
// or it reverts the group of a user who still holds an upgraded subscription.
func testAdminSubscriptionLockOrder(t *testing.T) {
	plan := SubscriptionPlan{Title: "admin-lock-order", TotalAmount: 100, QuotaResetPeriod: SubscriptionResetNever}
	require.NoError(t, DB.Create(&plan).Error)
	upgradePlan := SubscriptionPlan{Title: "admin-lock-order-upgrade", TotalAmount: 100, QuotaResetPeriod: SubscriptionResetNever,
		DurationUnit: SubscriptionDurationMonth, DurationValue: 1, Enabled: true, UpgradeGroup: "vip"}
	require.NoError(t, DB.Create(&upgradePlan).Error)
	for name, change := range map[string]func(int) (*common.Message, error){
		"invalidate": AdminInvalidateUserSubscription,
		"delete":     AdminDeleteUserSubscription,
	} {
		t.Run(name, func(t *testing.T) {
			user := createReserveTestUser(t, 1000)
			require.NoError(t, DB.Model(&User{}).Where("id = ?", user.Id).Update(commonGroupCol, "vip").Error)
			now := time.Now().Unix()
			sub := UserSubscription{UserId: user.Id, PlanId: plan.Id, AmountTotal: 100, Status: "active",
				StartTime: now - 1800, EndTime: now + 3600, UpgradeGroup: "vip", PrevUserGroup: "default"}
			require.NoError(t, DB.Create(&sub).Error)

			tx := DB.Begin()
			require.NoError(t, tx.Error)
			committed := false
			t.Cleanup(func() {
				if !committed {
					tx.Rollback()
				}
			})
			var locked User
			require.NoError(t, lockForUpdate(tx).Where("id = ?", user.Id).First(&locked).Error)

			done := make(chan error, 1)
			go func() {
				_, err := change(sub.Id)
				done <- err
			}()
			waitForUserRowLockWait(t, "the admin change did not wait for the user row")
			var relocked UserSubscription
			require.NoError(t, lockForUpdate(tx).Where("id = ?", sub.Id).First(&relocked).Error)
			_, err := CreateUserSubscriptionFromPlanTx(tx, user.Id, &upgradePlan, "order")
			require.NoError(t, err)
			require.NoError(t, tx.Commit().Error)
			committed = true

			select {
			case err := <-done:
				require.NoError(t, err)
			case <-time.After(10 * time.Second):
				t.Fatal("the admin change did not finish after the user row was released")
			}
			var group User
			require.NoError(t, DB.Select(commonGroupCol).First(&group, user.Id).Error)
			assert.Equal(t, "vip", group.Group, "the user still holds an upgraded subscription")
		})
	}
}

// waitForUserRowLockWait waits until a session of the test database waits for a lock on a row of
// the users table. Lock waits of other databases on the same server do not count.
func waitForUserRowLockWait(t *testing.T, message string) {
	t.Helper()
	statement := &gorm.Statement{DB: DB}
	require.NoError(t, statement.Parse(&User{}))
	table := statement.Schema.Table
	query := "SELECT COUNT(*) FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock' AND query LIKE ?"
	argument := "%" + table + "%"
	if common.UsingMainDatabase(common.DatabaseTypeMySQL) {
		query = "SELECT COUNT(*) FROM performance_schema.data_lock_waits w JOIN performance_schema.data_locks l " +
			"ON l.ENGINE_LOCK_ID = w.REQUESTING_ENGINE_LOCK_ID WHERE l.OBJECT_SCHEMA = DATABASE() AND l.OBJECT_NAME = ?"
		argument = table
	}
	require.Eventually(t, func() bool {
		var waiting int64
		return DB.Raw(query, argument).Scan(&waiting).Error == nil && waiting > 0
	}, 5*time.Second, 20*time.Millisecond, message)
}

// raceConcurrently runs attempt n times at once and returns how many succeeded.
func raceConcurrently(t *testing.T, n int, attempt func(i int) (bool, error)) int {
	t.Helper()
	start := make(chan struct{})
	var succeeded atomic.Int32
	var wg sync.WaitGroup
	for i := range n {
		wg.Go(func() {
			<-start
			ok, err := attempt(i)
			assert.NoError(t, err)
			if ok {
				succeeded.Add(1)
			}
		})
	}
	close(start)
	wg.Wait()
	return int(succeeded.Load())
}

func testConcurrentQuotaReservations(t *testing.T) {
	const balance, charge, attempts = 100, 10, 24
	user := createReserveTestUser(t, balance)
	assert.Equal(t, balance/charge, raceConcurrently(t, attempts, func(int) (bool, error) {
		return TryReserveUserQuota(user.Id, charge)
	}))
	assert.Zero(t, getUserQuotaFromDB(t, user.Id))

	token := createReserveTestToken(t, balance)
	assert.Equal(t, balance/charge, raceConcurrently(t, attempts, func(int) (bool, error) {
		return TryReserveTokenQuota(token.Id, token.Key, charge, false)
	}))
	var stored Token
	require.NoError(t, DB.First(&stored, token.Id).Error)
	assert.Zero(t, stored.RemainQuota)
	assert.Equal(t, balance, stored.UsedQuota)
}

func testConcurrentTaskStatusUpdate(t *testing.T) {
	task := Task{TaskID: "task_concurrent_winner", Status: TaskStatusInProgress, Quota: 1000, Data: json.RawMessage(`{}`)}
	task.CreatedAt, task.UpdatedAt = time.Now().Unix(), time.Now().Unix()
	require.NoError(t, DB.Create(&task).Error)
	assert.Equal(t, 1, raceConcurrently(t, 8, func(i int) (bool, error) {
		update := task
		update.Status, update.Progress, update.UpdatedAt = TaskStatusSuccess, "100%", time.Now().Unix()+int64(i)
		return update.UpdateWithStatus(TaskStatusInProgress)
	}))
	var stored Task
	require.NoError(t, DB.First(&stored, task.ID).Error)
	assert.EqualValues(t, TaskStatusSuccess, stored.Status)
}

func testConcurrentRecharge(t *testing.T) {
	user := createReserveTestUser(t, 0)
	topUp := TopUp{UserId: user.Id, Amount: 2, Money: 2, TradeNo: "concurrent-recharge", PaymentMethod: PaymentMethodStripe, PaymentProvider: PaymentProviderStripe, CreateTime: common.GetTimestamp(), Status: common.TopUpStatusPending}
	require.NoError(t, DB.Create(&topUp).Error)
	assert.Equal(t, 1, raceConcurrently(t, 8, func(int) (bool, error) {
		return Recharge(topUp.TradeNo, "customer", "127.0.0.1") == nil, nil
	}))
	assert.Equal(t, int(2*common.QuotaPerUnit), getUserQuotaFromDB(t, user.Id))
	require.NoError(t, DB.First(&topUp, topUp.Id).Error)
	assert.Equal(t, common.TopUpStatusSuccess, topUp.Status)
}

func testConcurrentSubscriptionPreConsume(t *testing.T) {
	const total, charge, attempts = 100, 10, 24
	plan := SubscriptionPlan{Title: "concurrent", TotalAmount: total, QuotaResetPeriod: SubscriptionResetNever}
	require.NoError(t, DB.Create(&plan).Error)
	sub := UserSubscription{UserId: 7, PlanId: plan.Id, AmountTotal: total, Status: "active", StartTime: time.Now().Unix(), EndTime: time.Now().Add(time.Hour).Unix()}
	require.NoError(t, DB.Create(&sub).Error)
	assert.Equal(t, total/charge, raceConcurrently(t, attempts, func(i int) (bool, error) {
		_, err := PreConsumeUserSubscription(fmt.Sprintf("concurrent-subscription-%d", i), sub.UserId, "model", 0, charge)
		return err == nil, nil
	}))
	require.NoError(t, DB.First(&sub, sub.Id).Error)
	assert.EqualValues(t, total, sub.AmountUsed)
	var records int64
	require.NoError(t, DB.Model(&SubscriptionPreConsumeRecord{}).Where("user_subscription_id = ? AND status = ?", sub.Id, "consumed").Count(&records).Error)
	assert.EqualValues(t, total/charge, records)
}

// Purchases lock the user row and then insert a subscription, while pre-consume range-locks the
// user's subscriptions. Settlement that waited for the user row while holding a subscription row
// would close a lock cycle with them, and MySQL rolls the settlement back. Overflow settlement must
// commit and release the subscription row before it charges the wallet.
func testSubscriptionOverflowSettleLockOrder(t *testing.T) {
	plan := SubscriptionPlan{Title: "overflow-lock-order", TotalAmount: 100, QuotaResetPeriod: SubscriptionResetNever}
	require.NoError(t, DB.Create(&plan).Error)
	user := createReserveTestUser(t, 1000)
	sub := UserSubscription{UserId: user.Id, PlanId: plan.Id, AmountTotal: 100, AmountUsed: 90, AllowWalletOverflow: true, Status: "active",
		StartTime: time.Now().Unix(), EndTime: time.Now().Add(time.Hour).Unix()}
	require.NoError(t, DB.Create(&sub).Error)

	// Hold the user row as a purchase does.
	tx := DB.Begin()
	require.NoError(t, tx.Error)
	committed := false
	t.Cleanup(func() {
		if !committed {
			tx.Rollback()
		}
	})
	var locked User
	require.NoError(t, lockForUpdate(tx).Where("id = ?", user.Id).First(&locked).Error)

	type settled struct {
		charged int64
		err     error
	}
	done := make(chan settled, 1)
	go func() {
		charged, err := PostConsumeUserSubscriptionDelta(sub.Id, 0, 30)
		done <- settled{charged, err}
	}()

	// The capped subscription usage is committed while the wallet charge still waits for the user row.
	require.Eventually(t, func() bool {
		var probe UserSubscription
		return DB.Select("amount_used").First(&probe, sub.Id).Error == nil && probe.AmountUsed == 100
	}, 5*time.Second, 20*time.Millisecond, "settlement kept the subscription row until it could lock the user row")
	// The purchase side can take the subscription row next without a deadlock.
	var relocked UserSubscription
	require.NoError(t, lockForUpdate(tx).Where("id = ?", sub.Id).First(&relocked).Error)
	require.NoError(t, tx.Commit().Error)
	committed = true

	select {
	case result := <-done:
		require.NoError(t, result.err)
		assert.EqualValues(t, 20, result.charged)
	case <-time.After(10 * time.Second):
		t.Fatal("settlement did not finish after the user row was released")
	}
	assert.Equal(t, 980, getUserQuotaFromDB(t, user.Id))
}

func testSubscriptionUsageOverflow(t *testing.T) {
	for i, operation := range []string{"initial reservation", "extra reservation", "settlement"} {
		t.Run(operation, func(t *testing.T) {
			user := createReserveTestUser(t, 100)
			plan := SubscriptionPlan{Id: 9791 + i, Title: "Unlimited"}
			require.NoError(t, DB.Create(&plan).Error)
			InvalidateSubscriptionPlanCache(plan.Id)
			t.Cleanup(func() { InvalidateSubscriptionPlanCache(plan.Id) })
			now := GetDBTimestamp()
			sub := UserSubscription{UserId: user.Id, PlanId: plan.Id, AmountUsed: math.MaxInt64 - 10,
				Status: "active", StartTime: now - 60, EndTime: now + 3600}
			require.NoError(t, DB.Create(&sub).Error)
			switch operation {
			case "initial reservation":
				_, err := PreConsumeUserSubscription("overflow", user.Id, "m", 0, 11)
				assert.Error(t, err)
				var records int64
				require.NoError(t, DB.Model(&SubscriptionPreConsumeRecord{}).Where("request_id = ?", "overflow").Count(&records).Error)
				assert.Zero(t, records)
			case "extra reservation":
				assert.Error(t, ReserveUserSubscriptionDelta(sub.Id, sub.QuotaPeriod, 11))
			case "settlement":
				_, err := PostConsumeUserSubscriptionDelta(sub.Id, 0, 11)
				assert.Error(t, err)
			}
			require.NoError(t, DB.First(&sub, sub.Id).Error)
			assert.EqualValues(t, math.MaxInt64-10, sub.AmountUsed)
			assert.Equal(t, 100, getUserQuotaFromDB(t, user.Id))
		})
	}
}

func testSubscriptionReservationRetry(t *testing.T) {
	plan := SubscriptionPlan{Id: 9794, Title: "Retry", TotalAmount: 100}
	require.NoError(t, DB.Create(&plan).Error)
	InvalidateSubscriptionPlanCache(plan.Id)
	t.Cleanup(func() { InvalidateSubscriptionPlanCache(plan.Id) })
	now := GetDBTimestamp()
	user := createReserveTestUser(t, 100)
	other := createReserveTestUser(t, 100)
	for _, id := range []int{user.Id, other.Id} {
		sub := UserSubscription{UserId: id, PlanId: plan.Id, AmountTotal: 100, Status: "active", StartTime: now - 60, EndTime: now + 3600}
		require.NoError(t, DB.Create(&sub).Error)
	}
	const requestID = "subscription-retry"
	first, err := PreConsumeUserSubscription(requestID, user.Id, "m", 0, 100)
	require.NoError(t, err)
	retry, err := PreConsumeUserSubscription(requestID, user.Id, "m", 0, 100)
	require.NoError(t, err)
	assert.Equal(t, first.UserSubscriptionId, retry.UserSubscriptionId)
	assert.EqualValues(t, 100, retry.AmountUsedAfter)

	_, err = PreConsumeUserSubscription(requestID, user.Id, "m", 0, 50)
	assert.Error(t, err, "a different amount cannot reuse the reservation")
	_, err = PreConsumeUserSubscription(requestID, other.Id, "m", 0, 100)
	assert.Error(t, err, "another account cannot reuse the reservation")
	require.NoError(t, RefundSubscriptionPreConsume(requestID))
	require.NoError(t, RefundSubscriptionPreConsume(requestID))
	_, err = PreConsumeUserSubscription(requestID, user.Id, "m", 0, 100)
	assert.Error(t, err)
	var subs []UserSubscription
	require.NoError(t, DB.Where("plan_id = ?", plan.Id).Find(&subs).Error)
	require.Len(t, subs, 2)
	for _, sub := range subs {
		assert.Zero(t, sub.AmountUsed)
	}
}

func testSubscriptionLookupError(t *testing.T) {
	// Billing may fall back to the wallet for quota exhaustion, but a failed
	// lookup does not establish whether the subscription can pay.
	lookupErr := errors.New("subscription lookup failed")
	const callback = "test:subscription_lookup"
	require.NoError(t, DB.Callback().Query().Before("gorm:query").Register(callback, func(tx *gorm.DB) {
		if _, ok := tx.Statement.Dest.(*[]UserSubscription); ok {
			_ = tx.AddError(lookupErr)
		}
	}))
	t.Cleanup(func() { assert.NoError(t, DB.Callback().Query().Remove(callback)) })
	_, err := PreConsumeUserSubscription("failed-lookup", 101, "m", 0, 1)
	assert.ErrorIs(t, err, lookupErr)
}

func testConcurrentSubscriptionRetry(t *testing.T) {
	plan := SubscriptionPlan{Title: "Concurrent retries", TotalAmount: 100, QuotaResetPeriod: SubscriptionResetNever}
	require.NoError(t, DB.Create(&plan).Error)
	InvalidateSubscriptionPlanCache(plan.Id)
	t.Cleanup(func() { InvalidateSubscriptionPlanCache(plan.Id) })
	now := GetDBTimestamp()
	sub := UserSubscription{UserId: 991, PlanId: plan.Id, AmountTotal: 100, Status: "active", StartTime: now - 60, EndTime: now + 3600}
	require.NoError(t, DB.Create(&sub).Error)
	const attempts = 8
	accepted := raceConcurrently(t, attempts, func(int) (bool, error) {
		res, err := PreConsumeUserSubscription("shared-reservation", sub.UserId, "model", 0, 100)
		if err != nil {
			return false, err
		}
		return res.UserSubscriptionId == sub.Id && res.PreConsumed == 100, nil
	})
	assert.Equal(t, attempts, accepted)
	require.NoError(t, DB.First(&sub, sub.Id).Error)
	assert.EqualValues(t, 100, sub.AmountUsed)
	require.NoError(t, RefundSubscriptionPreConsume("shared-reservation"))
	require.NoError(t, DB.First(&sub, sub.Id).Error)
	assert.Zero(t, sub.AmountUsed)
}

func testDurableWallet(t *testing.T) {
	prev := common.RedisEnabled
	common.RedisEnabled = false
	t.Cleanup(func() { common.RedisEnabled = prev })
	user := createReserveTestUser(t, 100)
	token := Token{UserId: user.Id, Key: common.GetUUID(), RemainQuota: 60, ExpiredTime: -1}
	require.NoError(t, DB.Create(&token).Error)
	ch := Channel{Name: "wallet", Key: "unused"}
	require.NoError(t, DB.Create(&ch).Error)
	original := WalletReservation{ID: common.GetUUID(), UserID: user.Id, TokenID: token.Id, RequestID: common.NewRequestId(), ChannelID: ch.Id, LogEnabled: true}
	hold := original
	require.ErrorIs(t, hold.Reserve(61, true, token.Key), ErrTokenInsufficient)
	assert.Equal(t, 100, getUserQuotaFromDB(t, user.Id))
	require.NoError(t, hold.Reserve(30, true, token.Key))
	// Repeat with the pre-commit snapshot as after a lost acknowledgement.
	retry := original
	require.NoError(t, retry.Reserve(30, true, token.Key))
	require.NoError(t, hold.Reserve(40, true, token.Key))
	require.NoError(t, retry.Reserve(40, true, token.Key))
	assert.Equal(t, 60, getUserQuotaFromDB(t, user.Id))
	assert.Equal(t, 20, getTokenFromDB(t, token.Id).RemainQuota)
	require.ErrorIs(t, hold.Reserve(70, true, token.Key), ErrTokenInsufficient)
	out := WalletOutcome{Actual: 35, CountRequest: true, ChannelID: ch.Id}
	require.NoError(t, hold.Finish(out, token.Key))
	require.NoError(t, retry.Finish(out, token.Key))
	require.ErrorIs(t, retry.Finish(WalletOutcome{Refund: true}, token.Key), ErrWalletConflict)
	require.NoError(t, DB.First(&user, user.Id).Error)
	assert.Equal(t, 65, user.Quota)
	assert.Equal(t, 35, user.UsedQuota)
	assert.Equal(t, 1, user.RequestCount)
	require.NoError(t, DB.First(&ch, ch.Id).Error)
	assert.Equal(t, int64(35), ch.UsedQuota)
	assert.Equal(t, 25, getTokenFromDB(t, token.Id).RemainQuota)
	require.NoError(t, DB.Where("id = ?", hold.ID).Take(&hold).Error)
	require.True(t, hold.LogPending)
	hold.LogOperator, hold.LogEvidence = "tester", "case-1"
	require.NoError(t, hold.WriteLog(nil))
	// Simulate losing the primary acknowledgement after the separate log
	// database committed. A second attempt sharing the request is distinct.
	require.NoError(t, DB.Model(&hold).UpdateColumn("log_pending", true).Error)
	require.NoError(t, hold.WriteLog(nil))
	next := original
	next.ID = common.GetUUID()
	require.NoError(t, next.Reserve(10, true, token.Key))
	task := Task{UserId: user.Id, ChannelId: ch.Id, Quota: 10, TaskID: "wallet"}
	out = WalletOutcome{Actual: 10, CountRequest: true, ChannelID: ch.Id, Task: &task}
	require.NoError(t, next.Finish(out, token.Key))
	require.NoError(t, next.Finish(out, token.Key))
	require.NoError(t, DB.Where("id = ?", next.ID).Take(&next).Error)
	require.NotZero(t, task.ID)
	assert.Equal(t, task.ID, next.TaskRowID)
	next.LogOperator, next.LogEvidence = "tester", "case-2"
	require.NoError(t, next.WriteLog(nil))
	var count int64
	require.NoError(t, LOG_DB.Model(&Log{}).Where("request_id = ? AND type = ?", original.RequestID, LogTypeConsume).Count(&count).Error)
	assert.Equal(t, int64(2), count)
	assert.Equal(t, 55, getUserQuotaFromDB(t, user.Id))
	last := original
	last.ID = common.GetUUID()
	require.NoError(t, last.Reserve(15, true, token.Key))
	require.NoError(t, DB.Delete(&token).Error)
	require.NoError(t, DB.Model(&user).Update("quota", common.MaxWalletQuota).Error)
	refund := WalletOutcome{Refund: true}
	require.Error(t, last.Finish(refund, token.Key))
	require.NoError(t, DB.Model(&user).Update("quota", 40).Error)
	require.NoError(t, DB.Delete(&user).Error)
	require.NoError(t, last.Finish(refund, token.Key))
	require.NoError(t, last.Finish(refund, token.Key))
	require.NoError(t, DB.Unscoped().First(&user, user.Id).Error)
	assert.Equal(t, 55, user.Quota)
	assert.True(t, user.DeletedAt.Valid)
	require.NoError(t, DB.Unscoped().First(&token, token.Id).Error)
	assert.True(t, token.DeletedAt.Valid)
	assert.Equal(t, 15, token.RemainQuota)
	assert.Equal(t, 45, token.UsedQuota)
}

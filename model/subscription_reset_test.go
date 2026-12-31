package model

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/SuperMind/supermind/common"
	"github.com/glebarez/sqlite"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/driver/mysql"
	"gorm.io/driver/postgres"
	"gorm.io/gorm"
	"gorm.io/gorm/schema"
)

func seedSubscriptionResetPlan(t *testing.T, plan *SubscriptionPlan) {
	t.Helper()
	require.NoError(t, DB.Create(plan).Error)
}

func seedSubscriptionResetSub(t *testing.T, sub *UserSubscription) {
	t.Helper()
	require.NoError(t, DB.Create(sub).Error)
}

func getSubscriptionResetSub(t *testing.T, id int) UserSubscription {
	t.Helper()
	var sub UserSubscription
	require.NoError(t, DB.Where("id = ?", id).First(&sub).Error)
	return sub
}

func TestAdminResetUserSubscriptionsByPlanResetsAllActiveMatchesAndAdvancesTime(t *testing.T) {
	truncateTables(t)

	now := GetDBTimestamp()
	plan := &SubscriptionPlan{
		Id:               9101,
		Title:            "Pro",
		PriceAmount:      10,
		DurationUnit:     SubscriptionDurationMonth,
		DurationValue:    1,
		TotalAmount:      1000,
		QuotaResetPeriod: SubscriptionResetDaily,
	}
	otherPlan := &SubscriptionPlan{
		Id:               9102,
		Title:            "Basic",
		PriceAmount:      1,
		DurationUnit:     SubscriptionDurationMonth,
		DurationValue:    1,
		TotalAmount:      100,
		QuotaResetPeriod: SubscriptionResetDaily,
	}
	seedSubscriptionResetPlan(t, plan)
	seedSubscriptionResetPlan(t, otherPlan)

	activeEnd := now + 30*24*3600
	expiredEnd := now - 1
	seedSubscriptionResetSub(t, &UserSubscription{Id: 9201, UserId: 101, PlanId: plan.Id, AmountTotal: 1000, AmountUsed: 300, StartTime: now - 3600, EndTime: activeEnd, Status: "active", LastResetTime: now - 3600, NextResetTime: now + 120})
	seedSubscriptionResetSub(t, &UserSubscription{Id: 9202, UserId: 101, PlanId: plan.Id, AmountTotal: 1000, AmountUsed: 500, StartTime: now - 3600, EndTime: activeEnd, Status: "active", LastResetTime: now - 3600, NextResetTime: now + 120})
	seedSubscriptionResetSub(t, &UserSubscription{Id: 9203, UserId: 101, PlanId: otherPlan.Id, AmountTotal: 100, AmountUsed: 60, StartTime: now - 3600, EndTime: activeEnd, Status: "active", LastResetTime: now - 3600, NextResetTime: now + 120})
	seedSubscriptionResetSub(t, &UserSubscription{Id: 9204, UserId: 101, PlanId: plan.Id, AmountTotal: 1000, AmountUsed: 700, StartTime: now - 7200, EndTime: expiredEnd, Status: "active", LastResetTime: now - 3600, NextResetTime: now - 10})
	seedSubscriptionResetSub(t, &UserSubscription{Id: 9205, UserId: 102, PlanId: plan.Id, AmountTotal: 1000, AmountUsed: 800, StartTime: now - 3600, EndTime: activeEnd, Status: "active", LastResetTime: now - 3600, NextResetTime: now + 120})
	seedSubscriptionResetSub(t, &UserSubscription{Id: 9206, UserId: 101, PlanId: plan.Id, AmountTotal: 1000, AmountUsed: 900, StartTime: now - 3600, EndTime: activeEnd, Status: "cancelled", LastResetTime: now - 3600, NextResetTime: now + 120})

	beforeReset := GetDBTimestamp()
	result, err := AdminResetUserSubscriptionsByPlan(101, plan.Id, true)
	afterReset := GetDBTimestamp()

	require.NoError(t, err)
	require.NotNil(t, result)
	assert.Equal(t, plan.Id, result.PlanId)
	assert.Equal(t, 2, result.MatchedCount)
	assert.Equal(t, 2, result.ResetCount)
	assert.Equal(t, 1, result.UserCount)
	assert.Equal(t, []int{101}, result.AffectedUserIds)
	assert.True(t, result.AdvanceResetTime)

	for _, id := range []int{9201, 9202} {
		sub := getSubscriptionResetSub(t, id)
		assert.Zero(t, sub.AmountUsed)
		assert.GreaterOrEqual(t, sub.LastResetTime, beforeReset)
		assert.LessOrEqual(t, sub.LastResetTime, afterReset)
		assert.Equal(t, calcNextResetTime(time.Unix(sub.LastResetTime, 0), plan, sub.EndTime), sub.NextResetTime)
	}
	assert.EqualValues(t, 60, getSubscriptionResetSub(t, 9203).AmountUsed)
	assert.EqualValues(t, 700, getSubscriptionResetSub(t, 9204).AmountUsed)
	assert.EqualValues(t, 800, getSubscriptionResetSub(t, 9205).AmountUsed)
	assert.EqualValues(t, 900, getSubscriptionResetSub(t, 9206).AmountUsed)
}

func TestAdminResetUserSubscriptionsByPlanKeepsResetTimes(t *testing.T) {
	truncateTables(t)

	now := GetDBTimestamp()
	plan := &SubscriptionPlan{
		Id:               9301,
		Title:            "Team",
		PriceAmount:      20,
		DurationUnit:     SubscriptionDurationMonth,
		DurationValue:    1,
		TotalAmount:      2000,
		QuotaResetPeriod: SubscriptionResetMonthly,
	}
	seedSubscriptionResetPlan(t, plan)

	lastReset := now - 86400
	nextReset := now + 86400
	seedSubscriptionResetSub(t, &UserSubscription{Id: 9302, UserId: 201, PlanId: plan.Id, AmountTotal: 2000, AmountUsed: 1200, StartTime: now - 172800, EndTime: now + 30*24*3600, Status: "active", LastResetTime: lastReset, NextResetTime: nextReset})

	result, err := AdminResetUserSubscriptionsByPlan(201, plan.Id, false)

	require.NoError(t, err)
	assert.False(t, result.AdvanceResetTime)
	sub := getSubscriptionResetSub(t, 9302)
	assert.Zero(t, sub.AmountUsed)
	assert.Equal(t, lastReset, sub.LastResetTime)
	assert.Equal(t, nextReset, sub.NextResetTime)
}

func TestAdminResetUserSubscriptionsByPlanNoActiveMatchReturnsError(t *testing.T) {
	truncateTables(t)

	now := GetDBTimestamp()
	plan := &SubscriptionPlan{
		Id:            9401,
		Title:         "Expired",
		PriceAmount:   10,
		DurationUnit:  SubscriptionDurationMonth,
		DurationValue: 1,
		TotalAmount:   1000,
	}
	seedSubscriptionResetPlan(t, plan)
	seedSubscriptionResetSub(t, &UserSubscription{Id: 9402, UserId: 301, PlanId: plan.Id, AmountTotal: 1000, AmountUsed: 500, StartTime: now - 7200, EndTime: now - 1, Status: "active"})

	result, err := AdminResetUserSubscriptionsByPlan(301, plan.Id, true)

	require.Error(t, err)
	assert.Nil(t, result)
	assert.True(t, strings.Contains(err.Error(), "This user has no active subscription to this plan"))
}

func TestAdminResetPlanSubscriptionsResetsAllActiveUsers(t *testing.T) {
	truncateTables(t)

	now := GetDBTimestamp()
	plan := &SubscriptionPlan{
		Id:               9501,
		Title:            "Business",
		PriceAmount:      30,
		DurationUnit:     SubscriptionDurationMonth,
		DurationValue:    1,
		TotalAmount:      3000,
		QuotaResetPeriod: SubscriptionResetNever,
	}
	seedSubscriptionResetPlan(t, plan)

	activeEnd := now + 30*24*3600
	seedSubscriptionResetSub(t, &UserSubscription{Id: 9502, UserId: 401, PlanId: plan.Id, AmountTotal: 3000, AmountUsed: 1000, StartTime: now - 3600, EndTime: activeEnd, Status: "active", LastResetTime: now - 3600, NextResetTime: now + 10})
	seedSubscriptionResetSub(t, &UserSubscription{Id: 9503, UserId: 401, PlanId: plan.Id, AmountTotal: 3000, AmountUsed: 1100, StartTime: now - 3500, EndTime: activeEnd, Status: "active", LastResetTime: now - 3600, NextResetTime: now + 10})
	seedSubscriptionResetSub(t, &UserSubscription{Id: 9504, UserId: 402, PlanId: plan.Id, AmountTotal: 3000, AmountUsed: 1200, StartTime: now - 3400, EndTime: activeEnd, Status: "active", LastResetTime: now - 3600, NextResetTime: now + 10})
	seedSubscriptionResetSub(t, &UserSubscription{Id: 9505, UserId: 403, PlanId: plan.Id, AmountTotal: 3000, AmountUsed: 1300, StartTime: now - 7200, EndTime: now - 1, Status: "active", LastResetTime: now - 3600, NextResetTime: now - 10})
	seedSubscriptionResetSub(t, &UserSubscription{Id: 9506, UserId: 404, PlanId: plan.Id, AmountTotal: 3000, AmountUsed: 1400, StartTime: now - 3600, EndTime: activeEnd, Status: "cancelled", LastResetTime: now - 3600, NextResetTime: now + 10})

	result, err := AdminResetPlanSubscriptions(plan.Id, SubscriptionResetOperator{Role: common.RoleRootUser}, true)

	require.NoError(t, err)
	require.NotNil(t, result)
	assert.Equal(t, 3, result.MatchedCount)
	assert.Equal(t, 3, result.ResetCount)
	assert.Equal(t, 2, result.UserCount)
	assert.Equal(t, []int{401, 402}, result.AffectedUserIds)
	for _, id := range []int{9502, 9503, 9504} {
		sub := getSubscriptionResetSub(t, id)
		assert.Zero(t, sub.AmountUsed)
		assert.Zero(t, sub.LastResetTime)
		assert.Zero(t, sub.NextResetTime)
	}
	assert.EqualValues(t, 1300, getSubscriptionResetSub(t, 9505).AmountUsed)
	assert.EqualValues(t, 1400, getSubscriptionResetSub(t, 9506).AmountUsed)
}

func TestAdminResetPlanSubscriptionsNoMatchSucceeds(t *testing.T) {
	truncateTables(t)

	plan := &SubscriptionPlan{
		Id:            9601,
		Title:         "Empty",
		PriceAmount:   10,
		DurationUnit:  SubscriptionDurationMonth,
		DurationValue: 1,
		TotalAmount:   1000,
	}
	seedSubscriptionResetPlan(t, plan)

	result, err := AdminResetPlanSubscriptions(plan.Id, SubscriptionResetOperator{Role: common.RoleRootUser}, true)

	require.NoError(t, err)
	require.NotNil(t, result)
	assert.Zero(t, result.MatchedCount)
	assert.Zero(t, result.ResetCount)
	assert.Zero(t, result.UserCount)
	assert.Empty(t, result.AffectedUserIds)
}

// useMatrixDatabase points DB at a fresh SQLite file or at the MySQL or PostgreSQL
// database named by TEST_MYSQL_DSN or TEST_POSTGRES_DSN, with tables under
// tablePrefix, and logs the server version. It skips when the DSN is not set.
func useMatrixDatabase(t *testing.T, dialect string, tablePrefix string, models ...any) *gorm.DB {
	t.Helper()
	var driver gorm.Dialector
	switch dialect {
	case "sqlite":
		dsn := os.Getenv("TEST_SQLITE_DSN")
		if dsn == "" {
			dsn = filepath.Join(t.TempDir(), tablePrefix+"matrix.db")
		}
		driver = sqlite.Open(dsn)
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
	db, err := gorm.Open(driver, &gorm.Config{NamingStrategy: schema.NamingStrategy{TablePrefix: tablePrefix}})
	require.NoError(t, err)
	sqlDB, err := db.DB()
	require.NoError(t, err)
	previousDB, previousLogDB, previousType := DB, LOG_DB, common.MainDatabaseType()
	DB, LOG_DB = db, db
	common.SetMainDatabaseType(common.DatabaseType(dialect))
	initCol()
	t.Cleanup(func() {
		DB, LOG_DB = previousDB, previousLogDB
		common.SetMainDatabaseType(previousType)
		initCol()
		assert.NoError(t, db.Migrator().DropTable(models...))
		assert.NoError(t, sqlDB.Close())
	})
	require.NoError(t, db.Migrator().DropTable(models...))
	require.NoError(t, db.AutoMigrate(models...))
	versionQuery := "SELECT version()"
	if dialect == "sqlite" {
		versionQuery = "SELECT sqlite_version()"
	}
	var version string
	require.NoError(t, db.Raw(versionQuery).Scan(&version).Error)
	t.Logf("%s version: %s", dialect, version)
	return db
}

// A plan-wide reset by an administrator other than root leaves the subscriptions
// of their own account and of every account of the same or a higher role as
// they are, as the per-user subscription actions refuse them; root resets all.
func TestAdminResetPlanSubscriptionsRespectsOperatorRoleDatabaseMatrix(t *testing.T) {
	for _, dialect := range []string{"sqlite", "mysql", "postgres"} {
		t.Run(dialect, func(t *testing.T) {
			db := useMatrixDatabase(t, dialect, "subscription_reset_test_", &User{}, &SubscriptionPlan{}, &UserSubscription{})
			users := map[string]*User{
				"root":     {Username: "reset-root", Role: common.RoleRootUser},
				"operator": {Username: "reset-operator", Role: common.RoleAdminUser},
				"admin":    {Username: "reset-admin", Role: common.RoleAdminUser},
				"member":   {Username: "reset-member", Role: common.RoleCommonUser},
				"guest":    {Username: "reset-guest", Role: common.RoleGuestUser},
			}
			for name, user := range users {
				user.AffCode, user.Password, user.Status = name, "hash", common.UserStatusEnabled
				require.NoError(t, db.Create(user).Error)
			}
			plan := &SubscriptionPlan{Title: "Matrix", PriceAmount: 1, DurationUnit: SubscriptionDurationMonth, DurationValue: 1, TotalAmount: 1000, QuotaResetPeriod: SubscriptionResetNever}
			require.NoError(t, db.Create(plan).Error)
			now := GetDBTimestamp()
			subs := make(map[string]*UserSubscription, len(users))
			for name, user := range users {
				sub := &UserSubscription{UserId: user.Id, PlanId: plan.Id, AmountTotal: 1000, AmountUsed: 400, StartTime: now - 60, EndTime: now + 3600, Status: "active"}
				require.NoError(t, db.Create(sub).Error)
				subs[name] = sub
			}
			used := func(name string) int64 {
				var sub UserSubscription
				require.NoError(t, db.First(&sub, subs[name].Id).Error)
				return sub.AmountUsed
			}

			operator := SubscriptionResetOperator{UserId: users["operator"].Id, Role: common.RoleAdminUser}
			result, err := AdminResetPlanSubscriptions(plan.Id, operator, false)
			require.NoError(t, err)
			assert.Equal(t, 5, result.MatchedCount)
			assert.Equal(t, 2, result.ResetCount)
			assert.Equal(t, 3, result.SkippedCount)
			assert.ElementsMatch(t, []int{users["member"].Id, users["guest"].Id}, result.AffectedUserIds)
			for name, want := range map[string]int64{"root": 400, "operator": 400, "admin": 400, "member": 0, "guest": 0} {
				assert.Equal(t, want, used(name), name)
			}

			result, err = AdminResetPlanSubscriptions(plan.Id, SubscriptionResetOperator{UserId: users["root"].Id, Role: common.RoleRootUser}, false)
			require.NoError(t, err)
			assert.Equal(t, 5, result.ResetCount)
			assert.Zero(t, result.SkippedCount)
			for name := range users {
				assert.Zero(t, used(name), name)
			}
		})
	}
}

func TestPlanCalendarExpiry(t *testing.T) {
	loc := time.FixedZone("UTC+5", 5*3600)
	for _, tc := range []struct {
		start, unit, want string
	}{
		{"2025-01-31", SubscriptionDurationMonth, "2025-02-28"},
		{"2024-01-30", SubscriptionDurationMonth, "2024-02-29"},
		{"2024-02-29", SubscriptionDurationYear, "2025-02-28"},
		{"2025-12-15", SubscriptionDurationMonth, "2026-01-15"},
	} {
		t.Run(tc.start, func(t *testing.T) {
			start, err := time.ParseInLocation(time.DateTime, tc.start+" 02:15:30", loc)
			require.NoError(t, err)
			end, err := calcPlanEndTime(start, &SubscriptionPlan{DurationUnit: tc.unit, DurationValue: 1})
			require.NoError(t, err)
			assert.Equal(t, tc.want+" 02:15:30", time.Unix(end, 0).In(loc).Format(time.DateTime))
		})
	}
}

func TestLongSubscriptionIntervals(t *testing.T) {
	start := time.Unix(1700000000, 0)
	const seconds = 10000000000
	plan := &SubscriptionPlan{DurationUnit: SubscriptionDurationCustom, CustomSeconds: seconds,
		QuotaResetPeriod: SubscriptionResetCustom, QuotaResetCustomSeconds: seconds}
	end, err := calcPlanEndTime(start, plan)
	require.NoError(t, err)
	assert.Equal(t, start.Unix()+seconds, end)
	assert.Equal(t, start.Unix()+seconds, calcNextResetTime(start, plan, 0))
}

func TestCustomQuotaCatchUpKeepsPeriodAnchorAndExcessUsage(t *testing.T) {
	truncateTables(t)
	const start = 1700000000
	plan := &SubscriptionPlan{QuotaResetPeriod: SubscriptionResetCustom, QuotaResetCustomSeconds: 60}
	sub := &UserSubscription{UserId: 101, PlanId: 9101, AmountTotal: 100, AmountUsed: 350,
		StartTime: start, EndTime: start + 1000, NextResetTime: start + 60, Status: "active"}
	seedSubscriptionResetSub(t, sub)
	require.NoError(t, maybeResetUserSubscriptionWithPlanTx(DB, sub, plan, start+190))
	got := getSubscriptionResetSub(t, sub.Id)
	assert.EqualValues(t, 50, got.AmountUsed)
	assert.EqualValues(t, start+180, got.LastResetTime)
	assert.EqualValues(t, start+240, got.NextResetTime)
	require.NoError(t, maybeResetUserSubscriptionWithPlanTx(DB, &got, plan, start+240))
	assert.Zero(t, got.AmountUsed)
	assert.EqualValues(t, start+300, got.NextResetTime)
}

func TestPlanFixedExpiry(t *testing.T) {
	start := time.Unix(1700000000, 0)
	for _, tc := range []struct {
		unit    string
		value   int
		seconds int64
	}{
		{SubscriptionDurationDay, 120000, 10368000000},
		{SubscriptionDurationHour, 3000000, 10800000000},
	} {
		t.Run(tc.unit, func(t *testing.T) {
			end, err := calcPlanEndTime(start, &SubscriptionPlan{DurationUnit: tc.unit, DurationValue: tc.value})
			require.NoError(t, err)
			assert.Equal(t, start.Unix()+tc.seconds, end)
		})
	}
}

func TestResetDueSubscriptionsRetiresStaleScheduleAfterPlanEdit(t *testing.T) {
	for _, tc := range []struct {
		name, period         string
		interval, nextOffset int64
	}{
		{"disabled", SubscriptionResetNever, 0, 0},
		{"longer interval", SubscriptionResetCustom, 7200, 3500},
		{"next reset beyond expiry", SubscriptionResetCustom, 86400, 0},
	} {
		t.Run(tc.name, func(t *testing.T) {
			truncateTables(t)
			now := GetDBTimestamp()
			plan := &SubscriptionPlan{Id: 9511, Title: "Edited", QuotaResetPeriod: tc.period, QuotaResetCustomSeconds: tc.interval}
			seedSubscriptionResetPlan(t, plan)
			InvalidateSubscriptionPlanCache(plan.Id)
			t.Cleanup(func() { InvalidateSubscriptionPlanCache(plan.Id) })
			sub := &UserSubscription{UserId: 101, PlanId: plan.Id, Status: "active", StartTime: now - 7200,
				LastResetTime: now - 3700, NextResetTime: now - 100, EndTime: now + 7200, AmountTotal: 100, AmountUsed: 80, QuotaPeriod: 2}
			seedSubscriptionResetSub(t, sub)

			_, err := ResetDueSubscriptions(1)
			require.NoError(t, err)
			got := getSubscriptionResetSub(t, sub.Id)
			assert.Equal(t, sub.AmountUsed, got.AmountUsed)
			assert.Equal(t, sub.QuotaPeriod, got.QuotaPeriod)
			assert.Equal(t, sub.LastResetTime, got.LastResetTime)
			if tc.nextOffset == 0 {
				assert.Zero(t, got.NextResetTime)
			} else {
				assert.Equal(t, now+tc.nextOffset, got.NextResetTime)
			}
			n, err := ResetDueSubscriptions(1)
			require.NoError(t, err)
			assert.Zero(t, n, "the maintenance loop must finish after processing a full batch")
		})
	}
}

func TestDeleteSubscriptionPlanDatabaseMatrix(t *testing.T) {
	for _, dialect := range []string{"sqlite", "mysql", "postgres"} {
		t.Run(dialect, func(t *testing.T) {
			if dialect == "sqlite" && os.Getenv("TEST_SQLITE_DSN") == "" {
				t.Setenv("TEST_SQLITE_DSN", filepath.Join(t.TempDir(), "plans.db")+"?_pragma=busy_timeout(5000)&_pragma=journal_mode(WAL)&_txlock=immediate")
			}
			db := useMatrixDatabase(t, dialect, "plan_del_", &SubscriptionPlan{}, &SubscriptionOrder{}, &UserSubscription{}, &SystemTask{}, &User{}, &TopUp{}, &Log{})
			require.NoError(t, PurgeSubscriptionPlanCache())
			t.Cleanup(func() { assert.NoError(t, PurgeSubscriptionPlanCache()) })

			racing := SubscriptionPlan{Title: "Concurrent checkout", StripePriceId: "price_race"}
			require.NoError(t, db.Create(&racing).Error)
			checkout := SubscriptionOrder{UserId: 1, PlanId: racing.Id, TradeNo: "racing", PaymentProvider: PaymentProviderStripe}
			start := make(chan struct{})
			ordered := make(chan error, 1)
			go func() {
				<-start
				_, err := checkout.CreatePending(nil, nil)
				ordered <- err
			}()
			close(start)
			deleted := DeleteSubscriptionPlan(racing.Id)
			purchased := <-ordered
			var plans, orders int64
			require.NoError(t, db.Model(&SubscriptionPlan{}).Where("id = ?", racing.Id).Count(&plans).Error)
			require.NoError(t, db.Model(&SubscriptionOrder{}).Where("plan_id = ?", racing.Id).Count(&orders).Error)
			if deleted == nil {
				assert.ErrorIs(t, purchased, ErrSubscriptionPlanDisabled)
				assert.Zero(t, plans)
				assert.Zero(t, orders)
			} else {
				assert.ErrorIs(t, deleted, ErrSubscriptionPlanInUse)
				assert.NoError(t, purchased)
				assert.EqualValues(t, 1, plans)
				assert.EqualValues(t, 1, orders)
			}

			for _, enabled := range []bool{true, false} {
				plan := SubscriptionPlan{Title: "Unused"}
				require.NoError(t, db.Create(&plan).Error)
				require.NoError(t, UpdateSubscriptionPlan(db, plan.Id, map[string]any{"enabled": enabled}))
				cached, err := GetSubscriptionPlanById(plan.Id)
				require.NoError(t, err)
				assert.Equal(t, enabled, cached.Enabled)
				require.NoError(t, DeleteSubscriptionPlan(plan.Id))
				_, err = GetSubscriptionPlanById(plan.Id)
				assert.ErrorIs(t, err, gorm.ErrRecordNotFound)
				assert.ErrorIs(t, DeleteSubscriptionPlan(plan.Id), ErrSubscriptionPlanNotFound)
				assert.ErrorIs(t, UpdateSubscriptionPlan(db, plan.Id, map[string]any{"title": "Stale edit"}), ErrSubscriptionPlanNotFound)
				order := SubscriptionOrder{UserId: 1, PlanId: plan.Id, TradeNo: "stale", PaymentProvider: PaymentProviderStripe}
				_, err = order.CreatePending(nil, nil)
				assert.ErrorIs(t, err, ErrSubscriptionPlanDisabled)
				assert.ErrorIs(t, PurchaseSubscriptionWithBalance(1, plan.Id, nil), ErrSubscriptionPlanDisabled)
				_, err = AdminBindSubscription(1, plan.Id, "")
				assert.ErrorIs(t, err, gorm.ErrRecordNotFound)
			}
			expiredPlan := SubscriptionPlan{Title: "Expired subscription"}
			require.NoError(t, db.Create(&expiredPlan).Error)
			require.NoError(t, db.Create(&UserSubscription{UserId: 42, PlanId: expiredPlan.Id, Status: "expired"}).Error)
			assert.ErrorIs(t, DeleteSubscriptionPlan(expiredPlan.Id), ErrSubscriptionPlanInUse)
			require.NoError(t, db.First(&SubscriptionPlan{}, expiredPlan.Id).Error)

			user := User{Username: "del-paid", AffCode: "del-paid", Group: "default", Status: common.UserStatusEnabled}
			require.NoError(t, db.Create(&user).Error)
			assigned := SubscriptionPlan{Title: "Admin grant", DurationUnit: SubscriptionDurationDay, DurationValue: 1}
			require.NoError(t, db.Create(&assigned).Error)
			for range 2 {
				_, err := AdminBindSubscription(user.Id, assigned.Id, "")
				require.NoError(t, err)
			}
			subscriptions, err := GetAllUserSubscriptions(user.Id)
			require.NoError(t, err)
			require.Len(t, subscriptions, 2)
			for _, row := range subscriptions {
				require.ErrorIs(t, DeleteSubscriptionPlan(assigned.Id), ErrSubscriptionPlanInUse)
				_, err = AdminDeleteUserSubscription(row.Subscription.Id)
				require.NoError(t, err)
			}
			require.NoError(t, DeleteSubscriptionPlan(assigned.Id))
			_, err = AdminBindSubscription(user.Id, assigned.Id, "")
			assert.ErrorIs(t, err, gorm.ErrRecordNotFound)

			paid := SubscriptionPlan{Title: "Checkout", StripePriceId: "price_plan", DurationUnit: SubscriptionDurationDay, DurationValue: 1, TotalAmount: 100}
			require.NoError(t, db.Create(&paid).Error)
			order := SubscriptionOrder{UserId: user.Id, PlanId: paid.Id, TradeNo: "pending", PaymentProvider: PaymentProviderStripe}
			_, err = order.CreatePending(nil, nil)
			require.NoError(t, err)
			require.ErrorIs(t, DeleteSubscriptionPlan(paid.Id), ErrSubscriptionPlanInUse)
			listed, err := ListAdminSubscriptionPlans()
			require.NoError(t, err)
			require.GreaterOrEqual(t, len(listed), 2)
			assert.Equal(t, paid.Id, listed[0].Plan.Id)
			assert.True(t, listed[0].Plan.Enabled)
			assert.True(t, listed[0].HasOpenOrders)
			assert.False(t, listed[0].HasSubscriptions)
			assert.Equal(t, expiredPlan.Id, listed[1].Plan.Id)
			assert.True(t, listed[1].HasSubscriptions)
			assert.False(t, listed[1].HasOpenOrders)
			require.NoError(t, UpdateSubscriptionPlan(db, paid.Id, map[string]any{"enabled": false}))
			require.NoError(t, CompleteSubscriptionOrder(order.TradeNo, "", order.PaymentProvider, ""))
			var grant UserSubscription
			require.NoError(t, db.Where("plan_id = ? AND user_id = ?", paid.Id, user.Id).First(&grant).Error)
			assert.Equal(t, paid.TotalAmount, grant.AmountTotal)
			require.ErrorIs(t, DeleteSubscriptionPlan(paid.Id), ErrSubscriptionPlanInUse)
			_, err = AdminDeleteUserSubscription(grant.Id)
			require.NoError(t, err)
			require.NoError(t, DeleteSubscriptionPlan(paid.Id))
			_, err = GetSubscriptionPlanById(paid.Id)
			assert.ErrorIs(t, err, gorm.ErrRecordNotFound)
			require.NoError(t, db.First(&order, order.Id).Error)
			assert.Equal(t, common.TopUpStatusSuccess, order.Status)
			original, err := order.PlanForPaymentVerification()
			require.NoError(t, err)
			assert.Equal(t, paid.Title, original.Title)
			assert.False(t, original.Enabled)
			require.NoError(t, CompleteSubscriptionOrder(order.TradeNo, "", order.PaymentProvider, ""))
			subscriptions, err = GetAllUserSubscriptions(user.Id)
			require.NoError(t, err)
			assert.Empty(t, subscriptions)
			listed, err = ListAdminSubscriptionPlans()
			require.NoError(t, err)
			require.NotEmpty(t, listed)
			assert.Equal(t, expiredPlan.Id, listed[0].Plan.Id)

			legacy := SubscriptionPlan{Title: "Unknown order state"}
			require.NoError(t, db.Create(&legacy).Error)
			unknown := SubscriptionOrder{PlanId: legacy.Id, TradeNo: "unknown", Status: "SUCCESS"}
			require.NoError(t, db.Create(&unknown).Error)
			assert.ErrorIs(t, DeleteSubscriptionPlan(legacy.Id), ErrSubscriptionPlanInUse)
			require.NoError(t, db.Model(&unknown).Update("status", common.TopUpStatusFailed).Error)
			require.NoError(t, DeleteSubscriptionPlan(legacy.Id))
		})
	}
}

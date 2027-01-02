package model

import (
	"database/sql"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/SuperMind/supermind/common"
	"github.com/glebarez/sqlite"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/driver/mysql"
	"gorm.io/driver/postgres"
	"gorm.io/gorm"
)

func TestMigrationMatrix(t *testing.T) {
	oldDB, oldLogDB := DB, LOG_DB
	oldMain, oldLog := common.MainDatabaseType(), common.LogDatabaseType()
	oldSQLite := common.SQLitePath
	t.Cleanup(func() {
		DB, LOG_DB = oldDB, oldLogDB
		common.SetDatabaseTypes(oldMain, oldLog)
		common.SQLitePath = oldSQLite
	})

	tests := []struct {
		name   string
		dbType common.DatabaseType
		db     func(t *testing.T) *gorm.DB
	}{
		{name: "sqlite", dbType: common.DatabaseTypeSQLite, db: func(t *testing.T) *gorm.DB {
			common.SQLitePath = filepath.Join(t.TempDir(), "migration.db")
			db, err := gorm.Open(sqlite.Open(common.SQLitePath), newGormConfig(true))
			require.NoError(t, err)
			return db
		}},
		{name: "mysql", dbType: common.DatabaseTypeMySQL, db: func(t *testing.T) *gorm.DB {
			dsn := os.Getenv("TEST_MYSQL_DSN")
			require.NotEmpty(t, dsn)
			db, err := gorm.Open(mysqlMigrationDialector{mysql.Dialector{Config: &mysql.Config{DSN: dsn}}}, newGormConfig(true))
			require.NoError(t, err)
			return db
		}},
		{name: "postgres", dbType: common.DatabaseTypePostgreSQL, db: func(t *testing.T) *gorm.DB {
			dsn := os.Getenv("TEST_POSTGRES_DSN")
			require.NotEmpty(t, dsn)
			db, err := gorm.Open(postgresMigrationDialector{postgres.Dialector{Config: &postgres.Config{DSN: dsn, PreferSimpleProtocol: true}}}, newGormConfig(false))
			require.NoError(t, err)
			return db
		}},
	}

	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			if test.dbType == common.DatabaseTypeMySQL && os.Getenv("TEST_MYSQL_DSN") == "" {
				t.Skip("TEST_MYSQL_DSN is not configured")
			}
			if test.dbType == common.DatabaseTypePostgreSQL && os.Getenv("TEST_POSTGRES_DSN") == "" {
				t.Skip("TEST_POSTGRES_DSN is not configured")
			}
			DB = test.db(t)
			LOG_DB = DB
			common.SetDatabaseTypes(test.dbType, test.dbType)
			initCol()
			t.Cleanup(func() { _ = closeDB(DB) })
			require.NoError(t, migrateDB())
			if test.dbType == common.DatabaseTypeMySQL {
				t.Run("explicit table options", func(t *testing.T) {
					const table = "migration_test_custom_row_format"
					require.NoError(t, DB.Table(table).Set("gorm:table_options", "ENGINE=InnoDB ROW_FORMAT=COMPACT").Migrator().CreateTable(&Setup{}))
					t.Cleanup(func() { require.NoError(t, DB.Migrator().DropTable(table)) })
					var format string
					require.NoError(t, DB.Raw("SELECT ROW_FORMAT FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ?", table).Row().Scan(&format))
					assert.Equal(t, "Compact", format)
				})
			}
			require.True(t, DB.Migrator().HasTable(&PlategaOrder{}))
			require.True(t, DB.Migrator().HasTable(&PlategaBuyer{}))
			require.True(t, DB.Migrator().HasTable(&PlategaAdjustment{}))
			legacyTopUp := TopUp{TradeNo: "legacy-platega-migration", PaymentProvider: PaymentProviderEpay, Status: common.TopUpStatusPending, Amount: 15}
			require.NoError(t, DB.Where("trade_no = ?", legacyTopUp.TradeNo).Delete(&TopUp{}).Error)
			require.NoError(t, DB.Create(&legacyTopUp).Error)
			t.Cleanup(func() { require.NoError(t, DB.Delete(&legacyTopUp).Error) })
			require.NoError(t, DB.Migrator().DropTable(&PlategaAdjustment{}, &PlategaOrder{}, &PlategaBuyer{}))
			setup := Setup{InitializedAt: 123}
			require.NoError(t, DB.Create(&setup).Error)
			plan := SubscriptionPlan{Title: "legacy", PriceAmount: 12.345678}
			require.NoError(t, DB.Create(&plan).Error)
			require.NoError(t, DB.Exec("ALTER TABLE setups ADD COLUMN version varchar(50) NOT NULL DEFAULT 'legacy'").Error)
			// Columns released narrower than the names they hold: tasks.group (50) under the
			// 64-character users.group, and model names (64, 128) under abilities' 255.
			// MySQL and PostgreSQL are shared between runs, so drop this test's rows first.
			longGroup := strings.Repeat("g", 64)
			longModel := "arn:aws:bedrock:us-east-1:123456789012:application-inference-profile/" + strings.Repeat("m", 186)
			require.Len(t, longModel, 255)
			deleteWideRows := func() {
				require.NoError(t, DB.Where("task_id IN ?", []string{"legacy-task", "long-group-task"}).Delete(&Task{}).Error)
				require.NoError(t, DB.Where("model_name = ?", longModel).Delete(&QuotaData{}).Error)
				require.NoError(t, DB.Where("model_name = ?", longModel).Delete(&PerfMetric{}).Error)
			}
			deleteWideRows()
			t.Cleanup(deleteWideRows)
			if test.dbType == common.DatabaseTypeMySQL {
				require.NoError(t, DB.Exec("ALTER TABLE subscription_plans MODIFY COLUMN price_amount double NOT NULL DEFAULT 0").Error)
				require.NoError(t, DB.Exec("ALTER TABLE tokens MODIFY COLUMN model_limits varchar(1024) NOT NULL DEFAULT ''").Error)
				require.NoError(t, DB.Exec("ALTER TABLE tasks MODIFY COLUMN `group` varchar(50)").Error)
				require.NoError(t, DB.Exec("ALTER TABLE quota_data ROW_FORMAT=COMPACT, MODIFY COLUMN model_name varchar(64) DEFAULT ''").Error)
				require.NoError(t, DB.Exec("ALTER TABLE perf_metrics ROW_FORMAT=COMPACT, MODIFY COLUMN model_name varchar(128) CHARACTER SET utf8").Error)
			}
			if test.dbType == common.DatabaseTypePostgreSQL {
				require.NoError(t, DB.Exec("ALTER TABLE subscription_plans ALTER COLUMN price_amount TYPE double precision USING price_amount::double precision").Error)
				require.NoError(t, DB.Exec("ALTER TABLE tokens ALTER COLUMN model_limits TYPE varchar(1024)").Error)
				require.NoError(t, DB.Exec(`ALTER TABLE tasks ALTER COLUMN "group" TYPE varchar(50)`).Error)
				require.NoError(t, DB.Exec("ALTER TABLE quota_data ALTER COLUMN model_name TYPE varchar(64)").Error)
				require.NoError(t, DB.Exec("ALTER TABLE perf_metrics ALTER COLUMN model_name TYPE varchar(128)").Error)
			}
			legacyTask := Task{TaskID: "legacy-task", Group: "default", UserId: 1}
			require.NoError(t, DB.Create(&legacyTask).Error)
			legacyMetric := PerfMetric{ModelName: "migration-narrow-model", Group: "default", BucketTs: 3600, RequestCount: 6, SuccessCount: 2}
			require.NoError(t, DB.Where("model_name = ?", legacyMetric.ModelName).Delete(&PerfMetric{}).Error)
			require.NoError(t, DB.Create(&legacyMetric).Error)
			t.Cleanup(func() { require.NoError(t, DB.Delete(&legacyMetric).Error) })
			require.NoError(t, migrateDB())
			var migratedMetric PerfMetric
			require.NoError(t, DB.First(&migratedMetric, legacyMetric.Id).Error)
			assert.Equal(t, legacyMetric, migratedMetric)
			require.True(t, DB.Migrator().HasTable(&PlategaOrder{}))
			require.True(t, DB.Migrator().HasTable(&PlategaBuyer{}))
			require.True(t, DB.Migrator().HasTable(&PlategaAdjustment{}))
			require.Equal(t, &legacyTopUp, GetTopUpByTradeNo(legacyTopUp.TradeNo))
			var saved Setup
			require.NoError(t, DB.First(&saved, setup.ID).Error)
			require.Equal(t, int64(123), saved.InitializedAt)
			require.False(t, DB.Migrator().HasColumn(&Setup{}, "version"))
			var savedPlan SubscriptionPlan
			require.NoError(t, DB.First(&savedPlan, plan.Id).Error)
			require.Equal(t, plan.PriceAmount, savedPlan.PriceAmount)
			var savedTask Task
			require.NoError(t, DB.First(&savedTask, legacyTask.ID).Error)
			require.Equal(t, "default", savedTask.Group)
			require.NoError(t, DB.Create(&Task{TaskID: "long-group-task", Group: longGroup, UserId: 1}).Error)
			require.NoError(t, DB.Create(&QuotaData{UserID: 1, Username: "user", ModelName: longModel, CreatedAt: 3600}).Error)
			require.NoError(t, DB.Create(&PerfMetric{ModelName: longModel, Group: longGroup, BucketTs: 3600}).Error)
			// Upgrade the last payment-link schema with a real order and a
			// refund already recorded. Historic amounts may exceed today's cap.
			link, payment, refund := "legacy-link", "legacy-transaction", "legacy-refund"
			order := PlategaOrder{TradeNo: "legacy-link-order", LinkID: &link, TransactionID: &payment, Kopecks: 2_000_000, Refunded: 50_000, Revision: 2}
			entry := PlategaAdjustment{TradeNo: order.TradeNo, RefundID: &refund, Refunded: order.Refunded, Delta: -100, Status: "partially_refunded"}
			require.NoError(t, DB.Create(&order).Error)
			require.NoError(t, DB.Create(&entry).Error)
			t.Cleanup(func() {
				require.NoError(t, DB.Delete(&entry).Error)
				require.NoError(t, DB.Delete(&order).Error)
			})
			directID, heldLinkID, heldID, pendingLinkID := "direct-id", "held-link", "held-id", "pending-link"
			checks := []struct {
				order  PlategaOrder
				status string
				source string
			}{
				{PlategaOrder{TradeNo: "earlier-direct", TransactionID: &directID}, "disputed", PlategaDisputeCallback},
				{PlategaOrder{TradeNo: "earlier-link", LinkID: &heldLinkID, TransactionID: &heldID}, "disputed", PlategaDisputeLookup},
				{PlategaOrder{TradeNo: "earlier-pending", LinkID: &pendingLinkID}, common.TopUpStatusPending, ""},
			}
			for _, check := range checks {
				check.order.Kopecks = 50000
				top := TopUp{TradeNo: check.order.TradeNo, PaymentMethod: PaymentMethodPlatega, PaymentProvider: PaymentProviderPlatega, Status: check.status, Amount: 5000}
				require.NoError(t, DB.Create(&check.order).Error)
				require.NoError(t, DB.Create(&top).Error)
				t.Cleanup(func() {
					require.NoError(t, DB.Delete(&check.order).Error)
					require.NoError(t, DB.Delete(&top).Error)
				})
			}
			require.NoError(t, DB.Migrator().DropTable(&PlategaBuyer{}))
			require.NoError(t, DB.Migrator().DropColumn(&PlategaOrder{}, "DisputeSource"))
			require.False(t, DB.Migrator().HasColumn(&PlategaOrder{}, "DisputeSource"))
			require.NoError(t, migrateDB())
			for _, check := range checks {
				resumed, err := PlategaByTrade(check.order.TradeNo)
				require.NoError(t, err)
				assert.Equal(t, check.status, GetTopUpByTradeNo(check.order.TradeNo).Status)
				assert.Positive(t, resumed.NextCheck)
				assert.Equal(t, check.source, resumed.DisputeSource)
				assert.Zero(t, resumed.NetQuota)
			}
			require.True(t, DB.Migrator().HasTable(&PlategaBuyer{}))
			savedOrder, err := PlategaByTrade(order.TradeNo)
			require.NoError(t, err)
			assert.Equal(t, &order, savedOrder)
			var savedEntry PlategaAdjustment
			require.NoError(t, DB.First(&savedEntry, entry.ID).Error)
			assert.Equal(t, entry, savedEntry)

			t.Run("case-sensitive metric buckets", func(t *testing.T) {
				const name = "migration-case-model"
				const group = "migration-group"
				for _, phase := range []string{"fresh", "upgrade"} {
					t.Run(phase, func(t *testing.T) {
						clearRows := func() {
							require.NoError(t, DB.Where("model_name IN ?", []string{name, strings.ToUpper(name)}).Delete(&PerfMetric{}).Error)
						}
						clearRows()
						t.Cleanup(clearRows)
						var noPadKeys bool
						if phase == "upgrade" && test.dbType == common.DatabaseTypeMySQL {
							require.NoError(t, DB.Raw("SELECT COUNT(*) FROM information_schema.COLLATIONS WHERE COLLATION_NAME = 'utf8mb4_0900_ai_ci'").Row().Scan(&noPadKeys))
							if noPadKeys {
								require.NoError(t, DB.Exec("ALTER TABLE perf_metrics CONVERT TO CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci").Error)
							} else {
								// The full-width composite key fits the legacy COMPACT
								// format in GBK, before conversion to utf8mb4.
								require.NoError(t, DB.Exec("ALTER TABLE perf_metrics ROW_FORMAT=COMPACT, MODIFY COLUMN model_name varchar(255) CHARACTER SET gbk, MODIFY COLUMN `group` varchar(64) CHARACTER SET gbk").Error)
							}
						}
						original := PerfMetric{ModelName: name, Group: group, BucketTs: 3600, RequestCount: 9, SuccessCount: 7, TotalLatencyMs: 125}
						require.NoError(t, DB.Create(&original).Error)
						if noPadKeys {
							require.NoError(t, DB.Create(&PerfMetric{ModelName: name, Group: group + " ", BucketTs: 3600, RequestCount: 4}).Error)
						}
						if phase == "upgrade" {
							require.NoError(t, migrateDB())
						}
						for _, variant := range []PerfMetric{
							{ModelName: strings.ToUpper(name), Group: group, BucketTs: 3600, RequestCount: 1},
							{ModelName: name, Group: strings.ToUpper(group), BucketTs: 3600, RequestCount: 2},
							{ModelName: name, Group: group, BucketTs: 3600, RequestCount: 3},
						} {
							require.NoError(t, UpsertPerfMetric(t.Context(), &variant))
						}
						rows, err := GetPerfMetrics(t.Context(), name, group, 3600, 3600)
						require.NoError(t, err)
						original.RequestCount += 3
						assert.Equal(t, []PerfMetric{original}, rows)
						var count int64
						require.NoError(t, DB.Model(&PerfMetric{}).Where("model_name IN ?", []string{name, strings.ToUpper(name)}).Count(&count).Error)
						wantCount := int64(3)
						if noPadKeys {
							wantCount++
							padded, err := GetPerfMetrics(t.Context(), name, group+" ", 3600, 3600)
							require.NoError(t, err)
							require.Len(t, padded, 1)
							assert.Equal(t, int64(4), padded[0].RequestCount)
						}
						assert.Equal(t, wantCount, count)
						assert.True(t, DB.Migrator().HasIndex(&PerfMetric{}, "idx_perf_model_group_bucket"))
						assert.True(t, DB.Migrator().HasIndex(&PerfMetric{}, "idx_perf_bucket_ts"))
						if noPadKeys {
							// Accent-sensitive linguistic comparisons can still equate
							// different spellings of a composed character.
							require.NoError(t, DB.Exec("ALTER TABLE perf_metrics CONVERT TO CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_as_cs").Error)
							require.NoError(t, migratePerfMetricKeyCollations(DB))
						}
						identities := []string{"é", "e\u0301", "vip", "vip ", strings.Repeat("💡", 64)}
						for _, key := range identities {
							require.NoError(t, UpsertPerfMetric(t.Context(), &PerfMetric{ModelName: name, Group: key, BucketTs: 7200, RequestCount: 1}))
						}
						for _, key := range identities {
							samples, err := GetPerfMetrics(t.Context(), name, key, 7200, 7200)
							require.NoError(t, err)
							require.Len(t, samples, 1, "identity %q", key)
							assert.Equal(t, int64(1), samples[0].RequestCount)
						}
						recorder := &migrationSQLRecorder{}
						traced := DB.Session(&gorm.Session{Logger: recorder})
						require.NoError(t, traced.AutoMigrate(&PerfMetric{}))
						require.NoError(t, migratePerfMetricKeyCollations(traced))
						assert.Empty(t, recorder.schemaMutations(), "repeated startup must leave the metric table intact")
					})
				}
			})
		})
	}
}

func TestDatabasePoolLimits(t *testing.T) {
	oldDB, oldLogDB := DB, LOG_DB
	oldMain, oldLog := common.MainDatabaseType(), common.LogDatabaseType()
	oldMaster, oldSQLite := common.IsMasterNode, common.SQLitePath
	t.Cleanup(func() {
		DB, LOG_DB = oldDB, oldLogDB
		common.IsMasterNode, common.SQLitePath = oldMaster, oldSQLite
		common.SetDatabaseTypes(oldMain, oldLog)
		initCol()
	})
	common.IsMasterNode = false
	common.SQLitePath = filepath.Join(t.TempDir(), "pool.db")
	for _, tc := range []struct {
		name, dsn, open, idle string
		wantOpen, wantIdle    int
	}{
		{"sqlite", "local", "", "", 1000, 11},
		{"mysql", os.Getenv("TEST_MYSQL_DSN"), "", "", 1000, 11},
		{"postgres", os.Getenv("TEST_POSTGRES_DSN"), "", "", 40, 10},
		{"postgres_override", os.Getenv("TEST_POSTGRES_DSN"), "15", "2", 15, 2},
	} {
		t.Run(tc.name, func(t *testing.T) {
			if tc.dsn == "" {
				t.Skip("database DSN is not configured")
			}
			t.Setenv("SQL_DSN", tc.dsn)
			t.Setenv("LOG_SQL_DSN", tc.dsn)
			t.Setenv("SQL_MAX_OPEN_CONNS", tc.open)
			t.Setenv("SQL_MAX_IDLE_CONNS", tc.idle)
			require.NoError(t, InitDB())
			t.Cleanup(func() { require.NoError(t, closeDB(DB)) })
			require.NoError(t, InitLogDB())
			t.Cleanup(func() { require.NoError(t, closeDB(LOG_DB)) })
			for _, db := range []*gorm.DB{DB, LOG_DB} {
				pool, err := db.DB()
				require.NoError(t, err)
				require.Equal(t, tc.wantOpen, pool.Stats().MaxOpenConnections)
				// Hold one more connection than PostgreSQL should keep idle.
				var conns []*sql.Conn
				for range 11 {
					conn, err := pool.Conn(t.Context())
					require.NoError(t, err)
					conns = append(conns, conn)
				}
				for _, conn := range conns {
					require.NoError(t, conn.Close())
				}
				require.Equal(t, tc.wantIdle, pool.Stats().Idle)
			}
		})
	}
}

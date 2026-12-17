package model

import (
	"os"
	"testing"

	"github.com/SuperMind/supermind/common"
	"github.com/glebarez/sqlite"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/driver/mysql"
	"gorm.io/driver/postgres"
	"gorm.io/gorm"
)

// A "_" or "%" typed into a search box is a character, not a LIKE wildcard.
// Each search gets a pair of rows that differ only where the keyword has a
// wildcard, so an unescaped pattern finds both of them.
func TestSearchesMatchWildcardCharactersLiterally(t *testing.T) {
	for _, dialect := range []string{"sqlite", "mysql", "postgres"} {
		t.Run(dialect, func(t *testing.T) {
			useLikeSearchTestDB(t, dialect)
			const prefix = "likesearch-"
			names := []string{prefix + "team_a", prefix + "teamXa", prefix + "50%off", prefix + "50Xoff"}
			removeRows := func() {
				for _, table := range []string{"users", "redemptions", "vendors", "models", "channels"} {
					column := "name"
					switch table {
					case "users":
						column = "username"
					case "models":
						column = "model_name"
					}
					require.NoError(t, DB.Exec("DELETE FROM "+table+" WHERE "+column+" IN ?", names).Error)
				}
			}
			removeRows()
			t.Cleanup(removeRows)

			for _, name := range names {
				require.NoError(t, DB.Create(&User{
					Username: name, Password: "password123", Role: common.RoleCommonUser,
					Status: common.UserStatusEnabled, Group: "default", AffCode: name,
				}).Error)
				require.NoError(t, DB.Create(&Redemption{Name: name, Key: name}).Error)
				require.NoError(t, DB.Create(&Vendor{Name: name}).Error)
				require.NoError(t, DB.Create(&Model{ModelName: name}).Error)
				require.NoError(t, DB.Create(&Channel{Name: name, Key: name, Models: name}).Error)
			}
			underscore, percent := prefix+"team_", prefix+"50%o"

			users, total, err := ListUsers(UserListFilters{Keyword: underscore}, &common.PageInfo{Page: 1, PageSize: 10}, NewUserSortOptions("id", "asc"))
			require.NoError(t, err)
			require.Len(t, users, 1)
			assert.Equal(t, int64(1), total)
			assert.Equal(t, names[0], users[0].Username)
			users, total, err = ListUsers(UserListFilters{Keyword: percent}, &common.PageInfo{Page: 1, PageSize: 10}, NewUserSortOptions("id", "asc"))
			require.NoError(t, err)
			require.Len(t, users, 1)
			assert.Equal(t, int64(1), total)
			assert.Equal(t, names[2], users[0].Username)

			redemptions, total, err := SearchRedemptions(underscore, "", 0, 10)
			require.NoError(t, err)
			require.Len(t, redemptions, 1)
			assert.Equal(t, int64(1), total)
			assert.Equal(t, names[0], redemptions[0].Name)

			vendors, total, err := SearchVendors(underscore, 0, 10)
			require.NoError(t, err)
			require.Len(t, vendors, 1)
			assert.Equal(t, int64(1), total)
			assert.Equal(t, names[0], vendors[0].Name)

			models, total, err := SearchModels(percent, "", "", "", "", 0, 10)
			require.NoError(t, err)
			require.Len(t, models, 1)
			assert.Equal(t, int64(1), total)
			assert.Equal(t, names[2], models[0].ModelName)

			channels, err := SearchChannels(underscore, "", "", true, false)
			require.NoError(t, err)
			require.Len(t, channels, 1)
			assert.Equal(t, names[0], channels[0].Name)
			channels, err = SearchChannels("", "", percent, true, false)
			require.NoError(t, err)
			require.Len(t, channels, 1)
			assert.Equal(t, names[2], channels[0].Models)
		})
	}
}

func useLikeSearchTestDB(t *testing.T, dialect string) {
	t.Helper()
	var driver gorm.Dialector
	switch dialect {
	case "sqlite":
		driver = sqlite.Open(":memory:")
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
	db, err := gorm.Open(driver, &gorm.Config{})
	require.NoError(t, err)
	sqlDB, err := db.DB()
	require.NoError(t, err)
	sqlDB.SetMaxOpenConns(1)
	previousDB, previousType := DB, common.MainDatabaseType()
	DB = db
	common.SetMainDatabaseType(common.DatabaseType(dialect))
	initCol()
	t.Cleanup(func() {
		DB = previousDB
		common.SetMainDatabaseType(previousType)
		initCol()
		assert.NoError(t, sqlDB.Close())
	})
	require.NoError(t, db.AutoMigrate(&User{}, &UserSubscription{}, &TwoFA{}, &SubscriptionPlan{}, &Redemption{}, &Vendor{}, &Model{}, &Channel{}))
}

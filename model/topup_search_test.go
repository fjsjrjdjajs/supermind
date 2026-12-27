package model

import (
	"strconv"
	"testing"

	"github.com/SuperMind/supermind/common"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestTopUpSearchCapsTotalWithoutTruncatingPageFields(t *testing.T) {
	for _, dialect := range []string{"sqlite", "mysql", "postgres"} {
		t.Run(dialect, func(t *testing.T) {
			useMatrixDatabase(t, dialect, "topup_search_test_", &TopUp{})
			testTopUpSearchLimit(t)
		})
	}
}

func testTopUpSearchLimit(t *testing.T) {
	t.Helper()
	now := common.GetTimestamp()
	orders := make([]TopUp, searchTopUpCountHardLimit+1)
	for i := range orders {
		orders[i] = TopUp{UserId: 87, CreateTime: now, TradeNo: "history-" + strconv.Itoa(i), Amount: 5}
	}
	orders[len(orders)-3].PaymentCurrency = "RUB"
	require.NoError(t, DB.CreateInBatches(&orders, 100).Error)
	page := &common.PageInfo{Page: 2, PageSize: 2}
	for _, scope := range []string{"user", "admin"} {
		t.Run(scope, func(t *testing.T) {
			var rows []*TopUp
			var total int64
			var err error
			if scope == "user" {
				rows, total, err = SearchUserTopUps(87, "history-%", page)
			} else {
				rows, total, err = SearchAllTopUps("history-%", page)
			}
			require.NoError(t, err)
			assert.EqualValues(t, searchTopUpCountHardLimit, total)
			require.Len(t, rows, 2)
			assert.Equal(t, orders[len(orders)-3].TradeNo, rows[0].TradeNo)
			assert.Equal(t, "RUB", rows[0].PaymentCurrency)
			assert.Empty(t, rows[1].PaymentCurrency)
			assert.EqualValues(t, 5, rows[1].Amount)
		})
	}
	rows, total, err := SearchAllTopUps("history-1", &common.PageInfo{Page: 1, PageSize: 2})
	require.NoError(t, err)
	assert.EqualValues(t, 1, total)
	require.Len(t, rows, 1)
	assert.Equal(t, "history-1", rows[0].TradeNo)
}

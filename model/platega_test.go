package model

import (
	"strconv"
	"testing"

	"github.com/SuperMind/supermind/common"
	"github.com/google/uuid"
	"github.com/stretchr/testify/require"
)

func TestPlategaLedgerDatabaseMatrix(t *testing.T) {
	for _, dialect := range []string{"sqlite", "mysql", "postgres"} {
		t.Run(dialect, func(t *testing.T) {
			db := useMatrixDatabase(t, dialect, "platega_test_", &User{}, &TopUp{}, &PlategaBuyer{}, &PlategaOrder{}, &PlategaAdjustment{}, &Log{})
			now := common.GetTimestamp()
			merchant := uuid.NewString()
			user := User{Username: "platega", Quota: common.MaxWalletQuota, Email: "not-an-address"}
			require.NoError(t, db.Create(&user).Error)
			reserve := func() *PlategaOrder {
				o := &PlategaOrder{TradeNo: uuid.NewString(), MerchantID: merchant, Kopecks: 10000, ExpiresAt: now - 5, NextCheck: now - 5}
				top := &TopUp{UserId: user.Id, Amount: 101, Money: 100, TradeNo: o.TradeNo, PaymentMethod: PaymentMethodPlatega, PaymentProvider: PaymentProviderPlatega, Status: common.TopUpStatusPending}
				email, err := ReservePlatega(o, top)
				require.NoError(t, err)
				require.Equal(t, strconv.Itoa(user.Id)+"@mail.ru", email)
				return o
			}
			get := func(trade string) *PlategaOrder { o, err := PlategaByTrade(trade); require.NoError(t, err); return o }
			balance := func(want int) {
				var account User
				require.NoError(t, db.First(&account, user.Id).Error)
				require.Equal(t, want, account.Quota)
			}
			expired := reserve()
			due, err := DuePlatega(merchant, now)
			require.NoError(t, err)
			require.Len(t, due, 1)
			again, err := DuePlatega(merchant, now)
			require.NoError(t, err)
			require.Empty(t, again)
			require.NoError(t, ExpirePlatega(expired))
			require.Equal(t, common.TopUpStatusExpired, GetTopUpByTradeNo(expired.TradeNo).Status)
			require.Zero(t, get(expired.TradeNo).NextCheck)
			first, second := reserve(), reserve()
			link, transaction := uuid.NewString(), uuid.NewString()
			require.NoError(t, SavePlategaLink(first.TradeNo, link, "https://checkout.example/1"))
			require.Error(t, SavePlategaLink(second.TradeNo, link, "https://checkout.example/1"))
			require.NoError(t, SavePlategaLink(second.TradeNo, uuid.NewString(), "https://checkout.example/2"))
			first = get(first.TradeNo)
			confirmation := PlategaSettlement{TransactionID: transaction, Status: "CONFIRMED"}
			chargeback := PlategaSettlement{TransactionID: transaction, Status: "CHARGEBACKED"}
			require.ErrorIs(t, ApplyPlatega(first, confirmation, ""), ErrTopUpQuotaLimitExceeded)
			require.Nil(t, get(first.TradeNo).TransactionID)
			require.Equal(t, common.TopUpStatusPending, GetTopUpByTradeNo(first.TradeNo).Status)
			balance(common.MaxWalletQuota)
			require.NoError(t, db.Model(&user).Update("quota", 0).Error)
			require.NoError(t, ApplyPlatega(first, confirmation, ""))
			require.ErrorIs(t, ApplyPlatega(first, PlategaSettlement{TransactionID: transaction, Status: "DISPUTED"}, ""), ErrPlategaStale)
			require.Error(t, ApplyPlatega(get(second.TradeNo), confirmation, ""))
			balance(101)
			require.NoError(t, ApplyPlatega(get(first.TradeNo), PlategaSettlement{TransactionID: transaction, Status: "PARTIALLY_REFUNDED", RefundID: uuid.NewString(), Refunded: 5000}, ""))
			balance(51)
			require.NoError(t, db.Model(&user).Update("quota", 4).Error)
			require.NoError(t, ApplyPlatega(get(first.TradeNo), chargeback, ""))
			balance(4)
			require.Equal(t, "refund_review", GetTopUpByTradeNo(first.TradeNo).Status)
			require.NoError(t, db.Model(&user).Update("quota", 500).Error)
			require.NoError(t, ApplyPlatega(get(first.TradeNo), chargeback, ""))
			balance(500)
			var ledger []PlategaAdjustment
			require.NoError(t, db.Order("id").Find(&ledger).Error)
			require.Len(t, ledger, 3)
			require.Equal(t, 101, ledger[0].Delta)
			require.Equal(t, -50, ledger[1].Delta)
			require.Equal(t, 0, ledger[2].Delta)
		})
	}
}

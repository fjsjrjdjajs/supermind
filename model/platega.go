package model

import (
	"errors"
	"strconv"
	"strings"

	"github.com/SuperMind/supermind/common"
	"github.com/SuperMind/supermind/logger"
	"github.com/shopspring/decimal"
	"gorm.io/gorm"
)

// The first checkout fixes the identifier for subsequent payments, even if
// the customer later links or changes their profile address. This is never
// a delivery or authentication address.
type PlategaBuyer struct {
	UserID int    `gorm:"primaryKey;autoIncrement:false"`
	Email  string `gorm:"type:varchar(254);not null" json:"-"`
}

// Older orders use a single-use link. Direct checkouts have a transaction
// ID only. Both columns remain nullable and unique across orders.
type PlategaOrder struct {
	TradeNo       string  `gorm:"primaryKey;type:varchar(64)"`
	MerchantID    string  `gorm:"type:varchar(36)"`
	LinkID        *string `gorm:"type:varchar(36);uniqueIndex"`
	TransactionID *string `gorm:"type:varchar(36);uniqueIndex"`
	CheckoutURL   string  `gorm:"type:text"`
	ReturnURL     string  `gorm:"type:text"`
	Kopecks       int64
	ExpiresAt     int64
	NextCheck     int64 `gorm:"index"`
	Refunded      int64
	NetQuota      int
	Revision      int64
}

// The monetary and wallet movements are committed together, even if the
// optional separate application log database is offline.
type PlategaAdjustment struct {
	ID        int64   `gorm:"primaryKey"`
	TradeNo   string  `gorm:"type:varchar(64);index"`
	RefundID  *string `gorm:"type:varchar(36);uniqueIndex"`
	Refunded  int64
	Delta     int
	Status    string `gorm:"type:varchar(24)"`
	CreatedAt int64
}

func PlategaByTrade(trade string) (*PlategaOrder, error) {
	var p PlategaOrder
	err := DB.Where("trade_no = ?", trade).First(&p).Error
	return &p, err
}

func ReservePlatega(p *PlategaOrder, topup *TopUp) (string, error) {
	var buyer PlategaBuyer
	err := DB.Transaction(func(tx *gorm.DB) error {
		// Serialize the first purchase across application instances. Never
		// take either identifier from the customer's checkout request.
		var user User
		if err := lockForUpdate(tx).Select("id", "email").Where("id = ?", topup.UserId).First(&user).Error; err != nil {
			return err
		}
		email := strings.TrimSpace(user.Email)
		if email == "" || len(email) > 254 || common.Validate.Var(email, "email") != nil {
			email = strconv.Itoa(user.Id) + "@mail.ru"
		}
		if err := tx.Where(PlategaBuyer{UserID: user.Id}).Attrs(PlategaBuyer{Email: email}).FirstOrCreate(&buyer).Error; err != nil {
			return err
		}
		if err := tx.Create(p).Error; err != nil {
			return err
		}
		return tx.Create(topup).Error
	})
	return buyer.Email, err
}

// A callback may already have verified this transaction while the response
// was in flight. Never overwrite that settlement or restart its polling.
func SavePlategaTransaction(trade, transaction, checkout string, expiresAt int64) error {
	result := DB.Model(&PlategaOrder{}).
		Where("trade_no = ? AND link_id IS NULL AND transaction_id IS NULL AND revision = 0", trade).
		Updates(map[string]any{
			"transaction_id": transaction, "checkout_url": checkout,
			"expires_at": expiresAt, "next_check": min(expiresAt, common.GetTimestamp()+120),
		})
	if result.Error != nil {
		return result.Error
	}
	if result.RowsAffected != 1 {
		return ErrPlategaStale
	}
	return nil
}

func SavePlategaLink(trade, link, checkout string) error {
	result := DB.Model(&PlategaOrder{}).Where("trade_no = ? AND link_id IS NULL", trade).
		Updates(map[string]any{"link_id": link, "checkout_url": checkout, "next_check": common.GetTimestamp() + 120})
	if result.Error != nil {
		return result.Error
	}
	if result.RowsAffected == 0 {
		p, err := PlategaByTrade(trade)
		if err != nil {
			return err
		}
		if p.LinkID == nil || *p.LinkID != link || p.CheckoutURL != checkout {
			return ErrPaymentMethodMismatch
		}
	}
	return nil
}

// Expiration ends polling of unused links, but never prevents later verified payments.
func ExpirePlatega(order *PlategaOrder) error {
	return DB.Transaction(func(tx *gorm.DB) error {
		var o PlategaOrder
		if err := lockForUpdate(tx).Where("trade_no = ?", order.TradeNo).First(&o).Error; err != nil {
			return err
		}
		if o.Revision != order.Revision || o.TransactionID != nil || o.ExpiresAt > common.GetTimestamp() || (order.LinkID == nil && o.LinkID != nil) {
			return ErrPlategaStale
		}
		if err := tx.Model(&TopUp{}).Where("trade_no = ? AND payment_provider = ? AND status = ?", o.TradeNo, PaymentProviderPlatega, common.TopUpStatusPending).Update("status", common.TopUpStatusExpired).Error; err != nil {
			return err
		}
		return tx.Model(&o).Update("next_check", 0).Error
	})
}

// Claim a small batch, backing off for abandoned checkouts. A crashed worker
// leaves the orders eligible for the next sweep.
func DuePlatega(merchant string, now int64) ([]PlategaOrder, error) {
	var orders []PlategaOrder
	err := DB.Where("merchant_id = ? AND next_check > 0 AND next_check <= ?", merchant, now).Order("next_check").Limit(20).Find(&orders).Error
	if err != nil {
		return nil, err
	}
	claimed := orders[:0]
	for _, o := range orders {
		next := now + 300
		if now > o.ExpiresAt+86400 {
			next = 0
		}
		r := DB.Model(&o).Where("next_check = ?", o.NextCheck).Update("next_check", next)
		if r.Error != nil {
			return nil, r.Error
		}
		if r.RowsAffected == 1 {
			claimed = append(claimed, o)
		}
	}
	return claimed, nil
}

var ErrPlategaStale = errors.New("platega order changed during verification")

// ApplyPlatega takes a fresh provider snapshot. The revision prevents a slow
// HTTP read from overwriting a newer settlement. Refunded is cumulative, so
// reordered, replayed and rounded partial refunds cannot multiply a debit.
func ApplyPlatega(p *PlategaOrder, transaction, status, refundID string, refunded int64, ip string) error {
	var top TopUp
	delta := 0
	err := DB.Transaction(func(tx *gorm.DB) error {
		var o PlategaOrder
		if err := lockForUpdate(tx).Where("trade_no = ?", p.TradeNo).First(&o).Error; err != nil {
			return err
		}
		if o.Revision != p.Revision {
			return ErrPlategaStale
		}
		if o.MerchantID != p.MerchantID || o.Kopecks != p.Kopecks || transaction == "" ||
			(o.TransactionID != nil && *o.TransactionID != transaction) {
			return ErrPaymentMethodMismatch
		}
		if o.LinkID != nil {
			if p.LinkID == nil || *o.LinkID != *p.LinkID {
				return ErrPaymentMethodMismatch
			}
		} else if p.LinkID != nil || p.TransactionID == nil || *p.TransactionID != transaction {
			return ErrPaymentMethodMismatch
		}
		if err := lockForUpdate(tx).Where("trade_no = ?", o.TradeNo).First(&top).Error; err != nil {
			return err
		}
		if top.PaymentProvider != PaymentProviderPlatega || top.PaymentMethod != PaymentMethodPlatega ||
			top.Amount <= 0 || top.Amount > common.MaxWalletQuota || o.Kopecks <= 0 || refunded < 0 || refunded > o.Kopecks {
			return ErrPaymentMethodMismatch
		}
		if top.Status == "refund_review" {
			// Once referred for review, retries must not spend unrelated funds deposited later.
			if status == "CHARGEBACKED" {
				refunded = o.Kopecks
			}
			if refunded <= o.Refunded {
				return nil
			}
		}
		if top.Status == "refunded" {
			return nil
		}
		before := top.Status
		target := o.NetQuota
		o.TransactionID = &transaction
		switch status {
		case "CANCELED":
			if top.CompleteTime != 0 {
				return ErrPaymentMethodMismatch
			}
			top.Status = common.TopUpStatusFailed
		case "DISPUTED":
			top.Status = "disputed"
		case "CONFIRMED":
			if o.Refunded != 0 {
				return ErrPaymentMethodMismatch
			}
			target = int(top.Amount)
			top.Status = common.TopUpStatusSuccess
		case "PARTIALLY_REFUNDED", "CHARGEBACKED":
			if status == "CHARGEBACKED" {
				refunded = o.Kopecks
			}
			if refunded == 0 {
				return ErrPaymentMethodMismatch
			}
			if refunded < o.Refunded {
				return nil
			}
			o.Refunded = refunded
			remaining := decimal.NewFromInt(top.Amount).Mul(decimal.NewFromInt(o.Kopecks-refunded)).DivRound(decimal.NewFromInt(o.Kopecks), 0)
			q, err := common.WalletQuotaFromDecimalStrict(remaining)
			if err != nil {
				return err
			}
			target = q
			top.Status = "partially_refunded"
			if refunded == o.Kopecks {
				top.Status = "refunded"
			}
		default:
			return ErrPaymentMethodMismatch
		}
		delta = target - o.NetQuota
		if before == "refund_review" {
			top.Status = before
			delta = 0
		} else if delta > 0 {
			if err := creditTopUpQuota(tx, top.UserId, delta, nil); err != nil {
				return err
			}
		} else if delta < 0 {
			r := tx.Model(&User{}).Where("id = ? AND quota >= ?", top.UserId, -delta).Update("quota", gorm.Expr("quota + ?", delta))
			if r.Error != nil {
				return r.Error
			}
			if r.RowsAffected != 1 {
				// The user has spent funds. Keep the claim visible for manual review.
				top.Status = "refund_review"
				delta = 0
			}
		}
		if before == top.Status && delta == 0 && o.Refunded == p.Refunded {
			return nil
		}
		if top.CompleteTime == 0 && status != "CANCELED" && status != "DISPUTED" {
			top.CompleteTime = common.GetTimestamp()
		}
		o.NetQuota += delta
		o.Revision++
		if status != "CANCELED" && status != "DISPUTED" {
			o.NextCheck = 0
		}
		if err := tx.Save(&o).Error; err != nil {
			return err
		}
		if err := tx.Save(&top).Error; err != nil {
			return err
		}
		adjustment := PlategaAdjustment{TradeNo: o.TradeNo, Refunded: o.Refunded, Delta: delta, Status: top.Status}
		if refundID != "" {
			adjustment.RefundID = &refundID
		}
		return tx.Create(&adjustment).Error
	})
	if err == nil && delta != 0 {
		invalidateCommittedUserQuota(top.UserId)
		RecordTopupLog(top.UserId, logger.QuotaMessage("Platega order {{order}} changed the balance by {{quota}}", map[string]any{"order": top.TradeNo}, map[string]int{"quota": delta}), ip, PaymentMethodPlatega, PaymentProviderPlatega)
	}
	return err
}

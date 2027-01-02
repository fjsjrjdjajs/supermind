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

// Older servers interpret a pending order without a link ID as an invitation
// to create a hosted link. Fence direct transactions from that retry path.
const PlategaAwaitingPayment = "platega_pending"

func (top *TopUp) PaymentStatus() string {
	if top.PaymentProvider == PaymentProviderPlatega && top.Status == PlategaAwaitingPayment {
		return common.TopUpStatusPending
	}
	return top.Status
}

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
	// A direct status lookup can show the original charge throughout a
	// dispute. Remember whether this hold was ever visible to that lookup.
	DisputeSource string `gorm:"type:varchar(12)"`
	// The callback can beat the create response. A candidate only allows
	// a lookup. It must match the provider before any funds can move.
	CandidateID string `gorm:"type:varchar(36)"`
	// Only the callback supplies cumulative partial refund data. Retain the
	// largest amount awaiting independent verification across restarts.
	PendingRefund   int64
	PendingRefundID string `gorm:"type:varchar(36)"`
}

const (
	PlategaDisputeLookup   = "lookup"
	PlategaDisputeCallback = "callback"
)

// Older versions stopped checking after a day, even for an open review.
// NULL identifies pre-upgrade rows. Preserve any active polling schedule.
func resumePlategaChecks(db *gorm.DB) error {
	next := common.GetTimestamp() + 120
	disputed := db.Model(&TopUp{}).Select("trade_no").
		Where("payment_provider = ? AND status = ?", PaymentProviderPlatega, "disputed")
	if err := db.Model(&PlategaOrder{}).
		Where("dispute_source IS NULL AND transaction_id IS NOT NULL AND refunded = 0").
		Where("trade_no IN (?)", disputed).
		Updates(map[string]any{
			// Historical links only entered review after the link's
			// transaction list explicitly reported DISPUTED.
			"dispute_source": gorm.Expr("CASE WHEN link_id IS NOT NULL THEN ? ELSE ? END", PlategaDisputeLookup, PlategaDisputeCallback),
			"next_check":     gorm.Expr("CASE WHEN next_check > 0 THEN next_check ELSE ? END", next),
		}).Error; err != nil {
		return err
	}
	pending := db.Model(&TopUp{}).Select("trade_no").
		Where("payment_provider = ? AND status = ?", PaymentProviderPlatega, common.TopUpStatusPending)
	return db.Model(&PlategaOrder{}).
		Where("dispute_source IS NULL AND next_check = 0 AND (transaction_id IS NOT NULL OR link_id IS NOT NULL)").
		Where("trade_no IN (?)", pending).
		Updates(map[string]any{"dispute_source": "", "next_check": next}).Error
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
		// A notification may have arrived before we obtained the provider
		// ID. Keep both IDs for comparison and do not reopen the form.
		if err := DB.Model(&PlategaOrder{}).
			Where("trade_no = ? AND link_id IS NULL AND transaction_id IS NULL AND candidate_id <> ?", trade, "").
			Updates(map[string]any{"transaction_id": transaction, "revision": gorm.Expr("revision + 1")}).Error; err != nil {
			return err
		}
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
		if o.Revision != order.Revision || o.TransactionID != nil || o.CandidateID != "" || o.ExpiresAt > common.GetTimestamp() || (order.LinkID == nil && o.LinkID != nil) {
			return ErrPlategaStale
		}
		if err := tx.Model(&TopUp{}).Where("trade_no = ? AND payment_provider = ? AND status IN ?", o.TradeNo, PaymentProviderPlatega, []string{common.TopUpStatusPending, PlategaAwaitingPayment}).Update("status", common.TopUpStatusExpired).Error; err != nil {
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
			// Form expiry is not a terminal bank status. A failed or pending
			// lookup must leave another attempt scheduled, even after downtime.
			next = now + 3600
		}
		r := DB.Model(&o).Where("next_check = ? AND revision = ?", o.NextCheck, o.Revision).Update("next_check", next)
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

// QueuePlategaVerification retains an authenticated notice when the provider
// lookup could outlast webhook retries. Never change the wallet here.
func QueuePlategaVerification(o *PlategaOrder, transaction, refundID string, refunded int64) error {
	if transaction == "" || (o.TransactionID != nil && *o.TransactionID != transaction) ||
		(o.CandidateID != "" && o.CandidateID != transaction) || refunded < 0 || refunded > o.Kopecks {
		return ErrPaymentMethodMismatch
	}
	if refunded == 0 && (o.Refunded != 0 || o.PendingRefund != 0 || o.NetQuota != 0 || o.DisputeSource != "") {
		return nil
	}
	if refunded > 0 && refunded <= max(o.Refunded, o.PendingRefund) {
		return nil
	}
	next := common.GetTimestamp() + 120
	candidate := ""
	if o.TransactionID == nil {
		candidate = transaction
	}
	result := DB.Model(&PlategaOrder{}).
		Where("trade_no = ? AND (transaction_id IS NULL OR transaction_id = ?) AND revision = ?", o.TradeNo, transaction, o.Revision).
		Updates(map[string]any{
			"candidate_id": candidate, "pending_refund": refunded, "pending_refund_id": refundID, "revision": o.Revision + 1,
			"next_check": gorm.Expr("CASE WHEN next_check > 0 AND next_check < ? THEN next_check ELSE ? END", next, next),
		})
	if result.Error != nil {
		return result.Error
	}
	if result.RowsAffected != 1 {
		return ErrPlategaStale
	}
	o.CandidateID = candidate
	o.PendingRefund, o.PendingRefundID = refunded, refundID
	o.Revision++
	return nil
}

type PlategaSettlement struct {
	TransactionID   string
	Status          string
	RefundID        string
	Refunded        int64
	DisputeObserved bool
	ReleaseVerified bool
}

// ApplyPlatega takes a fresh provider snapshot. The revision prevents a slow
// HTTP read from overwriting a newer settlement. Refunded is cumulative, so
// reordered, replayed and rounded partial refunds cannot multiply a debit.
func ApplyPlatega(p *PlategaOrder, payment PlategaSettlement, ip string) error {
	transaction, status := payment.TransactionID, payment.Status
	refundID, refunded := payment.RefundID, payment.Refunded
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
			(o.TransactionID != nil && *o.TransactionID != transaction) || (o.CandidateID != "" && o.CandidateID != transaction) {
			return ErrPaymentMethodMismatch
		}
		holdOnly := status == "DISPUTED" && !payment.DisputeObserved
		if o.LinkID != nil {
			if p.LinkID == nil || *o.LinkID != *p.LinkID {
				return ErrPaymentMethodMismatch
			}
		} else if p.LinkID != nil || (!holdOnly && (p.TransactionID == nil || *p.TransactionID != transaction)) {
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
		if holdOnly && o.TransactionID == nil {
			o.CandidateID = transaction
		} else {
			o.TransactionID = &transaction
			o.CandidateID = ""
		}
		switch status {
		case "CANCELED":
			if top.CompleteTime != 0 || top.Status == "disputed" {
				return ErrPaymentMethodMismatch
			}
			top.Status = common.TopUpStatusFailed
		case "DISPUTED":
			// After a partial refund only further refunds can supersede it.
			if o.Refunded > 0 {
				return nil
			}
			if top.Status != "disputed" || o.NextCheck == 0 {
				o.NextCheck = common.GetTimestamp() + 120
			}
			o.DisputeSource = PlategaDisputeCallback
			if payment.DisputeObserved {
				o.DisputeSource = PlategaDisputeLookup
			}
			if top.Status == "disputed" {
				// Invalidate an in-flight check even when a new dispute
				// looks identical. Do not duplicate the ledger entry.
				o.Revision++
				return tx.Save(&o).Error
			}
			top.Status = "disputed"
		case "CONFIRMED":
			if top.Status == "disputed" && !payment.ReleaseVerified {
				return nil
			}
			if o.Refunded != 0 || o.PendingRefund != 0 {
				return nil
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
			if refunded < max(o.Refunded, o.PendingRefund) {
				return nil
			}
			o.Refunded = refunded
			o.PendingRefund, o.PendingRefundID = 0, ""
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
		// Platega can confirm a canceled payment late. Preserve the existing
		// grace period, then stop only after a successful canceled lookup.
		stopPolling := status != "DISPUTED" && (status != "CANCELED" || common.GetTimestamp() >= o.ExpiresAt+86400)
		if before == top.Status && delta == 0 && o.Refunded == p.Refunded {
			if stopPolling && o.NextCheck > 0 {
				return tx.Model(&o).Update("next_check", 0).Error
			}
			return nil
		}
		if top.CompleteTime == 0 && status != "CANCELED" && status != "DISPUTED" {
			top.CompleteTime = common.GetTimestamp()
		}
		o.NetQuota += delta
		o.Revision++
		if stopPolling {
			o.NextCheck = 0
			o.DisputeSource = ""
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

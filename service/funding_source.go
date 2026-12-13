package service

import (
	"errors"
	"time"

	"github.com/SuperMind/supermind/model"
)

// ---------------------------------------------------------------------------
// FundingSource: wallet or subscription
// ---------------------------------------------------------------------------

// FundingSource manages quota reservations against a wallet or subscription.
type FundingSource interface {
	// Source returns the funding source identifier: "wallet" or "subscription".
	Source() string
	// PreConsume reserves the given amount of quota.
	PreConsume(amount int) error
	// Settle charges a positive delta or refunds a negative delta.
	Settle(delta int) error
	// Refund releases the entire reservation.
	Refund() error
}

// ---------------------------------------------------------------------------
// Wallet funding
// ---------------------------------------------------------------------------

// ErrInsufficientWalletQuota means the atomic wallet reservation failed for lack of funds; nothing was deducted.
// BillingSession maps it to ErrorCodeInsufficientUserQuota so preferences such as wallet_first
// can fall back to a subscription.
var ErrInsufficientWalletQuota = errors.New("wallet quota insufficient")

type WalletFunding struct {
	userId   int
	consumed int // User quota actually reserved.
}

func (w *WalletFunding) Source() string { return BillingSourceWallet }

func (w *WalletFunding) PreConsume(amount int) error {
	if amount <= 0 {
		return nil
	}
	reserved, err := model.TryReserveUserQuota(w.userId, amount)
	if err != nil {
		return err
	}
	if !reserved {
		return ErrInsufficientWalletQuota
	}
	// Track additional reservations before submission so a refund can return the full amount.
	w.consumed += amount
	return nil
}

func (w *WalletFunding) Settle(delta int) error {
	if delta == 0 {
		return nil
	}
	if delta > 0 {
		return model.DecreaseUserQuota(w.userId, delta, false)
	}
	return model.IncreaseUserQuota(w.userId, -delta, false)
}

func (w *WalletFunding) Refund() error {
	if w.consumed <= 0 {
		return nil
	}
	// Do not retry IncreaseUserQuota: each call credits the wallet again.
	// Subscription refunds can retry because RefundSubscriptionPreConsume deduplicates by request ID.
	return model.IncreaseUserQuota(w.userId, w.consumed, false)
}

// ---------------------------------------------------------------------------
// Subscription funding
// ---------------------------------------------------------------------------

type SubscriptionFunding struct {
	requestId      string
	userId         int
	modelName      string
	amount         int64 // Subscription quota to reserve (subConsume).
	subscriptionId int
	quotaPeriod    int64 // Quota period the reservation was counted in; refunds pass it back.
	preConsumed    int64
	walletCharged  int64 // Settlement beyond the plan total that the wallet paid (wallet overflow).
	// PreConsume sets these fields on success so the session can copy them to RelayInfo.
	AmountTotal     int64
	AmountUsedAfter int64
	PlanId          int
	PlanTitle       string
}

func (s *SubscriptionFunding) Source() string { return BillingSourceSubscription }

func (s *SubscriptionFunding) PreConsume(_ int) error {
	// Ignore the argument and use s.amount, calculated from preConsumedQuota when the funding source was created.
	res, err := model.PreConsumeUserSubscription(s.requestId, s.userId, s.modelName, 0, s.amount)
	if err != nil {
		return err
	}
	s.subscriptionId = res.UserSubscriptionId
	s.quotaPeriod = res.QuotaPeriod
	s.preConsumed = res.PreConsumed
	s.AmountTotal = res.AmountTotal
	s.AmountUsedAfter = res.AmountUsedAfter
	// Look up subscription plan details.
	if planInfo, err := model.GetSubscriptionPlanInfoByUserSubscriptionId(res.UserSubscriptionId); err == nil && planInfo != nil {
		s.PlanId = planInfo.PlanId
		s.PlanTitle = planInfo.PlanTitle
	}
	return nil
}

func (s *SubscriptionFunding) Settle(delta int) error {
	if delta == 0 {
		return nil
	}
	walletCharged, err := model.PostConsumeUserSubscriptionDelta(s.subscriptionId, s.quotaPeriod, int64(delta))
	if err != nil {
		return err
	}
	s.walletCharged += walletCharged
	return nil
}

func (s *SubscriptionFunding) Refund() error {
	if s.preConsumed <= 0 {
		return nil
	}
	return refundWithRetry(func() error {
		return model.RefundSubscriptionPreConsume(s.requestId)
	})
}

// refundWithRetry retries a failed refund. Use it only with transaction-backed refund operations that are safe to repeat.
// try to refund with retries, only for refund functions based on transactions!!!
func refundWithRetry(fn func() error) error {
	if fn == nil {
		return nil
	}
	const maxAttempts = 3
	var lastErr error
	for i := range maxAttempts {
		if err := fn(); err == nil {
			return nil
		} else {
			lastErr = err
		}
		if i < maxAttempts-1 {
			time.Sleep(time.Duration(200*(i+1)) * time.Millisecond)
		}
	}
	return lastErr
}

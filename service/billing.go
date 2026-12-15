package service

import (
	"context"
	"errors"
	"fmt"
	"net/http"

	"github.com/SuperMind/supermind/common"
	"github.com/SuperMind/supermind/logger"
	"github.com/SuperMind/supermind/model"
	relaycommon "github.com/SuperMind/supermind/relay/common"
	"github.com/SuperMind/supermind/relaykit/types"
	"github.com/gin-gonic/gin"
)

const (
	BillingSourceWallet       = "wallet"
	BillingSourceSubscription = "subscription"
)

// PreConsumeBilling creates a billing session based on the user's funding preference and reserves quota.
// It stores the session on relayInfo.Billing for settlement or refund.
// When a task retries on another channel, it tops up the existing reservation to preConsumedQuota.
// The balance must cover the increase, just as it must cover the initial reservation.
func PreConsumeBilling(c *gin.Context, preConsumedQuota int, relayInfo *relaycommon.RelayInfo) *types.SuperMindError {
	if relayInfo != nil && relayInfo.QuotaClamp != nil {
		return types.NewErrorWithStatusCode(
			relayInfo.QuotaClamp,
			types.ErrorCodeModelPriceError,
			http.StatusBadRequest,
			types.ErrOptionWithSkipRetry(),
		)
	}
	if preConsumedQuota < 0 {
		return types.NewErrorWithStatusCode(
			fmt.Errorf("pre-consume quota cannot be negative: %d", preConsumedQuota),
			types.ErrorCodeModelPriceError,
			http.StatusBadRequest,
			types.ErrOptionWithSkipRetry(),
		)
	}
	if relayInfo != nil && relayInfo.Billing != nil {
		if err := relayInfo.Billing.ReserveBeforeSubmit(preConsumedQuota); err != nil {
			var apiErr *types.SuperMindError
			if errors.As(err, &apiErr) {
				return apiErr
			}
			return types.NewErrorWithStatusCode(err, types.ErrorCodeInsufficientUserQuota, http.StatusForbidden, types.ErrOptionWithSkipRetry())
		}
		return nil
	}
	session, apiErr := NewBillingSession(c, relayInfo, preConsumedQuota)
	if apiErr != nil {
		return apiErr
	}
	relayInfo.Billing = session
	return nil
}

// ---------------------------------------------------------------------------
// SettleBilling: final settlement
// ---------------------------------------------------------------------------

// InsertBilledTask publishes a wallet-funded task together with its charge.
// The task poller must never see a refundable task and an open hold.
func InsertBilledTask(ctx context.Context, info *relaycommon.RelayInfo, task *model.Task, omit ...string) error {
	if session, ok := info.Billing.(*BillingSession); ok && session.wallet != nil {
		return session.settle(task.Quota, true, task, omit)
	}
	return task.InsertWithContext(ctx, omit...)
}

func walletReservation(info *relaycommon.RelayInfo) *model.WalletReservation {
	if session, ok := info.Billing.(*BillingSession); ok {
		return session.wallet
	}
	return nil
}

// SettleBilling settles through the BillingSession on RelayInfo when present.
// Otherwise it uses the legacy PostConsumeQuota path, including for per-request billing.
func SettleBilling(ctx *gin.Context, relayInfo *relaycommon.RelayInfo, actualQuota int) error {
	return settleBilling(ctx, relayInfo, actualQuota, true)
}

func settleBilling(ctx *gin.Context, relayInfo *relaycommon.RelayInfo, actualQuota int, count bool) error {
	// A charge is never a credit: settling a negative quota would pay the
	// difference to the wallet beyond the reservation it releases.
	if actualQuota < 0 {
		common.SysError(common.LogText("negative settlement quota %d for request %s; settling 0", actualQuota, relayInfo.RequestId))
		actualQuota = 0
	}
	if relayInfo.Billing != nil {
		preConsumed := relayInfo.Billing.GetPreConsumedQuota()
		delta := actualQuota - preConsumed

		if delta > 0 {
			logger.LogInfo(ctx, common.LogText("charging the difference after pre-consume: %s (actual %s, pre-consumed %s)",
				logger.FormatQuota(delta),
				logger.FormatQuota(actualQuota),
				logger.FormatQuota(preConsumed),
			))
		} else if delta < 0 {
			logger.LogInfo(ctx, common.LogText("refunding the difference after pre-consume: %s (actual %s, pre-consumed %s)",
				logger.FormatQuota(-delta),
				logger.FormatQuota(actualQuota),
				logger.FormatQuota(preConsumed),
			))
		} else {
			logger.LogInfo(ctx, common.LogText("pre-consumed quota matches the actual quota, no adjustment: %s (per-request billing)",
				logger.FormatQuota(actualQuota),
			))
		}

		var err error
		if session, ok := relayInfo.Billing.(*BillingSession); ok {
			err = session.settle(actualQuota, count, nil, nil)
		} else {
			err = relayInfo.Billing.Settle(actualQuota)
		}
		if err != nil {
			return err
		}

		// Send a quota notification using the remaining subscription quota for subscription billing.
		if actualQuota != 0 {
			if relayInfo.BillingSource == BillingSourceSubscription {
				checkAndSendSubscriptionQuotaNotify(relayInfo)
			} else {
				checkAndSendQuotaNotify(relayInfo, actualQuota-preConsumed, preConsumed)
			}
		}
		return nil
	}

	// Use the legacy path when there is no BillingSession.
	quotaDelta := actualQuota - relayInfo.FinalPreConsumedQuota
	if quotaDelta != 0 {
		return PostConsumeQuota(relayInfo, quotaDelta, relayInfo.FinalPreConsumedQuota, true)
	}
	return nil
}

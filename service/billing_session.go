package service

import (
	"context"
	"errors"
	"fmt"
	"math"
	"net/http"
	"strings"
	"sync"

	"github.com/SuperMind/supermind/common"
	"github.com/SuperMind/supermind/constant"
	"github.com/SuperMind/supermind/i18n"
	"github.com/SuperMind/supermind/logger"
	"github.com/SuperMind/supermind/model"
	relaycommon "github.com/SuperMind/supermind/relay/common"
	"github.com/SuperMind/supermind/relaykit/dto"
	"github.com/SuperMind/supermind/relaykit/types"
	"github.com/SuperMind/supermind/setting/operation_setting"

	"github.com/bytedance/gopkg/util/gopool"
	"github.com/gin-gonic/gin"
)

// ---------------------------------------------------------------------------
// BillingSession: one session per request
// ---------------------------------------------------------------------------

// BillingSession manages quota reservation, settlement, and refunds for a single request.
// It implements relaycommon.BillingSettler.
type BillingSession struct {
	relayInfo        *relaycommon.RelayInfo
	funding          FundingSource
	wallet           *model.WalletReservation
	walletUncertain  bool
	preConsumedQuota int    // Quota actually reserved; may be zero for trusted requests.
	tokenConsumed    int    // Quota deducted from the API token.
	extraReserved    int    // Additional quota reserved before submission; subscription refunds must reverse it separately.
	trusted          bool   // Whether the request qualified to skip the reservation.
	fundingSettled   bool   // Whether funding.Settle has committed the funding adjustment.
	settled          bool   // Whether settlement has finished for both the funding source and the token.
	refunded         bool   // Whether Refund has been called.
	lang             string // Language specified by the request, or empty if unspecified.
	mu               sync.Mutex
}

// Settle adjusts the reservation to match actual usage.
func (s *BillingSession) Settle(actualQuota int) error {
	return s.settle(actualQuota, true, nil, nil)
}

func (s *BillingSession) settle(actualQuota int, count bool, task *model.Task, omit []string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.refunded {
		return model.ErrWalletConflict
	}
	if s.settled {
		if s.wallet != nil && (s.wallet.Actual != actualQuota || task != nil) {
			return model.ErrWalletConflict
		}
		return nil
	}
	if s.wallet != nil {
		out := model.WalletOutcome{Actual: actualQuota, CountRequest: count, ChannelID: s.relayInfo.GetChannelID(), Task: task, OmitColumns: omit}
		err := s.wallet.Finish(out, s.relayInfo.TokenKey)
		if err != nil {
			// A delivered response must not trigger a speculative refund.
			// A failed task INSERT is still refundable, guarded by the same CAS.
			if task == nil {
				s.fundingSettled = true
			}
			return err
		}
		s.wallet.Actual = actualQuota
		s.settled = true
		return nil
	}
	delta := actualQuota - s.preConsumedQuota
	if delta == 0 {
		s.settled = true
		return nil
	}
	// 1. Adjust the funding source only if it has not already committed.
	if !s.fundingSettled {
		if err := s.funding.Settle(delta); err != nil {
			return err
		}
		s.fundingSettled = true
	}
	// 2. Adjust the token quota.
	var tokenErr error
	if !s.relayInfo.IsPlayground {
		if delta > 0 {
			tokenErr = model.DecreaseTokenQuota(s.relayInfo.TokenId, s.relayInfo.TokenKey, delta)
		} else {
			tokenErr = model.IncreaseTokenQuota(s.relayInfo.TokenId, s.relayInfo.TokenKey, -delta)
		}
		if tokenErr != nil {
			// Funding has committed. Log the token error and mark the session settled to prevent an incorrect refund.
			common.SysLog(common.LogText("error adjusting token quota after funding settled (userId=%d, tokenId=%d, delta=%d): %s",
				s.relayInfo.UserId, s.relayInfo.TokenId, delta, tokenErr.Error()))
		}
	}
	// 3. Update the subscription delta on relayInfo for logging.
	if sub, ok := s.funding.(*SubscriptionFunding); ok {
		s.relayInfo.SubscriptionPostDelta += int64(delta)
		s.relayInfo.SubscriptionWalletOverflow = sub.walletCharged
	}
	s.settled = true
	return tokenErr
}

// A waiter shares the notification channel for the current group of refunds.
// Allocate it only when shutdown or a test needs to wait.
var pendingRefunds struct {
	mu      sync.Mutex
	count   int
	drained chan struct{}
}

// WaitPendingRefunds waits without a deadline for all registered refunds.
func WaitPendingRefunds() {
	_ = WaitPendingRefundsContext(context.Background())
}

// WaitPendingRefundsContext waits for outstanding refunds without cancelling
// the database writes if the caller runs out of time.
func WaitPendingRefundsContext(ctx context.Context) error {
	for {
		pendingRefunds.mu.Lock()
		if pendingRefunds.count == 0 {
			pendingRefunds.mu.Unlock()
			return nil
		}
		if pendingRefunds.drained == nil {
			pendingRefunds.drained = make(chan struct{})
		}
		drained := pendingRefunds.drained
		pendingRefunds.mu.Unlock()

		select {
		case <-ctx.Done():
			return ctx.Err()
		case <-drained:
			// A new refund may have started before this waiter resumed.
		}
	}
}

// Refund asynchronously releases all reservations. Repeated calls are safe.
func (s *BillingSession) Refund(c *gin.Context) {
	s.mu.Lock()
	if s.settled || s.refunded || !s.needsRefundLocked() {
		s.mu.Unlock()
		return
	}
	s.refunded = true
	tokenId := s.relayInfo.TokenId
	tokenKey := s.relayInfo.TokenKey
	isPlayground := s.relayInfo.IsPlayground
	tokenConsumed := s.tokenConsumed
	extraReserved := s.extraReserved
	subscriptionId := s.relayInfo.SubscriptionId
	subscriptionQuotaPeriod := s.relayInfo.SubscriptionQuotaPeriod
	funding := s.funding
	wallet := s.wallet

	pendingRefunds.mu.Lock()
	pendingRefunds.count++
	pendingRefunds.mu.Unlock()
	s.mu.Unlock()

	logger.LogInfo(c, common.LogText("user %d request failed, refunding the pre-consumed quota (token_quota=%s, funding=%s)",
		s.relayInfo.UserId,
		logger.FormatQuota(tokenConsumed),
		funding.Source(),
	))

	gopool.Go(func() {
		defer func() {
			pendingRefunds.mu.Lock()
			defer pendingRefunds.mu.Unlock()
			pendingRefunds.count--
			if pendingRefunds.count == 0 && pendingRefunds.drained != nil {
				close(pendingRefunds.drained)
				pendingRefunds.drained = nil
			}
		}()
		if wallet != nil {
			if err := wallet.Finish(model.WalletOutcome{Refund: true, ChannelID: wallet.ChannelID}, tokenKey); err != nil {
				common.SysError(common.LogText("wallet refund pending for reservation %s: %s", wallet.ID, err.Error()))
			}
			return
		}
		// 1. Refund the funding source.
		if err := funding.Refund(); err != nil {
			common.SysLog(common.LogText("error refunding billing source: %s", err.Error()))
		}
		if extraReserved > 0 && funding.Source() == BillingSourceSubscription && subscriptionId > 0 {
			if _, err := model.PostConsumeUserSubscriptionDelta(subscriptionId, subscriptionQuotaPeriod, -int64(extraReserved)); err != nil {
				common.SysLog(common.LogText("error refunding subscription extra reserved quota: %s", err.Error()))
			}
		}
		// 2. Restore the token quota.
		if tokenConsumed > 0 && !isPlayground {
			if err := model.IncreaseTokenQuota(tokenId, tokenKey, tokenConsumed); err != nil {
				common.SysLog(common.LogText("error refunding token quota: %s", err.Error()))
			}
		}
	})
}

// NeedsRefund reports whether the session has an outstanding reservation to refund.
func (s *BillingSession) NeedsRefund() bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.needsRefundLocked()
}

func (s *BillingSession) needsRefundLocked() bool {
	if s.settled || s.refunded || s.fundingSettled {
		// Once funding has settled, its reservation can no longer be refunded.
		return false
	}
	if s.wallet != nil || s.tokenConsumed > 0 {
		return true
	}
	// A subscription may have reserved quota even when tokenConsumed is zero.
	if sub, ok := s.funding.(*SubscriptionFunding); ok && sub.preConsumed > 0 {
		return true
	}
	return false
}

// GetPreConsumedQuota returns the amount actually reserved.
func (s *BillingSession) GetPreConsumedQuota() int {
	return s.preConsumedQuota
}

func (s *BillingSession) Reserve(targetQuota int) error {
	return s.reserve(targetQuota, false)
}

// ReserveBeforeSubmit increases the reservation before an upstream request; the wallet must cover the difference.
func (s *BillingSession) ReserveBeforeSubmit(targetQuota int) error {
	return s.reserve(targetQuota, true)
}

func (s *BillingSession) reserve(targetQuota int, requireAvailableQuota bool) error {
	s.mu.Lock()
	defer s.mu.Unlock()

	if s.walletUncertain {
		return model.ErrWalletUncertain
	}
	if s.relayInfo != nil {
		_, imageRequest := s.relayInfo.Request.(*dto.ImageRequest)
		requireAvailableQuota = requireAvailableQuota || imageRequest || s.relayInfo.ImageRequestCount > 0
	}
	if s.settled || s.refunded || s.trusted && !requireAvailableQuota || targetQuota <= s.preConsumedQuota {
		return nil
	}

	delta := targetQuota - s.preConsumedQuota
	if delta <= 0 {
		return nil
	}

	if _, ok := s.funding.(*WalletFunding); ok {
		err := s.reserveWallet(targetQuota, requireAvailableQuota)
		if errors.Is(err, model.ErrTokenInsufficient) {
			return types.NewErrorWithStatusCode(err, types.ErrorCodePreConsumeTokenQuotaFailed, http.StatusForbidden, types.ErrOptionWithSkipRetry(), types.ErrOptionWithNoRecordErrorLog())
		}
		if errors.Is(err, ErrInsufficientWalletQuota) {
			return types.NewErrorWithStatusCode(err, types.ErrorCodeInsufficientUserQuota, http.StatusForbidden, types.ErrOptionWithSkipRetry(), types.ErrOptionWithNoRecordErrorLog())
		}
		if err != nil {
			return types.NewError(err, types.ErrorCodeUpdateDataError, types.ErrOptionWithSkipRetry())
		}
	} else {
		if err := s.reserveFunding(delta); err != nil {
			return err
		}
		if err := s.reserveToken(delta); err != nil {
			s.rollbackFundingReserve(delta)
			return err
		}

	}
	s.preConsumedQuota += delta
	s.tokenConsumed += delta
	s.extraReserved += delta
	if requireAvailableQuota {
		s.trusted = false
	}
	s.syncRelayInfo()
	return nil
}

// ---------------------------------------------------------------------------
// Reservation and the trusted-balance bypass
// ---------------------------------------------------------------------------

// preConsume checks whether the request can skip reservation, then reserves token and funding quota.
// If a step fails, it rolls back the preceding deductions.
func (s *BillingSession) preConsume(c *gin.Context, quota int) *types.SuperMindError {
	effectiveQuota := quota

	// Check whether the balance qualifies for the reservation bypass.
	if s.shouldTrust(c) {
		s.trusted = true
		effectiveQuota = 0
		logger.LogInfo(c, common.LogText("user %d has enough quota, trusted without pre-consume (funding=%s)", s.relayInfo.UserId, s.funding.Source()))
	} else if effectiveQuota > 0 {
		logger.LogInfo(c, common.LogText("user %d needs pre-consume %s (funding=%s)", s.relayInfo.UserId, logger.FormatQuota(effectiveQuota), s.funding.Source()))
	}

	var err error
	if _, ok := s.funding.(*WalletFunding); ok && effectiveQuota > 0 {
		err = s.reserveWallet(effectiveQuota, true)
		if errors.Is(err, model.ErrTokenInsufficient) {
			return types.NewErrorWithStatusCode(err, types.ErrorCodePreConsumeTokenQuotaFailed, http.StatusForbidden, types.ErrOptionWithSkipRetry(), types.ErrOptionWithNoRecordErrorLog())
		}
		if err == nil {
			s.tokenConsumed = effectiveQuota
		}
	} else {
		if effectiveQuota > 0 {
			if err := PreConsumeTokenQuota(s.relayInfo, effectiveQuota); err != nil {
				return types.NewErrorWithStatusCode(err, types.ErrorCodePreConsumeTokenQuotaFailed, http.StatusForbidden, types.ErrOptionWithSkipRetry(), types.ErrOptionWithNoRecordErrorLog())
			}
			s.tokenConsumed = effectiveQuota
		}
		err = s.funding.PreConsume(effectiveQuota)
	}
	if err != nil {
		// Funding reservation failed; restore the token quota.
		if s.tokenConsumed > 0 && !s.relayInfo.IsPlayground {
			if rollbackErr := model.IncreaseTokenQuota(s.relayInfo.TokenId, s.relayInfo.TokenKey, s.tokenConsumed); rollbackErr != nil {
				common.SysLog(common.LogText("error rolling back token quota (userId=%d, tokenId=%d, amount=%d, fundingErr=%s): %s",
					s.relayInfo.UserId, s.relayInfo.TokenId, s.tokenConsumed, err.Error(), rollbackErr.Error()))
			}
			s.tokenConsumed = 0
		}
		// TODO: Define model sentinel errors such as ErrNoActiveSubscription and use errors.Is instead of matching strings.
		if errors.Is(err, ErrInsufficientWalletQuota) {
			message := i18n.T(c, i18n.MsgQuotaUserInsufficientNoBalance)
			if showsAccountBalance(c) {
				userQuota, quotaErr := model.GetUserQuota(s.relayInfo.UserId, false)
				if quotaErr != nil {
					userQuota = 0
				}
				message = i18n.T(c, i18n.MsgQuotaUserInsufficient, map[string]any{"Remaining": logger.FormatQuota(userQuota)})
			}
			return types.NewErrorWithStatusCode(errors.New(message),
				types.ErrorCodeInsufficientUserQuota, http.StatusForbidden,
				types.ErrOptionWithSkipRetry(), types.ErrOptionWithNoRecordErrorLog())
		}
		errMsg := err.Error()
		if strings.Contains(errMsg, "no active subscription") || strings.Contains(errMsg, "subscription quota insufficient") {
			return types.NewErrorWithStatusCode(errors.New(i18n.T(c, i18n.MsgQuotaSubscriptionInsufficient, map[string]any{"Error": errMsg})), types.ErrorCodeInsufficientUserQuota, http.StatusForbidden, types.ErrOptionWithSkipRetry(), types.ErrOptionWithNoRecordErrorLog())
		}
		return types.NewError(err, types.ErrorCodeUpdateDataError, types.ErrOptionWithSkipRetry())
	}

	s.preConsumedQuota = effectiveQuota

	// Synchronize the legacy RelayInfo fields.
	s.syncRelayInfo()

	return nil
}

func (s *BillingSession) reserveWallet(target int, requireFunds bool) error {
	info := s.relayInfo
	r := s.wallet
	if r == nil {
		if info.RequestId == "" {
			info.RequestId = common.NewRequestId()
		}
		r = &model.WalletReservation{ID: common.GetUUID(), RequestID: info.RequestId, UserID: info.UserId, ChannelID: info.GetChannelID(), ModelName: info.GetBillingModelName(), LogEnabled: common.LogConsumeEnabled}
		if !info.IsPlayground {
			if info.TokenId <= 0 {
				return model.ErrTokenInsufficient
			}
			r.TokenID = info.TokenId
		}
	}
	if err := r.Reserve(target, requireFunds, info.TokenKey); err != nil {
		if errors.Is(err, model.ErrWalletUncertain) {
			// Keep the only identity that can safely settle or release this hold.
			// An unconfirmed first top-up must never fall back to a direct debit.
			s.wallet = r
			s.walletUncertain = true
		}
		return err
	}
	s.wallet = r
	return nil
}

func (s *BillingSession) reserveFunding(delta int) error {
	switch funding := s.funding.(type) {
	case *SubscriptionFunding:
		if err := model.ReserveUserSubscriptionDelta(funding.subscriptionId, funding.quotaPeriod, int64(delta)); err != nil {
			return types.NewErrorWithStatusCode(
				errors.New(i18n.Translate(s.lang, i18n.MsgQuotaSubscriptionInsufficient, map[string]any{"Error": err.Error()})),
				types.ErrorCodeInsufficientUserQuota,
				http.StatusForbidden,
				types.ErrOptionWithSkipRetry(),
				types.ErrOptionWithNoRecordErrorLog(),
			)
		}
		return nil
	default:
		return types.NewError(fmt.Errorf("unsupported funding source: %s", s.funding.Source()), types.ErrorCodeUpdateDataError, types.ErrOptionWithSkipRetry())
	}
}

func (s *BillingSession) rollbackFundingReserve(delta int) {
	switch funding := s.funding.(type) {
	case *SubscriptionFunding:
		if _, err := model.PostConsumeUserSubscriptionDelta(funding.subscriptionId, funding.quotaPeriod, -int64(delta)); err != nil {
			common.SysLog(common.LogText("error rolling back subscription funding reserve: %s", err.Error()))
		}
	}
}

func (s *BillingSession) reserveToken(delta int) error {
	if delta <= 0 || s.relayInfo.IsPlayground {
		return nil
	}
	if err := PreConsumeTokenQuota(s.relayInfo, delta); err != nil {
		return types.NewErrorWithStatusCode(err, types.ErrorCodePreConsumeTokenQuotaFailed, http.StatusForbidden, types.ErrOptionWithSkipRetry(), types.ErrOptionWithNoRecordErrorLog())
	}
	return nil
}

// shouldTrust reports whether this funding source can skip the reservation.
func (s *BillingSession) shouldTrust(c *gin.Context) bool {
	// Asynchronous tasks set ForcePreConsume and must reserve the full amount.
	if s.relayInfo.ForcePreConsume {
		return false
	}

	trustQuota := operation_setting.GetQuotaSetting().TrustQuotaUSD * common.QuotaPerUnit
	if trustQuota <= 0 || math.IsNaN(trustQuota) || math.IsInf(trustQuota, 0) {
		return false
	}

	// Check that the token has sufficient quota.
	tokenTrusted := s.relayInfo.TokenUnlimited
	if !tokenTrusted {
		tokenQuota := c.GetInt("token_quota")
		tokenTrusted = float64(tokenQuota) > trustQuota
	}
	if !tokenTrusted {
		return false
	}

	switch s.funding.Source() {
	case BillingSourceWallet:
		return float64(s.relayInfo.UserQuota) > trustQuota
	case BillingSourceSubscription:
		// Subscriptions cannot skip the reservation:
		// 1. PreConsumeUserSubscription needs a positive amount to record the reservation and lock the subscription.
		// 2. SubscriptionFunding.PreConsume ignores its argument and always reserves s.amount.
		// 3. With effectiveQuota set to zero, preConsumedQuota would no longer match the actual subscription reservation.
		return false
	default:
		return false
	}
}

// syncRelayInfo copies the session state into RelayInfo's compatibility fields.
func (s *BillingSession) syncRelayInfo() {
	info := s.relayInfo
	info.FinalPreConsumedQuota = s.preConsumedQuota
	info.BillingSource = s.funding.Source()

	if sub, ok := s.funding.(*SubscriptionFunding); ok {
		info.SubscriptionId = sub.subscriptionId
		info.SubscriptionQuotaPeriod = sub.quotaPeriod
		info.SubscriptionPreConsumed = sub.preConsumed + int64(s.extraReserved)
		info.SubscriptionPostDelta = 0
		info.SubscriptionWalletOverflow = 0
		info.SubscriptionAmountTotal = sub.AmountTotal
		info.SubscriptionAmountUsedAfterPreConsume = sub.AmountUsedAfter + int64(s.extraReserved)
		info.SubscriptionPlanId = sub.PlanId
		info.SubscriptionPlanTitle = sub.PlanTitle
	} else {
		info.SubscriptionId = 0
		info.SubscriptionQuotaPeriod = 0
		info.SubscriptionPreConsumed = 0
	}
}

// ---------------------------------------------------------------------------
// Session creation and funding fallback
// ---------------------------------------------------------------------------

// showsAccountBalance reports whether a refusal may state the account's
// balance: only for a key whose owner allowed it ("Show account balance
// through this key"), as GET /api/usage/token does. The console's playground
// runs on a temporary key that allows it. RelayInfo.IsPlayground is not used,
// because it follows the URL path and an API key can reach a /pg path. Any
// other key learns only that the balance is too low.
func showsAccountBalance(c *gin.Context) bool {
	return common.GetContextKeyBool(c, constant.ContextKeyTokenShowsBalance)
}

// NewBillingSession selects a funding source and handles fallback according to the user's subscription_first or wallet_first preference.
func NewBillingSession(c *gin.Context, relayInfo *relaycommon.RelayInfo, preConsumedQuota int) (*BillingSession, *types.SuperMindError) {
	if relayInfo == nil {
		return nil, types.NewError(fmt.Errorf("relayInfo is nil"), types.ErrorCodeInvalidRequest, types.ErrOptionWithSkipRetry())
	}

	pref := common.NormalizeBillingPreference(relayInfo.UserSetting.BillingPreference)

	// Check the user's quota before reserving from the wallet.
	tryWallet := func() (*BillingSession, *types.SuperMindError) {
		userQuota, err := model.GetUserQuota(relayInfo.UserId, false)
		// A refund or credit can commit while Redis still holds the old balance.
		// Confirm a shortfall before rejecting the request or using a subscription.
		if err == nil && common.RedisEnabled && (userQuota <= 0 || userQuota < preConsumedQuota) {
			userQuota, err = model.GetUserQuota(relayInfo.UserId, true)
		}
		if err != nil {
			return nil, types.NewError(err, types.ErrorCodeQueryDataError, types.ErrOptionWithSkipRetry())
		}
		showBalance := showsAccountBalance(c)
		if userQuota <= 0 {
			message := i18n.T(c, i18n.MsgQuotaUserInsufficientNoBalance)
			if showBalance {
				message = i18n.T(c, i18n.MsgQuotaUserInsufficient, map[string]any{"Remaining": logger.FormatQuota(userQuota)})
			}
			return nil, types.NewErrorWithStatusCode(errors.New(message),
				types.ErrorCodeInsufficientUserQuota, http.StatusForbidden,
				types.ErrOptionWithSkipRetry(), types.ErrOptionWithNoRecordErrorLog())
		}
		if userQuota-preConsumedQuota < 0 {
			message := i18n.T(c, i18n.MsgQuotaPreConsumeNoBalance, map[string]any{"Required": logger.FormatQuota(preConsumedQuota)})
			if showBalance {
				message = i18n.T(c, i18n.MsgQuotaPreConsumeInsufficient, map[string]any{"Remaining": logger.FormatQuota(userQuota), "Required": logger.FormatQuota(preConsumedQuota)})
			}
			return nil, types.NewErrorWithStatusCode(errors.New(message),
				types.ErrorCodeInsufficientUserQuota, http.StatusForbidden,
				types.ErrOptionWithSkipRetry(), types.ErrOptionWithNoRecordErrorLog())
		}
		relayInfo.UserQuota = userQuota

		session := &BillingSession{
			relayInfo: relayInfo,
			funding:   &WalletFunding{userId: relayInfo.UserId},
			lang:      i18n.StatedLang(c),
		}
		if apiErr := session.preConsume(c, preConsumedQuota); apiErr != nil {
			return nil, apiErr
		}
		return session, nil
	}

	trySubscription := func() (*BillingSession, *types.SuperMindError) {
		subConsume := int64(preConsumedQuota)
		if subConsume <= 0 {
			subConsume = 1
		}
		session := &BillingSession{
			relayInfo: relayInfo,
			lang:      i18n.StatedLang(c),
			funding: &SubscriptionFunding{
				requestId: relayInfo.RequestId,
				userId:    relayInfo.UserId,
				modelName: relayInfo.GetBillingModelName(),
				amount:    subConsume,
			},
		}
		// Pass subConsume so SubscriptionFunding.amount, the preConsume argument, and FinalPreConsumedQuota
		// all match. Passing preConsumedQuota instead could overcharge the subscription.
		if apiErr := session.preConsume(c, int(subConsume)); apiErr != nil {
			return nil, apiErr
		}
		return session, nil
	}

	switch pref {
	case "subscription_only":
		return trySubscription()
	case "wallet_only":
		return tryWallet()
	case "wallet_first":
		session, err := tryWallet()
		if err != nil {
			if err.GetErrorCode() == types.ErrorCodeInsufficientUserQuota {
				return trySubscription()
			}
			return nil, err
		}
		return session, nil
	case "subscription_first":
		fallthrough
	default:
		hasSub, subCheckErr := model.HasActiveUserSubscription(relayInfo.UserId)
		if subCheckErr != nil {
			return nil, types.NewError(subCheckErr, types.ErrorCodeQueryDataError, types.ErrOptionWithSkipRetry())
		}
		if !hasSub {
			return tryWallet()
		}
		session, apiErr := trySubscription()
		if apiErr != nil {
			if apiErr.GetErrorCode() == types.ErrorCodeInsufficientUserQuota {
				// Fall back only if the active subscription permits wallet funding; otherwise return the insufficient-quota error.
				allowOverflow, overflowErr := model.UserActiveSubscriptionsAllowWalletOverflow(relayInfo.UserId)
				if overflowErr != nil {
					return nil, types.NewError(overflowErr, types.ErrorCodeQueryDataError, types.ErrOptionWithSkipRetry())
				}
				if allowOverflow {
					return tryWallet()
				}
				return nil, apiErr
			}
			return nil, apiErr
		}
		return session, nil
	}
}

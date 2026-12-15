package service

import (
	"errors"
	"fmt"
	"time"

	"github.com/SuperMind/supermind/common"
	"github.com/SuperMind/supermind/i18n"
	"github.com/SuperMind/supermind/logger"
	"github.com/SuperMind/supermind/model"
	"github.com/SuperMind/supermind/pkg/billingexpr"
	relaycommon "github.com/SuperMind/supermind/relay/common"
	"github.com/SuperMind/supermind/relaykit/dto"

	"github.com/bytedance/gopkg/util/gopool"

	"github.com/gin-gonic/gin"
)

// realtimeBillingUsage maps Realtime usage onto the usage the expression
// settlement normalizes, so expressions can price audio and cache reads.
func realtimeBillingUsage(usage *dto.RealtimeUsage) *dto.Usage {
	return &dto.Usage{
		PromptTokens:     usage.InputTokens,
		CompletionTokens: usage.OutputTokens,
		TotalTokens:      usage.TotalTokens,
		PromptTokensDetails: dto.InputTokenDetails{
			CachedTokens: usage.InputTokenDetails.CachedTokens,
			TextTokens:   usage.InputTokenDetails.TextTokens,
			AudioTokens:  usage.InputTokenDetails.AudioTokens,
		},
		CompletionTokenDetails: dto.OutputTokenDetails{
			TextTokens:  usage.OutputTokenDetails.TextTokens,
			AudioTokens: usage.OutputTokenDetails.AudioTokens,
		},
	}
}

func realtimeTieredTokenParams(relayInfo *relaycommon.RelayInfo, usage *dto.RealtimeUsage) billingexpr.TokenParams {
	var usedVars map[string]bool
	if snap := relayInfo.TieredBillingSnapshot; snap != nil {
		usedVars = billingexpr.UsedVarsByHash(snap.ExprString, snap.ExprHash)
	}
	return BuildTieredTokenParams(realtimeBillingUsage(usage), false, usedVars)
}

// PreWssConsumeQuota raises the Realtime session's reservation to the
// expression price of its usage so far, total, after each response. The
// wallet and token must cover the increase, so a session stops when the
// balance runs out. It returns the quota this response added.
func PreWssConsumeQuota(ctx *gin.Context, relayInfo *relaycommon.RelayInfo, total *dto.RealtimeUsage) (int, error) {
	if relayInfo.Billing == nil {
		return 0, nil
	}
	ok, quota, _ := TryTieredSettle(relayInfo, realtimeTieredTokenParams(relayInfo, total))
	reserved := relayInfo.Billing.GetPreConsumedQuota()
	if !ok || quota <= reserved {
		return 0, nil
	}
	if err := relayInfo.Billing.ReserveBeforeSubmit(quota); err != nil {
		return 0, err
	}
	relayInfo.FinalPreConsumedQuota = relayInfo.Billing.GetPreConsumedQuota()
	logger.LogInfo(ctx, common.LogText("realtime streaming reserve quota success, quota: %d", quota))
	return quota - reserved, nil
}

func PostWssConsumeQuota(ctx *gin.Context, relayInfo *relaycommon.RelayInfo, modelName string,
	usage *dto.RealtimeUsage, extraContent []*common.Message) {
	quota := 0
	tieredOk, tieredQuota, tieredResult := TryTieredSettle(relayInfo, realtimeTieredTokenParams(relayInfo, usage))
	if tieredOk {
		quota = tieredQuota
	}

	useTimeSeconds := time.Now().Unix() - relayInfo.StartTime.Unix()
	tokenName := ctx.GetString("token_name")

	var logContent []*common.Message
	// record all the consume log even if quota is 0
	if usage.TotalTokens == 0 {
		// in this case, must be some error happened
		// we cannot just return, because we may have to return the pre-consumed quota
		quota = 0
		logContent = append(logContent, common.NewMessage("Possibly an upstream timeout"))
		logger.LogError(ctx, common.LogText("total tokens is 0, cannot consume quota, userId %d, channelId %d, tokenId %d, model %s， pre-consumed quota %d",
			relayInfo.UserId, relayInfo.ChannelId, relayInfo.TokenId, modelName, relayInfo.FinalPreConsumedQuota))
	} else if walletReservation(relayInfo) == nil {
		model.UpdateUserUsedQuotaAndRequestCount(relayInfo.UserId, quota)
		model.UpdateChannelUsedQuota(relayInfo.ChannelId, quota)
	}

	if err := settleBilling(ctx, relayInfo, quota, usage.TotalTokens != 0); err != nil {
		logger.LogError(ctx, common.LogText("error settling billing: %s", err.Error()))
		if walletReservation(relayInfo) != nil {
			return
		}
	}

	logContent = append(logContent, extraContent...)
	other := GenerateWssOtherInfo(ctx, relayInfo, usage)
	if tieredOk {
		InjectTieredBillingInfo(other, relayInfo, tieredResult)
	}
	attachQuotaSaturation(ctx, relayInfo, other)
	model.RecordConsumeLog(ctx, relayInfo.UserId, model.RecordConsumeLogParams{Wallet: walletReservation(relayInfo),
		ChannelId:        relayInfo.ChannelId,
		PromptTokens:     usage.InputTokens,
		CompletionTokens: usage.OutputTokens,
		ModelName:        modelName,
		TokenName:        tokenName,
		Quota:            quota,
		Content:          logContent,
		TokenId:          relayInfo.TokenId,
		UseTimeSeconds:   int(useTimeSeconds),
		IsStream:         relayInfo.IsStream,
		Group:            relayInfo.UsingGroup,
		Other:            other,
	})
}

func PostAudioConsumeQuota(ctx *gin.Context, relayInfo *relaycommon.RelayInfo, usage *dto.Usage, extraContent []*common.Message) {
	if usage == nil {
		usage = &dto.Usage{PromptTokens: relayInfo.GetEstimatePromptTokens(), TotalTokens: relayInfo.GetEstimatePromptTokens()}
	}

	var tieredUsedVars map[string]bool
	if snap := relayInfo.TieredBillingSnapshot; snap != nil {
		tieredUsedVars = billingexpr.UsedVarsByHash(snap.ExprString, snap.ExprHash)
	}
	quota := 0
	tieredOk, tieredQuota, tieredResult := TryTieredSettle(relayInfo, BuildTieredTokenParams(usage, false, tieredUsedVars))
	if tieredOk {
		quota = tieredQuota
	}
	fixedPriceBilling := tieredOk && isFixedPriceSettlement(relayInfo, tieredResult)

	useTimeSeconds := time.Now().Unix() - relayInfo.StartTime.Unix()
	tokenName := ctx.GetString("token_name")
	billingModelName := relayInfo.GetBillingModelName()

	var logContent []*common.Message
	// record all the consume log even if quota is 0
	if usage.TotalTokens == 0 && !fixedPriceBilling {
		// in this case, must be some error happened
		// we cannot just return, because we may have to return the pre-consumed quota
		quota = 0
		logContent = append(logContent, common.NewMessage("Possibly an upstream timeout"))
		logger.LogError(ctx, common.LogText("total tokens is 0, cannot consume quota, userId %d, channelId %d, tokenId %d, model %s， pre-consumed quota %d",
			relayInfo.UserId, relayInfo.ChannelId, relayInfo.TokenId, billingModelName, relayInfo.FinalPreConsumedQuota))
	} else if walletReservation(relayInfo) == nil {
		model.UpdateUserUsedQuotaAndRequestCount(relayInfo.UserId, quota)
		model.UpdateChannelUsedQuota(relayInfo.ChannelId, quota)
	}

	if err := settleBilling(ctx, relayInfo, quota, usage.TotalTokens != 0 || fixedPriceBilling); err != nil {
		logger.LogError(ctx, common.LogText("error settling billing: %s", err.Error()))
		if walletReservation(relayInfo) != nil {
			return
		}
	}

	logContent = append(logContent, extraContent...)
	other := GenerateAudioOtherInfo(ctx, relayInfo, usage)
	if tieredOk {
		InjectTieredBillingInfo(other, relayInfo, tieredResult)
	}
	attachQuotaSaturation(ctx, relayInfo, other)
	model.RecordConsumeLog(ctx, relayInfo.UserId, model.RecordConsumeLogParams{Wallet: walletReservation(relayInfo),
		ChannelId:        relayInfo.ChannelId,
		PromptTokens:     usage.PromptTokens,
		CompletionTokens: usage.CompletionTokens,
		ModelName:        billingModelName,
		TokenName:        tokenName,
		Quota:            quota,
		Content:          logContent,
		TokenId:          relayInfo.TokenId,
		UseTimeSeconds:   int(useTimeSeconds),
		IsStream:         relayInfo.IsStream,
		Group:            relayInfo.UsingGroup,
		Other:            other,
	})
	relayInfo.PerformanceOutputTokens = int64(usage.CompletionTokens)
}

func PreConsumeTokenQuota(relayInfo *relaycommon.RelayInfo, quota int) error {
	if quota < 0 {
		return errors.New("quota cannot be negative")
	}
	if relayInfo.IsPlayground {
		return nil
	}
	// Check and deduct quota atomically so concurrent requests cannot both pass the same balance check.
	reserved, err := model.TryReserveTokenQuota(relayInfo.TokenId, relayInfo.TokenKey, quota, relayInfo.TokenUnlimited)
	if err != nil {
		return err
	}
	if !reserved {
		remainQuota := 0
		if token, tokenErr := model.GetTokenByKey(relayInfo.TokenKey, false); tokenErr == nil && token != nil {
			remainQuota = token.RemainQuota
		}
		return fmt.Errorf("token quota is not enough, token remain quota: %s, need quota: %s", logger.FormatQuota(remainQuota), logger.FormatQuota(quota))
	}
	return nil
}

type postConsumeQuotaResult struct {
	FundingApplied bool
	TokenApplied   bool
}

func PostConsumeQuota(relayInfo *relaycommon.RelayInfo, quota int, preConsumedQuota int, sendEmail bool) error {
	_, err := postConsumeQuotaWithResult(relayInfo, quota, preConsumedQuota, sendEmail)
	return err
}

func postConsumeQuotaWithResult(relayInfo *relaycommon.RelayInfo, quota int, preConsumedQuota int, sendEmail bool) (result postConsumeQuotaResult, err error) {

	// 1) Consume from wallet quota OR subscription item
	if relayInfo != nil && relayInfo.BillingSource == BillingSourceSubscription {
		if relayInfo.SubscriptionId == 0 {
			return result, errors.New("subscription id is missing")
		}
		delta := int64(quota)
		if delta != 0 {
			walletCharged, err := model.PostConsumeUserSubscriptionDelta(relayInfo.SubscriptionId, relayInfo.SubscriptionQuotaPeriod, delta)
			if err != nil {
				return result, err
			}
			relayInfo.SubscriptionPostDelta += delta
			relayInfo.SubscriptionWalletOverflow += walletCharged
		}
	} else {
		// Wallet
		if quota > 0 {
			err = model.DecreaseUserQuota(relayInfo.UserId, quota, false)
		} else {
			err = model.IncreaseUserQuota(relayInfo.UserId, -quota, false)
		}
		if err != nil {
			return result, err
		}
	}
	result.FundingApplied = true

	if !relayInfo.IsPlayground {
		if quota > 0 {
			err = model.DecreaseTokenQuota(relayInfo.TokenId, relayInfo.TokenKey, quota)
		} else {
			err = model.IncreaseTokenQuota(relayInfo.TokenId, relayInfo.TokenKey, -quota)
		}
		if err != nil {
			return result, err
		}
		result.TokenApplied = true
	}

	if sendEmail {
		if (quota + preConsumedQuota) != 0 {
			checkAndSendQuotaNotify(relayInfo, quota, preConsumedQuota)
		}
	}

	return result, nil
}

// checkAndSendQuotaNotify sends a low-balance reminder when this charge took
// the wallet across the threshold. The check runs on the caller's goroutine,
// with the settings in force when the charge settles, and only a due reminder
// is sent in the background. Checked in the background, the site's reminder
// settings would be read after the charge returned, and every charge would
// start a goroutine for a reminder that is rarely due.
func checkAndSendQuotaNotify(relayInfo *relaycommon.RelayInfo, quota int, preConsumedQuota int) {
	userId, userEmail, userSetting := relayInfo.UserId, relayInfo.UserEmail, relayInfo.UserSetting
	// UserQuota is the balance before this request; quota plus
	// preConsumedQuota is what the request finally cost.
	balanceAfter := relayInfo.UserQuota - (quota + preConsumedQuota)
	if !quotaReminderDue(userSetting, int64(relayInfo.UserQuota), int64(balanceAfter)) {
		return
	}
	gopool.Go(func() {
		lang := userSetting.Language
		prompt := i18n.Translate(lang, i18n.MsgNotifyQuotaLowTitle)
		content, values := quotaNotifyContent(lang, prompt, logger.FormatQuota(balanceAfter))
		err := NotifyUser(userId, userEmail, userSetting, dto.NewNotify(dto.NotifyTypeQuotaExceed, prompt, content, values))
		if err != nil {
			common.SysError(common.LogText("failed to send quota notify to user %d: %s", userId, err.Error()))
		}
	})
}

// checkAndSendSubscriptionQuotaNotify does the same for a subscription
// balance.
func checkAndSendSubscriptionQuotaNotify(relayInfo *relaycommon.RelayInfo) {
	if relayInfo == nil {
		return
	}
	if relayInfo.SubscriptionId == 0 || relayInfo.SubscriptionAmountTotal <= 0 {
		return
	}

	userId, userEmail, userSetting := relayInfo.UserId, relayInfo.UserEmail, relayInfo.UserSetting
	usedBefore := relayInfo.SubscriptionAmountUsedAfterPreConsume - relayInfo.SubscriptionPreConsumed
	usedAfter := relayInfo.SubscriptionAmountUsedAfterPreConsume + relayInfo.SubscriptionPostDelta
	remaining := relayInfo.SubscriptionAmountTotal - usedAfter
	if !quotaReminderDue(userSetting, relayInfo.SubscriptionAmountTotal-usedBefore, remaining) {
		return
	}

	gopool.Go(func() {
		lang := userSetting.Language
		prompt := i18n.Translate(lang, i18n.MsgNotifySubscriptionQuotaLowTitle)
		// Settlement may record overuse past the plan total; report that as nothing left.
		content, values := quotaNotifyContent(lang, prompt, logger.FormatQuota(int(max(remaining, 0))))
		if err := NotifyUser(userId, userEmail, userSetting, dto.NewNotify(dto.NotifyTypeQuotaExceed, prompt, content, values)); err != nil {
			common.SysError(common.LogText("failed to send subscription quota notify to user %d: %s", userId, err.Error()))
		}
	})
}

// quotaReminderDue reports whether a charge that moved a balance (wallet or
// subscription) from before to after earns a low-balance reminder. The site
// and the user must both have reminders on, and the charge must cross the
// user's threshold, or the site default when the user set none. A balance
// already below the threshold earns nothing more until a top-up lifts it back
// above, so a user gets one reminder per drop.
func quotaReminderDue(userSetting dto.UserSetting, before int64, after int64) bool {
	if !common.QuotaRemindEnabled {
		return false
	}
	if userSetting.QuotaWarningEnabled != nil && !*userSetting.QuotaWarningEnabled {
		return false
	}
	threshold := float64(common.QuotaRemindThreshold)
	if userSetting.QuotaWarningThreshold != 0 {
		threshold = userSetting.QuotaWarningThreshold
	}
	return float64(before) >= threshold && float64(after) < threshold
}

// quotaNotifyContent renders a low-quota notice in the user's saved language
// as HTML with the top-up link. values stay in the notify payload for webhook
// receivers.
func quotaNotifyContent(lang string, prompt string, remaining string) (string, []any) {
	topUpLink := PaymentReturnURL("/wallet")
	return i18n.Translate(lang, i18n.MsgNotifyQuotaLowEmail, map[string]any{"Prompt": prompt, "Quota": remaining, "Link": topUpLink}), []any{prompt, remaining, topUpLink, topUpLink}
}

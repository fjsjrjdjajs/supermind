package controller

import (
	"crypto/subtle"
	"net"

	"github.com/SuperMind/supermind/common"
	"github.com/SuperMind/supermind/constant"
	"github.com/SuperMind/supermind/model"
	"github.com/SuperMind/supermind/relaykit/types"
	"github.com/SuperMind/supermind/setting/operation_setting"
	"github.com/gin-gonic/gin"
)

// Read committed counters only for the same key and owner as the request.
func billingToken(c *gin.Context) (*model.Token, error) {
	token, err := model.GetTokenByIds(c.GetInt("token_id"), c.GetInt("id"))
	if err != nil {
		return nil, err
	}
	if token.Status == common.TokenStatusDisabled || subtle.ConstantTimeCompare([]byte(token.Key), []byte(c.GetString("token_key"))) != 1 {
		return nil, model.ErrTokenInvalid
	}
	if limits := token.GetIpLimits(); len(limits) > 0 {
		ip := net.ParseIP(c.ClientIP())
		if ip == nil || !common.IsIpInCIDRList(ip, limits) {
			return nil, model.ErrTokenInvalid
		}
	}
	// A change since authentication may only narrow access.
	token.AllowUserQuotaQuery = token.AllowUserQuotaQuery && common.GetContextKeyBool(c, constant.ContextKeyTokenShowsBalance)
	return token, nil
}

// showsAccountBalance reports whether the billing endpoints answer a key with
// its owner's balance rather than its own limit. With per-key stats turned
// off, the balance still goes only to a key whose owner allowed it ("Show
// account balance through this key"), as GET /api/usage/token does.
func showsAccountBalance(token *model.Token) bool {
	return !common.DisplayTokenStatEnabled && token.AllowUserQuotaQuery
}

func GetSubscription(c *gin.Context) {
	var remainQuota int
	var usedQuota int
	var expiredTime int64
	var keyLimit *model.Token
	token, err := billingToken(c)
	if err == nil {
		if showsAccountBalance(token) {
			remainQuota, usedQuota, err = model.GetUserQuotaSnapshot(token.UserId)
		} else {
			keyLimit = token
			expiredTime = token.ExpiredTime
			remainQuota = token.RemainQuota
			usedQuota = token.UsedQuota
		}
	}
	if expiredTime <= 0 {
		expiredTime = 0
	}
	if err != nil {
		openAIError := types.OpenAIError{
			Message: err.Error(),
			Type:    "upstream_error",
		}
		c.JSON(200, gin.H{
			"error": openAIError,
		})
		return
	}
	quota := remainQuota + usedQuota
	amount := float64(quota)
	// The OpenAI-compatible *_USD fields report the quota in the site's display units.
	// Interpret the value according to the configured display type:
	// - USD: divide by QuotaPerUnit.
	// - TOKENS: use the token count directly.
	switch operation_setting.GetQuotaDisplayType() {
	case operation_setting.QuotaDisplayTypeTokens:
		// Keep the token count.
	default:
		amount = amount / common.QuotaPerUnit
	}
	if keyLimit != nil && keyLimit.UnlimitedQuota {
		amount = 100000000
	}
	subscription := OpenAISubscriptionResponse{
		Object:             "billing_subscription",
		HasPaymentMethod:   true,
		SoftLimitUSD:       amount,
		HardLimitUSD:       amount,
		SystemHardLimitUSD: amount,
		AccessUntil:        expiredTime,
	}
	c.JSON(200, subscription)
}

func GetUsage(c *gin.Context) {
	var quota int
	token, err := billingToken(c)
	if err == nil {
		if showsAccountBalance(token) {
			_, quota, err = model.GetUserQuotaSnapshot(token.UserId)
		} else {
			quota = token.UsedQuota
		}
	}
	if err != nil {
		openAIError := types.OpenAIError{
			Message: err.Error(),
			Type:    "supermind_error",
		}
		c.JSON(200, gin.H{
			"error": openAIError,
		})
		return
	}
	amount := float64(quota)
	switch operation_setting.GetQuotaDisplayType() {
	case operation_setting.QuotaDisplayTypeTokens:
		// Keep the token count.
	default:
		amount = amount / common.QuotaPerUnit
	}
	usage := OpenAIUsageResponse{
		Object:     "list",
		TotalUsage: amount * 100,
	}
	c.JSON(200, usage)
}

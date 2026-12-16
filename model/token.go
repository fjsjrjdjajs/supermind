package model

import (
	"crypto/subtle"
	"errors"
	"fmt"
	"strings"

	"github.com/SuperMind/supermind/common"
	"github.com/SuperMind/supermind/setting/operation_setting"
	"gorm.io/gorm"
	"gorm.io/gorm/logger"
)

type Token struct {
	Id                 int            `json:"id"`
	UserId             int            `json:"user_id" gorm:"index"`
	Key                string         `json:"key" gorm:"type:varchar(128);uniqueIndex"`
	Status             int            `json:"status" gorm:"default:1"`
	Name               string         `json:"name" gorm:"index" `
	CreatedTime        int64          `json:"created_time" gorm:"bigint"`
	AccessedTime       int64          `json:"accessed_time" gorm:"bigint"`
	ExpiredTime        int64          `json:"expired_time" gorm:"bigint;default:-1"` // -1 means never expired
	RemainQuota        int            `json:"remain_quota" gorm:"default:0"`
	UnlimitedQuota     bool           `json:"unlimited_quota"`
	ModelLimitsEnabled bool           `json:"model_limits_enabled"`
	ModelLimits        string         `json:"model_limits" gorm:"type:text"`
	AllowIps           *string        `json:"allow_ips" gorm:"default:''"`
	UsedQuota          int            `json:"used_quota" gorm:"default:0"` // used quota
	Group              string         `json:"group" gorm:"default:''"`
	CrossGroupRetry    bool           `json:"cross_group_retry"` // Retry across groups; applies only to the auto group.
	AutoGroups         string         `json:"-" gorm:"type:text"`
	DeletedAt          gorm.DeletedAt `gorm:"index"`
	// Allow this token to query the owner's quota. Enabled for new tokens; existing tokens remain opted out after upgrade.
	AllowUserQuotaQuery bool   `json:"allow_user_quota_query"`
	CacheExpiresAt      int64  `json:"-" gorm:"-"`
	CacheMAC            string `json:"-" gorm:"-"`
}

func (token *Token) GetAutoGroups() ([]string, error) {
	if token.AutoGroups == "" {
		return nil, nil
	}
	var groups []string
	if err := common.UnmarshalJsonStr(token.AutoGroups, &groups); err != nil {
		return nil, err
	}
	return groups, nil
}

func (token *Token) SetAutoGroups(groups []string) error {
	if len(groups) == 0 {
		token.AutoGroups = ""
		return nil
	}
	data, err := common.Marshal(groups)
	if err != nil {
		return err
	}
	token.AutoGroups = string(data)
	return nil
}

func (token *Token) Clean() {
	token.Key = ""
}

func MaskTokenKey(key string) string {
	if key == "" {
		return ""
	}
	if len(key) <= 4 {
		return strings.Repeat("*", len(key))
	}
	if len(key) <= 8 {
		return key[:2] + "****" + key[len(key)-2:]
	}
	return key[:4] + "**********" + key[len(key)-4:]
}

func (token *Token) GetFullKey() string {
	return token.Key
}

func (token *Token) GetMaskedKey() string {
	return MaskTokenKey(token.Key)
}

func (token *Token) GetIpLimits() []string {
	// delete empty spaces
	//split with \n
	ipLimits := make([]string, 0)
	if token.AllowIps == nil {
		return ipLimits
	}
	cleanIps := strings.ReplaceAll(*token.AllowIps, " ", "")
	if cleanIps == "" {
		return ipLimits
	}
	ips := strings.SplitSeq(cleanIps, "\n")
	for ip := range ips {
		ip = strings.TrimSpace(ip)
		ip = strings.ReplaceAll(ip, ",", "")
		if ip != "" {
			ipLimits = append(ipLimits, ip)
		}
	}
	return ipLimits
}

// GetAllUserTokens returns a page of the user's tokens, newest first, and the
// number of tokens that match. A status of 0 keeps every token; another status
// keeps the tokens that have it now (see whereTokenStatus).
func GetAllUserTokens(userId int, status int, startIdx int, num int) ([]*Token, int64, error) {
	query := whereTokenStatus(DB.Model(&Token{}).Where("user_id = ?", userId), status, common.GetTimestamp())
	var total int64
	if err := query.Count(&total).Error; err != nil {
		return nil, 0, err
	}
	var tokens []*Token
	err := query.Order("id desc").Limit(num).Offset(startIdx).Find(&tokens).Error
	return tokens, total, err
}

// IsTokenStatus reports whether status names a token status.
func IsTokenStatus(status int) bool {
	switch status {
	case common.TokenStatusEnabled, common.TokenStatusDisabled, common.TokenStatusExpired, common.TokenStatusExhausted:
		return true
	}
	return false
}

// whereTokenStatus applies expiry before quota, just like ValidateUserToken.
// An enabled token can be expired or temporarily out of quota. Include
// legacy stored statuses as well. A status of 0 keeps every token.
func whereTokenStatus(query *gorm.DB, status int, now int64) *gorm.DB {
	const notExpired = "(expired_time = -1 OR expired_time >= ?)"
	const hasQuota = "(unlimited_quota = ? OR remain_quota > 0)"
	switch status {
	case common.TokenStatusEnabled:
		return query.Where("status = ? AND "+notExpired+" AND "+hasQuota, common.TokenStatusEnabled, now, true)
	case common.TokenStatusExpired:
		return query.Where("(status = ? OR (status = ? AND expired_time <> -1 AND expired_time < ?))",
			common.TokenStatusExpired, common.TokenStatusEnabled, now)
	case common.TokenStatusExhausted:
		return query.Where("(status = ? OR (status = ? AND "+notExpired+" AND unlimited_quota = ? AND remain_quota <= 0))",
			common.TokenStatusExhausted, common.TokenStatusEnabled, now, false)
	case 0:
		return query
	}
	return query.Where("status = ?", status)
}

// sanitizeLikePattern validates and escapes a user-supplied LIKE search pattern.
// Rules:
//  1. Escape ! and _ using ! as the ESCAPE character across MySQL, PostgreSQL, and SQLite.
//  2. Reject consecutive % wildcards.
//  3. Allow at most two % wildcards.
//  4. Patterns with a wildcard must contain at least two bytes after removing the wildcards.
//  5. Without a wildcard, match the entire value exactly.
func sanitizeLikePattern(input string) (string, error) {
	// Escape ! itself before escaping _. Using ! instead of a backslash avoids
	// MySQL's string-literal backslash escaping.
	input = strings.ReplaceAll(input, "!", "!!")
	input = strings.ReplaceAll(input, `_`, `!_`)

	if err := validateLikePattern(input); err != nil {
		return "", err
	}

	// With no wildcards, the pattern matches the entire value exactly.
	return input, nil
}

func validateLikePattern(input string) error {
	// Reject consecutive wildcards.
	if strings.Contains(input, "%%") {
		return common.NewMessage("The search pattern cannot contain consecutive % wildcards")
	}

	// Allow at most two wildcards.
	count := strings.Count(input, "%")
	if count > 2 {
		return common.NewMessage("The search pattern can contain at most 2 % wildcards")
	}

	// Require at least two bytes of non-wildcard text for a fuzzy search.
	if count > 0 {
		stripped := strings.ReplaceAll(input, "%", "")
		if len(stripped) < 2 {
			return common.NewMessage("Fuzzy search keywords must be at least 2 characters long")
		}
	}

	return nil
}

const searchHardLimit = 100

func SearchUserTokens(userId int, keyword string, token string, status int, offset int, limit int) (tokens []*Token, total int64, err error) {
	// Enforce the limit in the model layer.
	if limit <= 0 || limit > searchHardLimit {
		limit = searchHardLimit
	}
	if offset < 0 {
		offset = 0
	}

	if token != "" {
		token = strings.TrimPrefix(token, "sk-")
	}

	// Users above the token limit can use exact searches only.
	maxTokens := operation_setting.GetMaxUserTokens()
	hasFuzzy := strings.Contains(keyword, "%") || strings.Contains(token, "%")
	if hasFuzzy {
		count, err := CountUserTokens(userId)
		if err != nil {
			common.SysLog(common.LogText("failed to count user tokens: %s", err.Error()))
			return nil, 0, common.NewMessage("Failed to get the token count")
		}
		if int(count) > maxTokens {
			return nil, 0, common.NewMessage("Token count exceeds the limit. Only exact search is allowed, do not use the % wildcard")
		}
	}

	baseQuery := whereTokenStatus(DB.Model(&Token{}).Where("user_id = ?", userId), status, common.GetTimestamp())

	// Add a LIKE condition only for nonempty fields.
	if keyword != "" {
		keywordPattern, err := sanitizeLikePattern(keyword)
		if err != nil {
			return nil, 0, err
		}
		baseQuery = baseQuery.Where("name LIKE ? ESCAPE '!'", keywordPattern)
	}
	if token != "" {
		tokenPattern, err := sanitizeLikePattern(token)
		if err != nil {
			return nil, 0, err
		}
		// Debug SQL tracing can interpolate a full key in both SELECTs.
		baseQuery = baseQuery.Session(&gorm.Session{Logger: logger.Discard}).Where(commonKeyCol+" LIKE ? ESCAPE '!'", tokenPattern)
	}

	// Count matches for pagination, bounded by maxTokens to avoid counting the whole table.
	err = baseQuery.Limit(maxTokens).Count(&total).Error
	if err != nil {
		common.SysError(common.LogText("failed to count search tokens"))
		return nil, 0, common.NewMessage("Failed to search tokens")
	}

	// Fetch the requested page.
	err = baseQuery.Order("id desc").Offset(offset).Limit(limit).Find(&tokens).Error
	if err != nil {
		common.SysError(common.LogText("failed to search tokens"))
		return nil, 0, common.NewMessage("Failed to search tokens")
	}
	return tokens, total, nil
}

func ValidateUserToken(key string) (token *Token, err error) {
	if key == "" {
		return nil, ErrTokenNotProvided
	}
	token, err = GetTokenByKey(key, false)
	if err == nil {
		if token.Status == common.TokenStatusExhausted ||
			token.Status == common.TokenStatusExpired ||
			token.Status != common.TokenStatusEnabled {
			return token, ErrTokenInvalid
		}
		if token.ExpiredTime != -1 && token.ExpiredTime < common.GetTimestamp() {
			if !common.RedisEnabled {
				token.Status = common.TokenStatusExpired
				err := token.SelectUpdate()
				if err != nil {
					common.SysLog(common.LogText("failed to update token status%s", err.Error()))
				}
			}
			return token, ErrTokenInvalid
		}
		if !token.UnlimitedQuota && token.RemainQuota <= 0 {
			// An in-flight request may have reserved the last unit. Persisting
			// exhaustion here would keep the key blocked even after a refund.
			return token, ErrTokenInvalid
		}
		return token, nil
	}
	common.SysLog(common.LogText("ValidateUserToken: failed to get token: %s", err.Error()))
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, ErrTokenInvalid
	}
	return nil, fmt.Errorf("%w: %v", ErrDatabase, err)
}

// GetTokenQuotaSnapshot checks the current spending limit without loading the
// credential or refreshing cached counters.
func GetTokenQuotaSnapshot(id, userID int) (remaining int, unlimited bool, err error) {
	var token Token
	err = DB.Select("remain_quota", "unlimited_quota").Where("id = ? AND user_id = ?", id, userID).Take(&token).Error
	return token.RemainQuota, token.UnlimitedQuota, err
}

func GetTokenByIds(id int, userId int) (*Token, error) {
	if id == 0 || userId == 0 {
		return nil, common.NewMessage("Token ID or user ID is empty")
	}
	token := Token{Id: id, UserId: userId}
	err := DB.First(&token, "id = ? and user_id = ?", id, userId).Error
	return &token, err
}

func GetTokenById(id int) (*Token, error) {
	if id == 0 {
		return nil, errors.New("token id is empty")
	}
	token := Token{Id: id}
	err := DB.First(&token, "id = ?", id).Error
	return &token, err
}

func GetTokenByKey(key string, fromDB bool) (token *Token, err error) {
	if !fromDB && common.RedisEnabled {
		// Try Redis first
		token, err := cacheGetTokenByKey(key)
		if err == nil {
			if token.UnlimitedQuota || token.RemainQuota > 0 || token.Status != common.TokenStatusEnabled ||
				(token.ExpiredTime != -1 && token.ExpiredTime < common.GetTimestamp()) {
				return token, nil
			}
			// A refund may have committed without clearing a cached zero.
			// Recheck the whole record without extending the stale hash's TTL.
			current, err := GetTokenByIds(token.Id, token.UserId)
			if err != nil {
				return nil, err
			}
			if subtle.ConstantTimeCompare([]byte(current.Key), []byte(key)) != 1 {
				return nil, gorm.ErrRecordNotFound
			}
			return current, nil
		}
		// Don't return error - fall through to DB
	}
	token = &Token{}
	if err = DB.Where(commonKeyCol+" = ?", key).First(token).Error; err != nil {
		return nil, err
	}
	if common.RedisEnabled {
		// Initialize or repair metadata from the database snapshot. The Lua script preserves live quota counters.
		// A failed initialization does not affect this read.
		if _, cacheErr := cacheInitToken(*token); cacheErr != nil {
			common.SysLog(common.LogText("failed to init token cache: %s", cacheErr.Error()))
		}
	}
	return token, nil
}

func (token *Token) Insert() error {
	var err = DB.Create(token).Error
	return err
}

// Update writes a complete token configuration, including status and quota.
func (token *Token) Update() error {
	return token.updateFields("status", "remain_quota", "unlimited_quota")
}

// UpdateSettings leaves status to UpdateStatus. A metadata edit must not
// overwrite a reservation, refund or quota change made since the form opened.
func (token *Token) UpdateSettings(preserveQuota bool) error {
	if preserveQuota {
		return token.updateFields()
	}
	return token.updateFields("remain_quota", "unlimited_quota")
}

func (token *Token) updateFields(extra ...string) error {
	// Evict the cache entry and set a fence before writing so readers cannot restore stale snapshots.
	if err := invalidateTokenCacheForMutation(token.Key); err != nil {
		return err
	}
	fields := []string{"name", "expired_time", "model_limits_enabled", "model_limits", "allow_ips",
		"group", "cross_group_retry", "auto_groups", "allow_user_quota_query"}
	return DB.Model(token).Select(append(fields, extra...)).Updates(token).Error
}

// UpdateStatus writes only the status. Other columns of token may be a stale snapshot: a request
// can reserve or refund remain_quota between the read and this write.
func (token *Token) UpdateStatus() error {
	if err := invalidateTokenCacheForMutation(token.Key); err != nil {
		return err
	}
	return DB.Model(token).Select("status").Updates(token).Error
}

func (token *Token) SelectUpdate() (err error) {
	if err := invalidateTokenCacheForMutation(token.Key); err != nil {
		return err
	}
	// This can update zero values
	return DB.Model(token).Select("accessed_time", "status").Updates(token).Error
}

func (token *Token) Delete() (err error) {
	if err := invalidateTokenCacheForMutation(token.Key); err != nil {
		return err
	}
	return DB.Delete(token).Error
}

func (token *Token) IsModelLimitsEnabled() bool {
	return token.ModelLimitsEnabled
}

func (token *Token) GetModelLimits() []string {
	if token.ModelLimits == "" {
		return []string{}
	}
	return strings.Split(token.ModelLimits, ",")
}

func (token *Token) GetModelLimitsMap() map[string]bool {
	limits := token.GetModelLimits()
	limitsMap := make(map[string]bool)
	for _, limit := range limits {
		limitsMap[limit] = true
	}
	return limitsMap
}

func IncreaseTokenQuota(tokenId int, key string, quota int) (err error) {
	if quota < 0 {
		return errors.New("quota cannot be negative")
	}
	return applyTokenQuotaDelta(tokenId, key, quota)
}

func applyTokenQuotaDelta(tokenId int, key string, delta int) error {
	if err := increaseTokenQuota(tokenId, delta); err != nil {
		return err
	}
	invalidateCommittedTokenQuota(key)
	return nil
}

func increaseTokenQuota(id int, quota int) error {
	result := DB.Model(&Token{}).Where("id = ?", id).Updates(
		map[string]any{
			"remain_quota":  gorm.Expr("remain_quota + ?", quota),
			"used_quota":    gorm.Expr("used_quota - ?", quota),
			"accessed_time": common.GetTimestamp(),
		},
	)
	return quotaUpdateError(result, quota != 0)
}

func DecreaseTokenQuota(id int, key string, quota int) (err error) {
	if quota < 0 {
		return errors.New("quota cannot be negative")
	}
	return applyTokenQuotaDelta(id, key, -quota)
}

// CountUserTokens returns total number of tokens for the given user, used for pagination
func CountUserTokens(userId int) (int64, error) {
	var total int64
	err := DB.Model(&Token{}).Where("user_id = ?", userId).Count(&total).Error
	return total, err
}

// BatchDeleteTokens deletes the specified user's tokens and returns the number deleted.
func BatchDeleteTokens(ids []int, userId int) (int, error) {
	if len(ids) == 0 {
		return 0, common.NewMessage("Token IDs cannot be empty")
	}

	tx := DB.Begin()

	var tokens []Token
	if err := tx.Where("user_id = ? AND id IN (?)", userId, ids).Find(&tokens).Error; err != nil {
		tx.Rollback()
		return 0, err
	}
	if err := invalidateTokensCache(tokens); err != nil {
		tx.Rollback()
		return 0, err
	}

	if err := tx.Where("user_id = ? AND id IN (?)", userId, ids).Delete(&Token{}).Error; err != nil {
		tx.Rollback()
		return 0, err
	}

	if err := tx.Commit().Error; err != nil {
		return 0, err
	}

	return len(tokens), nil
}

func GetTokenKeysByIds(ids []int, userId int) ([]Token, error) {
	var tokens []Token
	err := DB.Select("id", commonKeyCol).
		Where("user_id = ? AND id IN (?)", userId, ids).
		Find(&tokens).Error
	return tokens, err
}

// InvalidateUserTokensCache clears the user's cached tokens in Redis. Together with InvalidateUserCache,
// this blocks token access immediately when a user is disabled or deleted. The next request reloads the
// token and user status from the database.
func InvalidateUserTokensCache(userId int) error {
	if !common.RedisEnabled {
		return nil
	}
	if userId <= 0 {
		return errors.New("invalid user id")
	}
	var tokens []Token
	if err := DB.Unscoped().
		Select("id", commonKeyCol).
		Where("user_id = ?", userId).
		Find(&tokens).Error; err != nil {
		return err
	}
	return invalidateTokensCache(tokens)
}

func invalidateTokensCache(tokens []Token) error {
	if !common.RedisEnabled {
		return nil
	}
	var firstErr error
	for _, t := range tokens {
		if t.Key == "" {
			continue
		}
		if err := invalidateTokenCacheForMutation(t.Key); err != nil && firstErr == nil {
			firstErr = err
		}
	}
	return firstErr
}

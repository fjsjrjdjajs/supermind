package model

import (
	"context"
	"errors"
	"maps"
	"slices"
	"sync"
	"time"

	"github.com/SuperMind/supermind/common"
	"github.com/go-redis/redis/v8"
	"gorm.io/gorm"
)

// MySQL may count changed rather than matched rows; a no-op need not change a row.
func quotaUpdateError(result *gorm.DB, nonzeroDelta bool) error {
	if result.Error == nil && nonzeroDelta && result.RowsAffected == 0 {
		return gorm.ErrRecordNotFound
	}
	return result.Error
}

// Invalidate instead of applying a delta: a concurrent cache fill may already
// include this commit. Cache errors must never prompt a second SQL adjustment.
func invalidateCommittedUserQuota(id int) {
	if err := invalidateUserCache(id); err != nil {
		retryQuotaInvalidation(getUserCacheKey(id), userCacheTTLSeconds())
		common.SysLog(common.LogText("failed to invalidate committed user quota cache: %s", err.Error()))
	}
}

func invalidateCommittedTokenQuota(key string) {
	if common.RedisEnabled && key != "" {
		cacheKey := getTokenCacheKey(key)
		if err := common.RedisDelKey(cacheKey); err != nil {
			retryQuotaInvalidation(cacheKey, tokenCacheTTLSeconds())
			common.SysLog(common.LogText("failed to invalidate committed token quota cache: %s", err.Error()))
		}
	}
}

type quotaCacheTarget struct {
	client *redis.Client
	key    string
}

var quotaRetries = struct {
	sync.Mutex
	pending map[quotaCacheTarget]time.Time
	running bool
}{pending: make(map[quotaCacheTarget]time.Time)}

// Retry only cache names, never tokens or balance deltas. Retries are
// best effort, bounded by both backlog size and the configured cache TTL.
func retryQuotaInvalidation(cacheKey string, ttl int) {
	target := quotaCacheTarget{common.RDB, cacheKey}
	quotaRetries.Lock()
	defer quotaRetries.Unlock()
	if _, exists := quotaRetries.pending[target]; !exists && len(quotaRetries.pending) >= 4096 {
		return
	}
	quotaRetries.pending[target] = time.Now().Add(time.Duration(ttl) * time.Second)
	if !quotaRetries.running {
		quotaRetries.running = true
		go drainQuotaInvalidations()
	}
}

func drainQuotaInvalidations() {
	for {
		time.Sleep(500 * time.Millisecond)
		batches := make(map[*redis.Client][]string)
		quotaRetries.Lock()
		deadlines := maps.Clone(quotaRetries.pending)
		now := time.Now()
		for target, expires := range quotaRetries.pending {
			if !now.Before(expires) {
				delete(quotaRetries.pending, target)
				continue
			}
			batches[target.client] = append(batches[target.client], target.key)
		}
		if len(batches) == 0 {
			quotaRetries.running = false
			quotaRetries.Unlock()
			return
		}
		quotaRetries.Unlock()

		ctx, cancel := context.WithTimeout(context.Background(), time.Second)
		for client, keys := range batches {
			for batch := range slices.Chunk(keys, 128) {
				if ctx.Err() != nil {
					break
				}
				commands, _ := client.Pipelined(ctx, func(pipe redis.Pipeliner) error {
					for _, key := range batch {
						pipe.Del(ctx, key)
					}
					return nil
				})
				quotaRetries.Lock()
				for i, command := range commands {
					if command.Err() != nil {
						continue
					}
					target := quotaCacheTarget{client, batch[i]}
					// A later failure may have queued the same key during DEL.
					if quotaRetries.pending[target].Equal(deadlines[target]) {
						delete(quotaRetries.pending, target)
					}
				}
				quotaRetries.Unlock()
			}
		}
		cancel()
	}
}

// A failed predicate on an existing row means insufficient funds. Distinguish
// that from a deleted account/token without reading the balance before writing.
func quotaReservationError(result *gorm.DB, model any, id int) error {
	if result.Error != nil || result.RowsAffected != 0 {
		return result.Error
	}
	return DB.Model(model).Where("id = ?", id).Select("id").Take(&id).Error
}

// TryReserveUserQuota atomically checks and deducts a user's wallet quota.
func TryReserveUserQuota(id int, quota int) (bool, error) {
	if quota < 0 {
		return false, errors.New("quota cannot be negative")
	}
	if quota == 0 {
		return true, nil
	}
	result := DB.Model(&User{}).
		Where("id = ? AND quota >= ?", id, quota).
		Update("quota", gorm.Expr("quota - ?", quota))
	if result.Error != nil || result.RowsAffected != 1 {
		return false, quotaReservationError(result, &User{}, id)
	}
	invalidateCommittedUserQuota(id)
	return true, nil
}

// TryReserveTokenQuota atomically checks and deducts a token quota. Unlimited
// tokens skip the balance check but still update remain/used accounting.
func TryReserveTokenQuota(id int, key string, quota int, unlimited bool) (bool, error) {
	if quota < 0 {
		return false, errors.New("quota cannot be negative")
	}
	if quota == 0 {
		return true, nil
	}
	if unlimited {
		err := DecreaseTokenQuota(id, key, quota)
		return err == nil, err
	}
	result := DB.Model(&Token{}).
		Where("id = ? AND remain_quota >= ?", id, quota).
		Updates(map[string]any{
			"remain_quota":  gorm.Expr("remain_quota - ?", quota),
			"used_quota":    gorm.Expr("used_quota + ?", quota),
			"accessed_time": common.GetTimestamp(),
		})
	if result.Error != nil || result.RowsAffected != 1 {
		return false, quotaReservationError(result, &Token{}, id)
	}
	invalidateCommittedTokenQuota(key)
	return true, nil
}

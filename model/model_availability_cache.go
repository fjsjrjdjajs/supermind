package model

import (
	"context"
	"errors"
	"strconv"
	"sync"
	"time"

	"github.com/SuperMind/supermind/common"
	"github.com/SuperMind/supermind/setting/model_setting"
	"github.com/go-redis/redis/v8"
	"github.com/samber/hot"
)

// Immutable once published. Keep the start of each check at full precision,
// even if two tests finish out of order within the same second.
type catalogObservation struct {
	State     string
	StartedAt int64
}

type catalogSnapshot struct {
	EditedAt    int64
	PassThrough bool
	Checks      map[string]catalogObservation
}

var (
	localCatalogChecks = hot.NewHotCache[int, catalogSnapshot](hot.LRU, 1024).WithTTL(catalogFreshness).Build()
	catalogWriteLock   sync.Mutex
)

func catalogChecksKey(channelID int) string {
	return "catalog:checks:v1:" + strconv.Itoa(channelID)
}

func (snapshot catalogSnapshot) merge(checks map[string]string, started time.Time) (catalogSnapshot, bool) {
	at := started.UnixNano()
	if at <= snapshot.EditedAt {
		return snapshot, false
	}
	next := catalogSnapshot{
		EditedAt:    snapshot.EditedAt,
		PassThrough: model_setting.GetGlobalSettings().PassThroughRequestEnabled,
		Checks:      make(map[string]catalogObservation, len(snapshot.Checks)),
	}
	cutoff := time.Now().Add(-catalogFreshness).UnixNano()
	for field, check := range snapshot.Checks {
		if check.StartedAt > cutoff && snapshot.PassThrough == next.PassThrough {
			next.Checks[field] = check
		}
	}
	changed := false
	for field, state := range checks {
		if next.Checks[field].StartedAt <= at {
			next.Checks[field] = catalogObservation{State: state, StartedAt: at}
			changed = true
		}
	}
	return next, changed
}

func storeCatalogChecks(id int, checks map[string]string, started time.Time) {
	if len(checks) == 0 || time.Since(started) >= catalogFreshness || started.After(time.Now().Add(5*time.Second)) {
		return
	}
	if !common.RedisEnabled || common.RDB == nil {
		catalogWriteLock.Lock()
		defer catalogWriteLock.Unlock()
		previous, _, _ := localCatalogChecks.Get(id)
		if snapshot, changed := previous.merge(checks, started); changed {
			localCatalogChecks.Set(id, snapshot)
		}
		return
	}

	// A different worker may edit the channel or publish a test while a
	// provider list is in flight. Drop superseded results on every retry.
	key := catalogChecksKey(id)
	ctx, cancel := context.WithTimeout(context.Background(), time.Second)
	defer cancel()
	for range 3 {
		err := common.RDB.Watch(ctx, func(tx *redis.Tx) error {
			var previous catalogSnapshot
			raw, err := tx.Get(ctx, key).Result()
			if err != nil && !errors.Is(err, redis.Nil) {
				return err
			}
			if raw != "" {
				if err := common.UnmarshalJsonStr(raw, &previous); err != nil {
					return err
				}
			}
			next, changed := previous.merge(checks, started)
			if !changed {
				return nil
			}
			data, err := common.Marshal(next)
			if err != nil {
				return err
			}
			_, err = tx.TxPipelined(ctx, func(pipe redis.Pipeliner) error {
				pipe.Set(ctx, key, data, catalogFreshness)
				return nil
			})
			return err
		}, key)
		if !errors.Is(err, redis.TxFailedErr) {
			return
		}
	}
}

func clearCatalogChecks(ids []int) {
	// Keep a fence against results from the previous configuration, even
	// when the edit took place before the first check finished.
	empty := catalogSnapshot{EditedAt: time.Now().UnixNano()}
	if !common.RedisEnabled || common.RDB == nil {
		catalogWriteLock.Lock()
		defer catalogWriteLock.Unlock()
		for _, id := range ids {
			localCatalogChecks.Set(id, empty)
		}
		return
	}
	data, err := common.Marshal(empty)
	if err != nil {
		return
	}
	ctx, cancel := context.WithTimeout(context.Background(), time.Second)
	defer cancel()
	_, _ = common.RDB.Pipelined(ctx, func(pipe redis.Pipeliner) error {
		for _, id := range ids {
			pipe.Set(ctx, catalogChecksKey(id), data, catalogFreshness)
		}
		return nil
	})
}

func loadCatalogChecks(ctx context.Context, selected map[int]catalogSnapshot) {
	if len(selected) == 0 {
		return
	}
	if !common.RedisEnabled || common.RDB == nil {
		for id := range selected {
			snapshot, _, _ := localCatalogChecks.Get(id)
			selected[id] = snapshot
		}
		return
	}
	// A single batched read for the channels visible to this viewer. A cache
	// outage still lets the catalog show its configured routes.
	ids := make([]int, 0, len(selected))
	keys := make([]string, 0, len(selected))
	for id := range selected {
		ids = append(ids, id)
		keys = append(keys, catalogChecksKey(id))
	}
	ctx, cancel := context.WithTimeout(ctx, time.Second)
	defer cancel()
	values, err := common.RDB.MGet(ctx, keys...).Result()
	if err != nil {
		return
	}
	for i, v := range values {
		var snapshot catalogSnapshot
		if raw, ok := v.(string); ok && common.UnmarshalJsonStr(raw, &snapshot) == nil {
			selected[ids[i]] = snapshot
		}
	}
}

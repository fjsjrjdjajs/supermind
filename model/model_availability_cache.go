package model

import (
	"context"
	"errors"
	"maps"
	"slices"
	"strconv"
	"time"

	"github.com/SuperMind/supermind/common"
	"github.com/SuperMind/supermind/setting/model_setting"
	"github.com/go-redis/redis/v8"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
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

// ChannelCatalogSnapshot keeps the most recent observations between scheduled
// checks when no shared Redis cache is configured. Only public model names,
// states and timestamps are stored, never credentials or raw provider replies.
type ChannelCatalogSnapshot struct {
	ChannelID int    `gorm:"primaryKey;autoIncrement:false"`
	Payload   string `gorm:"not null" json:"-"`
	ExpiresAt int64  `gorm:"index;not null"`
}

// DeleteExpiredCatalogChecks removes unused snapshots even when scheduled
// provider discovery is off. Readers also enforce each observation's own TTL.
func DeleteExpiredCatalogChecks(ctx context.Context) error {
	return DB.WithContext(ctx).Where("expires_at <= ?", time.Now().Unix()).Delete(&ChannelCatalogSnapshot{}).Error
}

func catalogChecksKey(channelID int) string {
	return "catalog:checks:v1:" + strconv.Itoa(channelID)
}

// Ignore the whole entry if it is damaged. A partial decode could accept
// an old check, and rejecting the next write would delay recovery until TTL.
func decodeCatalogSnapshot(raw string) catalogSnapshot {
	var snapshot catalogSnapshot
	if raw == "" || common.UnmarshalJsonStr(raw, &snapshot) != nil {
		return catalogSnapshot{}
	}
	return snapshot
}

func (snapshot catalogSnapshot) merge(revision int64, checks map[string]string, started time.Time, passThrough bool) (catalogSnapshot, bool) {
	at := started.UnixNano()
	if at <= max(revision, snapshot.EditedAt) {
		return snapshot, false
	}
	next := catalogSnapshot{
		EditedAt:    revision,
		PassThrough: passThrough,
		Checks:      make(map[string]catalogObservation, len(snapshot.Checks)),
	}
	cutoff := time.Now().Add(-catalogFreshness).UnixNano()
	for field, check := range snapshot.Checks {
		if snapshot.EditedAt == revision && snapshot.PassThrough != passThrough && check.StartedAt > at {
			return snapshot, false
		}
		if snapshot.EditedAt == revision && check.StartedAt > cutoff && snapshot.PassThrough == next.PassThrough {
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

func storeCatalogChecks(id int, revision int64, checks map[string]string, started time.Time, passThrough bool) {
	if len(checks) == 0 || time.Since(started) >= catalogFreshness || started.After(time.Now().Add(5*time.Second)) {
		return
	}
	// Record exactly the mode used for the lookup. A setting change
	// during publication must not turn a mapped name into a direct match.
	if passThrough != model_setting.IsPassThroughRequestEnabled() {
		return
	}
	ctx, cancel := context.WithTimeout(context.Background(), time.Second)
	defer cancel()
	if !common.RedisEnabled || common.RDB == nil {
		if DB == nil {
			return
		}
		err := DB.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
			// Claim the row before reading. This also takes the write lock
			// on SQLite, where SELECT FOR UPDATE is unavailable.
			row := ChannelCatalogSnapshot{ChannelID: id}
			if err := tx.Clauses(clause.OnConflict{DoNothing: true}).Create(&row).Error; err != nil {
				return err
			}
			if err := lockForUpdate(tx).Take(&row).Error; err != nil {
				return err
			}
			var previous catalogSnapshot
			if row.ExpiresAt > time.Now().Unix() {
				previous = decodeCatalogSnapshot(row.Payload)
			}
			next, changed := previous.merge(revision, checks, started, passThrough)
			if !changed {
				return nil
			}
			data, err := common.Marshal(next)
			if err != nil {
				return err
			}
			row.Payload = string(data)
			row.ExpiresAt = time.Now().Add(catalogFreshness).Unix()
			return tx.Model(&row).Updates(&row).Error
		})
		if err != nil {
			common.SysLog(common.LogText("unable to store catalog check for channel %d: %v", id, err))
		}
		return
	}

	// A different worker may edit the channel or publish a test while a
	// provider list is in flight. Drop superseded results on every retry.
	key := catalogChecksKey(id)
	for range 3 {
		err := common.RDB.Watch(ctx, func(tx *redis.Tx) error {
			raw, err := tx.Get(ctx, key).Result()
			if err != nil && !errors.Is(err, redis.Nil) {
				return err
			}
			previous := decodeCatalogSnapshot(raw)
			next, changed := previous.merge(revision, checks, started, passThrough)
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
	if len(ids) == 0 || !common.RedisEnabled || common.RDB == nil {
		return
	}
	data, err := common.Marshal(catalogSnapshot{EditedAt: time.Now().UnixNano()})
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
	if len(selected) == 0 || DB == nil {
		return
	}
	ctx, cancel := context.WithTimeout(ctx, time.Second)
	defer cancel()
	shared := common.RedisEnabled && common.RDB != nil
	// Read only public checks and the edit times of visible routes. A
	// restart or temporarily disconnected Redis must not restore a badge
	// for a previous channel configuration.
	for ids := range slices.Chunk(slices.Collect(maps.Keys(selected)), 500) {
		var rows []struct {
			ID              int
			CatalogEditedAt int64
			Payload         string
		}
		q := DB.WithContext(ctx).Table("channels").Where("channels.id IN ?", ids)
		if shared {
			q = q.Select("id, catalog_edited_at")
		} else {
			q = q.Select("channels.id, channels.catalog_edited_at, checks.payload").
				Joins("JOIN channel_catalog_snapshots checks ON checks.channel_id = channels.id AND checks.expires_at > ?", time.Now().Unix())
		}
		if err := q.Scan(&rows).Error; err != nil {
			return
		}
		if shared && len(rows) > 0 {
			keys := make([]string, len(rows))
			for i, row := range rows {
				keys[i] = catalogChecksKey(row.ID)
			}
			values, err := common.RDB.MGet(ctx, keys...).Result()
			if err != nil {
				return
			}
			for i, v := range values {
				rows[i].Payload, _ = v.(string)
			}
		}
		for _, row := range rows {
			snapshot := decodeCatalogSnapshot(row.Payload)
			// Compare route revisions directly. Different workers' clocks may
			// disagree about whether a particular check predated the edit.
			if snapshot.EditedAt == row.CatalogEditedAt {
				selected[row.ID] = snapshot
			}
		}
	}
}

package perfmetrics

import (
	"context"
	"errors"
	"fmt"
	"math"
	"sync"
	"time"

	"github.com/SuperMind/supermind/common"
	"github.com/SuperMind/supermind/model"
	"github.com/SuperMind/supermind/setting/perf_metrics_setting"
	"golang.org/x/sync/semaphore"
)

// A reader holds one slot across its database reads and local snapshots.
// A flush takes all slots while moving one bucket. Recording needs no slot.
var bucketTransfer = semaphore.NewWeighted(math.MaxInt64)

var metricWriter = common.GetUUID()

// The writer stops on an uncertain commit. Resolve it before another flush
// can replace the checkpoint or a reader can combine SQL and local counts.
var uncertainWrite struct {
	sync.Mutex
	checkpoint model.PerfMetricCheckpoint
	bucket     *atomicBucket
	bucketTs   int64
	delta      counters
}

func retentionCutoff() int64 {
	settings := perf_metrics_setting.GetSetting()
	if !settings.Enabled || settings.RetentionDays <= 0 {
		return 0
	}
	return time.Now().UTC().AddDate(0, 0, -settings.RetentionDays).Unix()
}

// Call only while holding a bucketTransfer slot. Multiple readers can
// encounter the same failed commit concurrently, so only one restores it.
func resolveMetricCommit(ctx context.Context) error {
	uncertainWrite.Lock()
	defer uncertainWrite.Unlock()
	if uncertainWrite.bucket == nil {
		return nil
	}
	// A peer may have expired both the sample and its checkpoint while
	// this writer was offline. A missing checkpoint is then not a rollback.
	if uncertainWrite.bucketTs < retentionCutoff() {
		uncertainWrite.bucket = nil
		return nil
	}
	committed, err := uncertainWrite.checkpoint.Committed(ctx)
	if err != nil {
		return err
	}
	if !committed {
		uncertainWrite.bucket.addCounters(uncertainWrite.delta)
	}
	uncertainWrite.bucket = nil
	return nil
}

func flushLoop(ctx context.Context) {
	for {
		interval := perf_metrics_setting.GetFlushIntervalMinutes()
		select {
		case <-ctx.Done():
			return
		case <-time.After(time.Duration(interval) * time.Minute):
		}
		if err := Flush(ctx); err != nil && ctx.Err() == nil {
			common.SysError(common.LogText("failed to flush performance metrics: %s", err.Error()))
		}
		if cutoff := retentionCutoff(); cutoff > 0 && ctx.Err() == nil {
			if err := model.DeletePerfMetricsBefore(ctx, cutoff); err != nil && ctx.Err() == nil {
				common.SysError(common.LogText("failed to cleanup expired perf metrics: %s", err.Error()))
			}
		}
	}
}

// Shutdown is called after polling and relay requests have drained.
func Shutdown(ctx context.Context) error {
	if err := Flush(ctx); err != nil {
		return err
	}
	return model.RetirePerfMetricWriter(ctx, metricWriter)
}

// Flush persists the accepted deltas, including those in the current bucket.
// A failed write restores its delta so a later flush can retry it.
func Flush(ctx context.Context) error {
	if err := bucketTransfer.Acquire(ctx, math.MaxInt64); err != nil {
		return err
	}
	err := resolveMetricCommit(ctx)
	bucketTransfer.Release(math.MaxInt64)
	if err != nil {
		return err
	}
	var firstErr error
	expiredBefore := bucketStart(time.Now().Add(-24 * time.Hour).Unix())
	cutoff := retentionCutoff()
	hotBuckets.Range(func(key, value any) bool {
		k := key.(bucketKey)
		if k.bucketTs < cutoff {
			hotBuckets.Delete(key)
			return ctx.Err() == nil
		}
		bucket := value.(*atomicBucket)
		// Avoid taking the exclusive transfer lock for every empty minute
		// of the previous day. New samples stay available for the next pass.
		if k.bucketTs >= expiredBefore && bucket.snapshot().requestCount == 0 {
			return ctx.Err() == nil
		}
		if err := bucketTransfer.Acquire(ctx, math.MaxInt64); err != nil {
			return false
		}
		defer bucketTransfer.Release(math.MaxInt64)
		if uncertainWrite.bucket != nil {
			// A second flush can be finishing during shutdown.
			if err := resolveMetricCommit(ctx); err != nil {
				firstErr = err
				return false
			}
		}
		drained := bucket.drain()
		if drained.requestCount == 0 {
			if k.bucketTs < expiredBefore {
				hotBuckets.Delete(key)
			}
			return true
		}

		cp := model.PerfMetricCheckpoint{WriterID: metricWriter, BatchID: common.GetUUID()}
		uncertain, err := cp.Write(ctx, &model.PerfMetric{
			ModelName:           k.model,
			Group:               k.group,
			BucketTs:            k.bucketTs,
			RequestCount:        drained.requestCount,
			SuccessCount:        drained.successCount,
			TotalLatencyMs:      drained.totalLatencyMs,
			MissingLatencyCount: drained.missingLatencyCount,
			TtftSumMs:           drained.ttftSumMs,
			TtftCount:           drained.ttftCount,
			OutputTokens:        drained.outputTokens,
			GenerationMs:        drained.generationMs,
		})
		if uncertain {
			uncertainWrite.checkpoint, uncertainWrite.bucket, uncertainWrite.delta = cp, bucket, drained
			uncertainWrite.bucketTs = k.bucketTs
			firstErr = err
			return false
		}
		if err != nil {
			bucket.addCounters(drained)
			if firstErr == nil {
				firstErr = fmt.Errorf("model=%s group=%s bucket=%d: %w", k.model, k.group, k.bucketTs, err)
			}
		}
		return true
	})
	return errors.Join(firstErr, ctx.Err())
}

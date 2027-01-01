package perfmetrics

import (
	"cmp"
	"context"
	"fmt"
	"math"
	"slices"
	"strconv"
	"sync"
	"time"

	"github.com/SuperMind/supermind/common"
	"github.com/SuperMind/supermind/constant"
	"github.com/SuperMind/supermind/model"
	relaycommon "github.com/SuperMind/supermind/relay/common"
	"github.com/SuperMind/supermind/relaykit/types"
	"github.com/SuperMind/supermind/setting/perf_metrics_setting"

	"github.com/bytedance/gopkg/util/gopool"
	"github.com/go-redis/redis/v8"
)

var hotBuckets sync.Map

// seriesSchema is a stable client cache/schema marker. Do not change it when
// hiding fields or making response-only privacy hardening changes.
const seriesSchema = "dbcd0a3c01b55203"

// MaxRecentModels bounds the historical lookups made by one summary request.
const MaxRecentModels = 50
const recentSuccessSampleLimit = 24
const recentSuccessHistoryHours = 7 * 24

func Init() context.CancelFunc {
	ctx, stop := context.WithCancel(context.Background())
	go flushLoop(ctx)
	return stop
}

// DiscardHotBuckets drops every sample not yet flushed to the database. Tests
// that read metrics from a fresh database call it so samples other tests in
// the same process recorded through real relays do not appear in their reads.
func DiscardHotBuckets() {
	hotBuckets.Clear()
}

// RecordRelayResult samples one finished relay exactly once, at the request
// boundary, regardless of how many channel attempts it took.
func RecordRelayResult(ctx context.Context, info *relaycommon.RelayInfo, apiErr *types.SuperMindError) {
	if info == nil {
		return
	}
	outcome := ClassifyRelayOutcome(ctx, info, apiErr)
	if outcome == OutcomeIgnored {
		return
	}
	now := time.Now()
	sample := Sample{
		Model:     info.OriginModelName,
		Group:     info.UsingGroup,
		Success:   outcome == OutcomeSuccess,
		LatencyMs: -1,
	}
	if !info.StartTime.IsZero() && !info.StartTime.After(now) {
		sample.LatencyMs = now.Sub(info.StartTime).Milliseconds()
	}
	// A failed response can carry partial usage and a timestamp for its
	// error frame. Neither measures the speed of a successful generation.
	if sample.Success && sample.LatencyMs >= 0 {
		sample.OutputTokens = info.PerformanceOutputTokens
		sample.GenerationMs = sample.LatencyMs
		if info.IsStream && info.HasSendResponse() && !info.FirstResponseTime.After(now) {
			sample.HasTtft = true
			sample.TtftMs = info.FirstResponseTime.Sub(info.StartTime).Milliseconds()
			if generationMs := now.Sub(info.FirstResponseTime).Milliseconds(); generationMs > 0 {
				sample.GenerationMs = generationMs
			}
		}
	}
	Record(sample)
}

// RecordTaskResult samples one async task exactly once, at its terminal
// transition, after the polling status CAS is won. Latency is the end-to-end
// task duration (second resolution, unlike the ms-resolution relay samples);
// throughput requires a provider-reported output token count.
func RecordTaskResult(task *model.Task, result *relaycommon.TaskInfo) {
	if task == nil {
		return
	}
	modelName := task.Properties.OriginModelName
	if bc := task.PrivateData.BillingContext; bc != nil && bc.OriginModelName != "" {
		modelName = bc.OriginModelName
	}
	endTs := task.FinishTime
	if endTs <= 0 {
		endTs = time.Now().Unix()
	}
	sample := Sample{
		Model:     modelName,
		Group:     task.Group,
		LatencyMs: -1,
		Success:   task.Status == model.TaskStatusSuccess,
	}
	if task.SubmitTime > 0 && endTs > task.SubmitTime {
		sample.LatencyMs = (endTs - task.SubmitTime) * 1000
	}
	if sample.Success && result != nil {
		tokens := taskOutputTokens(task.Platform, result)
		genStart := cmp.Or(task.StartTime, task.SubmitTime)
		if tokens > 0 && genStart > 0 && endTs > genStart {
			sample.OutputTokens = tokens
			sample.GenerationMs = (endTs - genStart) * 1000
		}
	}
	Record(sample)
}

// Immediate failures are submit failures, which are not health samples.
func RecordImmediateTaskResult(info *relaycommon.RelayInfo, result *relaycommon.TaskInfo) {
	if info == nil || result == nil || result.Status != string(model.TaskStatusSuccess) {
		return
	}
	sample := Sample{
		Model:     info.OriginModelName,
		Group:     info.UsingGroup,
		LatencyMs: -1,
		Success:   true,
	}
	if !info.StartTime.IsZero() {
		sample.LatencyMs = time.Since(info.StartTime).Milliseconds()
	}
	if tokens := taskOutputTokens("", result); tokens > 0 {
		sample.OutputTokens = tokens
		sample.GenerationMs = sample.LatencyMs
	}
	Record(sample)
}

// Polled Kling results report their credit deduction in both token fields.
// Other task plugins can use upstreamUnits to overwrite both fields with a
// billable quantity. Neither is an output token count.
func taskOutputTokens(platform constant.TaskPlatform, result *relaycommon.TaskInfo) int64 {
	if platform == "kling" || string(platform) == strconv.Itoa(constant.ChannelTypeKling) {
		return 0
	}
	if units, _ := result.UsageFacts["upstreamUnits"].(float64); units >= 1 {
		return 0
	}
	return int64(result.CompletionTokens)
}

func Record(sample Sample) {
	setting := perf_metrics_setting.GetSetting()
	if !setting.Enabled || sample.Model == "" {
		return
	}
	if sample.Group == "" {
		sample.Group = "default"
	}

	key := bucketKey{
		model:    sample.Model,
		group:    sample.Group,
		bucketTs: bucketStart(time.Now().Unix()),
	}
	actual, _ := hotBuckets.LoadOrStore(key, &atomicBucket{})
	actual.(*atomicBucket).add(sample)
	if !common.RedisEnabled || common.RDB == nil {
		return
	}
	client := common.RDB
	gopool.Go(func() {
		recordRedis(client, key, sample)
	})
}

// queryWindow covers the current partial hour plus the preceding complete
// hours, so every reader shares the same hourly buckets.
func queryWindow(now time.Time, hours int) (int64, int64) {
	if hours <= 0 {
		hours = 24
	}
	hours = min(hours, 24*30)
	endTs := now.Unix()
	return endTs - endTs%3600 - int64(hours-1)*3600, endTs
}

// A single gateway can include its unflushed counters immediately. With
// multiple live instances only SQL is shared: adding the local delta would
// change the displayed result depending on where the next page was served.
func rangeLocalBuckets(ctx context.Context, visit func(bucketKey, *atomicBucket)) error {
	node := common.GetNodeIdentity().Name
	checkPeers := node != ""
	var readErr error
	hotBuckets.Range(func(key, value any) bool {
		if checkPeers {
			shared, err := model.HasOtherOnlineInstance(ctx, node)
			if err != nil || shared {
				readErr = err
				return false
			}
			checkPeers = false
		}
		visit(key.(bucketKey), value.(*atomicBucket))
		return true
	})
	return readErr
}

func Query(ctx context.Context, params QueryParams) (QueryResult, error) {
	return queryAt(ctx, time.Now(), params)
}

func queryAt(ctx context.Context, now time.Time, params QueryParams) (QueryResult, error) {
	startTs, endTs := queryWindow(now, params.Hours)
	allowedGroups := allowedGroupSet(params.AllowedGroups)

	if err := bucketTransfer.Acquire(ctx, 1); err != nil {
		return QueryResult{}, err
	}
	defer bucketTransfer.Release(1)
	if err := resolveMetricCommit(ctx); err != nil {
		return QueryResult{}, err
	}
	merged := map[bucketKey]counters{}
	rows, err := model.GetPerfMetrics(ctx, params.Model, params.Group, startTs, endTs)
	if err != nil {
		return QueryResult{}, err
	}
	for _, row := range rows {
		if allowedGroups != nil {
			if _, ok := allowedGroups[row.Group]; !ok {
				continue
			}
		}
		mergeCounters(merged, bucketKey{
			model:    row.ModelName,
			group:    row.Group,
			bucketTs: row.BucketTs,
		}, counters{
			requestCount:        row.RequestCount,
			successCount:        row.SuccessCount,
			totalLatencyMs:      row.TotalLatencyMs,
			missingLatencyCount: row.MissingLatencyCount,
			ttftSumMs:           row.TtftSumMs,
			ttftCount:           row.TtftCount,
			outputTokens:        row.OutputTokens,
			generationMs:        row.GenerationMs,
		})
	}

	err = rangeLocalBuckets(ctx, func(k bucketKey, bucket *atomicBucket) {
		if k.model != params.Model || k.bucketTs < startTs || k.bucketTs > endTs {
			return
		}
		if params.Group != "" && k.group != params.Group {
			return
		}
		if allowedGroups != nil {
			if _, ok := allowedGroups[k.group]; !ok {
				return
			}
		}
		mergeCounters(merged, k, bucket.snapshot())
	})
	if err != nil {
		return QueryResult{}, err
	}

	result := buildQueryResult(params.Model, merged)
	result.BucketSeconds = perf_metrics_setting.GetBucketSeconds()
	result.WindowStart, result.WindowEnd = startTs, endTs
	return result, nil
}

func QuerySummaryAll(ctx context.Context, hours int, groups []string, recentModels ...string) (SummaryAllResult, error) {
	return querySummaryAllAt(ctx, time.Now(), hours, groups, recentModels...)
}

func querySummaryAllAt(ctx context.Context, now time.Time, hours int, groups []string, recentModels ...string) (SummaryAllResult, error) {
	if len(recentModels) > MaxRecentModels {
		return SummaryAllResult{}, common.NewMessage("Invalid parameters")
	}
	startTs, endTs := queryWindow(now, hours)
	recentStartTs, _ := queryWindow(now, recentSuccessHistoryHours)
	allowedGroups := allowedGroupSet(groups)

	if err := bucketTransfer.Acquire(ctx, 1); err != nil {
		return SummaryAllResult{}, err
	}
	defer bucketTransfer.Release(1)
	if err := resolveMetricCommit(ctx); err != nil {
		return SummaryAllResult{}, err
	}
	recentBuckets := make(map[string]map[int64]counters, len(recentModels))
	for _, name := range recentModels {
		if name == "" {
			continue
		}
		if _, exists := recentBuckets[name]; exists {
			continue
		}
		recentBuckets[name] = map[int64]counters{}
		buckets, err := model.GetRecentPerfMetricSuccessBuckets(ctx, name, recentStartTs, endTs, groups, recentSuccessSampleLimit)
		if err != nil {
			return SummaryAllResult{}, err
		}
		for _, bucket := range buckets {
			mergeModelBucket(recentBuckets, name, bucket.BucketTs, counters{
				requestCount: bucket.RequestCount,
				successCount: bucket.SuccessCount,
			})
		}
	}

	rows, err := model.GetPerfMetricsSummaryBucketsAll(ctx, startTs, endTs, groups)
	if err != nil {
		return SummaryAllResult{}, err
	}

	modelBuckets := map[string]map[int64]counters{}
	for _, row := range rows {
		value := counters{
			requestCount:        row.RequestCount,
			successCount:        row.SuccessCount,
			totalLatencyMs:      row.TotalLatencyMs,
			missingLatencyCount: row.MissingLatencyCount,
			outputTokens:        row.OutputTokens,
			generationMs:        row.GenerationMs,
		}
		mergeModelBucket(modelBuckets, row.ModelName, row.BucketTs, value)
	}

	err = rangeLocalBuckets(ctx, func(k bucketKey, bucket *atomicBucket) {
		if k.bucketTs > endTs {
			return
		}
		if allowedGroups != nil {
			if _, ok := allowedGroups[k.group]; !ok {
				return
			}
		}
		snap := bucket.snapshot()
		if snap.requestCount == 0 {
			return
		}
		if _, requested := recentBuckets[k.model]; requested && k.bucketTs >= recentStartTs {
			mergeModelBucket(recentBuckets, k.model, k.bucketTs, snap)
		}
		if k.bucketTs < startTs {
			return
		}
		mergeModelBucket(modelBuckets, k.model, k.bucketTs, snap)
	})
	if err != nil {
		return SummaryAllResult{}, err
	}

	recentSeries := make(map[string][]SuccessRatePoint, len(recentBuckets))
	for name, buckets := range recentBuckets {
		points := recentSuccessSeries(buckets)
		if len(points) == 0 {
			continue
		}
		recentSeries[name] = points[max(0, len(points)-recentSuccessSampleLimit):]
	}

	summary, models := summarizeModels(modelBuckets)
	return SummaryAllResult{
		Summary: summary, WindowStart: startTs, WindowEnd: endTs,
		Models: models, RecentSuccessSeries: recentSeries,
	}, nil
}

func summarizeModels(modelBuckets map[string]map[int64]counters) (*Summary, []ModelSummary) {
	all := counters{}
	models := make([]ModelSummary, 0, len(modelBuckets))
	for name, buckets := range modelBuckets {
		var total counters
		for _, value := range buckets {
			total.merge(value)
		}
		summary := summarize(total)
		if summary == nil {
			continue
		}
		all.merge(total)
		models = append(models, ModelSummary{
			ModelName:           name,
			AvgLatencyMs:        summary.AvgLatencyMs,
			SuccessRate:         summary.SuccessRate,
			AvgTps:              summary.AvgTps,
			RecentSuccessSeries: recentSuccessSeries(buckets),
			RequestCount:        total.requestCount,
		})
	}
	slices.SortFunc(models, func(a, b ModelSummary) int {
		return cmp.Or(cmp.Compare(b.RequestCount, a.RequestCount), cmp.Compare(a.ModelName, b.ModelName))
	})

	return summarize(all), models
}

func mergeModelBucket(modelBuckets map[string]map[int64]counters, modelName string, bucketTs int64, value counters) {
	if value.requestCount == 0 {
		return
	}
	if _, ok := modelBuckets[modelName]; !ok {
		modelBuckets[modelName] = map[int64]counters{}
	}
	current := modelBuckets[modelName][bucketTs]
	current.merge(value)
	modelBuckets[modelName][bucketTs] = current
}

// Combine counters before taking ratios. Clients cannot weight the returned
// interval averages without the private request and token counts.
func hourlyCounters(buckets map[int64]counters) map[int64]counters {
	hourly := make(map[int64]counters)
	for ts, value := range buckets {
		hourTs := ts - ts%3600
		merged := hourly[hourTs]
		merged.merge(value)
		hourly[hourTs] = merged
	}
	return hourly
}

func recentSuccessSeries(buckets map[int64]counters) []SuccessRatePoint {
	if len(buckets) == 0 {
		return nil
	}
	hourly := hourlyCounters(buckets)
	timestamps := make([]int64, 0, len(hourly))
	for hourTs, value := range hourly {
		if value.requestCount == 0 {
			continue
		}
		timestamps = append(timestamps, hourTs)
	}
	if len(timestamps) == 0 {
		return nil
	}
	slices.Sort(timestamps)
	points := make([]SuccessRatePoint, 0, len(timestamps))
	for _, hourTs := range timestamps {
		points = append(points, SuccessRatePoint{
			Ts:          hourTs,
			SuccessRate: math.Round(successRate(hourly[hourTs])*100) / 100,
		})
	}
	return points
}

func allowedGroupSet(groups []string) map[string]struct{} {
	if groups == nil {
		return nil
	}
	allowed := make(map[string]struct{}, len(groups))
	for _, group := range groups {
		allowed[group] = struct{}{}
	}
	return allowed
}

func bucketStart(ts int64) int64 {
	bucketSeconds := perf_metrics_setting.GetBucketSeconds()
	if bucketSeconds <= 0 {
		bucketSeconds = 3600
	}
	return ts - (ts % bucketSeconds)
}

func mergeCounters(merged map[bucketKey]counters, key bucketKey, value counters) {
	if value.requestCount == 0 {
		return
	}
	current := merged[key]
	current.merge(value)
	merged[key] = current
}

func buildQueryResult(modelName string, merged map[bucketKey]counters) QueryResult {
	groupBuckets := map[string]map[int64]counters{}
	modelBuckets := map[string]map[int64]counters{}
	for key, value := range merged {
		if value.requestCount == 0 {
			continue
		}
		if _, ok := groupBuckets[key.group]; !ok {
			groupBuckets[key.group] = map[int64]counters{}
		}
		groupBuckets[key.group][key.bucketTs] = value
		mergeModelBucket(modelBuckets, modelName, key.bucketTs, value)
	}

	return modelPerformance(modelName, modelBuckets[modelName], groupBuckets)
}

// A test on a shared route belongs in each matching group but only once
// in the model total. Always derive the overall figures from model buckets.
func modelPerformance(modelName string, buckets map[int64]counters, groupBuckets map[string]map[int64]counters) QueryResult {
	groups := make([]string, 0, len(groupBuckets))
	for group := range groupBuckets {
		groups = append(groups, group)
	}
	slices.Sort(groups)

	var all counters
	for _, value := range buckets {
		all.merge(value)
	}
	results := make([]GroupResult, 0, len(groups))
	for _, group := range groups {
		buckets := groupBuckets[group]
		total := counters{}
		for _, value := range buckets {
			total.merge(value)
		}
		results = append(results, GroupResult{
			Group:        group,
			AvgTtftMs:    avg(total.ttftSumMs, total.ttftCount),
			AvgLatencyMs: avgLatencyMs(total),
			SuccessRate:  successRate(total),
			AvgTps:       avgTps(total),
			Series:       bucketSeries(buckets),
			// Hourly marks stay readable at minute resolution. Weight by
			// requests since the client receives no per-bucket counts.
			HourlySuccessSeries: recentSuccessSeries(buckets),
		})
	}

	result := QueryResult{
		ModelName:    modelName,
		SeriesSchema: seriesSchema,
		Summary:      summarize(all),
		Series:       bucketSeries(buckets),
		Groups:       results,
	}
	if hourly := hourlyCounters(buckets); len(hourly) < len(buckets) {
		result.HourlySeries = bucketSeries(hourly)
	}
	return result
}

func bucketSeries(buckets map[int64]counters) []BucketPoint {
	series := make([]BucketPoint, 0, len(buckets))
	for ts, value := range buckets {
		series = append(series, bucketPoint(ts, value))
	}
	slices.SortFunc(series, func(a, b BucketPoint) int { return cmp.Compare(a.Ts, b.Ts) })
	return series
}

// summarize returns nil when nothing was sampled, so clients can show
// "no data" instead of a fabricated 0% success rate.
func summarize(total counters) *Summary {
	if total.requestCount <= 0 {
		return nil
	}
	return &Summary{
		AvgLatencyMs: avgLatencyMs(total),
		SuccessRate:  math.Round(successRate(total)*100) / 100,
		AvgTps:       math.Round(avgTps(total)*100) / 100,
	}
}

func bucketPoint(ts int64, value counters) BucketPoint {
	return BucketPoint{
		Ts:           ts,
		AvgTtftMs:    avg(value.ttftSumMs, value.ttftCount),
		AvgLatencyMs: avgLatencyMs(value),
		SuccessRate:  successRate(value),
		AvgTps:       avgTps(value),
	}
}

func avgLatencyMs(value counters) int64 {
	return avg(value.totalLatencyMs, value.requestCount-value.missingLatencyCount)
}

func avg(sum int64, count int64) int64 {
	if count <= 0 {
		return 0
	}
	return sum / count
}

func successRate(value counters) float64 {
	if value.requestCount <= 0 {
		return 0
	}
	return float64(value.successCount) / float64(value.requestCount) * 100
}

func avgTps(value counters) float64 {
	if value.outputTokens <= 0 || value.generationMs <= 0 {
		return 0
	}
	return float64(value.outputTokens) / (float64(value.generationMs) / 1000)
}

func recordRedis(client *redis.Client, key bucketKey, sample Sample) {
	ctx, cancel := context.WithTimeout(context.Background(), time.Second)
	defer cancel()

	redisKey := redisBucketKey(key)
	pipe := client.TxPipeline()
	pipe.HIncrBy(ctx, redisKey, "req", 1)
	if sample.Success {
		pipe.HIncrBy(ctx, redisKey, "ok", 1)
	}
	if sample.LatencyMs < 0 {
		pipe.HIncrBy(ctx, redisKey, "lat_missing", 1)
	} else if sample.LatencyMs > 0 {
		pipe.HIncrBy(ctx, redisKey, "lat", sample.LatencyMs)
	}
	if sample.HasTtft && sample.TtftMs >= 0 {
		pipe.HIncrBy(ctx, redisKey, "ttft", sample.TtftMs)
		pipe.HIncrBy(ctx, redisKey, "ttft_n", 1)
	}
	if sample.OutputTokens > 0 && sample.GenerationMs > 0 {
		pipe.HIncrBy(ctx, redisKey, "out", sample.OutputTokens)
		pipe.HIncrBy(ctx, redisKey, "gen_ms", sample.GenerationMs)
	}
	pipe.Expire(ctx, redisKey, time.Hour)
	_, _ = pipe.Exec(ctx)
}

func redisBucketKey(key bucketKey) string {
	return fmt.Sprintf("perf:%s:%s:%d", key.model, key.group, key.bucketTs)
}

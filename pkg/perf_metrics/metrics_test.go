package perfmetrics

import (
	"context"
	"database/sql"
	"errors"
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/SuperMind/supermind/common"
	"github.com/SuperMind/supermind/constant"
	"github.com/SuperMind/supermind/model"
	relaycommon "github.com/SuperMind/supermind/relay/common"
	"github.com/SuperMind/supermind/relaykit/types"
	"github.com/SuperMind/supermind/setting/config"
	"github.com/SuperMind/supermind/setting/perf_metrics_setting"
	"github.com/samber/lo"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
)

func TestClassifyRelayOutcome(t *testing.T) {
	canceled, cancel := context.WithCancel(context.Background())
	cancel()
	for _, tc := range []struct {
		name string
		ctx  context.Context
		err  *types.SuperMindError
		want Outcome
	}{
		{"success", context.Background(), nil, OutcomeSuccess},
		{"upstream bad request", context.Background(), types.InitOpenAIError("unknown", 400), OutcomeIgnored},
		{"generic upstream validation", context.Background(), types.InitOpenAIError("invalid_request_error", 400), OutcomeIgnored},
		{"generic upstream throttling", context.Background(), types.InitOpenAIError("invalid_request_error", 429), OutcomeFailure},
		{"generic upstream service error", context.Background(), types.InitOpenAIError("invalid_request_error", 503), OutcomeFailure},
		{"upstream credentials returned as 400", context.Background(), types.InitOpenAIError("invalid_api_key", 400), OutcomeFailure},
		{"wrapped credentials keep their cause", context.Background(), types.NewErrorWithStatusCode(types.InitOpenAIError("invalid_api_key", 400), types.ErrorCodeInvalidRequest, 400), OutcomeFailure},
		{"upstream context limit returned as 500", context.Background(), types.InitOpenAIError("context_length_exceeded", 500), OutcomeIgnored},
		{"local egress policy rejection", context.Background(), types.NewErrorWithStatusCode(errors.New("blocked"), types.ErrorCodeRequestRejected, 400), OutcomeIgnored},
		{"local rate limit", context.Background(), types.NewErrorWithStatusCode(errors.New("limited"), types.ErrorCodeInvalidRequest, 429), OutcomeIgnored},
		{"upstream rate limit", context.Background(), types.InitOpenAIError("rate_limit_exceeded", 429), OutcomeFailure},
		{"local quota", context.Background(), types.NewError(errors.New("quota"), types.ErrorCodeInsufficientUserQuota), OutcomeIgnored},
		{"local violation fee", context.Background(), types.NewError(errors.New("csam"), types.ErrorCodeViolationFeeGrokCSAM), OutcomeIgnored},
		{"upstream quota", context.Background(), types.InitOpenAIError("insufficient_quota", 429), OutcomeFailure},
		{"upstream gateway quota", context.Background(), types.InitOpenAIError(types.ErrorCodeInsufficientUserQuota, 403), OutcomeFailure},
		{"unavailable channel", context.Background(), types.NewErrorWithStatusCode(errors.New("disabled"), types.ErrorCodeGetChannelFailed, 403), OutcomeFailure},
		{"empty upstream response", context.Background(), types.NewError(errors.New("empty"), types.ErrorCodeEmptyResponse), OutcomeFailure},
		{"network failure", context.Background(), types.NewOpenAIError(errors.New("connection refused"), types.ErrorCodeDoRequestFailed, 500), OutcomeFailure},
		{"connection closed after non-stream response", canceled, nil, OutcomeSuccess},
		{"client cancellation", canceled, types.NewOpenAIError(errors.New("context canceled"), types.ErrorCodeDoRequestFailed, 500), OutcomeIgnored},
		{"upstream deadline", context.Background(), types.NewOpenAIError(context.DeadlineExceeded, types.ErrorCodeDoRequestFailed, 504), OutcomeFailure},
	} {
		t.Run(tc.name, func(t *testing.T) {
			assert.Equal(t, tc.want, ClassifyRelayOutcome(tc.ctx, &relaycommon.RelayInfo{}, tc.err))
		})
	}
	assert.Equal(t, OutcomeIgnored, ClassifyRelayOutcome(context.Background(), &relaycommon.RelayInfo{PerformanceBusinessRejection: true}, nil))
}

func TestStreamOutcomeClassification(t *testing.T) {
	for _, tc := range []struct {
		name string
		mark func(*relaycommon.StreamStatus)
		end  relaycommon.StreamEndReason
		want Outcome
	}{
		{"completed", (*relaycommon.StreamStatus).MarkCompleted, relaycommon.StreamEndReasonEOF, OutcomeSuccess},
		{"business rejection", func(s *relaycommon.StreamStatus) { s.MarkFailed("context_length_exceeded", "", 0) }, relaycommon.StreamEndReasonEOF, OutcomeIgnored},
		{"service error", func(s *relaycommon.StreamStatus) { s.MarkFailed("server_error", "", 0) }, relaycommon.StreamEndReasonEOF, OutcomeFailure},
		{"error after completion", func(s *relaycommon.StreamStatus) { s.MarkCompleted(); s.MarkFailed("", "server_error", 0) }, relaycommon.StreamEndReasonEOF, OutcomeFailure},
		{"output limit", func(s *relaycommon.StreamStatus) { s.MarkIncomplete("max_output_tokens") }, relaycommon.StreamEndReasonEOF, OutcomeSuccess},
		{"content filter", func(s *relaycommon.StreamStatus) { s.MarkIncomplete("content_filter") }, relaycommon.StreamEndReasonEOF, OutcomeIgnored},
		{"client cancel", (*relaycommon.StreamStatus).MarkCancelled, relaycommon.StreamEndReasonEOF, OutcomeIgnored},
		{"client gone", nil, relaycommon.StreamEndReasonClientGone, OutcomeIgnored},
		{"timeout", nil, relaycommon.StreamEndReasonTimeout, OutcomeFailure},
		{"missing terminal", nil, relaycommon.StreamEndReasonEOF, OutcomeFailure},
		{"done marker without terminal", nil, relaycommon.StreamEndReasonDone, OutcomeSuccess},
	} {
		t.Run(tc.name, func(t *testing.T) {
			stream := relaycommon.NewStreamStatus()
			stream.RequireTerminal()
			if tc.mark != nil {
				tc.mark(stream)
			}
			stream.SetEndReason(tc.end, nil)
			assert.Equal(t, tc.want, ClassifyRelayOutcome(context.Background(), &relaycommon.RelayInfo{StreamStatus: stream}, nil))
		})
	}
}

func TestClientCancellationDuringUpstreamRead(t *testing.T) {
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	stream := relaycommon.NewStreamStatus()
	stream.RequireTerminal()
	stream.SetEndReason(relaycommon.StreamEndReasonScannerErr, errors.New("reader closed"))
	assert.Equal(t, OutcomeIgnored, ClassifyRelayOutcome(ctx, &relaycommon.RelayInfo{StreamStatus: stream}, nil))

	deadline := relaycommon.NewStreamStatus()
	deadline.SetEndReason(relaycommon.StreamEndReasonClientGone, context.DeadlineExceeded)
	assert.Equal(t, OutcomeFailure, ClassifyRelayOutcome(context.Background(), &relaycommon.RelayInfo{StreamStatus: deadline}, nil))
}

func TestPerformanceWindowIncludesCurrentHour(t *testing.T) {
	now := time.Date(2026, 9, 14, 12, 37, 0, 0, time.UTC)
	start, end := queryWindow(now, 24)
	assert.Equal(t, time.Date(2026, 9, 13, 13, 0, 0, 0, time.UTC).Unix(), start)
	assert.Equal(t, now.Unix(), end)
}

func TestHourlySuccessSeriesWeightsSmallerBuckets(t *testing.T) {
	points := recentSuccessSeries(map[int64]counters{
		3600: {requestCount: 100, successCount: 100},
		3900: {requestCount: 1},
		7200: {requestCount: 1, successCount: 1},
	})
	assert.Equal(t, []SuccessRatePoint{{Ts: 3600, SuccessRate: 99.01}, {Ts: 7200, SuccessRate: 100}}, points)
}

func TestGroupHistoryKeepsWeightedHoursAndDetailedSeries(t *testing.T) {
	result := buildQueryResult("model", map[bucketKey]counters{
		{model: "model", group: "a", bucketTs: 3600}:  {requestCount: 100, successCount: 100, totalLatencyMs: 100000, ttftSumMs: 2500, ttftCount: 5, outputTokens: 20, generationMs: 1000},
		{model: "model", group: "a", bucketTs: 3900}:  {requestCount: 1},
		{model: "model", group: "a", bucketTs: 10800}: {requestCount: 8},
	})
	require.Len(t, result.Groups, 1)
	assert.Len(t, result.Groups[0].Series, 3)
	require.Len(t, result.HourlySeries, 2)
	assert.InDelta(t, 99.0099, result.HourlySeries[0].SuccessRate, 0.0001)
	assert.Equal(t, int64(990), result.HourlySeries[0].AvgLatencyMs)
	assert.Equal(t, int64(500), result.HourlySeries[0].AvgTtftMs)
	assert.Equal(t, 20.0, result.HourlySeries[0].AvgTps)
	assert.Equal(t, int64(10800), result.HourlySeries[1].Ts)
	assert.Equal(t, []SuccessRatePoint{{Ts: 3600, SuccessRate: 99.01}, {Ts: 10800, SuccessRate: 0}}, result.Groups[0].HourlySuccessSeries)
}

func TestRecentHistoryRejectsOversizedModelLists(t *testing.T) {
	_, err := QuerySummaryAll(t.Context(), 24, nil, make([]string, 51)...)
	require.EqualError(t, err, "Invalid parameters")
}

func TestFailedRelayDoesNotReportGenerationSpeed(t *testing.T) {
	hotBuckets.Clear()
	t.Cleanup(func() { hotBuckets.Clear() })
	start := time.Now().Add(-2 * time.Second)
	info := &relaycommon.RelayInfo{
		OriginModelName: "failed-response", UsingGroup: "a", IsStream: true,
		StartTime: start, FirstResponseTime: start.Add(time.Second),
		PerformanceOutcome:      relaycommon.StreamOutcome{Response: relaycommon.ResponseOutcomeFailed},
		PerformanceOutputTokens: 13,
	}
	RecordRelayResult(t.Context(), info, nil)
	got := mergedHotBuckets()[bucketKey{model: info.OriginModelName, group: info.UsingGroup}]
	assert.Equal(t, int64(1), got.requestCount)
	assert.Zero(t, got.successCount)
	assert.GreaterOrEqual(t, got.totalLatencyMs, int64(2000))
	assert.Zero(t, got.ttftCount)
	assert.Zero(t, got.outputTokens)
	assert.Zero(t, got.generationMs)
}

// Terminal task sampling: success/failure counts, end-to-end latency, and
// token throughput only for successful tasks that report tokens.
func TestRecordTaskResultSamplesTerminalTasks(t *testing.T) {
	hotBuckets.Clear()
	t.Cleanup(func() { hotBuckets.Clear() })
	now := time.Now().Unix()
	RecordTaskResult(&model.Task{
		Status:     model.TaskStatusSuccess,
		Group:      "a",
		SubmitTime: now - 120,
		StartTime:  now - 100,
		FinishTime: now,
		Properties: model.Properties{OriginModelName: "video-model"},
	}, &relaycommon.TaskInfo{CompletionTokens: 1300, TotalTokens: 5000})
	RecordTaskResult(&model.Task{
		Status:     model.TaskStatusFailure,
		Group:      "a",
		SubmitTime: now - 60,
		FinishTime: now,
		Properties: model.Properties{OriginModelName: "video-model"},
	}, relaycommon.FailTaskInfo("boom"))
	RecordTaskResult(&model.Task{Status: model.TaskStatusSuccess, FinishTime: now}, nil)

	assert.Equal(t, map[bucketKey]counters{
		{model: "video-model", group: "a"}: {
			requestCount:   2,
			successCount:   1,
			totalLatencyMs: 180000,
			outputTokens:   1300,
			generationMs:   100000,
		},
	}, mergedHotBuckets())
}

// Immediate submit results: only successes are sampled, timed from relay start.
func TestRecordImmediateTaskResultSamplesSuccessOnly(t *testing.T) {
	hotBuckets.Clear()
	t.Cleanup(func() { hotBuckets.Clear() })
	info := &relaycommon.RelayInfo{OriginModelName: "image-model", UsingGroup: "a", StartTime: time.Now().Add(-2 * time.Second)}
	RecordImmediateTaskResult(info, &relaycommon.TaskInfo{Status: string(model.TaskStatusSuccess), CompletionTokens: 4096})
	RecordImmediateTaskResult(info, relaycommon.FailTaskInfo("boom"))
	RecordImmediateTaskResult(info, &relaycommon.TaskInfo{Status: string(model.TaskStatusInProgress)})
	RecordImmediateTaskResult(info, nil)

	merged := mergedHotBuckets()
	require.Len(t, merged, 1)
	got := merged[bucketKey{model: "image-model", group: "a"}]
	assert.GreaterOrEqual(t, got.totalLatencyMs, int64(2000))
	assert.Equal(t, counters{
		requestCount:   1,
		successCount:   1,
		totalLatencyMs: got.totalLatencyMs,
		outputTokens:   4096,
		generationMs:   got.totalLatencyMs,
	}, got)
}

func TestTaskThroughputUsesOutputTokensOnly(t *testing.T) {
	for _, tc := range []struct {
		name   string
		result relaycommon.TaskInfo
		want   int64
	}{
		{"reported output", relaycommon.TaskInfo{CompletionTokens: 200}, 200},
		{"input and output", relaycommon.TaskInfo{CompletionTokens: 200, TotalTokens: 1200}, 200},
		{"total only", relaycommon.TaskInfo{TotalTokens: 1200}, 0},
		{"upstream billing units", relaycommon.TaskInfo{TotalTokens: 10, CompletionTokens: 10, UsageFacts: map[string]any{"upstreamUnits": float64(10)}}, 0},
	} {
		t.Run(tc.name, func(t *testing.T) {
			DiscardHotBuckets()
			t.Cleanup(DiscardHotBuckets)
			tc.result.Status = model.TaskStatusSuccess
			start := time.Now().Add(-time.Minute)
			RecordTaskResult(&model.Task{
				Status: model.TaskStatusSuccess, SubmitTime: start.Unix(), FinishTime: start.Unix() + 60,
				Properties: model.Properties{OriginModelName: "polled"},
			}, &tc.result)
			RecordImmediateTaskResult(&relaycommon.RelayInfo{OriginModelName: "immediate", StartTime: start}, &tc.result)
			buckets := mergedHotBuckets()
			require.Len(t, buckets, 2)
			for _, got := range buckets {
				assert.Equal(t, int64(1), got.successCount)
				assert.Equal(t, tc.want, got.outputTokens)
				assert.Equal(t, tc.want > 0, got.generationMs > 0)
			}
		})
	}
}

func TestKlingCreditDeductionsAreExcludedFromThroughput(t *testing.T) {
	DiscardHotBuckets()
	t.Cleanup(DiscardHotBuckets)
	for _, platform := range []constant.TaskPlatform{"kling", "50"} {
		RecordTaskResult(&model.Task{
			Status: model.TaskStatusSuccess, SubmitTime: 300, FinishTime: 320,
			Platform: platform, Properties: model.Properties{OriginModelName: "video"},
		}, &relaycommon.TaskInfo{TotalTokens: 10, CompletionTokens: 10, UsageFacts: map[string]any{"units": 9.5}})
	}
	assert.Equal(t, counters{requestCount: 2, successCount: 2, totalLatencyMs: 40000},
		mergedHotBuckets()[bucketKey{model: "video", group: "default"}])
}

func mergedHotBuckets() map[bucketKey]counters {
	merged := map[bucketKey]counters{}
	hotBuckets.Range(func(key, value any) bool {
		k := key.(bucketKey)
		k.bucketTs = 0
		mergeCounters(merged, k, value.(*atomicBucket).snapshot())
		return true
	})
	return merged
}

// A server can commit a batch before the connection reports an error.
type lostMetricAckPool struct {
	*sql.DB
	rollback bool
}
type lostMetricAckTx struct {
	*sql.Tx
	rollback bool
}

func (p lostMetricAckPool) BeginTx(ctx context.Context, opts *sql.TxOptions) (gorm.ConnPool, error) {
	tx, err := p.DB.BeginTx(ctx, opts)
	if err != nil {
		return nil, err
	}
	return &lostMetricAckTx{tx, p.rollback}, nil
}

func (tx lostMetricAckTx) Commit() error {
	finish := tx.Tx.Commit
	if tx.rollback {
		finish = tx.Rollback
	}
	if err := finish(); err != nil {
		return err
	}
	return errors.New("metrics commit acknowledgement lost")
}

// TEST_PERF_MYSQL_DSN / TEST_PERF_POSTGRES_DSN optionally run the aggregation
// against isolated real MySQL/PostgreSQL databases.
func TestPerformanceAggregationAndFlush(t *testing.T) {
	for _, dialect := range []struct{ name, env string }{
		{"sqlite", ""}, {"mysql", "TEST_PERF_MYSQL_DSN"}, {"postgres", "TEST_PERF_POSTGRES_DSN"},
	} {
		t.Run(dialect.name, func(t *testing.T) {
			dsn := ""
			if dialect.env != "" {
				dsn = os.Getenv(dialect.env)
				if dsn == "" {
					t.Skip("isolated test database DSN is not configured")
				}
			}
			t.Setenv("SQL_DSN", dsn)
			oldDB, oldPath, oldMaster, oldRedis := model.DB, common.SQLitePath, common.IsMasterNode, common.RedisEnabled
			oldType, oldLogType := common.MainDatabaseType(), common.LogDatabaseType()
			common.SQLitePath, common.IsMasterNode, common.RedisEnabled = filepath.Join(t.TempDir(), "perf.db"), false, false
			hotBuckets.Clear()
			t.Cleanup(func() {
				model.DB, common.SQLitePath, common.IsMasterNode, common.RedisEnabled = oldDB, oldPath, oldMaster, oldRedis
				common.SetDatabaseTypes(oldType, oldLogType)
				hotBuckets.Clear()
			})
			require.NoError(t, model.InitDB())
			db := model.DB
			sqlDB, err := db.DB()
			require.NoError(t, err)
			t.Cleanup(func() { require.NoError(t, sqlDB.Close()) })
			require.NoError(t, db.Migrator().DropTable(&model.PerfMetric{}, &model.PerfMetricCheckpoint{}))
			require.NoError(t, db.AutoMigrate(&model.PerfMetric{}, &model.PerfMetricCheckpoint{}))
			versionQuery := "SELECT version()"
			if dialect.name == "sqlite" {
				versionQuery = "SELECT sqlite_version()"
			}
			var version string
			require.NoError(t, db.Raw(versionQuery).Scan(&version).Error)
			t.Logf("database version: %s", version)

			// Keep every read on the same side of the hour until we explicitly
			// advance the window. All in-memory samples are old enough to flush.
			now := time.Now().Truncate(time.Hour).Add(-time.Second)
			start, _ := queryWindow(now, 24)
			hour := now.Unix() - now.Unix()%3600 - 3600
			// Historical counters remain usable without reclassification or migration.
			for _, row := range []model.PerfMetric{
				{ModelName: "test-model", Group: "a", BucketTs: hour, RequestCount: 100, SuccessCount: 100, TotalLatencyMs: 100000, TtftCount: 100, TtftSumMs: 10000, OutputTokens: 200, GenerationMs: 40000},
				{ModelName: "test-model", Group: "inactive", BucketTs: hour, RequestCount: 100},
				{ModelName: "test-model", Group: "a", BucketTs: start - 3600, RequestCount: 100},
			} {
				require.NoError(t, model.UpsertPerfMetric(t.Context(), &row))
			}
			groups := []string{"a", "b"}

			RecordRelayResult(context.Background(), &relaycommon.RelayInfo{OriginModelName: "test-model", UsingGroup: "b", StartTime: now}, types.InitOpenAIError("unknown", 400))
			assert.Empty(t, mergedHotBuckets())
			businessRejected, err := querySummaryAllAt(t.Context(), now, 24, groups)
			require.NoError(t, err)
			require.NotNil(t, businessRejected.Summary)
			assert.Equal(t, 100.0, businessRejected.Summary.SuccessRate)

			failure := &atomicBucket{}
			failure.add(Sample{LatencyMs: 2000})
			hotBuckets.Store(bucketKey{model: "test-model", group: "b", bucketTs: hour}, failure)
			before, err := queryAt(t.Context(), now, QueryParams{Model: "test-model", Hours: 24, AllowedGroups: groups})
			require.NoError(t, err)
			require.NotNil(t, before.Summary)
			assert.Equal(t, Summary{SuccessRate: 99.01, AvgLatencyMs: 1009, AvgTps: 5}, *before.Summary)
			assert.Equal(t, start, before.WindowStart)
			require.Len(t, before.Series, 1)
			assert.Equal(t, hour, before.Series[0].Ts)
			assert.InDelta(t, 99.01, before.Series[0].SuccessRate, 0.01)
			require.Len(t, before.Groups, 2)

			summary, err := querySummaryAllAt(t.Context(), now, 24, groups)
			require.NoError(t, err)
			assert.Equal(t, before.Summary, summary.Summary)
			require.Len(t, summary.Models, 1)
			assert.Equal(t, 99.01, summary.Models[0].SuccessRate)
			assert.Equal(t, 99.01, summary.Models[0].RecentSuccessSeries[0].SuccessRate)
			encoded, err := common.Marshal(summary)
			require.NoError(t, err)
			assert.NotContains(t, string(encoded), "request_count")
			assert.NotContains(t, string(encoded), "success_count")

			require.NoError(t, Flush(t.Context()))
			require.NoError(t, Flush(t.Context()))
			after, err := queryAt(t.Context(), now, QueryParams{Model: "test-model", Hours: 24, AllowedGroups: groups})
			require.NoError(t, err)
			assert.Equal(t, before.Summary, after.Summary)
			assert.Equal(t, before.Series, after.Series)

			RecordRelayResult(context.Background(), &relaycommon.RelayInfo{OriginModelName: "test-model", UsingGroup: "a", StartTime: now}, types.InitOpenAIError("context_length_exceeded", 400))
			assert.Empty(t, mergedHotBuckets())
			after, err = queryAt(t.Context(), now, QueryParams{Model: "test-model", Hours: 24, AllowedGroups: groups})
			require.NoError(t, err)
			assert.Equal(t, before.Summary, after.Summary)
			onlyA, err := queryAt(t.Context(), now, QueryParams{Model: "test-model", Group: "a", Hours: 24, AllowedGroups: groups})
			require.NoError(t, err)
			assert.Equal(t, 100.0, onlyA.Summary.SuccessRate)
			empty, err := queryAt(t.Context(), now, QueryParams{Model: "missing", Hours: 24, AllowedGroups: groups})
			require.NoError(t, err)
			assert.Nil(t, empty.Summary)
			assert.Empty(t, empty.Series)

			require.NoError(t, model.UpsertPerfMetric(t.Context(), &model.PerfMetric{ModelName: "second-model", Group: "a", BucketTs: hour, RequestCount: 1}))
			combined, err := querySummaryAllAt(t.Context(), now, 24, groups)
			require.NoError(t, err)
			assert.Equal(t, 98.04, combined.Summary.SuccessRate)
			assert.Equal(t, 99.01, combined.Models[0].SuccessRate)

			t.Run("recent history is independent of the reporting window", func(t *testing.T) {
				for i := range 26 {
					require.NoError(t, model.UpsertPerfMetric(t.Context(), &model.PerfMetric{
						ModelName: "history-model", Group: "a", BucketTs: hour - int64(i+1)*6*3600,
						RequestCount: 1, SuccessCount: 1, TotalLatencyMs: 2000, OutputTokens: 50, GenerationMs: 1000,
					}))
				}
				for _, row := range []model.PerfMetric{
					{ModelName: "history-model", Group: "a", BucketTs: hour + 60, RequestCount: 100, SuccessCount: 100, TotalLatencyMs: 100000, OutputTokens: 2000, GenerationMs: 50000},
					{ModelName: "history-model", Group: "inactive", BucketTs: hour + 120, RequestCount: 100},
					{ModelName: "history-model", Group: "a", BucketTs: hour + 2*3600, RequestCount: 1},
					{ModelName: "history-idle", Group: "a", BucketTs: hour - 3*24*3600, RequestCount: 1, SuccessCount: 1, TotalLatencyMs: 6200, OutputTokens: 467, GenerationMs: 5000},
					{ModelName: "history-hidden", Group: "inactive", BucketTs: hour - 3*24*3600, RequestCount: 1},
				} {
					require.NoError(t, model.UpsertPerfMetric(t.Context(), &row))
				}
				require.NoError(t, db.Create(&model.PerfMetric{ModelName: "history-model", Group: "a", BucketTs: hour - 3600}).Error)
				hotFailure := &atomicBucket{}
				hotFailure.add(Sample{})
				hotBuckets.Store(bucketKey{model: "history-model", group: "b", bucketTs: hour + 120}, hotFailure)
				hotSuccess := &atomicBucket{}
				hotSuccess.add(Sample{Success: true})
				hotBuckets.Store(bucketKey{model: "history-hot", group: "a", bucketTs: hour}, hotSuccess)
				hiddenFailure := &atomicBucket{}
				hiddenFailure.add(Sample{})
				hotBuckets.Store(bucketKey{model: "history-hidden", group: "inactive", bucketTs: hour}, hiddenFailure)

				window, err := querySummaryAllAt(t.Context(), now, 24, groups)
				require.NoError(t, err)
				history, err := querySummaryAllAt(t.Context(), now, 24, groups, "history-model", "history-idle", "history-hidden", "history-hot", "missing")
				require.NoError(t, err)
				assert.Equal(t, window.WindowStart, history.WindowStart)
				assert.Equal(t, window.Summary, history.Summary)
				assert.ElementsMatch(t, window.Models, history.Models)
				summaries := lo.KeyBy(history.Models, func(m ModelSummary) string { return m.ModelName })
				active := summaries["history-model"]
				assert.Equal(t, int64(104), active.RequestCount)
				detail, err := queryAt(t.Context(), now, QueryParams{Model: "history-model", Hours: 24, AllowedGroups: groups})
				require.NoError(t, err)
				assert.Equal(t, &Summary{AvgLatencyMs: active.AvgLatencyMs, SuccessRate: active.SuccessRate, AvgTps: active.AvgTps}, detail.Summary)
				assert.NotContains(t, summaries, "history-idle")
				assert.NotContains(t, summaries, "history-hidden")
				points := history.RecentSuccessSeries["history-model"]
				require.Len(t, points, 24)
				expected := make([]SuccessRatePoint, 0, 24)
				for i := 23; i > 0; i-- {
					expected = append(expected, SuccessRatePoint{Ts: hour - int64(i)*6*3600, SuccessRate: 100})
				}
				expected = append(expected, SuccessRatePoint{Ts: hour, SuccessRate: 99.01})
				assert.Equal(t, expected, points)
				assert.Equal(t, []SuccessRatePoint{{Ts: hour - 3*24*3600, SuccessRate: 100}}, history.RecentSuccessSeries["history-idle"])
				assert.Equal(t, []SuccessRatePoint{{Ts: hour, SuccessRate: 100}}, history.RecentSuccessSeries["history-hot"])
				assert.Empty(t, history.RecentSuccessSeries["history-hidden"])
				assert.Empty(t, history.RecentSuccessSeries["missing"])

				week, err := querySummaryAllAt(t.Context(), now, 7*24, groups, "history-model")
				require.NoError(t, err)
				weekly := lo.KeyBy(week.Models, func(m ModelSummary) string { return m.ModelName })["history-model"]
				assert.Equal(t, int64(127), weekly.RequestCount)
				assert.Equal(t, points, week.RecentSuccessSeries["history-model"])

				denied, err := querySummaryAllAt(t.Context(), now, 24, []string{}, "history-model", "history-hidden")
				require.NoError(t, err)
				assert.Empty(t, denied.RecentSuccessSeries)
				require.NoError(t, Flush(t.Context()))
				persisted, err := querySummaryAllAt(t.Context(), now, 24, groups, "history-model", "history-hot")
				require.NoError(t, err)
				assert.ElementsMatch(t, window.Models, persisted.Models)
				assert.Equal(t, points, persisted.RecentSuccessSeries["history-model"])
				assert.Equal(t, history.RecentSuccessSeries["history-hot"], persisted.RecentSuccessSeries["history-hot"])

				next, err := querySummaryAllAt(t.Context(), now.Add(time.Second), 24, groups, "history-model")
				require.NoError(t, err)
				assert.Equal(t, start+3600, next.WindowStart)
				expected = append(expected[1:], SuccessRatePoint{Ts: hour + 2*3600, SuccessRate: 0})
				assert.Equal(t, expected, next.RecentSuccessSeries["history-model"])
			})

			t.Run("recent history stops at the 7 day boundary even with fewer than 24 samples", func(t *testing.T) {
				historyStart, _ := queryWindow(now, 7*24)
				for _, row := range []model.PerfMetric{
					{ModelName: "history-boundary", Group: "a", BucketTs: historyStart, RequestCount: 1, SuccessCount: 1},
					{ModelName: "history-boundary", Group: "a", BucketTs: historyStart - 3600, RequestCount: 1},
					{ModelName: "history-expired", Group: "a", BucketTs: historyStart - 3600, RequestCount: 1},
				} {
					require.NoError(t, model.UpsertPerfMetric(t.Context(), &row))
				}
				hotExpired := &atomicBucket{}
				hotExpired.add(Sample{Success: true})
				hotBuckets.Store(bucketKey{model: "history-hot-expired", group: "a", bucketTs: historyStart - 3600}, hotExpired)
				hotBoundary := &atomicBucket{}
				hotBoundary.add(Sample{Success: true})
				hotBuckets.Store(bucketKey{model: "history-hot-boundary", group: "a", bucketTs: historyStart}, hotBoundary)

				history, err := querySummaryAllAt(t.Context(), now, 24, groups, "history-boundary", "history-expired", "history-hot-expired", "history-hot-boundary")
				require.NoError(t, err)
				assert.Equal(t, []SuccessRatePoint{{Ts: historyStart, SuccessRate: 100}}, history.RecentSuccessSeries["history-boundary"])
				assert.Equal(t, []SuccessRatePoint{{Ts: historyStart, SuccessRate: 100}}, history.RecentSuccessSeries["history-hot-boundary"])
				assert.Empty(t, history.RecentSuccessSeries["history-expired"])
				assert.Empty(t, history.RecentSuccessSeries["history-hot-expired"])

				next, err := querySummaryAllAt(t.Context(), now.Add(time.Second), 24, groups, "history-boundary", "history-hot-boundary")
				require.NoError(t, err)
				assert.Empty(t, next.RecentSuccessSeries["history-boundary"])
				assert.Empty(t, next.RecentSuccessSeries["history-hot-boundary"])
			})

			t.Run("unavailable task duration leaves measured latency intact", func(t *testing.T) {
				const name, group = "latency-task", "latency-test"
				ts := time.Now().Unix()
				// This row has exactly the counters available before missing timings
				// were tracked. Include it in both the detail and catalog averages.
				require.NoError(t, model.UpsertPerfMetric(t.Context(), &model.PerfMetric{
					ModelName: name, Group: group, BucketTs: ts - ts%3600 - 3600,
					RequestCount: 1, SuccessCount: 1, TotalLatencyMs: 2000,
				}))
				for i, task := range []model.Task{
					{Status: model.TaskStatusSuccess, SubmitTime: ts - 10, FinishTime: ts},
					{Status: model.TaskStatusFailure, SubmitTime: ts, FinishTime: ts},
					{Status: model.TaskStatusSuccess, FinishTime: ts},
				} {
					task.Group = group
					task.Properties.OriginModelName = name
					RecordTaskResult(&task, nil)
					if i == 1 {
						// Persist one missing timing, then merge the next delta into it.
						require.NoError(t, Flush(t.Context()))
					}
				}
				// A real sub-millisecond response contributes a measured zero.
				Record(Sample{Model: name, Group: group, LatencyMs: 0, Success: true})
				for _, phase := range []string{"hot", "persisted"} {
					t.Run(phase, func(t *testing.T) {
						if phase == "persisted" {
							require.NoError(t, Flush(t.Context()))
						}
						detail, err := Query(t.Context(), QueryParams{Model: name, Group: group, Hours: 24})
						require.NoError(t, err)
						require.NotNil(t, detail.Summary)
						assert.Equal(t, Summary{AvgLatencyMs: 4000, SuccessRate: 80}, *detail.Summary)
						require.Len(t, detail.Groups, 1)
						assert.EqualValues(t, 4000, detail.Groups[0].AvgLatencyMs)
						assert.Equal(t, detail.Series, detail.Groups[0].Series)
						for _, point := range detail.Series {
							// A clock boundary can put the 10s and 0ms observations
							// in different buckets. A missing timing never dilutes them.
							assert.Contains(t, []int64{0, 2000, 5000, 10000}, point.AvgLatencyMs)
						}
						cards, err := QuerySummaryAll(t.Context(), 24, []string{group})
						require.NoError(t, err)
						require.Len(t, cards.Models, 1)
						assert.EqualValues(t, 5, cards.Models[0].RequestCount)
						assert.EqualValues(t, 4000, cards.Models[0].AvgLatencyMs)
						assert.Equal(t, detail.Summary, cards.Summary)
					})
				}
			})

			t.Run("flushing an open bucket persists only its new requests", func(t *testing.T) {
				recorded := Sample{Model: "open-model", Group: "a", Success: true, LatencyMs: 125}
				Record(recorded)
				require.NoError(t, Flush(t.Context()))
				rows, err := model.GetPerfMetrics(t.Context(), recorded.Model, recorded.Group, 0, time.Now().Unix())
				require.NoError(t, err)
				require.Len(t, rows, 1)
				assert.Equal(t, int64(1), rows[0].RequestCount)

				Record(recorded)
				settings := config.GlobalConfig.Get("perf_metrics_setting").(*perf_metrics_setting.PerfMetricsSetting)
				common.OptionMapRWMutex.Lock()
				wasEnabled := settings.Enabled
				settings.Enabled = false
				common.OptionMapRWMutex.Unlock()
				t.Cleanup(func() {
					common.OptionMapRWMutex.Lock()
					settings.Enabled = wasEnabled
					common.OptionMapRWMutex.Unlock()
				})
				Record(recorded)
				require.NoError(t, Flush(t.Context()))
				require.NoError(t, Flush(t.Context()))
				rows, err = model.GetPerfMetrics(t.Context(), recorded.Model, recorded.Group, 0, time.Now().Unix())
				require.NoError(t, err)
				var requests, latency int64
				for _, row := range rows {
					requests += row.RequestCount
					latency += row.TotalLatencyMs
				}
				assert.Equal(t, int64(2), requests)
				assert.Equal(t, int64(250), latency)
			})

			t.Run("a canceled reader releases the transfer lock", func(t *testing.T) {
				ctx, cancel := context.WithCancel(t.Context())
				defer cancel()
				name := "transfer-cancel"
				callback := db.Callback().Query()
				require.NoError(t, callback.Before("gorm:query").Register(name, func(tx *gorm.DB) {
					cancel()
				}))
				_, err := Query(ctx, QueryParams{Model: name, Hours: 24})
				require.NoError(t, callback.Remove(name))
				require.ErrorIs(t, err, context.Canceled)
				_, err = QuerySummaryAll(ctx, 24, nil, name)
				require.ErrorIs(t, err, context.Canceled)
				require.NoError(t, Flush(t.Context()))
			})

			t.Run("a flush cannot move a sample between a reader's SQL and memory reads", func(t *testing.T) {
				name := "transfer-read"
				Record(Sample{Model: name, Group: "a", Success: true, LatencyMs: 200})
				callback := db.Callback().Query()
				// Both readers first run a database query. At the end of that
				// query the sample is still only in memory. A shutdown flush
				// must respect its deadline while the snapshot is still open.
				var interrupted bool
				require.NoError(t, callback.After("gorm:query").Register(name, func(tx *gorm.DB) {
					if !interrupted {
						interrupted = true
						ctx, cancel := context.WithTimeout(t.Context(), 50*time.Millisecond)
						defer cancel()
						assert.ErrorIs(t, Flush(ctx), context.DeadlineExceeded)
					}
				}))
				t.Cleanup(func() { assert.NoError(t, callback.Remove(name)) })
				detail, err := Query(t.Context(), QueryParams{Model: name, Hours: 24})
				require.NoError(t, err)
				assert.True(t, interrupted)
				assert.Equal(t, &Summary{AvgLatencyMs: 200, SuccessRate: 100}, detail.Summary)
				interrupted = false
				cards, err := QuerySummaryAll(t.Context(), 24, nil, name)
				require.NoError(t, err)
				assert.True(t, interrupted)
				card := lo.KeyBy(cards.Models, func(m ModelSummary) string { return m.ModelName })[name]
				assert.Equal(t, int64(1), card.RequestCount)
				require.Len(t, cards.RecentSuccessSeries[name], 1)
				assert.Equal(t, 100.0, cards.RecentSuccessSeries[name][0].SuccessRate)
			})

			for _, outcome := range []string{"commit", "rollback"} {
				t.Run("lost acknowledgement after "+outcome, func(t *testing.T) {
					name := "transfer-ack-" + outcome
					Record(Sample{Model: name, Group: "a", Success: true, LatencyMs: 200, OutputTokens: 10, GenerationMs: 100})
					broken := db.WithContext(t.Context())
					broken.Statement.ConnPool = lostMetricAckPool{sqlDB, outcome == "rollback"}
					model.DB = broken
					err := Flush(t.Context())
					model.DB = db
					require.ErrorContains(t, err, "metrics commit acknowledgement lost")
					Record(Sample{Model: name, Group: "a", LatencyMs: 400})
					for range 2 {
						cards, err := QuerySummaryAll(t.Context(), 24, nil, name)
						require.NoError(t, err)
						card := lo.KeyBy(cards.Models, func(m ModelSummary) string { return m.ModelName })[name]
						assert.Equal(t, int64(2), card.RequestCount)
						detail, err := Query(t.Context(), QueryParams{Model: name, Hours: 24})
						require.NoError(t, err)
						assert.Equal(t, &Summary{AvgLatencyMs: 300, SuccessRate: 50, AvgTps: 100}, detail.Summary)
						require.NoError(t, Flush(t.Context()))
					}
				})
			}

			t.Run("recording during a failed write preserves both deltas on retry", func(t *testing.T) {
				name := "transfer-retry"
				Record(Sample{Model: name, Group: "a", Success: true, LatencyMs: 200})
				writeErr := errors.New("test write failure")
				callback := db.Callback().Create()
				require.NoError(t, callback.Before("gorm:begin_transaction").Register(name, func(tx *gorm.DB) {
					metric, ok := tx.Statement.Dest.(*model.PerfMetric)
					if ok && metric.ModelName == name {
						Record(Sample{Model: name, Group: "a", LatencyMs: 400})
						_ = tx.AddError(writeErr)
					}
				}))
				err := Flush(t.Context())
				require.NoError(t, callback.Remove(name))
				require.ErrorIs(t, err, writeErr)
				detail, err := Query(t.Context(), QueryParams{Model: name, Hours: 24})
				require.NoError(t, err)
				assert.Equal(t, &Summary{AvgLatencyMs: 300, SuccessRate: 50}, detail.Summary)

				require.NoError(t, Flush(t.Context()))
				rows, err := model.GetPerfMetrics(t.Context(), name, "a", 0, time.Now().Unix())
				require.NoError(t, err)
				var requests, successes int64
				for _, row := range rows {
					requests += row.RequestCount
					successes += row.SuccessCount
				}
				assert.Equal(t, int64(2), requests)
				assert.Equal(t, int64(1), successes)
			})

			t.Run("replicas publish the same measurements between flushes", func(t *testing.T) {
				const name = "replica-model"
				previous := common.NodeName
				common.NodeName = "metrics-writer"
				t.Cleanup(func() { common.NodeName = previous })
				require.NoError(t, db.AutoMigrate(&model.SystemInstance{}))
				peer := model.SystemInstance{NodeName: "metrics-reader", LastSeenAt: time.Now().Unix()}
				require.NoError(t, db.Create(&peer).Error)
				t.Cleanup(func() { assert.NoError(t, db.Delete(&peer).Error) })
				Record(Sample{Model: name, Group: "a", Success: true, LatencyMs: 200})
				require.NoError(t, Flush(t.Context()))
				Record(Sample{Model: name, Group: "a", LatencyMs: 400})
				for _, expected := range []float64{100, 50} {
					detail, err := Query(t.Context(), QueryParams{Model: name, Hours: 24})
					require.NoError(t, err)
					require.NotNil(t, detail.Summary)
					assert.Equal(t, expected, detail.Summary.SuccessRate)
					cards, err := QuerySummaryAll(t.Context(), 24, nil, name)
					require.NoError(t, err)
					card := lo.KeyBy(cards.Models, func(m ModelSummary) string { return m.ModelName })[name]
					assert.Equal(t, expected, card.SuccessRate)
					assert.Equal(t, detail.Summary.AvgLatencyMs, card.AvgLatencyMs)
					assert.Equal(t, card.RecentSuccessSeries, cards.RecentSuccessSeries[name])
					require.NoError(t, Flush(t.Context()))
				}
			})

			t.Run("a late retry cannot restore expired measurements", func(t *testing.T) {
				const name = "expired-transfer"
				old := time.Now().Add(-48 * time.Hour).Unix()
				bucket := &atomicBucket{}
				bucket.add(Sample{Success: true, LatencyMs: 200})
				hotBuckets.Store(bucketKey{model: name, group: "a", bucketTs: old}, bucket)
				broken := db.WithContext(t.Context())
				broken.Statement.ConnPool = lostMetricAckPool{sqlDB, false}
				model.DB = broken
				err := Flush(t.Context())
				model.DB = db
				require.ErrorContains(t, err, "metrics commit acknowledgement lost")

				// Another instance enforces retention while this writer is offline.
				settings := config.GlobalConfig.Get("perf_metrics_setting").(*perf_metrics_setting.PerfMetricsSetting)
				common.OptionMapRWMutex.Lock()
				was := settings.RetentionDays
				settings.RetentionDays = 1
				common.OptionMapRWMutex.Unlock()
				t.Cleanup(func() {
					common.OptionMapRWMutex.Lock()
					settings.RetentionDays = was
					common.OptionMapRWMutex.Unlock()
				})
				require.NoError(t, db.Model(&model.PerfMetricCheckpoint{}).Where("writer_id = ?", metricWriter).
					UpdateColumn("updated_at", old).Error)
				require.NoError(t, model.DeletePerfMetricsBefore(t.Context(), time.Now().Add(-24*time.Hour).Unix()))
				detail, err := Query(t.Context(), QueryParams{Model: name, Hours: 7 * 24})
				require.NoError(t, err)
				assert.Nil(t, detail.Summary)
				require.NoError(t, Flush(t.Context()))
				rows, err := model.GetPerfMetrics(t.Context(), name, "a", 0, time.Now().Unix())
				require.NoError(t, err)
				assert.Empty(t, rows)
			})
		})
	}
}

func TestBucketPublishesWholeSamples(t *testing.T) {
	const count = 10000
	sample := Sample{Success: true, LatencyMs: 7, HasTtft: true, TtftMs: 2, OutputTokens: 3, GenerationMs: 5}
	expected := func(n int64) counters {
		return counters{requestCount: n, successCount: n, totalLatencyMs: 7 * n, ttftCount: n, ttftSumMs: 2 * n, outputTokens: 3 * n, generationMs: 5 * n}
	}
	for _, op := range []string{"snapshot", "drain"} {
		t.Run(op, func(t *testing.T) {
			var bucket atomicBucket
			done := make(chan struct{})
			go func() {
				defer close(done)
				for range count {
					bucket.add(sample)
				}
			}()
			t.Cleanup(func() { <-done })
			var drained int64
			for range count {
				var got counters
				if op == "snapshot" {
					got = bucket.snapshot()
				} else {
					got = bucket.drain()
					drained += got.requestCount
				}
				if got != expected(got.requestCount) {
					require.Equal(t, expected(got.requestCount), got)
				}
			}
			<-done
			remaining := bucket.drain()
			assert.Equal(t, expected(count-drained), remaining)
			bucket.addCounters(remaining)
			assert.Equal(t, remaining, bucket.snapshot())
		})
	}
}

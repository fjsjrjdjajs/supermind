package perfmetrics

import (
	"context"
	"sync"
)

type Store interface {
	Record(sample Sample)
	Query(ctx context.Context, params QueryParams) (QueryResult, error)
}

type Sample struct {
	Model        string
	Group        string
	LatencyMs    int64 // Negative when elapsed time is unavailable.
	TtftMs       int64
	HasTtft      bool
	Success      bool
	OutputTokens int64
	GenerationMs int64
}

type QueryParams struct {
	Model string
	Group string
	Hours int
	// AllowedGroups restricts both the per-group results and the model summary;
	// nil allows every group.
	AllowedGroups []string
}

// Summary is the request-weighted aggregate over every bucket in the window.
type Summary struct {
	AvgLatencyMs int64   `json:"avg_latency_ms"`
	SuccessRate  float64 `json:"success_rate"`
	AvgTps       float64 `json:"avg_tps"`
}

type BucketPoint struct {
	Ts           int64   `json:"ts"`
	AvgTtftMs    int64   `json:"avg_ttft_ms"`
	AvgLatencyMs int64   `json:"avg_latency_ms"`
	SuccessRate  float64 `json:"success_rate"`
	AvgTps       float64 `json:"avg_tps"`
}

type GroupResult struct {
	Group               string             `json:"group"`
	AvgTtftMs           int64              `json:"avg_ttft_ms"`
	AvgLatencyMs        int64              `json:"avg_latency_ms"`
	SuccessRate         float64            `json:"success_rate"`
	AvgTps              float64            `json:"avg_tps"`
	Series              []BucketPoint      `json:"series"`
	HourlySuccessSeries []SuccessRatePoint `json:"hourly_success_series,omitempty"`
}

type QueryResult struct {
	ChannelTestsUnavailable bool          `json:"channel_tests_unavailable,omitempty"`
	ChannelTests            *QueryResult  `json:"channel_tests,omitempty"`
	SampleCount             int64         `json:"sample_count,omitempty"`
	ModelName               string        `json:"model_name"`
	SeriesSchema            string        `json:"series_schema"`
	BucketSeconds           int64         `json:"bucket_seconds"`
	Summary                 *Summary      `json:"summary"`
	Series                  []BucketPoint `json:"series"`
	HourlySeries            []BucketPoint `json:"hourly_series,omitempty"`
	WindowStart             int64         `json:"window_start"`
	WindowEnd               int64         `json:"window_end"`
	Groups                  []GroupResult `json:"groups"`
}

type SuccessRatePoint struct {
	Ts          int64   `json:"ts"`
	SuccessRate float64 `json:"success_rate"`
}

type ModelSummary struct {
	SampleCount         int64              `json:"sample_count,omitempty"`
	ModelName           string             `json:"model_name"`
	AvgLatencyMs        int64              `json:"avg_latency_ms"`
	SuccessRate         float64            `json:"success_rate"`
	AvgTps              float64            `json:"avg_tps"`
	RecentSuccessSeries []SuccessRatePoint `json:"recent_success_series,omitempty"`
	RequestCount        int64              `json:"-"`
}

type SummaryAllResult struct {
	ChannelTestsUnavailable bool              `json:"channel_tests_unavailable,omitempty"`
	ChannelTests            *SummaryAllResult `json:"channel_tests,omitempty"`
	Summary                 *Summary          `json:"summary"`
	WindowStart             int64             `json:"window_start"`
	WindowEnd               int64             `json:"window_end"`
	Models                  []ModelSummary    `json:"models"`
	// RecentSuccessSeries contains up to 24 nonempty hours from the last 7 days,
	// including requested models with no traffic in the summary window.
	RecentSuccessSeries map[string][]SuccessRatePoint `json:"recent_success_series,omitempty"`
}

type bucketKey struct {
	model    string
	group    string
	bucketTs int64
}

type counters struct {
	requestCount        int64
	successCount        int64
	totalLatencyMs      int64
	missingLatencyCount int64
	ttftSumMs           int64
	ttftCount           int64
	outputTokens        int64
	generationMs        int64
}

// A request and all of its measurements must land in the same snapshot
// or flush. Independent atomic counters can split one sample across two.
type atomicBucket struct {
	mu    sync.Mutex
	total counters
}

func (b *atomicBucket) add(sample Sample) {
	b.mu.Lock()
	defer b.mu.Unlock()
	b.total.requestCount++
	if sample.Success {
		b.total.successCount++
	}
	if sample.LatencyMs < 0 {
		b.total.missingLatencyCount++
	} else {
		b.total.totalLatencyMs += sample.LatencyMs
	}
	if sample.HasTtft && sample.TtftMs >= 0 {
		b.total.ttftSumMs += sample.TtftMs
		b.total.ttftCount++
	}
	if sample.OutputTokens > 0 && sample.GenerationMs > 0 {
		b.total.outputTokens += sample.OutputTokens
		b.total.generationMs += sample.GenerationMs
	}
}

func (b *atomicBucket) snapshot() counters {
	b.mu.Lock()
	defer b.mu.Unlock()
	return b.total
}

func (b *atomicBucket) drain() counters {
	b.mu.Lock()
	defer b.mu.Unlock()
	drained := b.total
	b.total = counters{}
	return drained
}

func (b *atomicBucket) addCounters(c counters) {
	b.mu.Lock()
	defer b.mu.Unlock()
	b.total.merge(c)
}

// Restore and aggregate the whole sample, including each metric's denominator.
func (total *counters) merge(c counters) {
	total.requestCount += c.requestCount
	total.successCount += c.successCount
	total.totalLatencyMs += c.totalLatencyMs
	total.missingLatencyCount += c.missingLatencyCount
	total.ttftSumMs += c.ttftSumMs
	total.ttftCount += c.ttftCount
	total.outputTokens += c.outputTokens
	total.generationMs += c.generationMs
}

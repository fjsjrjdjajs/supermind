package perfmetrics

import (
	"context"

	"github.com/SuperMind/supermind/model"
)

// Reports use UTC hour labels, while each test has an exact completion time.
// Filter before grouping so a daily probe taken at 12:45 stays visible until
// 12:45 the next day, including the partial first hour of the chart.
func testWindow(start, end int64) (firstHour, firstSample int64) {
	hours := min(24, (end-start)/3600+1)
	firstSample = end - hours*3600 + 1
	return firstSample - firstSample%3600, firstSample
}

func testCounters(row model.ChannelTestBucket) counters {
	return counters{
		requestCount:   row.RequestCount,
		successCount:   row.SuccessCount,
		totalLatencyMs: row.TotalLatencyMs,
		ttftSumMs:      row.TtftSumMs,
		ttftCount:      row.TtftCount,
		outputTokens:   row.OutputTokens,
		generationMs:   row.GenerationMs,
	}
}

// IncludeChannelTests adds independent, route-scoped measurements. It never
// raises the request count, traffic ranking, or success rate of actual traffic.
func (r *SummaryAllResult) IncludeChannelTests(ctx context.Context, groups []string) error {
	start, from := testWindow(r.WindowStart, r.WindowEnd)
	rows, err := model.GetChannelTestBuckets(ctx, "", groups, from, r.WindowEnd)
	if err != nil || len(rows) == 0 {
		return err
	}
	buckets := map[string]map[int64]counters{}
	for _, row := range rows {
		mergeModelBucket(buckets, row.ModelName, row.BucketTs, testCounters(row))
	}
	summary, models := summarizeModels(buckets)
	for i := range models {
		models[i].SampleCount = models[i].RequestCount
	}
	r.ChannelTests = &SummaryAllResult{
		Summary: summary, Models: models, WindowStart: start, WindowEnd: r.WindowEnd,
	}
	return nil
}

func (r *QueryResult) IncludeChannelTests(ctx context.Context, groups []string) error {
	start, from := testWindow(r.WindowStart, r.WindowEnd)
	rows, err := model.GetChannelTestBuckets(ctx, r.ModelName, groups, from, r.WindowEnd)
	if err != nil || len(rows) == 0 {
		return err
	}
	byGroup := map[string]map[int64]counters{}
	byModel := map[string]map[int64]counters{}
	type routeBucket struct {
		channel int
		ts      int64
	}
	seen := make(map[routeBucket]bool)
	var count int64
	for _, row := range rows {
		value := testCounters(row)
		mergeModelBucket(byGroup, row.Group, row.BucketTs, value)
		key := routeBucket{row.ChannelID, row.BucketTs}
		if !seen[key] {
			seen[key] = true
			count += value.requestCount
			mergeModelBucket(byModel, row.ModelName, row.BucketTs, value)
		}
	}
	result := modelPerformance(r.ModelName, byModel[r.ModelName], byGroup)
	result.WindowStart, result.WindowEnd = start, r.WindowEnd
	result.BucketSeconds, result.SampleCount = r.BucketSeconds, count
	r.ChannelTests = &result
	return nil
}

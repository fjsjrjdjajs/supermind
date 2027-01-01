package model

import (
	"context"
	"time"

	"github.com/SuperMind/supermind/common"
	"github.com/SuperMind/supermind/setting/model_setting"
)

// ChannelTestMetric is one observation of a specific route. It has no user,
// prompt, response body or charge. Only the last day is used by the catalog.
type ChannelTestMetric struct {
	ID              int64 `gorm:"primaryKey"`
	ChannelID       int
	CatalogEditedAt int64
	PassThrough     bool
	ModelName       string `gorm:"size:255"`
	MeasuredAt      int64  `gorm:"index"`
	BucketTs        int64
	Success         bool
	LatencyMs       int64
	TtftMs          int64
	OutputTokens    int64
	GenerationMs    int64
}

func (sample *ChannelTestMetric) Record(ctx context.Context) error {
	return DB.WithContext(ctx).Create(sample).Error
}

func DeleteExpiredChannelTestMetrics(ctx context.Context) error {
	return DB.WithContext(ctx).Where("measured_at <= ?", time.Now().Add(-24*time.Hour).Unix()).Delete(&ChannelTestMetric{}).Error
}

type ChannelTestBucket struct {
	ChannelID      int
	ModelName      string
	Group          string
	BucketTs       int64
	RequestCount   int64
	SuccessCount   int64
	TotalLatencyMs int64
	TtftSumMs      int64
	TtftCount      int64
	OutputTokens   int64
	GenerationMs   int64
}

// A channel can serve several groups. For the summary, EXISTS counts each
// check once. Details also need the groups to which each route belongs.
func GetChannelTestBuckets(ctx context.Context, name string, groups []string, start, end int64) ([]ChannelTestBucket, error) {
	if groups != nil && len(groups) == 0 {
		return nil, nil
	}
	db := DB.WithContext(ctx)
	query := db.Table("channel_test_metrics AS sample").
		Joins("JOIN channels AS ch ON ch.id = sample.channel_id AND COALESCE(ch.catalog_edited_at, 0) = sample.catalog_edited_at").
		Where("ch.status = ? AND sample.pass_through = ?", common.ChannelStatusEnabled, model_setting.IsPassThroughRequestEnabled()).
		Where("sample.measured_at BETWEEN ? AND ?", start, end)
	route := "a.channel_id = sample.channel_id AND a.model = sample.model_name AND " +
		exactPerfMetricColumn("a.model") + " = " + exactPerfMetricColumn("sample.model_name")
	visible := db.Table("abilities AS a").Where("a.enabled = ?", true)
	if groups != nil {
		visible = visible.Where(exactPerfMetricColumn("a."+commonGroupCol)+" IN ?", groups)
	}
	keys := "sample.channel_id, sample.model_name, sample.bucket_ts"
	if name == "" {
		query = query.Where("EXISTS (?)", visible.Select("1").Where(route))
	} else {
		query = query.Joins("JOIN (?) AS a ON "+route, visible.Select("channel_id, model, "+commonGroupCol)).
			Where("sample.model_name = ? AND "+exactPerfMetricColumn("sample.model_name")+" = ?", name, name)
		keys += ", a." + commonGroupCol
	}
	var rows []ChannelTestBucket
	err := query.Select(keys + `,
		COUNT(*) AS request_count,
		SUM(CASE WHEN sample.success THEN 1 ELSE 0 END) AS success_count,
		SUM(sample.latency_ms) AS total_latency_ms,
		SUM(sample.ttft_ms) AS ttft_sum_ms,
		SUM(CASE WHEN sample.ttft_ms > 0 THEN 1 ELSE 0 END) AS ttft_count,
		SUM(sample.output_tokens) AS output_tokens,
		SUM(sample.generation_ms) AS generation_ms`).Group(keys).Scan(&rows).Error
	return rows, err
}

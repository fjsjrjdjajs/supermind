package model

import (
	"context"
	"errors"

	"github.com/SuperMind/supermind/common"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

// PerfMetric stores aggregated relay performance metrics for the model square.
type PerfMetric struct {
	Id             int    `json:"id" gorm:"primaryKey"`
	ModelName      string `json:"model_name" gorm:"size:255;uniqueIndex:idx_perf_model_group_bucket,priority:1"`
	Group          string `json:"group" gorm:"column:group;size:64;uniqueIndex:idx_perf_model_group_bucket,priority:2"`
	BucketTs       int64  `json:"bucket_ts" gorm:"uniqueIndex:idx_perf_model_group_bucket,priority:3;index:idx_perf_bucket_ts"`
	RequestCount   int64  `json:"-" gorm:"default:0"`
	SuccessCount   int64  `json:"-" gorm:"default:0"`
	TotalLatencyMs int64  `json:"-" gorm:"default:0"`
	// Older aggregates did not distinguish missing timing from a measured zero.
	// Their default missing count preserves the historical average.
	MissingLatencyCount int64 `json:"-" gorm:"default:0"`
	TtftSumMs           int64 `json:"-" gorm:"default:0"`
	TtftCount           int64 `json:"-" gorm:"default:0"`
	OutputTokens        int64 `json:"-" gorm:"default:0"`
	GenerationMs        int64 `json:"-" gorm:"default:0"`
}

func (PerfMetric) TableName() string {
	return "perf_metrics"
}

// A bucket key must have the same identity in SQL as in the in-memory map.
// A case-sensitive linguistic collation can still equate distinct Unicode
// spellings, and older MySQL binary collations ignore trailing spaces.
func migratePerfMetricKeyCollations(db *gorm.DB) error {
	if !common.UsingMainDatabase(common.DatabaseTypeMySQL) {
		return nil
	}
	table := (PerfMetric{}).TableName()
	var columns []struct {
		DataType         string
		CharacterSetName string
		CollationName    string
	}
	err := db.Table("information_schema.COLUMNS").
		Select("DATA_TYPE AS data_type, CHARACTER_SET_NAME AS character_set_name, COLLATION_NAME AS collation_name").
		Where("TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME IN ?", table, []string{"model_name", "group"}).
		Scan(&columns).Error
	if err != nil {
		return err
	}
	if len(columns) != 2 {
		return errors.New("missing perf_metrics key columns")
	}
	exact, convertCharset := true, false
	for _, column := range columns {
		if column.DataType == "varbinary" || column.CollationName == "utf8mb4_0900_bin" {
			continue
		}
		exact = false
		convertCharset = convertCharset || column.CharacterSetName != "utf8mb4"
	}
	if exact {
		return nil
	}
	var noPadBinary bool
	if err := db.Raw("SELECT COUNT(*) FROM information_schema.COLLATIONS WHERE COLLATION_NAME = 'utf8mb4_0900_bin'").Row().Scan(&noPadBinary); err != nil {
		return err
	}
	rowFormat, err := mysqlWideIndexRowFormat(db, table)
	if err != nil {
		return err
	}
	if noPadBinary {
		return db.Exec("ALTER TABLE ? "+rowFormat+"CONVERT TO CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_bin", clause.Table{Name: table}).Error
	}
	// MySQL 5.7 has no exact text collation. Preserve each UTF-8 byte in
	// the index (four bytes per character), converting legacy text first.
	if convertCharset {
		if err := db.Exec("ALTER TABLE ? "+rowFormat+"CONVERT TO CHARACTER SET utf8mb4 COLLATE utf8mb4_bin", clause.Table{Name: table}).Error; err != nil {
			return err
		}
		rowFormat = ""
	}
	return db.Exec("ALTER TABLE ? "+rowFormat+"MODIFY COLUMN model_name VARBINARY(1020), MODIFY COLUMN "+commonGroupCol+" VARBINARY(256)", clause.Table{Name: table}).Error
}

// PerfMetricCheckpoint retains only the last transfer by each running
// process. A network error from COMMIT does not tell us whether the counters
// were added. Replaying a committed increment would count every request twice.
type PerfMetricCheckpoint struct {
	WriterID  string `gorm:"primaryKey;size:32"`
	BatchID   string `gorm:"size:32;not null"`
	UpdatedAt int64  `gorm:"index"`
}

// Write atomically advances a writer's checkpoint with its counters. Only a
// failure after both statements completed requires checking the commit.
func (cp *PerfMetricCheckpoint) Write(ctx context.Context, metric *PerfMetric) (uncertain bool, err error) {
	ready := false
	err = DB.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		if err := upsertPerfMetric(tx, metric); err != nil {
			return err
		}
		if err := tx.Clauses(clause.OnConflict{UpdateAll: true}).Create(cp).Error; err != nil {
			return err
		}
		ready = true
		return nil
	})
	return ready && err != nil, err
}

// Committed waits for any in-flight transaction on the same writer. Even if
// it was that process's first batch, the unique key serializes the two writes.
func (cp PerfMetricCheckpoint) Committed(ctx context.Context) (bool, error) {
	db := DB.WithContext(ctx)
	current := PerfMetricCheckpoint{WriterID: cp.WriterID}
	if err := db.Clauses(clause.OnConflict{
		Columns:   []clause.Column{{Name: "writer_id"}},
		DoUpdates: clause.AssignmentColumns([]string{"writer_id"}),
	}).Create(&current).Error; err != nil {
		return false, err
	}
	if err := db.Take(&current).Error; err != nil {
		return false, err
	}
	return current.BatchID == cp.BatchID, nil
}

// RetirePerfMetricWriter runs only after a clean final flush. An arbitrary
// TTL could remove the proof of a commit while an instance is disconnected.
func RetirePerfMetricWriter(ctx context.Context, writerID string) error {
	return DB.WithContext(ctx).Where("writer_id = ?", writerID).Delete(&PerfMetricCheckpoint{}).Error
}

func UpsertPerfMetric(ctx context.Context, metric *PerfMetric) error {
	if metric == nil || metric.RequestCount == 0 {
		return nil
	}
	return upsertPerfMetric(DB.WithContext(ctx), metric)
}

func upsertPerfMetric(db *gorm.DB, metric *PerfMetric) error {
	return db.Clauses(clause.OnConflict{
		Columns: []clause.Column{
			{Name: "model_name"},
			{Name: "group"},
			{Name: "bucket_ts"},
		},
		DoUpdates: clause.Assignments(map[string]any{
			"request_count":         gorm.Expr("perf_metrics.request_count + ?", metric.RequestCount),
			"success_count":         gorm.Expr("perf_metrics.success_count + ?", metric.SuccessCount),
			"total_latency_ms":      gorm.Expr("perf_metrics.total_latency_ms + ?", metric.TotalLatencyMs),
			"missing_latency_count": gorm.Expr("perf_metrics.missing_latency_count + ?", metric.MissingLatencyCount),
			"ttft_sum_ms":           gorm.Expr("perf_metrics.ttft_sum_ms + ?", metric.TtftSumMs),
			"ttft_count":            gorm.Expr("perf_metrics.ttft_count + ?", metric.TtftCount),
			"output_tokens":         gorm.Expr("perf_metrics.output_tokens + ?", metric.OutputTokens),
			"generation_ms":         gorm.Expr("perf_metrics.generation_ms + ?", metric.GenerationMs),
		}),
	}).Create(metric).Error
}

// Metric keys have the same case-sensitive identity as the in-memory buckets
// and the viewer's allowed groups, regardless of the database collation.
func exactPerfMetricColumn(column string) string {
	switch {
	case common.UsingMainDatabase(common.DatabaseTypeMySQL):
		return "CAST(" + column + " AS BINARY)"
	case common.UsingMainDatabase(common.DatabaseTypePostgreSQL):
		return column + ` COLLATE "C"`
	default:
		return column + " COLLATE BINARY"
	}
}

func perfMetricsForModel(ctx context.Context, modelName string) *gorm.DB {
	// Keep the ordinary equality for the model index.
	return DB.WithContext(ctx).Model(&PerfMetric{}).Where("model_name = ? AND "+exactPerfMetricColumn("model_name")+" = ?", modelName, modelName)
}

func GetPerfMetrics(ctx context.Context, modelName string, group string, startTs int64, endTs int64) ([]PerfMetric, error) {
	var metrics []PerfMetric
	query := perfMetricsForModel(ctx, modelName).Where("bucket_ts >= ? AND bucket_ts <= ?", startTs, endTs)
	if group != "" {
		query = query.Where(commonGroupCol+" = ? AND "+exactPerfMetricColumn(commonGroupCol)+" = ?", group, group)
	}
	err := query.Order("bucket_ts ASC").Find(&metrics).Error
	return metrics, err
}

type PerfMetricSummary struct {
	ModelName      string `json:"model_name"`
	RequestCount   int64  `json:"request_count"`
	SuccessCount   int64  `json:"success_count"`
	TotalLatencyMs int64  `json:"total_latency_ms"`
	OutputTokens   int64  `json:"output_tokens"`
	GenerationMs   int64  `json:"generation_ms"`
}

type PerfMetricSummaryBucket struct {
	ModelName           string `json:"model_name"`
	BucketTs            int64  `json:"bucket_ts"`
	RequestCount        int64  `json:"request_count"`
	SuccessCount        int64  `json:"success_count"`
	TotalLatencyMs      int64  `json:"total_latency_ms"`
	MissingLatencyCount int64  `json:"-"`
	OutputTokens        int64  `json:"output_tokens"`
	GenerationMs        int64  `json:"generation_ms"`
}

func GetPerfMetricsSummaryBucketsAll(ctx context.Context, startTs int64, endTs int64, groups []string) ([]PerfMetricSummaryBucket, error) {
	var summaries []PerfMetricSummaryBucket
	query := DB.WithContext(ctx).Model(&PerfMetric{}).
		Select("model_name, bucket_ts, SUM(request_count) as request_count, SUM(success_count) as success_count, SUM(total_latency_ms) as total_latency_ms, SUM(missing_latency_count) as missing_latency_count, SUM(output_tokens) as output_tokens, SUM(generation_ms) as generation_ms").
		Where("bucket_ts >= ? AND bucket_ts <= ?", startTs, endTs)
	if groups != nil {
		if len(groups) == 0 {
			return summaries, nil
		}
		query = query.Where(exactPerfMetricColumn(commonGroupCol)+" IN ?", groups)
	}
	err := query.
		Group("model_name, " + exactPerfMetricColumn("model_name") + ", bucket_ts").
		Having("SUM(request_count) > 0").
		Order("bucket_ts ASC").
		Find(&summaries).Error
	return summaries, err
}

// GetRecentPerfMetricSuccessBuckets reads the latest nonempty hours within
// the supplied history window, independently of the summary's reporting window.
func GetRecentPerfMetricSuccessBuckets(ctx context.Context, modelName string, startTs int64, endTs int64, groups []string, limit int) ([]PerfMetricSummaryBucket, error) {
	if modelName == "" || limit <= 0 || (groups != nil && len(groups) == 0) {
		return nil, nil
	}
	const hourBucket = "bucket_ts - (bucket_ts % 3600)"
	query := perfMetricsForModel(ctx, modelName).
		Select("model_name, "+hourBucket+" AS bucket_ts, SUM(request_count) AS request_count, SUM(success_count) AS success_count").
		Where("bucket_ts >= ? AND bucket_ts <= ? AND request_count > 0", startTs, endTs)
	if groups != nil {
		query = query.Where(commonGroupCol+" IN ? AND "+exactPerfMetricColumn(commonGroupCol)+" IN ?", groups, groups)
	}
	var buckets []PerfMetricSummaryBucket
	err := query.Group("model_name, " + hourBucket).
		Order("bucket_ts DESC").Limit(limit).Find(&buckets).Error
	return buckets, err
}

func DeletePerfMetricsBefore(ctx context.Context, cutoffTs int64) error {
	if cutoffTs <= 0 {
		return nil
	}
	db := DB.WithContext(ctx)
	if err := db.Where("bucket_ts < ?", cutoffTs).Delete(&PerfMetric{}).Error; err != nil {
		return err
	}
	// Writers that stopped abruptly leave at most one checkpoint. Delete it
	// only once its data is outside the configured retention period.
	return db.Where("updated_at < ?", cutoffTs).Delete(&PerfMetricCheckpoint{}).Error
}

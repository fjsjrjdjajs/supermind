package perf_metrics_setting

import (
	"github.com/SuperMind/supermind/common"
	"github.com/SuperMind/supermind/setting/config"
)

const (
	MinModelTestInterval     = 5
	MaxModelTestInterval     = 1440
	DefaultModelTestInterval = 60
)

type PerfMetricsSetting struct {
	Enabled           bool   `json:"enabled"`
	AutoTestModels    bool   `json:"auto_test_models"`
	ModelTestInterval int    `json:"model_test_interval"`
	FlushInterval     int    `json:"flush_interval"`
	BucketTime        string `json:"bucket_time"`
	RetentionDays     int    `json:"retention_days"`
}

var perfMetricsSetting = PerfMetricsSetting{
	Enabled:           true,
	FlushInterval:     5,
	ModelTestInterval: DefaultModelTestInterval,
	BucketTime:        "hour",
	RetentionDays:     0,
}

func init() {
	config.GlobalConfig.Register("perf_metrics_setting", &perfMetricsSetting)
}

func GetSetting() PerfMetricsSetting {
	common.OptionMapRWMutex.RLock()
	defer common.OptionMapRWMutex.RUnlock()
	return perfMetricsSetting
}

func GetBucketSeconds() int64 {
	switch GetSetting().BucketTime {
	case "minute":
		return 60
	case "5min":
		return 300
	case "hour":
		return 3600
	default:
		return 3600
	}
}

func GetFlushIntervalMinutes() int {
	return max(1, GetSetting().FlushInterval)
}

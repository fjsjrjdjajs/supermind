package service

import (
	"fmt"
	"testing"

	"github.com/SuperMind/supermind/model"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestRankingsSparseHistoryWithOthers(t *testing.T) {
	config, err := rankingConfig("week")
	require.NoError(t, err)
	day := config.bucketSize
	starts := rankingBucketStarts(0, 7*day-1, day)
	var totals []model.RankingQuotaTotal
	var buckets []model.RankingQuotaBucket
	meta := map[string]rankingModelMeta{}
	for i := range 13 {
		name := fmt.Sprintf("model-%d", i)
		if i == 0 {
			name = "Others"
		} else if i == 1 {
			name = "Others (2)"
		}
		n := int64(13-i) * 100
		totals = append(totals, model.RankingQuotaTotal{ModelName: name, TotalTokens: 3 * n})
		meta[name] = rankingModelMeta{vendor: name}
		for _, ts := range []int64{0, 5 * day, 6 * day} {
			buckets = append(buckets, model.RankingQuotaBucket{ModelName: name, Bucket: ts, Tokens: n})
		}
	}
	vendors := buildRankedVendors(totals, nil, 27300, meta, false)
	history := buildModelHistory(buckets, totals, meta, config, starts)
	vendorHistory := buildVendorShareHistory(buckets, vendors, 27300, meta, config, starts)
	require.Len(t, history.Models, 11)
	assert.Equal(t, "Others (3)", history.Models[10].Name)
	assert.True(t, history.Models[10].Remainder)
	assert.False(t, history.Models[0].Remainder)
	modelDaily, vendorDaily := map[string]int64{}, map[string]int64{}
	for _, p := range history.Points {
		modelDaily[p.Ts] += p.Tokens
		if p.Model == "Others" && p.Tokens != 0 {
			assert.EqualValues(t, 1300, p.Tokens)
		}
	}
	for _, p := range vendorHistory.Points {
		vendorDaily[p.Ts] += p.Tokens
	}
	require.Len(t, modelDaily, 7)
	for i, total := range []int64{9100, 0, 0, 0, 0, 9100, 9100} {
		ts := rankingBucketTs(int64(i) * day)
		assert.Equal(t, total, modelDaily[ts])
		assert.Equal(t, total, vendorDaily[ts])
	}
}

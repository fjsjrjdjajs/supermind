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
	for i := range 23 {
		name := fmt.Sprintf("model-%d", i)
		switch i {
		case 0:
			name = "Others"
		case 1:
			name = "Others (2)"
		}
		n := int64(23-i) * 100
		totals = append(totals, model.RankingQuotaTotal{ModelName: name, TotalTokens: 3 * n})
		meta[name] = rankingModelMeta{vendor: name}
		for _, ts := range []int64{0, 5 * day, 6 * day} {
			buckets = append(buckets, model.RankingQuotaBucket{ModelName: name, Bucket: ts, Tokens: n})
		}
	}
	// Every model in a full leaderboard must be selectable, including #11.
	firstTwenty := buildModelHistory(buckets[:60], totals[:20], meta, config, starts)
	require.Len(t, firstTwenty.Models, 20)
	for i, row := range firstTwenty.Models {
		assert.Equal(t, totals[i].ModelName, row.Name)
		assert.Equal(t, totals[i].TotalTokens, row.Total)
		assert.False(t, row.Remainder)
	}

	vendors := buildRankedVendors(totals, nil, 82800, meta, false)
	history := buildModelHistory(buckets, totals, meta, config, starts)
	vendorHistory := buildVendorShareHistory(buckets, vendors, 82800, meta, config, starts)
	require.Len(t, history.Models, 21)
	assert.Equal(t, firstTwenty.Models, history.Models[:20])
	assert.Equal(t, "Others (3)", history.Models[20].Name)
	assert.True(t, history.Models[20].Remainder)
	assert.EqualValues(t, 1800, history.Models[20].Total)
	assert.False(t, history.Models[0].Remainder)
	modelDaily, vendorDaily := map[string]int64{}, map[string]int64{}
	for _, p := range history.Points {
		modelDaily[p.Ts] += p.Tokens
		if p.Model == "Others" && p.Tokens != 0 {
			assert.EqualValues(t, 2300, p.Tokens)
		}
		if p.Model == "Others (3)" && p.Tokens != 0 {
			assert.EqualValues(t, 600, p.Tokens)
		}
	}
	for _, p := range vendorHistory.Points {
		vendorDaily[p.Ts] += p.Tokens
	}
	require.Len(t, modelDaily, 7)
	for i, total := range []int64{27600, 0, 0, 0, 0, 27600, 27600} {
		ts := rankingBucketTs(int64(i) * day)
		assert.Equal(t, total, modelDaily[ts])
		assert.Equal(t, total, vendorDaily[ts])
	}
}

package controller

import (
	"context"
	"errors"
	"io"
	"math"
	"net"
	"time"

	"github.com/MoeForge/moego/ojson"
	"github.com/SuperMind/supermind/model"
	relaycommon "github.com/SuperMind/supermind/relay/common"
	"github.com/SuperMind/supermind/relay/helper"
	"github.com/SuperMind/supermind/relaykit/types"
	"github.com/SuperMind/supermind/setting/perf_metrics_setting"
)

// Setup and conversion errors do not measure an upstream. A connection
// refusal, interrupted network read or upstream timeout does.
func channelTestTransportFailure(err error) bool {
	// The shared HTTP client sanitizes the URL and underlying dial error.
	var upstream *types.SuperMindError
	if errors.As(err, &upstream) && upstream.GetErrorCode() == types.ErrorCodeDoRequestFailed {
		return true
	}
	var networkErr *net.OpError
	return errors.As(err, &networkErr) || errors.Is(err, context.DeadlineExceeded) ||
		errors.Is(err, io.EOF) || errors.Is(err, io.ErrUnexpectedEOF)
}

// Inspect the final request after provider conversion and channel overrides.
// A manual test can have a larger limit than an unattended sweep permits.
func channelTestOutputLimit(body []byte, format types.RelayFormat) (limit int64, safeForSweep bool) {
	switch format {
	case types.RelayFormatEmbedding, types.RelayFormatRerank:
		return 0, true
	case types.RelayFormatOpenAI, types.RelayFormatOpenAIResponses, types.RelayFormatClaude, types.RelayFormatGemini:
	default:
		return 0, false
	}
	parsed := ojson.ParseBytes(body)
	for _, path := range []string{
		"max_tokens", "max_completion_tokens", "max_output_tokens", "generationConfig.maxOutputTokens",
		"generation_config.max_output_tokens", "inferenceConfig.maxTokens", "parameters.max_tokens", "options.num_predict",
	} {
		value := parsed.Get(path)
		if !value.Exists() {
			continue
		}
		if value.Type != ojson.Number || value.Num < 1 || value.Num > math.MaxInt32 || value.Num != float64(value.Int()) {
			return 0, false
		}
		limit = max(limit, value.Int())
	}
	return limit, limit > 0 && limit <= 16
}

// Bound test observations before aggregation. The original request limit
// is per choice and a channel override can change it before transmission.
func validChannelTestOutput(count int64) bool {
	if count <= 0 || uint64(count) > math.MaxUint {
		return false
	}
	tokens := uint(count)
	return !helper.ExceedsMaxTokensLimit(&tokens)
}

// Time only the upstream round trip, before writing logs or updating quota.
// A failed request never contributes partial output to the speed estimate.
func channelTestMeasurement(info *relaycommon.RelayInfo, sent, finished time.Time, success bool, tokens int) model.ChannelTestMetric {
	at := finished.Unix()
	sample := model.ChannelTestMetric{
		MeasuredAt: at,
		BucketTs:   at - at%perf_metrics_setting.GetBucketSeconds(),
		LatencyMs:  finished.Sub(sent).Milliseconds(),
		Success:    success,
	}
	if !success {
		return sample
	}
	switch info.RelayFormat {
	case types.RelayFormatOpenAI, types.RelayFormatOpenAIResponses, types.RelayFormatClaude, types.RelayFormatGemini:
	default:
		return sample
	}
	generation := sample.LatencyMs
	if info.IsStream && info.FirstResponseTime.After(sent) && !info.FirstResponseTime.After(finished) {
		sample.TtftMs = info.FirstResponseTime.Sub(sent).Milliseconds()
		generation = finished.Sub(info.FirstResponseTime).Milliseconds()
	}
	// Prefer reported output to estimates and total minus a missing prompt.
	output := info.PerformanceOutputTokens
	if output <= 0 {
		output = int64(tokens)
	}
	if generation > 0 && validChannelTestOutput(output) {
		sample.OutputTokens = output
		sample.GenerationMs = generation
	}
	return sample
}

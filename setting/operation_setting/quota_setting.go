package operation_setting

import (
	"fmt"
	"math"
	"strconv"

	"github.com/SuperMind/supermind/setting/config"
)

type QuotaSetting struct {
	EnableFreeModelPreConsume bool    `json:"enable_free_model_pre_consume"` // Reserve quota for free models.
	TrustQuotaUSD             float64 `json:"trust_quota_usd"`               // Wallet balance threshold for skipping reservations; zero disables the bypass.
	PreConsumeMultiplier      float64 `json:"pre_consume_multiplier"`        // Multiplier for the estimated token cost; affects only the reservation.
	// Output tokens reserved when the request sets no output limit. A request
	// that sets one reserves that limit instead. Zero reserves no output.
	PreConsumeCompletionTokens int `json:"pre_consume_completion_tokens"`
}

// MaxPreConsumeCompletionTokens bounds the default output reservation.
const MaxPreConsumeCompletionTokens = 1_000_000

// Default configuration.
var quotaSetting = QuotaSetting{
	EnableFreeModelPreConsume: true,
	// Disabled by default: a trusted request reserves nothing, so parallel
	// requests could each spend the whole balance.
	TrustQuotaUSD:              0,
	PreConsumeMultiplier:       1,
	PreConsumeCompletionTokens: 4096,
}

func init() {
	// Register with the global configuration manager.
	config.GlobalConfig.Register("quota_setting", &quotaSetting)
}

func GetQuotaSetting() *QuotaSetting {
	return &quotaSetting
}

// ValidateQuotaOption validates reservation settings before they are persisted.
func ValidateQuotaOption(key, value string) error {
	if key == "quota_setting.pre_consume_completion_tokens" {
		number, err := strconv.Atoi(value)
		if err != nil || number < 0 || number > MaxPreConsumeCompletionTokens {
			return fmt.Errorf("%s must be an integer between 0 and %d", key, MaxPreConsumeCompletionTokens)
		}
		return nil
	}
	if key != "quota_setting.trust_quota_usd" && key != "quota_setting.pre_consume_multiplier" {
		return nil
	}
	number, err := strconv.ParseFloat(value, 64)
	if err != nil || math.IsNaN(number) || math.IsInf(number, 0) || number < 0 {
		return fmt.Errorf("%s must be a finite non-negative number", key)
	}
	if key == "quota_setting.pre_consume_multiplier" && number == 0 {
		return fmt.Errorf("%s must be greater than zero", key)
	}
	return nil
}

// InputPreConsumeMultiplier rejects invalid runtime settings as well as invalid saves.
func InputPreConsumeMultiplier() (float64, error) {
	multiplier := quotaSetting.PreConsumeMultiplier
	if multiplier <= 0 || math.IsNaN(multiplier) || math.IsInf(multiplier, 0) {
		return 0, fmt.Errorf("pre-consume multiplier must be a finite number greater than zero")
	}
	return multiplier, nil
}

// CompletionTokensToReserve returns the output tokens a reservation covers:
// the request's own output limit, or the configured default when it sets none.
func CompletionTokensToReserve(requestLimit int) int {
	if requestLimit > 0 {
		return requestLimit
	}
	return min(max(quotaSetting.PreConsumeCompletionTokens, 0), MaxPreConsumeCompletionTokens)
}

package operation_setting

import (
	"github.com/SuperMind/supermind/common"
	"github.com/SuperMind/supermind/setting/config"
)

// CheckinSetting configures check-in rewards.
type CheckinSetting struct {
	Enabled  bool `json:"enabled"`   // Enable check-ins.
	MinQuota int  `json:"min_quota"` // Minimum quota awarded per check-in.
	MaxQuota int  `json:"max_quota"` // Maximum quota awarded per check-in.
}

// Default configuration.
var checkinSetting = CheckinSetting{
	Enabled:  false, // Off by default.
	MinQuota: 1000,  // Default minimum: 1,000 quota units (about USD 0.002).
	MaxQuota: 10000, // Default maximum: 10,000 quota units (about USD 0.02).
}

func init() {
	// Register with the global configuration manager.
	config.GlobalConfig.Register("checkin_setting", &checkinSetting)
}

// GetCheckinSetting returns the check-in configuration.
func GetCheckinSetting() *CheckinSetting {
	return &checkinSetting
}

// EffectiveCheckinSetting reads the reward range and wallet rate together.
// Older installations may still have stored rewards above today's cap.
func EffectiveCheckinSetting() CheckinSetting {
	common.OptionMapRWMutex.RLock()
	s, units := checkinSetting, common.QuotaPerUnit
	common.OptionMapRWMutex.RUnlock()
	limit := common.WalletOperationLimitForRate(units)
	// Older consoles also allowed an inverted range. Never raise the
	// configured ceiling to satisfy a minimum entered by mistake.
	s.MaxQuota = min(max(0, s.MaxQuota), limit)
	s.MinQuota = min(max(0, s.MinQuota), s.MaxQuota)
	return s
}

package system_setting

import (
	"regexp"

	"github.com/SuperMind/supermind/setting/config"
)

// Support contacts are displayed publicly and turned into a mailto or Telegram link.
var telegramContact = regexp.MustCompile(`^@[A-Za-z][A-Za-z0-9_]{4,31}$`)
var emailContact = regexp.MustCompile(`^[A-Za-z0-9_%+'-]+(\.[A-Za-z0-9_%+'-]+)*@([A-Za-z0-9]([A-Za-z0-9-]{0,61}[A-Za-z0-9])?\.)+[A-Za-z]{2,63}$`)

func IsValidSupportContact(value string) bool {
	return value == "" || len(value) <= 254 && (telegramContact.MatchString(value) || emailContact.MatchString(value))
}

type LegalSettings struct {
	SupportContact string `json:"support_contact"`
	UserAgreement  string `json:"user_agreement"`
	PrivacyPolicy  string `json:"privacy_policy"`
}

var defaultLegalSettings = LegalSettings{
	UserAgreement: "",
	PrivacyPolicy: "",
}

func init() {
	config.GlobalConfig.Register("legal", &defaultLegalSettings)
}

func GetLegalSettings() *LegalSettings {
	return &defaultLegalSettings
}

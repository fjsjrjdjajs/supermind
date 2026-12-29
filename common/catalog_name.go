package common

import (
	"strings"
	"unicode"
	"unicode/utf8"
)

// CatalogNameMaxLength matches the varchar(128) columns that store model names
// and subscription plan titles.
const CatalogNameMaxLength = 128

// NormalizeCatalogName trims a model name or plan title and rejects values
// that are empty, longer than the storage column, or contain control or
// text-direction characters, which can make the shown name differ from the
// stored one (for example U+202E turns "evil" into "live").
func NormalizeCatalogName(name string) (string, error) {
	name = strings.TrimSpace(name)
	if name == "" {
		return "", NewMessage("Name cannot be empty")
	}
	if utf8.RuneCountInString(name) > CatalogNameMaxLength {
		return "", NewMessage("Enter at most {{count}} characters", map[string]any{"count": CatalogNameMaxLength})
	}
	for _, r := range name {
		if unicode.IsControl(r) || unicode.Is(unicode.Bidi_Control, r) {
			return "", NewMessage("Names cannot contain control or text-direction characters")
		}
	}
	return name, nil
}

// ValidateTextLength reports how to correct a name or label without echoing its contents.
func ValidateTextLength(value string, maxRunes int) error {
	count := utf8.RuneCountInString(value)
	if count <= maxRunes {
		return nil
	}
	return NewMessage("Maximum {{max}} characters. Entered {{current}} ({{over}} over).", map[string]any{
		"max": maxRunes, "current": count, "over": count - maxRunes,
	})
}

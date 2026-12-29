package console_setting

import (
	"strings"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// A required text made only of spaces would show as an empty entry on the console, so it is
// refused like a missing one.
func TestConsoleSettingsRefuseBlankRequiredText(t *testing.T) {
	for _, tc := range []struct{ kind, value string }{
		{"Announcements", `[{"content":"   ","publishDate":"2026-12-11T00:00:00Z"}]`},
		{"FAQ", `[{"question":" ","answer":"Yes"}]`},
		{"FAQ", `[{"question":"Why?","answer":"\n\t"}]`},
		{"ApiInfo", `[{"url":"https://api.example.com","route":" ","description":"Main","color":"blue"}]`},
		{"UptimeKumaGroups", `[{"categoryName":"  ","url":"https://status.example.com","slug":"main"}]`},
	} {
		assert.Error(t, ValidateConsoleSettings(tc.value, tc.kind), "%s %s", tc.kind, tc.value)
	}
	require.NoError(t, ValidateConsoleSettings(`[{"content":"Maintenance tonight","publishDate":"2026-12-11T00:00:00Z"}]`, "Announcements"))
	require.NoError(t, ValidateConsoleSettings(`[{"question":"Why?","answer":"Yes"}]`, "FAQ"))
}

func TestAnnouncementsAreVisibleOnlyAfterPublication(t *testing.T) {
	stored := GetConsoleSetting()
	original := stored.Announcements
	t.Cleanup(func() { stored.Announcements = original })
	stored.Announcements = `[
		{"content":"Later","publishDate":"2099-12-27T09:00:00Z"},
		{"content":"Older","publishDate":"2020-12-26T23:00:00Z"},
		{"content":"Published","publishDate":"2020-12-27T04:30:00+03:00"}
	]`
	now := time.Date(2020, 12, 27, 1, 30, 0, 0, time.UTC)
	visible, next := GetAnnouncements(now)
	assert.Equal(t, time.Date(2099, 12, 27, 9, 0, 0, 0, time.UTC), next)
	all, later := GetAnnouncements(next)
	assert.Len(t, all, 3)
	assert.True(t, later.IsZero())
	require.Len(t, visible, 2)
	assert.Equal(t, "Published", visible[0]["content"])
	assert.Equal(t, "Older", visible[1]["content"])
	assert.Contains(t, stored.Announcements, "Later")
}

func TestConsoleLinksAcceptQueryOrFragmentAfterHost(t *testing.T) {
	for _, suffix := range []string{"?region=eu", "/?region=eu", ":8443?region=eu#api", "#region"} {
		require.NoError(t, ValidateConsoleSettings(`[{"url":"https://gateway.example.invalid`+suffix+`","route":"EU","description":"Europe","color":"blue"}]`, "ApiInfo"))
	}
	assert.Error(t, ValidateConsoleSettings(`[{"url":"https://gateway.example.invalid?region=eu","categoryName":"EU","slug":"eu"}]`, "UptimeKumaGroups"))
	for _, invalid := range []string{"file:///path", "https://?region=eu", "https://user@example.com", "https://host:invalid?key=x", "https://host/%zz", "https://host/%zz/../v1", "https://host?region=eu#%zz"} {
		assert.Error(t, ValidateConsoleSettings(`[{"url":"`+invalid+`","route":"EU","description":"Europe","color":"blue"}]`, "ApiInfo"))
	}
}

func TestFAQCountsUnicodeCharactersLikeTheEditor(t *testing.T) {
	question := strings.Repeat("🚀", 200)
	require.NoError(t, ValidateConsoleSettings(`[{"question":"`+question+`","answer":"Yes"}]`, "FAQ"))
	assert.Error(t, ValidateConsoleSettings(`[{"question":"`+question+`x","answer":"Yes"}]`, "FAQ"))
}

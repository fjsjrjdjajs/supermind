package config

import (
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

type testConfigWithMap struct {
	Modes map[string]string `json:"modes"`
	Exprs map[string]string `json:"exprs"`
	Name  string            `json:"name"`
}

func TestUpdateConfigFromMap_MapReplacement(t *testing.T) {
	cfg := &testConfigWithMap{
		Modes: map[string]string{
			"model-a": "tiered_expr",
			"model-b": "tiered_expr",
		},
		Exprs: map[string]string{
			"model-a": "p * 5 + c * 25",
			"model-b": "p * 10 + c * 50",
		},
		Name: "billing",
	}

	// Simulate removing model-a: new value only has model-b
	err := UpdateConfigFromMap(cfg, map[string]string{
		"modes": `{"model-b": "tiered_expr"}`,
		"exprs": `{"model-b": "p * 10 + c * 50"}`,
	})
	if err != nil {
		t.Fatalf("UpdateConfigFromMap failed: %v", err)
	}

	if _, ok := cfg.Modes["model-a"]; ok {
		t.Errorf("Modes still contains model-a after it was removed from the update; got %v", cfg.Modes)
	}
	if _, ok := cfg.Exprs["model-a"]; ok {
		t.Errorf("Exprs still contains model-a after it was removed from the update; got %v", cfg.Exprs)
	}

	if cfg.Modes["model-b"] != "tiered_expr" {
		t.Errorf("Modes[model-b] = %q, want %q", cfg.Modes["model-b"], "tiered_expr")
	}
	if cfg.Exprs["model-b"] != "p * 10 + c * 50" {
		t.Errorf("Exprs[model-b] = %q, want %q", cfg.Exprs["model-b"], "p * 10 + c * 50")
	}
}

func TestUpdateConfigFromMap_EmptyMapClearsAll(t *testing.T) {
	cfg := &testConfigWithMap{
		Modes: map[string]string{
			"model-a": "tiered_expr",
		},
		Exprs: map[string]string{
			"model-a": "p * 5 + c * 25",
		},
	}

	err := UpdateConfigFromMap(cfg, map[string]string{
		"modes": `{}`,
		"exprs": `{}`,
	})
	if err != nil {
		t.Fatalf("UpdateConfigFromMap failed: %v", err)
	}

	if len(cfg.Modes) != 0 {
		t.Errorf("Modes should be empty after updating with {}, got %v", cfg.Modes)
	}
	if len(cfg.Exprs) != 0 {
		t.Errorf("Exprs should be empty after updating with {}, got %v", cfg.Exprs)
	}
}

func TestUpdateConfigFromMap_ScalarFieldsUnchanged(t *testing.T) {
	cfg := &testConfigWithMap{
		Modes: map[string]string{"m": "v"},
		Name:  "old",
	}

	err := UpdateConfigFromMap(cfg, map[string]string{
		"name": "new",
	})
	if err != nil {
		t.Fatalf("UpdateConfigFromMap failed: %v", err)
	}

	if cfg.Name != "new" {
		t.Errorf("Name = %q, want %q", cfg.Name, "new")
	}
	// modes was not in configMap, should remain unchanged
	if cfg.Modes["m"] != "v" {
		t.Errorf("Modes should be unchanged, got %v", cfg.Modes)
	}
}

type testRule struct {
	Name     string         `json:"name"`
	Template map[string]any `json:"template,omitempty"`
}

type testPolicy struct {
	Enabled    bool  `json:"enabled"`
	ChannelIDs []int `json:"channel_ids,omitempty"`
}

type testConfigWithSlices struct {
	Rules  []testRule `json:"rules"`
	Policy testPolicy `json:"policy"`
}

// Requests read settings without a lock while the options sync re-applies them. An update must
// leave the old value untouched, so a request iterating an old rule's map is never written under
// (a concurrent map write is a fatal error), and the new value must hold only what was saved.
func TestUpdateConfigFromMapReplacesSlicesAndStructsWithoutTouchingTheOldValue(t *testing.T) {
	cfg := &testConfigWithSlices{
		Rules:  []testRule{{Name: "codex", Template: map[string]any{"old": "kept by readers"}}},
		Policy: testPolicy{Enabled: true, ChannelIDs: []int{7, 8}},
	}
	oldRules := cfg.Rules
	oldTemplate := oldRules[0].Template

	require.NoError(t, UpdateConfigFromMap(cfg, map[string]string{
		"rules":  `[{"name":"codex","template":{"new":"value"}}]`,
		"policy": `{"enabled":true}`,
	}))

	assert.Equal(t, map[string]any{"old": "kept by readers"}, oldTemplate, "the old rule's map must not be written")
	assert.Equal(t, "codex", oldRules[0].Name)
	assert.Equal(t, map[string]any{"new": "value"}, cfg.Rules[0].Template, "a removed template key must not survive")
	assert.Empty(t, cfg.Policy.ChannelIDs, "a cleared omitempty list must not keep its old ids")
	assert.True(t, cfg.Policy.Enabled)
}

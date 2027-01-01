package model

import (
	"context"
	"maps"
	"reflect"
	"slices"
	"strings"
	"time"

	"github.com/SuperMind/supermind/common"
	"github.com/SuperMind/supermind/constant"
	"github.com/SuperMind/supermind/relaykit/dto"
	"github.com/SuperMind/supermind/setting/model_setting"
	"github.com/samber/lo"
)

// ModelAvailability describes evidence for a route, not a traffic sample.
// A listed ID is weaker evidence than a response from that specific model.
type ModelAvailability struct {
	State     string `json:"state"`
	CheckedAt int64  `json:"checked_at,omitempty"`
}

type catalogRoute struct {
	channelID int
	group     string
}

const catalogFreshness = time.Hour

// A scanner may have read this channel in a batch, or the test runner may
// have used a cached copy. Check the source once per result before publishing.
// Neither the credential nor a fingerprint of it belongs in the shared cache.
func (ch *Channel) currentCatalogSource() (int64, bool) {
	if DB == nil {
		return 0, false
	}
	stored, err := GetChannelById(ch.Id, true)
	if err != nil {
		return 0, false
	}
	return stored.CatalogEditedAt, ch.Type == stored.Type && ch.Key == stored.Key &&
		ch.GetBaseURL() == stored.GetBaseURL() && ch.GetModelMapping() == stored.GetModelMapping() &&
		ch.Models == stored.Models && ch.Other == stored.Other && ch.sameCatalogSettings(stored) &&
		lo.FromPtr(ch.OpenAIOrganization) == lo.FromPtr(stored.OpenAIOrganization) &&
		lo.FromPtr(ch.Setting) == lo.FromPtr(stored.Setting) &&
		lo.FromPtr(ch.ParamOverride) == lo.FromPtr(stored.ParamOverride) &&
		lo.FromPtr(ch.HeaderOverride) == lo.FromPtr(stored.HeaderOverride) &&
		ch.ChannelInfo.IsMultiKey == stored.ChannelInfo.IsMultiKey &&
		maps.Equal(ch.ChannelInfo.MultiKeyStatusList, stored.ChannelInfo.MultiKeyStatusList)
}

// Discovery updates these three fields without reloading cached channels.
// A test of the same upstream account remains valid across that bookkeeping.
func (ch *Channel) sameCatalogSettings(stored *Channel) bool {
	if ch.OtherSettings == stored.OtherSettings {
		return true
	}
	var settings [2]dto.ChannelOtherSettings
	for i, raw := range []string{ch.OtherSettings, stored.OtherSettings} {
		if raw != "" && common.UnmarshalJsonStr(raw, &settings[i]) != nil {
			return false
		}
		settings[i].UpstreamModelUpdateLastCheckTime = 0
		settings[i].UpstreamModelUpdateLastDetectedModels = nil
		settings[i].UpstreamModelUpdateLastRemovedModels = nil
		if preset := common.GetAdvancedCustomPreset(ch.Type); preset != nil {
			settings[i].AdvancedCustom = preset
		}
	}
	return reflect.DeepEqual(settings[0], settings[1])
}

func (ch *Channel) catalogModelNames(upstream []string) map[string]bool {
	names := make(map[string]bool, len(upstream))
	for _, name := range upstream {
		id := strings.TrimSpace(name)
		if id == "" {
			continue
		}
		names[id] = true
		// Ollama resolves an untagged name to :latest. Keep the provider's
		// actual names intact for the channel editor and synchronization.
		if ch.Type == constant.ChannelTypeOllama {
			if alias, ok := strings.CutSuffix(id, ":latest"); ok && alias != "" {
				names[alias] = true
			}
		}
	}
	return names
}

// A custom channel can forward a public model ID unchanged on one path
// and translate it on another. As in the relay, only the first matching
// route for each path applies, even when a catch-all follows it.
func catalogRouteModelModes(config *dto.AdvancedCustomConfig, name string) (direct, mapped bool) {
	for _, route := range config.Routes {
		path := strings.TrimSpace(route.IncomingPath)
		if path == dto.AdvancedCustomModelListPath || path == dto.AdvancedCustomBalancePath {
			continue
		}
		match, ok := config.MatchPathForModel(path, name)
		if !ok {
			continue
		}
		if match.PassThroughBodyEnabled {
			direct = true
		} else {
			mapped = true
		}
		if direct && mapped {
			break
		}
	}
	return direct, mapped
}

// A partial list confirms only the names it contains. An omission from a
// complete list is reported as such, never as a failed generation.
func RecordModelCatalog(channel *Channel, upstream []string, partial bool, started time.Time) {
	if channel == nil || channel.Id <= 0 || upstream == nil {
		return
	}
	if channel.ParamOverride != nil {
		if raw := strings.TrimSpace(*channel.ParamOverride); raw != "" && raw != "{}" {
			return
		}
	}
	var settings dto.ChannelSettings
	if raw := strings.TrimSpace(lo.FromPtr(channel.Setting)); raw != "" && common.UnmarshalJsonStr(raw, &settings) != nil {
		return
	}
	passThrough := model_setting.IsPassThroughRequestEnabled()
	var mapping map[string]string
	if !settings.PassThroughBodyEnabled && !passThrough {
		if raw := strings.TrimSpace(channel.GetModelMapping()); raw != "" && common.UnmarshalJsonStr(raw, &mapping) != nil {
			return
		}
	}
	var routes *dto.AdvancedCustomConfig
	if len(mapping) > 0 && channel.Type == constant.ChannelTypeAdvancedCustom {
		var other dto.ChannelOtherSettings
		if common.UnmarshalJsonStr(channel.OtherSettings, &other) != nil || other.AdvancedCustom == nil {
			return
		}
		routes = other.AdvancedCustom
	}
	names := channel.catalogModelNames(upstream)
	// An explicit empty /api/tags array means the last local model was
	// removed. Missing, malformed and incomplete responses cannot prove that.
	emptyOllama := channel.Type == constant.ChannelTypeOllama && !partial && len(upstream) == 0
	if len(names) == 0 && !emptyOllama {
		return
	}
	checks := make(map[string]string)
	for _, name := range channel.GetModels() {
		name = strings.TrimSpace(name)
		if name == "" || channel.usesLocalModelVariant(name) {
			continue
		}
		aliases := mapping
		if routes != nil && mapping[name] != "" {
			direct, mapped := catalogRouteModelModes(routes, name)
			if !direct && !mapped {
				continue
			}
			if direct && (names[name] || !mapped) {
				aliases = nil
			}
		}
		target := name
		// Follow the same direct aliases as the relay, ignoring cycles.
		for hops := 0; aliases[target] != "" && aliases[target] != target; hops++ {
			if hops == len(aliases) {
				target = ""
				break
			}
			target = aliases[target]
		}
		if names[target] {
			checks["list:"+name] = "listed"
		} else if !partial && !channel.ChannelInfo.IsMultiKey && target == name {
			checks["list:"+name] = "unlisted"
		}
	}
	if len(checks) == 0 {
		return
	}
	if revision, current := channel.currentCatalogSource(); current {
		storeCatalogChecks(channel.Id, revision, checks, started, passThrough)
	}
}

// RecordModelTest is for completed channel tests only. Never transfer an
// outcome to the other models of a channel, or a user's own rejection to others.
// The returned revision binds any timing sample to the same validated route.
func RecordModelTest(channel *Channel, name string, success bool, started time.Time, passThrough bool) (int64, bool) {
	if channel == nil || channel.Id <= 0 || name == "" || !slices.Contains(channel.GetModels(), name) {
		return 0, false
	}
	revision, current := channel.currentCatalogSource()
	if !current || started.UnixNano() <= revision || passThrough != model_setting.IsPassThroughRequestEnabled() {
		return 0, false
	}
	// A failed key is a measured attempt, but cannot take the whole pool down.
	if success || !channel.ChannelInfo.IsMultiKey {
		state := "responding"
		if !success {
			state = "failed"
		}
		storeCatalogChecks(channel.Id, revision, map[string]string{"test:" + name: state}, started, passThrough)
	}
	return revision, true
}

func (snapshot catalogSnapshot) availability(name string, now time.Time, passThrough bool) ModelAvailability {
	// The same alias can refer to a different upstream ID after a global
	// pass-through change, even without an edit to this particular channel.
	if snapshot.PassThrough != passThrough {
		return ModelAvailability{State: "connected"}
	}
	// A recent test is stronger evidence than membership in a list.
	test := snapshot.Checks["test:"+name]
	if (test.State == "responding" || test.State == "failed") && test.fresh(now, 15*time.Minute) {
		return ModelAvailability{State: test.State, CheckedAt: time.Unix(0, test.StartedAt).Unix()}
	}
	list := snapshot.Checks["list:"+name]
	if (list.State == "listed" || list.State == "unlisted") && list.fresh(now, catalogFreshness) {
		return ModelAvailability{State: list.State, CheckedAt: time.Unix(0, list.StartedAt).Unix()}
	}
	return ModelAvailability{State: "connected"}
}

func (observation catalogObservation) fresh(now time.Time, lifetime time.Duration) bool {
	age := now.Sub(time.Unix(0, observation.StartedAt))
	return age >= -5*time.Second && age < lifetime
}

var catalogEvidenceRank = map[string]int{
	"unavailable": 1, "unlisted": 2, "failed": 3, "connected": 4, "listed": 5, "responding": 6,
}

func bestCatalogRoute(current, candidate ModelAvailability) ModelAvailability {
	a, b := catalogEvidenceRank[current.State], catalogEvidenceRank[candidate.State]
	if b > a || (a == b && candidate.CheckedAt > current.CheckedAt) {
		return candidate
	}
	return current
}

// SetCatalogAvailability runs on the viewer's copy after group filtering.
// Only report a failure if every route in scope has negative evidence.
func SetCatalogAvailability(ctx context.Context, prices []Pricing) {
	selected := make(map[int]catalogSnapshot)
	for _, price := range prices {
		for _, route := range price.routes {
			if slices.Contains(price.EnableGroup, route.group) {
				selected[route.channelID] = catalogSnapshot{}
			}
		}
	}
	loadCatalogChecks(ctx, selected)
	passThrough := model_setting.IsPassThroughRequestEnabled()
	now := time.Now()
	for i := range prices {
		price := &prices[i]
		groups := make(map[string]ModelAvailability, len(price.EnableGroup))
		for _, group := range price.EnableGroup {
			groups[group] = ModelAvailability{State: "unavailable"}
		}
		for _, route := range price.routes {
			current, visible := groups[route.group]
			if !visible {
				continue
			}
			snapshot := selected[route.channelID]
			groups[route.group] = bestCatalogRoute(current, snapshot.availability(price.ModelName, now, passThrough))
		}
		var best ModelAvailability
		for _, group := range groups {
			best = bestCatalogRoute(best, group)
		}
		price.Availability = &best
		if len(groups) > 1 {
			price.AvailabilityByGroup = groups
		}
	}
}

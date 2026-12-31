package model

import (
	"net/http"
	"slices"
	"strings"
	"time"

	"github.com/SuperMind/supermind/common"
	"github.com/SuperMind/supermind/constant"
	"github.com/SuperMind/supermind/relaykit/dto"
	"github.com/SuperMind/supermind/relaykit/types"
	"github.com/SuperMind/supermind/setting/model_setting"
	"github.com/SuperMind/supermind/setting/ratio_setting"
	"github.com/samber/hot"
)

// A Responses-only channel is usable through chat only when the relay
// will actually convert the request. Pass-through sends the original body.
func (ch *Channel) supportsPlaygroundChat(modelName string) bool {
	if ch.Type == constant.ChannelTypeTaskPlugin {
		// Its registered routes are matched by the plugin identity filter.
		return true
	}
	endpoints := common.GetEndpointTypesByChannelType(ch.Type, modelName)
	if slices.Contains(endpoints, constant.EndpointTypeOpenAI) {
		return true
	}
	global := model_setting.GetGlobalSettings()
	if !slices.Contains(endpoints, constant.EndpointTypeOpenAIResponse) ||
		global.PassThroughRequestEnabled || !global.ChatCompletionsToResponsesPolicy.Matches(ch.Id, ch.Type, modelName) {
		return false
	}
	var settings dto.ChannelSettings
	if ch.Setting != nil && *ch.Setting != "" && common.UnmarshalJsonStr(*ch.Setting, &settings) != nil {
		return false
	}
	return !settings.PassThroughBodyEnabled
}

type playgroundCatalogEntry struct {
	channelID int
	modelName string
}

// Keep only the omissions from a recent successful discovery, for up to
// two default check intervals. Never fetch a catalog on a user's request.
var missingPlaygroundModels = hot.NewHotCache[playgroundCatalogEntry, struct{}](hot.LRU, 8192).
	WithTTL(time.Hour).
	Build()

func RecordPlaygroundCatalog(ch *Channel, local, upstream, removed []string) {
	if ch.ChannelInfo.IsMultiKey {
		return
	}
	// A partial page can restore the IDs it contains. It cannot remove
	// or extend a previous rejection for anything else.
	listed := ch.catalogModelNames(upstream)
	for name := range listed {
		missingPlaygroundModels.Delete(playgroundCatalogEntry{ch.Id, name})
	}
	if len(removed) == 0 || !slices.ContainsFunc(local, func(name string) bool { return listed[name] }) {
		return
	}
	for _, name := range removed {
		if !listed[name] && !ch.usesLocalModelVariant(name) {
			missingPlaygroundModels.Set(playgroundCatalogEntry{ch.Id, name}, struct{}{})
		}
	}
}

// Providers list base IDs. Some adaptors additionally encode search and
// reasoning settings in local names after the common routing step.
func (ch *Channel) usesLocalModelVariant(name string) bool {
	if strings.Contains(name, "*") || ratio_setting.RoutingMatchModelName(name) != name {
		return true
	}
	switch ch.Type {
	case constant.ChannelTypeXai:
		return strings.HasSuffix(name, "-search") || (strings.HasPrefix(name, "grok-3-mini") &&
			(strings.HasSuffix(name, "-high") || strings.HasSuffix(name, "-low")))
	case constant.ChannelTypeBaiduV2:
		return strings.HasSuffix(name, "-search")
	case constant.ChannelTypeVolcEngine:
		return strings.HasPrefix(name, "deepseek") && strings.HasSuffix(name, "-thinking")
	}
	return false
}

func (ch *Channel) playgroundModelAvailable(userID int, group, name string) bool {
	if ch.Status != common.ChannelStatusEnabled {
		return false
	}
	if ch.ChannelInfo.IsMultiKey {
		return true
	}
	if !PlaygroundRouteAvailable(userID, group, ch.Id, name) {
		return false
	}
	_, missing, _ := missingPlaygroundModels.Get(playgroundCatalogEntry{ch.Id, name})
	if !missing {
		return true
	}
	// Per-request overrides may replace the ID after channel selection.
	if ch.ParamOverride != nil {
		raw := strings.TrimSpace(*ch.ParamOverride)
		return raw != "" && raw != "{}"
	}
	return false
}

type playgroundRoute struct {
	userID    int
	group     string
	channelID int
	modelName string
}

// Keep rejections local and short-lived. A provider may change its catalog
// or restore access without a corresponding change to the channel.
var rejectedPlaygroundRoutes = hot.NewHotCache[playgroundRoute, struct{}](hot.LRU, 4096).
	WithTTL(10 * time.Minute).
	Build()

// A channel edit may repair its upstream address, model mapping or access.
func clearPlaygroundChannels(channelIDs ...int) {
	if len(channelIDs) == 0 {
		return
	}
	clearCatalogChecks(channelIDs)
	edited := make(map[int]bool, len(channelIDs))
	for _, id := range channelIDs {
		edited[id] = true
	}
	for _, entry := range missingPlaygroundModels.Keys() {
		if edited[entry.channelID] {
			missingPlaygroundModels.Delete(entry)
		}
	}
	for _, route := range rejectedPlaygroundRoutes.Keys() {
		if edited[route.channelID] {
			rejectedPlaygroundRoutes.Delete(route)
		}
	}
}

// PlaygroundRouteAvailable uses the group selected in chat, including "auto".
func PlaygroundRouteAvailable(userID int, group string, channelID int, modelName string) bool {
	_, rejected, _ := rejectedPlaygroundRoutes.Get(playgroundRoute{userID, group, channelID, modelName})
	return !rejected
}

// RecordPlaygroundRouteResult remembers only an explicit upstream rejection
// of the model. A local routing error can have the same error code.
func RecordPlaygroundRouteResult(userID int, group string, channelID int, modelName string, err *types.SuperMindError) {
	if userID <= 0 || channelID <= 0 || modelName == "" {
		return
	}
	route := playgroundRoute{userID, group, channelID, modelName}
	if err == nil {
		rejectedPlaygroundRoutes.Delete(route)
		return
	}
	if err.GetErrorType() == types.ErrorTypeOpenAIError && err.GetErrorCode() == types.ErrorCodeModelNotFound &&
		(err.StatusCode == http.StatusBadRequest || err.StatusCode == http.StatusNotFound) {
		rejectedPlaygroundRoutes.Set(route, struct{}{})
	}
}

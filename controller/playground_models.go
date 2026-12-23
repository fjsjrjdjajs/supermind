package controller

import (
	"maps"
	"net/http"
	"slices"

	"github.com/SuperMind/supermind/common"
	"github.com/SuperMind/supermind/dto"
	"github.com/SuperMind/supermind/model"
	"github.com/SuperMind/supermind/relay/helper"
	"github.com/SuperMind/supermind/service"
	"github.com/SuperMind/supermind/setting/ratio_setting"

	"github.com/gin-gonic/gin"
)

func getPlaygroundModels(c *gin.Context, userID int, userGroup string, allowed map[string]string) {
	// With no selected group the picker asks if another group is usable.
	// Auto is a separate choice, even when it uses the same physical groups.
	selected := c.Query("group")
	groupRoutes := make(map[string][]string)
	var groups []string
	for group := range allowed {
		if selected != "" && selected != group {
			continue
		}
		switch {
		case group == "auto":
			groupRoutes[group] = service.GetUserAutoGroup(userGroup)
		case group == userGroup || ratio_setting.ContainsGroupRatio(group):
			groupRoutes[group] = []string{group}
		}
		groups = append(groups, groupRoutes[group]...)
	}
	routes, channels, err := model.PlaygroundModelRoutes(groups)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	byGroup := make(map[string][]model.Ability)
	for _, route := range routes {
		if channels[route.ChannelId] != nil {
			byGroup[route.Group] = append(byGroup[route.Group], route)
		}
	}

	const path = "/pg/chat/completions"
	available := make(map[string]bool)
	var names []string
	for _, logical := range slices.Sorted(maps.Keys(groupRoutes)) {
		filters := []dto.ChannelFilter{
			{Kind: dto.FilterRequestPath, RequestPath: path},
			{Kind: dto.FilterTaskPluginIdentity, RequestPath: path},
			{Kind: dto.FilterPlaygroundAvailability, PlaygroundUserID: userID, PlaygroundGroup: logical},
		}
		// In Auto a variant in one group may be served by its base ID in
		// another. Preserve the configured group order in the picker.
		group := make(map[string][]*model.Channel)
		var ordered []string
		for _, physical := range groupRoutes[logical] {
			for _, route := range byGroup[physical] {
				if len(group[route.Model]) == 0 {
					ordered = append(ordered, route.Model)
				}
				group[route.Model] = append(group[route.Model], channels[route.ChannelId])
			}
		}
		for _, name := range ordered {
			if available[name] {
				continue
			}
			usable, temporary := playgroundModelStatus(group, name, filters)
			if !usable && !temporary {
				continue
			}
			if _, seen := available[name]; !seen {
				if !helper.IsModelPriced(name) {
					continue
				}
				names = append(names, name)
			}
			available[name] = usable
		}
	}

	models, unavailable := make([]string, 0, len(names)), make([]string, 0)
	for _, name := range names {
		if available[name] {
			models = append(models, name)
		} else {
			unavailable = append(unavailable, name)
		}
	}
	c.JSON(http.StatusOK, gin.H{"success": true, "message": "", "data": models, "unavailable_models": unavailable})
}

// Like channel selection, consider the routing name when the exact name
// has no usable channel. Always apply the filters to the requested ID.
func playgroundModelStatus(group map[string][]*model.Channel, name string, filters []dto.ChannelFilter) (usable, temporary bool) {
	candidates := group[name]
	if base := ratio_setting.RoutingMatchModelName(name); base != "" && base != name {
		candidates = slices.Concat(candidates, group[base])
	}
	for _, channel := range candidates {
		ok, excludedBy := model.ChannelSatisfiesFilters(channel, name, filters)
		if ok {
			return true, false
		}
		if excludedBy == dto.FilterPlaygroundAvailability {
			temporary = true
		}
	}
	return false, temporary
}

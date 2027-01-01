package controller

import (
	"maps"

	"github.com/SuperMind/supermind/common"
	"github.com/SuperMind/supermind/constant"
	"github.com/SuperMind/supermind/model"
	"github.com/SuperMind/supermind/service"
	"github.com/SuperMind/supermind/setting"
	"github.com/SuperMind/supermind/setting/ratio_setting"

	"github.com/gin-gonic/gin"
)

func filterPricingByUsableGroups(pricing []model.Pricing, usableGroup map[string]string) []model.Pricing {
	if len(pricing) == 0 {
		return pricing
	}
	if len(usableGroup) == 0 {
		return []model.Pricing{}
	}

	filtered := make([]model.Pricing, 0, len(pricing))
	for _, item := range pricing {
		// The pricing cache is shared by all viewers.
		groups := make([]string, 0, len(item.EnableGroup))
		for _, group := range item.EnableGroup {
			if _, ok := usableGroup[group]; ok || group == "all" {
				groups = append(groups, group)
			}
		}
		if len(groups) > 0 {
			item.EnableGroup = groups
			filtered = append(filtered, item)
		}
	}
	return filtered
}

func GetPricing(c *gin.Context) {
	userGroup := common.GetContextKeyString(c, constant.ContextKeyUserGroup)
	usableGroup := service.GetUserUsableGroups(userGroup)
	prices, vendors, endpoints := model.GetPricingCatalog()
	pricing := filterPricingByUsableGroups(prices, usableGroup)
	model.SetCatalogAvailability(c.Request.Context(), pricing)
	// GetUserUsableGroups adds the viewer's own group as a routing fallback.
	// It stays in the filter above, but the group picker offers configured
	// groups only, so an unconfigured fallback group is not selectable.
	displayGroups := maps.Clone(usableGroup)
	if _, configured := setting.GetUserUsableGroupsCopy()[userGroup]; !configured {
		delete(displayGroups, userGroup)
	}
	groupRatio := ratio_setting.GetGroupRatioCopy()
	for group := range groupRatio {
		if _, ok := usableGroup[group]; !ok {
			delete(groupRatio, group)
			continue
		}
		if userGroup != "" {
			if ratio, ok := ratio_setting.GetGroupGroupRatio(userGroup, group); ok {
				groupRatio[group] = ratio
			}
		}
	}

	c.JSON(200, gin.H{
		"success":            true,
		"data":               pricing,
		"vendors":            vendors,
		"group_ratio":        groupRatio,
		"usable_group":       displayGroups,
		"supported_endpoint": endpoints,
		"auto_groups":        service.GetUserAutoGroup(userGroup),
		"pricing_version":    "a42d372ccf0b5dd13ecf71203521f9d2",
	})
}

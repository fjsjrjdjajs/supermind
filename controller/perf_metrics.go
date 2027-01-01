package controller

import (
	"net/http"
	"strconv"

	"github.com/SuperMind/supermind/common"
	"github.com/SuperMind/supermind/constant"
	perfmetrics "github.com/SuperMind/supermind/pkg/perf_metrics"
	"github.com/SuperMind/supermind/service"
	"github.com/SuperMind/supermind/setting/ratio_setting"

	"github.com/gin-gonic/gin"
)

func usablePerfMetricGroups(c *gin.Context) []string {
	userGroup := common.GetContextKeyString(c, constant.ContextKeyUserGroup)
	usableGroups := service.GetUserUsableGroups(userGroup)
	requested := c.Query("group")
	// A non-nil empty list restricts the metrics query to zero groups.
	groups := make([]string, 0, len(usableGroups))
	for group := range usableGroups {
		if requested != "" && requested != group {
			continue
		}
		// The catalog and relay can use the account's own group without
		// an explicit multiplier. Other groups still have to be selectable.
		if group == "auto" || (userGroup != "" && group == userGroup) || ratio_setting.ContainsGroupRatio(group) {
			groups = append(groups, group)
		}
	}
	return groups
}

func GetPerfMetricsSummary(c *gin.Context) {
	getPerfMetricsSummary(c, usablePerfMetricGroups(c))
}

func GetDashboardPerfMetricsSummary(c *gin.Context) {
	// This admin-only view covers all traffic, including unpriced groups.
	getPerfMetricsSummary(c, nil)
}

func getPerfMetricsSummary(c *gin.Context, groups []string) {
	hours := 24
	if rawHours := c.Query("hours"); rawHours != "" {
		if parsed, err := strconv.Atoi(rawHours); err == nil {
			hours = parsed
		}
	}

	recentModels := c.QueryArray("recent_model")
	if len(recentModels) > perfmetrics.MaxRecentModels {
		common.ApiErrorStatus(c, http.StatusBadRequest, common.NewMessage("Invalid parameters"))
		return
	}
	result, err := perfmetrics.QuerySummaryAll(c.Request.Context(), hours, groups, recentModels...)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{
			"success": false,
			"message": err.Error(),
		})
		return
	}

	if err := result.IncludeChannelTests(c.Request.Context(), groups); err != nil {
		result.ChannelTestsUnavailable = true
		common.SysError(common.LogText("unable to read channel test performance: %v", err))
	}
	c.JSON(http.StatusOK, gin.H{
		"success": true,
		"data":    result,
	})
}

func GetPerfMetrics(c *gin.Context) {
	modelName := c.Query("model")
	if modelName == "" {
		c.JSON(http.StatusBadRequest, gin.H{
			"success": false,
			"message": "model is required",
		})
		return
	}

	hours := 24
	if rawHours := c.Query("hours"); rawHours != "" {
		if parsed, err := strconv.Atoi(rawHours); err == nil {
			hours = parsed
		}
	}

	groups := usablePerfMetricGroups(c)
	result, err := perfmetrics.Query(c.Request.Context(), perfmetrics.QueryParams{
		Model:         modelName,
		Group:         c.Query("group"),
		Hours:         hours,
		AllowedGroups: groups,
	})
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{
			"success": false,
			"message": err.Error(),
		})
		return
	}

	if err := result.IncludeChannelTests(c.Request.Context(), groups); err != nil {
		result.ChannelTestsUnavailable = true
		common.SysError(common.LogText("unable to read channel test performance: %v", err))
	}
	c.JSON(http.StatusOK, gin.H{
		"success": true,
		"data":    result,
	})
}

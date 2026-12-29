package controller

import (
	"strconv"
	"strings"

	"github.com/SuperMind/supermind/common"
	"github.com/SuperMind/supermind/model"

	"github.com/gin-gonic/gin"
)

// GetPrefillGroups lists prefill groups, optionally filtered by ?type=.
func GetPrefillGroups(c *gin.Context) {
	groupType := c.Query("type")
	groups, err := model.GetAllPrefillGroups(groupType)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, groups)
}

// These are the character widths of the existing prefill group columns.
func validatePrefillGroupText(group, original *model.PrefillGroup) error {
	// Compare before trimming. An item-only edit preserves legacy text, but
	// intentionally removing spaces must still go through the duplicate check.
	if original == nil || group.Name != original.Name {
		group.Name = strings.TrimSpace(group.Name)
		if err := common.ValidateTextLength(group.Name, 64); err != nil {
			return err
		}
	}
	if group.Name == "" || group.Type == "" {
		return common.NewMessage("Group name and type cannot be empty")
	}
	if original != nil && group.Description == original.Description {
		return nil
	}
	group.Description = strings.TrimSpace(group.Description)
	return common.ValidateTextLength(group.Description, 255)
}

// CreatePrefillGroup creates a prefill group.
func CreatePrefillGroup(c *gin.Context) {
	var g model.PrefillGroup
	if err := c.ShouldBindJSON(&g); err != nil {
		common.ApiError(c, err)
		return
	}
	if err := validatePrefillGroupText(&g, nil); err != nil {
		common.ApiError(c, err)
		return
	}
	// Check the name before creating the group.
	if dup, err := model.IsPrefillGroupNameDuplicated(0, g.Name); err != nil {
		common.ApiError(c, err)
		return
	} else if dup {
		common.ApiErrorT(c, "Group name already exists")
		return
	}

	if err := g.Insert(); err != nil {
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, &g)
}

// UpdatePrefillGroup updates a prefill group.
func UpdatePrefillGroup(c *gin.Context) {
	var g model.PrefillGroup
	if err := c.ShouldBindJSON(&g); err != nil {
		common.ApiError(c, err)
		return
	}
	if g.Id == 0 {
		common.ApiErrorT(c, "Missing group ID")
		return
	}
	var original model.PrefillGroup
	if err := model.DB.First(&original, g.Id).Error; err != nil {
		common.ApiError(c, err)
		return
	}
	g.CreatedTime = original.CreatedTime
	if err := validatePrefillGroupText(&g, &original); err != nil {
		common.ApiError(c, err)
		return
	}
	// Check for a name conflict.
	if dup, err := model.IsPrefillGroupNameDuplicated(g.Id, g.Name); err != nil {
		common.ApiError(c, err)
		return
	} else if dup {
		common.ApiErrorT(c, "Group name already exists")
		return
	}

	if err := g.Update(); err != nil {
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, &g)
}

// DeletePrefillGroup deletes a prefill group.
func DeletePrefillGroup(c *gin.Context) {
	idStr := c.Param("id")
	id, err := strconv.Atoi(idStr)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	if err := model.DeletePrefillGroupByID(id); err != nil {
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, nil)
}

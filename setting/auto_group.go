package setting

import (
	"fmt"
	"strconv"
	"sync/atomic"

	"github.com/SuperMind/supermind/common"
)

const DefaultMaxTokenAutoGroups = 5

var autoGroups atomic.Value // []string, immutable once published

var DefaultUseAutoGroup = false

var maxTokenAutoGroups atomic.Int64

func init() {
	autoGroups.Store([]string{})
	maxTokenAutoGroups.Store(DefaultMaxTokenAutoGroups)
}

func UpdateAutoGroupsByJsonString(jsonString string) error {
	var groups []string
	if err := common.UnmarshalJsonStr(jsonString, &groups); err != nil {
		return err
	}
	autoGroups.Store(groups)
	return nil
}

func AutoGroups2JsonString() string {
	jsonBytes, err := common.Marshal(GetAutoGroups())
	if err != nil {
		return "[]"
	}
	return string(jsonBytes)
}

// GetAutoGroups returns the current read-only group order.
func GetAutoGroups() []string {
	return autoGroups.Load().([]string)
}

func GetMaxTokenAutoGroups() int {
	return int(maxTokenAutoGroups.Load())
}

func ValidateMaxTokenAutoGroups(value string) error {
	maxCount, err := strconv.Atoi(value)
	if err != nil || maxCount <= 0 {
		return fmt.Errorf("MaxTokenAutoGroups must be a positive integer")
	}
	return nil
}

func UpdateMaxTokenAutoGroups(value string) error {
	if err := ValidateMaxTokenAutoGroups(value); err != nil {
		return err
	}
	maxCount, _ := strconv.Atoi(value)
	maxTokenAutoGroups.Store(int64(maxCount))
	return nil
}

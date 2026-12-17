/**
This file contains legacy payment settings. Add new parameters and variables to payment_setting.go.
This file is the old version of the payment settings file. If you need to add new parameters, variables, etc., please add them in payment_setting.go
*/

package operation_setting

import (
	"slices"
	"sync"

	"github.com/SuperMind/supermind/common"
)

var PayAddress = ""
var CustomCallbackAddress = ""
var EpayId = ""
var EpayKey = ""
var Price = 7.3
var MinTopUp = 1
var USDExchangeRate = 7.3

var (
	payMethodsMu sync.RWMutex
	payMethods   = []map[string]string{}
)

// GetPayMethods returns a read-only snapshot. Appending gateway-specific
// methods must allocate a separate backing array for each response.
func GetPayMethods() []map[string]string {
	payMethodsMu.RLock()
	defer payMethodsMu.RUnlock()
	return slices.Clip(payMethods)
}

func UpdatePayMethodsByJsonString(jsonString string) error {
	methods := make([]map[string]string, 0)
	err := common.Unmarshal([]byte(jsonString), &methods)
	// Preserve the decoder's result on invalid input, but never expose
	// a partially decoded list while the reload is in progress.
	payMethodsMu.Lock()
	payMethods = methods
	payMethodsMu.Unlock()
	return err
}

func PayMethods2JsonString() string {
	jsonBytes, err := common.Marshal(GetPayMethods())
	if err != nil {
		return "[]"
	}
	return string(jsonBytes)
}

func ContainsPayMethod(method string) bool {
	for _, payMethod := range GetPayMethods() {
		if payMethod["type"] == method {
			return true
		}
	}
	return false
}

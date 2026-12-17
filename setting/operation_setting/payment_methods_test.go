package operation_setting

import (
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestPaymentMethodsAllowEmptyAndCustomConfiguration(t *testing.T) {
	original := PayMethods2JsonString()
	t.Cleanup(func() { assert.NoError(t, UpdatePayMethodsByJsonString(original)) })
	require.NoError(t, UpdatePayMethodsByJsonString("[]"))
	assert.Equal(t, "[]", PayMethods2JsonString())
	assert.False(t, ContainsPayMethod("alipay"))
	require.NoError(t, UpdatePayMethodsByJsonString(`[{"name":"My payment","type":"my_payment"}]`))
	assert.True(t, ContainsPayMethod("my_payment"))
	assert.Equal(t, "My payment", GetPayMethods()[0]["name"])
}

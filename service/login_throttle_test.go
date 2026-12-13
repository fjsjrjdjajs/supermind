package service

import (
	"strings"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// One reservation script reads the identifier and account counters together.
// Sharded Redis hashes only the text inside the first brace pair, so every
// counter key carries the same tag. Miniredis does not enforce slots, so
// check the tags explicitly.
func TestLoginFailureKeysShareClusterHashTag(t *testing.T) {
	for _, keys := range [][]string{
		loginFailureKeys(7, " Alice@Example.com "),
		loginFailureKeys(0, "{evil}name"),
	} {
		for _, key := range keys {
			_, suffix, ok := strings.Cut(key, "{")
			require.True(t, ok, key)
			tag, _, ok := strings.Cut(suffix, "}")
			require.True(t, ok, key)
			assert.Equal(t, "loginFailure", tag, key)
		}
	}
	assert.Equal(t, []string{"{loginFailure}:name:alice@example.com", "{loginFailure}:user:7"}, loginFailureKeys(7, " Alice@Example.com "))
}

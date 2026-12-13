package model

import (
	"testing"

	"github.com/SuperMind/supermind/common"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestTokenAutoGroupsRoundTripThroughRedisHashCache(t *testing.T) {
	useUserCacheMiniRedis(t)
	token := Token{
		Id:         42,
		UserId:     7,
		Key:        "token-auto-groups-cache-key",
		Name:       "auto-cache",
		Group:      "auto",
		AutoGroups: `["vip","default"]`,
	}

	require.NoError(t, cacheSetTokenForTest(token))
	cached, err := cacheGetTokenByKey(token.Key)
	require.NoError(t, err)
	assert.Equal(t, token.AutoGroups, cached.AutoGroups)
	groups, err := cached.GetAutoGroups()
	require.NoError(t, err)
	assert.Equal(t, []string{"vip", "default"}, groups)
}

func TestTokenAllowUserQuotaQueryRoundTripsThroughRedisHashCache(t *testing.T) {
	server := useUserCacheMiniRedis(t)
	token := Token{Id: 43, UserId: 7, Key: "token-user-quota-cache-key", Name: "user-quota-cache", AllowUserQuotaQuery: true}

	initialized, err := cacheInitToken(token)
	require.NoError(t, err)
	require.Equal(t, 1, initialized)
	cached, err := cacheGetTokenByKey(token.Key)
	require.NoError(t, err)
	assert.True(t, cached.AllowUserQuotaQuery)
	assert.Positive(t, server.TTL(getTokenCacheKey(token.Key)))
}

func TestTokenUpdateSynchronouslyNarrowsPreheatedAutoGroupsCache(t *testing.T) {
	truncateTables(t)
	useUserCacheMiniRedis(t)
	token := Token{
		UserId:          7,
		Key:             "token-auto-groups-update-cache-key",
		Name:            "auto-cache-update",
		Status:          common.TokenStatusEnabled,
		ExpiredTime:     -1,
		UnlimitedQuota:  true,
		Group:           "auto",
		CrossGroupRetry: true,
		AutoGroups:      `["default","vip"]`,
	}
	require.NoError(t, token.Insert())
	require.NoError(t, cacheSetTokenForTest(token))

	preheated, err := cacheGetTokenByKey(token.Key)
	require.NoError(t, err)
	assert.JSONEq(t, `["default","vip"]`, preheated.AutoGroups)

	require.NoError(t, token.SetAutoGroups([]string{"vip"}))
	require.NoError(t, token.Update())
	// Update narrows access: it evicts the entry and sets a fence before writing. The next read must
	// see the restricted groups rather than the broader cached value.
	_, cacheErr := cacheGetTokenByKey(token.Key)
	require.Error(t, cacheErr, "the pre-update cache entry must be invalidated")
	reloaded, err := GetTokenByKey(token.Key, false)
	require.NoError(t, err)
	assert.JSONEq(t, `["vip"]`, reloaded.AutoGroups)
}

// cacheSetTokenForTest writes a complete token hash, including quota fields,
// to simulate a fully populated cache.
func cacheSetTokenForTest(token Token) error {
	_, err := cacheInitToken(token)
	return err
}

// Turning a key on or off must not write back the remain_quota it read: a request can reserve or
// refund quota on the key between that read and the write.
func TestTokenStatusUpdateKeepsConcurrentQuotaChanges(t *testing.T) {
	truncateTables(t)
	token := Token{UserId: 7, Key: "token-status-only-key", Name: "status-only", Status: common.TokenStatusEnabled, ExpiredTime: -1, RemainQuota: 100}
	require.NoError(t, token.Insert())
	snapshot, err := GetTokenByIds(token.Id, token.UserId)
	require.NoError(t, err)

	require.NoError(t, DecreaseTokenQuota(token.Id, token.Key, 60))
	snapshot.Status = common.TokenStatusDisabled
	require.NoError(t, snapshot.UpdateStatus())

	stored, err := GetTokenByIds(token.Id, token.UserId)
	require.NoError(t, err)
	assert.Equal(t, common.TokenStatusDisabled, stored.Status)
	assert.Equal(t, 40, stored.RemainQuota, "the reservation made after the read must stay")
}

// When Redis cannot drop a token's cached hash, every node keeps
// authenticating with it. Disabling or deleting the token then fails instead
// of reporting a revocation that the cache would ignore until it expires.
func TestTokenMutationsFailWhenTheCacheCannotBeInvalidated(t *testing.T) {
	for _, test := range []struct {
		name   string
		mutate func(token *Token) error
	}{
		{name: "update", mutate: func(token *Token) error { token.Status = common.TokenStatusDisabled; return token.Update() }},
		{name: "status", mutate: func(token *Token) error { token.Status = common.TokenStatusDisabled; return token.UpdateStatus() }},
		{name: "delete", mutate: func(token *Token) error { return token.Delete() }},
		{name: "batch delete", mutate: func(token *Token) error {
			_, err := BatchDeleteTokens([]int{token.Id}, token.UserId)
			return err
		}},
	} {
		t.Run(test.name, func(t *testing.T) {
			truncateTables(t)
			server := useUserCacheMiniRedis(t)
			token := Token{UserId: 7, Key: "token-cache-down-key", Name: "cache-down", Status: common.TokenStatusEnabled, ExpiredTime: -1, UnlimitedQuota: true}
			require.NoError(t, token.Insert())
			require.NoError(t, cacheSetTokenForTest(token))

			server.SetError("READONLY replica")
			err := test.mutate(&token)
			server.SetError("")

			require.Error(t, err)
			assert.NotContains(t, err.Error(), "READONLY", "the Redis error stays in the log")
			stored, readErr := GetTokenByIds(token.Id, token.UserId)
			require.NoError(t, readErr, "the token must not be deleted")
			assert.Equal(t, common.TokenStatusEnabled, stored.Status)
		})
	}
}

package cachex

import (
	"testing"
	"time"

	"github.com/alicebob/miniredis/v2"
	"github.com/go-redis/redis/v8"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func redisTestCache(t *testing.T, ns Namespace) *HybridCache[int] {
	t.Helper()
	server := miniredis.RunT(t)
	client := redis.NewClient(&redis.Options{Addr: server.Addr()})
	t.Cleanup(func() { require.NoError(t, client.Close()) })
	return NewHybridCache(HybridCacheConfig[int]{Namespace: ns, Redis: client, RedisCodec: IntCodec{}})
}

func TestRedisLiteralCachePrefix(t *testing.T) {
	for _, rule := range []string{"team*", "team?", "team[1]", `team\1`} {
		t.Run(rule, func(t *testing.T) {
			cache := redisTestCache(t, "affinity")
			require.NoError(t, cache.SetWithTTL(rule+":model", 1, time.Minute))
			require.NoError(t, cache.SetWithTTL("team1:model", 2, time.Minute))
			n, err := cache.DeleteByPrefix(rule)
			require.NoError(t, err)
			assert.Equal(t, 1, n)
			keys, err := cache.Keys()
			require.NoError(t, err)
			assert.Equal(t, []string{"affinity:team1:model"}, keys)
		})
	}
}

func TestRedisPurgeLiteralNamespace(t *testing.T) {
	cache := redisTestCache(t, "team*")
	other := NewHybridCache(HybridCacheConfig[int]{Namespace: "team1", Redis: cache.redis, RedisCodec: IntCodec{}})
	require.NoError(t, cache.SetWithTTL("model", 1, time.Minute))
	require.NoError(t, other.SetWithTTL("model", 2, time.Minute))
	keys, err := cache.Keys()
	require.NoError(t, err)
	assert.Equal(t, []string{"team*:model"}, keys)
	require.NoError(t, cache.Purge())
	keys, err = cache.Keys()
	require.NoError(t, err)
	assert.Empty(t, keys)
	_, found, err := other.Get("model")
	require.NoError(t, err)
	assert.True(t, found)
}

func TestDeleteManyCountsEachKeyOnce(t *testing.T) {
	for name, cache := range map[string]*HybridCache[int]{
		"redis":  redisTestCache(t, "affinity"),
		"memory": NewHybridCache(HybridCacheConfig[int]{Namespace: "affinity"}),
	} {
		t.Run(name, func(t *testing.T) {
			require.NoError(t, cache.SetWithTTL("rule", 1, time.Minute))
			result, err := cache.DeleteMany([]string{"rule", "affinity:rule", "absent"})
			require.NoError(t, err)
			assert.Equal(t, map[string]bool{"affinity:rule": true, "affinity:absent": false}, result)
		})
	}
}

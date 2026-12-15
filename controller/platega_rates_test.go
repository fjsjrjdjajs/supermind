package controller

import (
	"io"
	"net/http"
	"strings"
	"testing"
	"time"

	"github.com/stretchr/testify/require"
)

const plategaHistoryFixture = `<?xml version="1.0" encoding="windows-1251"?>
<ValCurs ID="R01235">
 <Record Date="30.11.2026" Id="R01235"><Nominal>1</Nominal><Value>83,4818</Value></Record>
 <Record Date="20.11.2026" Id="R01235"><Nominal>1</Nominal><Value>82,20</Value></Record>
 <Record Date="10.11.2026" Id="R01235"><Nominal>10</Nominal><Value>810,45</Value></Record>
 <Record Date="31.10.2026" Id="R01235"><Nominal>1</Nominal><Value>80</Value></Record>
</ValCurs>`

func TestPlategaReferenceHistory(t *testing.T) {
	// 22:00 UTC is already the following calendar date in Moscow.
	now := time.Date(2026, 11, 29, 22, 0, 0, 0, time.UTC)
	history, err := decodePlategaRateHistory([]byte(plategaHistoryFixture), now)
	require.NoError(t, err)
	require.Len(t, history.Rates, 30)
	require.Equal(t, plategaRatePoint{"2026-11-01", "80"}, history.Rates[0])
	require.Equal(t, plategaRatePoint{"2026-11-10", "81.045"}, history.Rates[9])
	require.Equal(t, plategaRatePoint{"2026-11-29", "82.2"}, history.Rates[28])
	require.Equal(t, plategaRatePoint{"2026-11-30", "83.4818"}, history.Rates[29])
	require.Equal(t, "2026-11-30", history.EffectiveDate)
	for _, broken := range []string{
		strings.ReplaceAll(plategaHistoryFixture, "R01235", "R01239"),
		strings.Replace(plategaHistoryFixture, "Id=\"R01235\"", "Id=\"R01239\"", 1),
		strings.Replace(plategaHistoryFixture, "30.11", "01.12", 1),
		strings.Replace(plategaHistoryFixture, "30.11", "20.11", 1),
		strings.Replace(plategaHistoryFixture, "31.10", "02.11", 1),
		strings.Replace(plategaHistoryFixture, "83,4818", "0", 1),
		strings.Replace(plategaHistoryFixture, "10.11", "05.11", 1),
		plategaHistoryFixture + "<extra/>",
	} {
		_, err = decodePlategaRateHistory([]byte(broken), now)
		require.ErrorIs(t, err, errCBR)
	}
}

func TestPlategaReferenceCache(t *testing.T) {
	now := time.Date(2026, 11, 30, 9, 0, 0, 0, cbrMoscow)
	var cache plategaRateCache
	old := cbrClient
	client := *old
	cbrClient = &client
	t.Cleanup(func() { cbrClient = old })
	calls := 0
	client.Transport = plategaTransport(func(r *http.Request) (*http.Response, error) {
		calls++
		require.Equal(t, "www.cbr.ru", r.URL.Host)
		require.Equal(t, "/scripts/XML_dynamic.asp", r.URL.Path)
		require.Equal(t, "R01235", r.URL.Query().Get("VAL_NM_RQ"))
		require.Empty(t, r.Header.Get("X-Secret"))
		require.Empty(t, r.Header.Get("X-MerchantId"))
		if calls != 1 {
			return nil, io.ErrUnexpectedEOF
		}
		require.Equal(t, "30/11/2026", r.URL.Query().Get("date_req2"))
		return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(plategaHistoryFixture))}, nil
	})
	first := cache.read(t.Context(), now)
	require.Len(t, first.Rates, 30)
	require.False(t, first.Cached)
	require.Equal(t, first, cache.read(t.Context(), now.Add(59*time.Minute)))
	require.Equal(t, 1, calls)
	fallback := cache.read(t.Context(), now.Add(time.Hour))
	require.True(t, fallback.Cached)
	require.Equal(t, first.CheckedAt, fallback.CheckedAt)
	require.Equal(t, first.Rates, fallback.Rates)
	require.Equal(t, fallback, cache.read(t.Context(), now.Add(time.Hour+time.Second)))
	require.Equal(t, 2, calls)
	require.Empty(t, cache.read(t.Context(), now.Add(24*time.Hour)).Rates)
}

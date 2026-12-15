package controller

import (
	"context"
	"encoding/xml"
	"sync"
	"time"
)

// This read-only reference series never updates the rate used by checkout.
// Opening the settings works before any merchant credentials have been saved.
type plategaRatePoint struct {
	Date string `json:"date"`
	Rate string `json:"rate"`
}

type plategaRateHistory struct {
	Rates         []plategaRatePoint `json:"rates"`
	EffectiveDate string             `json:"effective_date"`
	CheckedAt     int64              `json:"checked_at"`
	Cached        bool               `json:"cached"`
}

type plategaRateCache struct {
	mu      sync.Mutex
	history plategaRateHistory
	next    time.Time
}

var plategaRates plategaRateCache

func (cache *plategaRateCache) read(ctx context.Context, now time.Time) plategaRateHistory {
	cache.mu.Lock()
	defer cache.mu.Unlock()
	now = now.In(cbrMoscow)
	if !now.Before(cache.next) {
		history, err := fetchPlategaRateHistory(ctx, now)
		if err == nil {
			cache.history = history
			cache.next = now.Add(time.Hour)
		} else if ctx.Err() == nil {
			cache.next = now.Add(time.Minute)
			cache.history.Cached = true
		}
	}
	if now.Sub(time.Unix(cache.history.CheckedAt, 0)) >= 24*time.Hour {
		return plategaRateHistory{}
	}
	return cache.history
}

func fetchPlategaRateHistory(ctx context.Context, now time.Time) (plategaRateHistory, error) {
	// Request an additional fortnight to cover non-publication days at the
	// beginning of the 30-day window, including the New Year holidays.
	const format = "02/01/2006"
	url := "https://www.cbr.ru/scripts/XML_dynamic.asp?date_req1=" + now.AddDate(0, 0, -43).Format(format) + "&date_req2=" + now.Format(format) + "&VAL_NM_RQ=R01235"
	raw, err := fetchCBRXML(ctx, url)
	if err != nil {
		return plategaRateHistory{}, err
	}
	return decodePlategaRateHistory(raw, now)
}

func decodePlategaRateHistory(raw []byte, now time.Time) (plategaRateHistory, error) {
	var table struct {
		XMLName xml.Name `xml:"ValCurs"`
		ID      string   `xml:"ID,attr"`
		Rows    []struct {
			ID      string `xml:"Id,attr"`
			Date    string `xml:"Date,attr"`
			Nominal int64  `xml:"Nominal"`
			Value   string `xml:"Value"`
		} `xml:"Record"`
	}
	if decodeCBRXML(raw, &table) != nil || table.ID != "R01235" || len(table.Rows) == 0 || len(table.Rows) > 44 {
		return plategaRateHistory{}, errCBR
	}
	now = now.In(cbrMoscow)
	first := time.Date(now.Year(), now.Month(), now.Day(), 0, 0, 0, 0, cbrMoscow).AddDate(0, 0, -29)
	published := make(map[time.Time]string, len(table.Rows))
	for _, row := range table.Rows {
		date, err := time.ParseInLocation("02.01.2006", row.Date, cbrMoscow)
		if err != nil || row.ID != table.ID || date.After(now) || date.Before(first.AddDate(0, 0, -14)) || published[date] != "" {
			return plategaRateHistory{}, errCBR
		}
		rate, err := cbrUnitRate(row.Value, row.Nominal)
		if err != nil {
			return plategaRateHistory{}, err
		}
		published[date] = rate
	}
	history := plategaRateHistory{CheckedAt: now.Unix()}
	// The official rate stays in effect until the next publication.
	var effective time.Time
	for day := first.AddDate(0, 0, -14); !day.After(now); day = day.AddDate(0, 0, 1) {
		if published[day] != "" {
			effective = day
		}
		if day.Before(first) {
			continue
		}
		if day.Sub(effective) >= 14*24*time.Hour {
			return plategaRateHistory{}, errCBR
		}
		history.Rates = append(history.Rates, plategaRatePoint{Date: day.Format(time.DateOnly), Rate: published[effective]})
	}
	history.EffectiveDate = effective.Format(time.DateOnly)
	return history, nil
}

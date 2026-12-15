package controller

import (
	"bytes"
	"context"
	"encoding/xml"
	"errors"
	"io"
	"net/http"
	"strings"
	"sync"
	"time"

	"github.com/SuperMind/supermind/common"
	"github.com/SuperMind/supermind/model"
	"github.com/shopspring/decimal"
	"golang.org/x/text/encoding/charmap"
)

// This option is separate from the encrypted merchant settings so a background
// refresh cannot overwrite the operator's manual rate or credentials.
const plategaCBROption = "PlategaCBRQuote"

type plategaCBRQuote struct {
	Rate      string `json:"rate"`
	Date      string `json:"date"`
	CheckedAt int64  `json:"checked_at"`
}

var (
	cbrMoscow    = time.FixedZone("MSK", 3*60*60)
	cbrRefreshMu sync.Mutex
	cbrClient    = &http.Client{Timeout: 6 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	errCBR       = errors.New("invalid or unavailable Bank of Russia quotation")
)

func storedPlategaQuote() plategaCBRQuote {
	common.OptionMapRWMutex.RLock()
	raw := common.OptionMap[plategaCBROption]
	common.OptionMapRWMutex.RUnlock()
	var q plategaCBRQuote
	if raw == "" || common.UnmarshalJsonStr(raw, &q) != nil {
		return plategaCBRQuote{}
	}
	return q
}

func (q plategaCBRQuote) valid(now time.Time) bool {
	age := now.Sub(time.Unix(q.CheckedAt, 0))
	if age < 0 || age >= 24*time.Hour || !plategaRate.MatchString(q.Rate) {
		return false
	}
	// The official date may predate a weekend or the New Year holidays.
	date, err := time.ParseInLocation(time.DateOnly, q.Date, cbrMoscow)
	if err != nil || date.After(now) || now.Sub(date) >= 14*24*time.Hour {
		return false
	}
	rate, err := decimal.NewFromString(q.Rate)
	return err == nil && rate.IsPositive()
}

func plategaCheckoutSettings() plategaConfig {
	cfg := plategaSettings()
	if cfg.AutoRate {
		cfg.Rate = ""
		if q := storedPlategaQuote(); q.valid(time.Now()) {
			cfg.Rate = q.Rate
		}
	}
	return cfg
}

func decodePlategaCBR(raw []byte, now time.Time) (plategaCBRQuote, error) {
	var table struct {
		XMLName xml.Name `xml:"ValCurs"`
		Date    string   `xml:"Date,attr"`
		Rows    []struct {
			Code    string `xml:"CharCode"`
			Nominal int64  `xml:"Nominal"`
			Value   string `xml:"Value"`
		} `xml:"Valute"`
	}
	if err := decodeCBRXML(raw, &table); err != nil {
		return plategaCBRQuote{}, err
	}
	date, err := time.ParseInLocation("02.01.2006", table.Date, cbrMoscow)
	if err != nil {
		return plategaCBRQuote{}, errCBR
	}
	q := plategaCBRQuote{Date: date.Format(time.DateOnly), CheckedAt: now.Unix()}
	for _, row := range table.Rows {
		if row.Code != "USD" {
			continue
		}
		if q.Rate != "" {
			return plategaCBRQuote{}, errCBR
		}
		q.Rate, err = cbrUnitRate(row.Value, row.Nominal)
		if err != nil {
			return plategaCBRQuote{}, err
		}
	}
	if !q.valid(now) {
		return plategaCBRQuote{}, errCBR
	}
	return q, nil
}

func fetchPlategaCBR(ctx context.Context, now time.Time) (plategaCBRQuote, error) {
	// Ask for today's effective rate, not a rate announced for tomorrow.
	endpoint := "https://www.cbr.ru/scripts/XML_daily.asp?date_req=" + now.In(cbrMoscow).Format("02/01/2006")
	raw, err := fetchCBRXML(ctx, endpoint)
	if err != nil {
		return plategaCBRQuote{}, err
	}
	return decodePlategaCBR(raw, now)
}

func refreshPlategaCBR(ctx context.Context) error {
	cbrRefreshMu.Lock()
	defer cbrRefreshMu.Unlock()
	now := time.Now()
	old := storedPlategaQuote()
	if old.valid(now) && now.Sub(time.Unix(old.CheckedAt, 0)) < time.Hour {
		return nil
	}
	q, err := fetchPlategaCBR(ctx, now)
	if err != nil {
		return err
	}
	// Never replace a newer effective date with a stale response from a cache.
	if old.valid(now) && q.Date < old.Date {
		return errCBR
	}
	raw, err := common.Marshal(q)
	if err != nil {
		return err
	}
	return model.UpdateOption(plategaCBROption, string(raw))
}

func decodeCBRXML(raw []byte, table any) error {
	dec := xml.NewDecoder(bytes.NewReader(raw))
	dec.CharsetReader = func(name string, r io.Reader) (io.Reader, error) {
		if !strings.EqualFold(name, "windows-1251") {
			return nil, errCBR
		}
		return charmap.Windows1251.NewDecoder().Reader(r), nil
	}
	if err := dec.Decode(table); err != nil {
		return errCBR
	}
	for {
		token, err := dec.Token()
		if err == io.EOF {
			break
		}
		data, ok := token.(xml.CharData)
		if err != nil || !ok || len(bytes.TrimSpace(data)) != 0 {
			return errCBR
		}
	}
	return nil
}

func cbrUnitRate(value string, nominal int64) (string, error) {
	value = strings.Replace(value, ",", ".", 1)
	if nominal <= 0 || !plategaRate.MatchString(value) {
		return "", errCBR
	}
	amount, err := decimal.NewFromString(value)
	if err != nil {
		return "", errCBR
	}
	rate := amount.DivRound(decimal.NewFromInt(nominal), 6)
	if !rate.IsPositive() {
		return "", errCBR
	}
	return rate.String(), nil
}

func fetchCBRXML(ctx context.Context, endpoint string) ([]byte, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, endpoint, nil)
	if err != nil {
		return nil, err
	}
	res, err := cbrClient.Do(req)
	if err != nil {
		return nil, errCBR
	}
	defer func() { _ = res.Body.Close() }()
	if res.StatusCode != http.StatusOK {
		return nil, errCBR
	}
	const limit = 256 << 10
	raw, err := io.ReadAll(io.LimitReader(res.Body, limit+1))
	if err != nil || len(raw) > limit {
		return nil, errCBR
	}
	return raw, nil
}

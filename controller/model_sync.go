package controller

import (
	"context"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"math/rand"
	"net"
	"net/http"
	"sort"
	"strings"
	"sync"
	"time"

	"github.com/SuperMind/supermind/common"
	"github.com/SuperMind/supermind/model"

	"github.com/gin-gonic/gin"
)

func normalizeLocale(locale string) (string, bool) {
	switch strings.ToLower(strings.TrimSpace(locale)) {
	case "", "zh", "zh-cn":
		return "zh", true
	case "en":
		return "en", true
	case "ja":
		return "ja", true
	default:
		return "", false
	}
}

type upstreamModel struct {
	Description string          `json:"description"`
	Endpoints   json.RawMessage `json:"endpoints"`
	Icon        string          `json:"icon"`
	ModelName   string          `json:"model_name"`
	NameRule    int             `json:"name_rule"`
	Status      int             `json:"status"`
	Tags        string          `json:"tags"`
	VendorName  *string         `json:"vendor_name"`
}

type upstreamVendor struct {
	Description string `json:"description"`
	Icon        string `json:"icon"`
	Name        string `json:"name"`
	Status      int    `json:"status"`
}

type metadataCacheEntry struct {
	etag string
	body []byte
}

var (
	metadataCache = make(map[string]metadataCacheEntry)
	cacheMutex    sync.RWMutex
)

func newHTTPClient() *http.Client {
	timeoutSec := common.GetEnvOrDefault("SYNC_HTTP_TIMEOUT_SECONDS", 10)
	dialer := &net.Dialer{Timeout: time.Duration(timeoutSec) * time.Second}
	transport := &http.Transport{
		MaxIdleConns:          100,
		IdleConnTimeout:       90 * time.Second,
		TLSHandshakeTimeout:   time.Duration(timeoutSec) * time.Second,
		ExpectContinueTimeout: 1 * time.Second,
		ResponseHeaderTimeout: time.Duration(timeoutSec) * time.Second,
	}
	if common.TLSInsecureSkipVerify {
		transport.TLSClientConfig = common.InsecureTLSConfig.Clone()
	}
	transport.DialContext = func(ctx context.Context, network, addr string) (net.Conn, error) {
		host, _, err := net.SplitHostPort(addr)
		if err != nil {
			host = addr
		}
		if strings.HasSuffix(host, "github.io") {
			if conn, err := dialer.DialContext(ctx, "tcp4", addr); err == nil {
				return conn, nil
			}
			return dialer.DialContext(ctx, "tcp6", addr)
		}
		return dialer.DialContext(ctx, network, addr)
	}
	return &http.Client{Transport: transport}
}

var (
	httpClientOnce sync.Once
	httpClient     *http.Client
)

func getHTTPClient() *http.Client {
	httpClientOnce.Do(func() {
		httpClient = newHTTPClient()
	})
	return httpClient
}

type metadataHTTPStatus int

func (s metadataHTTPStatus) Error() string {
	return fmt.Sprintf("HTTP %d", int(s))
}

// A mirror can publish a bare array or a BaseLLM envelope. A failed
// envelope must not turn a missing directory into a successful empty one.
func decodeMetadata[T any](body []byte) ([]T, error) {
	if common.GetJsonType(body) == "array" {
		var rows []T
		err := common.Unmarshal(body, &rows)
		return rows, err
	}
	var reply struct {
		Success bool `json:"success"`
		Data    []T  `json:"data"`
	}
	if err := common.Unmarshal(body, &reply); err != nil {
		return nil, err
	}
	if !reply.Success || reply.Data == nil {
		return nil, errors.New("invalid or unsuccessful metadata response")
	}
	return reply.Data, nil
}

func fetchMetadata[T any](ctx context.Context, url string) ([]T, error) {
	var lastErr error
	attempts := max(common.GetEnvOrDefault("SYNC_HTTP_RETRY", 3), 1)
	maxBytes := int64(common.GetEnvOrDefault("SYNC_HTTP_MAX_MB", 10)) << 20
	for attempt := range attempts {
		if attempt > 0 {
			// #nosec G404 -- retry jitter, not a secret
			delay := 200*time.Millisecond*time.Duration(1<<(attempt-1)) + time.Duration(rand.Intn(150))*time.Millisecond
			select {
			case <-ctx.Done():
				return nil, ctx.Err()
			case <-time.After(delay):
			}
		}
		req, err := http.NewRequestWithContext(ctx, http.MethodGet, url, nil)
		if err != nil {
			return nil, err
		}
		// Pin the matching response as well as its validator. Another preview
		// can replace the cache entry before this request returns a 304.
		cacheMutex.RLock()
		cached := metadataCache[url]
		cacheMutex.RUnlock()
		if cached.etag != "" {
			req.Header.Set("If-None-Match", cached.etag)
		}
		resp, err := getHTTPClient().Do(req)
		if err != nil {
			lastErr = err
			continue
		}
		var body []byte
		if resp.StatusCode == http.StatusOK {
			body, err = io.ReadAll(io.LimitReader(resp.Body, maxBytes+1))
		}
		_ = resp.Body.Close()
		switch resp.StatusCode {
		case http.StatusNotModified:
			if cached.etag == "" {
				return nil, errors.New("cache miss for 304 response")
			}
			body = cached.body
		case http.StatusNotFound:
			return nil, metadataHTTPStatus(resp.StatusCode)
		case http.StatusOK:
			if err != nil {
				lastErr = err
				continue
			}
		default:
			lastErr = metadataHTTPStatus(resp.StatusCode)
			continue
		}
		if int64(len(body)) > maxBytes {
			return nil, errors.New("upstream metadata exceeds size limit")
		}
		rows, err := decodeMetadata[T](body)
		if err != nil {
			lastErr = err
			continue
		}
		if resp.StatusCode == http.StatusOK {
			cacheMutex.Lock()
			if etag := resp.Header.Get("ETag"); etag != "" {
				metadataCache[url] = metadataCacheEntry{etag: etag, body: body}
			} else {
				delete(metadataCache, url)
			}
			cacheMutex.Unlock()
		}
		return rows, nil
	}
	return nil, lastErr
}

type metadataSyncSource struct {
	Locale     string `json:"locale"`
	ModelsURL  string `json:"models_url"`
	VendorsURL string `json:"vendors_url"`
	Version    string `json:"version"`
}

func metadataCatalogSources(locale string) []metadataSyncSource {
	const officialBase = "https://basellm.github.io/llm-metadata"
	base := strings.TrimRight(common.GetEnvOrDefaultString("SYNC_UPSTREAM_BASE", officialBase), "/")
	root := base + "/api/i18n/" + locale
	// "newapi" is the published BaseLLM format, independent of the console's name.
	published := metadataSyncSource{
		Locale:     locale,
		ModelsURL:  root + "/newapi/models.json",
		VendorsURL: root + "/newapi/vendors.json",
	}
	if base == officialBase {
		return []metadataSyncSource{published}
	}
	// Existing private mirrors may serve their own catalog. Never leave the
	// configured mirror or fill in just one missing file from another catalog.
	private := metadataSyncSource{
		Locale:     locale,
		ModelsURL:  root + "/supermind/models.json",
		VendorsURL: root + "/supermind/vendors.json",
	}
	return []metadataSyncSource{private, published}
}

func metadataDownloadError(file, locale string, err error) error {
	params := map[string]any{"file": file, "locale": locale}
	if status, ok := err.(metadataHTTPStatus); ok {
		params["status"] = int(status)
		return common.NewMessage("Could not load {{file}} for {{locale}} (HTTP {{status}}). Check the metadata source.", params)
	}
	return common.NewMessage("Could not load {{file}} for {{locale}}. Check the metadata source and try again.", params)
}

type metadataSyncField struct {
	Field    string `json:"field"`
	Local    any    `json:"local"`
	Upstream any    `json:"upstream"`
}

type metadataSyncCandidate struct {
	LocalVendorAuto    bool                  `json:"local_vendor_auto"`
	UpstreamVendorAuto bool                  `json:"upstream_vendor_auto"`
	InheritedRule      string                `json:"inherited_rule,omitempty"`
	ModelName          string                `json:"model_name"`
	Kind               string                `json:"kind"`
	Scope              string                `json:"scope"`
	RecordVersion      string                `json:"record_version"`
	Fields             []metadataSyncField   `json:"fields"`
	Upstream           *model.MetadataValues `json:"upstream,omitempty"`
	VendorToCreate     string                `json:"vendor_to_create,omitempty"`
}

func fetchMetadataCatalog(c *gin.Context, locale string) (metadataSyncSource, map[string]model.MetadataValues, map[string]model.Vendor, error) {
	resolved, valid := normalizeLocale(locale)
	if !valid {
		return metadataSyncSource{}, nil, nil, errors.New("unsupported metadata language")
	}
	ctx, cancel := context.WithTimeout(c.Request.Context(), time.Duration(common.GetEnvOrDefault("SYNC_HTTP_TIMEOUT_SECONDS", 15))*time.Second)
	defer cancel()
	var source metadataSyncSource
	var sourceModels []upstreamModel
	var sourceVendors []upstreamVendor
	var modelsErr, vendorsErr error
	for _, candidate := range metadataCatalogSources(resolved) {
		source = candidate
		var wg sync.WaitGroup
		wg.Go(func() { sourceModels, modelsErr = fetchMetadata[upstreamModel](ctx, candidate.ModelsURL) })
		wg.Go(func() { sourceVendors, vendorsErr = fetchMetadata[upstreamVendor](ctx, candidate.VendorsURL) })
		wg.Wait()
		if modelsErr != metadataHTTPStatus(http.StatusNotFound) || vendorsErr != metadataHTTPStatus(http.StatusNotFound) {
			break
		}
	}
	if modelsErr != nil {
		return source, nil, nil, metadataDownloadError("models.json", resolved, modelsErr)
	}
	if vendorsErr != nil {
		return source, nil, nil, metadataDownloadError("vendors.json", resolved, vendorsErr)
	}
	models := make(map[string]model.MetadataValues)
	vendors := make(map[string]model.Vendor)
	for _, vendor := range sourceVendors {
		vendor.Name = strings.TrimSpace(vendor.Name)
		if vendor.Name == "" {
			continue
		}
		vendors[vendor.Name] = model.Vendor{Name: vendor.Name, Description: vendor.Description, Icon: vendor.Icon, Status: vendor.Status}
	}
	vendorNames := model.UpstreamVendorNames(vendors)
	for _, item := range sourceModels {
		if strings.TrimSpace(item.ModelName) == "" {
			continue
		}
		endpoints := ""
		if len(item.Endpoints) > 0 && string(item.Endpoints) != "null" {
			if err := common.Unmarshal(item.Endpoints, &endpoints); err != nil {
				endpoints = string(item.Endpoints)
			}
		}
		values := model.MetadataValues{Description: item.Description, Icon: item.Icon, Tags: item.Tags, VendorMissing: item.VendorName == nil, Endpoints: endpoints, NameRule: item.NameRule, Status: item.Status}
		if item.VendorName != nil {
			values.Vendor = strings.TrimSpace(*item.VendorName)
			if actual := vendorNames[model.MetadataVendorKey(values.Vendor)]; actual != "" {
				values.Vendor = actual
			}
		}
		if err := model.ValidateMetadataValues(values); err != nil {
			return source, nil, nil, fmt.Errorf("model %s: %w", item.ModelName, err)
		}
		if _, duplicate := models[item.ModelName]; duplicate {
			return source, nil, nil, fmt.Errorf("duplicate upstream model: %s", item.ModelName)
		}
		models[item.ModelName] = values
	}
	encoded, err := common.Marshal([]any{source.Locale, models, vendors})
	if err != nil {
		return source, nil, nil, err
	}
	source.Version = fmt.Sprintf("%x", sha256.Sum256(encoded))
	return source, models, vendors, nil
}

func SyncUpstreamPreview(c *gin.Context) {
	source, upstream, upstreamVendors, err := fetchMetadataCatalog(c, c.Query("locale"))
	if err != nil {
		common.ApiError(c, err)
		return
	}
	locals, vendors, err := model.GetMetadataSyncState(model.DB)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	missing, err := model.GetMissingModels()
	if err != nil {
		common.ApiError(c, err)
		return
	}
	siteNames := make(map[string]bool)
	allNames := make(map[string]bool)
	for name := range locals {
		siteNames[name] = true
		allNames[name] = true
	}
	for _, name := range missing {
		siteNames[name] = true
		allNames[name] = true
	}
	for name := range upstream {
		allNames[name] = true
	}
	names := make([]string, 0, len(allNames))
	for name := range allNames {
		names = append(names, name)
	}
	sort.Strings(names)
	inherited, err := model.InheritedModelRules(model.DB, names)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	candidates := make([]metadataSyncCandidate, 0, len(names))
	for _, name := range names {
		candidate := metadataSyncCandidate{ModelName: name, Scope: "catalog", Kind: "create", Fields: []metadataSyncField{}}
		if siteNames[name] {
			candidate.Scope = "site"
		}
		local := locals[name]
		up, found := upstream[name]
		if !found {
			candidate.Kind = "missing_upstream"
			candidates = append(candidates, candidate)
			continue
		}
		candidate.Upstream = &up
		sourceRow := local
		if local == nil && up.NameRule == model.NameRuleExact {
			sourceRow = inherited[name]
			if sourceRow != nil {
				candidate.InheritedRule = sourceRow.ModelName
			}
		}
		var localVendor *model.Vendor
		if sourceRow != nil {
			localVendor = vendors[sourceRow.VendorID]
			candidate.LocalVendorAuto = sourceRow.UsesAutoVendor()
		}
		matched := model.FindMetadataVendor(vendors, up.Vendor)
		candidate.RecordVersion = model.MetadataRecordVersion(sourceRow, localVendor, matched)
		if local == nil && up.Vendor == "" && sourceRow != nil && sourceRow.VendorID != 0 && (sourceRow.VendorID < 0 || localVendor == nil) {
			candidate.Kind = "invalid_inherited_vendor"
			candidates = append(candidates, candidate)
			continue
		}
		if local != nil && local.SyncOfficial == 0 {
			candidate.Kind = "blocked"
			candidates = append(candidates, candidate)
			continue
		}
		if matched != nil {
			up.Vendor = matched.Name
		} else if up.Vendor != "" {
			if _, exists := upstreamVendors[up.Vendor]; !exists {
				candidate.Kind = "missing_vendor"
				candidates = append(candidates, candidate)
				continue
			}
			candidate.VendorToCreate = up.Vendor
		}
		localValues := model.MetadataValues{}
		if local != nil {
			candidate.Kind = "update"
			localValues = model.MetadataValues{Description: local.Description, Icon: local.Icon, Tags: local.Tags, Endpoints: local.Endpoints, NameRule: local.NameRule, Status: local.Status}
		}
		if localVendor != nil {
			localValues.Vendor = localVendor.Name
		}
		if candidate.LocalVendorAuto && up.NameRule == model.NameRuleExact {
			if v := model.AutomaticVendor(name, vendors); v != nil {
				localValues.Vendor = v.Name
			}
		}
		// An import without a supplier inherits the matching rule on creation.
		// Omission on an update leaves the current assignment untouched.
		if local == nil && up.Vendor == "" {
			candidate.UpstreamVendorAuto = sourceRow == nil || candidate.LocalVendorAuto
			up.Vendor = localValues.Vendor
			if sourceRow == nil && up.NameRule == model.NameRuleExact {
				if v := model.AutomaticVendor(name, vendors); v != nil {
					up.Vendor = v.Name
				}
			}
		} else if local != nil && up.VendorMissing {
			candidate.UpstreamVendorAuto = candidate.LocalVendorAuto
			up.Vendor = localValues.Vendor
		}
		localRaw, _ := common.Marshal(localValues)
		upRaw, _ := common.Marshal(up)
		var localFields, upFields map[string]any
		_ = common.Unmarshal(localRaw, &localFields)
		_ = common.Unmarshal(upRaw, &upFields)
		for _, field := range model.MetadataSyncFields {
			if local == nil || localFields[field] != upFields[field] || field == "vendor" && candidate.LocalVendorAuto != candidate.UpstreamVendorAuto {
				candidate.Fields = append(candidate.Fields, metadataSyncField{Field: field, Local: localFields[field], Upstream: upFields[field]})
			}
		}
		if local != nil && len(candidate.Fields) == 0 {
			candidate.Kind = "unchanged"
		}
		candidates = append(candidates, candidate)
	}
	common.ApiSuccess(c, gin.H{"source": source, "candidates": candidates})
}

func SyncUpstreamModels(c *gin.Context) {
	var request struct {
		Locale        string                        `json:"locale"`
		SourceVersion string                        `json:"source_version"`
		Selections    []model.MetadataSyncSelection `json:"selections"`
	}
	if err := common.DecodeJson(c.Request.Body, &request); err != nil || len(request.Selections) == 0 || request.SourceVersion == "" {
		c.JSON(http.StatusBadRequest, gin.H{"success": false, "message": "Preview and select metadata changes before applying"})
		return
	}
	source, upstream, vendors, err := fetchMetadataCatalog(c, request.Locale)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	if source.Version != request.SourceVersion {
		c.JSON(http.StatusConflict, gin.H{"success": false, "message": "Upstream metadata changed; preview again"})
		return
	}
	updates := make([]model.MetadataSyncUpdate, 0, len(request.Selections))
	for _, selection := range request.Selections {
		values, exists := upstream[selection.ModelName]
		if !exists {
			c.JSON(http.StatusConflict, gin.H{"success": false, "message": "Selected upstream model is no longer available"})
			return
		}
		updates = append(updates, model.MetadataSyncUpdate{MetadataSyncSelection: selection, Values: values})
	}
	result, err := model.ApplyMetadataSync(updates, vendors)
	if err != nil {
		status := http.StatusBadRequest
		if errors.Is(err, model.ErrMetadataSyncConflict) {
			status = http.StatusConflict
		}
		c.JSON(status, gin.H{"success": false, "message": err.Error()})
		return
	}
	recordManageAudit(c, "model.metadata.sync", map[string]any{"created_models": result.CreatedModels, "updated_models": result.UpdatedModels, "created_vendors": result.CreatedVendors})
	common.ApiSuccess(c, result)
}

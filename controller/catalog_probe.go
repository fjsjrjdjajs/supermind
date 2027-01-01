package controller

import (
	"context"
	"io"
	"net/http"
	"net/url"
	"slices"
	"strings"
	"sync/atomic"
	"time"

	"github.com/SuperMind/supermind/common"
	"github.com/SuperMind/supermind/constant"
	"github.com/SuperMind/supermind/model"
	"github.com/SuperMind/supermind/relaykit/dto"
	"github.com/SuperMind/supermind/service"
)

// These providers have a fixed, read-only model-list route, including the
// built-in vLLM and SGLang presets. User-defined routes and plugins do not.
var catalogProbeTypes = []int{
	constant.ChannelTypeOpenAI, constant.ChannelTypeAnthropic, constant.ChannelTypeDeepSeek,
	constant.ChannelTypeMistral, constant.ChannelTypeOpenRouter, constant.ChannelTypeXai,
	constant.ChannelTypeSiliconFlow, constant.ChannelTypeMoonshot, constant.ChannelTypeSuperMind,
	constant.ChannelTypeAli, constant.ChannelTypeVolcEngine, constant.ChannelTypeZhipu_v4,
	constant.ChannelTypeGemini, constant.ChannelTypeOllama, constant.ChannelTypeVLLM, constant.ChannelTypeSGLang,
}

const catalogInventoryTaskType = "catalog_inventory"

// A running model_update owns the first slice. A longer scan hands its cursor
// to one leased continuation, freeing model_update for the next admin request.
var lastCatalogProbe atomic.Int64
var catalogCursor atomic.Int64

type catalogInventoryTask struct {
	AfterID int `json:"after_id"`
}

func (catalogInventoryTask) Type() string { return catalogInventoryTaskType }

func (catalogInventoryTask) Run(ctx context.Context, task *model.SystemTask, runnerID string) {
	var payload catalogInventoryTask
	err := task.DecodePayload(&payload)
	if err == nil && (modelUpdateHandler{}).Enabled() && common.GetEnvOrDefaultBool("CHANNEL_CATALOG_AVAILABILITY_ENABLED", true) {
		// The preceding slice can yield before its last inter-request delay.
		if common.RequestInterval > 0 {
			select {
			case <-ctx.Done():
				err = ctx.Err()
			case <-time.After(common.RequestInterval):
			}
		}
		if err == nil {
			_, _, err = scanCatalogInventory(ctx, payload.AfterID, time.Time{})
		}
	}
	status := model.SystemTaskStatusSucceeded
	if err != nil {
		status = model.SystemTaskStatusFailed
	}
	finishSystemTaskHandler(task, runnerID, status, nil, err)
}

func runCatalogInventoryPass(ctx context.Context) {
	if ctx == nil {
		ctx = context.Background()
	}
	cursor := int(catalogCursor.Load())
	if cursor == 0 && common.GetTimestamp()-lastCatalogProbe.Load() < 15*60 {
		return
	}
	continuation, err := model.GetLatestSystemTask(catalogInventoryTaskType)
	if err != nil {
		common.SysLog(common.LogText("catalog inventory task lookup failed: %v", err))
		return
	}
	if continuation != nil && (continuation.Status == model.SystemTaskStatusRunning || continuation.Status == model.SystemTaskStatusPending ||
		(continuation.Status == model.SystemTaskStatusSucceeded && common.GetTimestamp()-continuation.UpdatedAt < 15*60)) {
		return
	}
	cursor, complete, err := scanCatalogInventory(ctx, cursor, time.Now().Add(30*time.Second))
	catalogCursor.Store(int64(cursor))
	if err != nil {
		return
	}
	if !complete {
		if _, _, err := service.EnqueueSystemTask(catalogInventoryTaskType, catalogInventoryTask{AfterID: cursor}); err != nil {
			common.SysLog(common.LogText("catalog inventory continuation failed: %v", err))
			return
		}
	}
	lastCatalogProbe.Store(common.GetTimestamp())
	catalogCursor.Store(0)
}

// Yield only between channels. Each HTTP attempt has its own short deadline.
// The continuation inherits the normal per-channel polling interval.
func scanCatalogInventory(ctx context.Context, cursor int, yieldAt time.Time) (int, bool, error) {
	const batchSize = 32
	for {
		query := model.DB.WithContext(ctx).Where("type IN ?", catalogProbeTypes)
		channels, err := findEnabledChannelsAfterID(query, cursor, batchSize)
		if err != nil {
			return cursor, false, err
		}
		for index, channel := range channels {
			if err := ctx.Err(); err != nil {
				return cursor, false, err
			}
			if !yieldAt.IsZero() && !time.Now().Before(yieldAt) {
				return cursor, false, nil
			}
			cursor = channel.Id
			var settings dto.ChannelOtherSettings
			if channel.OtherSettings != "" && common.UnmarshalJsonStr(channel.OtherSettings, &settings) != nil {
				continue
			}
			if settings.UpstreamModelUpdateCheckEnabled && discoveryMatchesCatalogRoute(channel) {
				continue
			}
			if probeChannelModelCatalog(ctx, channel) && common.RequestInterval > 0 {
				if index == len(channels)-1 && len(channels) < batchSize {
					return cursor, true, ctx.Err()
				}
				if !yieldAt.IsZero() && time.Now().Add(common.RequestInterval).After(yieldAt) {
					return cursor, false, ctx.Err()
				}
				select {
				case <-ctx.Done():
					return cursor, false, ctx.Err()
				case <-time.After(common.RequestInterval):
				}
			}
		}
		if len(channels) < batchSize {
			return cursor, true, ctx.Err()
		}
	}
}

// Native discovery does not use all of the relay's settings. In those cases
// use the route-aware GET when supported, otherwise leave the route unverified.
func discoveryMatchesCatalogRoute(channel *model.Channel) bool {
	if channel.Type != constant.ChannelTypeOllama && channel.Type != constant.ChannelTypeGemini && channel.Type != constant.ChannelTypeCodex {
		return true
	}
	if channel.HeaderOverride != nil {
		if override := strings.TrimSpace(*channel.HeaderOverride); override != "" && override != "{}" {
			return false
		}
	}
	if channel.Type != constant.ChannelTypeOllama {
		return true
	}
	return !channel.ChannelInfo.IsMultiKey && channel.ValidateSettings() == nil && channel.GetSetting().Proxy == ""
}

// probeChannelModelCatalog observes only a saved channel's inventory. It never
// stages channel updates or infers an outage from an unsuccessful list request.
func probeChannelModelCatalog(ctx context.Context, channel *model.Channel) bool {
	if !slices.Contains(catalogProbeTypes, channel.Type) {
		return false
	}
	if strings.TrimSpace(channel.Models) == "" || channel.ValidateSettings() != nil {
		return false
	}
	base := channel.GetBaseURL()
	if base == "" {
		base = constant.GetChannelBaseURL(channel.Type)
	}
	catalogURL := channelModelListURL(channel, base)
	switch channel.Type {
	case constant.ChannelTypeGemini:
		catalogURL = base + "/v1beta/models"
	case constant.ChannelTypeOllama:
		// Its built-in fallback is this gateway's localhost. Only probe a
		// locally configured daemon when the administrator supplied its address.
		if channel.BaseURL == nil || strings.TrimSpace(*channel.BaseURL) == "" {
			return false
		}
		catalogURL = base + "/api/tags"
	}
	endpoint, err := url.Parse(catalogURL)
	if err != nil || endpoint.Hostname() == "" || endpoint.User != nil || endpoint.RawQuery != "" ||
		endpoint.Fragment != "" || endpoint.ForceQuery || (endpoint.Scheme != "https" && endpoint.Scheme != "http") {
		return false
	}

	key := channel.Key
	if channel.ChannelInfo.IsMultiKey {
		// Observe one enabled key without advancing the live polling cursor.
		key = ""
		for i, candidate := range channel.GetKeys() {
			status, ok := channel.ChannelInfo.MultiKeyStatusList[i]
			if (!ok || status == common.ChannelStatusEnabled) && strings.TrimSpace(candidate) != "" {
				key = candidate
				break
			}
		}
		if key == "" {
			return false
		}
	}
	key = strings.TrimSpace(key)
	var headers http.Header
	switch channel.Type {
	case constant.ChannelTypeGemini:
		headers = make(http.Header)
		headers.Set("x-goog-api-key", key)
		err = applyFetchModelsHeaderOverrides(channel, key, headers)
	case constant.ChannelTypeOllama:
		headers = make(http.Header)
		if key != "" {
			headers = GetAuthHeader(key)
		}
		err = applyFetchModelsHeaderOverrides(channel, key, headers)
	default:
		headers, err = buildFetchModelsHeaders(channel, key)
	}
	if err != nil {
		return false
	}
	ctx, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, catalogURL, nil)
	if err != nil {
		return false
	}
	req.Header = headers
	if host := headers.Get("Host"); host != "" && !strings.EqualFold(host, req.URL.Host) {
		// With a plain HTTP proxy, an overridden Host can change the
		// forwarded request's destination. Leave custom authorities to
		// explicitly configured discovery.
		return false
	}
	settings := channel.GetSetting()
	configured, err := service.GetHttpClientWithProxySettings(settings.Proxy, settings)
	if err != nil || configured.Transport == nil {
		return false
	}
	// Keep the channel transport's metadata-address guard, configured proxy,
	// and TLS settings. A redirect must never forward channel credentials.
	client := http.Client{
		Transport: configured.Transport,
		CheckRedirect: func(*http.Request, []*http.Request) error {
			return http.ErrUseLastResponse
		},
	}
	checkedAt := time.Now()
	ids, partial := readCatalogInventory(&client, req, channel.Type)
	model.RecordModelCatalog(channel, ids, partial, checkedAt)
	return true
}

// Read at most 2 MiB over the whole check and at most four Gemini pages.
// On truncation, preserve only IDs already seen as positive observations.
func readCatalogInventory(client *http.Client, req *http.Request, channelType int) ([]string, bool) {
	const maxPages = 4
	remaining := int64(2 << 20)
	ids := []string{}
	partial := false
	seenTokens := map[string]bool{}
	for range maxPages {
		// #nosec G704 -- fixed discovery path on the administrator's saved channel, with the guarded channel transport.
		response, err := client.Do(req)
		if err != nil {
			return ids, true
		}
		if response.StatusCode != http.StatusOK {
			_ = response.Body.Close()
			return ids, true
		}
		body, err := io.ReadAll(io.LimitReader(response.Body, remaining+1))
		_ = response.Body.Close()
		remaining -= int64(len(body))
		if err != nil || remaining < 0 {
			return ids, true
		}
		if channelType != constant.ChannelTypeGemini && channelType != constant.ChannelTypeOllama {
			models, err := parseOpenAIModelIDs(body)
			return models, err != nil
		}
		var page struct {
			Models []struct {
				Name string `json:"name"`
			} `json:"models"`
			NextPageToken string `json:"nextPageToken"`
		}
		if err := common.Unmarshal(body, &page); err != nil || page.Models == nil {
			return ids, true
		}
		for _, entry := range page.Models {
			name := strings.TrimSpace(entry.Name)
			if channelType == constant.ChannelTypeGemini {
				name = strings.TrimSpace(strings.TrimPrefix(name, "models/"))
			}
			if name == "" {
				partial = true
				continue
			}
			ids = append(ids, name)
		}
		if page.NextPageToken == "" {
			return ids, partial
		}
		if channelType != constant.ChannelTypeGemini || seenTokens[page.NextPageToken] || remaining == 0 {
			return ids, true
		}
		seenTokens[page.NextPageToken] = true
		query := url.Values{"pageToken": {page.NextPageToken}}
		req = req.Clone(req.Context())
		req.URL.RawQuery = query.Encode()
	}
	return ids, true
}

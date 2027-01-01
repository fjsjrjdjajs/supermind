package controller

import (
	"cmp"
	"context"
	"net/url"
	"slices"
	"strings"
	"time"

	"github.com/SuperMind/supermind/common"
	"github.com/SuperMind/supermind/constant"
	"github.com/SuperMind/supermind/model"
	relaycommon "github.com/SuperMind/supermind/relay/common"
	"github.com/SuperMind/supermind/relay/helper"
	"github.com/SuperMind/supermind/relaykit/dto"
	"github.com/SuperMind/supermind/service"
	"github.com/SuperMind/supermind/setting/model_setting"
	"github.com/SuperMind/supermind/setting/perf_metrics_setting"
	"github.com/gin-gonic/gin"
)

type modelPerformanceTestHandler struct{}

func (modelPerformanceTestHandler) Type() string { return model.SystemTaskTypeModelPerformanceTest }

func (modelPerformanceTestHandler) Enabled() bool {
	settings := perf_metrics_setting.GetSetting()
	return settings.Enabled && settings.AutoTestModels
}

func (modelPerformanceTestHandler) Interval() time.Duration {
	minutes := perf_metrics_setting.GetSetting().ModelTestInterval
	if minutes < perf_metrics_setting.MinModelTestInterval || minutes > perf_metrics_setting.MaxModelTestInterval {
		minutes = perf_metrics_setting.DefaultModelTestInterval
	}
	return time.Duration(minutes) * time.Minute
}

func (modelPerformanceTestHandler) NewPayload() any { return nil }

type modelPerformanceProbe func(context.Context, *model.Channel, int, string, constant.EndpointType) testResult

// Isolate each adaptor's timeout and panics, as for scheduled channel tests.
// A panic gives no provider measurement.
func (probe modelPerformanceProbe) run(ctx context.Context, ch *model.Channel, userID int, name string, endpoint constant.EndpointType) (result testResult) {
	probeCtx, cancel := context.WithTimeout(ctx, time.Minute)
	defer cancel()
	defer func() {
		if recover() != nil {
			common.SysError(common.LogText("model performance probe panicked"))
		}
	}()
	return probe(probeCtx, ch, userID, name, endpoint)
}

type modelTestCounts struct {
	Attempted  int `json:"attempted"`
	Succeeded  int `json:"succeeded"`
	Failed     int `json:"failed"`
	Unmeasured int `json:"unmeasured"`
	Skipped    int `json:"skipped"`
}

func (h modelPerformanceTestHandler) Run(ctx context.Context, task *model.SystemTask, runnerID string) {
	summary, err := h.run(ctx, testModelPerformance, service.NewSystemTaskProgressReporter(task, runnerID))
	status := model.SystemTaskStatusSucceeded
	if err != nil {
		status = model.SystemTaskStatusFailed
	}
	finishSystemTaskHandler(task, runnerID, status, summary, err)
}

func (h modelPerformanceTestHandler) run(ctx context.Context, probe modelPerformanceProbe, progress func(int, int)) (modelTestCounts, error) {
	var counts modelTestCounts
	if ctx.Err() != nil || !h.Enabled() {
		return counts, ctx.Err()
	}
	userID, err := resolveChannelTestUserID(nil)
	if err != nil {
		return counts, err
	}
	prices := slices.Clone(model.GetPricing())
	slices.SortFunc(prices, func(a, b model.Pricing) int { return strings.Compare(a.ModelName, b.ModelName) })
	var nextSend time.Time
	for i, price := range prices {
		if ctx.Err() != nil || !h.Enabled() {
			return counts, ctx.Err()
		}
		if delay := time.Until(nextSend); delay > 0 {
			select {
			case <-ctx.Done():
				return counts, ctx.Err()
			case <-time.After(delay):
			}
		}
		// Read routes at dispatch time. A long pass can outlive a channel edit.
		ch, endpoint, err := modelTestRoute(ctx, price)
		if err != nil {
			return counts, err
		}
		if ctx.Err() != nil || !h.Enabled() {
			return counts, ctx.Err()
		}
		if ch == nil {
			counts.Skipped++
		} else {
			result := probe.run(ctx, ch, userID, price.ModelName, endpoint)
			counts.Attempted++
			switch {
			case !result.measured:
				counts.Unmeasured++
			case result.success:
				counts.Succeeded++
			default:
				counts.Failed++
			}
			nextSend = time.Now().Add(common.RequestInterval)
		}
		progress(i+1, len(prices))
	}
	return counts, ctx.Err()
}

func modelTestRoute(ctx context.Context, price model.Pricing) (*model.Channel, constant.EndpointType, error) {
	name := price.ModelName
	if !performanceTestModelAllowed(name) || (len(price.BillingPluginVariants) > 0 && !price.OrdinaryPricing) {
		return nil, "", nil
	}
	db := model.DB.WithContext(ctx)
	abilities := db.Model(&model.Ability{}).Select("channel_id").Where("model = ? AND enabled = ?", name, true)
	var channels []*model.Channel
	if err := db.Where("status = ? AND id IN (?)", common.ChannelStatusEnabled, abilities).Find(&channels).Error; err != nil {
		return nil, "", err
	}
	slices.SortFunc(channels, func(a, b *model.Channel) int {
		return cmp.Or(cmp.Compare(b.GetPriority(), a.GetPriority()), cmp.Compare(a.Id, b.Id))
	})
	for _, ch := range channels {
		if !slices.Contains(ch.GetModels(), name) {
			continue
		}
		if endpoint := modelTestEndpoint(ch, price); endpoint != "" {
			return ch, endpoint, nil
		}
	}
	return nil, "", nil
}

var modelPerformanceEndpoints = []constant.EndpointType{
	constant.EndpointTypeOpenAI, constant.EndpointTypeOpenAIResponse, constant.EndpointTypeAnthropic,
	constant.EndpointTypeGemini, constant.EndpointTypeEmbeddings, constant.EndpointTypeJinaRerank,
}

func performanceTestModelAllowed(name string) bool {
	name = strings.ToLower(name)
	if strings.TrimSpace(name) == "" || strings.ContainsAny(name, "*?#%\r\n") || strings.Contains(name, "..") || common.IsImageGenerationModel(name) {
		return false
	}
	// Some OpenAI-compatible providers advertise chat for every model, including
	// models that generate media or run a tool in response to a text prompt.
	for _, marker := range []string{
		"image", "imagine", "seedream", "seededit", "diffusion", "midjourney", "cogview",
		"seedance", "sora", "veo-", "-t2v", "-i2v", "hailuo", "kling", "jimeng", "vidu", "video",
		"audio", "whisper", "tts", "voice", "speech", "transcribe", "realtime", "suno", "lyria",
		"moderation", "deep-research", "computer-use", constant.DeepSeekSearchModel, constant.DeepSeekFetchModel,
	} {
		if strings.Contains(name, marker) {
			return false
		}
	}
	return true
}

func modelTestEndpoint(ch *model.Channel, price model.Pricing) constant.EndpointType {
	if _, known := constant.ChannelTypeNames[ch.Type]; !known || ch.ValidateSettings() != nil {
		return ""
	}
	// A parameter override can replace the model or the bounded test payload.
	if ch.ParamOverride != nil {
		if override := strings.TrimSpace(*ch.ParamOverride); override != "" && override != "{}" {
			return ""
		}
	}
	switch ch.Type {
	// These adaptors can remove the output limit, rewrite the final request
	// dynamically or wait for a socket independently of the probe deadline.
	case constant.ChannelTypeCodex, constant.ChannelTypeTaskPlugin, constant.ChannelTypeXunfei:
		return ""
	case constant.ChannelTypeUnknown, constant.ChannelTypeMidjourney, constant.ChannelTypeMidjourneyPlus, constant.ChannelTypeSunoAPI,
		constant.ChannelTypeKling, constant.ChannelTypeJimeng, constant.ChannelTypeDoubaoVideo, constant.ChannelTypeVidu,
		constant.ChannelTypeSora, constant.ChannelTypeReplicate:
		return ""
	}

	name := price.ModelName
	upstream := name
	if mapping := ch.GetModelMapping(); mapping != "" && mapping != "{}" {
		c := &gin.Context{}
		c.Set("model_mapping", mapping)
		info := &relaycommon.RelayInfo{OriginModelName: name, ChannelMeta: &relaycommon.ChannelMeta{UpstreamModelName: name}}
		if helper.ModelMappedHelper(c, info, nil) != nil || !performanceTestModelAllowed(info.UpstreamModelName) {
			return ""
		}
		upstream = info.UpstreamModelName
		if upstream != name && (model_setting.IsPassThroughRequestEnabled() || ch.GetSetting().PassThroughBodyEnabled) {
			return ""
		}
	}

	endpoints := common.GetEndpointTypesByChannelType(ch.Type, upstream)
	preferred := defaultTestEndpoint(ch.Type, upstream)
	apiType, _ := common.ChannelType2APIType(ch.Type)
	if ch.Type == constant.ChannelTypeMokaAI || (preferred == constant.EndpointTypeOpenAIResponse && apiType == constant.APITypeOpenAI) {
		endpoints = []constant.EndpointType{preferred}
	}
	// The OpenAI converter builds the native message structure for these
	// models. Native Anthropic and Gemini payloads target other families.
	nova := ch.Type == constant.ChannelTypeAws && strings.Contains(upstream, "nova-")
	vertexChat := ch.Type == constant.ChannelTypeVertexAi && (strings.HasPrefix(upstream, "claude") ||
		strings.Contains(upstream, "llama") || strings.Contains(upstream, "-maas"))
	if (nova || vertexChat) && slices.Contains(endpoints, constant.EndpointTypeOpenAI) {
		endpoints = []constant.EndpointType{constant.EndpointTypeOpenAI}
	}
	var routes *dto.AdvancedCustomConfig
	if constant.IsAdvancedCustomChannel(ch.Type) {
		routes = ch.GetOtherSettings().AdvancedCustom
	}
	if routes != nil {
		endpoints = routes.SupportedEndpointTypesForModel(name)
	} else if len(price.EndpointOverrides) > 0 && apiType == constant.APITypeOpenAI {
		// Compatible native channels also serve explicitly declared embedding
		// or rerank models whose names do not identify their protocol.
		endpoints = slices.Concat(endpoints, modelPerformanceEndpoints)
	}
	for _, endpoint := range endpoints {
		if !slices.Contains(modelPerformanceEndpoints, endpoint) {
			continue
		}
		if (preferred == constant.EndpointTypeEmbeddings || preferred == constant.EndpointTypeJinaRerank) && endpoint != preferred {
			continue
		}
		path, _ := common.GetDefaultEndpointInfo(endpoint)
		if len(price.EndpointOverrides) > 0 {
			override, declared := price.EndpointOverrides[string(endpoint)]
			if (declared && override != path) || (!declared && routes == nil) {
				continue
			}
		}
		if routes != nil {
			route, ok := routes.MatchPathForModel(strings.ReplaceAll(path.Path, "{model}", name), name)
			if !ok || (upstream != name && route.PassThroughBodyEnabled) || !safeModelTestPath(route.UpstreamPath) {
				continue
			}
		}
		return endpoint
	}
	return ""
}

// A custom route can point a nominal chat path at an unrelated submission API.
func safeModelTestPath(path string) bool {
	u, err := url.Parse(path)
	if err != nil || u.RawQuery != "" || u.Fragment != "" {
		return false
	}
	for _, endpoint := range modelPerformanceEndpoints {
		info, _ := common.GetDefaultEndpointInfo(endpoint)
		if strings.HasSuffix(u.Path, info.Path) {
			return true
		}
	}
	return false
}

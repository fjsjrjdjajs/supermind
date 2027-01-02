package common

import (
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/SuperMind/supermind/common"
	"github.com/SuperMind/supermind/constant"
	"github.com/SuperMind/supermind/pkg/billingexpr"
	"github.com/SuperMind/supermind/pkg/requestpatch"
	relayconstant "github.com/SuperMind/supermind/relay/constant"
	"github.com/SuperMind/supermind/relaykit/dto"
	"github.com/SuperMind/supermind/relaykit/relayconvert/convmeta"
	kitreasoning "github.com/SuperMind/supermind/relaykit/relayconvert/reasoning"
	"github.com/SuperMind/supermind/relaykit/types"
	"github.com/SuperMind/supermind/setting/model_setting"
	hosttypes "github.com/SuperMind/supermind/types"

	"github.com/MoeForge/moego/ojson"
	"github.com/gin-gonic/gin"
	"github.com/gorilla/websocket"
)

type ThinkingContentInfo struct {
	IsFirstThinkingContent  bool
	SendLastThinkingContent bool
	HasSentThinkingContent  bool
}

const (
	LastMessageTypeNone     = convmeta.LastMessageTypeNone
	LastMessageTypeText     = convmeta.LastMessageTypeText
	LastMessageTypeTools    = convmeta.LastMessageTypeTools
	LastMessageTypeThinking = convmeta.LastMessageTypeThinking
)

// ClaudeConvertInfo now lives with the converters (convmeta); the alias keeps
// host code and adaptors compiling unchanged.
type ClaudeConvertInfo = convmeta.ClaudeConvertInfo

type RerankerInfo struct {
	Documents       []any
	ReturnDocuments bool
}

type BuildInToolInfo struct {
	ToolName  string
	CallCount int
}

type ResponsesUsageInfo struct {
	BuiltInTools map[string]*BuildInToolInfo
}

type ChannelMeta struct {
	ChannelType          int
	ChannelId            int
	ChannelIsMultiKey    bool
	ChannelMultiKeyIndex int
	ChannelBaseUrl       string
	ApiType              int
	ApiVersion           string
	ApiKey               string
	Organization         string
	ChannelCreateTime    int64
	ParamOverride        map[string]any
	HeadersOverride      map[string]any
	ChannelSetting       dto.ChannelSettings
	ChannelOtherSettings dto.ChannelOtherSettings
	UpstreamModelName    string
	IsModelMapped        bool
	SupportStreamOptions bool // Whether the channel supports streaming options.
}

type TokenCountMeta struct {
	//promptTokens int
	estimatePromptTokens int
	// requestMaxOutputTokens is the output limit the client set, or zero.
	requestMaxOutputTokens int
}

type RelayInfo struct {
	TokenId           int
	TokenKey          string
	TokenGroup        string
	UserId            int
	UsingGroup        string // Active group; may change during automatic cross-group retries.
	UserGroup         string // The user's group.
	TokenUnlimited    bool
	StartTime         time.Time
	FirstResponseTime time.Time
	isFirstResponse   bool
	//SendLastReasoningResponse bool
	IsStream               bool
	IsGeminiBatchEmbedding bool
	IsPlayground           bool
	RelayMode              int
	OriginModelName        string
	ResponseModel          *ResponseModel

	// BillingModelName is the pricing identity for this request. It is kept
	// separate from OriginModelName and UpstreamModelName so virtual pricing
	// aliases never participate in channel selection or upstream routing.
	BillingModelName string

	RequestURLPath     string
	RequestHeaders     map[string]string
	ShouldIncludeUsage bool
	DisablePing        bool // Disable custom pings to the downstream client.
	ClientWs           *websocket.Conn
	TargetWs           *websocket.Conn
	InputAudioFormat   string
	OutputAudioFormat  string
	RealtimeTools      []dto.RealTimeTool
	IsFirstRequest     bool
	AudioUsage         bool
	ReasoningEffort    string
	// ReasoningConversion is the suffix-derived reasoning intent attached
	// after model mapping. Converters read it via ReasoningState().
	ReasoningConversion *dto.ReasoningConversionState
	UserSetting         dto.UserSetting
	UserEmail           string
	UserQuota           int
	RelayFormat         types.RelayFormat
	SendResponseCount   int
	// ClaudeToChatStreamState / ChatToGeminiStreamState hold per-attempt
	// stream converters. InitChannelMeta nils them so a retry cannot resume a
	// dirty converter (advanced tool index / finalized).
	ClaudeToChatStreamState any
	ChatToGeminiStreamState any
	ReceivedResponseCount   int
	FinalPreConsumedQuota   int // Final amount of quota reserved.
	// ForcePreConsume disables BillingSession's trusted-user bypass and reserves the full amount.
	// Asynchronous tasks such as video or music generation keep running after the request returns,
	// so they must reserve the full amount before submission.
	ForcePreConsume bool
	// Billing manages the reservation, settlement and refund lifecycle.
	// An initially free group may have no session; a retry that switches to a paid group creates one before sending.
	Billing BillingSettler
	// BillingSource indicates whether this request is billed from wallet quota or subscription.
	// "" or "wallet" => wallet; "subscription" => subscription
	BillingSource string
	// SubscriptionId is the user_subscriptions.id used when BillingSource == "subscription"
	SubscriptionId int
	// SubscriptionQuotaPeriod is the subscription's quota period the reservation was counted in.
	// Refunds pass it so a reset since the reservation does not credit the new period.
	SubscriptionQuotaPeriod int64
	// SubscriptionPreConsumed is the amount pre-consumed on subscription item (quota units or 1)
	SubscriptionPreConsumed int64
	// SubscriptionPostDelta is the post-consume delta applied to amount_used (quota units; can be negative).
	SubscriptionPostDelta int64
	// SubscriptionWalletOverflow is the part of SubscriptionPostDelta that settlement charged to the wallet
	// instead, because it went past the plan total and the subscription allows wallet overflow.
	SubscriptionWalletOverflow int64
	// SubscriptionPlanId / SubscriptionPlanTitle are used for logging/UI display.
	SubscriptionPlanId    int
	SubscriptionPlanTitle string
	// RequestId is used for idempotent pre-consume/refund
	RequestId string
	// SubscriptionAmountTotal / SubscriptionAmountUsedAfterPreConsume are used to compute remaining in logs.
	SubscriptionAmountTotal               int64
	SubscriptionAmountUsedAfterPreConsume int64
	IsClaudeBetaQuery                     bool // /v1/messages?beta=true
	IsChannelTest                         bool // channel test request
	RetryIndex                            int
	LastError                             *types.SuperMindError
	RuntimeHeadersOverride                map[string]any
	UseRuntimeHeadersOverride             bool
	ParamOverrideAudit                    []string
	// RequestPluginSteps is the audit of the request plugin runs, every
	// stage and attempt in order.
	RequestPluginSteps []RequestPluginStep
	// RequestPluginHeaders are the header.patch effects of the current
	// attempt's outbound stage; ApplyHeaderOverride applies them last.
	RequestPluginHeaders []requestpatch.Effect
	// RequestPluginRecord is the public record of the request plugin changes:
	// the request's ingress, then the current attempt's stages.
	RequestPluginRecord []RequestPluginRecord
	// requestPluginIngressRecord counts the ingress entries of
	// RequestPluginRecord, which every attempt keeps.
	requestPluginIngressRecord int

	PriceData hosttypes.PriceData

	// QuotaClamp is set (non-nil) when a quota conversion saturated at the
	// supported single-request bound (or NaN fallback) while computing this request's charge.
	// It is surfaced onto the consume/task log's admin_info for auditing.
	QuotaClamp *common.QuotaClamp

	// TieredBillingSnapshot captures tiered billing rules at pre-consume time.
	// Auto-group retries refresh its group-dependent fields before each attempt
	// and again before settlement. Non-nil only when billing mode is "tiered_expr".
	TieredBillingSnapshot *billingexpr.BillingSnapshot
	// BillingRequestInput is the request param() reads, with every field the
	// client sent; ServedBillingRequestInput removes what a channel does not
	// forward.
	BillingRequestInput *billingexpr.RequestInput
	BillingImageCount   *int
	// ImageRequestCount is the effective quantity sent on the current attempt.
	ImageRequestCount int

	Request dto.Request

	// RequestConversionChain records request format conversions in order, e.g.
	// ["openai", "openai_responses"] or ["openai", "claude"].
	RequestConversionChain []types.RelayFormat
	// Format sent upstream. The adaptor can set it explicitly; otherwise GetFinalRequestRelayFormat
	// uses the last RequestConversionChain entry, or RelayFormat if the chain is empty.
	FinalRequestRelayFormat types.RelayFormat

	StreamStatus *StreamStatus
	// VendorToolUsage reads the upstream's own billed tool counts from a raw
	// response body (non-stream) or the raw terminal stream frame. The channel
	// adaptor's Init sets it for upstreams whose usage extension names a billed
	// count; it stays nil for everyone else. Keys are tool-price keys. A zero
	// value suppresses the protocol items counted under that key, so a vendor
	// count can supersede web_search_call items billed under a different key.
	VendorToolUsage func(raw []byte) map[string]int
	// WebSearchBillingKey overrides the tool-price key of hosted web search:
	// usage.server_tool_use.web_search_requests and web_search_tool_result
	// blocks in the Claude handler, and web_search_call items counted by
	// CountBillableToolCall. Set by a channel adaptor whose upstream bills
	// search under its own price list; empty keeps the protocol defaults.
	WebSearchBillingKey string
	// WebFetchBillingKey overrides the tool-price key of
	// usage.server_tool_use.web_fetch_requests in the Claude handler, for an
	// upstream that bills page fetches under its own price list; empty keeps
	// the protocol default web_fetch.
	WebFetchBillingKey string
	// requestInferredToolKey is the tool-price key RecordRequestInferredToolCall
	// billed for the current channel attempt.
	requestInferredToolKey string
	// Settlement captures output tokens for normal traffic. Chat tests
	// retain the provider's original count before any local estimate.
	PerformanceOutputTokens      int64
	PerformanceBusinessRejection bool
	// PerformanceOutcome carries provider results that are absent from the returned
	// relay error and stream status. Only the health classifier consumes it.
	PerformanceOutcome StreamOutcome

	// convOptions caches the converter settings snapshot (see ConvOptions).
	convOptions *convmeta.Options
	// responsesToolState is written by request conversion and read by the
	// matching response conversion (see ResponsesToolState).
	responsesToolState *convmeta.ResponsesToolState

	conversionDiagnostics          []types.ConversionDiagnostic
	conversionDiagnosticKeys       map[conversionDiagnosticKey]struct{}
	conversionDiagnosticsTruncated bool

	ThinkingContentInfo
	TokenCountMeta
	*ClaudeConvertInfo
	*RerankerInfo
	*ResponsesUsageInfo
	*ChannelMeta
	*TaskRelayInfo
}

// UpdateImageCount replaces the billable quantity without changing the frozen
// request parameters.
func (info *RelayInfo) UpdateImageCount(count int64) {
	if info == nil || count <= 0 || count > int64(dto.MaxImageN) {
		return
	}
	if info.TieredBillingSnapshot != nil && info.TieredBillingSnapshot.EstimatedImageCount != nil {
		n := int(count)
		info.BillingImageCount = &n
	}
}

func (info *RelayInfo) RequestedImageCount() int {
	if info.ImageRequestCount > 0 {
		return info.ImageRequestCount
	}
	if info.TieredBillingSnapshot != nil && info.TieredBillingSnapshot.EstimatedImageCount != nil {
		return *info.TieredBillingSnapshot.EstimatedImageCount
	}
	return 1
}

// ChannelBodySettings returns the settings of the channel selected for the
// request that decide how its body is forwarded: whether it passes through as
// the client sent it, and which fields RemoveDisabledFields removes. ok is
// false when no channel has been selected.
func ChannelBodySettings(c *gin.Context, originModel string) (dto.ChannelSettings, dto.ChannelOtherSettings, bool) {
	channelType := common.GetContextKeyInt(c, constant.ContextKeyChannelType)
	pinnedProvider, _ := common.GetContextKey(c, constant.ContextKeyProviderPlugin)
	return channelBodySettings(c, channelType, pinnedProvider != nil && channelType == constant.ChannelTypeTaskPlugin, originModel)
}

func channelBodySettings(c *gin.Context, channelType int, providerPlugin bool, originModel string) (dto.ChannelSettings, dto.ChannelOtherSettings, bool) {
	setting, hasSetting := common.GetContextKeyType[dto.ChannelSettings](c, constant.ContextKeyChannelSetting)
	other, hasOther := common.GetContextKeyType[dto.ChannelOtherSettings](c, constant.ContextKeyChannelOtherSetting)
	if (channelType == constant.ChannelTypeAdvancedCustom || providerPlugin) &&
		!setting.PassThroughBodyEnabled &&
		c.Request != nil && c.Request.URL != nil {
		route, matched := other.AdvancedCustom.MatchPathForModel(c.Request.URL.Path, originModel)
		if matched && route.PassThroughBodyEnabled {
			setting.PassThroughBodyEnabled = true
		}
	}
	return setting, other, hasSetting || hasOther
}

// ChannelBillingRequestInput is BillingRequestInput as the channel selected
// in the context forwards the request, for an estimate before that channel's
// attempt starts. The upstream model is not known yet; the request's model
// stands for it. Without a selected channel the input is returned as it is.
func ChannelBillingRequestInput(c *gin.Context, info *RelayInfo, source billingexpr.RequestInput) (billingexpr.RequestInput, error) {
	if info == nil {
		return source, nil
	}
	setting, other, ok := ChannelBodySettings(c, info.OriginModelName)
	if !ok {
		return source, nil
	}
	return billingRequestInputForChannel(info.RelayFormat, source, setting, other, info.OriginModelName)
}

// ServedBillingRequestInput is BillingRequestInput as the channel of the
// latest attempt forwarded the request, for settlement: a retry on a channel
// with other settings is priced on what that channel received.
func (info *RelayInfo) ServedBillingRequestInput() (billingexpr.RequestInput, error) {
	if info.BillingRequestInput == nil {
		return billingexpr.RequestInput{}, nil
	}
	if info.ChannelMeta == nil {
		return *info.BillingRequestInput, nil
	}
	return billingRequestInputForChannel(info.RelayFormat, *info.BillingRequestInput, info.ChannelSetting, info.ChannelOtherSettings, info.UpstreamModelName)
}

// billingRequestInputForChannel removes from the request input the fields a
// channel does not forward, as the handlers of these formats remove them
// before sending a converted request: the fields RemoveDisabledFields removes,
// such as service_tier on a channel that does not allow it, and
// thinking_budget, which the OpenAI request types encode only for a Qwen
// model. A pass-through channel forwards the body as sent and keeps them. The
// source keeps every field the client sent.
func billingRequestInputForChannel(format types.RelayFormat, source billingexpr.RequestInput, setting dto.ChannelSettings, other dto.ChannelOtherSettings, upstreamModel string) (billingexpr.RequestInput, error) {
	switch format {
	case types.RelayFormatOpenAI, types.RelayFormatClaude, types.RelayFormatOpenAIResponses, types.RelayFormatOpenAIResponsesCompaction:
	default:
		return source, nil
	}
	if model_setting.GetGlobalSettings().PassThroughRequestEnabled || setting.PassThroughBodyEnabled {
		return source, nil
	}
	dropThinkingBudget := format != types.RelayFormatClaude && !dto.IsQwenThinkingBudgetModel(upstreamModel)
	view := source
	for _, body := range []*[]byte{&view.Body, &view.DecodedBody} {
		if len(*body) == 0 {
			continue
		}
		filtered, err := RemoveDisabledFields(*body, other, false)
		if err != nil {
			return billingexpr.RequestInput{}, err
		}
		if dropThinkingBudget && ojson.GetBytesNoCopy(filtered, "thinking_budget").Exists() {
			doc := ojson.NewDoc(filtered)
			if err := DeleteJSONMember(doc, "thinking_budget"); err != nil {
				return billingexpr.RequestInput{}, err
			}
			filtered = doc.Bytes()
		}
		*body = filtered
	}
	return view, nil
}

func (info *RelayInfo) InitChannelMeta(c *gin.Context) {
	info.ResponseModel = nil
	info.FinalRequestRelayFormat = ""
	info.RequestConversionChain = nil
	info.InitRequestConversionChain()
	// Per-attempt only. Do not clear StreamStatus, conversion diagnostics,
	// LastError, or billing accumulators — those are request-scoped.
	info.SendResponseCount = 0
	info.ClaudeToChatStreamState = nil
	info.ChatToGeminiStreamState = nil
	info.RequestPluginHeaders = nil
	info.RequestPluginRecord = info.RequestPluginRecord[:min(info.requestPluginIngressRecord, len(info.RequestPluginRecord))]
	channelType := common.GetContextKeyInt(c, constant.ContextKeyChannelType)
	paramOverride := common.GetContextKeyStringMap(c, constant.ContextKeyChannelParamOverride)
	headerOverride := common.GetContextKeyStringMap(c, constant.ContextKeyChannelHeaderOverride)
	apiType, _ := common.ChannelType2APIType(channelType)
	pinnedProvider, _ := common.GetContextKey(c, constant.ContextKeyProviderPlugin)
	providerPlugin := pinnedProvider != nil && channelType == constant.ChannelTypeTaskPlugin
	if providerPlugin {
		apiType = constant.APITypeProviderPlugin
	}
	channelMeta := &ChannelMeta{
		ChannelType:          channelType,
		ChannelId:            common.GetContextKeyInt(c, constant.ContextKeyChannelId),
		ChannelIsMultiKey:    common.GetContextKeyBool(c, constant.ContextKeyChannelIsMultiKey),
		ChannelMultiKeyIndex: common.GetContextKeyInt(c, constant.ContextKeyChannelMultiKeyIndex),
		ChannelBaseUrl:       common.GetContextKeyString(c, constant.ContextKeyChannelBaseUrl),
		ApiType:              apiType,
		ApiVersion:           c.GetString("api_version"),
		ApiKey:               common.GetContextKeyString(c, constant.ContextKeyChannelKey),
		Organization:         c.GetString("channel_organization"),
		ChannelCreateTime:    c.GetInt64("channel_create_time"),
		ParamOverride:        paramOverride,
		HeadersOverride:      headerOverride,
		UpstreamModelName:    common.GetContextKeyString(c, constant.ContextKeyOriginalModel),
		IsModelMapped:        false,
		SupportStreamOptions: false,
	}

	if channelType == constant.ChannelTypeAzure {
		channelMeta.ApiVersion = GetAPIVersion(c)
	}
	if channelType == constant.ChannelTypeVertexAi {
		channelMeta.ApiVersion = c.GetString("region")
	}

	channelMeta.ChannelSetting, channelMeta.ChannelOtherSettings, _ = channelBodySettings(c, channelType, providerPlugin, info.OriginModelName)

	if streamSupportedChannels[channelMeta.ChannelType] || providerPlugin {
		channelMeta.SupportStreamOptions = true
	}

	info.ChannelMeta = channelMeta

	// Channel identity feeds the converter options snapshot (e.g.
	// OpenRouterDialect); drop the cache so a cross-channel retry rebuilds it.
	info.convOptions = nil
	// The adaptor Init of this attempt sets the vendor billing hooks again.
	info.VendorToolUsage = nil
	info.WebSearchBillingKey = ""
	info.WebFetchBillingKey = ""
	if info.requestInferredToolKey != "" && info.ResponsesUsageInfo != nil {
		delete(info.BuiltInTools, info.requestInferredToolKey)
	}
	info.requestInferredToolKey = ""
	if model_setting.GetGlobalSettings().PassThroughRequestEnabled || channelMeta.ChannelSetting.PassThroughBodyEnabled {
		info.ReasoningEffort = ""
		info.ReasoningConversion = nil
	} else {
		info.ReasoningEffort = reasoningEffortFromRequest(info.Request)
		info.ReasoningConversion = nil
	}

	// reset some fields based on channel meta
	// Reset request fields such as the model name.
	if info.Request != nil {
		info.Request.SetModelName(info.OriginModelName)
	}
}

func (info *RelayInfo) ToString() string {
	if info == nil {
		return "RelayInfo<nil>"
	}

	// Basic info
	b := &strings.Builder{}
	fmt.Fprintf(b, "RelayInfo{ ")
	fmt.Fprintf(b, "RelayFormat: %s, ", info.RelayFormat)
	fmt.Fprintf(b, "RelayMode: %d, ", info.RelayMode)
	fmt.Fprintf(b, "IsStream: %t, ", info.IsStream)
	fmt.Fprintf(b, "IsPlayground: %t, ", info.IsPlayground)
	fmt.Fprintf(b, "RequestURLPath: %q, ", info.RequestURLPath)
	fmt.Fprintf(b, "OriginModelName: %q, ", info.OriginModelName)
	if info.BillingModelName != "" && info.BillingModelName != info.OriginModelName {
		fmt.Fprintf(b, "BillingModelName: %q, ", info.BillingModelName)
	}
	fmt.Fprintf(b, "EstimatePromptTokens: %d, ", info.estimatePromptTokens)
	fmt.Fprintf(b, "ShouldIncludeUsage: %t, ", info.ShouldIncludeUsage)
	fmt.Fprintf(b, "DisablePing: %t, ", info.DisablePing)
	fmt.Fprintf(b, "SendResponseCount: %d, ", info.SendResponseCount)
	fmt.Fprintf(b, "FinalPreConsumedQuota: %d, ", info.FinalPreConsumedQuota)

	// User & token info (mask secrets)
	fmt.Fprintf(b, "User{ Id: %d, Email: %q, Group: %q, UsingGroup: %q, Quota: %d }, ",
		info.UserId, common.MaskEmail(info.UserEmail), info.UserGroup, info.UsingGroup, info.UserQuota)
	fmt.Fprintf(b, "Token{ Id: %d, Unlimited: %t, Key: ***masked*** }, ", info.TokenId, info.TokenUnlimited)

	// Time info
	latencyMs := info.FirstResponseTime.Sub(info.StartTime).Milliseconds()
	fmt.Fprintf(b, "Timing{ Start: %s, FirstResponse: %s, LatencyMs: %d }, ",
		info.StartTime.Format(time.RFC3339Nano), info.FirstResponseTime.Format(time.RFC3339Nano), latencyMs)

	// Audio / realtime
	if info.InputAudioFormat != "" || info.OutputAudioFormat != "" || len(info.RealtimeTools) > 0 || info.AudioUsage {
		fmt.Fprintf(b, "Realtime{ AudioUsage: %t, InFmt: %q, OutFmt: %q, Tools: %d }, ",
			info.AudioUsage, info.InputAudioFormat, info.OutputAudioFormat, len(info.RealtimeTools))
	}

	// Reasoning
	if info.ReasoningEffort != "" {
		fmt.Fprintf(b, "ReasoningEffort: %q, ", info.ReasoningEffort)
	}

	// Channel metadata (mask ApiKey)
	if info.ChannelMeta != nil {
		cm := info.ChannelMeta
		fmt.Fprintf(b, "ChannelMeta{ Type: %d, Id: %d, IsMultiKey: %t, MultiKeyIndex: %d, BaseURL: %q, ApiType: %d, ApiVersion: %q, Organization: %q, CreateTime: %d, UpstreamModelName: %q, IsModelMapped: %t, SupportStreamOptions: %t, ApiKey: ***masked*** }, ",
			cm.ChannelType, cm.ChannelId, cm.ChannelIsMultiKey, cm.ChannelMultiKeyIndex, cm.ChannelBaseUrl, cm.ApiType, cm.ApiVersion, cm.Organization, cm.ChannelCreateTime, cm.UpstreamModelName, cm.IsModelMapped, cm.SupportStreamOptions)
	}

	// Responses usage info (non-sensitive)
	if info.ResponsesUsageInfo != nil && len(info.BuiltInTools) > 0 {
		fmt.Fprintf(b, "ResponsesTools{ ")
		first := true
		for name, tool := range info.BuiltInTools {
			if !first {
				fmt.Fprintf(b, ", ")
			}
			first = false
			if tool != nil {
				fmt.Fprintf(b, "%s: calls=%d", name, tool.CallCount)
			} else {
				fmt.Fprintf(b, "%s: calls=0", name)
			}
		}
		fmt.Fprintf(b, " }, ")
	}

	fmt.Fprintf(b, "}")
	return b.String()
}

// Channel types that support streaming options.
var streamSupportedChannels = map[int]bool{
	constant.ChannelTypeOpenAI:         true,
	constant.ChannelTypeAnthropic:      true,
	constant.ChannelTypeAws:            true,
	constant.ChannelTypeGemini:         true,
	constant.ChannelCloudflare:         true,
	constant.ChannelTypeAzure:          true,
	constant.ChannelTypeVolcEngine:     true,
	constant.ChannelTypeOllama:         true,
	constant.ChannelTypeXai:            true,
	constant.ChannelTypeDeepSeek:       true,
	constant.ChannelTypeBaiduV2:        true,
	constant.ChannelTypeZhipu_v4:       true,
	constant.ChannelTypeAli:            true,
	constant.ChannelTypeSubmodel:       true,
	constant.ChannelTypeCodex:          true,
	constant.ChannelTypeMoonshot:       true,
	constant.ChannelTypeMiniMax:        true,
	constant.ChannelTypeSiliconFlow:    true,
	constant.ChannelTypeAdvancedCustom: true,
	constant.ChannelTypeSub2API:        true,
	constant.ChannelTypeSuperMind:      true,
	constant.ChannelTypeVLLM:           true,
	constant.ChannelTypeSGLang:         true,
	constant.ChannelTypeTencent:        true,
}

func GenRelayInfoWs(c *gin.Context, ws *websocket.Conn) *RelayInfo {
	info := genBaseRelayInfo(c, nil)
	info.RelayFormat = types.RelayFormatOpenAIRealtime
	info.ClientWs = ws
	info.InputAudioFormat = "pcm16"
	info.OutputAudioFormat = "pcm16"
	info.IsFirstRequest = true
	return info
}

func GenRelayInfoClaude(c *gin.Context, request dto.Request) *RelayInfo {
	info := genBaseRelayInfo(c, request)
	info.RelayFormat = types.RelayFormatClaude
	info.ShouldIncludeUsage = false
	info.ClaudeConvertInfo = &ClaudeConvertInfo{
		LastMessagesType: LastMessageTypeNone,
	}
	info.IsClaudeBetaQuery = c.Query("beta") == "true"
	return info
}

func GenRelayInfoRerank(c *gin.Context, request *dto.RerankRequest) *RelayInfo {
	info := genBaseRelayInfo(c, request)
	info.RelayMode = relayconstant.RelayModeRerank
	info.RelayFormat = types.RelayFormatRerank
	info.RerankerInfo = &RerankerInfo{
		Documents:       request.Documents,
		ReturnDocuments: request.GetReturnDocuments(),
	}
	return info
}

func GenRelayInfoOpenAIAudio(c *gin.Context, request dto.Request) *RelayInfo {
	info := genBaseRelayInfo(c, request)
	info.RelayFormat = types.RelayFormatOpenAIAudio
	return info
}

func GenRelayInfoEmbedding(c *gin.Context, request dto.Request) *RelayInfo {
	info := genBaseRelayInfo(c, request)
	info.RelayFormat = types.RelayFormatEmbedding
	return info
}

func GenRelayInfoResponses(c *gin.Context, request *dto.OpenAIResponsesRequest) *RelayInfo {
	info := genBaseRelayInfo(c, request)
	info.RelayMode = relayconstant.RelayModeResponses
	info.RelayFormat = types.RelayFormatOpenAIResponses

	info.ResponsesUsageInfo = &ResponsesUsageInfo{
		BuiltInTools: make(map[string]*BuildInToolInfo),
	}
	if len(request.Tools) > 0 {
		for _, tool := range request.GetToolsMap() {
			toolType := common.Interface2String(tool["type"])
			info.BuiltInTools[toolType] = &BuildInToolInfo{
				ToolName:  toolType,
				CallCount: 0,
			}
		}
	}
	return info
}

func GenRelayInfoGemini(c *gin.Context, request dto.Request) *RelayInfo {
	info := genBaseRelayInfo(c, request)
	info.RelayFormat = types.RelayFormatGemini
	info.ShouldIncludeUsage = false

	return info
}

func GenRelayInfoImage(c *gin.Context, request dto.Request) *RelayInfo {
	info := genBaseRelayInfo(c, request)
	info.RelayFormat = types.RelayFormatOpenAIImage
	return info
}

func GenRelayInfoOpenAI(c *gin.Context, request dto.Request) *RelayInfo {
	info := genBaseRelayInfo(c, request)
	info.RelayFormat = types.RelayFormatOpenAI
	return info
}

func reasoningEffortFromRequest(request dto.Request) string {
	var effort string
	switch req := request.(type) {
	case *dto.GeneralOpenAIRequest:
		if req == nil {
			return ""
		}
		effort = req.ReasoningEffort
		if strings.TrimSpace(effort) == "" && len(req.Reasoning) > 0 {
			value := ojson.GetBytes(req.Reasoning, "effort")
			if value.Type == ojson.String {
				effort = value.String()
			}
		}
	case *dto.OpenAIResponsesRequest:
		if req != nil && req.Reasoning != nil {
			effort = req.Reasoning.Effort
		}
	case *dto.ClaudeRequest:
		if req != nil {
			effort = req.GetEfforts()
		}
	case *dto.GeminiChatRequest:
		if req != nil && req.GenerationConfig.ThinkingConfig != nil {
			config := req.GenerationConfig.ThinkingConfig
			effort = config.ThinkingLevel
			if canonical, err := kitreasoning.ParseEffort(effort); err == nil {
				effort = string(canonical)
			}
			if effort == "" && config.ThinkingBudget != nil {
				effort = string(kitreasoning.EffortFromBudget(*config.ThinkingBudget))
			}
		}
	}
	return strings.TrimSpace(effort)
}

func genBaseRelayInfo(c *gin.Context, request dto.Request) *RelayInfo {

	//channelType := common.GetContextKeyInt(c, constant.ContextKeyChannelType)
	//channelId := common.GetContextKeyInt(c, constant.ContextKeyChannelId)
	//paramOverride := common.GetContextKeyStringMap(c, constant.ContextKeyChannelParamOverride)

	tokenGroup := common.GetContextKeyString(c, constant.ContextKeyTokenGroup)
	// A token without a group uses the user's group.
	if tokenGroup == "" {
		tokenGroup = common.GetContextKeyString(c, constant.ContextKeyUserGroup)
	}

	startTime := common.GetContextKeyTime(c, constant.ContextKeyRequestStartTime)
	if startTime.IsZero() {
		startTime = time.Now()
	}

	isStream := false

	if request != nil {
		isStream = request.IsStream(c.Request)
	}
	c.Set(string(constant.ContextKeyIsStream), isStream)

	// firstResponseTime = time.Now() - 1 second

	reqId := common.GetContextKeyString(c, common.RequestIdKey)
	if reqId == "" {
		reqId = common.NewRequestId()
	}
	reasoningEffort := reasoningEffortFromRequest(request)
	originModelName := common.GetContextKeyString(c, constant.ContextKeyOriginalModel)
	info := &RelayInfo{
		Request:         request,
		ReasoningEffort: reasoningEffort,

		RequestId:  reqId,
		UserId:     common.GetContextKeyInt(c, constant.ContextKeyUserId),
		UsingGroup: common.GetContextKeyString(c, constant.ContextKeyUsingGroup),
		UserGroup:  common.GetContextKeyString(c, constant.ContextKeyUserGroup),
		UserQuota:  common.GetContextKeyInt(c, constant.ContextKeyUserQuota),
		UserEmail:  common.GetContextKeyString(c, constant.ContextKeyUserEmail),

		OriginModelName: originModelName,

		TokenId:        common.GetContextKeyInt(c, constant.ContextKeyTokenId),
		TokenKey:       common.GetContextKeyString(c, constant.ContextKeyTokenKey),
		TokenUnlimited: common.GetContextKeyBool(c, constant.ContextKeyTokenUnlimited),
		TokenGroup:     tokenGroup,

		isFirstResponse: true,
		RelayMode:       relayconstant.Path2RelayMode(c.Request.URL.Path),
		RequestURLPath:  c.Request.URL.String(),
		RequestHeaders:  snapshotRequestHeaders(c),
		IsStream:        isStream,

		StartTime:         startTime,
		FirstResponseTime: startTime.Add(-time.Second),
		ThinkingContentInfo: ThinkingContentInfo{
			IsFirstThinkingContent:  true,
			SendLastThinkingContent: false,
		},
		TokenCountMeta: TokenCountMeta{
			//promptTokens: common.GetContextKeyInt(c, constant.ContextKeyPromptTokens),
			estimatePromptTokens: common.GetContextKeyInt(c, constant.ContextKeyEstimatedTokens),
		},
	}

	if info.RelayMode == relayconstant.RelayModeUnknown {
		info.RelayMode = c.GetInt("relay_mode")
	}

	// Only the playground route group counts, by its registered route and not
	// by the request path: an API key reaches a "/pg" path through the
	// "/:mode/mj" route, and the playground skips the key's own limit.
	if strings.HasPrefix(c.FullPath(), "/pg/") {
		info.IsPlayground = true
		info.RequestURLPath = strings.TrimPrefix(info.RequestURLPath, "/pg")
		info.RequestURLPath = "/v1" + info.RequestURLPath
	}

	userSetting, ok := common.GetContextKeyType[dto.UserSetting](c, constant.ContextKeyUserSetting)
	if ok {
		info.UserSetting = userSetting
	}

	return info
}

// snapshotRequestHeaders returns the request headers that header() billing
// rules and param-override header operations read. A header the client sent
// on several lines is first folded on the request itself into one
// comma-separated line, so the snapshot and every path that forwards a client
// header (adaptors such as Claude's anthropic-beta, header passthrough rules,
// {client_header:...} placeholders) carry one identical value. Content-Type
// keeps its lines: the body was already decoded by its first value, and the
// billing body reader and every forwarding path read that same first value.
func snapshotRequestHeaders(c *gin.Context) map[string]string {
	if c == nil || c.Request == nil {
		return nil
	}
	if len(c.Request.Header) == 0 {
		return nil
	}
	headers := make(map[string]string, len(c.Request.Header))
	for key, values := range c.Request.Header {
		if len(values) == 0 {
			continue
		}
		if len(values) > 1 && key != "Content-Type" {
			values = []string{strings.Join(values, ",")}
			c.Request.Header[key] = values
		}
		value := strings.TrimSpace(values[0])
		if value == "" {
			continue
		}
		headers[key] = value
	}
	if len(headers) == 0 {
		return nil
	}
	return headers
}

func GenRelayInfo(c *gin.Context, relayFormat types.RelayFormat, request dto.Request, ws *websocket.Conn) (*RelayInfo, error) {
	var info *RelayInfo
	var err error
	switch relayFormat {
	case types.RelayFormatOpenAI:
		info = GenRelayInfoOpenAI(c, request)
	case types.RelayFormatOpenAIAudio:
		info = GenRelayInfoOpenAIAudio(c, request)
	case types.RelayFormatOpenAIImage:
		info = GenRelayInfoImage(c, request)
	case types.RelayFormatOpenAIRealtime:
		info = GenRelayInfoWs(c, ws)
	case types.RelayFormatClaude:
		info = GenRelayInfoClaude(c, request)
	case types.RelayFormatRerank:
		if request, ok := request.(*dto.RerankRequest); ok {
			info = GenRelayInfoRerank(c, request)
			break
		}
		err = errors.New("request is not a RerankRequest")
	case types.RelayFormatGemini:
		info = GenRelayInfoGemini(c, request)
	case types.RelayFormatEmbedding:
		info = GenRelayInfoEmbedding(c, request)
	case types.RelayFormatOpenAIResponses:
		if request, ok := request.(*dto.OpenAIResponsesRequest); ok {
			info = GenRelayInfoResponses(c, request)
			break
		}
		err = errors.New("request is not a OpenAIResponsesRequest")
	case types.RelayFormatOpenAIResponsesCompaction:
		if request, ok := request.(*dto.OpenAIResponsesCompactionRequest); ok {
			return GenRelayInfoResponsesCompaction(c, request), nil
		}
		return nil, errors.New("request is not a OpenAIResponsesCompactionRequest")
	case types.RelayFormatOpenAIAlphaSearch:
		if request, ok := request.(*dto.AlphaSearchRequest); ok {
			return GenRelayInfoAlphaSearch(c, request), nil
		}
		return nil, errors.New("request is not a AlphaSearchRequest")
	case types.RelayFormatDeepSeekTools:
		info = genBaseRelayInfo(c, request)
		info.RelayFormat = types.RelayFormatDeepSeekTools
	case types.RelayFormatTask:
		info = genBaseRelayInfo(c, nil)
		info.TaskRelayInfo = &TaskRelayInfo{}
	case types.RelayFormatMjProxy:
		info = genBaseRelayInfo(c, nil)
		info.TaskRelayInfo = &TaskRelayInfo{}
	default:
		err = errors.New("invalid relay format")
	}

	if err != nil {
		return nil, err
	}
	if info == nil {
		return nil, errors.New("failed to build relay info")
	}

	info.InitRequestConversionChain()
	return info, nil
}

func (info *RelayInfo) InitRequestConversionChain() {
	if info == nil {
		return
	}
	if len(info.RequestConversionChain) > 0 {
		return
	}
	if info.RelayFormat == "" {
		return
	}
	info.RequestConversionChain = []types.RelayFormat{info.RelayFormat}
}

func (info *RelayInfo) AppendRequestConversion(format types.RelayFormat) {
	if info == nil {
		return
	}
	if format == "" {
		return
	}
	if len(info.RequestConversionChain) == 0 {
		info.RequestConversionChain = []types.RelayFormat{format}
		return
	}
	last := info.RequestConversionChain[len(info.RequestConversionChain)-1]
	if last == format {
		return
	}
	info.RequestConversionChain = append(info.RequestConversionChain, format)
}

func (info *RelayInfo) GetFinalRequestRelayFormat() types.RelayFormat {
	if info == nil {
		return ""
	}
	if info.FinalRequestRelayFormat != "" {
		return info.FinalRequestRelayFormat
	}
	if n := len(info.RequestConversionChain); n > 0 {
		return info.RequestConversionChain[n-1]
	}
	return info.RelayFormat
}

func GenRelayInfoResponsesCompaction(c *gin.Context, request *dto.OpenAIResponsesCompactionRequest) *RelayInfo {
	info := genBaseRelayInfo(c, request)
	if info.RelayMode == relayconstant.RelayModeUnknown {
		info.RelayMode = relayconstant.RelayModeResponsesCompact
	}
	info.RelayFormat = types.RelayFormatOpenAIResponsesCompaction
	return info
}

func GenRelayInfoAlphaSearch(c *gin.Context, request *dto.AlphaSearchRequest) *RelayInfo {
	info := genBaseRelayInfo(c, request)
	if info.RelayMode == relayconstant.RelayModeUnknown {
		info.RelayMode = relayconstant.RelayModeAlphaSearch
	}
	info.RelayFormat = types.RelayFormatOpenAIAlphaSearch
	info.ResponsesUsageInfo = &ResponsesUsageInfo{
		BuiltInTools: map[string]*BuildInToolInfo{
			dto.BuildInToolWebSearchPreview: {
				ToolName:  dto.BuildInToolWebSearchPreview,
				CallCount: 0,
			},
		},
	}
	return info
}

//func (info *RelayInfo) SetPromptTokens(promptTokens int) {
//	info.promptTokens = promptTokens
//}

func (info *RelayInfo) SetEstimatePromptTokens(promptTokens int) {
	if info == nil {
		return
	}
	info.estimatePromptTokens = promptTokens
}

func (info *RelayInfo) GetEstimatePromptTokens() int {
	if info == nil {
		return 0
	}
	return info.estimatePromptTokens
}

// SetRequestMaxOutputTokens records the client's output limit for the reservation.
func (info *RelayInfo) SetRequestMaxOutputTokens(maxTokens int) {
	if info == nil {
		return
	}
	info.requestMaxOutputTokens = max(maxTokens, 0)
}

func (info *RelayInfo) GetRequestMaxOutputTokens() int {
	if info == nil {
		return 0
	}
	return info.requestMaxOutputTokens
}

// ---------------------------------------------------------------------------
// convmeta.Meta implementation — the view format converters see. Keep these
// thin: they only expose protocol state, never billing/user fields.
// ---------------------------------------------------------------------------

var _ convmeta.Meta = (*RelayInfo)(nil)

func (info *RelayInfo) GetOriginModelName() string {
	if info == nil {
		return ""
	}
	return info.OriginModelName
}

// GetBillingModelName returns the effective pricing identity without changing
// either the client-visible model or the model sent to the selected channel.
func (info *RelayInfo) GetBillingModelName() string {
	if info == nil {
		return ""
	}
	if info.BillingModelName != "" {
		return info.BillingModelName
	}
	return info.OriginModelName
}

func (info *RelayInfo) GetUpstreamModelName() string {
	if info == nil || info.ChannelMeta == nil {
		return ""
	}
	return info.UpstreamModelName
}

func (info *RelayInfo) HasChannelMeta() bool { return info != nil && info.ChannelMeta != nil }

func (info *RelayInfo) GetChannelID() int {
	if info == nil || info.ChannelMeta == nil {
		return 0
	}
	return info.ChannelId
}

func (info *RelayInfo) GetChannelType() int {
	if info == nil || info.ChannelMeta == nil {
		return 0
	}
	return info.ChannelType
}

func (info *RelayInfo) GetIsStream() bool {
	return info != nil && info.IsStream
}

func (info *RelayInfo) GetReasoningEffort() string {
	if info == nil {
		return ""
	}
	return info.ReasoningEffort
}

func (info *RelayInfo) SetReasoningEffort(effort string) {
	if info == nil {
		return
	}
	info.ReasoningEffort = strings.TrimSpace(effort)
}

func (info *RelayInfo) ReasoningState() *dto.ReasoningConversionState {
	if info == nil {
		return nil
	}
	return info.ReasoningConversion
}

func (info *RelayInfo) EnsureClaudeConvertInfo() *convmeta.ClaudeConvertInfo {
	if info == nil {
		return &convmeta.ClaudeConvertInfo{
			LastMessagesType: convmeta.LastMessageTypeNone,
		}
	}
	if info.ClaudeConvertInfo == nil {
		info.ClaudeConvertInfo = &convmeta.ClaudeConvertInfo{
			LastMessagesType: convmeta.LastMessageTypeNone,
		}
	}
	return info.ClaudeConvertInfo
}

func (info *RelayInfo) ResponsesToolState() *convmeta.ResponsesToolState {
	if info == nil {
		return nil
	}
	return info.responsesToolState
}

func (info *RelayInfo) SetResponsesToolState(state *convmeta.ResponsesToolState) {
	if info != nil {
		info.responsesToolState = state
	}
}

func (info *RelayInfo) GetSendResponseCount() int {
	if info == nil {
		return 0
	}
	return info.SendResponseCount
}

func (info *RelayInfo) IncrSendResponseCount() {
	if info == nil {
		return
	}
	info.SendResponseCount++
}

// ConvOptions snapshots host settings for the converters. Rebuilt on each
// call site's first use; cached so one relay session sees one snapshot.
func (info *RelayInfo) ConvOptions() *convmeta.Options {
	if info != nil && info.convOptions != nil {
		return info.convOptions
	}

	claudeSettings := model_setting.GetClaudeSettings()
	geminiSettings := model_setting.GetGeminiSettings()
	channelType := info.GetChannelType()
	options := &convmeta.Options{
		Claude: convmeta.ClaudeOptions{
			ThinkingAdapterEnabled:                claudeSettings.ThinkingAdapterEnabled,
			ThinkingAdapterBudgetTokensPercentage: claudeSettings.ThinkingAdapterBudgetTokensPercentage,
			DefaultMaxTokens:                      claudeSettings.GetDefaultMaxTokens,
		},
		Gemini: convmeta.GeminiOptions{
			ThinkingAdapterEnabled:                geminiSettings.ThinkingAdapterEnabled,
			ThinkingAdapterBudgetTokensPercentage: geminiSettings.ThinkingAdapterBudgetTokensPercentage,
			FunctionCallThoughtSignatureEnabled:   geminiSettings.FunctionCallThoughtSignatureEnabled,
			SupportsImagine:                       model_setting.IsGeminiModelSupportImagine,
			SafetySetting:                         model_setting.GetGeminiSafetySetting,
			// Gemini API v1 has no parametersJsonSchema; v1beta and Vertex AI
			// accept it.
			SupportsJSONSchema: func(modelName string) bool {
				return channelType == constant.ChannelTypeVertexAi || model_setting.GetGeminiVersionSetting(modelName) != "v1"
			},
		},
		OpenRouterDialect:      info != nil && info.GetChannelType() == constant.ChannelTypeOpenRouter,
		PreserveThinkingSuffix: model_setting.ShouldPreserveThinkingSuffix,
		PreserveEffortTail:     model_setting.ShouldPreserveEffortTail,
	}
	if info != nil {
		if info.ChannelMeta != nil {
			options.ToolLossPolicy = types.ConversionLossPolicy(info.ChannelOtherSettings.ToolLossPolicy)
		}
		info.convOptions = options
	}
	return options
}

// ObserveChatTestResponse reads the original reply before an adaptor can
// discard errors and refusals or derive output tokens from partial totals.
// Classification is independent of the test's settlement and health policy.
func (info *RelayInfo) ObserveChatTestResponse(body []byte) {
	if info == nil || !info.IsChannelTest || info.IsStream || info.RelayFormat != types.RelayFormatOpenAI {
		return
	}
	response := ojson.ParseBytes(body)
	choice := response.Get("choices.0")
	finish := choice.Get("finish_reason").Str
	upstream := response.Get("error")
	if (upstream.Exists() && upstream.Type != ojson.Null) || finish == "error" || finish == "failed" {
		info.ObserveChatError(types.OpenAIError{Type: upstream.Get("type").Str, Code: upstream.Get("code").Str})
		return
	}
	if finish == "cancelled" || finish == "canceled" {
		info.PerformanceOutcome.Response = ResponseOutcomeCancelled
		return
	}
	if choice.Get("message.refusal").Str != "" || finish == constant.FinishReasonContentFilter {
		info.PerformanceBusinessRejection = true
		return
	}
	// Usage is shared across choices. It can only confirm the first
	// assistant's generation when that choice was the only one.
	tokens := response.Get("usage.completion_tokens")
	if tokens.Type == ojson.Number && tokens.Int() > 0 && response.Get("choices.#").Int() == 1 {
		info.PerformanceOutputTokens = tokens.Int()
	}
}

// ObserveChatError retains only classification fields from an error inside
// an HTTP 200 response. Forwarding and settlement use the original response.
func (info *RelayInfo) ObserveChatError(value any) {
	providerErr := dto.GetOpenAIError(value)
	if providerErr == nil {
		return
	}
	outcome := &info.PerformanceOutcome
	outcome.Response = ResponseOutcomeFailed
	outcome.ErrorCode, _ = providerErr.Code.(string)
	outcome.ErrorType = providerErr.Type
	outcome.ErrorStatus = http.StatusOK
}

func (info *RelayInfo) SetFirstResponseTime() {
	if info.isFirstResponse {
		info.FirstResponseTime = time.Now()
		info.isFirstResponse = false
	}
}

func (info *RelayInfo) HasSendResponse() bool {
	return info.FirstResponseTime.After(info.StartTime)
}

type OriginTaskRef struct {
	TaskID         string
	UpstreamTaskID string
	Action         string
	Status         string
	Data           []byte
}

type TaskRelayInfo struct {
	Action       string
	OriginTaskID string
	// PublicTaskID is the public task_xxxx ID generated at submission. DoResponse returns it
	// to the client in place of the upstream task ID.
	PublicTaskID string

	ConsumeQuota bool

	// OriginTasks are plugin-declared public-task dependencies resolved by the
	// host. Driver hooks receive these as ctx.originTasks; presenters do not.
	OriginTasks []OriginTaskRef

	// LockedChannel holds the full channel object when the request is bound to
	// a specific channel (e.g., remix on origin task's channel). Stored as any
	// to avoid an import cycle with model; callers type-assert to *model.Channel.
	LockedChannel any
}

type TaskSubmitReq struct {
	Prompt         string         `json:"prompt"`
	Model          string         `json:"model,omitempty"`
	Mode           string         `json:"mode,omitempty"`
	Image          string         `json:"image,omitempty"`
	Images         []string       `json:"images,omitempty"`
	Size           string         `json:"size,omitempty"`
	Duration       int            `json:"duration,omitempty"`
	Seconds        string         `json:"seconds,omitempty"`
	InputReference string         `json:"input_reference,omitempty"`
	Metadata       map[string]any `json:"metadata,omitempty"`
}

func (t *TaskSubmitReq) GetPrompt() string {
	return t.Prompt
}

func (t *TaskSubmitReq) HasImage() bool {
	return len(t.Images) > 0
}

func (t *TaskSubmitReq) UnmarshalJSON(data []byte) error {
	type Alias TaskSubmitReq
	aux := &struct {
		Metadata json.RawMessage `json:"metadata,omitempty"`
		Duration json.RawMessage `json:"duration,omitempty"`
		*Alias
	}{
		Alias: (*Alias)(t),
	}

	if err := common.Unmarshal(data, &aux); err != nil {
		return err
	}

	if len(aux.Duration) > 0 {
		var durationInt int
		if err := common.Unmarshal(aux.Duration, &durationInt); err == nil {
			t.Duration = durationInt
		} else {
			var durationStr string
			if err := common.Unmarshal(aux.Duration, &durationStr); err == nil && durationStr != "" {
				if v, err := strconv.Atoi(durationStr); err == nil {
					t.Duration = v
				}
			}
		}
	}

	if len(aux.Metadata) > 0 {
		var metadataStr string
		if err := common.Unmarshal(aux.Metadata, &metadataStr); err == nil && metadataStr != "" {
			var metadataObj map[string]any
			if err := common.Unmarshal([]byte(metadataStr), &metadataObj); err == nil {
				t.Metadata = metadataObj
				return nil
			}
		}

		var metadataObj map[string]any
		if err := common.Unmarshal(aux.Metadata, &metadataObj); err == nil {
			t.Metadata = metadataObj
		}
	}

	return nil
}
func (t *TaskSubmitReq) UnmarshalMetadata(v any) error {
	metadata := t.Metadata
	if metadata != nil {
		metadataBytes, err := common.Marshal(metadata)
		if err != nil {
			return fmt.Errorf("marshal metadata failed: %w", err)
		}
		err = common.Unmarshal(metadataBytes, v)
		if err != nil {
			return fmt.Errorf("unmarshal metadata to target failed: %w", err)
		}
	}
	return nil
}

type TaskInfo struct {
	Code             int             `json:"code"`
	TaskID           string          `json:"task_id"`
	Status           string          `json:"status"`
	Reason           string          `json:"reason,omitempty"`
	Url              string          `json:"url,omitempty"`
	RemoteUrl        string          `json:"remote_url,omitempty"`
	Progress         string          `json:"progress,omitempty"`
	CompletionTokens int             `json:"completion_tokens,omitempty"` // Used for ratio-based billing.
	TotalTokens      int             `json:"total_tokens,omitempty"`      // Used for ratio-based billing.
	UsageFacts       map[string]any  `json:"usage_facts,omitempty"`
	PluginState      json.RawMessage `json:"plugin_state,omitempty"`
}

func FailTaskInfo(reason string) *TaskInfo {
	return &TaskInfo{
		Status: "FAILURE",
		Reason: reason,
	}
}

// DeleteJSONMember removes every copy of the member at path. A client body
// may repeat a key, and most upstream parsers read the last copy, so a
// surviving copy could reach the upstream after the gateway removed or
// replaced the first one.
func DeleteJSONMember(doc *ojson.Doc, path string) error {
	for doc.Get(path).Exists() {
		size := doc.Len()
		if err := doc.Delete(path); err != nil {
			return err
		}
		if doc.Len() == size {
			return fmt.Errorf("delete %s: member was not removed", path)
		}
	}
	return nil
}

// SetJSONMember sets member key of the object at parent ("" for the root) to
// value and leaves one copy. A key that appears once is replaced where it
// stands, so the object keeps its member order; a repeated key is removed
// everywhere, for the reason given on DeleteJSONMember, and written once at
// the end.
func SetJSONMember(doc *ojson.Doc, parent, key string, value any) error {
	path := ojson.Escape(key)
	object := doc.Get("@this")
	if parent != "" {
		path = parent + "." + path
		object = doc.Get(parent)
	}
	copies := 0
	object.ForEach(func(member, _ ojson.Result) bool {
		if member.Str == key {
			copies++
		}
		return copies < 2
	})
	if copies > 1 {
		if err := DeleteJSONMember(doc, path); err != nil {
			return err
		}
	}
	return doc.Set(path, value)
}

// RemoveDisabledFields removes JSON request fields disallowed by the channel settings.
// service_tier: service level; may incur extra charges (OpenAI, Claude and Responses).
// inference_geo: Claude's inference region for data residency (Claude only; filtered by default).
// speed: Claude's inference speed mode (Claude only; filtered by default).
// store: permission to retain data (OpenAI and Responses). Allowed by default; disabling it may break Codex.
// safety_identifier: identifies users to OpenAI for abuse reporting; has privacy implications (OpenAI only).
// stream_options.include_obfuscation: controls response stream obfuscation (OpenAI Responses only).
func RemoveDisabledFields(jsonData []byte, channelOtherSettings dto.ChannelOtherSettings, channelPassThroughEnabled bool) ([]byte, error) {
	if model_setting.GetGlobalSettings().PassThroughRequestEnabled || channelPassThroughEnabled {
		return jsonData, nil
	}
	if !hasRemovableDisabledField(jsonData, channelOtherSettings) {
		return jsonData, nil
	}

	// Only the removed members change: everything else keeps the client's
	// bytes and key order, which upstreams follow when they fill a schema.
	if !ojson.ValidBytes(jsonData) {
		common.SysError(common.LogText("RemoveDisabledFields Unmarshal error :%s", "invalid JSON"))
		return jsonData, nil
	}

	var disabled []string
	// Require explicit permission for service_tier to avoid unexpected charges.
	if !channelOtherSettings.AllowServiceTier {
		disabled = append(disabled, "service_tier")
	}

	// Require explicit permission to forward a data residency region.
	if !channelOtherSettings.AllowInferenceGeo {
		disabled = append(disabled, "inference_geo")
	}

	// Require explicit permission to change Claude's inference speed mode.
	if !channelOtherSettings.AllowSpeed {
		disabled = append(disabled, "speed")
	}

	// Forward store by default; disabling it may affect Codex.
	if channelOtherSettings.DisableStore {
		disabled = append(disabled, "store")
	}

	// Require explicit permission to share a user's safety identifier with OpenAI.
	if !channelOtherSettings.AllowSafetyIdentifier {
		disabled = append(disabled, "safety_identifier")
	}

	// Require explicit permission to forward include_obfuscation so clients cannot disable stream protection by default.
	removeObfuscation := !channelOtherSettings.AllowIncludeObfuscation && ojson.GetBytesNoCopy(jsonData, "stream_options").IsObject()
	if removeObfuscation {
		disabled = append(disabled, "stream_options.include_obfuscation")
	}

	doc := ojson.NewDoc(jsonData)
	for _, path := range disabled {
		if err := DeleteJSONMember(doc, path); err != nil {
			return nil, err
		}
	}
	if removeObfuscation && len(doc.Get("stream_options").Map()) == 0 {
		if err := DeleteJSONMember(doc, "stream_options"); err != nil {
			return nil, err
		}
	}
	return doc.Bytes(), nil
}

func hasRemovableDisabledField(jsonData []byte, channelOtherSettings dto.ChannelOtherSettings) bool {
	values := ojson.GetManyBytes(
		jsonData,
		"service_tier",
		"inference_geo",
		"speed",
		"store",
		"safety_identifier",
		"stream_options.include_obfuscation",
	)

	return (!channelOtherSettings.AllowServiceTier && values[0].Exists()) ||
		(!channelOtherSettings.AllowInferenceGeo && values[1].Exists()) ||
		(!channelOtherSettings.AllowSpeed && values[2].Exists()) ||
		(channelOtherSettings.DisableStore && values[3].Exists()) ||
		(!channelOtherSettings.AllowSafetyIdentifier && values[4].Exists()) ||
		(!channelOtherSettings.AllowIncludeObfuscation && values[5].Exists())
}

package controller

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"maps"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/SuperMind/supermind/common"
	"github.com/SuperMind/supermind/constant"
	"github.com/SuperMind/supermind/i18n"
	"github.com/SuperMind/supermind/middleware"
	"github.com/SuperMind/supermind/model"
	"github.com/SuperMind/supermind/pkg/billingexpr"
	"github.com/SuperMind/supermind/pkg/jsplugin"
	perfmetrics "github.com/SuperMind/supermind/pkg/perf_metrics"
	"github.com/SuperMind/supermind/relay"
	relaycommon "github.com/SuperMind/supermind/relay/common"
	relayconstant "github.com/SuperMind/supermind/relay/constant"
	"github.com/SuperMind/supermind/relay/helper"
	"github.com/SuperMind/supermind/relaykit/dto"
	"github.com/SuperMind/supermind/relaykit/types"
	"github.com/SuperMind/supermind/service"
	"github.com/SuperMind/supermind/setting/model_setting"
	"github.com/SuperMind/supermind/setting/operation_setting"
	"github.com/SuperMind/supermind/setting/perf_metrics_setting"

	"github.com/MoeForge/moego/ojson"
	"github.com/samber/lo"

	"github.com/gin-gonic/gin"
)

type testResult struct {
	context         *gin.Context
	localErr        error
	newAPIError     *types.SuperMindError
	measured        bool
	success         bool
	chatFailed      bool
	metricWriteTime time.Duration
}

func normalizeChannelTestEndpoint(channel *model.Channel, endpointType string) string {
	normalized := strings.TrimSpace(endpointType)
	if normalized != "" {
		return normalized
	}
	if channel != nil && channel.Type == constant.ChannelTypeCodex {
		return string(constant.EndpointTypeOpenAIResponse)
	}
	return normalized
}

// defaultTestEndpoint is the endpoint a channel test sends model to when no
// endpoint type was chosen, recognized by the model's name. The first
// matching rule wins: codex, VolcEngine seedream, embeddings, then rerank.
func defaultTestEndpoint(channelType int, model string) constant.EndpointType {
	switch {
	case strings.Contains(strings.ToLower(model), "codex"):
		return constant.EndpointTypeOpenAIResponse
	case channelType == constant.ChannelTypeVolcEngine && strings.Contains(model, "seedream"):
		return constant.EndpointTypeImageGeneration
	// MokaAI serves only embedding models, whatever their names.
	case channelType == constant.ChannelTypeMokaAI || common.IsEmbeddingModel(model):
		return constant.EndpointTypeEmbeddings
	case common.IsRerankModel(model):
		return constant.EndpointTypeJinaRerank
	}
	return constant.EndpointTypeOpenAI
}

// providerTestEndpoints are the endpoints a task plugin channel test tries when
// its plugin's relay routes do not serve the default one, in this order.
var providerTestEndpoints = []constant.EndpointType{
	constant.EndpointTypeOpenAI,
	constant.EndpointTypeOpenAIResponse,
	constant.EndpointTypeAnthropic,
	constant.EndpointTypeGemini,
	constant.EndpointTypeEmbeddings,
	constant.EndpointTypeJinaRerank,
	constant.EndpointTypeImageGeneration,
}

// providerTestEndpoint returns the endpoint a task plugin channel test uses
// for model instead of requestPath, which meta's relay routes do not serve.
// ok is false when they serve requestPath or none of the test endpoints.
func providerTestEndpoint(meta jsplugin.Meta, requestPath, model string) (endpoint constant.EndpointType, ok bool) {
	if _, served := meta.RelayRoute(requestPath, model); served {
		return "", false
	}
	for _, endpoint := range providerTestEndpoints {
		info, _ := common.GetDefaultEndpointInfo(endpoint)
		if _, served := meta.RelayRoute(strings.ReplaceAll(info.Path, "{model}", model), model); served {
			return endpoint, true
		}
	}
	return "", false
}

func resolveChannelTestUserID(c *gin.Context) (int, error) {
	if c != nil {
		if userID := c.GetInt("id"); userID > 0 {
			return userID, nil
		}
	}

	var rootUser model.User
	if err := model.DB.Select("id").Where("role = ?", common.RoleRootUser).First(&rootUser).Error; err != nil {
		return 0, fmt.Errorf("failed to resolve channel test user: %w", err)
	}
	if rootUser.Id == 0 {
		return 0, errors.New("failed to resolve channel test user")
	}
	return rootUser.Id, nil
}

// Gin's stream writer expects a disconnect notification even for a test
// response recorded in memory. The test's caller owns its lifetime.
type channelTestRecorder struct {
	*httptest.ResponseRecorder
	disconnected chan bool
}

func (w *channelTestRecorder) CloseNotify() <-chan bool { return w.disconnected }

func testChannel(ctx context.Context, channel *model.Channel, testUserID int, testModel string, endpointType string, isStream bool) testResult {
	return runChannelTest(ctx, channel, testUserID, testModel, endpointType, isStream, false)
}

// The optional catalog sweep uses the existing channel-test request and
// validation path. It never invokes the channel disable/recovery policy.
func testModelPerformance(ctx context.Context, channel *model.Channel, testUserID int, name string, endpoint constant.EndpointType) testResult {
	return runChannelTest(ctx, channel, testUserID, name, string(endpoint), shouldUseStreamForAutomaticChannelTest(channel), true)
}

func runChannelTest(ctx context.Context, channel *model.Channel, testUserID int, testModel string, endpointType string, isStream, performanceProbe bool) (out testResult) {
	if ctx == nil {
		ctx = context.Background()
	}
	tik := time.Now()
	var unsupportedTestChannelTypes = []int{
		constant.ChannelTypeMidjourney,
		constant.ChannelTypeMidjourneyPlus,
		constant.ChannelTypeSunoAPI,
		constant.ChannelTypeKling,
		constant.ChannelTypeJimeng,
		constant.ChannelTypeDoubaoVideo,
		constant.ChannelTypeVidu,
		constant.ChannelTypeTaskPlugin,
	}
	// A task plugin channel whose plugin has relay routes tests like an
	// Advanced Custom channel.
	plugin, bound := service.PluginOfChannel(channel)
	providerChannel := bound && plugin.Meta.HasProviderPart()
	if lo.Contains(unsupportedTestChannelTypes, channel.Type) && !providerChannel {
		channelTypeName := constant.GetChannelTypeName(channel.Type)
		return testResult{
			localErr: fmt.Errorf("%s channel test is not supported", channelTypeName),
		}
	}
	w := &channelTestRecorder{ResponseRecorder: httptest.NewRecorder()}
	if isStream {
		w.disconnected = make(chan bool)
		stop := context.AfterFunc(ctx, func() { close(w.disconnected) })
		defer stop()
	}
	c, _ := gin.CreateTestContext(w)

	testModel = strings.TrimSpace(testModel)
	if testModel == "" {
		if channel.TestModel != nil && *channel.TestModel != "" {
			testModel = strings.TrimSpace(*channel.TestModel)
		} else {
			models := channel.GetModels()
			if len(models) > 0 {
				testModel = strings.TrimSpace(models[0])
			}
			if testModel == "" {
				testModel = "gpt-4o-mini"
			}
		}
	}

	endpointType = normalizeChannelTestEndpoint(channel, endpointType)

	requestPath := "/v1/chat/completions"

	// Use the requested endpoint type when provided.
	if endpointType != "" {
		if endpointInfo, ok := common.GetDefaultEndpointInfo(constant.EndpointType(endpointType)); ok {
			requestPath = endpointInfo.Path
		}
	} else {
		endpointInfo, _ := common.GetDefaultEndpointInfo(defaultTestEndpoint(channel.Type, testModel))
		requestPath = endpointInfo.Path
	}
	// A task plugin channel tests on an endpoint its relay routes serve for the
	// model: the default one when they serve it, else the first they serve.
	if providerChannel && endpointType == "" {
		if endpoint, ok := providerTestEndpoint(plugin.Meta, requestPath, testModel); ok {
			endpointType = string(endpoint)
			endpointInfo, _ := common.GetDefaultEndpointInfo(endpoint)
			requestPath = strings.ReplaceAll(endpointInfo.Path, "{model}", testModel)
		}
	}
	// Gemini selects streaming with the :streamGenerateContent URL action rather than a body field.
	// GeminiChatRequest.IsStream reads the URL, so the test path must match the production route.
	if isStream && constant.EndpointType(endpointType) == constant.EndpointTypeGemini {
		requestPath = strings.Replace(requestPath, ":generateContent", ":streamGenerateContent", 1)
	}
	c.Request = httptest.NewRequestWithContext(ctx, http.MethodPost, requestPath, nil)

	cache, err := model.GetUserCache(testUserID)
	if err != nil {
		return testResult{
			localErr:    err,
			newAPIError: nil,
		}
	}
	cache.WriteContext(c)
	c.Set("id", testUserID)

	//c.Request.Header.Set("Authorization", "Bearer "+channel.Key)
	c.Request.Header.Set("Content-Type", "application/json")
	c.Set("channel", channel.Type)
	c.Set("base_url", channel.GetBaseURL())
	group, _ := model.GetUserGroup(testUserID, false)
	c.Set("group", group)

	newAPIError := middleware.SetupContextForSelectedChannel(c, channel, testModel)
	if newAPIError != nil {
		return testResult{
			context:     c,
			localErr:    newAPIError,
			newAPIError: newAPIError,
		}
	}

	// Determine relay format based on endpoint type or request path
	var relayFormat types.RelayFormat
	if endpointType != "" {
		// Choose the relay format for the requested endpoint type.
		switch constant.EndpointType(endpointType) {
		case constant.EndpointTypeOpenAI:
			relayFormat = types.RelayFormatOpenAI
		case constant.EndpointTypeOpenAIResponse:
			relayFormat = types.RelayFormatOpenAIResponses
		case constant.EndpointTypeOpenAIResponseCompact:
			relayFormat = types.RelayFormatOpenAIResponsesCompaction
		case constant.EndpointTypeAnthropic:
			relayFormat = types.RelayFormatClaude
		case constant.EndpointTypeGemini:
			relayFormat = types.RelayFormatGemini
		case constant.EndpointTypeJinaRerank:
			relayFormat = types.RelayFormatRerank
		case constant.EndpointTypeImageGeneration:
			relayFormat = types.RelayFormatOpenAIImage
		case constant.EndpointTypeEmbeddings:
			relayFormat = types.RelayFormatEmbedding
		default:
			relayFormat = types.RelayFormatOpenAI
		}
	} else {
		// Infer the relay format from the request path.
		relayFormat = types.RelayFormatOpenAI
		if c.Request.URL.Path == "/v1/embeddings" {
			relayFormat = types.RelayFormatEmbedding
		}
		if c.Request.URL.Path == "/v1/images/generations" {
			relayFormat = types.RelayFormatOpenAIImage
		}
		if c.Request.URL.Path == "/v1/messages" {
			relayFormat = types.RelayFormatClaude
		}
		if strings.Contains(c.Request.URL.Path, "/v1beta/models") {
			relayFormat = types.RelayFormatGemini
		}
		if c.Request.URL.Path == "/v1/rerank" || c.Request.URL.Path == "/rerank" {
			relayFormat = types.RelayFormatRerank
		}
		if c.Request.URL.Path == "/v1/responses" {
			relayFormat = types.RelayFormatOpenAIResponses
		}
		if strings.HasPrefix(c.Request.URL.Path, "/v1/responses/compact") {
			relayFormat = types.RelayFormatOpenAIResponsesCompaction
		}
	}

	request := buildTestRequest(testModel, endpointType, channel, isStream)
	if performanceProbe {
		switch req := request.(type) {
		case *dto.OpenAIResponsesRequest:
			req.MaxOutputTokens = lo.ToPtr(uint(16))
		case *dto.GeminiChatRequest:
			req.GenerationConfig.MaxOutputTokens = lo.ToPtr(uint(16))
		case *dto.GeneralOpenAIRequest, *dto.ClaudeRequest, *dto.EmbeddingRequest, *dto.RerankRequest:
			// Explicit chat endpoints already request at most 16 tokens.
		default:
			return testResult{localErr: errors.New("unsupported performance test endpoint")}
		}
	}

	info, err := relaycommon.GenRelayInfo(c, relayFormat, request, nil)

	if err != nil {
		return testResult{
			context:     c,
			localErr:    err,
			newAPIError: types.NewError(err, types.ErrorCodeGenRelayInfoFailed),
		}
	}

	info.IsChannelTest = true
	info.InitChannelMeta(c)

	if !performanceProbe {
		err = attachTestBillingRequestInput(info, request)
		if err != nil {
			return testResult{
				context:     c,
				localErr:    err,
				newAPIError: types.NewError(err, types.ErrorCodeJsonMarshalFailed),
			}
		}
	}

	err = helper.ModelMappedHelper(c, info, request)
	if err != nil {
		return testResult{
			context:     c,
			localErr:    err,
			newAPIError: types.NewError(err, types.ErrorCodeChannelModelMappedError),
		}
	}
	if err := helper.ApplyReasoningModelSuffix(c, info, request); err != nil {
		return testResult{
			context:     c,
			localErr:    err,
			newAPIError: types.NewErrorWithStatusCode(err, types.ErrorCodeConvertRequestFailed, http.StatusBadRequest, types.ErrOptionWithSkipRetry()),
		}
	}

	catalogModel := testModel
	catalogPassThrough := model_setting.IsPassThroughRequestEnabled()
	testModel = info.UpstreamModelName
	// Use the upstream model name in the request.
	request.SetModelName(testModel)

	// InitChannelMeta resolved the API type, the provider plugin one included.
	apiType := info.ApiType
	if info.RelayMode == relayconstant.RelayModeResponsesCompact &&
		!common.SupportsResponsesCompact(channel.Type, apiType) {
		return testResult{
			context:     c,
			localErr:    fmt.Errorf("responses compaction test is not supported for api type %d", apiType),
			newAPIError: types.NewError(fmt.Errorf("unsupported api type: %d", apiType), types.ErrorCodeInvalidApiType),
		}
	}
	adaptor := relay.GetAdaptor(apiType)
	if adaptor == nil {
		return testResult{
			context:     c,
			localErr:    fmt.Errorf("invalid api type: %d, adaptor is nil", apiType),
			newAPIError: types.NewError(fmt.Errorf("invalid api type: %d, adaptor is nil", apiType), types.ErrorCodeInvalidApiType),
		}
	}

	// The separate monitoring job measures provider performance even before
	// an administrator has configured a retail price. Other tests retain
	// their existing price checks and usage accounting.
	if !performanceProbe {
		common.SysLog(common.LogText("testing channel %d with model %s , info %+v ", channel.Id, testModel, info.ToString()))

		_, err = helper.ModelPriceHelper(c, info, 0)
		if err != nil {
			return testResult{
				context:     c,
				localErr:    err,
				newAPIError: types.NewError(err, types.ErrorCodeModelPriceError, types.ErrOptionWithStatusCode(http.StatusBadRequest)),
			}
		}
	}

	adaptor.Init(info)

	var convertedRequest any
	// Select the converter for the relay mode.
	switch info.RelayMode {
	case relayconstant.RelayModeEmbeddings:
		// The test request already has the embedding request type.
		if embeddingReq, ok := request.(*dto.EmbeddingRequest); ok {
			convertedRequest, err = adaptor.ConvertEmbeddingRequest(c, info, *embeddingReq)
		} else {
			return testResult{
				context:     c,
				localErr:    errors.New("invalid embedding request type"),
				newAPIError: types.NewError(errors.New("invalid embedding request type"), types.ErrorCodeConvertRequestFailed),
			}
		}
	case relayconstant.RelayModeImagesGenerations:
		// The test request already has the image generation request type.
		if imageReq, ok := request.(*dto.ImageRequest); ok {
			convertedRequest, err = adaptor.ConvertImageRequest(c, info, *imageReq)
		} else {
			return testResult{
				context:     c,
				localErr:    errors.New("invalid image request type"),
				newAPIError: types.NewError(errors.New("invalid image request type"), types.ErrorCodeConvertRequestFailed),
			}
		}
	case relayconstant.RelayModeRerank:
		// The test request already has the rerank request type.
		if rerankReq, ok := request.(*dto.RerankRequest); ok {
			convertedRequest, err = adaptor.ConvertRerankRequest(c, info.RelayMode, *rerankReq)
		} else {
			return testResult{
				context:     c,
				localErr:    errors.New("invalid rerank request type"),
				newAPIError: types.NewError(errors.New("invalid rerank request type"), types.ErrorCodeConvertRequestFailed),
			}
		}
	case relayconstant.RelayModeResponses:
		// The test request already has the Responses request type.
		if responseReq, ok := request.(*dto.OpenAIResponsesRequest); ok {
			convertedRequest, err = adaptor.ConvertOpenAIResponsesRequest(c, info, *responseReq)
		} else {
			return testResult{
				context:     c,
				localErr:    errors.New("invalid response request type"),
				newAPIError: types.NewError(errors.New("invalid response request type"), types.ErrorCodeConvertRequestFailed),
			}
		}
	case relayconstant.RelayModeResponsesCompact:
		// Response compaction request - convert to OpenAIResponsesRequest before adapting
		switch req := request.(type) {
		case *dto.OpenAIResponsesCompactionRequest:
			convertedRequest, err = adaptor.ConvertOpenAIResponsesRequest(c, info, dto.OpenAIResponsesRequest{
				Model:              req.Model,
				Input:              req.Input,
				Instructions:       req.Instructions,
				PreviousResponseID: req.PreviousResponseID,
			})
		case *dto.OpenAIResponsesRequest:
			convertedRequest, err = adaptor.ConvertOpenAIResponsesRequest(c, info, *req)
		default:
			return testResult{
				context:     c,
				localErr:    errors.New("invalid response compaction request type"),
				newAPIError: types.NewError(errors.New("invalid response compaction request type"), types.ErrorCodeConvertRequestFailed),
			}
		}
	default:
		switch req := request.(type) {
		case *dto.GeneralOpenAIRequest:
			convertedRequest, err = adaptor.ConvertOpenAIRequest(c, info, req)
		case *dto.ClaudeRequest:
			convertedRequest, err = adaptor.ConvertClaudeRequest(c, info, req)
		case *dto.GeminiChatRequest:
			convertedRequest, err = adaptor.ConvertGeminiRequest(c, info, req)
		default:
			return testResult{
				context:     c,
				localErr:    errors.New("invalid chat request type"),
				newAPIError: types.NewError(errors.New("invalid chat request type"), types.ErrorCodeConvertRequestFailed),
			}
		}
	}

	if err != nil {
		return testResult{
			context:     c,
			localErr:    err,
			newAPIError: types.NewError(err, types.ErrorCodeConvertRequestFailed),
		}
	}
	jsonData, err := common.Marshal(convertedRequest)
	if err != nil {
		return testResult{
			context:     c,
			localErr:    err,
			newAPIError: types.NewError(err, types.ErrorCodeJsonMarshalFailed),
		}
	}

	//jsonData, err = relaycommon.RemoveDisabledFields(jsonData, info.ChannelOtherSettings)
	//if err != nil {
	//	return testResult{
	//		context:     c,
	//		localErr:    err,
	//		newAPIError: types.NewError(err, types.ErrorCodeConvertRequestFailed),
	//	}
	//}

	var modelOverridden bool
	if len(info.ParamOverride) > 0 {
		originalModel := ojson.GetBytes(jsonData, "model").Str
		jsonData, err = relaycommon.ApplyParamOverrideWithRelayInfo(jsonData, info)
		if err != nil {
			if fixedErr, ok := relaycommon.AsParamOverrideReturnError(err); ok {
				return testResult{
					context:     c,
					localErr:    fixedErr,
					newAPIError: relaycommon.SuperMindErrorFromParamOverride(fixedErr),
				}
			}
			return testResult{
				context:     c,
				localErr:    err,
				newAPIError: types.NewError(err, types.ErrorCodeChannelParamOverrideInvalid),
			}
		}
		modelOverridden = ojson.GetBytes(jsonData, "model").Str != originalModel
	}

	// A pass-through relay keeps the caller's ID, while the channel test
	// applies both channel mapping and parameter overrides.
	differentRoute := (catalogModel != testModel || modelOverridden) && (info.ChannelSetting.PassThroughBodyEnabled || catalogPassThrough)
	outputLimit, safeForSweep := channelTestOutputLimit(jsonData, relayFormat)
	if performanceProbe {
		if !(modelPerformanceTestHandler{}).Enabled() || ctx.Err() != nil {
			return testResult{localErr: errors.New("model performance test stopped")}
		}
		if differentRoute || modelOverridden || !safeForSweep {
			return testResult{localErr: errors.New("model performance test cannot limit this request")}
		}
	}
	requestBody := bytes.NewBuffer(jsonData)
	c.Request.Body = io.NopCloser(bytes.NewBuffer(jsonData))
	sentAt := time.Now()
	resp, err := adaptor.DoRequest(c, info, requestBody)
	finishedAt := time.Now()
	var httpResp *http.Response
	var providerErr *types.SuperMindError
	var confirmed, rejected bool
	var outputTokens int
	// SDK-based adaptors may make their upstream call inside DoResponse,
	// with no intermediate HTTP response to inspect.
	defer func() {
		if ctx.Err() == context.Canceled || differentRoute {
			return
		}
		outcome := perfmetrics.ClassifyRelayOutcome(ctx, info, providerErr)
		if outcome == perfmetrics.OutcomeIgnored {
			return
		}
		failed := outcome == perfmetrics.OutcomeFailure || rejected
		if !failed && !confirmed {
			return
		}
		revision, current := model.RecordModelTest(channel, catalogModel, !failed, tik, catalogPassThrough)
		if !current || !perf_metrics_setting.GetSetting().Enabled {
			return
		}
		sample := channelTestMeasurement(info, sentAt, finishedAt, !failed, outputTokens)
		sample.ModelName, sample.ChannelID = catalogModel, channel.Id
		sample.CatalogEditedAt, sample.PassThrough = revision, catalogPassThrough
		// A timed-out upstream call is itself a measurement. Bound the
		// independent database write rather than losing that failure.
		writeStart := time.Now()
		writeCtx, cancel := context.WithTimeout(context.WithoutCancel(ctx), time.Second)
		defer cancel()
		err := sample.Record(writeCtx)
		// Monitoring storage must not affect channel response times or the
		// automatic disable threshold used by the existing health policy.
		out.metricWriteTime = time.Since(writeStart)
		if err != nil {
			common.SysError(common.LogText("failed to record channel %d performance test: %v", channel.Id, err))
			return
		}
		out.measured, out.success = true, !failed
	}()
	if err != nil {
		reqErr := types.NewOpenAIError(err, types.ErrorCodeDoRequestFailed, http.StatusInternalServerError)
		if channelTestTransportFailure(err) {
			providerErr = reqErr
		}
		return testResult{context: c, localErr: err, newAPIError: reqErr}
	}
	if resp != nil {
		httpResp = resp.(*http.Response)
		if httpResp.StatusCode != http.StatusOK {
			err := service.RelayErrorHandler(c.Request.Context(), httpResp, true)
			finishedAt = time.Now()
			if httpResp.StatusCode >= http.StatusBadRequest {
				providerErr = err
			}
			common.SysError(common.LogText(
				"channel test bad response: channel_id=%d name=%s type=%d model=%s endpoint_type=%s status=%d err=%v",
				channel.Id,
				channel.Name,
				channel.Type,
				testModel,
				endpointType,
				httpResp.StatusCode,
				err,
			))
			return testResult{
				context:     c,
				localErr:    err,
				newAPIError: types.NewOpenAIError(err, types.ErrorCodeBadResponse, http.StatusInternalServerError),
			}
		}
	}
	usageA, respErr := adaptor.DoResponse(c, httpResp, info)
	finishedAt = time.Now()
	if respErr != nil {
		// Compatible upstreams can return their error envelope with HTTP 200.
		// The adaptor preserves that status on the parsed provider error.
		providerError, ok := respErr.RelayError.(types.OpenAIError)
		embedded := httpResp != nil && respErr.StatusCode == http.StatusOK && ok && providerError.Type != "" && providerError.Message != ""
		if embedded || respErr.GetErrorCode() == types.ErrorCodeAwsInvokeError || channelTestTransportFailure(respErr) {
			providerErr = respErr
		}
		return testResult{
			context:     c,
			localErr:    respErr,
			newAPIError: respErr,
		}
	}
	usage, usageErr := coerceTestUsage(usageA, isStream, info.GetEstimatePromptTokens())
	if usageErr != nil {
		return testResult{
			context:     c,
			localErr:    usageErr,
			newAPIError: types.NewOpenAIError(usageErr, types.ErrorCodeBadResponseBody, http.StatusInternalServerError),
		}
	}
	result := w.Result()
	respBody, err := readTestResponseBody(result.Body, isStream)
	if err != nil {
		return testResult{
			context:     c,
			localErr:    err,
			newAPIError: types.NewOpenAIError(err, types.ErrorCodeReadResponseBodyFailed, http.StatusInternalServerError),
		}
	}
	if bodyErr := validateTestResponseBody(respBody, isStream); bodyErr != nil {
		rejected = detectErrorFromTestResponseBody(respBody) != nil
		return testResult{
			context:     c,
			localErr:    bodyErr,
			newAPIError: types.NewOpenAIError(bodyErr, types.ErrorCodeBadResponseBody, http.StatusInternalServerError),
		}
	}
	outputTokens = usage.CompletionTokens
	// Only single-choice chat replies supply a direct observation. A count
	// beyond the transmitted limit cannot confirm an otherwise empty reply
	// or measure speed. Leave the provider usage intact for settlement.
	if outputLimit > 0 && info.PerformanceOutputTokens > outputLimit {
		info.PerformanceOutputTokens, outputTokens = 0, 0
	}
	confirmed = catalogTestResponseConfirmed(info, respBody, outputTokens)
	if performanceProbe {
		// The catalog sweep borrows a relay context, not a customer's wallet.
		// Its outcomes go to the test series and system task history only.
		// Keep the existing accounting for manual and channel health tests.
		return testResult{context: c}
	}
	info.SetEstimatePromptTokens(usage.PromptTokens)

	quota, tieredResult := settleTestQuota(info, usage)
	tok := time.Now()
	milliseconds := tok.Sub(tik).Milliseconds()
	consumedTime := float64(milliseconds) / 1000.0
	other := buildTestLogOther(c, info, usage, tieredResult)
	model.RecordConsumeLog(c, testUserID, model.RecordConsumeLogParams{
		ChannelId:        channel.Id,
		PromptTokens:     usage.PromptTokens,
		CompletionTokens: usage.CompletionTokens,
		ModelName:        info.OriginModelName,
		TokenName:        "Model test",
		Quota:            quota,
		Content:          []*common.Message{common.NewMessage("Model test")},
		UseTimeSeconds:   int(consumedTime),
		IsStream:         info.IsStream,
		Group:            info.UsingGroup,
		Other:            other,
	})
	// Keep account and channel totals in line with the consume log and dashboard data.
	model.UpdateUserUsedQuotaAndRequestCount(testUserID, quota)
	model.UpdateChannelUsedQuota(channel.Id, quota)
	common.SysLog(common.LogText("testing channel #%d, response: \n%s", channel.Id, string(respBody)))
	return testResult{
		context: c,
		// An adaptor can consume an HTTP 200 error envelope. Report the
		// failure to the operator without changing channel recovery policy.
		chatFailed: !info.IsStream && info.RelayFormat == types.RelayFormatOpenAI &&
			info.PerformanceOutcome.Response == relaycommon.ResponseOutcomeFailed,
	}
}

func attachTestBillingRequestInput(info *relaycommon.RelayInfo, request dto.Request) error {
	if info == nil {
		return nil
	}

	input, err := helper.BuildBillingExprRequestInputFromRequest(request, info.RequestHeaders)
	if err != nil {
		return err
	}
	info.BillingRequestInput = &input
	return nil
}

func settleTestQuota(info *relaycommon.RelayInfo, usage *dto.Usage) (int, *billingexpr.TieredResult) {
	if usage == nil || info == nil || info.TieredBillingSnapshot == nil {
		return 0, nil
	}
	isClaudeUsageSemantic := usage.UsageSemantic == "anthropic" || info.GetFinalRequestRelayFormat() == types.RelayFormatClaude
	usedVars := billingexpr.UsedVars(info.TieredBillingSnapshot.ExprString)
	_, quota, result := service.TryTieredSettle(info, service.BuildTieredTokenParams(usage, isClaudeUsageSemantic, usedVars))
	return quota, result
}

func buildTestLogOther(c *gin.Context, info *relaycommon.RelayInfo, usage *dto.Usage, tieredResult *billingexpr.TieredResult) *model.LogOther {
	other := service.GenerateTextOtherInfo(c, info, usage.PromptTokensDetails.CachedTokens)
	if tieredResult != nil {
		service.InjectTieredBillingInfo(other, info, tieredResult)
	}
	return other
}

func coerceTestUsage(usageAny any, isStream bool, estimatePromptTokens int) (*dto.Usage, error) {
	switch u := usageAny.(type) {
	case *dto.Usage:
		return u, nil
	case dto.Usage:
		return &u, nil
	case nil:
		if !isStream {
			return nil, errors.New("usage is nil")
		}
		usage := &dto.Usage{
			PromptTokens: estimatePromptTokens,
		}
		usage.TotalTokens = usage.PromptTokens
		return usage, nil
	default:
		if !isStream {
			return nil, fmt.Errorf("invalid usage type: %T", usageAny)
		}
		usage := &dto.Usage{
			PromptTokens: estimatePromptTokens,
		}
		usage.TotalTokens = usage.PromptTokens
		return usage, nil
	}
}

func readTestResponseBody(body io.ReadCloser, isStream bool) ([]byte, error) {
	defer func() { _ = body.Close() }()
	const maxStreamLogBytes = 8 << 10
	if isStream {
		return io.ReadAll(io.LimitReader(body, maxStreamLogBytes))
	}
	return io.ReadAll(body)
}

func detectErrorFromTestResponseBody(respBody []byte) error {
	b := bytes.TrimSpace(respBody)
	if len(b) == 0 {
		return nil
	}
	if message := detectErrorMessageFromJSONBytes(b); message != "" {
		return fmt.Errorf("upstream error: %s", message)
	}

	for line := range bytes.SplitSeq(b, []byte{'\n'}) {
		line = bytes.TrimSpace(line)
		if len(line) == 0 {
			continue
		}
		if !bytes.HasPrefix(line, []byte("data:")) {
			continue
		}
		payload := bytes.TrimSpace(bytes.TrimPrefix(line, []byte("data:")))
		if len(payload) == 0 || bytes.Equal(payload, []byte("[DONE]")) {
			continue
		}
		if message := detectErrorMessageFromJSONBytes(payload); message != "" {
			return fmt.Errorf("upstream error: %s", message)
		}
	}

	return nil
}

func validateStreamTestResponseBody(respBody []byte) error {
	b := bytes.TrimSpace(respBody)
	if len(b) == 0 {
		return errors.New("stream response body is empty")
	}

	for line := range bytes.SplitSeq(b, []byte{'\n'}) {
		line = bytes.TrimSpace(line)
		if len(line) == 0 || !bytes.HasPrefix(line, []byte("data:")) {
			continue
		}
		payload := bytes.TrimSpace(bytes.TrimPrefix(line, []byte("data:")))
		if len(payload) == 0 || bytes.Equal(payload, []byte("[DONE]")) {
			continue
		}

		return nil
	}

	return errors.New("stream response body does not contain a valid stream event")
}

func validateTestResponseBody(respBody []byte, isStream bool) error {
	if bodyErr := detectErrorFromTestResponseBody(respBody); bodyErr != nil {
		return bodyErr
	}
	if isStream {
		return validateStreamTestResponseBody(respBody)
	}
	return nil
}

// A successful channel test may have only estimated usage or an unrecognised
// response body. Publish a catalog observation only for a model result.
func catalogTestResponseConfirmed(info *relaycommon.RelayInfo, body []byte, outputTokens int) bool {
	if info.IsStream && info.StreamStatus == nil {
		// Direct scanners report their terminal in PerformanceOutcome.
		// A bare [DONE] or an estimated prompt cannot confirm generation.
		outcome := info.PerformanceOutcome
		return outputTokens > 0 && outcome.ExpectsTerminal &&
			(outcome.Response == relaycommon.ResponseOutcomeCompleted ||
				outcome.Response == relaycommon.ResponseOutcomeUnknown && outcome.EndReason == relaycommon.StreamEndReasonDone) &&
			outcome.EndReason != relaycommon.StreamEndReasonScannerErr
	}
	if info.StreamStatus != nil {
		outcome := info.StreamStatus.OutcomeSnapshot()
		// The classifier decides which incomplete reasons count as success.
		return (outcome.Response == relaycommon.ResponseOutcomeCompleted ||
			outcome.Response == relaycommon.ResponseOutcomeIncomplete && outputTokens > 0) &&
			!outcome.HasErrors && info.StreamStatus.IsNormalEnd()
	}
	if !ojson.ValidBytes(body) {
		return false
	}
	result := ojson.ParseBytes(body)
	switch info.RelayFormat {
	case types.RelayFormatOpenAI:
		choice := result.Get("choices.0")
		message := choice.Get("message")
		finish := choice.Get("finish_reason").Str
		if message.Get("role").Str == "assistant" && (finish == constant.FinishReasonStop || finish == constant.FinishReasonLength) {
			// A short test can use its entire budget on hidden reasoning.
			if finish == constant.FinishReasonLength && validChannelTestOutput(info.PerformanceOutputTokens) {
				return true
			}
			if strings.TrimSpace(message.Get("reasoning").Str) != "" {
				return true
			}
		}
		return message.Get("content").Str != "" || message.Get("content.0.text").Str != "" ||
			message.Get("reasoning_content").Str != "" || message.Get("tool_calls.0.function.name").Str != ""
	case types.RelayFormatClaude:
		block := result.Get("content.0")
		return result.Get("type").Str == "message" && (block.Get("text").Str != "" ||
			block.Get("thinking").Str != "" || block.Get("type").Str == "tool_use" && block.Get("name").Str != "")
	case types.RelayFormatGemini:
		part := result.Get("candidates.0.content.parts.0")
		return part.Get("text").Str != "" || part.Get("functionCall.name").Str != "" || part.Get("inlineData.data").Str != ""
	case types.RelayFormatOpenAIResponses:
		return (result.Get("status").Str == "completed" || info.PerformanceOutcome.Response == relaycommon.ResponseOutcomeIncomplete) &&
			result.Get("output.0.type").Str != ""
	case types.RelayFormatOpenAIResponsesCompaction:
		return result.Get("object").Str == "response.compaction" && result.Get("output.0.type").Str != ""
	case types.RelayFormatEmbedding:
		embedding := result.Get("data.0.embedding")
		return embedding.Str != "" || embedding.IsArray() && embedding.Get("0").Type == ojson.Number
	case types.RelayFormatRerank:
		item := result.Get("results.0")
		return item.Get("index").Type == ojson.Number && item.Get("relevance_score").Type == ojson.Number
	case types.RelayFormatOpenAIImage:
		data := result.Get("data")
		if data.IsArray() {
			data = data.Get("0")
		}
		return data.Get("url").Str != "" || data.Get("b64_json").Str != ""
	default:
		return false
	}
}

func shouldUseStreamForAutomaticChannelTest(channel *model.Channel) bool {
	return channel != nil && channel.Type == constant.ChannelTypeCodex
}

func detectErrorMessageFromJSONBytes(jsonBytes []byte) string {
	if len(jsonBytes) == 0 {
		return ""
	}
	if jsonBytes[0] != '{' && jsonBytes[0] != '[' {
		return ""
	}
	errVal := ojson.GetBytes(jsonBytes, "error")
	if !errVal.Exists() || errVal.Type == ojson.Null {
		return ""
	}

	message := ojson.GetBytes(jsonBytes, "error.message").String()
	if message == "" {
		message = ojson.GetBytes(jsonBytes, "error.error.message").String()
	}
	if message == "" && errVal.Type == ojson.String {
		message = errVal.String()
	}
	if message == "" {
		message = errVal.Raw
	}
	message = strings.TrimSpace(message)
	if message == "" {
		return "upstream returned error payload"
	}
	return message
}

func buildTestRequest(model string, endpointType string, channel *model.Channel, isStream bool) dto.Request {
	testResponsesInput := json.RawMessage(`[{"role":"user","content":"hi"}]`)

	// With no endpoint type chosen, the test carries the request of the
	// endpoint it is sent to. A chat test keeps the model-specific chat request
	// below.
	if endpointType == "" {
		if endpoint := defaultTestEndpoint(channel.Type, model); endpoint != constant.EndpointTypeOpenAI {
			endpointType = string(endpoint)
		}
	}

	// Build the test request for the requested endpoint type.
	if endpointType != "" {
		switch constant.EndpointType(endpointType) {
		case constant.EndpointTypeEmbeddings:
			// Return an EmbeddingRequest.
			return &dto.EmbeddingRequest{
				Model: model,
				Input: []any{"hello world"},
			}
		case constant.EndpointTypeImageGeneration:
			imageRequest := &dto.ImageRequest{
				Model:  model,
				Prompt: "a cute cat",
				N:      lo.ToPtr(uint(1)),
				Size:   "1024x1024",
			}
			// Seedream models accept different sizes, and 1024x1024 is below
			// the minimum of Seedream 4.5 and 5.0-lite, so a VolcEngine test
			// leaves each model its default size.
			if channel.Type == constant.ChannelTypeVolcEngine {
				imageRequest.Size = ""
			}
			return imageRequest
		case constant.EndpointTypeJinaRerank:
			// Return a RerankRequest.
			return &dto.RerankRequest{
				Model:     model,
				Query:     "What is Deep Learning?",
				Documents: []any{"Deep Learning is a subset of machine learning.", "Machine learning is a field of artificial intelligence."},
				TopN:      lo.ToPtr(2),
			}
		case constant.EndpointTypeOpenAIResponse:
			// Return an OpenAIResponsesRequest.
			return &dto.OpenAIResponsesRequest{
				Model:  model,
				Input:  json.RawMessage(`[{"role":"user","content":"hi"}]`),
				Stream: lo.ToPtr(isStream),
			}
		case constant.EndpointTypeOpenAIResponseCompact:
			// Return an OpenAIResponsesCompactionRequest.
			return &dto.OpenAIResponsesCompactionRequest{
				Model: model,
				Input: testResponsesInput,
			}
		case constant.EndpointTypeAnthropic:
			return &dto.ClaudeRequest{
				Model:     model,
				Stream:    lo.ToPtr(isStream),
				MaxTokens: lo.ToPtr(uint(16)),
				Messages: []dto.ClaudeMessage{
					{
						Role:    "user",
						Content: "hi",
					},
				},
			}
		case constant.EndpointTypeGemini:
			return &dto.GeminiChatRequest{
				Contents: []dto.GeminiChatContent{
					{
						Role:  "user",
						Parts: []dto.GeminiPart{{Text: "hi"}},
					},
				},
				GenerationConfig: dto.GeminiChatGenerationConfig{
					MaxOutputTokens: lo.ToPtr(uint(3000)),
				},
			}
		case constant.EndpointTypeOpenAI:
			req := &dto.GeneralOpenAIRequest{
				Model:  model,
				Stream: lo.ToPtr(isStream),
				Messages: []dto.Message{
					{
						Role:    "user",
						Content: "hi",
					},
				},
				MaxTokens: lo.ToPtr(uint(16)),
			}
			if isStream {
				req.StreamOptions = &dto.StreamOptions{IncludeUsage: true}
			}
			return req
		}
	}

	// Use GeneralOpenAIRequest for chat completions.
	testRequest := &dto.GeneralOpenAIRequest{
		Model:  model,
		Stream: lo.ToPtr(isStream),
		Messages: []dto.Message{
			{
				Role:    "user",
				Content: "hi",
			},
		},
	}
	if isStream {
		testRequest.StreamOptions = &dto.StreamOptions{IncludeUsage: true}
	}

	if dto.IsOpenAIReasoningOModel(model) {
		testRequest.MaxCompletionTokens = lo.ToPtr(uint(16))
	} else if strings.Contains(model, "thinking") {
		if !strings.Contains(model, "claude") {
			testRequest.MaxTokens = lo.ToPtr(uint(50))
		}
	} else if strings.Contains(model, "gemini") {
		testRequest.MaxTokens = lo.ToPtr(uint(3000))
	} else {
		testRequest.MaxTokens = lo.ToPtr(uint(16))
	}

	return testRequest
}

// Keep the original error for automatic channel policies. The manual test
// only needs a safe diagnostic code when the provider confirms overload.
func manualChannelTestFailure(result testResult) gin.H {
	resp := gin.H{"success": false, "message": result.localErr.Error(), "time": 0.0}
	err := result.newAPIError
	if err == nil {
		return resp
	}
	resp["error_code"] = err.GetErrorCode()
	if err.StatusCode != http.StatusServiceUnavailable && err.StatusCode != 529 {
		return resp
	}
	upstream, _ := err.RelayError.(types.OpenAIError)
	for _, marker := range []string{string(err.GetErrorCode()), upstream.Type} {
		if marker != "server_is_overloaded" && marker != "overloaded_error" {
			continue
		}
		// An unrelated provider code must not trigger a local action such
		// as editing model prices. Keep the legacy fallback for a missing code.
		if err.GetErrorCode() != "unknown_error" {
			resp["error_code"] = types.ErrorCode(marker)
		}
		message := common.NewMessage("The model service is overloaded (HTTP {{status}}). Try again shortly.", map[string]any{"status": err.StatusCode})
		maps.Copy(resp, message.Fields())
		resp["message"] = message.Error()
		resp["data"] = gin.H{"error": fmt.Sprintf("HTTP %d · %s", err.StatusCode, marker)}
		break
	}
	return resp
}

func TestChannel(c *gin.Context) {
	channelId, err := strconv.Atoi(c.Param("id"))
	if err != nil {
		common.ApiError(c, err)
		return
	}
	channel, err := model.CacheGetChannel(channelId)
	if err != nil {
		channel, err = model.GetChannelById(channelId, true)
		if err != nil {
			common.ApiError(c, err)
			return
		}
	}
	//defer func() {
	//	if channel.ChannelInfo.IsMultiKey {
	//		go func() { _ = channel.SaveChannelInfo() }()
	//	}
	//}()
	testModel := c.Query("model")
	endpointType := c.Query("endpoint_type")
	isStream, _ := strconv.ParseBool(c.Query("stream"))
	testUserID, err := resolveChannelTestUserID(c)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	tik := time.Now()
	requestCtx := context.Background()
	if c.Request != nil {
		requestCtx = c.Request.Context()
	}
	result := testChannel(requestCtx, channel, testUserID, testModel, endpointType, isStream)
	if result.localErr != nil || result.newAPIError != nil {
		testErr := result.localErr
		if testErr == nil {
			testErr = result.newAPIError
		}
		common.SysError(common.LogText("channel #%d test with model %s failed: %s", channel.Id, testModel, testErr.Error()))
	}
	if result.localErr != nil {
		c.JSON(http.StatusOK, manualChannelTestFailure(result))
		return
	}
	milliseconds := (time.Since(tik) - result.metricWriteTime).Milliseconds()
	go channel.UpdateResponseTime(milliseconds)
	consumedTime := float64(milliseconds) / 1000.0
	if result.newAPIError != nil {
		c.JSON(http.StatusOK, gin.H{
			"success":    false,
			"message":    result.newAPIError.Error(),
			"time":       consumedTime,
			"error_code": result.newAPIError.GetErrorCode(),
		})
		return
	}
	if result.chatFailed {
		common.ApiErrorStatus(c, http.StatusOK, common.NewMessage("Upstream request failed"), gin.H{"time": consumedTime})
		return
	}
	c.JSON(http.StatusOK, gin.H{
		"success": true,
		"message": "",
		"time":    consumedTime,
	})
}

// channelTestSummary records the outcome of one channel test cycle so the
// system task can persist a per-run result for history.
type channelTestSummary struct {
	Tested    int `json:"tested"`
	Succeeded int `json:"succeeded"`
	Failed    int `json:"failed"`
	Disabled  int `json:"disabled"`
	Enabled   int `json:"enabled"`
}

func testChannelForHealthCheck(ctx context.Context, channel *model.Channel, testUserID int, allowDisable bool, disableThreshold int64) channelTestSummary {
	summary := channelTestSummary{}
	isChannelEnabled := channel.Status == common.ChannelStatusEnabled
	tik := time.Now()
	result := testChannel(ctx, channel, testUserID, "", "", shouldUseStreamForAutomaticChannelTest(channel))
	milliseconds := (time.Since(tik) - result.metricWriteTime).Milliseconds()
	if ctx.Err() != nil {
		return summary
	}

	summary.Tested++

	shouldBanChannel := false
	newAPIError := result.newAPIError
	if newAPIError != nil {
		shouldBanChannel = service.ShouldDisableChannel(nil, result.newAPIError)
	}

	if model.CurrentChannelRoutingPolicy().AutoDisable && !shouldBanChannel {
		if milliseconds > disableThreshold {
			// The reason is stored with the channel and sent in the disable
			// notice; no request states a language here.
			err := errors.New(i18n.Translate("", i18n.MsgChannelResponseTimeExceeded, map[string]any{
				"Seconds":   fmt.Sprintf("%.2f", float64(milliseconds)/1000.0),
				"Threshold": fmt.Sprintf("%.2f", float64(disableThreshold)/1000.0),
			}))
			newAPIError = types.NewOpenAIError(err, types.ErrorCodeChannelResponseTimeExceeded, http.StatusRequestTimeout)
			shouldBanChannel = true
		}
	}

	if newAPIError == nil {
		summary.Succeeded++
	} else {
		summary.Failed++
	}

	if allowDisable && isChannelEnabled && shouldBanChannel && channel.GetAutoBan() {
		processChannelError(result.context, *types.NewChannelError(channel.Id, channel.Type, channel.Name, channel.ChannelInfo.IsMultiKey, common.GetContextKeyString(result.context, constant.ContextKeyChannelKey), channel.GetAutoBan()), newAPIError, nil)
		summary.Disabled++
	}

	if result.localErr == nil && !isChannelEnabled && service.ShouldEnableChannel(newAPIError, channel.Status) {
		service.EnableChannel(channel.Id, common.GetContextKeyString(result.context, constant.ContextKeyChannelKey), channel.Name)
		summary.Enabled++
	}

	channel.UpdateResponseTime(milliseconds)
	return summary
}

// runChannelTestWorkers executes independent channel tests with bounded
// concurrency. Results and progress are reduced by the caller goroutine, so
// summary counts and the progress reporter remain serialized.
func runChannelTestWorkers(
	ctx context.Context,
	channels []*model.Channel,
	concurrency int,
	run func(context.Context, *model.Channel) channelTestSummary,
	report func(processed, total int),
) channelTestSummary {
	if ctx == nil {
		ctx = context.Background()
	}
	total := len(channels)
	if report != nil {
		report(0, total)
	}
	if total == 0 {
		return channelTestSummary{}
	}

	workerCount := min(operation_setting.NormalizeChannelTestConcurrency(concurrency), total)
	jobs := make(chan *model.Channel)
	results := make(chan channelTestSummary)

	var workers sync.WaitGroup
	workers.Add(workerCount)
	for range workerCount {
		go func() {
			defer workers.Done()
			for {
				select {
				case <-ctx.Done():
					return
				case channel, ok := <-jobs:
					if !ok {
						return
					}
					if ctx.Err() != nil {
						return
					}

					result := channelTestSummary{}
					if channel != nil && channel.Status != common.ChannelStatusManuallyDisabled {
						func() {
							// A test runs a channel's adaptor on whatever the upstream
							// returns. Outside a request nothing else recovers its panic,
							// which would stop the whole process.
							defer func() {
								if recovered := recover(); recovered != nil {
									common.SysError(common.LogText("channel #%d test panicked: %v", channel.Id, recovered))
									result = channelTestSummary{Tested: 1, Failed: 1}
								}
							}()
							result = run(ctx, channel)
						}()
					}

					results <- result

					if common.RequestInterval > 0 {
						select {
						case <-ctx.Done():
							return
						case <-time.After(common.RequestInterval):
						}
					}
				}
			}
		}()
	}

	go func() {
		defer close(jobs)
		for _, channel := range channels {
			select {
			case <-ctx.Done():
				return
			case jobs <- channel:
			}
		}
	}()

	go func() {
		workers.Wait()
		close(results)
	}()

	summary := channelTestSummary{}
	processed := 0
	for result := range results {
		summary.Tested += result.Tested
		summary.Succeeded += result.Succeeded
		summary.Failed += result.Failed
		summary.Disabled += result.Disabled
		summary.Enabled += result.Enabled
		processed++
		if report != nil && ctx.Err() == nil {
			report(processed, total)
		}
	}
	return summary
}

// performChannelTests runs channel health checks with the configured bounded
// concurrency and honors cancellation when a system-task runner loses its
// lease.
func performChannelTests(ctx context.Context, channels []*model.Channel, testUserID int, allowDisable bool, concurrency int, report func(processed, total int)) channelTestSummary {
	if ctx == nil {
		ctx = context.Background()
	}
	common.OptionMapRWMutex.RLock()
	disableThreshold := int64(common.ChannelDisableThreshold * 1000)
	common.OptionMapRWMutex.RUnlock()
	if disableThreshold == 0 {
		disableThreshold = 10000000 // an impossible value
	}
	return runChannelTestWorkers(
		ctx,
		channels,
		concurrency,
		func(ctx context.Context, channel *model.Channel) channelTestSummary {
			return testChannelForHealthCheck(ctx, channel, testUserID, allowDisable, disableThreshold)
		},
		report,
	)
}

// runChannelTestTask runs one synchronous channel test cycle for the system task
// runner (both the scheduled job and the manual "test all channels" trigger go
// through here). It honors ctx cancellation so a runner that loses its lease
// stops promptly. mode selects the channel set: an empty mode falls back to the
// configured monitor ChannelTestMode (scheduled behavior), while a manual
// trigger passes ChannelTestModeScheduledAll to test every channel. When notify
// is set, the administrators who receive channel notices are notified on
// completion. Cross-instance execution is guarded by the system task per-type
// lock, so no process-local guard is needed.
func runChannelTestTask(ctx context.Context, mode string, notify bool, report func(processed, total int)) (channelTestSummary, error) {
	testUserID, err := resolveChannelTestUserID(nil)
	if err != nil {
		return channelTestSummary{}, err
	}
	channels, err := model.GetAllChannels(0, 0, true, false)
	if err != nil {
		return channelTestSummary{}, err
	}
	monitor := operation_setting.GetMonitorSetting()
	if strings.TrimSpace(mode) == "" {
		mode = monitor.ChannelTestMode
	}
	selected := selectChannelsForAutomaticTest(channels, mode)
	allowDisable := mode != operation_setting.ChannelTestModePassiveRecovery
	summary := performChannelTests(ctx, selected, testUserID, allowDisable, monitor.ChannelTestConcurrency, report)
	if notify && (ctx == nil || ctx.Err() == nil) {
		service.NotifyChannelWatchers(dto.NotifyTypeChannelTest, func(lang string) (string, string) {
			return i18n.Translate(lang, i18n.MsgChannelTestCompletedSubject), i18n.Translate(lang, i18n.MsgChannelTestCompletedContent)
		})
	}
	return summary, nil
}

func selectChannelsForAutomaticTest(channels []*model.Channel, mode string) []*model.Channel {
	selected := make([]*model.Channel, 0, len(channels))
	for _, channel := range channels {
		if channel.Status == common.ChannelStatusManuallyDisabled {
			continue
		}
		if mode == operation_setting.ChannelTestModeAutoBanOnly && !channel.GetAutoBan() {
			continue
		}
		if mode == operation_setting.ChannelTestModePassiveRecovery && channel.Status != common.ChannelStatusAutoDisabled {
			continue
		}
		selected = append(selected, channel)
	}
	return selected
}

// TestAllChannels enqueues a channel_test system task instead of running the
// test loop inline. If any channel_test task is already active, the manual run is
// rejected so the caller does not mistake a scheduled run for this manual one.
func TestAllChannels(c *gin.Context) {
	task, created, err := service.EnqueueSystemTask(model.SystemTaskTypeChannelTest, channelTestTaskPayload{
		Mode:   operation_setting.ChannelTestModeScheduledAll,
		Notify: true,
	})
	if err != nil {
		common.ApiError(c, err)
		return
	}
	if !created {
		msg := common.NewMessage("A channel test task is already running or queued. Cannot start this manual task")
		common.ApiErrorStatus(c, http.StatusConflict, msg, gin.H{"data": gin.H{
			"task_id": task.TaskID,
			"status":  task.Status,
			"type":    task.Type,
		}})
		return
	}
	c.JSON(http.StatusOK, gin.H{
		"success": true,
		"message": "",
		"data": gin.H{
			"task_id": task.TaskID,
			"status":  task.Status,
		},
	})
}

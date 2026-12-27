package model_setting

import (
	"errors"

	"github.com/SuperMind/supermind/common"
)

// Go's JSON decoder silently converts null to a scalar zero value. A field
// can be omitted from a policy, but if supplied it must have its declared type.
type modelJSONValue[T any] struct{}

func (*modelJSONValue[T]) UnmarshalJSON(data []byte) error {
	var value *T
	if err := common.Unmarshal(data, &value); err != nil {
		return err
	}
	if value == nil {
		return errors.New("null model setting value")
	}
	return nil
}

type modelJSONMap[T any] = map[string]modelJSONValue[T]
type modelJSONList[T any] = []modelJSONValue[T]

// ValidateModelJSONOption checks newly submitted settings. Previously stored
// configurations continue to use the runtime decoder's existing fallbacks.
func ValidateModelJSONOption(key, value string) error {
	var target any
	switch key {
	case "global.thinking_model_blacklist", "gemini.supported_imagine_models":
		target = new(modelJSONList[string])
	case "global.chat_completions_to_responses_policy":
		target = &struct {
			Enabled       modelJSONValue[bool]                  `json:"enabled"`
			AllChannels   modelJSONValue[bool]                  `json:"all_channels"`
			ChannelIDs    modelJSONValue[modelJSONList[int]]    `json:"channel_ids"`
			ChannelTypes  modelJSONValue[modelJSONList[int]]    `json:"channel_types"`
			ModelPatterns modelJSONValue[modelJSONList[string]] `json:"model_patterns"`
		}{}
	case "gemini.version_settings":
		target = new(modelJSONMap[string])
	case "gemini.safety_settings":
		return ValidateGeminiSafetySettings(value)
	case "claude.default_max_tokens":
		return ValidateClaudeDefaultMaxTokens(value)
	case "claude.model_headers_settings":
		target = new(modelJSONMap[modelJSONMap[modelJSONList[string]]])
	default:
		return nil
	}
	if common.GetJsonType(common.RawMessage(value)) == "null" || common.UnmarshalJsonStr(value, target) != nil {
		return common.NewMessage("Invalid value for setting {{key}}", map[string]any{"key": key})
	}
	return nil
}

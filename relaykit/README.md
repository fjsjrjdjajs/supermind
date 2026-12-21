# RelayKit

Модуль Go преобразует запросы, ответы и потоковые события между OpenAI Chat Completions, OpenAI Responses, Anthropic Messages и Gemini `generateContent`. Путь модуля — `github.com/SuperMind/supermind/relaykit`. Его можно встроить в собственный шлюз. RelayKit отвечает за типы и преобразования данных. HTTP, SSE, выбор канала, авторизацию и биллинг обслуживает вызывающая программа. Зависимости и версии перечислены в [go.mod](go.mod).

## Поддерживаемые преобразования

| Из / в | OpenAI Chat | OpenAI Responses | Claude Messages | Gemini |
|---|---:|---:|---:|---:|
| OpenAI Chat | | `good` | `fair` | `fair` |
| OpenAI Responses | `good` | | `fair` | `fair` |
| Claude Messages | `fair` | `fair` | | `discouraged` |
| Gemini | `fair` | `fair` | `discouraged` | |

Оценка относится к запросам, обычным и потоковым ответам. При `good` большинство полей имеет прямой аналог. При `fair` основное содержимое сохраняется, а диагностика указывает на потери специфичных полей. Запросы и ответы Gemini → Responses, ответы Claude → Responses и Responses → Gemini проходят через OpenAI Chat. В обоих направлениях между Claude и Gemini нужны два шага через Chat, поэтому вероятность потерь выше (`discouraged`). Фактический маршрут доступен в `Steps`, оценка — в `Quality`.

### Маршрут

`ConvertRequest` и `ConvertResponse` определяют исходный формат по конкретному типу DTO. Для `NewResponseStreamState` указывают оба формата. Подбирается прямое или составное преобразование. Для явного маршрута используйте `ConvertRequestVia`, для выбора по идентификатору — `ConvertRequestByID`, `ConvertResponseByID` или `NewResponseStreamStateByID`.

### Инструменты и рассуждения

Во всех четырёх протоколах преобразуются определения, вызовы и результаты функций. Пользовательские инструменты Responses и инструменты с пространствами имён для Chat, Claude и Gemini передаются как обычные функции. Исходное представление восстанавливается по `convmeta.ResponsesToolState`. Для встроенного веб-поиска используются `web_search_options` в Chat и собственные определения поиска в Responses, Claude и Gemini. Способ передачи можно заменить для конкретного провайдера через `Options.WebSearch`. Непредставимые части встроенных инструментов отражаются в диагностике.

`dto.ReasoningConversionState` сохраняет интенсивность рассуждений, бюджет и признак возврата рассуждений на всех шагах маршрута. Модуль согласует бюджет и `max_tokens` с ограничениями Claude и приводит `thinkingConfig` к виду, подходящему модели Gemini. Изменения отмечаются, например, кодами `claude_max_tokens_raised` и `claude_budget_adjusted`.

### Учёт расхода и потоки

`dto.Usage` содержит входные, выходные и прочитанные из кеша токены. Для Claude запись кеша разделяется по сроку хранения (5 минут и 1 час). `Usage.BillingUsage` содержит исходную статистику и протокол для расчёта по правилам провайдера. `ResponseStreamState` собирает статистику и части вызовов инструментов из событий одного потока. При объединении статистики `dto.MergeUsageNonZero` обновляет обычные счётчики ненулевыми входящими значениями.

В конце каждого потока вызывайте `FinalizeStreamResponse`, чтобы отправить последние события и статистику. Если провайдер оборвал поток для целевого протокола Responses, `FailResponsesStream` формирует события ошибки. Для поля `sequence_number` включите `ResponseStreamOptions.EmitSequenceNumber`.

### Интеграция со шлюзом

Кодек по умолчанию использует `encoding/json`. При запуске можно установить собственный через `kitutil.SetCodec`; он используется и методами DTO `MarshalJSON` и `UnmarshalJSON`. Для перенаправления сообщений о неожиданных структурах данных из stderr в журнал приложения служат `kitutil.SetLogging` и `kitutil.SetSystemErrorLogging`.

## Установка

Минимальная версия языка — Go 1.25.1. Рекомендуемая версия инструментария указана в `go.mod`. Для выпуска подмодуля используйте тег `relaykit/vX.Y.Z`.

```bash
go get github.com/SuperMind/supermind/relaykit@latest
```

| Пакет | Содержимое |
|---|---|
| `relaykit/dto` | Типы запросов, ответов, событий и расхода, общие настройки каналов, цен и пользователей |
| `relaykit/types` | Форматы протоколов, ошибки, диагностика и источники файлов |
| `relaykit/relayconvert` | Преобразования запросов, ответов и потоков |
| `relaykit/relayconvert/convmeta` | Интерфейс контекста `Meta`, реализация `Values` и настройки `Options` |
| `relaykit/relayconvert/reasoning` | Разбор, объединение и формирование параметров рассуждения, в том числе из суффиксов моделей |
| `relaykit/relayconvert/kitutil` | Кодек JSON и подключение журналирования |
| `relaykit/reasonmap` | Соответствия причин завершения между Claude и OpenAI |

## Пример запроса

Преобразование из Chat Completions в Claude Messages:

```go
package main

import (
	"context"
	"fmt"

	"github.com/SuperMind/supermind/relaykit/dto"
	"github.com/SuperMind/supermind/relaykit/relayconvert"
	"github.com/SuperMind/supermind/relaykit/relayconvert/convmeta"
	"github.com/SuperMind/supermind/relaykit/types"
)

func main() {
	maxTokens := uint(1024)
	request := &dto.GeneralOpenAIRequest{
		Model: "claude-sonnet-4-5",
		Messages: []dto.Message{
			{Role: "user", Content: "Привет!"},
		},
		MaxTokens: &maxTokens,
	}

	meta := &convmeta.Values{
		OriginModelName:     "client-model",
		UpstreamModelName:   request.Model,
		ChannelMetaAttached: true,
	}

	result, err := relayconvert.ConvertRequest(
		context.Background(),
		meta,
		types.RelayFormatClaude,
		request,
	)
	if err != nil {
		panic(err)
	}

	claudeRequest, ok := result.Value.(*dto.ClaudeRequest)
	if !ok {
		panic(fmt.Sprintf("неожиданный тип результата %T", result.Value))
	}

	fmt.Printf("model=%s messages=%d\n", claudeRequest.Model, len(claudeRequest.Messages))
}
```

`ConvertRequest` отклоняет `nil`, необработанный JSON, `map[string]any` и прочие неподдерживаемые типы.

### Обычный ответ

Целевой формат указывается так же, как при преобразовании запроса:

```go
result, err := relayconvert.ConvertResponse(
	ctx,
	meta,
	types.RelayFormatOpenAI,
	claudeResponse,
)
if err != nil {
	return err
}

openAIResponse := result.Value.(*dto.OpenAITextResponse)
usage := result.Usage
```

| Формат | Обычный ответ | Событие потока |
|---|---|---|
| OpenAI Chat | `dto.OpenAITextResponse` | `dto.ChatCompletionsStreamResponse` |
| OpenAI Responses | `dto.OpenAIResponsesResponse` | `dto.ResponsesStreamResponse` |
| Claude Messages | `dto.ClaudeResponse` | `dto.ClaudeResponse` |
| Gemini | `dto.GeminiChatResponse` | `dto.GeminiChatResponse` |

### Потоковый ответ

Шлюз декодирует каждое SSE-событие провайдера в соответствующий DTO, передаёт его в конвертер, кодирует и отправляет клиенту результаты. Некоторые преобразования возвращают завершающее событие только при финализации.

```go
state, err := relayconvert.NewResponseStreamState(
	types.RelayFormatOpenAI,
	types.RelayFormatOpenAIResponses,
	relayconvert.ResponseStreamOptions{
		ID:                 "resp_123",
		Model:              "gpt-4.1",
		IncludeUsage:       true,
		EmitSequenceNumber: true,
	},
)
if err != nil {
	return err
}

for _, chunk := range upstreamChunks {
	results, err := relayconvert.ConvertStreamResponseChunk(ctx, meta, state, chunk)
	if err != nil {
		return err
	}
	for _, result := range results {
		emit(result.Value)
	}
}

finalResults, err := relayconvert.FinalizeStreamResponse(ctx, meta, state)
if err != nil {
	return err
}
for _, result := range finalResults {
	emit(result.Value)
}

usage := state.Usage()
diagnostics := state.Diagnostics()
```

## Контекст преобразования

Для простых преобразований обычно допустим `nil` вместо `convmeta.Meta`. Для передачи имён моделей, настроек рассуждений, описаний инструментов и состояния потока используйте `convmeta.Values` или реализуйте интерфейс самостоятельно. Каждый метод собственной реализации с получателем-указателем должен возвращать нулевое значение при вызове с пустым указателем.

```go
meta := &convmeta.Values{
	Options: &convmeta.Options{
		Claude: convmeta.ClaudeOptions{
			DefaultMaxTokens: func(model string) int {
				return 4096
			},
		},
		Gemini: convmeta.GeminiOptions{
			ThinkingAdapterEnabled: true,
		},
	},
}
```

| Параметр `convmeta.Options` | Назначение |
|---|---|
| `Claude.DefaultMaxTokens` | Возвращает обязательный для Claude лимит, если его нет во входных данных. При отсутствии обоих источников возвращается ошибка |
| `Claude.ThinkingAdapterEnabled`, `Gemini.ThinkingAdapterEnabled` | Включают обработку суффиксов моделей |
| `Claude.ThinkingAdapterBudgetTokensPercentage`, `Gemini.ThinkingAdapterBudgetTokensPercentage` | Задают бюджет рассуждений как долю лимита вывода при обработке суффикса. Например, `0.8` соответствует 80% от `max_tokens` у Claude или от `maxOutputTokens` у Gemini |
| `Claude.WebSearchToolVersion` | Версия инструмента поиска Claude, по умолчанию `web_search_20250305` |
| `Gemini.FunctionCallThoughtSignatureEnabled` | Добавляет `thoughtSignature` к частям с вызовами функций |
| `Gemini.SupportsImagine` | Проверяет поддержку генерации изображений для выбора модальностей ответа |
| `Gemini.SafetySetting` | Задаёт порог `safetySettings` по категориям |
| `ToolLossPolicy` | Определяет обработку потерь при преобразовании инструментов |
| `OpenRouterDialect` | Разрешает дополнительные выходные поля OpenRouter |
| `WebSearch` | Переопределяет представление встроенного поиска для провайдера |
| `PreserveThinkingSuffix`, `PreserveEffortTail` | Определяют, для каких моделей сохранить исходные суффиксы |

До преобразования укажите в `Model` имя модели провайдера. Для суффиксов `-thinking`, `-nothinking`, `-thinking-<budget>` и `-high` вызовите `reasoning.ParseClaudeModelSuffix` или `reasoning.ParseGeminiModelSuffix`, передав `ThinkingAdapterEnabled` как `allowSuffixAlias`. Преобразуйте полученный `Intent` через `reasoning.StateFromIntent`, запишите в `Values.ReasoningConversion`, а имя без суффикса — в запрос. При отключённой обработке суффиксов сохраняется исходное имя, параметры берутся из полей запроса.

## Диагностика

Каждая запись в `Diagnostics` содержит код, путь поля, описание, серьёзность, исходный и целевой форматы. `warning` означает различие представлений, `error` — изменение содержимого или поведения инструмента. Примеры кодов: `hosted_web_search_omitted`, `trailing_assistant_omitted`, `unsupported_media_type`.

- `allow` (по умолчанию) завершает преобразование и сообщает обо всех потерях.
- `safe` возвращает `*types.ConversionLossError`, если в запросе есть диагностика уровня `error`.
- `strict` возвращает ошибку для любой диагностики запроса.

При обработке ответов все три режима возвращают результат и диагностику. В потоке `state.Diagnostics()` включает записи даже для частей, которые не породили выходного события.

## Изображения и файлы

Для загрузки URL или декодирования data URL при преобразовании блоков изображения или файла зарегистрируйте функции шлюза при запуске:

```go
relayconvert.SetMediaResolver(relayconvert.MediaResolver{
	GetBase64Data:        getBase64Data,
	DecodeBase64FileData: decodeBase64FileData,
})
```

Сигнатуры определены в `relayconvert.MediaResolver`. Сетевые запросы выполняет вызывающая программа. Если нужен обработчик, а функции не установлены, преобразование завершится ошибкой.

## Результаты

`relayconvert.RequestResult` и `relayconvert.ResponseResult` содержат преобразованный DTO (`Value`), форматы (`From`, `To`), идентификатор конвертера (`Converter`), оценку (`Quality`), шаги (`Steps`) и диагностику (`Diagnostics`). У ответов также есть нормализованная статистика `Usage` и признак потокового преобразования `Stream`.

## Разработка

В каталоге `relaykit/` проверяйте модуль независимо от рабочего пространства репозитория:

```bash
GOWORK=off go build ./...
GOWORK=off go test ./...
```

Эталонные тесты охватывают матрицу преобразований. Проверив, что изменение протокольного вывода ожидаемо, обновите соответствующие эталоны:

```bash
GOWORK=off go test ./relayconvert -run TestGolden -update
```

При обновлении выпуска `v0.x` проверяйте описание изменений и сериализованный вывод: публичные API и DTO могут меняться между минорными выпусками. Проверяйте сквозными тестами вызовы инструментов, мультимодальные данные, рассуждения и потоки, которые использует ваше приложение.

[Правовая информация](../README.md#правовая-информация)

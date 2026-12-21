export type JSONValue = null | boolean | number | string | readonly JSONValue[] | {readonly [key: string]: JSONValue};
/** json-clone@1, submit-sse-delta@1 и duration-auto@1 принимаются для совместимости со старыми хостами. Новым плагинам они не нужны. */
export type HostCapability = "json-clone@1" | "submit-sse-delta@1" | "json-order@1" | "duration-auto@1";
/** Драйвер может обращаться к API провайдера или к другому шлюзу SuperMind с тем же плагином. */
export type UpstreamKind = "vendor" | "supermind";
/** Хост добавляет это поле в контекст каждого обработчика драйвера. При "supermind" драйвер использует собственный префикс маршрута, а хост уже установил учётные данные Bearer. */
export interface UpstreamContext {kind: UpstreamKind}
export type MutableJSON<T> = T extends readonly (infer Item)[] ? MutableJSON<Item>[] : T extends object ? {-readonly [Key in keyof T]: MutableJSON<T[Key]>} : T;
export interface HostUtils {
  hasCapability(name: string): boolean;
  /** Независимые объекты и массивы JavaScript. До 1 МиБ кодированного JSON, 32 уровней вложенности и 32 768 узлов. */
  json: {clone<T extends JSONValue>(value: T): MutableJSON<T>};
  unixNow(): number;
  uuid(): string;
  /** Строка передаётся как байты UTF-8, буфер или представление — как содержащиеся в нём байты. До 64 МиБ на аргумент. По умолчанию используется hex, при bytes возвращается ArrayBuffer. */
  sha256(data: SigningInput, encoding?: DigestEncoding): string | ArrayBuffer;
  /** При двух строковых аргументах hmacSHA256(message, secret) возвращает результат в hex. Результат bytes можно использовать как ключ следующего вызова, как при формировании ключей AWS SigV4 и Tencent Cloud TC3. */
  hmacSHA256(message: SigningInput, key: SigningInput, encoding?: DigestEncoding): string | ArrayBuffer;
  /** RSASSA-PKCS1-v1_5 с SHA-256 (JWT RS256). Принимает блок PEM PRIVATE KEY или RSA PRIVATE KEY до 16 КиБ. Кодировка по умолчанию — base64url. */
  signRS256(data: SigningInput, privateKeyPem: string, encoding?: DigestEncoding): string | ArrayBuffer;
  jwtSignHS256(claims: Record<string, JSONValue>, secret: string): string;
  base64(value: string): string;
  base64URL(value: string): string;
  base64URLDecode(value: string): string;
  volcSignV4(request: {method: string; url: string; headers?: Record<string, string>; body?: string; accessKey: string; secretKey: string; region?: string; service?: string; timestamp?: number}): Record<string, string>;
  /** Синхронный запрос. Драйверу доступны хост базового URL канала и allowedHosts. Кроме login, refresh, revoke, exchangeKey и scheduled разрешено только чтение. В ingress, egress, reply и report доступны POST, allowedHosts и хосты полей конфигурации экземпляра типа url. До 4 запросов за вызов обработчика, 15 с на запрос, 30 с суммарно, 1 МиБ на тело. Перенаправление возвращается плагину. В обработчике этапа строковое значение JSON в body, равное ссылке текущего вызова "[media:N]", заменяется на data URL файла с потоковым чтением из запроса. До 8 ссылок и 32 МиБ файлов на тело. */
  fetch(request: FetchRequest): FetchResponse;
  /** Только supermind и этап outbound. Применяет к body правила переопределения параметров канала с условиями из ctx. Операция return_error возвращается как reject. На других хостах функция отсутствует или выбрасывает "utils.paramOverride is not available on this host". */
  paramOverride?(body: Readonly<Record<string, JSONValue>>, override: Readonly<Record<string, JSONValue>>): {body: Record<string, JSONValue>; headers?: {set?: Record<string, string>; remove?: string[]}} | {reject: {code: string; message: string}};
  /** Только для этапов обработки. Сначала файлы запроса в порядке следования в теле, затем файловые части формы. Хост не скачивает файлы, указанные лишь ссылкой. */
  attachments(): Attachment[];
  /** Только для этапов обработки. Для строки, не являющейся ссылкой текущего вызова, возвращает null. */
  media(ref: string): MediaInfo | null;
  /** Только для этапов обработки. Извлекает текст из текстового файла, PDF или DOCX один раз за запрос. На время чтения отсчёт времени обработчика приостанавливается. maxChars — от 1 до 131072 (по умолчанию) кодовых единиц UTF-16. Для строки, не являющейся ссылкой текущего вызова, возвращает null. */
  mediaText(ref: string, options?: {maxChars?: number}): {text: string; truncated: boolean} | {unchecked: MediaTextUnchecked} | null;
  /** Для обработчиков этапов, reply и report. Возвращает до 32 различных ключевых слов из поля конфигурации экземпляра field (формат "keywords"), найденных в text. Написание берётся из списка, порядок — по позиции конца совпадения. Регистр учитывается только при caseSensitive: true. */
  keywords(field: string, text: string, options?: {caseSensitive?: boolean}): string[];
}
/** Файл запроса. ref ("[media:N]") обозначает встроенный файл или файл формы, size — его размер после декодирования в байтах. У файла, указанного через ID, файловый или внешний URL, этих полей нет. Если в теле указан URL, он доступен в url. path — JSON Pointer в req.body либо имя поля файла формы. rewritable означает, что media.text может заменить текст файла в JSON. При неизвестном MIME-типе mime равно "". */
export interface Attachment {ref?: string; kind: AttachmentKind; mime: string; size?: number; filename?: string; url?: string; path: string; rewritable?: true}
export type AttachmentKind = "image" | "document" | "audio" | "video" | "other";
/** Для декодированного хостом изображения передаются width и height. */
export interface MediaInfo {kind: AttachmentKind; mime: string; size: number; filename?: string; width?: number; height?: number; rewritable?: true}
/** unsupported — тип без текста, например изображение. no_text — текст отсутствует, например в скане PDF. too_large — PDF или DOCX больше 10 МиБ либо чтение заняло более 3 с. unreadable — повреждённый, двоичный или зашифрованный файл. limit — исчерпан предел 524288 кодовых единиц UTF-16 текста вложений на запрос. busy — за 5 с не освободилось одно из двух мест для чтения PDF или DOCX. */
export type MediaTextUnchecked = "unsupported" | "no_text" | "too_large" | "unreadable" | "limit" | "busy";
/** Для поля формата "keywords" контекст ctx.config и функция validateConfig получают число уникальных непустых строк после обрезки пробелов и длину самой длинной в кодовых единицах UTF-16. Сам список остаётся у хоста. См. utils.keywords. */
export interface KeywordsSummary {count: number; longest: number}
/** POST и body доступны только в login, refresh, revoke, exchangeKey, scheduled, ingress, egress, reply и report. Эти обработчики всегда проверяют TLS. Предел body — 1 МиБ. */
export interface FetchRequest {url: string; method?: "GET" | "HEAD" | "POST"; headers?: Record<string, string>; body?: string; responseType?: "json" | "bytes"}
/** В headers первое значение каждого заголовка под его каноническим именем. В body — разобранный JSON, иначе текст, при HEAD — "". При responseType "bytes" тело возвращается как ArrayBuffer. */
export interface FetchResponse {status: number; headers: Record<string, string>; body: JSONValue | string | ArrayBuffer}
declare global {const utils: HostUtils;}
export type SigningInput = string | ArrayBuffer | ArrayBufferView;
/** hex в нижнем регистре, base64 с заполнением, base64url без заполнения или ArrayBuffer. */
export type DigestEncoding = "hex" | "base64" | "base64url" | "bytes";
export type FileReference = Readonly<{ref: string; field: string; filename: string; mimeType: string; size: number}>;
export type FilePlaceholder = Readonly<{__fileRef: string; encoding: "base64" | "dataUrl"; mimeType?: string; maxBytes?: number}>;
export type DecodedBody =
  | Readonly<{kind: "json"; value: JSONValue}>
  | Readonly<{kind: "form"; fields: Readonly<Record<string, readonly string[]>>}>
  | Readonly<{kind: "multipart"; fields: Readonly<Record<string, readonly string[]>>; files: readonly FileReference[]}>
  | Readonly<{kind: "none"}>;

/** requestHeaders содержит заголовки клиента как в DriverContext.requestHeaders. Старые шлюзы не передают их декодерам. */
export interface NativeDecodeContext {method: string; path: string; params: Readonly<Record<string, string>>; query: Readonly<Record<string, readonly string[]>>; requestHeaders: Readonly<Record<string, string>>; body: DecodedBody}
export interface ProtocolDecodeContext extends NativeDecodeContext {protocol: ProtocolName; operation: string; model: string; upstreamModel?: string; stream: boolean}
export type SubmitIntent = {kind: "submit"; model: string; action?: string; requestBody?: unknown; originTaskIds?: readonly string[]};
export type QueryIntent = {kind: "query"; taskIds: readonly string[]};
export type TaskIntent = SubmitIntent | QueryIntent;
export interface NativeRoute {method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE"; /** Собственный путь провайдера. Хост обслуживает его и под /{key}, кроме случаев, когда первый сегмент равен ключу или его начальному фрагменту. */ path: string; type: "submit" | "query" | "dynamic"; action?: string; /** На маршруте чтения — имя параметра пути с идентификатором задачи шлюза. Если путь не содержит такого параметра, используется одноимённый параметр строки запроса. По умолчанию "task_id". */ taskIdParam?: string; decode?: string; render: string; models?: readonly string[]; retainResult?: boolean}
export type ProtocolName = "openai_responses" | "openai_video" | "openai_image";
export type ResponsesMode = "stream" | "sync" | "background";
export type ProtocolClaim =
  | "openai_video"
  | "openai_image"
  | {name: "openai_responses"; supports: readonly ResponsesMode[]; models?: readonly string[]}
  | {name: "openai_video"; models?: readonly string[]}
  | {name: "openai_image"; models?: readonly string[]};
/** Один элемент массива `data` объекта OpenAI ImageResponse, возвращаемого protocols.openai_image.render. */
export type ImageResponseEntry = {url?: string; b64_json?: string; revised_prompt?: string};
export type LocalizedText = string | ({ en: string } & Record<string, string>);
export type UsageFieldSchema =
  | {type: "number"; unit: "count"; unitLabel?: LocalizedText; description?: LocalizedText}
  | {type: "number"; unit: "second" | "token" | "credit"; unitLabel?: never; description?: LocalizedText}
  | {type: "boolean"; unitLabel?: never; description?: LocalizedText}
  | {enum: readonly string[]; unitLabel?: never; description?: LocalizedText; enumLabels?: Readonly<Record<string, LocalizedText>>};
export type UsageExample = {label: string; facts: Readonly<Record<string, string | number | boolean>>};
export type UsageProfile = {models: readonly string[]; schema: Readonly<Record<string, UsageFieldSchema>>; examples?: readonly UsageExample[]};
/** Имена форматов тела запроса из types.RelayFormat библиотеки relaykit одинаковы на всех хостах. См. раздел «Названия протоколов» в v1.md. В apiVersion 1 можно добавлять имена, но нельзя переименовывать существующие. */
export type RelayFormat = "openai" | "openai_responses" | "openai_responses_compaction" | "claude" | "gemini" | "embedding" | "rerank" | "openai_image" | "openai_audio" | "openai_realtime" | "openai_alpha_search" | "deepseek_tools" | "task" | "mj_proxy";
/** Преобразователи маршрутов обозначаются идентификаторами, зарегистрированными в relaykit. Поддерживаемые incoming_path и протоколы провайдера приведены в разделе «Маршруты ретрансляции» справочника v1.md. */
export type RelayConverterName = "openai_chat_completions_to_anthropic_messages" | "openai_chat_completions_to_openai_responses" | "openai_chat_completions_to_gemini_generate_content" | "openai_responses_to_openai_chat_completions" | "openai_responses_to_gemini_generate_content" | "anthropic_messages_to_openai_chat_completions" | "claude_messages_to_openai_responses" | "gemini_generate_content_to_openai_chat_completions" | "gemini_generate_content_to_openai_responses" | "jina_rerank_to_sglang";
/** none (по умолчанию), имя преобразователя, "plugin" для функций преобразования плагина или "<converter>+plugin" для преобразования ими протокола провайдера указанного преобразователя. */
export type RelayConverter = "none" | RelayConverterName | "plugin" | `${RelayConverterName}+plugin`;
/** Один маршрут meta.relay. incoming_path — клиентский путь от / без строки запроса. Один сегмент может быть обозначен {model}. Путь :generateContent обслуживает и :streamGenerateContent. upstream_path — путь с одной начальной / относительно базового URL канала либо абсолютный HTTP(S) URL. {model} заменяется моделью провайдера. Путь может начинаться с {config.<name>} для поля meta.channelConfig формата url. Пустой адрес означает базовый URL канала. В models допустимы имена или префикс "re:" с выражением RE2. Маршрут с пустым списком охватывает остальные модели пути и указывается один раз последним. Без auth ключ отправляется как Authorization: Bearer. В value ключ обозначается {api_key}. pass_through_body_enabled разрешён только с none или jina_rerank_to_sglang. Для /v1/models и /v1/dashboard/billing/credit_grants допускается по одному маршруту без models, {model} и сквозной передачи. При "plugin" на /v1/models вызывается только convertResponse. Правила совпадают с маршрутом канала Advanced Custom в supermind. */
export interface RelayRoute {incoming_path: string; upstream_path: string; converter?: RelayConverter; models?: readonly string[]; auth?: {type: "none" | "header" | "query"; name?: string; value?: string}; pass_through_body_enabled?: boolean}
/** Поле конфигурации экземпляра в подмножестве JSON Schema. Обязателен title, вложенность до 4 уровней. unit, visibleWhen и форматы, кроме url и keywords, служат подсказками формы и не меняют проверки, значения по умолчанию и конфигурацию. Непустой url должен быть абсолютным HTTP(S) URL без учётных данных и фрагмента. Его хост доступен для utils.fetch в ingress, egress, reply и report. Форма скрывает секрет формата password. Для целого числа с обеими границами на расстоянии до 100 отображается ползунок. */
export interface ConfigField {type: "string" | "number" | "integer" | "boolean" | "array" | "object"; title: LocalizedText; description?: LocalizedText; /** Подсказка строкового поля, до 256 символов на локаль. */ placeholder?: LocalizedText; default?: JSONValue; examples?: readonly JSONValue[]; enum?: readonly (string | number)[]; enumTitles?: readonly LocalizedText[]; minimum?: number; maximum?: number; /** Для полей number и integer в байтах форма предлагает КБ/МБ на основе 1000, сохраняя значение в байтах. Для остальных единиц отображается суффикс. */ unit?: "byte" | "pixel" | "character" | "second"; minLength?: number; maxLength?: number; /** Регулярное выражение RE2. */ pattern?: string; /** Для строк — textarea, regex, url, password и keywords (последний только для свойства самой схемы). Для объектов — json. */ format?: "textarea" | "regex" | "url" | "password" | "keywords" | "json"; items?: ConfigField; minItems?: number; maxItems?: number; uniqueItems?: boolean; properties?: Readonly<Record<string, ConfigField>>; required?: readonly string[]; /** Только в meta.channelConfig у объекта без properties. Значения по моделям с именами моделей в качестве ключей. Поле типа string, number, integer или boolean без default и visibleWhen. */ additionalProperties?: ConfigField; /** Только у свойства, не у items. Форма показывает свойство, пока каждое из указанных соседних свойств (string, number, integer или boolean) имеет одно из перечисленных значений. Значения должны быть допустимы для соответствующего поля, списки непусты и без повторов. В API всегда возвращаются списки. */ visibleWhen?: Readonly<Record<string, string | number | boolean | readonly (string | number | boolean)[]>>}
/** Схема конфигурации экземпляра обработки запросов. Без неё конфигурация равна {}. */
/** Только для обработки запросов. models содержит до 100 имён длиной 1–128 символов и сопоставляется как models экземпляра. channelTypes содержит до 64 номеров типов каналов supermind, другие хосты их игнорируют. Пустой или отсутствующий список не ограничивает соответствующую сторону. */
export interface TransformScope {models?: readonly string[]; channelTypes?: readonly number[]}
export interface ConfigSchema {type: "object"; properties: Readonly<Record<string, ConfigField>>; required?: readonly string[]}
/** Экспорт buildSubmitRequest включает поддержку задач и требует models и fetchMode. Непустой relay включает поддержку провайдера. Экспорт ingress, request, outbound, egress, reply или report включает обработку запросов. У плагина без поддержки задач поля задач запрещены. */
export interface Meta {requiredCapabilities?: readonly HostCapability[]; submitResponseTypes?: readonly ("json" | "sse")[]; sortPriority?: number; website?: string; apiVersion: 1; key: string; /** В объекте переводов допускается до 128 символов на язык. Имя берётся из en. */ name: LocalizedText; icon?: string; /** До 512 символов Unicode на язык. В каталоге описание занимает одну строку. Рекомендуется до 80 колонок на язык. Китайские, японские и корейские символы и полноширинные знаки препинания занимают две колонки. */ description?: LocalizedText; version: string; author: {name: string; url?: string}; baseUrl?: string; /** Номера встроенных типов каналов supermind. Остальные хосты их игнорируют. */ channelTypes?: readonly number[]; models?: readonly string[]; fetchMode?: "per_task" | "batch"; allowedHosts?: readonly string[]; upstreams?: readonly UpstreamKind[]; routes?: readonly NativeRoute[]; protocols?: readonly ProtocolClaim[]; usageSchema?: Readonly<Record<string, UsageFieldSchema>>; usageExamples?: readonly UsageExample[]; usageProfiles?: readonly UsageProfile[]; auth?: "none" | "api_key" | "vertex_oauth" | {type: "none" | "api_key" | "oauth2_jwt"}; relay?: readonly RelayRoute[]; /** Только для задач и провайдеров. Настройки каждого привязанного канала типа 61 хранятся в plugin_config и доступны в ctx.config с учётом значений по умолчанию. Поле формата url задаёт адрес провайдера для префикса {config.<name>} в upstream_path. */ channelConfig?: ConfigSchema; /** Только для задач и провайдеров. Подсказка к полю ключа канала, до 256 символов Unicode на язык. */ keyHint?: LocalizedText; configSchema?: ConfigSchema; /** Только для обработки запросов. При сбое экземпляр пропускается, запрос продолжается без ошибки 500 request_plugin_failed. По умолчанию false. */ optional?: boolean; /** Только для обработки запросов. Область применения плагина, которую администратор подтверждает один раз. Хотя бы один список должен быть непустым. */ scope?: TransformScope; /** Только для обработки запросов. Примеры в настройках плагина. До 8 примеров, не более 3 на одно значение lang. Отсутствие lang считается одним значением. */ samples?: readonly Sample[]}
/** Только текстовый пример запроса. Загрузка отклоняется для строки, начинающейся с data:, состоящей как минимум из 100 символов алфавита base64, целиком представляющей URL или содержащей "[media:N]". Также отклоняются объекты с inlineData, inline_data, fileData, file_data, с data рядом с media_type, mimeType или mime_type либо с type "base64". Отдельный элемент "[sample-image]" массива content или parts обозначает изображение, предоставленное настройками. В другом месте он недопустим. */
export interface Sample {
  /** До 64 символов на язык. */
  name: LocalizedText;
  /** Основной язык текста, например "en" или "zh". Без значения пример доступен на любом языке. */
  lang?: string;
  format: "openai" | "openai_responses" | "claude" | "gemini";
  /** Тело запроса в формате format, до 16 КБ в JSON. */
  body: Readonly<Record<string, JSONValue>>;
  /** Текст ответа до 4 КБ для проверки обработчика reply. */
  reply?: string;
}
export interface TaskView {task_id: string; status: string; progress?: string; fail_reason?: string; created_at?: number; updated_at?: number; data?: unknown; properties?: Record<string, unknown>}
export interface DriverContext {requestBody: unknown; /** Клиентские заголовки под каноническими именами без учётных данных шлюза. Повторные значения объединяются через запятую, у Content-Type берётся первое. Content-Type и Accept передаются всегда. На старых шлюзах доступны только эти два. */ requestHeaders: Readonly<Record<string, string>>; action: string; model: string; upstreamModel: string; baseUrl: string; apiKey?: string; authHeader: string; /** Содержимое учётных данных плагина для канала, заменяющие apiKey и meta.auth. */ credential?: JSONValue; upstream: UpstreamContext; /** Конфигурация канала типа 61 со значениями по умолчанию. Для других каналов — {}. */ config: Readonly<Record<string, JSONValue>>; /** Только supermind. Исходное поле other встроенного типа канала, обслуживаемого через meta.channelTypes, например регион Vertex AI. Отсутствует на канале типа 61 и других хостах. */ channelOther?: string; files: readonly FileReference[]; publicTaskId: string; originTasks?: readonly {taskId: string; upstreamTaskId: string; action: string; status: string; data: unknown}[]}
export interface TaskQueryContext {taskId: string; publicTaskId: string; action: string; model: string; upstreamModel: string; baseUrl: string; apiKey?: string; authHeader: string; auth?: unknown; credential?: JSONValue; upstream: UpstreamContext; config: Readonly<Record<string, JSONValue>>; channelOther?: string; data: unknown; state: unknown}
export interface BatchQueryContext {baseUrl: string; apiKey?: string; authHeader: string; auth?: unknown; credential?: JSONValue; upstream: UpstreamContext; config: Readonly<Record<string, JSONValue>>; channelOther?: string; tasks: readonly TaskQueryContext[]}
export type HookHTTPResponse = {readonly status: number; readonly headers: Readonly<Record<string, string>>}
export interface RequestDescriptor {responseType?: "json" | "sse"; url: string; method?: string; headers?: Record<string, string>; /** JSON может содержать FilePlaceholder на любой глубине. Хост заменяет каждый заполнитель строкой Base64 или data URL. */ body?: unknown; credentialless?: boolean; action?: string; model?: string; rewriteModel?: string; bodyType?: "json" | "multipart"; parts?: readonly {name: string; value?: unknown; fileRef?: string; filename?: string}[]; /** Только buildContentRequest. Байты артефакта закодированы в base64 по указанному пути внутри JSON-ответа длительной операции. До 32 сегментов из строковых ключей и целых неотрицательных индексов. */ contentPath?: readonly (string | number)[]; /** Для buildContentRequest с contentPath задаёт MIME-тип артефакта, по умолчанию "video/mp4". */ mimeType?: string}
export interface UpstreamResponse {statusCode: number; headers: Readonly<Record<string, readonly string[]>>; body: unknown}
export interface NormalizedTaskResult {taskId?: string; status: "NOT_START" | "SUBMITTED" | "QUEUED" | "IN_PROGRESS" | "SUCCESS" | "FAILURE" | "UNKNOWN"; progress?: string; reason?: string; url?: string; remoteUrl?: string; completionTokens?: number; totalTokens?: number}
export interface TaskArtifact {key: string; type: "video" | "audio" | "image" | "file"; mimeType?: string}
export declare const meta: Meta;
/** Контекст функции представления при чтении. Для одной задачи в SUCCESS словарь artifacts содержит адреса скачивания из listArtifacts, иначе он пуст. Исключение "artifact_not_found" возвращает 404. */
export interface NativeQueryContext extends NativeDecodeContext {artifacts: Readonly<Record<string, {key: string; type: string; url: string; mimeType?: string}>>}
/** Ответ собственной функции представления со статусом провайдера (200–599). Допустимы только заголовки Location и Retry-After. Без __body тело отсутствует. Любой другой результат становится телом JSON со статусом 200 или со статусом хоста для обработчика ошибок. */
export type NativeReply = {__status: number; __headers?: {Location?: string; "Retry-After"?: string}; __body?: unknown};
export declare const native: Record<string, ((ctx: NativeDecodeContext) => TaskIntent) | ((ctx: NativeQueryContext, task: TaskView | readonly TaskView[]) => unknown | NativeReply)> & {error?: (ctx: NativeDecodeContext, error: {code: string; message: string; httpStatus: number; retryable: boolean; requestId: string}) => unknown | NativeReply};
export declare const protocols: {
  openai_responses?: {decodeRequest(ctx: ProtocolDecodeContext): SubmitIntent; renderEvents?(ctx: unknown, task: TaskView, previousState: unknown): unknown; renderFinal?(ctx: unknown, task: TaskView): unknown};
  openai_video?: {decodeRequest(ctx: ProtocolDecodeContext): SubmitIntent; render(ctx: unknown, task: TaskView): unknown};
  /** Окончательные декодирование и представление учитывают переопределения параметров текущего канала. render возвращает OpenAI ImageResponse. Хост добавляет отсутствующее `created` и обрабатывает действующий response_format b64_json. */
  openai_image?: {decodeRequest(ctx: ProtocolDecodeContext): SubmitIntent; render(ctx: unknown, task: TaskView): {created?: number; data: readonly ImageResponseEntry[]} & Record<string, unknown>};
};
export declare function buildSubmitRequest(ctx: DriverContext): RequestDescriptor;
export interface SubmitEvent {event: string; id: string; data: string}
export type JSONPath = readonly (string | number)[];
export type JSONChange =
  | {op: "set" | "append"; path: JSONPath; value: JSONValue}
  | {op: "appendText"; path: JSONPath; value: string};
export interface SubmitEventDeltaResult {changes: readonly JSONChange[]; state: JSONValue; done: boolean}
/** При submit-sse-delta@1 state содержит небольшое управляющее состояние, а changes формирует отдельное тело ответа. */
export declare function parseSubmitEventDelta(ctx: DriverContext, event: SubmitEvent, previousState: JSONValue | null): SubmitEventDeltaResult;
export declare function parseSubmitEvent(ctx: DriverContext, event: SubmitEvent, previousState: JSONValue | null): {state: JSONValue; done: boolean};
export declare function parseSubmitResponse(ctx: DriverContext, response: UpstreamResponse): {taskId: string; taskData?: unknown; immediate?: NormalizedTaskResult; state?: unknown};
/** При перенаправлении опроса учётные данные сохраняются только для хоста канала и meta.allowedHosts. Продолжают действовать защита от SSRF и запрет перехода с HTTPS на HTTP. */
export declare function buildQueryRequest(ctx: TaskQueryContext): RequestDescriptor;
export declare function buildBatchQueryRequest(ctx: BatchQueryContext, tasks: readonly TaskQueryContext[]): RequestDescriptor;
export declare function parseTaskResult(ctx: TaskQueryContext, body: unknown, response: HookHTTPResponse): NormalizedTaskResult;
export declare function parseBatchResult(ctx: BatchQueryContext, body: unknown, response: HookHTTPResponse): readonly (NormalizedTaskResult & {taskId: string; data?: unknown; state?: unknown})[];
export declare function extractUsage(ctx: DriverContext): Readonly<Record<string, string | number | boolean>> | null;
export declare function extractUsageOnComplete(task: TaskQueryContext, result: NormalizedTaskResult, data: unknown): Readonly<Record<string, string | number | boolean>> | null;
export declare function listArtifacts(task: {taskId: string; status: string; action: string; data: unknown; producerVersion: string}): readonly TaskArtifact[];
export declare function buildContentRequest(ctx: DriverContext & {artifactKey: string; data: unknown; state?: unknown; upstreamTaskId: string; clientRequest: {method: "GET" | "HEAD"; headers: Readonly<Record<string, string>>}}): RequestDescriptor;
/** Данные доступа канала: credential содержит данные из обёртки, apiKey — строку статического ключа. Неиспользуемое поле пусто или равно null. config содержит настройки с учётом значений по умолчанию, token — токен exchangeKey для строки статического ключа, при его отсутствии поле опускается. */
export interface CredentialHookContext {baseUrl: string; credential: JSONValue | null; apiKey: string; config: Readonly<Record<string, JSONValue>>; token?: JSONValue}
export interface PluginLoginContext {baseUrl: string; /** Конфигурация канала с применёнными значениями по умолчанию. */ config: Readonly<Record<string, JSONValue>>; /** Данные заменяемых учётных данных при повторном входе. */ credential?: JSONValue; /** Значения, созданные хостом для входа. session содержит сеанс предыдущего шага, до 16 КиБ. */ login: {state: string; nonce: string; codeVerifier: string; codeChallenge: string; codeChallengeMethod: "S256"; redirectUri: string; session: JSONValue | null}}
export type LoginInput = null | {callback: Readonly<Record<string, string>>} | {poll: true} | {fields: Readonly<Record<string, string>>};
export interface LoginField {name: string; label: LocalizedText; type?: "text" | "password" | "textarea"; required?: boolean; placeholder?: LocalizedText; description?: LocalizedText}
/** Результат завершённого входа и обновления. expiresAt — время Unix в секундах. */
export interface CredentialResult {credential: JSONValue; headers?: Record<string, string>; query?: Record<string, string>; expiresAt?: number; accountId?: string; label?: string}
/** session остаётся на шлюзе и доступен в ctx.login.session. Если поле опущено, значение сохраняется, null очищает его. interval и expiresIn — целые секунды от 1 до 3600. */
export type LoginStep =
  | {type: "redirect"; url: string; issuer?: string; session?: JSONValue}
  | {type: "paste"; url: string; hint?: LocalizedText; issuer?: string; session?: JSONValue}
  | {type: "device"; userCode: string; verificationUri: string; verificationUriComplete?: string; interval?: number; expiresIn?: number; session?: JSONValue}
  | {type: "pending"; interval?: number; session?: JSONValue}
  | {type: "fields"; fields: readonly LoginField[]; session?: JSONValue}
  | ({type: "done"} & CredentialResult);
export declare function login(ctx: PluginLoginContext, input: LoginInput): LoginStep;
/** {relogin: true} отключает учётные данные до повторного входа. Исключение означает временный сбой. */
export declare function refresh(ctx: CredentialHookContext): CredentialResult | {relogin: true};
export declare function revoke(ctx: CredentialHookContext): unknown;
/** Вызывается при каждом запросе канала к провайдеру после переопределения заголовков. bodySha256 — SHA-256 тела в hex. */
export declare function signRequest(ctx: CredentialHookContext, request: {method: string; url: string; headers: Readonly<Record<string, string>>; bodySha256: string}): {headers?: Record<string, string>; query?: Record<string, string>};
/** json.patch — изменение по RFC 6902. Эффекты не могут менять поля тарификации и защищённые заголовки. Хост применяет их все вместе либо не применяет ни одного. */
export type RequestEffect =
  | {type: "json.patch"; ops: readonly ({op: "add" | "replace" | "test"; path: string; value: JSONValue} | {op: "remove"; path: string} | {op: "move" | "copy"; path: string; from: string})[]}
  | {type: "header.patch"; set?: Readonly<Record<string, string>>; remove?: readonly string[]};
/** Контекст функций ретрансляции. path — клиентский путь запроса, config — настройки канала со значениями по умолчанию, token — результат exchangeKey для статического ключа. При отсутствии токена поле опускается. */
export interface RelayHookContext {baseUrl: string; path: string; config: Readonly<Record<string, JSONValue>>; token?: JSONValue}
/** path или url направляет запрос на другой адрес, как в результате convertRequest. */
export declare function prepareRequest(ctx: RelayHookContext, request: {path: string; upstreamPath: string; model: string; stream: boolean; body: JSONValue; headers: Readonly<Record<string, string>>}): {effects?: readonly RequestEffect[]; path?: string; url?: string} | null | undefined;
/** body содержит первые 64 КиБ ответа со статусом вне 2xx. При 401 обработчик не требуется. */
export declare function credentialRejected(ctx: RelayHookContext, response: {status: number; headers: Readonly<Record<string, string>>; body: string}): boolean;
/** Контекст преобразователей. path — клиентский путь преобразуемого маршрута, как в prepareRequest. Для списка моделей — /v1/models. */
export type ConvertContext = RelayHookContext;
/** Клиентский запрос multipart. Текстовые поля содержат модель провайдера в model, файлы передаются без содержимого. Первый файл поля имеет имя field, последующие — field#index. */
export interface ConvertRequestForm {fields: Readonly<Record<string, string | readonly string[]>>; files: readonly {field: string; filename: string; contentType: string; size: number}[]}
/** Объект {"$file": file, "encoding": "base64" | "dataUrl"} на любой глубине результата {body} для клиентского запроса multipart заменяется содержимым указанного файла. */
export interface FileMarker {$file: string; encoding: "base64" | "dataUrl"}
/** Форма multipart, для которой хост сам создаёт boundary. Каждый файл из клиентского поля from передаётся как field. Без переопределения сохраняются имя файла и тип содержимого. */
export interface ConvertedForm {fields?: Record<string, string | readonly string[]>; files?: readonly {field: string; from: string; filename?: string; contentType?: string}[]}
/** Не более одного из body, form и file: тело, форма multipart или клиентский файл целиком. Отсутствие всех трёх допускается только для GET, HEAD и DELETE. path заменяет upstream_path для данного запроса: одна начальная /, допустима строка запроса, запрещены схема, хост, фрагмент и сегменты, равные «..». Вместо path поле url может задавать абсолютный HTTP(S) URL без учётных данных и фрагмента. Для первого запроса method по умолчанию совпадает с клиентским. Для следующего — POST при наличии тела и GET без него. Через headers нельзя установить Content-Type, заголовок аутентификации маршрута и заголовки учётных данных. stream включает потоковое чтение ответа 2xx. nativeResponse передаёт ответ 2xx обработчику маршрута без convertResponse и convertStreamEvent. */
export type UpstreamRequest = ({body: JSONValue | string; contentType?: string} | {form: ConvertedForm} | {file: string; contentType?: string} | {body?: never; form?: never; file?: never}) &
  {path?: string; url?: string; method?: "GET" | "HEAD" | "POST" | "PUT" | "PATCH" | "DELETE" | "OPTIONS"; headers?: Record<string, string>; stream?: boolean; nativeResponse?: boolean};
/** Текстовое сообщение или двоичные данные в base64. */
export type WebSocketMessage = string | {bodyBase64: string};
/** Сеанс WebSocket с провайдером по ws или wss. Запрос установления соединения — GET, сформированный как запрос маршрута. До 16 подпротоколов в protocols и до 1024 сообщений в messages, отправляемых после открытия сеанса. */
export interface WebSocketRequest {path?: string; url?: string; headers?: Record<string, string>; protocols?: readonly string[]; messages?: readonly WebSocketMessage[]}
/** Число вызовов встроенных инструментов по именам для расчёта по тарифам модели. До 64 имён, по 0–10000 вызовов для каждого. */
export type ToolCounts = Readonly<Record<string, number>>;
/** state передаётся как ctx.state обработчикам чтения ответа. */
export declare function convertRequest(ctx: ConvertContext, request: {body: JSONValue; model: string; stream: boolean} | {form: ConvertRequestForm; model: string; stream: boolean}):
  (UpstreamRequest & {state?: JSONValue}) | {websocket: WebSocketRequest; state?: JSONValue};
/** Ошибка шлюза, в которую преобразователь переводит ошибку провайдера. status от 400 до 599. message ограничивается 4096 символами, type и code — 256. */
export interface ConvertError {status?: number; message: string; type?: string; code?: string}
/** Получает все статусы. Текстовое тело находится в body, остальное — в bodyBase64. Ответ {body} или {bodyBase64} разрешён только для 2xx. По умолчанию contentType равен application/json. Для другого статуса без {error} или next сохраняются статус и тело провайдера. next отправляет следующий запрос при любом статусе, до 32 после первого. delayMs задаёт ожидание до 10000 мс. ctx.state — состояние запроса, на который пришёл ответ. Для /v1/models {body} — список моделей OpenAI, next запрашивает следующую страницу, а {error} завершает получение с указанным сообщением. */
export declare function convertResponse(ctx: ConvertContext & {state: JSONValue | null}, response: {status: number; headers: Readonly<Record<string, string>>; body: string} | {status: number; headers: Readonly<Record<string, string>>; bodyBase64: string}):
  (({body: JSONValue; contentType?: string} | {bodyBase64: string; contentType?: string} | {next: UpstreamRequest & {delayMs?: number}; state?: JSONValue}) & {tools?: ToolCounts}) | {error: ConvertError};
/** events передаёт события потоковому клиенту. Остальным клиентам отправляются chunks по мере поступления с contentType первого фрагмента (по умолчанию application/octet-stream) либо целое тело с contentType по умолчанию application/json, завершающее поток. После chunks целое тело недопустимо. Для send и close нужен WebSocket провайдера. close штатно закрывает соединение после send. */
export interface StreamResult {events?: readonly {event?: string; data: JSONValue}[]; chunks?: readonly {bodyBase64: string}[]; body?: JSONValue; bodyBase64?: string; contentType?: string; send?: readonly WebSocketMessage[]; close?: boolean; tools?: ToolCounts; state?: JSONValue}
/** Вызывается для каждого события SSE, строки, сообщения потока AWS (event равен его :event-type, :exception-type или :error-code) или кадра WebSocket провайдера ({dataBase64} для двоичного), затем один раз с {done: true}. Без state в результате сохраняется ctx.state. До первой выдачи {error} возвращает ошибку, после неё завершает поток. */
export declare function convertStreamEvent(ctx: ConvertContext & {state: JSONValue | null}, input: {event?: string; data: string} | {dataBase64: string} | {done: true}): StreamResult | {error: ConvertError};
/** Только для строк статических ключей до их первого запроса. Результат token доступен как ctx.token. Он хранится отдельно по каналу, строке ключа, версии плагина, конфигурации и базовому URL до отказа провайдера или момента, когда до истечения expiresAt (секунды Unix) останется 30 с. Здесь utils.fetch может выполнять POST. {error} завершает запрос указанным статусом. Исключение возвращает 500 без отключения. */
export declare function exchangeKey(ctx: {baseUrl: string; config: Readonly<Record<string, JSONValue>>; apiKey: string}): {token: JSONValue; expiresAt?: number} | {error: ConvertError};
/** Вызывается при сохранении канала типа 61 для каждой новой строки статического ключа. {error} отклоняет сохранение с сообщением до 512 символов Unicode на язык. Отсутствие результата означает принятие ключа. utils.fetch недоступна. */
export declare function checkKey(ctx: {baseUrl: string; config: Readonly<Record<string, JSONValue>>}, key: string): void | {error: LocalizedText};
/** Контекст обработчиков баланса. state — последнее состояние, заданное запросом баланса, при его отсутствии null. */
export interface BalanceContext extends CredentialHookContext {state: JSONValue | null}
/** Запрос баланса. path присоединяется к базовому URL канала, url задаёт полный адрес. По умолчанию method — POST при наличии тела и GET без тела, contentType — application/json. */
export interface BalanceRequest {method?: "GET" | "HEAD" | "POST" | "PUT" | "PATCH" | "DELETE" | "OPTIONS"; path?: string; url?: string; headers?: Record<string, string>; body?: JSONValue | string; contentType?: string}
/** amount задаётся в currency — обязательном при наличии суммы трёхбуквенном коде валюты. Нужен хотя бы один из amount, unlimited и windows. В windows до 32 окон, used из limit в единицах unit (до 32 символов), resetAt — секунды Unix. */
export interface Balance {amount?: number | null; currency?: string; unlimited?: boolean; windows?: readonly {name: LocalizedText; used: number; limit: number; unit?: string; resetAt?: number}[]}
/** Экспортируется вместе с parseBalance. utils.fetch недоступна в обоих обработчиках. */
export declare function buildBalanceRequest(ctx: BalanceContext): BalanceRequest & {state?: JSONValue};
/** Разбирает каждый ответ о балансе размером до 1 МиБ и возвращает баланс, следующий запрос (до 32 после первого с delayMs до 10000 мс) или ошибку с сообщением. */
export declare function parseBalance(ctx: BalanceContext, response: {status: number; headers: Readonly<Record<string, string>>; body: string} | {status: number; headers: Readonly<Record<string, string>>; bodyBase64: string}):
  Balance | {next: BalanceRequest & {delayMs?: number}; state?: JSONValue} | {error: string | {message: string}};
/** timer включает первый запуск после перезапуска главного узла, даже для автоматически отключённого ключа. disabled следует за автоматическим отключением на главном узле или переходом из включённого состояния в автоматически отключённое, обнаруженным при следующем обходе. Статус соответствует снимку до вызова обработчика без блокировки. */
export interface ScheduledContext extends CredentialHookContext {reason: "timer" | "disabled"; keyStatus: "enabled" | "auto_disabled"; /** Поле присутствует только у автоматически отключённого ключа. */ disabledReason?: string}
export interface ScheduledResult {
  /** Конечное число секунд в пределах 60–86400. Значение за пределами диапазона ограничивается ближайшей границей. По умолчанию 3600. */
  next?: number;
  /** Заменяет содержимое учётных данных плагина, при этом вся сохранённая строка должна уместиться в 64 КиБ. Отсутствие поля сохраняет прежнее значение, null записывает JSON null. Для статических ключей это поле запрещено. Прочие метаданные, включая accountId, сохраняются. */
  credential?: JSONValue;
  /** Записывается в сведения о балансе данного ключа. */
  balance?: Balance;
  /** enabled восстанавливает только автоматически отключённый ключ. Для auto_disabled требуется включённое автоматическое отключение. */
  keyStatus?: "enabled" | "auto_disabled";
  /** До 1 КиБ после нормализации в JSON LocalizedText. В тему сообщения хост добавляет имя и ID канала. */
  notify?: LocalizedText;
}
/** Необязательный экспорт без флага в манифесте. Вызывается только главным узлом, по одному вызову на ключ, с четырьмя общими слотами и пределом 60 с. Первый запуск таймера распределяется случайно в пределах десяти минут. Автоотключение на главном узле запускает фоновый вызов, на остальных узлах обнаруживается при очередном ежеминутном обходе. Обработчик не удерживает блокировки канала, опроса или строк БД. Затем короткая транзакция с блокировкой перечитывает ключ. При изменении учётных данных результаты отбрасываются и вызов повторяется через минуту. Ручное отключение или необходимость входа отменяют результат. utils.fetch допускает GET, HEAD и POST к хосту канала и allowedHosts через прокси с проверкой TLS. Исключение или недопустимый результат приводят к повтору через 15 минут. */
export declare function scheduled(ctx: ScheduledContext): ScheduledResult;
export type TransformStage = "ingress" | "request" | "outbound" | "egress";
/** Контекст этапов обработки, reply и report. config включает значения схемы по умолчанию. Для отправки задач format равен "task" (на ingress — "openai_responses" или "openai_image", если API обслуживает плагин), для Midjourney — "mj_proxy". В сеансе Realtime на ingress формат "openai_responses", в reply и report — "openai_realtime", путь "/v1/realtime", канал известен с ingress. Обычно upstreamModel и channel известны с request. Они есть и на позднем ingress для привязанного к каналу экземпляра или группы, определяемой при выборе канала. Этот обработчик работает перед outbound на каждой попытке с телом для провайдера, а при отправке задачи — с клиентским телом до расчёта цены попытки. В reply формат клиентский. В report поля канала и модели берутся из последней попытки и отсутствуют, если запрос не дошёл до канала. user и token соответствуют записи отчёта. Без токена поле token отсутствует. При пробном запуске user — администратор, токена нет. */
export interface TransformContext {stage: TransformStage | "reply" | "report"; /** Имя протокола req.body. Для неподдерживаемого имени обработчик возвращает continue. */ format: RelayFormat | (string & {}); path: string; model: string; upstreamModel?: string; /** Только supermind. */ group?: string; /** Только supermind. */ channel?: {id: number; type: number}; attempt: number; /** Только supermind. */ user?: {id: number; username: string}; /** Только supermind. */ token?: {id: number; name: string}; instance: {id: string; name: string}; /** Поле формата "keywords" читается как KeywordsSummary. */ config: Readonly<Record<string, JSONValue>>}
/** Встроенное изображение из req.body, заменённое на "[media:<index>]". path — его JSON Pointer, bytes — размер после декодирования. width и height доступны только на outbound. */
export interface TransformMedia {index: number; path: string; mimeType: string; bytes: number; width?: number; height?: number}
/** headers на outbound и egress содержит заголовки, заданные через header.patch предыдущими экземплярами данной попытки. summary доступно только на request. reasoningEffort равно "", если его не задал клиент или модификаторы модели. form задаётся на ingress, если body содержит текстовые поля формы multipart (строки или массивы строк для повторяющихся полей). Допускаются только операции json.patch replace, заменяющие значение поля строкой, и media.text, оставляющий файл формы без изменений. */
export interface TransformRequest {body: JSONValue; headers?: Readonly<Record<string, string>>; media?: readonly TransformMedia[]; summary?: {messageCount: number; toolCount: number; lastUserTextLength: number; totalTextLength: number; hasImages: boolean; reasoningEffort: string}; form?: true}
export type ReasoningEffort = "none" | "minimal" | "low" | "medium" | "high" | "xhigh" | "max";
/** На ingress доступны json.patch с сохранением model и stream, а также media.text. На request — reasoning.set. На outbound — json.patch с сохранением полей тарификации, header.patch, media.reencode и media.text. На egress эффекты недоступны. */
export type TransformEffect =
  | RequestEffect
  | {type: "reasoning.set"; effort: ReasoningEffort; override?: boolean}
  /** Заменяет содержимое доступного для перезаписи текстового файла значением text (UTF-8, до 1 МиБ). Для иного файла текущего вызова или частично прочитанного текста ничего не меняет. В журнале файл отмечается как непроверенный с причиной not_rewritable. */
  | {type: "media.text"; media: number; text: string}
  | {type: "media.reencode"; media: number; format: "auto" | "jpeg" | "png"; quality?: number; maxSide?: number}
  /** WebP без потерь, параметр качества недоступен. */
  | {type: "media.reencode"; media: number; format: "webp"; maxSide?: number};
/** Сведения о совпадениях по правилам и количеству без самого текста. До 256 символов в каждом из rule, category и path. */
export interface TransformFinding {rule: string; category?: string; path?: string; count: number}
/** До 64 находок. code соответствует ^[a-z0-9_.-]{1,64}$, message и ruleId — до 256 символов. notice показывается пользователю в журнале без изменений, до 8 языков и 200 символов на язык. */
export type TransformResult =
  | {action: "continue"; effects?: readonly TransformEffect[]; findings?: readonly TransformFinding[]; notice?: LocalizedText}
  | {action: "reject"; code: string; message?: string; ruleId?: string; findings?: readonly TransformFinding[]; notice?: LocalizedText};
/** Необязательный обработчик сохранения экземпляра. Вызывается после проверки схемы с учётом значений по умолчанию ({} без configSchema). Поле формата "keywords" читается как KeywordsSummary. Исключение отклоняет конфигурацию с сообщением до 256 символов. Возвращаемое значение игнорируется. utils.fetch и utils.paramOverride здесь выбрасывают исключения. */
export declare function validateConfig(config: Readonly<Record<string, JSONValue>>): void;
/** Может вызывать utils.fetch, как и egress. */
export declare function ingress(ctx: TransformContext, req: TransformRequest): TransformResult;
export declare function request(ctx: TransformContext, req: TransformRequest): TransformResult;
/** Вызывается на каждой попытке до переопределения параметров и заголовков канала. Настройки канала имеют приоритет. */
export declare function outbound(ctx: TransformContext, req: TransformRequest): TransformResult;
/** Вызывается на каждой попытке после переопределения параметров канала с телом запроса для отправки провайдеру. */
export declare function egress(ctx: TransformContext, req: TransformRequest): TransformResult;
/** Один ответ для проверки: вариант Chat Completions, часть output_text в Responses, текстовый блок Claude или кандидат Gemini. text содержит ещё не выданный текст — ранее удержанный, затем новый. offset считает кодовые единицы UTF-16, ранее выданные для этого ответа. При последнем вызове для ответа устанавливается final. */
export interface ReplyOutput {index: number; text: string; offset: number; final: boolean}
/** Маска задаёт участок текста одного результата вызова в кодовых единицах UTF-16: 0 <= start < end <= text.length. Допускается до 1024 масок. Пересекающиеся маски объединяются, каждый участок заменяется на "***". category учитывается как находка. hold (0–8192, по умолчанию 0) удерживает последние hold единиц каждого результата до следующего вызова. Маска на границе выдаётся целиком, финальный результат также выдаётся полностью. stop прерывает ответ с HTTP 400 response_rejected либо событием ошибки в потоке. */
export type ReplyResult =
  | {action: "continue"; mask?: readonly {index: number; start: number; end: number; category?: string}[]; hold?: number; findings?: readonly TransformFinding[]; notice?: LocalizedText}
  /** Пропускает остаток данного ответа. Экземпляр больше не вызывается, удержанный текст передаётся без изменений. В журнале отображается как continue. */
  | {action: "pass"}
  | {action: "stop"; code: string; message?: string; findings?: readonly TransformFinding[]; notice?: LocalizedText};
/** Читает текст ответа ассистента до выдачи клиенту в Chat Completions, Responses, Claude Messages, Gemini generateContent и streamGenerateContent, а также в сеансах Responses WebSocket и Realtime. Расшифровка аудио Realtime доступна только для чтения: маска на ней останавливает ответ. Рассуждения, вызовы инструментов, отказы, изображения, аудио и аннотации пропускаются без чтения. Для потока обработчик вызывается при первом тексте результата, после накопления 32 новых единиц UTF-16, в конце результата и при событии без текста после ещё не прочитанного текста. Для обычного ответа он вызывается один раз, все результаты помечены финальными. Когда все экземпляры пропустили ответ или были пропущены, JavaScript для этого ответа больше не выполняется. Каждый экземпляр получает то, что выдал предыдущий. Доступна utils.fetch. */
export declare function reply(ctx: TransformContext, res: {stream: boolean; outputs: readonly ReplyOutput[]}): ReplyResult;
/** Один завершённый запрос. request.body — клиентское тело после ingress или null, если это не JSON. В response сохраняется первый 1 МиБ. Для обычного ответа body содержит значение JSON или строку для текста и отсутствует при усечении или двоичных данных. Для потока events содержит целые события без [DONE] и комментариев. Без тарификации usage отсутствует, при отсутствии списания quota равно 0. error — ошибка, полученная клиентом. В requestPlugins находятся записи other.request_plugins. У ответа WebSocket или Realtime stream равен true, contentType равен "", а events содержит выданные клиенту события. Для Realtime тело request.body равно null, фрагменты аудио опускаются. Для задачи вместо response используется task. */
export interface ReportRecord {
  requestId: string;
  /** Только supermind. */
  user?: {id: number; username: string};
  /** Только supermind. */
  token?: {id: number; name: string};
  /** Время Unix в миллисекундах. */
  startedAt: number;
  durationMs: number;
  /** Отсутствует, если клиенту не отправлялись байты ответа. */
  firstResponseMs?: number;
  request: {body: JSONValue | null; media?: readonly TransformMedia[]};
  /** Отсутствует для задачи. */
  response?: {status: number; contentType: string; stream: boolean; body?: JSONValue; events?: readonly {event?: string; data: JSONValue}[]; bytes: number; truncated: boolean};
  usage?: {promptTokens: number; completionTokens: number} & Readonly<Record<string, number>>;
  cost: {quota: number; usd: number};
  error?: {status: number; code: string | number | null; type: string; message: string};
  requestPlugins: readonly JSONValue[];
  /** Задача в окончательном состоянии. В result перечислены URL HTTP и HTTPS (до 32, сначала URL результата задачи), а также другие строки с путями через точку (до 256 и 1 МиБ). Data URL и данные base64 опускаются, truncated указывает на усечение. */
  task?: {id: string; status: "SUCCESS" | "FAILURE"; reason?: string; /** Время Unix в миллисекундах. */ finishedAt: number; result: {urls: readonly string[]; texts: readonly {path: string; text: string}[]; truncated: boolean}};
}
/** Вызывается вне обработки запроса один раз для каждого завершённого запроса, каждого response.create в Responses WebSocket, каждого response.done в Realtime и каждой завершённой задачи (для экземпляров, выбранных при её отправке). Вызываются включённые экземпляры плана: глобальные, групповые и привязанные к каналу последней попытки. Это не этап обработки. Результат игнорируется, исключение, тайм-аут или превышение памяти записываются предупреждением в системный журнал. Запросы сверх лимита очереди (256 запросов, 64 МиБ) отбрасываются. Доступна utils.fetch. */
export declare function report(ctx: TransformContext, record: ReportRecord): void;

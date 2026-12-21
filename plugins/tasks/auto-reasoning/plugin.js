// Efforts in ascending strength; "none" turns thinking off.
const EFFORTS = ["none", "minimal", "low", "medium", "high", "xhigh", "max"];
const EFFORT_TITLES = [
  { en: "Off", ru: "Выкл." },
  { en: "Minimal", ru: "Минимальный" },
  { en: "Low", ru: "Низкий" },
  { en: "Medium", ru: "Средний" },
  { en: "High", ru: "Высокий" },
  { en: "Extra high", ru: "Очень высокий" },
  { en: "Max", ru: "Максимальный" },
];
const NOT_SET_TITLE = { en: "Not set", ru: "Не задано" };

export const meta = {
  apiVersion: 1,
  key: "auto-reasoning",
  name: { en: "Automatic reasoning effort", ru: "Автоматический выбор уровня рассуждений" },
  description: {
    en: "Sets the reasoning effort from the size of each request; under Where it runs, choose models that support reasoning, as other models may refuse the request",
    ru: "Выбирает уровень рассуждений по размеру запроса. В разделе «Где работает» выберите модели с поддержкой рассуждений. Другие модели могут отклонить запрос",
  },
  version: "1.0.0",
  author: { name: "SuperMind" },
  // A failure keeps the effort the request has, which is safe.
  optional: true,
  configSchema: {
    type: "object",
    properties: {
      rules: {
        type: "array",
        title: { en: "Rules", ru: "Правила" },
        description: { en: "Checked in order; the first matching rule sets the effort", ru: "Уровень задаёт первое подходящее правило в списке" },
        // Requests with tools or long text think harder; others keep the
        // effort they have.
        default: [
          { minTools: 1, effort: "high" },
          { minTotalChars: 4000, effort: "high" },
        ],
        maxItems: 50,
        items: {
          type: "object",
          title: { en: "Rule", ru: "Правило" },
          description: { en: "Conditions and the effort they set", ru: "Условия и уровень рассуждений для подходящих запросов" },
          required: ["effort"],
          properties: {
            minMessages: {
              type: "integer",
              title: { en: "Minimum messages", ru: "Минимум сообщений" },
              description: {
                en: "Matches requests with at least this many messages",
                ru: "Правило действует, если в запросе не меньше указанного числа сообщений",
              },
              minimum: 0,
            },
            minTools: {
              type: "integer",
              title: { en: "Minimum tools", ru: "Минимум инструментов" },
              description: {
                en: "Matches requests with at least this many tools",
                ru: "Правило действует, если в запросе не меньше указанного числа инструментов",
              },
              minimum: 0,
            },
            minLastUserChars: {
              type: "integer",
              title: { en: "Last user message length", ru: "Длина последнего сообщения пользователя" },
              description: {
                en: "Matches when the last user message has at least this many characters",
                ru: "Минимальное число символов в последнем сообщении пользователя",
              },
              unit: "character",
              minimum: 0,
            },
            minTotalChars: {
              type: "integer",
              title: { en: "Total text length", ru: "Общая длина текста" },
              description: { en: "Matches when all text together has at least this many characters", ru: "Минимальное число символов во всём тексте запроса" },
              unit: "character",
              minimum: 0,
            },
            hasImages: {
              type: "boolean",
              title: { en: "Images only", ru: "Только с изображениями" },
              description: { en: "Whether only requests with images match", ru: "Применять правило только к запросам с изображениями" },
            },
            effort: {
              type: "string",
              title: { en: "Reasoning effort", ru: "Уровень рассуждений" },
              description: { en: "Effort set when the rule matches", ru: "Уровень для запросов, которые соответствуют правилу" },
              enum: EFFORTS,
              enumTitles: EFFORT_TITLES,
            },
          },
        },
      },
      defaultEffort: {
        type: "string",
        title: { en: "Default effort", ru: "Уровень по умолчанию" },
        description: { en: "Effort set when no rule matches", ru: "Уровень для запросов, которым не подошло ни одно правило" },
        enum: [""].concat(EFFORTS),
        enumTitles: [NOT_SET_TITLE].concat(EFFORT_TITLES),
        default: "",
      },
      minEffort: {
        type: "string",
        title: { en: "Lowest effort", ru: "Минимальный уровень" },
        description: { en: "Lower efforts are raised to this one", ru: "Более низкий уровень повышается до указанного" },
        enum: [""].concat(EFFORTS),
        enumTitles: [NOT_SET_TITLE].concat(EFFORT_TITLES),
        default: "",
      },
      maxEffort: {
        type: "string",
        title: { en: "Highest effort", ru: "Максимальный уровень" },
        description: { en: "Higher efforts are lowered to this one", ru: "Более высокий уровень снижается до указанного" },
        enum: [""].concat(EFFORTS),
        enumTitles: [NOT_SET_TITLE].concat(EFFORT_TITLES),
        default: "",
      },
      overrideClient: {
        type: "boolean",
        title: { en: "Replace the request's effort", ru: "Заменять уровень из запроса" },
        description: { en: "Whether an effort already set in the request is replaced", ru: "Заменять уровень рассуждений, даже если он уже указан в запросе" },
        default: false,
      },
    },
  },
  samples: [
    {
      name: "Trip planning with a tool",
      lang: "en",
      format: "openai",
      body: {
        model: "gpt-5-mini",
        messages: [
          { role: "system", content: "You are a travel assistant." },
          { role: "user", content: "I am planning a three-day trip to Kyoto in April." },
          { role: "assistant", content: "Great choice. Do you want temples, food or day trips?" },
          { role: "user", content: "Temples and food. Check the weather for the first day and suggest an itinerary." },
        ],
        tools: [
          {
            type: "function",
            function: {
              name: "get_weather",
              description: "Get the weather forecast for a city on a date",
              parameters: {
                type: "object",
                properties: { city: { type: "string" }, date: { type: "string" } },
                required: ["city", "date"],
              },
            },
          },
        ],
      },
    },
    {
      name: { en: "Trip planning with a tool", ru: "Планирование поездки с инструментом" },
      lang: "ru",
      format: "openai",
      body: {
        model: "gpt-5-mini",
        messages: [
          { role: "system", content: "Ты помогаешь планировать путешествия." },
          { role: "user", content: "Я планирую поездку в Киото на три дня в апреле." },
          { role: "assistant", content: "Что вас интересует: храмы, еда или однодневные экскурсии?" },
          { role: "user", content: "Храмы и еда. Проверь прогноз погоды на первый день и предложи маршрут." },
        ],
        tools: [
          {
            type: "function",
            function: {
              name: "get_weather",
              description: "Узнать прогноз погоды в городе на указанную дату",
              parameters: {
                type: "object",
                properties: { city: { type: "string" }, date: { type: "string" } },
                required: ["city", "date"],
              },
            },
          },
        ],
      },
    },
  ],
};

// Every condition a rule sets must hold; a rule without conditions always
// matches. hasImages only narrows: false and absent both match any request.
function ruleMatches(rule, summary) {
  if (rule.minMessages !== undefined && (summary.messageCount || 0) < rule.minMessages) return false;
  if (rule.minTools !== undefined && (summary.toolCount || 0) < rule.minTools) return false;
  if (rule.minLastUserChars !== undefined && (summary.lastUserTextLength || 0) < rule.minLastUserChars) return false;
  if (rule.minTotalChars !== undefined && (summary.totalTextLength || 0) < rule.minTotalChars) return false;
  if (rule.hasImages === true && summary.hasImages !== true) return false;
  return true;
}

export function request(ctx, req) {
  const config = ctx.config || {};
  const summary = req.summary || {};
  const overrideClient = config.overrideClient === true;
  if (summary.reasoningEffort && !overrideClient) return { action: "continue" };

  let effort = config.defaultEffort || "";
  for (const rule of config.rules || []) {
    if (rule && ruleMatches(rule, summary)) {
      effort = rule.effort;
      break;
    }
  }
  let level = EFFORTS.indexOf(effort);
  if (level < 0) return { action: "continue" };
  if (config.minEffort) level = Math.max(level, EFFORTS.indexOf(config.minEffort));
  if (config.maxEffort) level = Math.min(level, EFFORTS.indexOf(config.maxEffort));
  return {
    action: "continue",
    effects: [{ type: "reasoning.set", effort: EFFORTS[level], override: overrideClient }],
  };
}

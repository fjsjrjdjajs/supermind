export const meta = {
  apiVersion: 1,
  key: "image-compress",
  name: { en: "Image compression", ru: "Сжатие изображений" },
  description: {
    en: "Compresses large images in requests before they are sent upstream",
    ru: "Сжимает крупные изображения в запросах перед отправкой провайдеру",
  },
  version: "1.0.0",
  author: { name: "SuperMind" },
  // A failure sends the images as they are, which is safe.
  optional: true,
  configSchema: {
    type: "object",
    properties: {
      mode: {
        type: "string",
        title: { en: "Compression mode", ru: "Режим сжатия" },
        description: {
          en: "Lossless keeps every pixel and turns PNG and GIF images into WebP, so the upstream must accept WebP",
          ru: "Сжатие без потерь сохраняет каждый пиксель и преобразует PNG и GIF в WebP. Провайдер должен поддерживать WebP",
        },
        enum: ["lossless", "lossy"],
        enumTitles: [
          { en: "Lossless", ru: "Без потерь" },
          { en: "Lossy", ru: "С потерями" },
        ],
        default: "lossless",
      },
      minBytes: {
        type: "integer",
        title: { en: "Minimum image size", ru: "Минимальный размер изображения" },
        description: { en: "Images at least this large are compressed", ru: "Сжимать изображения указанного размера и крупнее" },
        unit: "byte",
        minimum: 0,
        default: 512000,
      },
      maxSide: {
        type: "integer",
        title: { en: "Maximum side length", ru: "Максимальная длина стороны" },
        description: {
          en: "Images with a longer side are compressed and scaled down to fit",
          ru: "Если сторона длиннее указанной, изображение сжимается и уменьшается до заданного размера",
        },
        unit: "pixel",
        minimum: 16,
        maximum: 16384,
        default: 2048,
        visibleWhen: { mode: "lossy" },
      },
      format: {
        type: "string",
        title: { en: "Output format", ru: "Формат результата" },
        description: {
          en: "Automatic uses PNG for images with transparency and JPEG for the rest",
          ru: "В автоматическом режиме для изображений с прозрачностью используется PNG, для остальных — JPEG",
        },
        enum: ["auto", "jpeg", "png"],
        enumTitles: [
          { en: "Automatic", ru: "Автоматически" },
          { en: "JPEG", ru: "JPEG" },
          { en: "PNG", ru: "PNG" },
        ],
        default: "auto",
        visibleWhen: { mode: "lossy" },
      },
      // The host applies quality to JPEG output only.
      quality: {
        type: "integer",
        title: { en: "JPEG quality", ru: "Качество JPEG" },
        description: {
          en: "Higher keeps more detail and saves less space",
          ru: "Чем выше качество, тем больше деталей сохраняется и тем меньше экономия места",
        },
        minimum: 1,
        maximum: 100,
        default: 85,
        visibleWhen: { mode: "lossy", format: ["auto", "jpeg"] },
      },
    },
  },
  samples: [
    {
      name: "Describe an image",
      lang: "en",
      format: "openai",
      body: {
        model: "gpt-4o-mini",
        messages: [{ role: "user", content: [{ type: "text", text: "What is in this picture?" }, "[sample-image]"] }],
      },
    },
    {
      name: { en: "Describe an image", ru: "Описание изображения" },
      lang: "ru",
      format: "openai",
      body: {
        model: "gpt-4o-mini",
        messages: [{ role: "user", content: [{ type: "text", text: "Что изображено на картинке?" }, "[sample-image]"] }],
      },
    },
  ],
};

const IMAGE_TYPES = ["image/jpeg", "image/png", "image/gif", "image/webp"];
// Lossless WebP of a JPEG or WebP image comes out larger, so the host would
// do the work and keep the original: the pixels of a lossy image carry its
// coding noise, and a lossless WebP is already as small as the host's
// encoder makes it.
const LOSSLESS_TYPES = ["image/png", "image/gif"];
// The host takes at most 32 effects from one call; later images stay as sent.
const MAX_EFFECTS = 32;

export function outbound(ctx, req) {
  const config = ctx.config || {};
  const lossless = config.mode !== "lossy";
  const effects = [];
  for (const media of req.media || []) {
    if (effects.length >= MAX_EFFECTS) break;
    const mimeType = String(media.mimeType || "").toLowerCase();
    if (!IMAGE_TYPES.includes(mimeType)) continue;
    // Lossless never resizes, so only the file size qualifies an image there.
    // The host keeps an image whose new encoding is not smaller.
    if (lossless) {
      if (LOSSLESS_TYPES.includes(mimeType) && media.bytes >= config.minBytes) {
        effects.push({ type: "media.reencode", media: media.index, format: "webp" });
      }
      continue;
    }
    const longerSide = Math.max(media.width || 0, media.height || 0);
    if (media.bytes < config.minBytes && longerSide <= config.maxSide) continue;
    effects.push({
      type: "media.reencode",
      media: media.index,
      format: config.format,
      quality: config.quality,
      maxSide: config.maxSide,
    });
  }
  return { action: "continue", effects: effects };
}

import { fileURLToPath } from "node:url";
import { existsSync } from "node:fs";
import { join } from "node:path";

// Helsinki-NLP OPUS-MT, converted to ONNX by onnx-community. See THIRD_PARTY.md.
const revisions = new Map([
  ["en-zh", "4dc37afc6deb160f4c9048260d48019ee497658e"],
  ["zh-en", "8e3032ebeebbacda779fe95efa64c03b962f83f3"],
]);
const cache = fileURLToPath(new URL("./.models", import.meta.url));
const modelFiles = [
  "config.json",
  "generation_config.json",
  "tokenizer_config.json",
  "tokenizer.json",
  "onnx/encoder_model_quantized.onnx",
  "onnx/decoder_model_merged_quantized.onnx",
];
export const MODEL_SIZE = "253 MB";
let engine, loadedDirection;
let queue = Promise.resolve();

function isCached(direction) {
  if (!revisions.has(direction)) return false;
  const path = join(cache, "onnx-community/opus-mt-" + direction, revisions.get(direction));
  return modelFiles.every((file) => existsSync(join(path, file)));
}

// 供界面在下载前说明：哪些方向已经在本机，哪些仍需准备。
export function cachedDirections() {
  return {
    "en-zh": isCached("en-zh"),
    "zh-en": isCached("zh-en"),
  };
}

async function load(direction) {
  if (loadedDirection === direction && engine) return engine;
  const { pipeline, env } = await import("@huggingface/transformers");
  await engine?.dispose();
  engine = null;
  const model = "onnx-community/opus-mt-" + direction;
  const path = join(cache, model, revisions.get(direction));
  const cached = isCached(direction);
  env.allowRemoteModels = !cached;
  engine = await pipeline("translation", cached ? path : model, {
    device: "cpu",
    dtype: "q8",
    cache_dir: cache,
    revision: revisions.get(direction),
  });
  loadedDirection = direction;
  return engine;
}

// Keep each input well below Marian's 512-token context. Prefer sentence and word boundaries.
export function segments(paragraph, direction) {
  const splitter = new Intl.Segmenter(direction === "en-zh" ? "en" : "zh", {
    granularity: "sentence",
  });
  const pieces = [];
  for (const { segment } of splitter.segment(paragraph)) {
    let rest = segment.trim();
    while (rest.length > 240) {
      const boundary = Math.max(
        ...[" ", "，", "；", ",", ";"].map((c) => rest.lastIndexOf(c, 239)),
      );
      let cut = boundary >= 80 ? boundary + 1 : 240;
      if (/[\uDC00-\uDFFF]/.test(rest[cut])) cut--;
      pieces.push(rest.slice(0, cut));
      rest = rest.slice(cut);
    }
    if (rest.trim()) pieces.push(rest);
  }
  return pieces;
}

async function runTranslation(quote, direction, signal) {
  signal?.throwIfAborted();
  const translator = await load(direction);
  const paragraphs = [];
  for (const paragraph of quote.trim().split(/[\r\n\f]+/)) {
    const translated = [];
    for (const piece of segments(paragraph, direction)) {
      signal?.throwIfAborted();
      const [result] = await translator(piece.trim(), {
        num_beams: 2,
        max_new_tokens: 360,
      });
      const line = result?.translation_text?.trim();
      if (!line) throw Error("Empty translation");
      translated.push(line);
    }
    if (translated.length)
      paragraphs.push(translated.join(direction === "zh-en" ? " " : ""));
  }
  return { translation: paragraphs.join("\n\n") };
}

export function translate({ quote, direction }, signal) {
  if (!revisions.has(direction)) throw Error("请选择英译中或中译英。");
  if (typeof quote !== "string" || !quote.trim() || quote.length > 8192)
    throw Error("请选取 1 至 8192 个字符。");
  // One model in memory at a time. A failed request must not block future translations.
  const result = queue.then(() => runTranslation(quote, direction, signal));
  queue = result.catch(() => {});
  return result;
}

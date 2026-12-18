// 本机翻译的语言包门槛：每个方向首次使用前，先说明体积与作用范围，
// 读者确认后才开始准备，避免在未告知的情况下联网下载。
export const TRANSLATION_SIZE = "253 MB";
export const TRANSLATION_LIMIT = 8192;
export const CONSENT_KEY = "kaijuan.translate.consent";
export const DIRECTIONS = { "en-zh": "英译中", "zh-en": "中译英" };

export function directionLabel(direction) {
  return DIRECTIONS[direction] ?? "翻译";
}

export function normalizeConsent(value) {
  const saved = value && typeof value === "object" ? value : {};
  return {
    "en-zh": saved["en-zh"] === true,
    "zh-en": saved["zh-en"] === true,
  };
}

export function readConsent(storage) {
  try {
    return normalizeConsent(JSON.parse(storage?.getItem?.(CONSENT_KEY) || "{}"));
  } catch {
    return normalizeConsent(null);
  }
}

export function hasConsent(storage, direction) {
  return !!DIRECTIONS[direction] && readConsent(storage)[direction];
}

export function grantConsent(storage, direction) {
  if (!DIRECTIONS[direction]) return normalizeConsent(null);
  const next = { ...readConsent(storage), [direction]: true };
  try {
    storage?.setItem?.(CONSENT_KEY, JSON.stringify(next));
  } catch {}
  return next;
}

// ready 为 true 表示本机已缓存这个方向的语言包；未知时按“需要下载”说明，避免少报。
export function gateCopy(direction, { ready = false, chars = 0 } = {}) {
  const label = directionLabel(direction);
  const count = Math.max(0, Math.floor(Number(chars) || 0));
  return {
    title: ready
      ? "启用本机" + label + "语言包"
      : "首次使用" + label + "需要下载语言包",
    size: ready
      ? "本机已缓存该方向的语言包，约 " + TRANSLATION_SIZE + "。"
      : "需要下载约 " +
        TRANSLATION_SIZE +
        " 的语言包，完成后可离线使用，不必再次下载。",
    scope:
      "作用范围：只翻译你划选的这段文字（" +
      count +
      " 字）。译文显示在右页，只在本机处理，不发送到外部服务，也不会写入 AI 记录。",
    primary: ready ? "开始翻译" : "下载并翻译",
    secondary: "暂不翻译",
  };
}

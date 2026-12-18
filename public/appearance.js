// 每本书的阅读外观：4 种纸色 × 3 种返回书签样式，按书保存。
// 这里只放纯函数与配色表，便于脱离界面单测可读性对比。
// 色值与设计图 R2 一致；深墨纸改用浅色字，保证正文对比度。

export const PAPERS = [
  { id: "warm", name: "暖白", color: "#FBF7EF", ink: "#423A2D", leaf: "#FBF7EF" },
  { id: "cream", name: "米黄", color: "#F0E2C8", ink: "#3F3527", leaf: "#F0E2C8" },
  { id: "ash", name: "灰褐", color: "#BFB4A3", ink: "#2A2620", leaf: "#BFB4A3" },
  {
    id: "ink",
    name: "深墨",
    color: "#38372F",
    ink: "#EFE7D2",
    leaf: "#45443A",
    dark: true,
  },
];

export const RIBBONS = [
  { id: "weave", name: "织带" },
  { id: "leather", name: "薄皮" },
  { id: "paper", name: "素纸" },
];

export const DEFAULT_APPEARANCE = { paper: 0, ribbon: 0 };

const clamp = (value, length) =>
  Number.isInteger(value) ? Math.min(length - 1, Math.max(0, value)) : 0;

// 旧书没有外观字段，读取时一律按默认值渲染。
export function normalizeAppearance(value) {
  return {
    paper: clamp(value?.paper, PAPERS.length),
    ribbon: clamp(value?.ribbon, RIBBONS.length),
  };
}

// 首次开书才询问；未写入外观字段的书都按首次处理。
export const needsSetup = (item) => !item?.appearance;

export function paperTokens(index) {
  const paper = PAPERS[clamp(index, PAPERS.length)];
  return {
    index: PAPERS.indexOf(paper),
    id: paper.id,
    name: paper.name,
    paper: paper.color,
    ink: paper.ink,
    leaf: paper.leaf,
    dark: !!paper.dark,
    selection: paper.dark ? "rgba(239,231,210,.3)" : "rgba(188,173,139,.5)",
    // 深墨纸需要更实的底色覆盖，浅纸保持原有纸纹与光影。
    tint: paper.dark ? 0.97 : 0.9,
  };
}

// 荧光底色：深墨纸上降低不透明度，正文仍压在底色之上可读。
export function fillFor(color, tokens) {
  return tokens.dark
    ? "color-mix(in srgb, " + color + " 34%, transparent)"
    : color;
}

// 钢笔笔迹：浅纸沿用原对比；深墨纸与纸上的浅色字混出更亮的笔迹。
export function inkFor(color, tokens, overMarker = false) {
  if (tokens.dark) return "color-mix(in srgb, " + color + " 45%, " + tokens.ink + ")";
  return overMarker ? "color-mix(in srgb, " + color + " 62%, #372810)" : color;
}

export function describeAppearance(value) {
  const appearance = normalizeAppearance(value);
  return PAPERS[appearance.paper].name + "纸 · " + RIBBONS[appearance.ribbon].name;
}

// WCAG 2.x 相对亮度与对比度，用于验收「深色纸下正文仍可读」。
function channel(value) {
  const ratio = value / 255;
  return ratio <= 0.03928 ? ratio / 12.92 : ((ratio + 0.055) / 1.055) ** 2.4;
}
export function luminance(hex) {
  const text = String(hex).replace("#", "");
  const full =
    text.length === 3
      ? [...text].map((char) => char + char).join("")
      : text.slice(0, 6);
  const [r, g, b] = [0, 2, 4].map((at) => channel(parseInt(full.slice(at, at + 2), 16)));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
export function contrastRatio(a, b) {
  const [lighter, darker] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (lighter + 0.05) / (darker + 0.05);
}

// 把某色按比例压到纸色上，用于估算荧光底色上的实际对比度。
export function blend(hex, base, weight) {
  const read = (value) => {
    const text = String(value).replace("#", "");
    return [0, 2, 4].map((at) => parseInt(text.slice(at, at + 2), 16));
  };
  const front = read(hex),
    back = read(base);
  return (
    "#" +
    front
      .map((value, at) =>
        Math.round(value * weight + back[at] * (1 - weight))
          .toString(16)
          .padStart(2, "0"),
      )
      .join("")
  );
}

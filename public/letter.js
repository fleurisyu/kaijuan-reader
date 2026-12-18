// 整书信笺（画板 S6 / G4）：每本书附带的一张私人信，不是批注，也不进正文。
// 4 种信纸 × 6 种装饰 × 6 种金属夹子色可独立组合，默认素笺 / 银杏 / 黄铜。
// 这里只放目录、归一化与回形针的几何／命中计算，便于脱离界面单测。

export const LETTER_PAPERS = [
  { id: "plain", name: "素笺", color: "#F8F2E4", ink: "#3D3426", rule: "#C8B492" },
  { id: "bamboo", name: "青竹", color: "#E7EFE2", ink: "#2E3A2B", rule: "#A6BC90" },
  { id: "sakura", name: "薄樱", color: "#F9ECEA", ink: "#46312F", rule: "#D9ACA4" },
  { id: "mist", name: "雾蓝", color: "#E8EEF3", ink: "#2B3441", rule: "#A7BBCD" },
];

export const LETTER_ORNAMENTS = [
  {
    id: "ginkgo",
    name: "银杏",
    shapes: [
      {
        d: "M24 41C14 33 9 25 9 15c7-6 23-6 30 0 0 10-5 18-15 26Z",
        fill: true,
      },
      { d: "M24 41v5", stroke: true },
    ],
  },
  {
    id: "star",
    name: "星芒",
    shapes: [
      {
        d: "M24 4l4.6 15.4L44 24l-15.4 4.6L24 44l-4.6-15.4L4 24l15.4-4.6Z",
        fill: true,
      },
    ],
  },
  {
    id: "moon",
    name: "弯月",
    // 两个圆用 evenodd 相减，避免小尺寸下双弧半径被自动放大后互相吞掉。
    shapes: [
      {
        d: "M24 6a18 18 0 1 0 0 36 18 18 0 1 0 0-36Z M36 6a18 18 0 1 0 0 36 18 18 0 1 0 0-36Z",
        fill: true,
        evenOdd: true,
      },
    ],
  },
  {
    id: "sun",
    name: "朝日",
    shapes: [
      { d: "M24 16a8 8 0 1 0 0 16 8 8 0 0 0 0-16Z", fill: true },
      {
        d: "M24 4v5M24 39v5M4 24h5M39 24h5M10 10l3.6 3.6M34.4 34.4L38 38M38 10l-3.6 3.6M13.6 34.4L10 38",
        stroke: true,
      },
    ],
  },
  {
    id: "plum",
    name: "梅花",
    shapes: [
      { d: "M24 9a6 6 0 1 1 0 12 6 6 0 0 1 0-12Z", fill: true },
      { d: "M35.3 17.2a6 6 0 1 1-6 10.4 6 6 0 0 1 6-10.4Z", fill: true },
      { d: "M31 30.9a6 6 0 1 1-14 0 6 6 0 0 1 14 0Z", fill: true },
      { d: "M18.7 17.2a6 6 0 1 1-6 10.4 6 6 0 0 1 6-10.4Z", fill: true },
      { d: "M24 22a4 4 0 1 1 0 8 4 4 0 0 1 0-8Z", fill: true },
    ],
  },
  {
    id: "drop",
    name: "水滴",
    shapes: [
      { d: "M24 5c7 10 11 16 11 22a11 11 0 0 1-22 0c0-6 4-12 11-22Z", fill: true },
    ],
  },
];

export const LETTER_METALS = [
  { id: "brass", name: "黄铜", color: "#B08D4F", shade: "#8A6B36" },
  { id: "silver", name: "白银", color: "#BFC3C6", shade: "#8E9296" },
  { id: "rose", name: "玫瑰铜", color: "#C08A7A", shade: "#9A6555" },
  { id: "patina", name: "古青铜", color: "#6F7D63", shade: "#4F5B46" },
  { id: "steel", name: "青钢", color: "#6C7F8C", shade: "#4C5C67" },
  { id: "copper", name: "红铜", color: "#A8623F", shade: "#7F4529" },
];

export const DEFAULT_LETTER_STYLE = Object.freeze({
  paper: 0,
  ornament: 0,
  metal: 0,
});

export const LETTER_MAX_BODY = 2000;
// 4 × 6 × 6：信纸、装饰与夹子金属色互不牵连，可任取其一组合。
export const LETTER_COMBOS =
  LETTER_PAPERS.length * LETTER_ORNAMENTS.length * LETTER_METALS.length;

// 回形针一笔画成，viewBox 固定 40×78；三种尺寸按比例缩放同一路径。
export const CLIP_PATH =
  "M29 71V17a8.5 8.5 0 0 0-17.5 0v40a6 6 0 0 0 12 0V22a3.5 3.5 0 0 0-7 0v28";
export const CLIP_VIEWBOX = "0 0 40 78";

// 三处夹子同款，只有尺寸与所在位置不同（画板 G4）。
// 图形尺寸以设计 px 为准；点击区比图形略大，保证点得中又不抢邻居的点击。
export const CLIP_SIZES = Object.freeze({
  cover: {
    graphic: { width: 40, height: 78, left: 62, top: -25 },
    tap: { width: 46, height: 84 },
  },
  spine: {
    graphic: { width: 20, height: 39, left: 0, top: -10 },
    tap: { width: 34, height: 44 },
  },
  letter: {
    graphic: { width: 46, height: 89, left: 16, top: -24 },
    tap: { width: 46, height: 89 },
  },
});

// 窄屏封面与书脊只有设计尺寸的三四成，夹子随纸面等比缩小，避免压住书名。
export const CLIP_NARROW_SCALE = Object.freeze({
  cover: 0.62,
  spine: 0.62,
  letter: 0.72,
});

export function clipScaleFor(kind, narrow = false) {
  return narrow ? (CLIP_NARROW_SCALE[kind] ?? 1) : 1;
}

const indexOf = (value, list) =>
  Number.isInteger(value) ? Math.min(list.length - 1, Math.max(0, value)) : 0;

export const letterMetal = (value) =>
  LETTER_METALS[indexOf(normalizeLetter(value)?.metal, LETTER_METALS)];

// 空信笺不成立：首次打开写不出字就退出，不创建信笺对象。
export function normalizeLetter(value) {
  if (!value || typeof value !== "object") return null;
  const body = typeof value.body === "string" ? value.body : "";
  if (!body.trim()) return null;
  const created = Number.isFinite(value.created)
    ? value.created
    : Number.isFinite(value.updatedAt)
      ? value.updatedAt
      : 0;
  return {
    body: body.slice(0, LETTER_MAX_BODY),
    paper: indexOf(value.paper, LETTER_PAPERS),
    ornament: indexOf(value.ornament, LETTER_ORNAMENTS),
    metal: indexOf(value.metal, LETTER_METALS),
    created,
    updatedAt: Number.isFinite(value.updatedAt) ? value.updatedAt : created,
  };
}

export const hasLetter = (item) => !!normalizeLetter(item?.letter);

// 换信纸、装饰或夹子色只改这三项目录，正文一个字都不动。
export function withStyle(value, style = {}) {
  const letter = normalizeLetter(value);
  if (!letter) return null;
  return {
    ...letter,
    paper: indexOf(style.paper ?? letter.paper, LETTER_PAPERS),
    ornament: indexOf(style.ornament ?? letter.ornament, LETTER_ORNAMENTS),
    metal: indexOf(style.metal ?? letter.metal, LETTER_METALS),
  };
}

export function sameStyle(a, b) {
  const left = normalizeLetter(a);
  const right = normalizeLetter(b);
  if (!left || !right) return left === right;
  return (
    left.paper === right.paper &&
    left.ornament === right.ornament &&
    left.metal === right.metal
  );
}

export function letterStyle(value) {
  const letter = normalizeLetter(value);
  return letter
    ? { paper: letter.paper, ornament: letter.ornament, metal: letter.metal }
    : { ...DEFAULT_LETTER_STYLE };
}

export function letterSummary(value) {
  const letter = normalizeLetter(value);
  if (!letter) return "";
  return (
    LETTER_PAPERS[letter.paper].name +
    " · " +
    LETTER_ORNAMENTS[letter.ornament].name +
    " · " +
    LETTER_METALS[letter.metal].name
  );
}

// 夹子与它所在纸面的相对几何：以左上角为原点，缩放后仍同心。
export function clipBox(kind, anchor = { left: 0, top: 0 }, scale = 1) {
  const size = CLIP_SIZES[kind] ?? CLIP_SIZES.cover;
  const width = size.graphic.width * scale;
  const height = size.graphic.height * scale;
  const left = anchor.left + size.graphic.left * scale;
  const top = anchor.top + size.graphic.top * scale;
  const tapWidth = size.tap.width * scale;
  const tapHeight = size.tap.height * scale;
  return {
    graphic: { left, top, width, height },
    tap: {
      left: left - (tapWidth - width) / 2,
      top: top - (tapHeight - height) / 2,
      width: tapWidth,
      height: tapHeight,
    },
  };
}

const within = (box, point) =>
  point.x >= box.left &&
  point.x <= box.left + box.width &&
  point.y >= box.top &&
  point.y <= box.top + box.height;

// 命中互斥：落在夹子点击区只算夹子，点封面其余区域仍开书、点书脊仍抽出摊开。
// 不传锚点时以封面 / 书脊 / 信笺的左上角为原点。
export function hitTarget(kind, point, anchor = { left: 0, top: 0 }, scale = 1) {
  if (within(clipBox(kind, anchor, scale).tap, point)) return "clip";
  return kind === "spine" ? "spine" : "book";
}

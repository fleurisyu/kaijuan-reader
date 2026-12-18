// 章节目录的纯逻辑：TXT 按常见章节标题行切分；EPUB 在导入时按书脊顺序与
// 目录条目（nav / NCX）记录标题与起始字位。两者都取不到两个以上章节时
// 按篇幅分段，保证目录永远可用。目录项只记「标题 + 原文字位」，不新增页码字段。
import { isVolumeHeading } from "./reading.js";

export const MAX_CHAPTERS = 5000;
export const SEGMENT_LENGTH = 8000;
export const SEGMENT_MIN_GAP = 4000;
const TITLE_MAX = 60;
const PRELUDE =
  /^(序章|序言|前言|小引|引子|楔子|后记|跋|尾声|结语|附录|番外)([ 　:：·、].{0,28})?$/;

// 导入与目录共用同一套空白归一化，章节字位才能与正文逐字对齐。
export function normalizeText(value) {
  return String(value ?? "")
    .replace(/\r\n?/g, "\n")
    .replace(/[ \t]*\n[ \t]*/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function headingTitle(line) {
  const value = line.trim();
  if (!value || value.length > 40) return "";
  if (isVolumeHeading(value) || PRELUDE.test(value)) return value.slice(0, TITLE_MAX);
  return "";
}

// 行边界与阅读页一致：\n 与显式分页 \f 都算一行结束。
function headingLines(text) {
  const list = [];
  let start = 0;
  for (let i = 0; i <= text.length; i++) {
    if (i < text.length && text[i] !== "\n" && text[i] !== "\f") continue;
    const title = headingTitle(text.slice(start, i));
    if (title && !list.some((item) => item.start === start))
      list.push({ title, start });
    start = i + 1;
  }
  return list;
}

// 后备结构按篇幅分段；短文本只给一个「正文」入口，不制造无意义的目录。
function segmentList(text, from = 0, first = 1) {
  const list = [];
  let index = first;
  for (let at = from; at < text.length; at += SEGMENT_LENGTH)
    list.push({ title: "第 " + index++ + " 段", start: at });
  if (!list.length) list.push({ title: "正文", start: 0 });
  return list;
}

function sorted(list) {
  const seen = new Set();
  const result = [];
  for (const item of list) {
    if (!item || seen.has(item.start)) continue;
    seen.add(item.start);
    result.push(item);
  }
  result.sort((a, b) => a.start - b.start);
  if (result.length && result[0].start > 0)
    result.unshift({ title: "开篇", start: 0 });
  return result.slice(0, MAX_CHAPTERS);
}

export function chaptersFromText(value) {
  const text = typeof value === "string" ? value : "";
  if (!text) return [];
  const found = headingLines(text);
  if (found.length >= 2) return sorted(found);
  if (found.length === 1) {
    const head = found[0];
    const list = head.start > 0 ? [{ title: "开篇", start: 0 }, head] : [head];
    const tail = head.start + SEGMENT_LENGTH;
    if (text.length - tail > SEGMENT_MIN_GAP)
      list.push(...segmentList(text, tail, 2));
    return sorted(list);
  }
  if (text.length <= SEGMENT_MIN_GAP) return [{ title: "正文", start: 0 }];
  return sorted(segmentList(text));
}

// EPUB：按书脊顺序拼接每页正文；每页标题依次取目录条目、页内标题，
// 都没有时该页不单独成章，最后由文本标题或篇幅分段兜底。
export function epubContent(pages = []) {
  const kept = [];
  for (const page of pages) {
    const body = normalizeText(page?.text);
    if (!body) continue;
    kept.push({ title: String(page?.title ?? "").trim().slice(0, TITLE_MAX), text: body });
  }
  const text = kept.map((page) => page.text).join("\n\n");
  if (!text) return { text: "", chapters: [] };
  const offsets = [];
  let cursor = 0;
  for (const page of kept) {
    offsets.push(cursor);
    cursor += page.text.length + 2;
  }
  const found = [];
  let previous = "";
  kept.forEach((page, index) => {
    if (!page.title || page.title === previous) return;
    found.push({ title: page.title, start: offsets[index] });
    previous = page.title;
  });
  return {
    text,
    chapters: found.length >= 2 ? sorted(found) : chaptersFromText(text),
  };
}

// 存储或备份里的章节先归一化：越界、重名起止与空标题一律丢弃，不改写正文。
export function normalizeChapters(value, textLength = null) {
  if (!Array.isArray(value)) return [];
  const limit = Number.isFinite(textLength)
    ? Math.max(0, Math.floor(textLength))
    : null;
  const list = [];
  for (const item of value) {
    if (!item || typeof item !== "object") continue;
    const title =
      typeof item.title === "string" ? item.title.trim().slice(0, TITLE_MAX) : "";
    const start = Number.isFinite(item.start) ? Math.floor(item.start) : NaN;
    if (!title || !Number.isFinite(start) || start < 0) continue;
    if (limit !== null && start >= limit) continue;
    list.push({ title, start });
  }
  return sorted(list);
}

// 旧书没有存章节时按正文派生；有章节但不足两条时同样退回派生结果。
export function chaptersFor(book, text) {
  const value = typeof text === "string" ? text : "";
  const stored = normalizeChapters(book?.chapters, value.length);
  if (stored.length >= 2) return stored;
  const derived = chaptersFromText(value);
  return derived.length ? derived : stored;
}

export function chapterAt(chapters = [], offset = 0) {
  const at = Math.max(0, Math.floor(Number(offset) || 0));
  let low = 0;
  let high = chapters.length - 1;
  let found = null;
  while (low <= high) {
    const mid = (low + high) >> 1;
    if (chapters[mid].start <= at) {
      found = chapters[mid];
      low = mid + 1;
    } else high = mid - 1;
  }
  return found ?? { title: "正文", start: 0 };
}

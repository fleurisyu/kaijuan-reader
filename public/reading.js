// 阅读页页眉只做展示：书名来自书籍记录，卷名与页码按当前位置推导。
// 定位、翻页、书签、彩签与勾画仍只认原文字位，不新增任何页码字段。

const HEADING =
  /^(第[〇零一二三四五六七八九十百千万两0-9]+[卷部篇章节回]|卷[〇零一二三四五六七八九十百千万两0-9]+|Chapter\s+[0-9IVXLC]+)/i;

const clampOffset = (text, offset) =>
  Math.max(0, Math.min(text.length, Math.floor(Number(offset) || 0)));

const isBoundary = (ch) => ch === "\n" || ch === "\f";

function lineStart(text, pos) {
  for (let i = pos - 1; i >= 0; i--) if (isBoundary(text[i])) return i + 1;
  return 0;
}

function lineEnd(text, pos) {
  for (let i = pos; i < text.length; i++) if (isBoundary(text[i])) return i;
  return text.length;
}

export function isVolumeHeading(line) {
  const value = String(line ?? "").trim();
  return value.length > 1 && value.length <= 40 && HEADING.test(value);
}

// 取当前位置所在行，或它之前最近的卷／章／节标题；没有标题时显示「正文」。
export function volumeAt(text, offset) {
  if (typeof text !== "string" || !text) return { name: "正文", start: 0 };
  let pos = clampOffset(text, offset);
  for (;;) {
    const start = lineStart(text, pos);
    const end = lineEnd(text, pos);
    const line = text.slice(start, end).trim();
    if (isVolumeHeading(line)) return { name: line.slice(0, 40), start };
    if (start === 0) break;
    pos = start - 1;
  }
  return { name: "正文", start: 0 };
}

// 页码只用于页眉展示：\f 是显式分页，其余按当前页容量的字符数估算。
// 返回 { page, total }，字号或窗口变化后页码会随之重排，不写回数据。
export function pageAt(text, offset, capacity = 600) {
  if (typeof text !== "string" || !text) return { page: 1, total: 1 };
  const limit = Math.max(
    40,
    Math.floor(Number.isFinite(capacity) ? capacity : 600),
  );
  const pos = clampOffset(text, offset);
  let start = 0;
  let total = 0;
  let current = 0;
  for (;;) {
    const brk = text.indexOf("\f", start);
    const end = brk < 0 ? text.length : brk;
    const pages = Math.max(1, Math.ceil((end - start) / limit));
    if (!current && (pos < end || (pos === end && brk < 0))) {
      const within = Math.min(pages - 1, Math.floor((pos - start) / limit));
      current = total + within + 1;
    }
    total += pages;
    if (brk < 0 || brk + 1 >= text.length) break;
    start = brk + 1;
  }
  return { page: current || Math.max(1, total), total: Math.max(1, total) };
}

export function pageLabel(page, total) {
  if (!Number.isFinite(page) || page < 1) return "";
  return Number.isFinite(total) && total >= page
    ? page + " / " + total
    : String(page);
}

// 返回书签每书一枚，只由读者主动插入、移动或取下；查看笔记、AI 记录、
// 彩签与译文都不改它。自动进度单独保存 position 与 positionQuote。
import { capturePoint } from "./locator.js";

// 首次点击插入，再次点击「移到此页」沿用同一枚书签，不产生第二枚。
export function nextBookmark(previous, text, offset, options = {}) {
  const now = options.now ?? Date.now();
  const point = capturePoint(text, offset);
  if (previous) return { ...previous, ...point, movedAt: now };
  return {
    id: options.id ?? crypto.randomUUID(),
    ...point,
    created: now,
  };
}

export function bookmarkVisible(bookmark, start, end) {
  if (!bookmark || bookmark.unlocated) return false;
  return bookmark.start >= start && bookmark.start < end;
}

export function bookmarkQuote(bookmark, text, length = 60) {
  if (!bookmark || bookmark.unlocated) return "";
  return text.slice(bookmark.start, Math.min(text.length, bookmark.start + length));
}

// 自动进度只写自己的两个字段，避免连带改写书签与彩签。
export function progressPatch(text, offset) {
  const start = Math.max(0, Math.min(text.length, Math.floor(Number(offset) || 0)));
  return { position: start, positionQuote: text.slice(start, start + 40) };
}

// 书内检索的纯逻辑：直接在原文上顺序扫描，不建索引、不改写任何记录。
// 结果按原文顺序给出字位、所属章节与上下文片段；长书只限制渲染条数，
// 命中总数仍按全文统计，便于核对条数与顺序。
import { chapterAt } from "./chapters.js";

export const RESULT_LIMIT = 300;
export const QUERY_MAX = 60;
export const CONTEXT_CHARS = 36;

export function normalizeQuery(value) {
  return typeof value === "string" ? value.trim().slice(0, QUERY_MAX) : "";
}

// 大小写折叠只在长度不变时生效，避免个别字符改变长度后字位错位。
function fold(value) {
  const lower = value.toLowerCase();
  return lower.length === value.length ? lower : value;
}

const squeeze = (value) => value.replace(/\s+/g, " ");

// 片段尽量落在换行处，避免从半个词开始；匹配本身原样保留。
export function clipContext(text, start, end, radius = CONTEXT_CHARS) {
  let from = Math.max(0, start - radius);
  let to = Math.min(text.length, end + radius);
  const beforeBreak = text.lastIndexOf("\n", start);
  if (beforeBreak >= from) from = beforeBreak + 1;
  const afterBreak = text.indexOf("\n", end);
  if (afterBreak !== -1 && afterBreak <= to) to = afterBreak;
  return {
    before: squeeze(text.slice(from, start)),
    match: text.slice(start, end),
    after: squeeze(text.slice(end, to)),
  };
}

// 同一关键词不重叠计数（"aa" 在 "aaa" 里算 1 处），与常见阅读器的「查找到处」一致。
export function findInText(
  value,
  query,
  { chapters = [], limit = RESULT_LIMIT, context = CONTEXT_CHARS } = {},
) {
  const text = typeof value === "string" ? value : "";
  const needle = normalizeQuery(query);
  const result = { query: needle, total: 0, items: [], truncated: false };
  if (!text || !needle) return result;
  const hay = fold(text);
  const pin = fold(needle);
  const step = Math.max(1, pin.length);
  for (let at = hay.indexOf(pin); at !== -1; at = hay.indexOf(pin, at + step)) {
    result.total++;
    if (result.items.length >= limit) continue;
    const end = at + pin.length;
    result.items.push({
      start: at,
      end,
      chapter: chapterAt(chapters, at).title,
      ...clipContext(text, at, end, context),
    });
  }
  result.truncated = result.total > result.items.length;
  return result;
}

// 原文定位的真值只有「书籍内容标识 + 原文字位」。
// 引文与前后少量字符只作辅助：唯一命中且上下文可信时采用，否则放弃并交回读者。
// 这里保持纯函数，便于脱离界面单测。

export const CONTEXT = 16;
export const MIN_QUOTE = 4;
export const MIN_SCORE = 8;

function clamp(value, low, high) {
  return Math.max(low, Math.min(high, value));
}

// 记录一处定位：字位为真值，引文与前后文用于字位失效后的辅助恢复。
export function capture(text, start, end, context = CONTEXT) {
  const from = clamp(Math.floor(Number(start) || 0), 0, text.length);
  const to = clamp(Math.floor(Number(end) || 0), from, text.length);
  return {
    start: from,
    end: to,
    quote: text.slice(from, to),
    before: text.slice(Math.max(0, from - context), from),
    after: text.slice(to, Math.min(text.length, to + context)),
  };
}

// 彩签与返回书签只记一个落点：引文取落点后的一小段，跳转仍用 start。
export function capturePoint(text, start, length = 24, context = CONTEXT) {
  const from = clamp(Math.floor(Number(start) || 0), 0, text.length);
  return capture(text, from, Math.min(text.length, from + length), context);
}

function sideScore(text, at, quoteLength, before, after, context) {
  const maxBefore = Math.min(before.length, context);
  let beforeScore = 0;
  while (
    beforeScore < maxBefore &&
    text[at - 1 - beforeScore] === before[before.length - 1 - beforeScore]
  )
    beforeScore++;
  const maxAfter = Math.min(after.length, context);
  let afterScore = 0;
  while (
    afterScore < maxAfter &&
    text[at + quoteLength + afterScore] === after[afterScore]
  )
    afterScore++;
  return beforeScore + afterScore;
}

export function locate(text, anchor = {}, options = {}) {
  const context = options.context ?? CONTEXT;
  const minQuote = options.minQuote ?? MIN_QUOTE;
  const minScore = options.minScore ?? MIN_SCORE;
  const quote = typeof anchor.quote === "string" ? anchor.quote : "";
  const start = Number.isInteger(anchor.start) ? anchor.start : -1;
  const end = Number.isInteger(anchor.end) ? anchor.end : -1;
  const offsetsValid = start >= 0 && end >= start && end <= text.length;
  if (quote && offsetsValid && text.slice(start, end) === quote)
    return { status: "exact", start, end, quote, confidence: 1 };
  // 完全没有引文的旧记录才允许沿用旧字位。
  if (!quote) {
    if (offsetsValid)
      return { status: "legacy", start, end, quote, confidence: null };
    return { status: "missing", reason: "no-quote" };
  }
  // 引文过短时不做模糊匹配；原字位上的文字已不是这段引文，就不能再沿用旧位置。
  if (quote.length < minQuote)
    return { status: "missing", reason: "quote-too-short" };
  const hits = [];
  for (let at = text.indexOf(quote); at !== -1; at = text.indexOf(quote, at + 1))
    hits.push(at);
  if (!hits.length) return { status: "missing", reason: "quote-not-found" };
  if (hits.length === 1)
    return {
      status: "fuzzy",
      start: hits[0],
      end: hits[0] + quote.length,
      quote,
      confidence: 1,
      reason: "unique-quote",
    };
  const before = typeof anchor.before === "string" ? anchor.before : "";
  const after = typeof anchor.after === "string" ? anchor.after : "";
  const scored = hits
    .map((at) => ({
      start: at,
      end: at + quote.length,
      score: sideScore(text, at, quote.length, before, after, context),
    }))
    .sort((a, b) => b.score - a.score || a.start - b.start);
  const best = scored[0];
  const tied = scored.filter((item) => item.score === best.score).length;
  if (tied === 1 && best.score >= minScore)
    return {
      status: "fuzzy",
      start: best.start,
      end: best.end,
      quote,
      confidence: Math.min(1, best.score / (2 * context)),
      reason: "context-match",
    };
  return {
    status: "ambiguous",
    quote,
    candidates: scored.slice(0, 3),
    reason: "several-matches",
  };
}

// 自动进度单独存 position 与 positionQuote，不与彩签、返回书签共用字段。
export function relocatePosition(text, position, quote) {
  const value = clamp(Math.floor(Number(position) || 0), 0, text.length);
  if (!quote) return value;
  const end = Math.min(text.length, value + quote.length);
  const result = locate(text, { start: value, end, quote });
  if (result.status === "fuzzy") return result.start;
  if (result.status === "missing" || result.status === "ambiguous") return value;
  return value;
}

// 彩签、返回书签、勾画、AI 回答各自独立定位，互不借用字段。
export function relocateAll(
  text,
  {
    tags = [],
    bookmark = null,
    marks = [],
    answers = [],
    position = 0,
    positionQuote = "",
  } = {},
) {
  const moved = [];
  const lost = { tags: 0, marks: 0, answers: 0, bookmark: false };
  const markLost = (kind) => {
    if (kind === "bookmark") lost.bookmark = true;
    else if (kind === "tag") lost.tags++;
    else if (kind === "mark") lost.marks++;
    else lost.answers++;
  };
  const relocate = (record, kind) => {
    const result = locate(text, record);
    if (result.status === "fuzzy") {
      moved.push({
        kind,
        id: record.id,
        start: result.start,
        end: result.end,
      });
      return { ...record, start: result.start, end: result.end };
    }
    if (result.status === "missing" || result.status === "ambiguous") {
      markLost(kind);
      return { ...record, unlocated: true };
    }
    return record;
  };
  return {
    tags: tags.map((tag) => relocate(tag, "tag")),
    bookmark: bookmark ? relocate(bookmark, "bookmark") : null,
    marks: marks.map((mark) => relocate(mark, "mark")),
    answers: answers.map((answer) => relocate(answer, "answer")),
    position: relocatePosition(text, position, positionQuote),
    moved,
    lost,
  };
}

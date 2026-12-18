// 跨书笔记本（画板 N1–N6 / P4）：一本笔记本按主题收录多本书的摘录，也可以单独写想法。
// 摘录条目是独立副本：原书批注与 AI 回答只被抄一份字符串，之后改原书不会动到副本。
// 这里只放归一化、收录字段、来源状态与排序等纯函数，便于脱离界面单测。

export const NOTEBOOK_COVERS = 5; // 复用书架的 5 套封面
export const NOTEBOOK_TITLE_MAX = 40;
export const THOUGHT_MAX = 2000;
export const COPY_QUOTE_MAX = 4000;
export const COPY_ANSWER_MAX = 4000;
export const COPY_ANSWER_COUNT = 10;

const clampIndex = (value, count) =>
  Number.isInteger(value) ? Math.min(count - 1, Math.max(0, value)) : 0;
const string = (value, max = Infinity) =>
  typeof value === "string" ? value.slice(0, max) : "";
const time = (value) => (Number.isFinite(value) ? value : 0);
const int = (value, fallback = 0) =>
  Number.isFinite(value) ? Math.max(0, Math.floor(value)) : fallback;

// 空名不能保存；读取时把越界封面收回 5 套之内，避免旧数据让界面没有封面。
export function normalizeNotebook(value) {
  if (!value || typeof value !== "object") return null;
  const id = string(value.id);
  if (!id) return null;
  const title = string(value.title).trim().slice(0, NOTEBOOK_TITLE_MAX);
  const created = time(value.created);
  const updatedAt = time(value.updatedAt) || created;
  return {
    id,
    title: title || "未命名笔记本",
    cover: clampIndex(value.cover, NOTEBOOK_COVERS),
    created,
    updatedAt,
    lastUsedAt: time(value.lastUsedAt) || updatedAt,
  };
}

function normalizeAnswer(value) {
  if (!value || typeof value !== "object") return null;
  const question = string(value.question, COPY_ANSWER_MAX).trim();
  const summary = string(value.summary, COPY_ANSWER_MAX).trim();
  const detail = string(value.detail, COPY_ANSWER_MAX).trim();
  if (!question && !summary && !detail) return null;
  return {
    question,
    summary,
    detail,
    mode: string(value.mode, 24),
    created: time(value.created),
  };
}

// 想法没有原文锚点；摘录必须带原句。两者同仓不同 kind，列表按创建时间从新到旧。
export function normalizeCopy(value) {
  if (!value || typeof value !== "object") return null;
  const id = string(value.id);
  const notebook = string(value.notebook);
  if (!id || !notebook) return null;
  const created = time(value.created);
  const updatedAt = time(value.updatedAt) || created;
  if (value.kind === "thought") {
    const body = string(value.body, THOUGHT_MAX).trim();
    if (!body) return null;
    return { id, notebook, kind: "thought", body, created, updatedAt };
  }
  const quote = string(value.quote, COPY_QUOTE_MAX);
  if (!quote.trim()) return null;
  const start = int(value.start);
  const end = Math.max(start, int(value.end, start));
  const answers = (Array.isArray(value.answers) ? value.answers : [])
    .map(normalizeAnswer)
    .filter(Boolean)
    .slice(0, COPY_ANSWER_COUNT);
  const note = string(value.note, COPY_ANSWER_MAX).trim();
  return {
    id,
    notebook,
    kind: "copy",
    book: string(value.book),
    bookTitle: string(value.bookTitle, 120) || "未命名书籍",
    cover: clampIndex(value.cover, NOTEBOOK_COVERS),
    start,
    end,
    quote,
    before: string(value.before, 64),
    after: string(value.after, 64),
    textLength: Number.isFinite(value.textLength)
      ? Math.max(0, Math.floor(value.textLength))
      : null,
    note,
    answers,
    created,
    updatedAt,
  };
}

// 收录时把原句、书名、位置、个人批注与 AI 回答抄成副本；不保留勾画 ID，避免日后被原记录牵连。
export function buildCopy({
  id,
  notebook,
  book,
  text = "",
  mark,
  answers = [],
  withNote = true,
  withAnswer = false,
  now = Date.now(),
}) {
  const start = int(mark?.start);
  const end = Math.max(start, int(mark?.end, start));
  const quote = string(mark?.quote) || string(text.slice(start, end));
  return normalizeCopy({
    id,
    notebook,
    kind: "copy",
    book: string(book?.id),
    bookTitle: string(book?.title, 120),
    cover: book?.cover ?? 0,
    start,
    end,
    quote,
    before: string(mark?.before, 64) || string(text.slice(Math.max(0, start - 16), start)),
    after: string(mark?.after, 64) || string(text.slice(end, end + 16)),
    textLength: text ? text.length : Number.isFinite(book?.textLength) ? book.textLength : null,
    note: withNote ? string(mark?.note).trim() : "",
    answers: withAnswer
      ? answers.map((answer) => ({
          question: answer?.question,
          summary: answer?.summary,
          detail: answer?.detail,
          mode: answer?.mode,
          created: answer?.created,
        }))
      : [],
    created: now,
    updatedAt: now,
  });
}

export function buildThought({ id, notebook, body, now = Date.now() }) {
  return normalizeCopy({
    id,
    notebook,
    kind: "thought",
    body,
    created: now,
    updatedAt: now,
  });
}

// 收录面板的默认勾选：有批注就有，有回答就有；读者可逐项取消。
export function collectOptions(mark, answers = []) {
  const note = typeof mark?.note === "string" ? mark.note.trim() : "";
  const usable = answers.filter((answer) => answer && answer.status !== "pending");
  return {
    hasNote: !!note,
    note,
    hasAnswer: usable.length > 0,
    answers: usable,
    answerCount: usable.length,
  };
}

// 同一本、同一原句、同样的副本内容才算重复；同一句的批注层与回答层可各收一条。
// 来源书换版本后位置不同也视为新条目。
export function findDuplicate(
  copies = [],
  { notebook, book, start, end, quote, note = "", answers = [] },
) {
  const signature = (value) =>
    JSON.stringify({
      note: String(value.note ?? "").trim(),
      answers: (value.answers ?? []).map((answer) => [
        String(answer.question ?? ""),
        String(answer.detail || answer.summary || ""),
      ]),
    });
  const wanted = JSON.stringify({
    note: String(note ?? "").trim(),
    answers: (answers ?? []).map((answer) => [
      String(answer.question ?? ""),
      String(answer.detail || answer.summary || ""),
    ]),
  });
  return (
    copies.find(
      (copy) =>
        copy.kind !== "thought" &&
        copy.notebook === notebook &&
        copy.book === book &&
        copy.start === start &&
        copy.end === end &&
        copy.quote === quote &&
        signature(copy) === wanted,
    ) ?? null
  );
}

// 来源状态只看书籍记录，不改副本；正文是否对得上由 locator 在跳转时确认。
export function copyStatus(copy, source) {
  if (!source)
    return {
      code: "missing",
      label: "来源书已不在本机",
      hint: "摘录仍可阅读；重新导入同一文件后即可回到原句。",
    };
  if (source.removed)
    return {
      code: "removed",
      label: "来源书已移出书架",
      hint: "摘录副本仍可阅读；重新导入同一文件后即可回到原句。",
    };
  if (source.pendingText)
    return {
      code: "waiting",
      label: "来源书等待导入正文",
      hint: "阅读记录已保留；导入同一文件后即可回到原句。",
    };
  if (
    Number.isFinite(copy?.textLength) &&
    Number.isFinite(source.textLength) &&
    copy.textLength !== source.textLength
  )
    return {
      code: "changed",
      label: "来源书正文长度已变化",
      hint: "跳转时会按原句重新查找；找不到就保留副本，不改动来源书。",
    };
  return { code: "ready", label: "", hint: "" };
}

// 最近使用的一本优先；没有使用记录时按创建时间从新到旧补足。
export function sortNotebooks(list = []) {
  return [...list].sort(
    (a, b) =>
      (b.lastUsedAt ?? b.updatedAt ?? 0) - (a.lastUsedAt ?? a.updatedAt ?? 0) ||
      (b.created ?? 0) - (a.created ?? 0),
  );
}

export function lastNotebook(list = []) {
  return sortNotebooks(list)[0] ?? null;
}

export function sortEntries(list = []) {
  return [...list].sort((a, b) => (b.created ?? 0) - (a.created ?? 0));
}

export function notebookCounts(entries = []) {
  return {
    copies: entries.filter((entry) => entry.kind !== "thought").length,
    thoughts: entries.filter((entry) => entry.kind === "thought").length,
  };
}

export function notebookSummary(entries = []) {
  const counts = notebookCounts(entries);
  const parts = [];
  if (counts.copies) parts.push("摘录 " + counts.copies + " 条");
  if (counts.thoughts) parts.push("想法 " + counts.thoughts + " 条");
  return parts.length ? parts.join(" · ") : "还没有内容";
}

// 换封面与改名只动显示字段，条目的副本与来源位置不动。
export function notebookPatch(value, fields = {}) {
  const notebook = normalizeNotebook(value);
  if (!notebook) return null;
  return {
    ...notebook,
    title:
      fields.title === undefined
        ? notebook.title
        : string(fields.title).trim().slice(0, NOTEBOOK_TITLE_MAX) ||
          notebook.title,
    cover:
      fields.cover === undefined
        ? notebook.cover
        : clampIndex(fields.cover, NOTEBOOK_COVERS),
    updatedAt: fields.updatedAt ?? Date.now(),
  };
}

// 阅读数据备份与恢复的纯逻辑：只处理书目元数据、彩签、返回书签、进度、
// 勾画、整书信笺、AI 回答、跨书笔记本与其独立条目，不导出正文、翻译缓存或密钥。
// 导入前只做计划，写入交给事务。
// 日常导出包含「已移出但保留阅读记录」的书；用户主动清空的记录不导出。
// 迁移前/恢复前自动备份存放在独立的 backups 仓，不进入日常导出。

import { normalizeLetter } from "./letter.js";
import { normalizeCopy, normalizeNotebook } from "./notebook.js";

export const FORMAT = "kaijuan.reading-data";
export const VERSION = 1;

const isBookId = (value) => typeof value === "string" && value.length >= 8;
// 主动清空后只留 { id, removed: true } 作为防重建墓碑，没有书名与记录。
const isClearedTombstone = (book) => !!book.removed && !book.title;

export function createExport(
  { books = [], marks = [], notebooks = [], copies = [] } = {},
  { now = Date.now(), includeRemoved = true } = {},
) {
  const kept = books.filter(
    (book) =>
      !book.removed || (includeRemoved && !!book.title && !isClearedTombstone(book)),
  );
  const ids = new Set(kept.map((book) => book.id));
  const records = marks
    .filter((mark) => ids.has(mark.book))
    .map((mark) => ({ ...mark }));
  // 已并入钢笔的旧荧光记录：目标钢笔批注已被读者删除时，导出不再保留旧文字，
  // 并补写墓碑，避免后续迁移或恢复把已删除的批注带回来。
  const present = new Set(records.map((record) => record.id));
  for (const record of records) {
    if (
      record.tool === "marker" &&
      record.migratedTo &&
      !present.has(record.migratedTo) &&
      record.note
    ) {
      record.note = "";
      record.noteRemovedAt = record.noteRemovedAt || now;
    }
  }
  // 笔记本与条目独立于书籍存放：来源书移出后副本仍随备份导出。
  const keptNotebooks = notebooks.map(normalizeNotebook).filter(Boolean);
  const notebookIds = new Set(keptNotebooks.map((notebook) => notebook.id));
  const keptCopies = copies
    .map(normalizeCopy)
    .filter((copy) => copy && notebookIds.has(copy.notebook));
  return {
    format: FORMAT,
    version: VERSION,
    exportedAt: now,
    books: kept.map((book) => ({
      id: book.id,
      title: book.title,
      cover: book.cover ?? 0,
      created: book.created ?? now,
      position: book.position ?? 0,
      positionQuote: book.positionQuote ?? "",
      tags: Array.isArray(book.tags) ? book.tags : [],
      bookmark: book.bookmark ?? null,
      appearance: book.appearance ?? null,
      // 整书信笺挂在书籍记录上：保留记录的书会连同信笺一起导出。
      letter: normalizeLetter(book.letter),
      schema: book.schema ?? 1,
      textLength: book.textLength ?? null,
      pendingText: !!book.pendingText,
      removed: !!book.removed,
    })),
    records,
    notebooks: keptNotebooks,
    copies: keptCopies,
  };
}

export function summarizeExport(payload = {}) {
  const books = payload.books ?? [];
  const records = payload.records ?? [];
  const copies = payload.copies ?? [];
  const summary = {
    books: books.length,
    removed: 0,
    tags: 0,
    bookmarks: 0,
    progresses: 0,
    letters: 0,
    marks: 0,
    answers: 0,
    notebooks: (payload.notebooks ?? []).length,
    copies: copies.filter((copy) => copy.kind !== "thought").length,
    thoughts: copies.filter((copy) => copy.kind === "thought").length,
    bytes: 0,
  };
  for (const book of books) {
    if (book.removed) summary.removed++;
    summary.tags += Array.isArray(book.tags) ? book.tags.length : 0;
    if (book.bookmark) summary.bookmarks++;
    if (book.position > 0) summary.progresses++;
    if (normalizeLetter(book.letter)) summary.letters++;
  }
  for (const record of records) {
    if (record.kind === "answer") summary.answers++;
    else summary.marks++;
  }
  summary.bytes = new TextEncoder().encode(JSON.stringify(payload)).length;
  return summary;
}

export function readExport(text) {
  let payload;
  try {
    payload = JSON.parse(text);
  } catch {
    throw Error("备份文件不是有效的 JSON。");
  }
  if (payload?.format !== FORMAT) throw Error("这不是开卷导出的阅读数据。");
  if (payload.version !== VERSION)
    throw Error("备份版本不受支持（" + payload.version + "）。");
  if (!Array.isArray(payload.books) || !Array.isArray(payload.records))
    throw Error("备份内容不完整。");
  for (const book of payload.books)
    if (!isBookId(book?.id)) throw Error("备份中有书籍缺少内容标识。");
  for (const record of payload.records)
    if (!isBookId(record?.id) || !isBookId(record?.book))
      throw Error("备份中有记录缺少书籍标识。");
  // 旧版备份没有笔记本字段，按空处理；新版字段存在时必须结构完整。
  if (payload.notebooks !== undefined && !Array.isArray(payload.notebooks))
    throw Error("备份中的笔记本内容不完整。");
  if (payload.copies !== undefined && !Array.isArray(payload.copies))
    throw Error("备份中的摘录条目内容不完整。");
  for (const notebook of payload.notebooks ?? [])
    if (!normalizeNotebook(notebook)) throw Error("备份中有笔记本缺少标识。");
  for (const copy of payload.copies ?? [])
    if (!normalizeCopy(copy)) throw Error("备份中有摘录条目缺少标识或内容。");
  return payload;
}

const stable = (value) =>
  JSON.stringify(value, Object.keys(value ?? {}).sort());

function sameRecord(a, b) {
  try {
    return stable(a) === stable(b);
  } catch {
    return false;
  }
}

function sameTag(a, b) {
  return (
    (a.start ?? null) === (b.start ?? null) &&
    (a.end ?? null) === (b.end ?? null) &&
    String(a.name ?? "") === String(b.name ?? "")
  );
}

// 已存在的书按类型补齐：彩签按 id 补缺、书签与进度仅在缺失时补。
// 同 id 内容不同一律保留本机，并把原因写入 conflicts，不静默跳过。
function mergeBook(local, backup, conflicts) {
  const updates = {};
  const filled = { tags: 0, bookmarks: 0, progresses: 0, letters: 0 };
  const localTags = Array.isArray(local.tags) ? local.tags : [];
  const backupTags = Array.isArray(backup.tags) ? backup.tags : [];
  const byId = new Map(
    localTags.filter((tag) => tag?.id).map((tag) => [tag.id, tag]),
  );
  const additions = [];
  for (const tag of backupTags) {
    if (!tag?.id) {
      // 没有 id 的旧彩签按位置与名称判重，避免重复恢复。
      if (!localTags.some((item) => sameTag(item, tag))) additions.push(tag);
      continue;
    }
    const current = byId.get(tag.id);
    if (!current) {
      additions.push(tag);
      continue;
    }
    if (stable(current) !== stable(tag))
      conflicts.push({
        id: tag.id,
        kind: "tag",
        reason: "彩签「" + (tag.name || "书签") + "」内容不同，保留本机",
      });
  }
  if (additions.length) {
    updates.tags = [...localTags, ...additions];
    filled.tags = additions.length;
  }
  if (!local.bookmark && backup.bookmark) {
    updates.bookmark = backup.bookmark;
    filled.bookmarks = 1;
  } else if (
    local.bookmark &&
    backup.bookmark &&
    stable(local.bookmark) !== stable(backup.bookmark)
  )
    conflicts.push({
      id: local.bookmark.id || backup.bookmark.id || "bookmark",
      kind: "bookmark",
      reason: "返回书签位置不同，保留本机",
    });
  if (!(Number(local.position) > 0) && Number(backup.position) > 0) {
    updates.position = backup.position;
    updates.positionQuote = backup.positionQuote || local.positionQuote || "";
    filled.progresses = 1;
  }
  // 外观本机没有时按备份补上；已有外观一律保留本机选择。
  if (!local.appearance && backup.appearance)
    updates.appearance = backup.appearance;
  // 整书信笺同样只补缺失：本机已有信笺时不覆盖，内容不同写入冲突清单。
  const localLetter = normalizeLetter(local.letter);
  const backupLetter = normalizeLetter(backup.letter);
  if (!localLetter && backupLetter) {
    updates.letter = backupLetter;
    filled.letters = 1;
  } else if (
    localLetter &&
    backupLetter &&
    stable(localLetter) !== stable(backupLetter)
  )
    conflicts.push({
      id: local.id || backup.id || "letter",
      kind: "letter",
      reason: "整书信笺内容不同，保留本机",
    });
  return { updates, filled };
}

// 恢复只补缺失的数据：同 ID 已存在且内容一致视为已恢复，内容不同一律保留本机。
export function planImport(
  payload,
  { books = [], marks = [], textIds = [], notebooks = [], copies = [] } = {},
) {
  const shelf = new Map(books.map((book) => [book.id, book]));
  const saved = new Map(marks.map((mark) => [mark.id, mark]));
  const inPayload = new Set((payload.books ?? []).map((book) => book.id));
  const withText = new Set(textIds);
  const blocked = new Set(
    books.filter(isClearedTombstone).map((book) => book.id),
  );
  const savedNotebooks = new Map(
    notebooks.map((notebook) => [notebook.id, notebook]),
  );
  const savedCopies = new Map(copies.map((copy) => [copy.id, copy]));
  const payloadNotebooks = payload.notebooks ?? [];
  const payloadCopies = payload.copies ?? [];
  const plan = {
    booksToAdd: [],
    booksExisting: [],
    bookUpdates: [],
    recordsToAdd: [],
    recordsExisting: [],
    notebooksToAdd: [],
    notebooksExisting: [],
    copiesToAdd: [],
    copiesExisting: [],
    conflicts: [],
    filled: { tags: 0, bookmarks: 0, progresses: 0, letters: 0 },
  };
  for (const book of payload.books ?? []) {
    if (blocked.has(book.id)) {
      plan.conflicts.push({
        id: book.id,
        kind: "book",
        reason: "这本书在本机已主动清空，保留清空状态",
      });
      continue;
    }
    const local = shelf.get(book.id);
    if (local) {
      plan.booksExisting.push(book);
      const { updates, filled } = mergeBook(local, book, plan.conflicts);
      if (Object.keys(updates).length) {
        plan.bookUpdates.push({ ...local, ...updates });
        plan.filled.tags += filled.tags;
        plan.filled.bookmarks += filled.bookmarks;
        plan.filled.progresses += filled.progresses;
        plan.filled.letters += filled.letters;
      }
      continue;
    }
    plan.booksToAdd.push({
      ...book,
      // 已移出但保留记录的书，恢复后仍保持「已移出」状态。
      removed: !!book.removed,
      pendingText: !withText.has(book.id),
    });
  }
  for (const record of payload.records ?? []) {
    if (!inPayload.has(record.book)) {
      plan.conflicts.push({
        id: record.id,
        kind: "record",
        reason: "所属书籍不在备份中，未导入",
      });
      continue;
    }
    if (blocked.has(record.book)) {
      plan.conflicts.push({
        id: record.id,
        kind: "record",
        reason: "所属书籍在本机已主动清空，未恢复这条记录",
      });
      continue;
    }
    const current = saved.get(record.id);
    if (current) {
      if (sameRecord(current, record)) plan.recordsExisting.push(record);
      else
        plan.conflicts.push({
          id: record.id,
          kind: "record",
          reason: "同 ID 记录内容不同，保留本机",
          detail: record.question || record.quote || "",
        });
      continue;
    }
    plan.recordsToAdd.push(record);
  }
  // 笔记本先恢复，随后条目只校验归属；同 ID 内容不同一律保留本机。
  for (const notebook of payloadNotebooks) {
    const current = savedNotebooks.get(notebook.id);
    if (!current) {
      plan.notebooksToAdd.push(notebook);
      continue;
    }
    if (sameRecord(current, notebook)) plan.notebooksExisting.push(notebook);
    else
      plan.conflicts.push({
        id: notebook.id,
        kind: "notebook",
        reason: "同 ID 笔记本内容不同，保留本机",
        detail: notebook.title || "",
      });
  }
  const knownNotebooks = new Set([
    ...savedNotebooks.keys(),
    ...payloadNotebooks.map((notebook) => notebook.id),
  ]);
  for (const copy of payloadCopies) {
    if (!knownNotebooks.has(copy.notebook)) {
      plan.conflicts.push({
        id: copy.id,
        kind: "copy",
        reason: "所属笔记本不在备份中，未导入这条摘录",
      });
      continue;
    }
    const current = savedCopies.get(copy.id);
    if (current) {
      if (sameRecord(current, copy)) plan.copiesExisting.push(copy);
      else
        plan.conflicts.push({
          id: copy.id,
          kind: "copy",
          reason: "同 ID 摘录条目内容不同，保留本机",
          detail: copy.quote || copy.body || "",
        });
      continue;
    }
    plan.copiesToAdd.push(copy);
  }
  return plan;
}

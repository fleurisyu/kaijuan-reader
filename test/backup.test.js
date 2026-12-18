import { test } from "node:test";
import assert from "node:assert/strict";
import {
  FORMAT,
  VERSION,
  createExport,
  planImport,
  readExport,
  summarizeExport,
} from "../public/backup.js";
import { buildCopy, buildThought, normalizeNotebook } from "../public/notebook.js";
import { capture } from "../public/locator.js";

const id = "b".repeat(64);
const other = "c".repeat(64);
const cleared = "e".repeat(64);
const shelf = [
  {
    id,
    title: "旧书",
    cover: 2,
    created: 100,
    position: 33,
    positionQuote: "第三句原文",
    tags: [{ id: "t1", name: "签", start: 12 }],
    bookmark: { id: "bm", start: 18 },
    textLength: 120,
    schema: 1,
  },
  { id: other, title: "另一本", removed: true, tags: [] },
  { id: cleared, removed: true },
];
const records = [
  { id: "m1", book: id, tool: "marker", start: 12, end: 16, note: "" },
  { id: "a1", book: id, kind: "answer", mark: "m1", start: 12, end: 16 },
  { id: "x1", book: other, tool: "pen", start: 0, end: 2 },
];
const payload = createExport({ books: shelf, marks: records }, { now: 500 });

test("日常导出含已移出但保留记录的书，主动清空的墓碑与正文不导出", () => {
  assert.equal(payload.format, FORMAT);
  assert.equal(payload.version, VERSION);
  assert.deepEqual(
    payload.books.map((book) => [book.id, book.removed]),
    [
      [id, false],
      [other, true],
    ],
  );
  assert.deepEqual(
    payload.records.map((record) => record.id),
    ["m1", "a1", "x1"],
  );
  assert.equal(payload.books[0].textLength, 120);
  assert.ok(!("text" in payload.books[0]));
  assert.ok(!payload.books.some((book) => book.id === cleared));
  const json = JSON.stringify(payload);
  assert.ok(!json.includes("正文内容"));
  assert.ok(!("backups" in payload));
});

test("导出范围与体积可预先统计，并区分已移出书籍", () => {
  const summary = summarizeExport(payload);
  assert.equal(summary.books, 2);
  assert.equal(summary.removed, 1);
  assert.equal(summary.tags, 1);
  assert.equal(summary.bookmarks, 1);
  assert.equal(summary.progresses, 1);
  assert.equal(summary.marks, 2);
  assert.equal(summary.answers, 1);
  assert.ok(summary.bytes > 0);
});

test("损坏、伪造或旧版本的备份都被拒绝", () => {
  assert.throws(() => readExport("{"), /JSON/);
  assert.throws(
    () => readExport(JSON.stringify({ ...payload, format: "other" })),
    /开卷/,
  );
  assert.throws(
    () => readExport(JSON.stringify({ ...payload, version: 99 })),
    /版本/,
  );
  assert.throws(
    () => readExport(JSON.stringify({ ...payload, books: [{ title: "无标识" }] })),
    /内容标识/,
  );
  assert.throws(
    () =>
      readExport(
        JSON.stringify({
          ...payload,
          records: [{ id: "m1", book: "" }],
        }),
      ),
    /书籍标识/,
  );
});

test("恢复计划区分新增、已存在与冲突，未知书籍的记录不导入", () => {
  const extra = { id: "m2", book: id, tool: "pen", start: 20, end: 22 };
  const changed = { ...records[1] };
  const orphan = { id: "z1", book: "d".repeat(64), tool: "pen" };
  const imported = {
    ...payload,
    books: [
      { ...payload.books[0] },
      { id: other, title: "另一本", tags: [], position: 0 },
    ],
    records: [records[0], changed, extra, orphan],
  };
  const plan = planImport(imported, {
    books: [{ id: other, title: "本机书" }],
    marks: [{ ...records[0] }, { ...records[1], summary: "本机已有不同内容" }],
  });
  assert.deepEqual(plan.booksToAdd.map((book) => book.id), [id]);
  assert.equal(plan.booksToAdd[0].pendingText, true);
  assert.deepEqual(plan.booksExisting.map((book) => book.id), [other]);
  assert.deepEqual(plan.recordsToAdd.map((record) => record.id), ["m2"]);
  assert.deepEqual(plan.recordsExisting.map((record) => record.id), ["m1"]);
  assert.deepEqual(
    plan.conflicts.map((item) => item.id),
    ["a1", "z1"],
  );
});

test("重复导入同一备份不产生副本", () => {
  const first = planImport(payload, { books: [], marks: [], textIds: [] });
  const state = {
    books: first.booksToAdd,
    marks: first.recordsToAdd,
    textIds: [],
  };
  const second = planImport(payload, state);
  assert.equal(second.booksToAdd.length, 0);
  assert.equal(second.recordsToAdd.length, 0);
  assert.equal(second.booksExisting.length, 2);
  assert.equal(second.recordsExisting.length, 3);
  assert.equal(second.conflicts.length, 0);
});

test("旧版数据可先导出、再完整恢复，各字段互不混用", () => {
  const plan = planImport(payload, { books: [], marks: [], textIds: [id] });
  assert.equal(plan.booksToAdd.length, 2);
  assert.equal(plan.recordsToAdd.length, 3);
  const restored = plan.booksToAdd.find((book) => book.id === id);
  assert.equal(restored.position, 33);
  assert.equal(restored.positionQuote, "第三句原文");
  assert.equal(restored.tags.length, 1);
  assert.equal(restored.bookmark.start, 18);
  assert.equal(restored.pendingText, false);
  assert.equal(restored.textLength, 120);
  assert.equal(restored.removed, false);
});

test("恢复已移出的书时保持「已移出」状态", () => {
  const plan = planImport(payload, { books: [], marks: [], textIds: [] });
  const removedBook = plan.booksToAdd.find((book) => book.id === other);
  assert.equal(removedBook.removed, true);
  assert.equal(removedBook.pendingText, true);
});

test("先重导原书再恢复：书已存在时按类型补齐彩签、书签与进度", () => {
  const local = {
    id,
    title: "旧书",
    tags: [],
    bookmark: null,
    position: 0,
    schema: 2,
    textLength: 120,
  };
  const plan = planImport(payload, {
    books: [local],
    marks: [],
    textIds: [id],
  });
  assert.equal(plan.booksToAdd.length, 1);
  assert.equal(plan.booksExisting.length, 1);
  assert.equal(plan.bookUpdates.length, 1);
  const patch = plan.bookUpdates[0];
  assert.equal(patch.id, id);
  assert.equal(patch.tags.length, 1);
  assert.equal(patch.tags[0].id, "t1");
  assert.equal(patch.bookmark.start, 18);
  assert.equal(patch.position, 33);
  assert.deepEqual(plan.filled, {
    tags: 1,
    bookmarks: 1,
    progresses: 1,
    letters: 0,
  });
  assert.deepEqual(
    plan.recordsToAdd.map((record) => record.id),
    ["m1", "a1", "x1"],
  );
});

test("先恢复备份再重导原书：再次导入不重复补齐，只认已存在记录", () => {
  const first = planImport(payload, { books: [], marks: [], textIds: [] });
  // 模拟恢复后重新导入正文：书保留恢复出的字段，正文补齐。
  const books = first.booksToAdd.map((book) => ({
    ...book,
    pendingText: false,
    textLength: 120,
  }));
  const second = planImport(payload, {
    books,
    marks: first.recordsToAdd,
    textIds: [id, other],
  });
  assert.equal(second.booksToAdd.length, 0);
  assert.equal(second.bookUpdates.length, 0);
  assert.equal(second.recordsToAdd.length, 0);
  assert.equal(second.recordsExisting.length, 3);
});

test("已有数据冲突时保留本机并写明原因，不静默跳过", () => {
  const local = {
    id,
    title: "旧书",
    tags: [{ id: "t1", name: "本机签", start: 30 }],
    bookmark: { id: "bm", start: 99 },
    position: 0,
  };
  const plan = planImport(payload, { books: [local], marks: [] });
  // 冲突字段保留本机，缺失的阅读进度仍要补齐。
  assert.equal(plan.bookUpdates.length, 1);
  assert.equal(plan.bookUpdates[0].position, 33);
  assert.equal(plan.bookUpdates[0].tags[0].name, "本机签");
  assert.equal(plan.bookUpdates[0].bookmark.start, 99);
  const reasons = plan.conflicts.map((item) => item.reason);
  assert.ok(reasons.some((reason) => reason.includes("彩签")));
  assert.ok(reasons.some((reason) => reason.includes("返回书签")));
  assert.ok(reasons.every((reason) => reason.length > 0));
});

test("本机已主动清空的书不再恢复其记录", () => {
  const plan = planImport(payload, {
    books: [{ id: other, removed: true }],
    marks: [],
  });
  assert.equal(plan.booksToAdd.length, 1);
  assert.ok(
    plan.conflicts.some((item) => item.kind === "book" && item.id === other),
  );
  assert.ok(
    plan.conflicts.some((item) => item.kind === "record" && item.id === "x1"),
  );
  assert.ok(!plan.recordsToAdd.some((record) => record.id === "x1"));
});

test("已删除的迁移批注不再从旧荧光记录导出，也不再被迁移恢复", () => {
  const marker = {
    id: "old-marker",
    book: id,
    tool: "marker",
    start: 12,
    end: 16,
    note: "旧荧光里保留的文字",
    migratedTo: "pen:old-marker",
    noteMigratedAt: 100,
  };
  const pen = {
    id: "pen:old-marker",
    book: id,
    tool: "pen",
    start: 12,
    end: 16,
    note: "旧荧光里保留的文字",
    migratedFrom: "old-marker",
  };
  const kept = createExport({ books: [shelf[0]], marks: [marker, pen] }, { now: 900 });
  assert.equal(kept.records.find((item) => item.id === marker.id).note, "旧荧光里保留的文字");
  const removed = createExport({ books: [shelf[0]], marks: [marker] }, { now: 900 });
  const exported = removed.records.find((item) => item.id === marker.id);
  assert.equal(exported.note, "");
  assert.equal(exported.noteRemovedAt, 900);
  const json = JSON.stringify(removed);
  assert.ok(!json.includes("旧荧光里保留的文字"));
});

const notebookText =
  "第一章 雨夜\n\n她把伞靠在门外，仿佛雨还会回来。\f第二章 潮声\n\n信里只写了天气。";
const notebook = normalizeNotebook({
  id: "0".repeat(8) + "-nb",
  title: "地方治理",
  cover: 3,
  created: 100,
  lastUsedAt: 200,
});
const copy = buildCopy({
  id: "copy-1",
  notebook: notebook.id,
  book: other,
  text: notebookText,
  mark: { ...capture(notebookText, 10, 24), note: "副本里的批注" },
  answers: [
    { question: "这句怎么理解？", summary: "停靠。", detail: "把伞立在门边。", created: 30 },
  ],
  withNote: true,
  withAnswer: true,
  now: 400,
});
const thought = buildThought({
  id: "thought-1",
  notebook: notebook.id,
  body: "制度在不同书里各有说法。",
  now: 500,
});

test("阅读数据导出纳入笔记本与摘录副本，来源书移出也照常导出", () => {
  const payload = createExport(
    {
      books: [{ ...shelf[1], title: "另一本", removed: true }],
      marks: [],
      notebooks: [notebook],
      copies: [copy, thought],
    },
    { now: 700 },
  );
  assert.equal(payload.notebooks.length, 1);
  assert.equal(payload.notebooks[0].title, "地方治理");
  assert.equal(payload.copies.length, 2);
  const exported = payload.copies.find((item) => item.id === copy.id);
  assert.equal(exported.quote, copy.quote);
  assert.equal(exported.note, "副本里的批注");
  assert.equal(exported.answers[0].detail, "把伞立在门边。");
  assert.equal(exported.start, 10);
  const summary = summarizeExport(payload);
  assert.equal(summary.notebooks, 1);
  assert.equal(summary.copies, 1);
  assert.equal(summary.thoughts, 1);
  const json = JSON.stringify(payload);
  // 只导出副本里的原句与批注，不夹带整本正文。
  assert.ok(!Object.values(exported).includes(notebookText));
  assert.ok(!json.includes('"text"'));
});

test("没有所属笔记本的孤儿条目不入导出", () => {
  const payload = createExport(
    { books: [], marks: [], notebooks: [notebook], copies: [copy, thought] },
    { now: 700 },
  );
  const orphan = { ...copy, id: "copy-2", notebook: "missing-notebook" };
  const filtered = createExport(
    {
      books: [],
      marks: [],
      notebooks: [notebook],
      copies: [copy, orphan],
    },
    { now: 700 },
  );
  assert.equal(payload.copies.length, 2);
  assert.equal(filtered.copies.length, 1);
  assert.equal(filtered.copies[0].id, copy.id);
});

test("旧版备份没有笔记本字段仍可读取；新版字段损坏会被拒绝", () => {
  const legacy = {
    format: FORMAT,
    version: VERSION,
    exportedAt: 1,
    books: [],
    records: [],
  };
  assert.doesNotThrow(() => readExport(JSON.stringify(legacy)));
  assert.throws(
    () => readExport(JSON.stringify({ ...legacy, notebooks: { id: "x" } })),
    /笔记本/,
  );
  assert.throws(
    () => readExport(JSON.stringify({ ...legacy, copies: [{ id: "bad" }] })),
    /摘录条目/,
  );
});

test("恢复计划补齐缺失笔记本与条目，同 ID 冲突保留本机", () => {
  const incoming = createExport(
    { books: [], marks: [], notebooks: [notebook], copies: [copy, thought] },
    { now: 700 },
  );
  const fresh = planImport(incoming, {});
  assert.deepEqual(fresh.notebooksToAdd.map((item) => item.id), [notebook.id]);
  assert.deepEqual(fresh.copiesToAdd.map((item) => item.id), ["copy-1", "thought-1"]);
  assert.equal(fresh.notebooksExisting.length, 0);

  const localCopy = { ...copy, note: "本机改过的副本" };
  const plan = planImport(incoming, {
    notebooks: [{ ...notebook, title: "本机笔记本" }],
    copies: [localCopy],
  });
  assert.equal(plan.notebooksToAdd.length, 0);
  assert.equal(plan.notebooksExisting.length, 0);
  assert.ok(plan.conflicts.some((item) => item.kind === "notebook"));
  assert.ok(plan.conflicts.some((item) => item.kind === "copy" && item.id === copy.id));
  assert.deepEqual(plan.copiesToAdd.map((item) => item.id), ["thought-1"]);
});

test("孤儿摘录与缺失笔记本一起恢复时不导入，并写明原因", () => {
  const incoming = {
    format: FORMAT,
    version: VERSION,
    exportedAt: 1,
    books: [],
    records: [],
    notebooks: [],
    copies: [copy],
  };
  const plan = planImport(incoming, {});
  assert.equal(plan.copiesToAdd.length, 0);
  assert.ok(plan.conflicts.some((item) => item.kind === "copy"));
  assert.match(plan.conflicts[0].reason, /笔记本/);
});

test("重复导入同一备份不会重复创建笔记本与摘录", () => {
  const first = planImport(payloadWithNotebook, {});
  const second = planImport(payloadWithNotebook, {
    books: first.booksToAdd,
    marks: first.recordsToAdd,
    notebooks: first.notebooksToAdd,
    copies: first.copiesToAdd,
  });
  assert.equal(second.notebooksToAdd.length, 0);
  assert.equal(second.copiesToAdd.length, 0);
  assert.equal(second.notebooksExisting.length, 1);
  assert.equal(second.copiesExisting.length, 2);
});

const payloadWithNotebook = createExport(
  {
    books: [{ ...shelf[1], title: "另一本", removed: true }],
    marks: [],
    notebooks: [notebook],
    copies: [copy, thought],
  },
  { now: 700 },
);

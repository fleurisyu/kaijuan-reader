import { test } from "node:test";
import assert from "node:assert/strict";
import {
  NOTEBOOK_COVERS,
  buildCopy,
  buildThought,
  collectOptions,
  copyStatus,
  findDuplicate,
  lastNotebook,
  normalizeCopy,
  normalizeNotebook,
  notebookPatch,
  notebookSummary,
  sortEntries,
  sortNotebooks,
} from "../public/notebook.js";
import { capture, locate } from "../public/locator.js";

const text =
  "第一章 雨夜\n\n她把伞靠在门外，仿佛雨还会回来。\f第二章 潮声\n\n信里只写了天气。";
const anchor = capture(text, 10, 24);
const book = {
  id: "a".repeat(64),
  title: "雨夜来信",
  cover: 2,
  textLength: text.length,
};

test("笔记本归一化：空名回退、封面收回 5 套、时间字段补齐", () => {
  const item = normalizeNotebook({
    id: "n1",
    title: "   ",
    cover: 99,
    created: 100,
    lastUsedAt: 300,
  });
  assert.equal(item.title, "未命名笔记本");
  assert.equal(item.cover, NOTEBOOK_COVERS - 1);
  assert.equal(item.created, 100);
  assert.equal(item.updatedAt, 100);
  assert.equal(item.lastUsedAt, 300);
  assert.equal(normalizeNotebook({ title: "无标识" }), null);
});

test("默认打开上次使用的一本；没有使用记录时按创建时间从新到旧", () => {
  const list = [
    normalizeNotebook({ id: "a", title: "甲", created: 100, lastUsedAt: 100 }),
    normalizeNotebook({ id: "b", title: "乙", created: 200, lastUsedAt: 500 }),
    normalizeNotebook({ id: "c", title: "丙", created: 300, lastUsedAt: 300 }),
  ];
  assert.equal(lastNotebook(list).id, "b");
  assert.deepEqual(sortNotebooks(list).map((item) => item.id), ["b", "c", "a"]);
  assert.equal(lastNotebook([]), null);
});

test("收录字段：默认保存原句、书名、位置，批注与回答可勾选", () => {
  const mark = {
    ...anchor,
    start: 10,
    end: 24,
    note: "这里的雨是回声。",
    tool: "pen",
  };
  const answers = [
    { question: "「靠」怎么解？", summary: "停靠。", detail: "把伞立在门边。", mode: "解释词义", created: 50, status: "answered" },
  ];
  const full = buildCopy({
    id: "c1",
    notebook: "n1",
    book,
    text,
    mark,
    answers,
    withNote: true,
    withAnswer: true,
    now: 900,
  });
  assert.deepEqual(full, {
    id: "c1",
    notebook: "n1",
    kind: "copy",
    book: book.id,
    bookTitle: "雨夜来信",
    cover: 2,
    start: 10,
    end: 24,
    quote: anchor.quote,
    before: anchor.before,
    after: anchor.after,
    textLength: text.length,
    note: "这里的雨是回声。",
    answers: [
      {
        question: "「靠」怎么解？",
        summary: "停靠。",
        detail: "把伞立在门边。",
        mode: "解释词义",
        created: 50,
      },
    ],
    created: 900,
    updatedAt: 900,
  });
  const bare = buildCopy({
    id: "c2",
    notebook: "n1",
    book,
    text,
    mark,
    answers,
    withNote: false,
    withAnswer: false,
    now: 901,
  });
  assert.equal(bare.note, "");
  assert.deepEqual(bare.answers, []);
});

test("副本独立：之后改原批注与原回答，副本里的字符串不变", () => {
  const mark = { ...anchor, note: "原来的批注", tool: "pen" };
  const answer = { question: "原问题", summary: "原摘要", detail: "原回答" };
  const copy = buildCopy({
    id: "c1",
    notebook: "n1",
    book,
    text,
    mark,
    answers: [answer],
    withNote: true,
    withAnswer: true,
  });
  mark.note = "改过的批注";
  answer.detail = "改过的回答";
  assert.equal(copy.note, "原来的批注");
  assert.equal(copy.answers[0].detail, "原回答");
  assert.ok(!("mark" in copy));
});

test("收录面板只把有内容的批注与已完成的回答列为可勾选", () => {
  const options = collectOptions(
    { note: "  写了一点  " },
    [
      { status: "answered", question: "问" },
      { status: "pending", question: "还没回来" },
    ],
  );
  assert.equal(options.hasNote, true);
  assert.equal(options.note, "写了一点");
  assert.equal(options.hasAnswer, true);
  assert.equal(options.answerCount, 1);
  assert.equal(collectOptions({ note: "  " }, []).hasAnswer, false);
});

test("同本同句同样的副本才判重；批注层与回答层可各收一条", () => {
  const copy = buildCopy({
    id: "c1",
    notebook: "n1",
    book,
    text,
    mark: anchor,
    answers: [{ question: "问", summary: "答", detail: "详解" }],
    withAnswer: true,
  });
  const base = {
    notebook: "n1",
    book: book.id,
    start: anchor.start,
    end: anchor.end,
    quote: anchor.quote,
  };
  assert.equal(
    findDuplicate([copy], {
      ...base,
      answers: [{ question: "问", summary: "答", detail: "详解" }],
    })?.id,
    "c1",
  );
  // 同一句只收原句，或只多带一层批注，都不算重复。
  assert.equal(findDuplicate([copy], base), null);
  assert.equal(findDuplicate([copy], { ...base, note: "另一层批注" }), null);
  assert.equal(findDuplicate([copy], { ...base, notebook: "n2" }), null);
});

test("来源状态：在架可跳、移出可读、等待正文、长度变化逐种说明", () => {
  const copy = buildCopy({ id: "c1", notebook: "n1", book, text, mark: anchor });
  assert.equal(copyStatus(copy, null).code, "missing");
  assert.equal(copyStatus(copy, { ...book, removed: true }).code, "removed");
  assert.equal(copyStatus(copy, { ...book, pendingText: true }).code, "waiting");
  assert.equal(copyStatus(copy, { ...book, textLength: 1 }).code, "changed");
  assert.equal(copyStatus(copy, book).code, "ready");
});

test("跳回定位复用 locator：同文精确命中，改过上下文仍可唯一找回", () => {
  const copy = buildCopy({ id: "c1", notebook: "n1", book, text, mark: anchor });
  const same = locate(text, copy);
  assert.equal(same.status, "exact");
  assert.equal(same.start, anchor.start);

  const shifted = "新增序言\n\n" + text;
  const moved = locate(shifted, copy);
  assert.equal(moved.status, "fuzzy");
  assert.equal(shifted.slice(moved.start, moved.end), anchor.quote);

  // 内容不同的书：同一来源标识下已对不上原句，不得把副本挂到别处。
  const other = "完全无关的另一本书，没有这段雨夜。";
  assert.equal(locate(other, copy).status, "missing");
});

test("想法与摘录同仓不同 kind，空想法不创建", () => {
  const thought = buildThought({ id: "t1", notebook: "n1", body: "  想法  " });
  assert.deepEqual(thought, {
    id: "t1",
    notebook: "n1",
    kind: "thought",
    body: "想法",
    created: thought.created,
    updatedAt: thought.updatedAt,
  });
  assert.equal(buildThought({ id: "t2", notebook: "n1", body: "   " }), null);
  assert.equal(normalizeCopy({ id: "x", notebook: "n1", kind: "thought" }), null);
  assert.equal(normalizeCopy({ id: "x", notebook: "n1", quote: "  " }), null);
});

test("列表按创建时间从新到旧，摘要分别计数摘录与想法", () => {
  const entries = [
    { id: "a", kind: "copy", created: 1 },
    { id: "b", kind: "thought", created: 3 },
    { id: "c", kind: "copy", created: 2 },
  ];
  assert.deepEqual(sortEntries(entries).map((item) => item.id), ["b", "c", "a"]);
  assert.equal(notebookSummary(entries), "摘录 2 条 · 想法 1 条");
  assert.equal(notebookSummary([]), "还没有内容");
});

test("改名与换封面只动显示字段，不改创建时间", () => {
  const item = normalizeNotebook({ id: "n1", title: "旧名", cover: 0, created: 10 });
  const next = notebookPatch(item, { title: "地方治理", cover: 3, updatedAt: 99 });
  assert.equal(next.title, "地方治理");
  assert.equal(next.cover, 3);
  assert.equal(next.created, 10);
  assert.equal(next.updatedAt, 99);
  assert.equal(notebookPatch(item, { title: "  " }).title, "旧名");
});

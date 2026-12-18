import test from "node:test";
import assert from "node:assert/strict";
import {
  NOTES_FORMAT,
  NOTES_VERSION,
  buildBookNotes,
  buildNotebookExport,
  notesFileName,
  renderHtml,
  renderMarkdown,
} from "../public/note-export.js";

const quote = "她把伞靠在门外，仿佛雨还会回来。";

const bookA = {
  id: "a".repeat(64),
  title: "雨夜来信",
  textLength: 200,
};
const bookB = {
  id: "b".repeat(64),
  title: "晚潮来信",
  textLength: 220,
};

const textA = "第一章 雨夜\n\n" + quote + "\n\n渡口只剩一盏灯。";
const textB = "第一章 潮声\n\n" + quote + "\n\n信里只写了天气。";

const penA = {
  id: "pen-a",
  book: bookA.id,
  tool: "pen",
  start: textA.indexOf(quote),
  end: textA.indexOf(quote) + quote.length,
  quote,
  note: "甲书的批注",
  color: 0,
  created: 1,
};
const penB = {
  id: "pen-b",
  book: bookB.id,
  tool: "pen",
  start: textB.indexOf(quote),
  end: textB.indexOf(quote) + quote.length,
  quote,
  note: "乙书的批注",
  color: 1,
  created: 2,
};
const answerA = {
  id: "answer-a",
  kind: "answer",
  book: bookA.id,
  mark: penA.id,
  start: penA.start,
  end: penA.end,
  question: "这句在写什么？",
  summary: "写等待。",
  detail: "伞靠在门外，说明她还没走远。",
  followUp: "可以问：她为什么等？",
  mode: "解释词义",
  created: 3,
};
const tags = [
  { id: "tag-2", name: "渡口", start: textA.indexOf("渡口"), created: 5 },
  { id: "tag-1", name: "雨夜", start: 0, created: 4 },
];
const bookmark = { id: "bm", start: textA.indexOf("渡口") };

test("本书导出包含原文、批注、AI 问答、彩签与阅读位置", () => {
  const model = buildBookNotes({
    book: bookA,
    text: textA,
    marks: [penA],
    answers: [answerA],
    tags,
    bookmark,
    position: textA.indexOf("渡口"),
    chapters: [{ title: "第一章 雨夜", start: 0 }],
    now: 1000,
  });
  assert.equal(model.format, NOTES_FORMAT);
  assert.equal(model.version, NOTES_VERSION);
  assert.equal(model.scope, "book");
  assert.equal(model.book.title, "雨夜来信");
  assert.equal(model.book.id, bookA.id);
  assert.equal(model.counts.groups, 1);
  assert.equal(model.counts.notes, 1);
  assert.equal(model.counts.answers, 1);
  assert.equal(model.counts.tags, 2);
  assert.equal(model.counts.bookmark, 1);
  assert.equal(model.groups[0].quote, quote);
  assert.equal(model.groups[0].notes[0], "甲书的批注");
  assert.equal(model.groups[0].answers[0].summary, "写等待。");
  assert.equal(model.groups[0].chapter, "第一章 雨夜");
  assert.deepEqual(
    model.tags.map((tag) => tag.name),
    ["雨夜", "渡口"],
  );
  assert.equal(model.progress.chapter, "第一章 雨夜");
  assert.equal(model.progress.position, textA.indexOf("渡口"));
  assert.equal(model.bookmark.start, textA.indexOf("渡口"));
});

test("同句原文在两本书里各写各的条目，绝不按原句合并", () => {
  const one = buildBookNotes({ book: bookA, text: textA, marks: [penA], answers: [answerA], now: 10 });
  const two = buildBookNotes({ book: bookB, text: textB, marks: [penB], now: 11 });
  assert.equal(one.groups[0].quote, two.groups[0].quote);
  assert.equal(one.groups[0].notes[0], "甲书的批注");
  assert.equal(two.groups[0].notes[0], "乙书的批注");
  assert.notEqual(one.book.id, two.book.id);
  const htmlOne = renderHtml(one);
  const htmlTwo = renderHtml(two);
  assert.ok(htmlOne.includes("雨夜来信"));
  assert.ok(!htmlOne.includes("晚潮来信"));
  assert.ok(htmlTwo.includes("晚潮来信"));
  assert.ok(!htmlTwo.includes("雨夜来信"));
  assert.ok(!htmlOne.includes("乙书的批注"));
  assert.ok(!htmlTwo.includes("甲书的批注"));
  const mdOne = renderMarkdown(one);
  assert.ok(mdOne.includes("来源：《雨夜来信》"));
  assert.ok(mdOne.includes("甲书的批注"));
  assert.ok(!mdOne.includes("乙书的批注"));
});

test("跨书笔记本导出逐条带来源书名，同句不合并", () => {
  const copies = [
    {
      id: "copy-a",
      notebook: "nb-1",
      kind: "copy",
      book: bookA.id,
      bookTitle: "雨夜来信",
      quote,
      start: penA.start,
      note: "甲书的批注",
      answers: [answerA],
      created: 20,
    },
    {
      id: "copy-b",
      notebook: "nb-1",
      kind: "copy",
      book: bookB.id,
      bookTitle: "晚潮来信",
      quote,
      start: penB.start,
      note: "乙书的批注",
      answers: [],
      created: 21,
    },
    { id: "thought-1", notebook: "nb-1", kind: "thought", body: "单独写的想法。", created: 22 },
  ];
  const model = buildNotebookExport({
    notebook: { id: "nb-1", title: "主题本" },
    entries: copies,
    books: [bookA, bookB],
    now: 30,
  });
  assert.equal(model.scope, "notebook");
  assert.equal(model.counts.copies, 2);
  assert.equal(model.counts.thoughts, 1);
  assert.equal(model.counts.sources, 2);
  assert.equal(model.counts.notes, 2);
  assert.equal(model.counts.answers, 1);
  assert.deepEqual(
    model.sources.map((item) => item.title),
    ["晚潮来信", "雨夜来信"],
  );
  assert.deepEqual(
    model.copies.map((copy) => copy.source),
    ["晚潮来信", "雨夜来信"],
  );
  assert.equal(model.copies[0].note, "乙书的批注");
  assert.equal(model.copies[1].note, "甲书的批注");
  assert.equal(model.copies[1].answers.length, 1);
  const html = renderHtml(model);
  assert.ok(html.includes("晚潮来信") && html.includes("雨夜来信"));
  assert.ok(html.includes("乙书的批注") && html.includes("甲书的批注"));
  assert.ok(html.indexOf("《晚潮来信》") < html.indexOf("《雨夜来信》"));
  const md = renderMarkdown(model);
  assert.ok(md.includes("来源：《晚潮来信》"));
  assert.ok(md.includes("来源：《雨夜来信》"));
  assert.ok(md.includes("单独写的想法"));
});

test("来源书移出后副本仍导出，并标注来源不在本机", () => {
  const model = buildNotebookExport({
    notebook: { id: "nb-1", title: "主题本" },
    entries: [
      {
        id: "copy-x",
        notebook: "nb-1",
        kind: "copy",
        book: "c".repeat(64),
        bookTitle: "已移出的书",
        quote,
        start: 4,
        note: "仍保留的批注",
        created: 1,
      },
    ],
    books: [],
    now: 40,
  });
  assert.equal(model.counts.copies, 1);
  assert.equal(model.sources[0].lost, true);
  assert.equal(model.copies[0].lostSource, true);
  const html = renderHtml(model);
  assert.ok(html.includes("已移出的书"));
  assert.ok(html.includes("我的批注"));
  assert.ok(html.includes("来源书已不在本机"));
});

test("导出文件可离线打开：自包含 HTML 与纯文本 Markdown", () => {
  const model = buildBookNotes({ book: bookA, text: textA, marks: [penA], answers: [answerA], now: 50 });
  const html = renderHtml(model);
  assert.ok(html.startsWith("<!doctype html>"));
  assert.ok(html.includes('<meta charset="utf-8" />'));
  assert.ok(html.includes('content="kaijuan.notes/1"'));
  assert.ok(!/<script/i.test(html), "导出的 HTML 不含脚本");
  assert.ok(!/https?:\/\//.test(html), "导出的 HTML 不含外部地址");
  assert.ok(html.includes("离线"));
  assert.ok(html.includes("&lt;") === false);
  const md = renderMarkdown(model);
  assert.ok(md.startsWith("# 《雨夜来信》阅读笔记"));
  assert.ok(md.includes("> " + quote));
});

test("转义与来源标注：尖括号与引号不破坏结构", () => {
  const model = buildBookNotes({
    book: { id: "d".repeat(64), title: "带<尖括号>的书" },
    text: "第一章\n\n<script>alert(1)</script>",
    marks: [
      {
        id: "m",
        tool: "pen",
        start: 5,
        end: 34,
        quote: "<script>alert(1)</script>",
        note: '批注里有 <b> 与 "引号"',
      },
    ],
    now: 60,
  });
  const html = renderHtml(model);
  assert.ok(html.includes("&lt;script&gt;alert(1)&lt;/script&gt;"));
  assert.ok(!html.includes("<script>alert(1)</script>"));
  assert.ok(html.includes("带&lt;尖括号&gt;的书"));
  assert.ok(html.includes("&quot;引号&quot;"));
});

test("模拟回答不进入导出，空记录不产生空条目", () => {
  const model = buildBookNotes({
    book: bookA,
    text: textA,
    marks: [
      penA,
      { id: "bad", tool: "marker", start: 5, end: 5, quote: "" },
    ],
    answers: [{ id: "mock", kind: "answer", mock: true, start: 0, end: 3 }],
    now: 70,
  });
  assert.equal(model.counts.groups, 1);
  assert.equal(model.counts.answers, 0);
  assert.equal(model.groups[0].answers.length, 0);
});

test("文件名去掉非法字符并保留书名与日期", () => {
  const model = buildBookNotes({ book: { id: "e".repeat(64), title: "雨/夜:来信" }, text: "正文", now: 0 });
  const name = notesFileName(model, "html");
  assert.ok(!/[\\/:*?"<>|]/.test(name));
  assert.ok(name.startsWith("开卷笔记-雨-夜-来信-"));
  assert.ok(name.endsWith(".html"));
  const nb = notesFileName(
    { scope: "notebook", notebook: { title: "主题本" }, exportedAt: 0 },
    "md",
  );
  assert.ok(nb.startsWith("开卷笔记本-主题本-"));
  assert.ok(nb.endsWith(".md"));
});

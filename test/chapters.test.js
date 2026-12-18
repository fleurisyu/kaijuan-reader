import test from "node:test";
import assert from "node:assert/strict";
import {
  MAX_CHAPTERS,
  chapterAt,
  chaptersFor,
  chaptersFromText,
  epubContent,
  normalizeChapters,
} from "../public/chapters.js";

const txt =
  "第一章 雨夜\n\n她把伞靠在门外。\n\n第二章 潮声\n\n信里只写了天气。\n\n第三章 归途\n\n她收起伞。";

test("TXT 按常见章节标题行切分，字位与正文对齐", () => {
  const list = chaptersFromText(txt);
  assert.deepEqual(
    list.map((item) => item.title),
    ["第一章 雨夜", "第二章 潮声", "第三章 归途"],
  );
  assert.equal(list[0].start, 0);
  assert.equal(txt.slice(list[1].start, list[1].start + 5), "第二章 潮");
  assert.equal(txt.slice(list[2].start, list[2].start + 5), "第三章 归");
});

test("前言、序章与显式分页后的标题都能成章", () => {
  const value = "前言\n\n写在最前。\f第1章 起点\n\n正文开始。\f尾声\n\n收束。";
  const list = chaptersFromText(value);
  assert.deepEqual(
    list.map((item) => item.title),
    ["前言", "第1章 起点", "尾声"],
  );
  assert.equal(value.slice(list[2].start, list[2].start + 2), "尾声");
});

test("没有章节标题时按篇幅分段，短文本只给一个正文入口", () => {
  const long = "雨".repeat(25000);
  const list = chaptersFromText(long);
  assert.equal(list.length, 4);
  assert.deepEqual(
    list.map((item) => item.start),
    [0, 8000, 16000, 24000],
  );
  assert.equal(list[0].title, "第 1 段");
  assert.deepEqual(chaptersFromText("只有一句话。"), [{ title: "正文", start: 0 }]);
  assert.deepEqual(chaptersFromText(""), []);
});

test("只有一个标题时保留标题并续上篇幅分段", () => {
  const value = "第一章 开头\n\n" + "雨".repeat(12000);
  const list = chaptersFromText(value);
  assert.equal(list[0].title, "第一章 开头");
  assert.equal(list[0].start, 0);
  assert.ok(list.length >= 2);
  assert.ok(list[1].start >= 8000);
});

test("EPUB 按书脊顺序拼接，目录条目与页内标题都可能成章", () => {
  const pages = [
    { title: "第一章 潮声", text: "潮水漫过石阶。\n\n她把伞收起来。" },
    { title: "第一章 潮声", text: "同名的下一页不重复成章。" },
    { title: "", text: "没有标题的一页并入上一章。" },
    { title: "第二章 归途", text: "她走上桥。" },
  ];
  const content = epubContent(pages);
  assert.equal(
    content.text,
    "潮水漫过石阶。\n\n她把伞收起来。\n\n同名的下一页不重复成章。\n\n没有标题的一页并入上一章。\n\n她走上桥。",
  );
  assert.deepEqual(
    content.chapters.map((item) => item.title),
    ["第一章 潮声", "第二章 归途"],
  );
  assert.equal(content.text.slice(content.chapters[1].start, content.chapters[1].start + 5), "她走上桥。");
  assert.equal(content.text.slice(content.chapters[0].start, content.chapters[0].start + 4), "潮水漫过");
});

test("EPUB 没有可用标题时退回文本切分，不产生空目录", () => {
  const content = epubContent([
    { title: "", text: "第一章 起点\n\n正文一。" },
    { title: "", text: "第二章 转折\n\n正文二。" },
  ]);
  assert.equal(content.chapters.length, 2);
  assert.equal(content.chapters[0].title, "第一章 起点");
  assert.ok(chaptersFromText(content.text).length >= 2);
});

test("章节归一化丢弃越界与重复起止，并在开头补「开篇」", () => {
  const value = [
    { title: "第二章", start: 40 },
    { title: "越界", start: 999 },
    { title: "重复起止", start: 40 },
    { title: "   ", start: 10 },
  ];
  assert.deepEqual(normalizeChapters(value, 100), [
    { title: "开篇", start: 0 },
    { title: "第二章", start: 40 },
  ]);
  assert.deepEqual(normalizeChapters(null), []);
  const many = Array.from({ length: MAX_CHAPTERS + 50 }, (_, i) => ({
    title: "第 " + i + " 节",
    start: i,
  }));
  assert.equal(normalizeChapters(many, MAX_CHAPTERS + 100).length, MAX_CHAPTERS);
});

test("旧书优先用已存章节，不足两条时按正文派生", () => {
  const stored = [
    { title: "第一章 雨夜", start: 0 },
    { title: "第二章 潮声", start: 18 },
  ];
  assert.deepEqual(chaptersFor({ chapters: stored }, txt), stored);
  const derived = chaptersFor({ chapters: [{ title: "只有一章", start: 0 }] }, txt);
  assert.equal(derived.length, 3);
  assert.equal(derived[1].title, "第二章 潮声");
  assert.equal(derived[1].start, txt.indexOf("第二章"));
});

test("按字位查找所在章节，边界落在标题起始处", () => {
  const list = chaptersFromText(txt);
  assert.equal(chapterAt(list, 0).title, "第一章 雨夜");
  assert.equal(chapterAt(list, txt.indexOf("信里")).title, "第二章 潮声");
  assert.equal(chapterAt(list, txt.indexOf("第二章")).title, "第二章 潮声");
  assert.equal(chapterAt(list, txt.length + 99).title, "第三章 归途");
  assert.deepEqual(chapterAt([], 12), { title: "正文", start: 0 });
});

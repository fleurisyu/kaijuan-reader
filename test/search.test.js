import test from "node:test";
import assert from "node:assert/strict";
import { clipContext, findInText, normalizeQuery } from "../public/search.js";
import { chaptersFromText } from "../public/chapters.js";

const text =
  "第一章 雨夜\n\n灯下有一封信，信封上写着天气。\n\n第二章 潮声\n\n灯灭了，她还在等。\n\n灯再次亮起时，渡口已经空了。";

test("结果按原文顺序、字位准确，命中总数覆盖全文", () => {
  const found = findInText(text, "灯", { chapters: chaptersFromText(text) });
  assert.equal(found.total, 3);
  assert.deepEqual(
    found.items.map((item) => item.start),
    [...text.matchAll(/灯/g)].map((match) => match.index),
  );
  assert.equal(found.items[1].chapter, "第二章 潮声");
  assert.equal(found.truncated, false);
});

test("同一关键词不重叠计数，长串不会重复命中", () => {
  assert.equal(findInText("哈哈哈哈哈", "哈哈").total, 2);
  assert.equal(findInText("aaaa", "aa").total, 2);
});

test("英文关键词忽略大小写，字位仍落在原文上", () => {
  const value = "Chapter One\n\nA Lantern by the river.";
  const found = findInText(value, "lantern");
  assert.equal(found.total, 1);
  assert.equal(value.slice(found.items[0].start, found.items[0].end), "Lantern");
});

test("空关键词或空正文不产生结果", () => {
  assert.deepEqual(findInText(text, "   "), {
    query: "",
    total: 0,
    items: [],
    truncated: false,
  });
  assert.equal(findInText("", "灯").total, 0);
  assert.equal(normalizeQuery("  灯  "), "灯");
});

test("结果带所在章节与上下文片段，换行被压成空格", () => {
  const chapters = chaptersFromText(text);
  const found = findInText(text, "天气", { chapters, context: 8 });
  const item = found.items[0];
  assert.equal(item.chapter, "第一章 雨夜");
  assert.equal(item.match, "天气");
  assert.ok(!item.before.includes("\n"));
  assert.ok(!item.after.includes("\n"));
  assert.ok(!item.before.startsWith(" "));
});

test("上下文不跨行，片段从换行之后开始", () => {
  const value = "第一行没有关键词\n第二行有关键词在这里\n第三行";
  const at = value.lastIndexOf("关键词");
  const clip = clipContext(value, at, at + 3, 60);
  assert.equal(clip.before, "第二行有");
  assert.equal(clip.after, "在这里");
});

test("长书高频词只限制渲染条数，总数与顺序仍准确", () => {
  const unit = "雨落在旧城的瓦上，她翻过一页。";
  const long = Array.from({ length: 20000 }, (_, i) => i + "　" + unit).join("\n");
  const started = Date.now();
  const found = findInText(long, "页", { limit: 50 });
  const spent = Date.now() - started;
  assert.equal(found.total, 20000);
  assert.equal(found.items.length, 50);
  assert.equal(found.truncated, true);
  assert.deepEqual(
    found.items.map((item) => item.start),
    [...long.matchAll(/页/g)].slice(0, 50).map((match) => match.index),
  );
  assert.ok(spent < 2000, "百万字级扫描应远快于 2 秒，实际 " + spent + "ms");
});

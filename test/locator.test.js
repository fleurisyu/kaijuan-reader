import { test } from "node:test";
import assert from "node:assert/strict";
import {
  capture,
  capturePoint,
  locate,
  relocateAll,
  relocatePosition,
} from "../public/locator.js";

const text = "第一段原句。第二段原句。她把伞靠在门外，影子落在楼梯上。";

test("定位以字位为真值，引文只作辅助", () => {
  const anchor = capture(text, 6, 9);
  assert.deepEqual(
    { start: anchor.start, end: anchor.end, quote: anchor.quote },
    { start: 6, end: 9, quote: "第二段" },
  );
  assert.equal(locate(text, anchor).status, "exact");
  assert.equal(
    locate(text, { start: 0, end: 6, quote: "不存在的句子" }).status,
    "missing",
  );
});

test("字位失效但引文唯一时改写字位", () => {
  const shifted = "新增的开头。" + text;
  const anchor = capture(text, 6, 12);
  assert.equal(anchor.quote, "第二段原句。");
  const result = locate(shifted, anchor);
  assert.equal(result.status, "fuzzy");
  assert.equal(result.start, 12);
  assert.equal(shifted.slice(result.start, result.end), "第二段原句。");
});

test("多个相似段落必须放弃，不把笔记挂到错误原文", () => {
  const repeated = "春天来了。秋去。\f春天来了。秋来。";
  const anchor = { start: -1, end: 5, quote: "春天来了。" };
  assert.equal(locate(repeated, anchor).status, "ambiguous");
  // 引文过短时不做模糊匹配；原字位已对不上引文，就不沿用旧位置。
  const short = { start: 0, end: 2, quote: "春去" };
  assert.equal(locate(repeated, short).status, "missing");
});

test("前后文可区分重复段落，但两边都不匹配时仍然放弃", () => {
  const repeated = "甲。春天来了。乙。\f丙。春天来了。丁。";
  const second = { ...capture(repeated, 12, 17), start: 0, end: 5 };
  const result = locate(repeated, second);
  assert.equal(result.status, "fuzzy");
  assert.equal(result.start, 12);
  const wrong = locate(repeated, {
    ...second,
    before: "完全不同的前文，完全不同的前文",
    after: "完全不同的后文，完全不同的后文",
  });
  assert.notEqual(wrong.status, "fuzzy");
});

test("引文过短时不凭旧字位沿用，只有完全没有引文才兼容旧记录", () => {
  assert.equal(
    locate(text, { start: 999, end: 1001, quote: "原句" }).status,
    "missing",
  );
  // 字位有效但该位置的文字已不是引文：不能因为引文短就沿用旧位置。
  assert.equal(locate(text, { start: 0, end: 2, quote: "原句" }).status, "missing");
  assert.equal(
    locate(text, { start: 0, end: 2, quote: "第一" }).status,
    "exact",
  );
  assert.equal(locate(text, { start: 0, end: 2, quote: "" }).status, "legacy");
  assert.equal(
    locate(text, { start: 999, end: 1001, quote: "" }).status,
    "missing",
  );
});

test("彩签、返回书签、进度、勾画与回答各自独立定位", () => {
  const shifted = "序言。\f" + text;
  const base = capture(text, 9, 13);
  const result = relocateAll(shifted, {
    tags: [{ id: "tag1", ...capturePoint(text, 6) }],
    bookmark: { id: "mark1", ...capturePoint(text, 9) },
    marks: [{ id: "m1", kind: "marker", ...base }],
    answers: [{ id: "a1", kind: "answer", ...base }],
    position: 6,
    positionQuote: "第二段原句",
  });
  assert.equal(result.tags[0].start, 10);
  assert.equal(result.bookmark.start, 13);
  assert.equal(result.marks[0].start, 13);
  assert.equal(result.answers[0].start, 13);
  assert.equal(result.position, 10);
  assert.equal(result.lost.tags, 0);
  assert.equal(result.moved.length, 4);
});

test("无法确认的记录标记为待处理，不静默改到相似段落", () => {
  const repeated = "春天来了。\f春天来了。";
  const result = relocateAll(repeated, {
    tags: [{ id: "t", start: 1000, end: 1005, quote: "春天来了。" }],
    bookmark: { id: "b", start: 1000, end: 1005, quote: "春天来了。" },
    marks: [{ id: "m", start: 1000, end: 1005, quote: "春天来了。" }],
    answers: [{ id: "a", start: 1000, end: 1005, quote: "春天来了。" }],
    position: 5,
    positionQuote: "春天来了。",
  });
  assert.equal(result.tags[0].unlocated, true);
  assert.equal(result.bookmark.unlocated, true);
  assert.equal(result.marks[0].unlocated, true);
  assert.equal(result.answers[0].unlocated, true);
  assert.deepEqual(result.lost, {
    tags: 1,
    marks: 1,
    answers: 1,
    bookmark: true,
  });
  assert.equal(result.moved.length, 0);
  assert.equal(result.position, 5);
});

test("自动进度只按自己的引文校正，不借用其他字段", () => {
  const shifted = "前言" + text;
  assert.equal(relocatePosition(shifted, 0, ""), 0);
  assert.equal(relocatePosition(shifted, 6, "第二段原句"), 8);
  assert.equal(relocatePosition(shifted, 6, "不存在的句子"), 6);
});

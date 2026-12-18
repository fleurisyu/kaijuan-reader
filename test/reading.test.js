import test from "node:test";
import assert from "node:assert/strict";
import { pageAt, pageLabel, volumeAt, isVolumeHeading } from "../public/reading.js";

const text =
  "第一章 雨夜\n\n她把伞靠在门外，仿佛雨还会回来。\f第二章 潮声\n\n信里只写了天气。\f第三章 归途\n\n她收起伞，走上了桥。";

test("卷名取当前位置所在的标题行", () => {
  assert.equal(volumeAt(text, 0).name, "第一章 雨夜");
  assert.equal(volumeAt(text, text.indexOf("她把伞")).name, "第一章 雨夜");
  assert.equal(volumeAt(text, text.indexOf("第二章") + 4).name, "第二章 潮声");
  assert.equal(volumeAt(text, text.length - 1).name, "第三章 归途");
});

test("没有标题时回落到正文，不凭空造卷名", () => {
  assert.equal(volumeAt("只有一段普通的正文。", 3).name, "正文");
  assert.equal(volumeAt("", 0).name, "正文");
});

test("\\f 分页后的标题也能被识别", () => {
  const value = "前言\f卷三 归途\n\n正文";
  assert.equal(volumeAt(value, value.indexOf("正文")).name, "卷三 归途");
});

test("标题判定只认卷、章、节、回等短行", () => {
  assert.equal(isVolumeHeading("第十二章 渡口"), true);
  assert.equal(isVolumeHeading("卷二"), true);
  assert.equal(isVolumeHeading("Chapter 4"), true);
  assert.equal(isVolumeHeading("她把伞靠在门外，仿佛雨还会回来。"), false);
  assert.equal(isVolumeHeading("第一章"), true);
});

test("显式分页优先，页码与总页数按当前位置计算", () => {
  const first = pageAt(text, 0, 200);
  assert.equal(first.page, 1);
  assert.equal(first.total, 3);
  const second = pageAt(text, text.indexOf("第二章") + 2, 200);
  assert.equal(second.page, 2);
  assert.equal(pageAt(text, text.length - 1, 200).page, 3);
});

test("没有显式分页时按容量估算，页码不越界", () => {
  const long = "字".repeat(2500);
  assert.deepEqual(pageAt(long, 0, 500), { page: 1, total: 5 });
  assert.deepEqual(pageAt(long, 1249, 500), { page: 3, total: 5 });
  assert.deepEqual(pageAt(long, long.length, 500), { page: 5, total: 5 });
  assert.deepEqual(pageAt("", 0, 500), { page: 1, total: 1 });
});

test("页码标签只做展示", () => {
  assert.equal(pageLabel(3, 12), "3 / 12");
  assert.equal(pageLabel(3), "3");
  assert.equal(pageLabel(NaN, 12), "");
});

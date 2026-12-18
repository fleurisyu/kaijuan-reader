import test from "node:test";
import assert from "node:assert/strict";
import {
  describeFailure,
  integritySummary,
  inspectSnapshot,
} from "../public/storage.js";

const quota = () => {
  const error = Error("模拟配额不足");
  error.name = "QuotaExceededError";
  return error;
};
const aborted = () => {
  const error = Error("事务被中止");
  error.name = "AbortError";
  return error;
};

test("配额不足按存储空间分支，并提示输入仍在可重试", () => {
  const info = describeFailure(quota());
  assert.equal(info.code, "quota");
  assert.equal(info.title, "本机存储空间不足");
  assert.match(info.detail, /仍在/);
  assert.equal(info.retry, true);
});

test("事务中断与版本异常不混用同一句文案", () => {
  assert.equal(describeFailure(aborted()).code, "aborted");
  assert.equal(describeFailure(aborted()).title, "保存被中断");
  const version = Error("版本过新");
  version.name = "VersionError";
  assert.equal(describeFailure(version).code, "version");
  assert.match(describeFailure(version).detail, /不会打开或改写/);
  assert.equal(describeFailure(version).retry, false);
});

test("格式异常与未知错误保留真实原因，不再统一说无法保存", () => {
  const bad = Error("记录结构损坏");
  bad.name = "DataError";
  assert.equal(describeFailure(bad).code, "corrupt");
  const unknown = describeFailure(Error("网络断开"), "收进失败");
  assert.equal(unknown.code, "unknown");
  assert.equal(unknown.title, "收进失败");
  assert.match(unknown.detail, /网络断开/);
  assert.equal(describeFailure(undefined, "读取失败").title, "读取失败");
});

test("完整性盘点能区分坏记录、孤立记录与更新版本", () => {
  const issues = inspectSnapshot({
    books: [
      { id: "b".repeat(64), title: "正常的书", schema: 2 },
      { id: "bad-book" },
      { id: "future".repeat(8), title: "新版本", schema: 99 },
    ],
    marks: [
      { id: "m1", book: "b".repeat(64), start: 1, end: 4 },
      { id: "m2", book: "b".repeat(64), start: 4, end: 4 },
      { id: "m3", book: "missing", start: 0, end: 2 },
    ],
    notebooks: [{ id: "n1", title: "笔记本", cover: 0 }],
    copies: [
      { id: "c1", notebook: "n1", kind: "thought", body: "想法" },
      { id: "c2", notebook: "gone", kind: "thought", body: "孤儿" },
    ],
  });
  assert.equal(issues.badBooks.length, 1);
  assert.equal(issues.badMarks.length, 1);
  assert.equal(issues.orphanMarks.length, 1);
  assert.equal(issues.orphanCopies.length, 1);
  assert.equal(issues.futureBooks.length, 1);
  assert.ok(issues.total >= 5);
  const summary = integritySummary(issues);
  assert.match(summary, /无法识别的书籍 1 本/);
  assert.match(summary, /由更新版本保存的书籍 1 本/);
});

test("干净数据不触发启动提示", () => {
  const issues = inspectSnapshot({
    books: [{ id: "b".repeat(64), title: "书", schema: 2 }],
    marks: [{ id: "m1", book: "b".repeat(64), start: 0, end: 2 }],
    notebooks: [],
    copies: [],
  });
  assert.equal(issues.total, 0);
  assert.equal(integritySummary(issues), "");
});

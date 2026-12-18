import { test } from "node:test";
import assert from "node:assert/strict";
import { previousPageStart } from "../public/pagination.js";

test("从长书中间回翻时，每页最多测量 12 次", () => {
  const text = "字".repeat(1000000);
  let end = text.length;
  for (let i = 0; i < 6; i++) {
    let calls = 0;
    const start = previousPageStart(text, end, (part) => {
      calls++;
      return part.length <= 215;
    });
    assert.equal(start, end - 215);
    assert.ok(calls <= 12);
    end = start;
  }
});

test("回翻到显式分页的短页、连续分页与书首", () => {
  const text = "甲乙\f丙\f\f丁";
  const fits = () => true;
  let end = text.length;
  for (const expected of [6, 5, 3, 0, 0]) {
    end = previousPageStart(text, end, fits);
    assert.equal(end, expected);
  }
});

test("回翻时保留完整的生僻字", () => {
  assert.equal(
    previousPageStart("甲𠮷乙", 4, (s) => s.length <= 2),
    1,
  );
});

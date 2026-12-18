import { test } from "node:test";
import assert from "node:assert/strict";
import { markedRuns } from "../public/marks.js";

const pen = { tool: "pen", start: 2, end: 9, note: "批注" };
const marker = { tool: "marker", start: 2, end: 9 };
function spans(items, start = 0, end = 15) {
  return markedRuns(items, start, end).map((r) => [
    r.start,
    r.end,
    !!r.pen,
    !!r.marker,
  ]);
}
test("完全重叠时，与勾画顺序无关，保留两份原始记录", () => {
  for (const items of [
    [pen, marker],
    [marker, pen],
  ]) {
    const runs = markedRuns(items, 0, 15);
    assert.equal(runs.length, 1);
    assert.equal(runs[0].pen, pen);
    assert.equal(runs[0].marker, marker);
  }
});
test("局部重叠、跨页和擦除后均为准确的原文区间", () => {
  const light = { ...marker, start: 6, end: 13 };
  assert.deepEqual(spans([light, pen]), [
    [2, 6, true, false],
    [6, 9, true, true],
    [9, 13, false, true],
  ]);
  assert.deepEqual(spans([light, pen], 7, 11), [
    [7, 9, true, true],
    [9, 11, false, true],
  ]);
  assert.deepEqual(spans([pen]), [[2, 9, true, false]]);
  assert.deepEqual(spans([light]), [[6, 13, false, true]]);
});
test("一条钢笔线可穿过多处荧光标记，相邻笔画各自独立", () => {
  const first = { ...marker, start: 3, end: 5 };
  const second = { ...marker, start: 5, end: 7 };
  const runs = markedRuns([second, pen, first], 0, 15);
  assert.deepEqual(
    runs.map((r) => r.marker),
    [null, first, second, null],
  );
  assert.ok(runs.every((r) => r.pen === pen));
});

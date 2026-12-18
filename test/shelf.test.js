import { test } from "node:test";
import assert from "node:assert/strict";
import {
  MOTION_MS,
  STACK_SIZE,
  rackCount,
  rackOf,
  rackRows,
  clampRack,
  retiredState,
  retiredSummary,
  spineHeight,
  spinePerRow,
  spineTitle,
  tipShift,
  visibleOrders,
} from "../public/shelf.js";

test("叠放只露 5 本，选中书保持在正中", () => {
  assert.deepEqual(visibleOrders(8, 3, false), [-2, -1, 0, 1, 2]);
  assert.equal(visibleOrders(8, 3, false).length, STACK_SIZE);
  assert.deepEqual(visibleOrders(3, 0, false), [-1, 0, 1]);
  assert.deepEqual(visibleOrders(2, 0, false), [-1, 0]);
  assert.deepEqual(visibleOrders(1, 0, false), [0]);
  assert.deepEqual(visibleOrders(0, 0, false), []);
});

test("展开视图给出全部书册的相对位置", () => {
  assert.deepEqual(visibleOrders(4, 1, true), [-1, 0, 1, 2]);
  assert.deepEqual(visibleOrders(1, 0, true), [0]);
});

test("侧边切书的过渡固定为 280ms", () => {
  assert.equal(MOTION_MS, 280);
});

test("已移出书籍的状态与恢复方式逐种区分", () => {
  assert.equal(retiredState({ removed: true }).kind, "removed");
  assert.match(retiredState({ removed: true }).label, /阅读记录保留/);
  assert.equal(retiredState({ removed: true }, true).kind, "sample");
  assert.equal(retiredState({ removed: true }, true).action, "恢复试读书");
  assert.equal(
    retiredState({ removed: true, pendingText: true }).kind,
    "waiting",
  );
  assert.equal(retiredState({ pendingText: true }).kind, "waiting");
  assert.equal(retiredState({}).kind, "active");
});

test("已移出入口的计数文案随数量变化", () => {
  assert.equal(retiredSummary(0), "已移出的书");
  assert.equal(retiredSummary(3), "已移出的书（3）");
});

test("三层书架桌面每层 8 本、窄屏每层 4 本", () => {
  assert.equal(spinePerRow(false), 8);
  assert.equal(spinePerRow(true), 4);
  assert.deepEqual(rackRows(24, 8, 0), [
    [0, 1, 2, 3, 4, 5, 6, 7],
    [8, 9, 10, 11, 12, 13, 14, 15],
    [16, 17, 18, 19, 20, 21, 22, 23],
  ]);
  assert.deepEqual(rackRows(12, 4, 0), [
    [0, 1, 2, 3],
    [4, 5, 6, 7],
    [8, 9, 10, 11],
  ]);
});

test("第 25 本（窄屏第 13 本）另起一架", () => {
  assert.equal(rackCount(24, 8), 1);
  assert.equal(rackCount(25, 8), 2);
  assert.equal(rackCount(12, 4), 1);
  assert.equal(rackCount(13, 4), 2);
  assert.deepEqual(rackRows(25, 8, 1), [[24], [], []]);
  assert.deepEqual(rackRows(13, 4, 1), [[12], [], []]);
  // 越界的架号收敛到最后一架，不会出现空书架。
  assert.deepEqual(rackRows(25, 8, 9), [[24], [], []]);
  assert.equal(rackCount(0, 8), 0);
  assert.deepEqual(rackRows(0, 8, 0), [[], [], []]);
});

test("缩放跨断点后按当前书重新定位到所属书架", () => {
  assert.equal(rackOf(23, 8), 0);
  assert.equal(rackOf(24, 8), 1);
  assert.equal(rackOf(12, 4), 1);
  assert.equal(rackOf(11, 4), 0);
  assert.equal(clampRack(3, 25, 8), 1);
  assert.equal(clampRack(-2, 25, 8), 0);
  // 同一本书在两套分架规则下的序号不变，顺序只由书籍列表决定。
  assert.deepEqual(
    rackRows(25, 4, 0).flat().concat(rackRows(25, 4, 1).flat(), rackRows(25, 4, 2).flat()),
    Array.from({ length: 25 }, (_, index) => index),
  );
});

test("长书名只收字号、字间距与省略，不做横排回退", () => {
  const short = spineTitle("雨夜", { height: 150 });
  assert.equal(short.truncated, false);
  assert.equal(short.shown, "雨夜");
  assert.equal(short.font, 15);
  assert.equal(short.letterSpacing, "0.12em");
  const middle = spineTitle("六个字的书名", { height: 150 });
  assert.equal(middle.truncated, false);
  assert.equal(middle.letterSpacing, "0.06em");
  const long = spineTitle("一个特别特别长的中文书名用来验证省略", { height: 150 });
  assert.equal(long.truncated, true);
  assert.ok(long.shown.endsWith("…"));
  assert.ok(Array.from(long.shown).length < 18);
  assert.equal(long.font, 9);
  assert.equal(long.letterSpacing, "0.02em");
  // 书脊越高能容纳的字越多，但字号不超过 15px。
  assert.ok(spineTitle("一个特别特别长的中文书名用来验证省略", { height: 300 }).shown.length > long.shown.length);
});

test("书脊高度按书号固定，重排不会跳动", () => {
  const value = spineHeight("sample-0");
  assert.ok(value >= 86 && value <= 100);
  assert.equal(spineHeight("sample-0"), value);
  assert.notEqual(spineHeight("sample-1"), undefined);
});

test("书名浮层贴边时夹回视口，屏内不动", () => {
  // 已留出 8px 安全边的浮层不位移。
  assert.equal(tipShift({ left: 8, right: 382 }, 390), 0);
  // 41 字长名在 390 视口下宽 512px，左边界 −217px，需右移 225px。
  assert.equal(tipShift({ left: -217, right: 295 }, 390), 225);
  // 靠近右边缘时向左收。
  assert.equal(tipShift({ left: 300, right: 674 }, 390), -292);
  // 两侧都越界时先按左边夹回。
  assert.equal(tipShift({ left: -40, right: 420 }, 390), 48);
});

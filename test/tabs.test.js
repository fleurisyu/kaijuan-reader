import { test } from "node:test";
import assert from "node:assert/strict";
import {
  COVER_TOP,
  cleanName,
  countLabel,
  coverTags,
  listTags,
  sideTags,
  usageTime,
} from "../public/tabs.js";

const tag = (index, extras = {}) => ({
  id: "tag-" + index,
  name: "签" + index,
  start: index * 10,
  quote: "原句" + index,
  created: 1000 + index,
  usedAt: 0,
  ...extras,
});

test("0 枚彩签：封面不占位，也无总数", () => {
  const view = coverTags([]);
  assert.deepEqual(view, {
    mode: "none",
    total: 0,
    items: [],
    layers: [],
    label: "",
  });
});

test("4 枚彩签按原文位置平铺，首枚距顶 18.5%", () => {
  const tags = [tag(3), tag(0), tag(2), tag(1)];
  const view = coverTags(tags);
  assert.equal(view.mode, "flat");
  assert.equal(view.total, 4);
  assert.deepEqual(
    view.items.map((item) => item.tag.id),
    ["tag-0", "tag-1", "tag-2", "tag-3"],
  );
  assert.equal(view.items[0].top, COVER_TOP);
  assert.ok(view.items.every((item, i, all) => !i || item.top > all[i - 1].top));
  assert.ok(view.items.at(-1).top + 0.2 <= 0.92 + 1e-9);
  assert.deepEqual(view.layers, []);
});

test("第 5 枚起叠放：最近使用的完整显示，后两层各露 12px 并显示总数", () => {
  const tags = [0, 1, 2, 3, 4].map((i) =>
    tag(i, { usedAt: i === 2 ? 9000 : i === 4 ? 8000 : i === 1 ? 7000 : 0 }),
  );
  const view = coverTags(tags);
  assert.equal(view.mode, "stack");
  assert.equal(view.total, 5);
  assert.equal(view.label, "5");
  assert.deepEqual(
    view.layers.map((layer) => layer.offset),
    [0, 12, 24],
  );
  assert.deepEqual(
    view.layers.map((layer) => layer.tag.id),
    ["tag-2", "tag-4", "tag-1"],
  );
  assert.deepEqual(view.items, []);
});

test("99 与 100 枚：数字显示 99，超过 99 显示 99+，列表仍精确", () => {
  assert.equal(countLabel(99), "99");
  assert.equal(countLabel(100), "99+");
  const tags = Array.from({ length: 100 }, (_, i) => tag(i));
  assert.equal(coverTags(tags.slice(0, 99)).label, "99");
  assert.equal(coverTags(tags).label, "99+");
  assert.equal(listTags(tags).length, 100);
  assert.equal(listTags(tags)[99].id, "tag-99");
});

test("删到 4 枚恢复平铺，列表始终按原文位置排序", () => {
  const tags = Array.from({ length: 5 }, (_, i) => tag(i));
  assert.equal(coverTags(tags).mode, "stack");
  const rest = tags.filter((item) => item.id !== "tag-4");
  assert.equal(coverTags(rest).mode, "flat");
  assert.equal(coverTags(rest).items.length, 4);
  assert.deepEqual(
    listTags([tag(9), tag(2), tag(6)]).map((item) => item.start),
    [20, 60, 90],
  );
});

test("阅读页侧边只保留最近使用的 4 枚，无使用记录按创建时间补", () => {
  const tags = [0, 1, 2, 3, 4, 5].map((i) => tag(i));
  tags[1].usedAt = 5000;
  tags[4].usedAt = 9000;
  const view = sideTags(tags);
  assert.equal(view.total, 6);
  assert.equal(view.label, "6");
  assert.deepEqual(
    view.items.map((item) => item.id),
    ["tag-4", "tag-1", "tag-5", "tag-3"],
  );
  const fresh = [0, 1, 2, 3, 4].map((i) => tag(i));
  assert.deepEqual(
    sideTags(fresh).items.map((item) => item.id),
    ["tag-4", "tag-3", "tag-2", "tag-1"],
  );
});

test("使用记录只改目标彩签的时间，不动其他彩签", () => {
  const tags = [tag(0), tag(1)];
  const next = usageTime(tags, "tag-1", 4321);
  assert.equal(next[1].usedAt, 4321);
  assert.equal(next[0], tags[0]);
  assert.equal(tags[1].usedAt, 0);
});

test("短名最多 4 字，空名回落到默认书签", () => {
  assert.equal(cleanName("一二三四五"), "一二三四");
  assert.equal(cleanName("  春  "), "春");
  assert.equal(cleanName("   "), "书签");
});

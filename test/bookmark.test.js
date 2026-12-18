import { test } from "node:test";
import assert from "node:assert/strict";
import {
  bookmarkQuote,
  bookmarkVisible,
  nextBookmark,
  progressPatch,
} from "../public/bookmark.js";

const text = "她把伞靠在门外，仿佛雨还会回来。渡口只剩一盏灯，影子比船先靠了岸。";

test("首次插入返回书签：记住该页首个可见字符", () => {
  const bookmark = nextBookmark(null, text, 5, { now: 1000, id: "b1" });
  assert.equal(bookmark.id, "b1");
  assert.equal(bookmark.start, 5);
  assert.equal(bookmark.quote, text.slice(5, 29));
  assert.equal(bookmark.created, 1000);
});

test("移到此页沿用同一枚书签，不产生第二枚", () => {
  const first = nextBookmark(null, text, 5, { now: 1000, id: "b1" });
  const moved = nextBookmark(first, text, 18, { now: 2000 });
  assert.equal(moved.id, "b1");
  assert.equal(moved.created, 1000);
  assert.equal(moved.movedAt, 2000);
  assert.equal(moved.start, 18);
  assert.equal(moved.quote, text.slice(18, 42));
});

test("原句在当前页可见时只突出原句，不在页内也按位置判断", () => {
  const bookmark = nextBookmark(null, text, 18, { now: 1000, id: "b1" });
  assert.equal(bookmarkVisible(bookmark, 0, 20), true);
  assert.equal(bookmarkVisible(bookmark, 0, 18), false);
  assert.equal(bookmarkVisible(bookmark, 19, 40), false);
  assert.equal(bookmarkVisible({ ...bookmark, unlocated: true }, 0, 999), false);
  assert.equal(
    bookmarkQuote(bookmark, text),
    text.slice(18, 18 + 60),
  );
});

test("自动进度只写 position 与 positionQuote，不动书签与彩签", () => {
  const bookmark = nextBookmark(null, text, 5, { now: 1000, id: "b1" });
  const tags = [{ id: "t1", start: 5, created: 1 }];
  const book = { position: 0, positionQuote: "", bookmark, tags };
  const patch = progressPatch(text, 18);
  assert.deepEqual(Object.keys(patch).sort(), ["position", "positionQuote"]);
  assert.equal(patch.position, 18);
  assert.equal(patch.positionQuote, text.slice(18, 58));
  const next = { ...book, ...patch };
  assert.deepEqual(next.bookmark, bookmark);
  assert.deepEqual(next.tags, tags);
  assert.equal(next.bookmark.start, 5);
});

test("进度字位越界时收敛到书内，不抛出", () => {
  assert.equal(progressPatch(text, -10).position, 0);
  assert.equal(progressPatch(text, 99999).position, text.length);
  assert.equal(progressPatch(text, Number.NaN).position, 0);
});

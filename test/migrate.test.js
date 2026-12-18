import { test } from "node:test";
import assert from "node:assert/strict";
import { SCHEMA, planBook, tombstoneSource } from "../public/migrate.js";

const text =
  "第一句原文。第二句原文。第三句原文。第四句原文。第五句原文。";

function book(tags = [], extra = {}) {
  return { id: "a".repeat(64), title: "旧书", created: 100, position: 6, tags, ...extra };
}

test("没有旧彩签时不生成任何记录，返回书签初始为空", () => {
  const plan = planBook(book(), [], text);
  assert.equal(plan.book.schema, SCHEMA);
  assert.deepEqual(plan.book.tags, []);
  assert.equal(plan.book.bookmark, null);
  assert.deepEqual(plan.writes, []);
  assert.equal(plan.book.positionQuote, text.slice(6, 46));
});

test("0、1、4、5、100 枚旧短书签逐枚转为彩签", () => {
  for (const count of [0, 1, 4, 5, 100]) {
    const tags = Array.from({ length: count }, (_, index) => ({
      name: "签" + index,
      start: (index % 5) * 6,
      color: index % 5,
    }));
    const plan = planBook(book(tags), [], text);
    assert.equal(plan.stats.tags, count);
    assert.equal(plan.book.tags.length, count);
    assert.equal(new Set(plan.book.tags.map((tag) => tag.id)).size, count);
    plan.book.tags.forEach((tag, index) => {
      assert.equal(tag.name, "签" + index);
      assert.equal(tag.start, (index % 5) * 6);
      assert.ok(tag.quote.length > 0);
      assert.equal(tag.usedAt, 100);
    });
  }
});

test("旧荧光笔记文字转为同段个人批注，旧高亮与文字保留", () => {
  const marker = {
    id: "old-marker",
    book: "a".repeat(64),
    start: 6,
    end: 10,
    tool: "marker",
    color: 2,
    note: "这是我的旧笔记",
    created: 200,
  };
  const plan = planBook(book([{ name: "旧签", start: 0, color: 1 }]), [marker], text);
  assert.equal(plan.stats.notes, 1);
  assert.equal(plan.writes.length, 2);
  const pen = plan.writes.find((write) => write.tool === "pen");
  const source = plan.writes.find((write) => write.id === marker.id);
  assert.equal(pen.note, "这是我的旧笔记");
  assert.equal(pen.id, "pen:old-marker");
  assert.deepEqual([pen.start, pen.end], [6, 10]);
  assert.equal(pen.migratedFrom, "old-marker");
  assert.equal(source.note, "这是我的旧笔记");
  assert.equal(source.migratedTo, pen.id);
  assert.ok(source.noteMigratedAt);
});

test("该段已有钢笔批注时拆成两条，绝不覆盖已有内容", () => {
  const marker = {
    id: "old-marker",
    book: "a".repeat(64),
    start: 6,
    end: 10,
    tool: "marker",
    note: "旧荧光文字",
  };
  const existing = {
    id: "existing-pen",
    book: "a".repeat(64),
    start: 7,
    end: 9,
    tool: "pen",
    color: 3,
    note: "我自己写的批注",
  };
  const plan = planBook(book(), [existing, marker], text);
  const pens = plan.writes.filter((write) => write.tool === "pen");
  assert.equal(pens.length, 1);
  assert.equal(pens[0].color, 3);
  assert.ok(plan.writes.every((write) => write.id !== existing.id));
  assert.equal(plan.stats.notes, 1);
});

test("没有文字的旧荧光记录不改动，AI 回答也不参与迁移", () => {
  const plan = planBook(
    book(),
    [
      { id: "m1", book: "a".repeat(64), start: 1, end: 3, tool: "marker", note: "  " },
      { id: "a1", kind: "answer", book: "a".repeat(64), start: 1, end: 3 },
    ],
    text,
  );
  assert.deepEqual(plan.writes, []);
  assert.equal(plan.stats.notes, 0);
});

test("重复规划不产生副本，已迁移的书直接跳过", () => {
  const tags = [{ name: "签", start: 6, color: 1 }];
  const marker = {
    id: "old-marker",
    book: "a".repeat(64),
    start: 6,
    end: 10,
    tool: "marker",
    note: "旧笔记",
  };
  const first = planBook(book(tags), [marker], text);
  assert.equal(first.book.tags[0].id, planBook(book(tags), [marker], text).book.tags[0].id);
  assert.equal(planBook(first.book, [marker], text), null);
  const migratedMarker = first.writes.find((write) => write.id === marker.id);
  const second = planBook(book(tags), [migratedMarker], text);
  assert.deepEqual(second.writes, []);
  assert.equal(second.stats.already, 1);
});

test("规划只读，不修改传入的旧记录", () => {
  const tags = [{ name: "旧签", start: 0, color: 0 }];
  const marker = {
    id: "old-marker",
    book: "a".repeat(64),
    start: 0,
    end: 4,
    tool: "marker",
    note: "旧笔记",
  };
  const snapshot = JSON.stringify({ tags, marker });
  planBook(book(tags), [marker], text);
  assert.equal(JSON.stringify({ tags, marker }), snapshot);
});

test("没有正文的旧记录仍保留字位，不凭空生成引文", () => {
  const plan = planBook(book([{ name: "签", start: 9, color: 2 }]), [], "");
  assert.equal(plan.book.tags[0].start, 9);
  assert.equal(plan.book.tags[0].quote, "");
  assert.equal(plan.book.positionQuote, "");
});

test("删除已并入钢笔的批注时留下墓碑，后续迁移不再恢复", () => {
  const marker = {
    id: "old-marker",
    book: "a".repeat(64),
    start: 6,
    end: 10,
    tool: "marker",
    note: "旧荧光笔记",
    noteMigratedAt: 300,
    migratedTo: "pen:old-marker",
  };
  const pen = {
    id: "pen:old-marker",
    book: "a".repeat(64),
    start: 6,
    end: 10,
    tool: "pen",
    note: "旧荧光笔记",
    migratedFrom: marker.id,
  };
  assert.deepEqual(tombstoneSource(pen, 900), {
    note: "",
    noteRemovedAt: 900,
  });
  assert.equal(tombstoneSource({ id: "plain-pen", tool: "pen" }), null);

  const tombstone = { ...marker, ...tombstoneSource(pen, 900) };
  const plan = planBook({ ...book(), schema: 1 }, [tombstone], text);
  assert.deepEqual(plan.writes, []);
  assert.equal(plan.stats.notes, 0);
  // 即使旧备份里还带着文字，只要墓碑在，也不能再次生成钢笔批注。
  const residue = { ...marker, note: "仍残留的文字", noteRemovedAt: 900 };
  const guarded = planBook({ ...book(), schema: 1 }, [residue], text);
  assert.deepEqual(guarded.writes, []);
  assert.equal(guarded.stats.already, 1);
});

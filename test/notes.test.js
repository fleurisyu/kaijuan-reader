import { test } from "node:test";
import assert from "node:assert/strict";
import {
  NOTE_LABELS,
  clearScopeLines,
  eraseCopy,
  noteGroups,
} from "../public/notes.js";

const text =
  "第一句：风从海面吹来。第二句：她把伞靠在门外，影子落在楼梯上。第三句：灯还亮着。";

test("笔记列表不显示笔具名称，只用原文、我的批注与 AI 记录分层", () => {
  const labels = Object.values(NOTE_LABELS).join("");
  assert.ok(labels.includes("原文"));
  assert.ok(labels.includes("我的批注"));
  assert.ok(labels.includes("AI 记录"));
  assert.ok(!labels.includes("钢笔"));
  assert.ok(!labels.includes("荧光"));
});

test("相同起止位置合并为一项，批注与回答都留在同一组", () => {
  const groups = noteGroups({
    text,
    marks: [
      { id: "p1", tool: "pen", start: 0, end: 9, note: "写下的想法" },
      { id: "m1", tool: "marker", start: 0, end: 9 },
    ],
    answers: [
      {
        id: "a1",
        mark: "m1",
        start: 0,
        end: 9,
        question: "这句什么意思？",
        summary: "讲解",
        created: 20,
      },
    ],
  });
  assert.equal(groups.length, 1);
  assert.equal(groups[0].quote, text.slice(0, 9));
  assert.deepEqual(groups[0].notes, [{ id: "p1", text: "写下的想法" }]);
  assert.equal(groups[0].answers.length, 1);
  assert.equal(groups[0].hasNote, true);
  assert.equal(groups[0].hasAi, true);
});

test("部分交叉各自保留，按原文顺序排列", () => {
  const groups = noteGroups({
    text,
    marks: [
      { id: "late", tool: "marker", start: 20, end: 26 },
      { id: "early", tool: "pen", start: 2, end: 12, note: "早的批注" },
      { id: "cross", tool: "pen", start: 4, end: 22, note: "交叉的批注" },
    ],
    answers: [],
  });
  assert.deepEqual(
    groups.map((group) => [group.start, group.end]),
    [
      [2, 12],
      [4, 22],
      [20, 26],
    ],
  );
  assert.equal(groups[0].notes[0].text, "早的批注");
  assert.equal(groups[2].hasAi, true);
});

test("高亮被擦除后，AI 回答仍按自己的位置单独成组并可查到", () => {
  const groups = noteGroups({
    text,
    marks: [{ id: "p1", tool: "pen", start: 0, end: 9, note: "只留下批注" }],
    answers: [
      {
        id: "a1",
        mark: "erased-marker",
        start: 10,
        end: 22,
        question: "这里指谁？",
        summary: "讲解",
        created: 30,
      },
    ],
  });
  assert.equal(groups.length, 2);
  const orphan = groups.find((group) => group.start === 10);
  assert.equal(orphan.answers[0].id, "a1");
  assert.equal(orphan.tools.length, 0);
  assert.equal(orphan.hasAi, true);
});

test("同一处多条回答按时间排列，每条都有自己的标识", () => {
  const groups = noteGroups({
    text,
    marks: [{ id: "m1", tool: "marker", start: 0, end: 9 }],
    answers: [
      { id: "later", mark: "m1", start: 0, end: 9, created: 300 },
      { id: "earlier", mark: "m1", start: 0, end: 9, created: 100 },
    ],
  });
  assert.deepEqual(
    groups[0].answers.map((answer) => answer.id),
    ["earlier", "later"],
  );
});

test("缺少有效字位的记录不进入列表，交给未定位区处理", () => {
  const groups = noteGroups({
    text,
    marks: [
      { id: "bad", tool: "pen", start: 5, end: 5, note: "空区间" },
      { id: "none", tool: "pen", note: "没有位置" },
    ],
    answers: [{ id: "a", start: 0, end: 3 }],
  });
  assert.deepEqual(
    groups.map((group) => group.key),
    ["0:3"],
  );
});

test("擦除前说明删除哪一层，荧光高亮保留 AI 记录", () => {
  const pen = eraseCopy(
    { id: "p", tool: "pen", note: "我的想法" },
    0,
  );
  assert.equal(pen.layer, "钢笔批注");
  assert.equal(pen.note, "我的想法");
  assert.ok(pen.title.includes("钢笔批注"));
  assert.ok(pen.keep.includes("荧光"));
  assert.ok(pen.keep.includes("AI 记录"));

  const marker = eraseCopy({ id: "m", tool: "marker" }, 2);
  assert.equal(marker.layer, "荧光高亮");
  assert.equal(marker.note, "");
  assert.ok(marker.keep.includes("2 条 AI 记录会保留"));
  assert.ok(!marker.title.includes("钢笔"));
});

test("移出并清空逐项列出范围，笔记本与信笺按同一结构预留", () => {
  const base = clearScopeLines({
    pen: 2,
    marker: 3,
    notes: 1,
    answers: 4,
    tags: 5,
    bookmark: 1,
    progress: 1,
  });
  assert.equal(base[0], "勾画 5 处（钢笔 2 处、荧光 3 处）");
  assert.ok(base.includes("个人批注 1 条"));
  assert.ok(base.includes("AI 记录 4 条"));
  assert.ok(base.includes("彩签 5 枚"));
  assert.ok(base.includes("返回书签 1 枚"));
  assert.ok(base.includes("阅读进度与最后阅读位置"));
  assert.ok(!base.some((line) => line.includes("笔记本")));

  const extra = clearScopeLines({ pen: 0, marker: 0, copies: 2, letters: 1 });
  assert.ok(extra.some((line) => line.includes("整书信笺 1 张")));
  assert.ok(extra.some((line) => line.includes("2 份独立副本")));
});

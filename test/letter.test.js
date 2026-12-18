import { test } from "node:test";
import assert from "node:assert/strict";
import {
  CLIP_SIZES,
  DEFAULT_LETTER_STYLE,
  LETTER_COMBOS,
  LETTER_METALS,
  LETTER_ORNAMENTS,
  LETTER_PAPERS,
  clipBox,
  clipScaleFor,
  hasLetter,
  hitTarget,
  letterSummary,
  normalizeLetter,
  sameStyle,
  withStyle,
} from "../public/letter.js";
import { createExport, planImport, summarizeExport } from "../public/backup.js";
import { planBook } from "../public/migrate.js";

const book = { id: "a".repeat(64), title: "旧书", created: 100 };
const letter = {
  body: "见字如晤。\n\n雨停之后我把伞留在门外。",
  paper: 2,
  ornament: 3,
  metal: 4,
  created: 500,
  updatedAt: 600,
};

test("信笺目录：4 种信纸、6 种装饰、6 种金属夹子色，默认素笺／银杏／黄铜", () => {
  assert.equal(LETTER_PAPERS.length, 4);
  assert.equal(LETTER_ORNAMENTS.length, 6);
  assert.equal(LETTER_METALS.length, 6);
  assert.equal(LETTER_COMBOS, 144);
  assert.deepEqual(DEFAULT_LETTER_STYLE, { paper: 0, ornament: 0, metal: 0 });
  assert.equal(LETTER_PAPERS[DEFAULT_LETTER_STYLE.paper].name, "素笺");
  assert.equal(LETTER_ORNAMENTS[DEFAULT_LETTER_STYLE.ornament].name, "银杏");
  assert.equal(LETTER_METALS[DEFAULT_LETTER_STYLE.metal].name, "黄铜");
  // 144 种组合都能落在目录内，装饰路径齐备。
  const seen = new Set();
  for (let paper = 0; paper < LETTER_PAPERS.length; paper++)
    for (let ornament = 0; ornament < LETTER_ORNAMENTS.length; ornament++)
      for (let metal = 0; metal < LETTER_METALS.length; metal++)
        seen.add([paper, ornament, metal].join("/"));
  assert.equal(seen.size, LETTER_COMBOS);
  assert.ok(LETTER_ORNAMENTS.every((item) => item.shapes.length > 0));
});

test("空信笺不成立：首次空白退出不创建，越界目录收回到默认值", () => {
  assert.equal(normalizeLetter(null), null);
  assert.equal(normalizeLetter({ paper: 1 }), null);
  assert.equal(normalizeLetter({ body: "   \n " }), null);
  assert.equal(hasLetter({}), false);
  assert.equal(hasLetter({ letter: { body: "" } }), false);
  const fixed = normalizeLetter({ body: "一字", paper: 99, ornament: -3, metal: 7 });
  assert.deepEqual(
    [fixed.paper, fixed.ornament, fixed.metal],
    [LETTER_PAPERS.length - 1, 0, LETTER_METALS.length - 1],
  );
  assert.equal(normalizeLetter(letter).body, letter.body);
  assert.ok(hasLetter({ letter }));
});

test("换样式只改三项目录，正文一字不动", () => {
  const next = withStyle(letter, { paper: 0, ornament: 5, metal: 1 });
  assert.equal(next.body, letter.body);
  assert.deepEqual(
    [next.paper, next.ornament, next.metal],
    [0, 5, 1],
  );
  assert.equal(sameStyle(letter, next), false);
  assert.equal(sameStyle(letter, withStyle(letter, {})), true);
  assert.equal(withStyle(null, { paper: 1 }), null);
  assert.equal(letterSummary(letter), "薄樱 · 朝日 · 青钢");
  assert.equal(letterSummary(null), "");
});

test("同款回形针三处尺寸：封面 40 距左 62、点击区 46；书脊 20／34×44；信笺 46", () => {
  assert.deepEqual(CLIP_SIZES.cover.graphic, {
    width: 40,
    height: 78,
    left: 62,
    top: -25,
  });
  assert.deepEqual(CLIP_SIZES.cover.tap, { width: 46, height: 84 });
  assert.equal(CLIP_SIZES.spine.graphic.width, 20);
  assert.deepEqual(CLIP_SIZES.spine.tap, { width: 34, height: 44 });
  assert.equal(CLIP_SIZES.letter.graphic.width, 46);
  const box = clipBox("cover", { left: 100, top: 200 });
  assert.deepEqual(box.graphic, { left: 162, top: 175, width: 40, height: 78 });
  // 点击区与图形同心，左右各多 3px、上下各多 3px。
  assert.deepEqual(box.tap, { left: 159, top: 172, width: 46, height: 84 });
});

test("点夹子只算夹子，点封面其余区域仍开书、点书脊其余区域仍抽出", () => {
  const cover = { left: 100, top: 200 };
  assert.equal(hitTarget("cover", { x: 182, y: 210 }, cover), "clip");
  assert.equal(hitTarget("cover", { x: 160, y: 175 }, cover), "clip");
  assert.equal(hitTarget("cover", { x: 181, y: 400 }, cover), "book");
  assert.equal(hitTarget("cover", { x: 60, y: 210 }, cover), "book");
  const spine = { left: 300, top: 260 };
  assert.equal(hitTarget("spine", { x: 310, y: 262 }, spine), "clip");
  assert.equal(hitTarget("spine", { x: 318, y: 350 }, spine), "spine");
  assert.equal(hitTarget("letter", { x: 40, y: 20 }, { left: 10, top: 40 }), "clip");
  assert.equal(hitTarget("letter", { x: 300, y: 300 }, { left: 10, top: 40 }), "book");
});

test("窄屏夹子等比缩小，仍与图形同心", () => {
  const scale = clipScaleFor("cover", true);
  assert.ok(scale > 0 && scale < 1);
  assert.equal(clipScaleFor("cover", false), 1);
  const box = clipBox("cover", { left: 0, top: 0 }, scale);
  assert.equal(box.graphic.width, 40 * scale);
  assert.equal(box.tap.left + box.tap.width / 2, box.graphic.left + box.graphic.width / 2);
  assert.equal(box.tap.top + box.tap.height / 2, box.graphic.top + box.graphic.height / 2);
  assert.equal(hitTarget("cover", { x: 0, y: 0 }, { left: 0, top: 0 }, scale), "book");
  assert.equal(
    hitTarget(
      "cover",
      {
        x: box.graphic.left + box.graphic.width / 2,
        y: box.graphic.top + box.graphic.height / 2,
      },
      { left: 0, top: 0 },
      scale,
    ),
    "clip",
  );
});

test("信笺纳入导出与恢复：只补本机缺失，内容不同保留本机", () => {
  const payload = createExport(
    { books: [{ ...book, letter }], marks: [] },
    { now: 900 },
  );
  assert.equal(payload.books[0].letter.body, letter.body);
  assert.equal(payload.books[0].letter.paper, 2);
  assert.equal(summarizeExport(payload).letters, 1);

  const added = planImport(payload, { books: [], marks: [], textIds: [] });
  assert.equal(added.booksToAdd[0].letter.metal, 4);
  assert.equal(added.booksToAdd[0].letter.body, letter.body);

  const filled = planImport(payload, { books: [{ ...book }], marks: [] });
  assert.equal(filled.bookUpdates[0].letter.body, letter.body);
  assert.deepEqual(filled.filled, {
    tags: 0,
    bookmarks: 0,
    progresses: 0,
    letters: 1,
  });

  const conflict = planImport(payload, {
    books: [{ ...book, letter: { ...letter, body: "本机另有其信" } }],
    marks: [],
  });
  assert.equal(conflict.bookUpdates.length, 0);
  assert.ok(
    conflict.conflicts.some((item) => item.kind === "letter" && /信笺/.test(item.reason)),
  );

  const cleared = createExport({ books: [{ ...book, letter: { body: "  " } }], marks: [] });
  assert.equal(cleared.books[0].letter, null);
  assert.equal(summarizeExport(cleared).letters, 0);
});

test("v1→v2 迁移按同一套机制归一化信笺，不影响旧记录", () => {
  const legacy = { ...book, schema: 1, tags: [], letter: { ...letter, paper: 9 } };
  const plan = planBook(legacy, [], "第一句原文。第二句原文。");
  assert.equal(plan.book.schema, 2);
  assert.equal(plan.book.letter.paper, LETTER_PAPERS.length - 1);
  assert.equal(plan.book.letter.body, letter.body);
  assert.deepEqual(plan.writes, []);
  const none = planBook({ ...book, schema: 1, tags: [] }, [], "原文");
  assert.equal(none.book.letter, null);
});

import { test } from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_APPEARANCE,
  PAPERS,
  RIBBONS,
  blend,
  contrastRatio,
  describeAppearance,
  fillFor,
  inkFor,
  needsSetup,
  normalizeAppearance,
  paperTokens,
} from "../public/appearance.js";

test("外观默认暖白与织带，旧数据与越界值都收敛到默认", () => {
  assert.deepEqual(DEFAULT_APPEARANCE, { paper: 0, ribbon: 0 });
  assert.deepEqual(normalizeAppearance(undefined), { paper: 0, ribbon: 0 });
  assert.deepEqual(normalizeAppearance({ paper: 2, ribbon: 1 }), {
    paper: 2,
    ribbon: 1,
  });
  assert.deepEqual(normalizeAppearance({ paper: 9, ribbon: -3 }), {
    paper: 3,
    ribbon: 0,
  });
  assert.deepEqual(normalizeAppearance({ paper: "2", ribbon: 1.5 }), {
    paper: 0,
    ribbon: 0,
  });
  assert.equal(PAPERS.length, 4);
  assert.equal(RIBBONS.length, 3);
});

test("只有没保存过外观的书才询问，保存后重开不再询问", () => {
  assert.equal(needsSetup({ id: "a", title: "书" }), true);
  assert.equal(needsSetup({ id: "a", appearance: { paper: 0, ribbon: 0 } }), false);
  // 两本书各存各的，互不影响。
  const first = { appearance: { paper: 3, ribbon: 2 } };
  const second = { appearance: { paper: 1, ribbon: 0 } };
  assert.deepEqual(normalizeAppearance(first.appearance), { paper: 3, ribbon: 2 });
  assert.deepEqual(normalizeAppearance(second.appearance), { paper: 1, ribbon: 0 });
});

test("四种纸色都给出纸色、字色与深淡标记", () => {
  assert.deepEqual(
    PAPERS.map((paper) => paper.name),
    ["暖白", "米黄", "灰褐", "深墨"],
  );
  assert.deepEqual(
    PAPERS.map((paper) => paper.color),
    ["#FBF7EF", "#F0E2C8", "#BFB4A3", "#38372F"],
  );
  const ink = paperTokens(3);
  assert.equal(ink.dark, true);
  assert.equal(ink.ink, "#EFE7D2");
  assert.ok(ink.tint > paperTokens(0).tint);
  assert.equal(paperTokens(0).dark, false);
});

test("深色纸下正文与荧光底色的对比度仍然可读", () => {
  for (const paper of PAPERS) {
    const tokens = paperTokens(PAPERS.indexOf(paper));
    assert.ok(
      contrastRatio(tokens.ink, tokens.paper) >= 7,
      paper.name + " 正文对比度 " + contrastRatio(tokens.ink, tokens.paper).toFixed(2),
    );
    // 荧光笔颜色压在纸上后仍要能读出字。
    for (const color of ["#d6a9a1", "#b6c6a8", "#abc4d0", "#e4c78c", "#c4b2cf"]) {
      const over = tokens.dark
        ? blend(color, tokens.paper, 0.34)
        : blend(color, tokens.paper, 1);
      assert.ok(
        contrastRatio(tokens.ink, over) >= 3,
        paper.name + " 荧光 " + color + " 上对比度 " +
          contrastRatio(tokens.ink, over).toFixed(2),
      );
    }
  }
});

test("笔迹与荧光在浅纸保持原色，深墨纸改用混色", () => {
  const light = paperTokens(0);
  const dark = paperTokens(3);
  assert.equal(fillFor("#d6a9a1", light), "#d6a9a1");
  assert.equal(inkFor("#d6a9a1", light), "#d6a9a1");
  assert.match(fillFor("#d6a9a1", dark), /34%, transparent/);
  assert.match(inkFor("#d6a9a1", dark), /#EFE7D2/);
  assert.match(inkFor("#d6a9a1", light, true), /62%, #372810/);
});

test("外观文案给出纸色与书签样式名称", () => {
  assert.equal(describeAppearance({ paper: 1, ribbon: 2 }), "米黄纸 · 素纸");
  assert.equal(describeAppearance(undefined), "暖白纸 · 织带");
});

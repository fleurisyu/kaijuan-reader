import * as db from "./store.js";
import { LIMITS, parseBook } from "./import.js";
import { MOTION_MS, PULL_MS, clampRack, rackCount, rackOf, rackRows, retiredState, retiredSummary, spineHeight, spinePerRow, spineTitle, tipShift, visibleOrders } from "./shelf.js";
import { previousPageStart } from "./pagination.js";
import { markedRuns } from "./marks.js";
import { samples } from "./samples.js";
import { renderTranslation, cancelTranslation } from "./translation.js";
import { capture, capturePoint, locate, relocateAll } from "./locator.js";
import { nextBookmark, bookmarkQuote, bookmarkVisible, progressPatch } from "./bookmark.js";
import {
  cleanName,
  coverTags,
  listTags,
  sideTags,
  usageTime,
} from "./tabs.js";
import {
  createExport,
  planImport,
  readExport,
  summarizeExport,
} from "./backup.js";
import {
  AiSession,
  CONTEXT_LIMIT,
  composeContext,
  contextWindows,
  requestScope,
} from "./ai.js";
import { clearScopeLines, eraseCopy, noteGroups } from "./notes.js";
import {
  NOTEBOOK_TITLE_MAX,
  THOUGHT_MAX,
  buildCopy,
  buildThought,
  collectOptions,
  copyStatus,
  findDuplicate,
  lastNotebook,
  normalizeCopy,
  normalizeNotebook,
  notebookSummary,
  sortEntries,
  sortNotebooks,
} from "./notebook.js";
import {
  DEFAULT_APPEARANCE,
  PAPERS,
  RIBBONS,
  describeAppearance,
  fillFor,
  inkFor,
  needsSetup,
  normalizeAppearance,
  paperTokens,
} from "./appearance.js";
import { pageAt, pageLabel, volumeAt } from "./reading.js";
import { chapterAt, chaptersFor } from "./chapters.js";
import { findInText, normalizeQuery, RESULT_LIMIT } from "./search.js";
import {
  buildBookNotes,
  buildNotebookExport,
  notesFileName,
  renderHtml as renderNotesHtml,
  renderMarkdown as renderNotesMarkdown,
} from "./note-export.js";
import { describeFailure, integritySummary, inspectSnapshot } from "./storage.js";
import {
  DEFAULT_LETTER_STYLE,
  LETTER_MAX_BODY,
  LETTER_METALS,
  LETTER_ORNAMENTS,
  LETTER_PAPERS,
  clipBox,
  clipScaleFor,
  hasLetter,
  letterStyle,
  letterSummary,
  normalizeLetter,
  withStyle,
} from "./letter.js";
const $ = (id) => document.getElementById(id);
function element(tag, text = "", cls = "") {
  const node = document.createElement(tag);
  node.textContent = text;
  node.className = cls;
  return node;
}
function action(label, fn, cls = "") {
  const b = element("button", label, cls);
  b.onclick = fn;
  return b;
}
const colors = ["#d6a9a1", "#b6c6a8", "#abc4d0", "#e4c78c", "#c4b2cf"];
const names = ["灰玫瑰", "鼠尾草", "雾蓝", "麦穗", "灰紫"];
const designs = ["潮汐", "层峦", "星轨", "银杏", "鸢尾"];
const narrow = matchMedia("(max-width:899px),(max-height:540px)");
let library = [],
  retired = [],
  current = 0,
  expanded = false,
  spineView = false,
  rack = 0,
  book,
  text = "",
  marks = [],
  answers = [],
  tags = [],
  chapters = [],
  bookmark = null,
  lostMarks = [],
  lostAnswers = [],
  lostTags = [],
  offset = 0,
  ends = [],
  history = [],
  active = null,
  tool = "",
  color = 3;
let size = Number(localStorage.getItem("typeSize")) || 18;
let ai = false,
  key = "",
  mockMode = false,
  noticeTimer,
  loadId = 0,
  panelId = "";
const drafts = new Map();
const offers = new Map();
// 跨书笔记本：列表、当前本、条目与来源书；抽屉是独立层，不占用右页面板。
let notebooks = [],
  activeNotebook = null,
  notebookState = null,
  drawerOpen = false,
  drawerToken = 0,
  peekToken = 0,
  copyFlashTimer;
async function sendToReader(body, signal) {
  const res = await fetch("/api/read", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(key ? { "X-Reader-Key": key } : {}),
    },
    signal,
    body: JSON.stringify(body),
  });
  let data = null;
  try {
    data = await res.json();
  } catch {}
  if (!res.ok) throw Error(data?.error || "伴读服务暂时不可用。");
  return data;
}
const aiSession = new AiSession(sendToReader);
function say(message, duration = 3200) {
  clearTimeout(noticeTimer);
  $("message").textContent = message;
  $("message").hidden = false;
  noticeTimer = setTimeout(() => ($("message").hidden = true), duration);
}
function popup(title) {
  $("popup").classList.remove("bookmarkDialog", "tagsDialog");
  $("heading").textContent = title;
  $("content").replaceChildren();
  if (!$("popup").open) $("popup").showModal();
  return $("content");
}
$("close").onclick = () => $("popup").close();
function failure(error, fallback = "操作未完成") {
  const info = describeFailure(error, fallback);
  const c = popup(info.title);
  c.append(
    element("p", info.detail),
    element(
      "p",
      "开卷没有删除或覆盖本机已有数据；可以先导出阅读数据留存。",
      "aiHint",
    ),
  );
}
// 内联失败提示保留真实原因与重试出口，供输入框旁的 role=status 使用。
function failureText(error, fallback) {
  const info = describeFailure(error, fallback);
  return info.title + " · " + info.detail;
}
// 未处理的拒绝只按真实原因提示，不再统一说成「无法保存到浏览器」。
window.addEventListener("unhandledrejection", (e) => {
  console.error(e.reason);
  const info = describeFailure(e.reason, "页面操作未完成");
  say(info.title + " · " + info.detail, 6200);
});
function stopAI() {
  aiSession.cancelAll();
}
function view(page) {
  ++loadId;
  $("message").hidden = true;
  stopAI();
  cancelTranslation();
  BookFlight.stop();
  if (page !== "reader" && drawerOpen) closeNotebookDrawer();
  for (const name of ["reader", "library", "welcome", "themes", "notebook"])
    $(name).hidden = name !== page;
  window.scrollTo(0, 0);
}
// 外观只影响这一本书：纸色、字色、笔迹对比与翻页底色由 #desk 上的变量统一下发。
let look = paperTokens(DEFAULT_APPEARANCE.paper);
function applyAppearance(value) {
  const appearance = normalizeAppearance(value);
  look = paperTokens(appearance.paper);
  const desk = $("desk");
  desk.dataset.paper = String(appearance.paper);
  desk.dataset.ribbon = String(appearance.ribbon);
  desk.style.setProperty("--paper", look.paper);
  desk.style.setProperty("--paper-ink", look.ink);
  desk.style.setProperty("--paper-leaf", look.leaf);
  desk.style.setProperty("--paper-tint", String(look.tint));
  desk.style.setProperty("--paper-select", look.selection);
  $("look").title = "纸张与返回书签样式 · 当前" + describeAppearance(appearance);
  return appearance;
}
function cover(title, index, fn) {
  const b = action("", fn, "cover");
  b.style.setProperty("--art", "url(art/cover-" + index + ".png)");
  b.title = title;
  b.setAttribute("aria-label", title + " · " + designs[index]);
  const count = Array.from(title).length;
  if (count > 10 || /[a-z]{3}/i.test(title)) b.classList.add("long");
  const font = b.classList.contains("long") ? 9 : Math.min(11, 55 / count);
  b.style.setProperty("--titleSize", font + "cqw");
  b.append(element("span", title));
  return b;
}
function ribbon(tag, top, fn) {
  const b = action(tag.name, fn, "tag");
  b.style.top = top * 100 + "%";
  b.style.setProperty("--tab", colors[tag.color]);
  b.title = "彩签「" + tag.name + "」";
  b.setAttribute("aria-label", "彩签 " + tag.name);
  return b;
}
// 封面、书脊与信笺左上角是同款回形针：图形尺寸与点击区都来自 letter.js，
// 夹子是独立按钮，点它只打开信笺，不会开书、也不会翻页。
const SVG_NS = "http://www.w3.org/2000/svg";
function svgNode(tag, attrs = {}) {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [name, value] of Object.entries(attrs))
    node.setAttribute(name, String(value));
  return node;
}
function clipArtwork({ ornament, metal }) {
  return "art/clips/" + LETTER_ORNAMENTS[ornament].id + "-" +
    LETTER_METALS[metal].id + ".svg";
}
function clipIcon(style) {
  const svg = svgNode("svg", { viewBox: "0 0 64 124", "aria-hidden": "true" });
  svg.setAttribute("focusable", "false");
  svg.append(svgNode("image", { width: 64, height: 124, href: clipArtwork(style) }));
  return svg;
}
function ornamentShapes(index) {
  const ornament = LETTER_ORNAMENTS[index] ?? LETTER_ORNAMENTS[0];
  return ornament.shapes.map((shape) =>
    svgNode("path", {
      d: shape.d,
      fill: shape.fill ? "currentColor" : "none",
      ...(shape.evenOdd ? { "fill-rule": "evenodd" } : {}),
      ...(shape.stroke
        ? {
            stroke: "currentColor",
            "stroke-width": "2.4",
            "stroke-linecap": "round",
          }
        : {}),
    }),
  );
}
function ornamentIcon(index, cls = "") {
  const svg = svgNode("svg", { viewBox: "0 0 48 48", "aria-hidden": "true" });
  svg.setAttribute("focusable", "false");
  if (cls) svg.setAttribute("class", cls);
  svg.append(...ornamentShapes(index));
  return svg;
}
// 夹子尺寸与位置按当前断点写入行内值；跨断点时重算，避免窄屏夹子留在宽屏。
function fitClip(node, kind) {
  const box = clipBox(kind, { left: 0, top: 0 }, clipScaleFor(kind, narrow.matches));
  const width = narrow.matches && kind !== "letter" ? Math.max(44, box.tap.width) : box.tap.width;
  const height = narrow.matches && kind !== "letter" ? Math.max(44, box.tap.height) : box.tap.height;
  node.style.left = (box.tap.left - (width - box.tap.width) / 2) + "px";
  node.style.top = kind === "spine"
    ? "calc(var(--spine-rest, 0%) + " + box.tap.top + "px)"
    : box.tap.top + "px";
  node.style.width = width + "px";
  node.style.height = height + "px";
  const icon = node.querySelector("svg");
  if (icon) {
    icon.style.width = box.graphic.width + "px";
    icon.style.height = box.graphic.height + "px";
  }
}
function clipShape(kind, style) {
  const node = element("span", "", "paperClip clip-" + kind);
  node.append(clipIcon(style));
  fitClip(node, kind);
  return node;
}
function clipButton(kind, item) {
  const b = action(
    "",
    (event) => {
      event?.preventDefault();
      event?.stopPropagation();
      openLetter(item);
    },
    "",
  );
  b.className = "paperClip clip-" + kind;
  const shape = clipShape(kind, letterStyle(item.letter));
  b.style.cssText += shape.style.cssText;
  b.append(...shape.childNodes);
  const summary = letterSummary(item.letter);
  b.title = summary ? "打开整书信笺（" + summary + "）" : "写一张整书信笺";
  b.setAttribute(
    "aria-label",
    "《" + item.title + "》的整书信笺" + (summary ? "，" + summary : "，还没有信"),
  );
  return b;
}
// 第 5 枚起叠放：最近使用的一枚完整显示，后两层各露 12px，点整叠打开列表。
function tagStack(view, fn) {
  const stack = action("", fn, "tagStack");
  stack.title = "全部彩签（" + view.total + " 枚）";
  stack.setAttribute("aria-label", "全部彩签，共 " + view.total + " 枚");
  for (const [index, layer] of view.layers.entries()) {
    const strip = element("span", layer.tag.name, "tag tagLayer");
    strip.style.setProperty("--tab", colors[layer.tag.color]);
    strip.style.top = layer.offset + "px";
    strip.style.zIndex = String(view.layers.length - index);
    stack.append(strip);
  }
  stack.append(element("span", view.label, "tagCount"));
  return stack;
}
function shift(step) {
  if (library.length < 2) return;
  current = (current + step + library.length) % library.length;
  drawShelf();
}
function drawShelf() {
  const rack = $("rack");
  const previous = new Map(
    Array.from(rack.children, (item) => [
      item.dataset.id,
      item.getBoundingClientRect(),
    ]),
  );
  rack.replaceChildren();
  $("emptyShelf").hidden = library.length > 0;
  // 书脊书架与叠放视图共用同一份书籍列表、封面与彩签，只切换呈现方式。
  rack.hidden = $("libraryControls").hidden = !library.length || spineView;
  $("spineShelf").hidden = !library.length || !spineView;
  $("toSpines").hidden = !library.length || spineView;
  // 已移出的书是常驻入口：书架空了也保留，记录才有地方恢复。
  $("retired").hidden = !retired.length;
  $("retired").textContent = retiredSummary(retired.length);
  if (!library.length) return;
  if (spineView) {
    drawSpines();
    return;
  }
  rack.classList.toggle("all", expanded);
  const visible = visibleOrders(library.length, current, expanded);
  for (const order of visible) {
    const index = (current + order + library.length) % library.length;
    const item = library[index],
      wrap = element("div", "", "volume");
    wrap.dataset.id = item.id;
    wrap.style.setProperty("--order", order);
    wrap.style.setProperty("--scale", 1 - Math.abs(order) * 0.115);
    wrap.style.setProperty("--layer", 5 - Math.abs(order));
    const b = cover(item.title, item.cover, () => {
      if (order && !expanded) shift(order);
      else open(item);
    });
    const jacket = element("div", "", "bookJacket");
    jacket.append(b);
    wrap.append(jacket);
    // 有信笺的书才在封面左上角挂夹子；点夹子只开信笺，点封面其余区域才开书。
    if ((!order || expanded) && hasLetter(item)) jacket.append(clipButton("cover", item));
    if (expanded) {
      wrap.append(element("span", item.title, "expandedBookTitle"));
      const manage = action(
        "管理书籍",
        () => choose(item, false),
        "manageBook",
      );
      manage.setAttribute("aria-label", "管理《" + item.title + "》");
      wrap.append(manage);
    }
    if (!order || expanded) {
      const tagsView = coverTags(item.tags ?? []);
      if (tagsView.mode === "flat")
        for (const { tag, top } of tagsView.items)
          jacket.append(ribbon(tag, top, () => useShelfTag(item, tag)));
      else if (tagsView.mode === "stack")
        jacket.append(tagStack(tagsView, () => openTagList(item)));
    }
    rack.append(wrap);
  }
  if (!matchMedia("(prefers-reduced-motion: reduce)").matches) {
    for (const item of rack.children) {
      const old = previous.get(item.dataset.id);
      if (!old) continue;
      const rect = item.getBoundingClientRect();
      const dx = old.x - rect.x,
        dy = old.y - rect.y;
      if (Math.abs(dx) > rack.clientWidth * 0.65) continue;
      item.animate(
        [
          {
            translate: dx + "px " + dy + "px",
            scale: String(old.width / rect.width),
          },
          { translate: "0px 0px", scale: "1" },
        ],
        { duration: MOTION_MS, easing: "cubic-bezier(.2,.7,.22,1)" },
      );
    }
  }
  $("layout").textContent = expanded ? "✦　收起书架" : "✦　全部展开";
  $("currentBook").hidden = expanded;
  $("prevBook").hidden = $("nextBook").hidden =
    expanded || library.length === 1;
  $("layout").hidden = library.length === 1;
  const title = library[current].title;
  $("shelfBookTitle").textContent = title;
  $("continue").setAttribute("aria-label", "阅读《" + title + "》");
}
// 原始图集的五种书脊与五款封面同序，书名由按钮实时渲染。
const spineArtwork = [[31, 167], [218, 168], [406, 168], [591, 175], [781, 173]];
// 彩签在两套视图共用 coverTags 规则：1–4 平铺、5 起叠放、100 起 99+。
function spineTags(item) {
  const view = coverTags(item.tags ?? []);
  if (view.mode === "none") return null;
  const box = element("span", "", "spineTags");
  box.setAttribute("aria-hidden", "true");
  if (view.mode === "flat") {
    box.title = "本书彩签 " + view.total + " 枚";
    for (const { tag } of view.items) {
      const strip = element("i");
      strip.style.setProperty("--tab", colors[tag.color]);
      box.append(strip);
    }
    return box;
  }
  box.classList.add("spineStack");
  box.title = "全部彩签（" + view.total + " 枚）";
  for (const [index, layer] of view.layers.entries()) {
    const strip = element("i");
    strip.style.setProperty("--tab", colors[layer.tag.color]);
    strip.style.top = index * 3 + "px";
    box.append(strip);
  }
  box.append(element("b", view.label));
  return box;
}
function spineNode(item, index, rowHeight) {
  // 书脊与回形针是两个独立按钮：点书脊抽出摊开，点夹子只开信笺。
  const slot = element("div", "", "spineSlot");
  slot.dataset.id = item.id;
  slot.dataset.index = String(index);
  const b = action("", (event) => {
    if (info.truncated && event.pointerType === "touch") {
      const content = popup("书名");
      content.append(
        element("p", item.title, "fullSpineTitle"),
        action("开始阅读", () => {
          $("popup").close();
          pullSpine(b, item);
        }, "primary"),
      );
      return;
    }
    pullSpine(b, item);
  }, "spine");
  b.dataset.id = item.id;
  b.dataset.index = String(index);
  const [left, width] = spineArtwork[item.cover] ?? spineArtwork[0];
  b.style.setProperty("--spine-art-width", (1536 / width * 100) + "%");
  b.style.setProperty("--spine-art-position", (left / (1536 - width) * 100) + "%");
  const tall = spineHeight(item.id);
  slot.style.setProperty("--spine-rest", (100 - tall) + "%");
  b.style.setProperty("--tall", String(tall));
  if (index === current) b.setAttribute("aria-current", "true");
  const info = spineTitle(item.title, {
    height: Math.round((rowHeight * tall * 0.82) / 100),
  });
  b.style.setProperty("--spineFont", info.font + "px");
  b.style.setProperty("--spineSpace", info.letterSpacing);
  b.setAttribute("aria-label", "《" + item.title + "》，抽出并摊开");
  const name = element("span", info.shown, "spineTitle");
  b.append(name);
  // 长书名只缩字号与字间距，再省略；悬停或聚焦显示全称，不做横排回退。
  if (info.truncated) b.append(element("span", item.title, "spineTip"));
  const tags = spineTags(item);
  if (tags) b.append(tags);
  slot.append(b);
  // 书脊上的夹子只在有信笺时出现，与书脊的抽出事件互斥。
  if (hasLetter(item)) slot.append(clipButton("spine", item));
  return slot;
}
function pullSpine(button, item) {
  if (button.dataset.busy) return;
  button.dataset.busy = "1";
  button.classList.add("pulling");
  const wait = matchMedia("(prefers-reduced-motion: reduce)").matches
    ? 0
    : PULL_MS;
  setTimeout(() => open(item), wait);
}
// 书名浮层窄屏会被视口裁切：贴边时横向夹回，首层向上压住标题行时改为向下。
function fitSpineTip(spine) {
  const tip = spine.querySelector(".spineTip");
  if (!tip) return;
  tip.classList.remove("below");
  tip.style.translate = "";
  const box = tip.getBoundingClientRect();
  const shift = tipShift(box, innerWidth);
  if (shift) tip.style.translate = "calc(-50% + " + Math.round(shift) + "px) 0";
  const head = $("spineHead").getBoundingClientRect();
  if (narrow.matches && tip.getBoundingClientRect().top < head.bottom + 6)
    tip.classList.add("below");
}
$("spineShelf").addEventListener("pointerover", (event) => {
  const spine = event.target.closest(".spine");
  if (spine && !spine.contains(event.relatedTarget)) fitSpineTip(spine);
});
$("spineShelf").addEventListener("focusin", (event) => {
  const spine = event.target.closest(".spine");
  if (spine) fitSpineTip(spine);
});
function drawSpines() {
  const perRow = spinePerRow(narrow.matches);
  const total = library.length;
  rack = clampRack(rack, total, perRow);
  $("spineCount").textContent = "　" + total + " 本";
  const rows = rackRows(total, perRow, rack);
  const boards = Array.from(document.querySelectorAll(".shelfRow"));
  boards.forEach((board, row) => {
    board.replaceChildren();
    const rowHeight = board.clientHeight || 150;
    for (const index of rows[row])
      board.append(spineNode(library[index], index, rowHeight));
  });
  // 有空位的那一层保留导入入口，书脊之间不留无效按钮。
  const open = boards.find((board) => board.children.length < perRow);
  if (open) {
    const slot = action("＋　导入", () => $("import").click(), "spineImport");
    slot.title = "导入电子书，补上这一架空位";
    slot.setAttribute("aria-label", "导入电子书");
    open.append(slot);
  }
  const racks = rackCount(total, perRow);
  const paging = racks > 1;
  $("rackPager").hidden =
    $("rackPrev").hidden =
    $("rackNext").hidden =
    $("rackLabel").hidden =
      !paging;
  if (paging) {
    $("rackLabel").textContent = "第 " + (rack + 1) + " / " + racks + " 架";
    $("rackPrev").disabled = rack === 0;
    $("rackNext").disabled = rack === racks - 1;
  }
  $("spineManage").textContent = "管理《" + library[current].title + "》";
}
function keepRack() {
  // 断点切换或回到书架时，按当前选中书重新定位书架，选中书不丢。
  rack = clampRack(
    rackOf(current, spinePerRow(narrow.matches)),
    library.length,
    spinePerRow(narrow.matches),
  );
}
async function useShelfTag(item, tag) {
  // 点签即记一次使用，阅读页侧边按最近使用补足。
  const next = usageTime(item.tags ?? [], tag.id);
  item.tags = next;
  try {
    await db.changeBook(item.id, { tags: next.map(cleanTag) });
  } catch {}
  open(item, tag.start);
}
function openTagList(item) {
  const c = popup("《" + item.title + "》的彩签");
  const list = listTags(item.tags ?? []);
  if (!list.length) {
    c.append(element("p", "这本书还没有彩签。", "aiHint"));
    return;
  }
  c.append(
    element(
      "p",
      "共 " + list.length + " 枚，按原文位置排列；点一枚直达原句。",
      "aiHint",
    ),
  );
  for (const tag of list) {
    if (tag.unlocated) {
      c.append(
        element("p", "「" + tag.name + "」无法定位，已保留原始数据。", "aiCallout"),
      );
      continue;
    }
    c.append(
      action(
        tag.name + "　" + (tag.quote ?? "").slice(0, 21),
        () => {
          $("popup").close();
          useShelfTag(item, tag);
        },
        "entry",
      ),
    );
  }
}
// ---------- 跨书笔记本 N02（N1–N6 / P4） ----------
// 笔记本本体存在 notebooks 仓，条目（摘录副本 + 想法）存在 copies 仓。
// 摘录只抄原句、书名、位置、个人批注与 AI 回答的字符串，不引用原画记录。
const notebookDate = new Intl.DateTimeFormat("zh-CN", { dateStyle: "medium" });
const notebookBindings = ["#224238", "#512b24", "#222c42", "#344328", "#493244"];

async function notebookList() {
  return sortNotebooks(
    (await db.notebooks()).map(normalizeNotebook).filter(Boolean),
  );
}
function sourcesOf(books) {
  return new Map(books.map((item) => [item.id, item]));
}
function drawerEmpty(pane) {
  $("drawerManage").disabled = true;
  pane.replaceChildren(
    element(
      "p",
      "还没有笔记本。新建一本，把不同书里的同一主题收在一起。",
      "nbEmpty",
    ),
    action(
      "新建笔记本",
      () => createNotebook((id) => loadDrawerNotebook(id)),
      "primary",
    ),
  );
}
function drawThemes(items, groups) {
  $("themesCount").textContent = items.length ? "　" + items.length + " 本" : "";
  $("themesEmpty").hidden = items.length > 0;
  const grid = $("notebookGrid");
  grid.replaceChildren();
  for (const item of items) {
    const card = element("div", "", "themeCard");
    const button = cover(item.title, item.cover, () => openNotebook(item.id));
    button.setAttribute("aria-label", "打开笔记本《" + item.title + "》");
    const entries = groups.get(item.id) ?? [];
    card.append(
      button,
      element("small", notebookSummary(entries), "themeMeta"),
      action("管理这本", () => manageNotebook(item), "themeManage"),
    );
    grid.append(card);
  }
}
async function openThemes() {
  view("themes");
  const token = loadId;
  let list, copies;
  try {
    [list, copies] = await Promise.all([db.notebooks(), db.allCopies()]);
  } catch (error) {
    failure(error);
    return;
  }
  if (token !== loadId) return;
  const items = sortNotebooks(list.map(normalizeNotebook).filter(Boolean));
  notebooks = items;
  const groups = new Map(items.map((item) => [item.id, []]));
  for (const copy of copies.map(normalizeCopy).filter(Boolean))
    if (groups.has(copy.notebook)) groups.get(copy.notebook).push(copy);
  drawThemes(items, groups);
}
// 新建与改名共用 5 套书封。空名不能保存；封面只影响这本笔记本。
function createNotebook(after) {
  const c = popup("新建笔记本");
  const title = element("input");
  title.maxLength = NOTEBOOK_TITLE_MAX;
  title.placeholder = "例如：地方治理";
  title.setAttribute("aria-label", "笔记本名称");
  let design = 0;
  const options = element("div", "", "choices");
  const error = element("p");
  error.setAttribute("role", "alert");
  function draw() {
    options.replaceChildren();
    designs.forEach((label, index) => {
      const b = cover(title.value.trim() || "笔记本", index, () => {
        design = index;
        for (const [i, node] of Array.from(options.children).entries())
          node.setAttribute("aria-pressed", i === index);
      });
      b.title = label;
      b.setAttribute("aria-pressed", design === index);
      options.append(b);
    });
  }
  title.oninput = () => {
    error.textContent = "";
    draw();
  };
  draw();
  const submit = action(
    "创建笔记本",
    async () => {
      if (!title.value.trim()) {
        error.textContent = "请填写笔记本名称。";
        return;
      }
      submit.disabled = true;
      const now = Date.now();
      const notebook = normalizeNotebook({
        id: crypto.randomUUID(),
        title: title.value.trim(),
        cover: design,
        created: now,
        updatedAt: now,
        lastUsedAt: now,
      });
      try {
        await db.addNotebook(notebook);
      } catch (e) {
        submit.disabled = false;
        error.textContent = failureText(e, "新建失败");
        return;
      }
      $("popup").close();
      say("已新建笔记本《" + notebook.title + "》。");
      await refreshNotebookPeek();
      if (after) await after(notebook.id);
      else await openNotebook(notebook.id);
    },
    "primary",
  );
  title.onkeydown = (e) => {
    if (e.key === "Enter" && !e.isComposing) submit.click();
  };
  c.append(
    element("label", "笔记本名称"),
    title,
    element("h3", "封面", "sectionTitle"),
    options,
    element(
      "p",
      "笔记本只保存摘录副本与想法；改名、换封面都不影响任何书里已有的原文与批注。",
      "aiHint",
    ),
    error,
    submit,
  );
  requestAnimationFrame(() => title.focus());
}
function manageNotebook(item, settings = {}) {
  const c = popup("管理笔记本");
  const title = element("input");
  title.value = item.title;
  title.maxLength = NOTEBOOK_TITLE_MAX;
  title.setAttribute("aria-label", "笔记本名称");
  let design = item.cover;
  const options = element("div", "", "choices");
  const error = element("p");
  error.setAttribute("role", "alert");
  function draw() {
    options.replaceChildren();
    designs.forEach((label, index) => {
      const b = cover(title.value.trim() || "笔记本", index, () => {
        design = index;
        for (const [i, node] of Array.from(options.children).entries())
          node.setAttribute("aria-pressed", i === index);
      });
      b.title = label;
      b.setAttribute("aria-pressed", design === index);
      options.append(b);
    });
  }
  title.oninput = () => {
    error.textContent = "";
    draw();
  };
  draw();
  const submit = action(
    "保存修改",
    async () => {
      if (!title.value.trim()) {
        error.textContent = "请填写笔记本名称。";
        return;
      }
      submit.disabled = true;
      try {
        await db.changeNotebook(item.id, {
          title: title.value.trim(),
          cover: design,
          updatedAt: Date.now(),
        });
      } catch (e) {
        submit.disabled = false;
        error.textContent = failureText(e, "保存失败");
        return;
      }
      $("popup").close();
      say("笔记本名称与封面已保存。");
      if (settings.after) await settings.after(item.id);
      else if (drawerOpen) {
        await loadDrawerNotebook(item.id);
        refreshNotebookPeek();
      } else if (!$("notebook").hidden) await openNotebook(item.id);
      else await openThemes();
    },
    "primary",
  );
  title.onkeydown = (e) => {
    if (e.key === "Enter" && !e.isComposing) submit.click();
  };
  const actions = element("div", "", "manageActions");
  actions.append(
    submit,
    action(
      "删除整本笔记本",
      () => confirmDeleteNotebook(item, c),
      "secondary danger",
    ),
  );
  c.append(
    element("label", "修改名称"),
    title,
    element("h3", "封面", "sectionTitle"),
    options,
    element(
      "p",
      "只改这本笔记本的显示；已收录的摘录副本与来源位置都不变。",
      "aiHint",
    ),
    error,
    actions,
  );
  requestAnimationFrame(() => title.focus());
}
// 删除整本需二次确认：本子内的摘录副本与想法一并删除；原书与其他笔记不受影响。
async function confirmDeleteNotebook(item, container) {
  if (container.querySelector(".notebookDeleteConfirm")) return;
  let count = 0;
  try {
    count = (await db.copiesFor(item.id)).length;
  } catch {}
  const box = element("section", "", "notebookDeleteConfirm finalConfirm");
  const shown =
    "删除《" +
    item.title +
    "》？这本笔记本内的 " +
    count +
    " 条摘录副本与想法会一并删除；原书、原书批注、AI 回答与其他笔记本都不受影响。删除后无法恢复。";
  const row = element("div", "", "manageActions");
  const cancel = action(
    "取消",
    () => {
      box.remove();
    },
    "secondary",
  );
  const next = action(
    "删除整本…",
    () => {
      const finalRow = element("div", "", "manageActions");
      const back = action(
        "返回",
        () => box.remove(),
        "secondary",
      );
      const confirm = action(
        "确认删除笔记本",
        async () => {
          confirm.disabled = true;
          back.disabled = true;
          try {
            await db.removeNotebook(item.id);
          } catch (e) {
            confirm.disabled = false;
            back.disabled = false;
            box.append(
              element("p", failureText(e, "删除失败"), "aiCallout"),
            );
            return;
          }
          notebookEntriesCache.delete(item.id);
          $("popup").close();
          say("已删除笔记本《" + item.title + "》及其 " + count + " 条内容。");
          refreshNotebookPeek();
          if (drawerOpen) {
            const list = await notebookList();
            notebooks = list;
            const target = lastNotebook(list);
            if (target) await loadDrawerNotebook(target.id, list);
            else {
              activeNotebook = null;
              $("drawerTitle").textContent = "跨书笔记本";
              drawerEmpty($("drawerPane"));
            }
          } else await openThemes();
        },
        "primary danger",
      );
      finalRow.append(back, confirm);
      box.replaceChildren(
        element(
          "p",
          "请再确认一次：这本笔记本及其中的 " +
            count +
            " 条内容将从本机永久删除，无法恢复。",
          "aiCallout",
        ),
        element(
          "p",
          "原书、原书里的勾画与批注、AI 回答，以及别的笔记本都不会改动。",
          "aiHint",
        ),
        finalRow,
      );
      back.focus();
    },
    "primary danger",
  );
  row.append(cancel, next);
  box.append(element("p", shown), row);
  container.append(box);
  box.scrollIntoView({ block: "nearest" });
  cancel.focus();
}
async function openNotebook(id) {
  let list;
  try {
    list = await notebookList();
  } catch (error) {
    failure(error);
    return;
  }
  const target = (id ? list.find((item) => item.id === id) : null) ?? lastNotebook(list);
  if (!target) {
    await openThemes();
    return;
  }
  notebooks = list;
  activeNotebook = target;
  view("notebook");
  $("notebookTitle").textContent = target.title;
  const token = loadId;
  let copies, books;
  try {
    [copies, books] = await Promise.all([db.copiesFor(target.id), db.books()]);
  } catch (error) {
    failure(error);
    return;
  }
  if (token !== loadId) return;
  mountNotebook(
    $("notebookPane"),
    target,
    sortEntries(copies.map(normalizeCopy).filter(Boolean)),
    sourcesOf(books),
    { onRefresh: refreshNotebookPeek },
  );
  const stamp = Date.now();
  target.lastUsedAt = stamp;
  db.changeNotebook(target.id, { lastUsedAt: stamp }).catch(() => {});
}
// 写想法与条目列表是同一套渲染，笔记本页和阅读页抽屉共用。
function mountNotebook(container, notebook, entries, sources, options = {}) {
  const { compact = false, onRefresh } = options;
  container.replaceChildren();
  const composer = element("section", "", "nbComposer");
  const input = element("textarea");
  input.placeholder = "写下想法，不必和某一本书有关…";
  input.maxLength = THOUGHT_MAX;
  input.setAttribute("aria-label", "笔记本想法");
  if (compact) input.rows = 2;
  const row = element("div", "", "nbComposerRow");
  const state = element("small", "", "nbComposerState");
  const list = element("div", "", "nbEntries");
  const remove = async (entry) => {
    if (entry._error) return false;
    try {
      await db.eraseCopy(entry.id);
    } catch (error) {
      failure(error);
      return false;
    }
    const at = entries.findIndex((item) => item.id === entry.id);
    if (at >= 0) entries.splice(at, 1);
    drawEntries();
    onRefresh?.();
    refreshNotebookPeek();
    say(entry.kind === "thought" ? "已删除这条想法。" : "已删除这条摘录。");
    return true;
  };
  const drawEntries = () => {
    list.replaceChildren();
    if (!entries.length) {
      list.append(
        element(
          "p",
          "这本还没有内容。写下想法，或在阅读时把原句收进这里。",
          "nbEmpty",
        ),
      );
      return;
    }
    for (const entry of entries)
      list.append(entryCard(entry, sources, remove));
  };
  const save = action(
    "记下想法",
    async () => {
      const thought = buildThought({
        id: crypto.randomUUID(),
        notebook: notebook.id,
        body: input.value,
      });
      if (!thought) {
        state.textContent = "先写点什么再保存。";
        input.focus();
        return;
      }
      save.disabled = true;
      try {
        await db.addCopy(thought);
      } catch (e) {
        save.disabled = false;
        state.textContent = failureText(e, "保存失败");
        return;
      }
      save.disabled = false;
      input.value = "";
      state.textContent = "已保存。";
      entries.unshift(thought);
      entries.sort((a, b) => (b.created ?? 0) - (a.created ?? 0));
      drawEntries();
      onRefresh?.();
      refreshNotebookPeek();
    },
    "primary",
  );
  row.append(save, state);
  composer.append(input, row);
  drawEntries();
  container.append(list, composer);
}
function entryCard(entry, sources, remove) {
  const card = element("section", "", "nbEntry");
  const head = element("div", "", "nbEntryHead");
  if (entry.kind === "thought") {
    head.append(
      element("span", "想法", "nbKind"),
      element("span", notebookDate.format(entry.created || Date.now())),
    );
    card.append(head, element("p", entry.body, "nbThoughtBody"));
  } else {
    const source = sources.get(entry.book) ?? null;
    const status = copyStatus(entry, source);
    head.append(element("span", "《" + entry.bookTitle + "》"));
    const chapter = chapterAt(source?.chapters ?? [], entry.start);
    if (chapter?.title) head.append(element("span", chapter.title, "nbChapter"));
    if (status.code === "ready" || status.code === "changed")
      head.append(action("回到原句", () => jumpToCopy(entry), "nbJump"));
    card.append(head, element("blockquote", entry.quote, "nbQuote"));
    if (status.label)
      card.append(element("p", status.label + "。" + status.hint, "nbStatus"));
    if (entry.note) {
      const box = element("div", "", "nbNote");
      box.append(
        element("span", "我的批注（副本）", "nbLabel"),
        element("span", entry.note),
      );
      card.append(box);
    }
    for (const answer of entry.answers) {
      const box = element("div", "", "nbAnswer");
      box.append(
        element(
          "span",
          "AI 回答（副本）" + (answer.mode ? " · " + answer.mode : ""),
          "nbLabel",
        ),
      );
      if (answer.question) box.append(element("span", answer.question, "nbQuestion"));
      box.append(element("span", answer.detail || answer.summary));
      card.append(box);
    }
    const actions = element("div", "", "nbActions");
    if (status.code !== "ready" && status.code !== "changed")
      actions.append(
        action(
          "去重新导入",
          () => {
            $("import").click();
          },
          "nbReimport",
        ),
      );
    actions.append(action("删除条目", () => confirmEraseCopy(entry, remove)));
    card.append(actions);
    return card;
  }
  const actions = element("div", "", "nbActions");
  actions.append(action("删除条目", () => confirmEraseCopy(entry, remove)));
  card.append(actions);
  return card;
}
function confirmEraseCopy(entry, remove) {
  const c = popup(entry.kind === "thought" ? "删除这条想法？" : "删除这条摘录？");
  const row = element("div", "", "manageActions");
  const cancel = action("取消", () => $("popup").close(), "secondary");
  const confirm = action(
    "确认删除",
    async () => {
      confirm.disabled = true;
      const ok = await remove(entry);
      if (ok) $("popup").close();
      else confirm.disabled = false;
    },
    "primary danger",
  );
  row.append(cancel, confirm);
  c.append(
    element(
      "p",
      entry.kind === "thought"
        ? "只删除这本笔记本中的这条想法。"
        : "只删除这本笔记本中的副本；原书、批注与 AI 回答都不受影响。",
      "aiHint",
    ),
    row,
  );
  cancel.focus();
}
function collectButton(mark, label = "收进笔记本") {
  const button = action(label, () => collectMark(mark), "nbCollect");
  button.title = "把原句、书名与原文位置存进跨书笔记本";
  return button;
}
// 「收进笔记本」：默认存原句＋书名＋原文位置，另可勾选个人批注与 AI 回答。
async function collectMark(mark) {
  let list, rawCopies;
  try {
    [list, rawCopies] = await Promise.all([db.notebooks(), db.allCopies()]);
  } catch (error) {
    failure(error);
    return;
  }
  const items = sortNotebooks(list.map(normalizeNotebook).filter(Boolean));
  if (!items.length) {
    const c = popup("收进笔记本");
    c.append(
      element(
        "p",
        "还没有笔记本。先新建一本，再把这条摘录收进去。",
        "aiHint",
      ),
      action(
        "新建笔记本",
        () => createNotebook(() => collectMark(mark)),
        "primary",
      ),
    );
    return;
  }
  const copies = rawCopies.map(normalizeCopy).filter(Boolean);
  const relatedAnswers = mark.id ? answers.filter((answer) => answer.mark === mark.id) : [];
  const options = collectOptions(mark, relatedAnswers);
  const c = popup("收进笔记本");
  const select = element("select");
  select.setAttribute("aria-label", "目标笔记本");
  for (const item of items) select.append(new Option(item.title, item.id));
  select.value =
    activeNotebook && items.some((item) => item.id === activeNotebook.id)
      ? activeNotebook.id
      : items[0].id;
  const quote = mark.quote || text.slice(mark.start, mark.end);
  const state = element("p", "将保存原句、书名与原文位置。", "aiHint");
  state.setAttribute("role", "status");
  let noteBox = null;
  let noteLabel = null;
  if (options.hasNote) {
    noteLabel = element("label", "", "nbChoiceRow");
    noteBox = element("input");
    noteBox.type = "checkbox";
    noteBox.checked = true;
    noteLabel.append(
      noteBox,
      "同时带上我的批注（副本：" + options.note.slice(0, 18) + "…）",
    );
  }
  let answerBox = null;
  let answerLabel = null;
  if (options.hasAnswer) {
    answerLabel = element("label", "", "nbChoiceRow");
    answerBox = element("input");
    answerBox.type = "checkbox";
    answerBox.checked = true;
    answerLabel.append(
      answerBox,
      "同时带上 AI 回答（" + options.answerCount + " 条，副本）",
    );
  }
  const save = action(
    "收进笔记本",
    async () => {
      const copy = buildCopy({
        id: crypto.randomUUID(),
        notebook: select.value,
        book,
        text,
        mark,
        answers: options.answers,
        withNote: !!noteBox?.checked,
        withAnswer: !!answerBox?.checked,
      });
      if (!copy) {
        state.textContent = "这条记录没有可保存的原句。";
        return;
      }
      save.disabled = true;
      try {
        await db.addCopy(copy);
      } catch (e) {
        save.disabled = false;
        state.textContent = failureText(e, "收进失败");
        return;
      }
      const target = items.find((item) => item.id === select.value);
      $("popup").close();
      say("已收进《" + target.title + "》的独立副本。");
      refreshNotebookPeek();
    },
    "primary",
  );
  const sync = () => {
    const target = items.find((item) => item.id === select.value);
    const duplicate = findDuplicate(copies, {
      notebook: select.value,
      book: book.id,
      start: mark.start,
      end: mark.end,
      quote,
      note: noteBox?.checked ? options.note : "",
      answers: answerBox?.checked ? options.answers : [],
    });
    save.disabled = !!duplicate;
    state.textContent = duplicate
      ? "《" + target.title + "》已收录过同一条摘录，不会重复添加。"
      : "将保存到《" +
        target.title +
        "》：原句、书名、原文位置" +
        (noteBox?.checked ? "、我的批注" : "") +
        (answerBox?.checked ? "、AI 回答" : "") +
        "（均为独立副本）。";
  };
  select.onchange = sync;
  noteBox?.addEventListener("change", sync);
  answerBox?.addEventListener("change", sync);
  c.append(
    element("label", "目标笔记本"),
    select,
    element("blockquote", quote, "nbQuote"),
    element(
      "small",
      "《" + book.title + "》 · 原文位置 " + mark.start + "–" + mark.end,
      "aiHint",
    ),
  );
  if (noteLabel) c.append(noteLabel);
  if (answerLabel) c.append(answerLabel);
  c.append(state);
  if (!options.hasNote && !options.hasAnswer)
    c.append(
      element(
        "small",
        "这条还没有个人批注或 AI 回答，只保存原句、书名与位置。",
        "aiHint",
      ),
    );
  c.append(
    action(
      "＋ 新建一本",
      () => createNotebook(() => collectMark(mark)),
      "secondary",
    ),
    save,
  );
  sync();
}
// 从副本回到原书原句：来源书不在书架时只提示，不改动任何数据。
async function jumpToCopy(copy) {
  let shelf;
  try {
    shelf = await db.books();
  } catch (error) {
    failure(error);
    return;
  }
  const source = shelf.find((item) => item.id === copy.book);
  const status = copyStatus(copy, source);
  if (!source || source.removed || source.pendingText) {
    say(status.label + "。" + status.hint, 5200);
    return;
  }
  let sourceText;
  try {
    sourceText = await db.textFor(copy.book);
  } catch (error) {
    failure(error);
    return;
  }
  if (!sourceText) {
    say("来源书正文已不在本机；重新导入同一文件后即可回到原句。", 5200);
    return;
  }
  const result = locate(sourceText, copy);
  if (!["exact", "fuzzy", "legacy"].includes(result.status)) {
    say("这段原句在来源书中无法确认位置；摘录副本仍保留。", 5200);
    return;
  }
  if (result.status === "fuzzy")
    db.editCopy(copy.id, { start: result.start, end: result.end }).catch(() => {});
  closeNotebookDrawer();
  $("popup").close();
  await open(source, result.start);
  flashCopy(result.start, result.end, copy.quote.length);
  say("已回到《" + source.title + "》的原句。", 2400);
}
function flashCopy(start, end, length = 80) {
  const to = Math.min(end, start + Math.max(40, length));
  if (!rangeHighlight("copyFlash", start, to)) return;
  clearTimeout(copyFlashTimer);
  copyFlashTimer = setTimeout(
    () => CSS.highlights?.delete("copyFlash"),
    2600,
  );
}
// 抽出前记下选段；笔记本层不改动 offset / tool / active / drafts，收起时只补回选段。
function captureReaderState() {
  const selection = getSelection();
  const ranges = [];
  if (selection && !selection.isCollapsed)
    for (let i = 0; i < selection.rangeCount; i++)
      ranges.push(selection.getRangeAt(i).cloneRange());
  return {
    offset, tool, ranges, drafts: new Map(drafts),
    excerpt: active?.tool ? active : selectedRange(),
  };
}
function restoreReaderState(state) {
  if (!state) return;
  for (const [name, value] of state.drafts) drafts.set(name, value);
  if (!state.ranges.length) return;
  const selection = getSelection();
  selection.removeAllRanges();
  for (const range of state.ranges)
    if (range.startContainer.isConnected && range.endContainer.isConnected)
      selection.addRange(range);
}
async function refreshNotebookPeek() {
  const peek = $("notebookPeek");
  const token = ++peekToken;
  if ($("reader").hidden || !book || (active && narrow.matches)) {
    peek.hidden = true;
    return;
  }
  let list;
  try {
    list = await notebookList();
  } catch {
    peek.hidden = true;
    return;
  }
  if (token !== peekToken || (active && narrow.matches)) {
    peek.hidden = true;
    return;
  }
  peek.hidden = false;
  const target = lastNotebook(list);
  if (!target) {
    peek.style.setProperty("--nb-art", "url(art/cover-3.png)");
    $("peekTitle").textContent = "新建笔记本";
    $("peekSummary").textContent = "把不同书的摘录收在一起";
    peek.setAttribute("aria-label", "新建跨书笔记本");
    return;
  }
  let entries = [];
  try {
    entries = (await db.copiesFor(target.id)).map(normalizeCopy).filter(Boolean);
  } catch {}
  if (token !== peekToken || (active && narrow.matches)) {
    peek.hidden = true;
    return;
  }
  const summary = notebookSummary(entries);
  $("peekTitle").textContent = target.title;
  $("peekSummary").textContent = summary;
  peek.style.setProperty("--nb-art", "url(art/cover-" + target.cover + ".png)");
  peek.setAttribute(
    "aria-label",
    "抽出笔记本《" + target.title + "》，" + summary,
  );
}
function renderDrawerRail(items, target) {
  const rail = $("drawerRail");
  const list = element("div", "", "drawerNotebookList");
  for (const item of items) {
    const button = action("", () => loadDrawerNotebook(item.id, items), "drawerNotebook");
    const art = element("span", "", "miniCover");
    art.style.setProperty("--mini-art", "url(art/cover-" + item.cover + ".png)");
    if (item.id === target?.id) button.setAttribute("aria-current", "true");
    button.append(art, element("span", item.title));
    list.append(button);
  }
  rail.replaceChildren(
    element("h3", "笔记本"),
    list,
    action("＋ 新建笔记本", () => createNotebook((id) => loadDrawerNotebook(id)), "drawerNew"),
  );
}
async function loadDrawerNotebook(id, list) {
  const token = ++drawerToken;
  let items;
  try {
    items = list ?? (await notebookList());
  } catch (error) {
    failure(error);
    return;
  }
  const target = items.find((item) => item.id === id) ?? lastNotebook(items);
  if (!target) {
    drawerEmpty($("drawerPane"));
    return;
  }
  activeNotebook = target;
  notebooks = items;
  let copies, books;
  try {
    [copies, books] = await Promise.all([db.copiesFor(target.id), db.books()]);
  } catch (error) {
    failure(error);
    return;
  }
  if (token !== drawerToken || !drawerOpen) return;
  $("drawerTitle").textContent = target.title;
  $("drawerManage").disabled = false;
  $("notebookDrawer").style.setProperty("--nb-cover", notebookBindings[target.cover]);
  renderDrawerRail(items, target);
  mountNotebook(
    $("drawerPane"),
    target,
    sortEntries(copies.map(normalizeCopy).filter(Boolean)),
    sourcesOf(books),
    { compact: true, onRefresh: refreshNotebookPeek },
  );
  const stamp = Date.now();
  target.lastUsedAt = stamp;
  db.changeNotebook(target.id, { lastUsedAt: stamp }).catch(() => {});
}
async function openNotebookDrawer() {
  if (drawerOpen || $("reader").hidden) return;
  // 窄屏同一时间只保留一个底部抽屉：先收起批注／提问层。
  if (narrow.matches && active) show(offset);
  if (!notebookState) notebookState = captureReaderState();
  drawerOpen = true;
  const token = ++drawerToken;
  let list;
  try {
    list = await notebookList();
  } catch (error) {
    failure(error);
    closeNotebookDrawer();
    return;
  }
  if (token !== drawerToken || !drawerOpen) return;
  notebooks = list;
  const target = lastNotebook(list);
  const drawer = $("notebookDrawer");
  const peek = $("notebookPeek");
  peek.setAttribute("aria-expanded", "true");
  const reduceMotion = matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (!narrow.matches && !reduceMotion) {
    const cover = element("div", "", "notebookLift");
    cover.setAttribute("aria-hidden", "true");
    cover.style.setProperty("--nb-art", "url(art/cover-" + (target?.cover ?? 3) + ".png)");
    cover.append(element("span", target?.title ?? "笔记本"));
    $("desk").append(cover);
    try {
      await cover.animate(
        [
          { transform: "translateY(95%) rotate(-2deg)", opacity: 0.68 },
          { transform: "translateY(0) rotate(-6deg)", opacity: 1, offset: 0.76 },
          { transform: "translateY(-5%) rotate(-6deg)", opacity: 0.24 },
        ],
        { duration: 235, easing: "cubic-bezier(.18,.73,.2,1)" },
      ).finished;
    } finally {
      cover.remove();
    }
    if (token !== drawerToken || !drawerOpen) return;
  }
  drawer.hidden = false;
  $("drawerCollect").hidden = !notebookState?.excerpt;
  drawer.style.setProperty("--nb-cover", notebookBindings[target?.cover ?? 3]);
  if (!target) {
    $("drawerTitle").textContent = "跨书笔记本";
    renderDrawerRail(list, null);
    drawerEmpty($("drawerPane"));
  } else await loadDrawerNotebook(target.id, list);
  if (!drawerOpen) return;
  if (!reduceMotion)
    drawer.animate(
      [
        { opacity: 0, transform: "translateY(22px)" },
        { opacity: 1, transform: "none" },
      ],
      { duration: 220, easing: "cubic-bezier(.2,.7,.22,1)" },
    );
  $("drawerFold").focus({ preventScroll: true });
}
function closeNotebookDrawer(restoreFocus = false) {
  if (!drawerOpen) return;
  drawerOpen = false;
  drawerToken++;
  const state = notebookState;
  notebookState = null;
  $("notebookDrawer").hidden = true;
  $("drawerPane").replaceChildren();
  $("notebookPeek").setAttribute("aria-expanded", "false");
  restoreReaderState(state);
  if (restoreFocus) $("notebookPeek").focus({ preventScroll: true });
  refreshNotebookPeek();
}
async function chooseDrawerNotebook() {
  if (!notebooks.length) {
    createNotebook((id) => loadDrawerNotebook(id));
    return;
  }
  await fillNotebookCache();
  const c = popup("换一本笔记本");
  for (const item of notebooks) {
    const button = action(
      "",
      () => {
        $("popup").close();
        loadDrawerNotebook(item.id);
      },
      "nbChoice",
    );
    const mini = element("span", "", "miniCover");
    mini.style.setProperty(
      "--mini-art",
      "url(art/cover-" + item.cover + ".png)",
    );
    const label = element("span", "", "");
    label.append(
      element("strong", item.title),
      element(
        "small",
        notebookSummary([...(notebookEntriesCache.get(item.id) ?? [])]),
      ),
    );
    button.append(mini, label);
    c.append(button);
  }
  c.append(
    action(
      "＋ 新建笔记本",
      () => createNotebook((id) => loadDrawerNotebook(id)),
      "secondary",
    ),
  );
}
// 换本弹窗的条目概览按需缓存；没有缓存时只显示「打开后查看」。
const notebookEntriesCache = new Map();
async function fillNotebookCache() {
  try {
    const copies = (await db.allCopies()).map(normalizeCopy).filter(Boolean);
    notebookEntriesCache.clear();
    for (const copy of copies) {
      if (!notebookEntriesCache.has(copy.notebook))
        notebookEntriesCache.set(copy.notebook, []);
      notebookEntriesCache.get(copy.notebook).push(copy);
    }
  } catch {}
}
$("notebooks").onclick = () => openNotebook();
$("toNotebooks").onclick = () => openNotebook();
$("newNotebook").onclick = () => createNotebook();
$("createFirstNotebook").onclick = () => createNotebook();
$("notebookAll").onclick = () => openThemes();
$("notebookManage").onclick = () => {
  if (activeNotebook) manageNotebook(activeNotebook);
};
$("notebookExport").onclick = () => {
  if (activeNotebook) exportNotebook(activeNotebook);
};
// 按钮默认动作会清掉选段，所以在 pointerdown / mousedown 阶段先记住阅读现场。
function rememberReaderState() {
  if (!drawerOpen && !notebookState) notebookState = captureReaderState();
}
$("notebookPeek").addEventListener("pointerdown", rememberReaderState);
$("notebookPeek").addEventListener("mousedown", rememberReaderState);
$("notebookPeek").onclick = () => openNotebookDrawer();
$("drawerManage").onclick = () => {
  if (!activeNotebook) return;
  manageNotebook(activeNotebook, {
    after: async (id) => {
      await loadDrawerNotebook(id);
      refreshNotebookPeek();
    },
  });
};
$("drawerSwitch").onclick = () => chooseDrawerNotebook();
$("drawerAll").onclick = () => openThemes();
$("drawerCollect").onclick = () => {
  if (notebookState?.excerpt) collectMark(notebookState.excerpt);
};
$("drawerFold").onclick = () => closeNotebookDrawer(true);
$("notebookDrawer").addEventListener("keydown", (e) => {
  if (e.key !== "Escape") return;
  e.stopPropagation();
  closeNotebookDrawer(true);
});
async function shelf(id, keepExpanded = false) {
  view("library");
  const token = loadId;
  await initialized;
  const list = await db.books();
  if (token !== loadId) return;
  const previousId = library[current]?.id;
  library = list
    .filter((item) => !item.removed && !item.pendingText)
    .sort((a, b) => b.created - a.created);
  retired = list
    .filter((item) => (item.removed || item.pendingText) && item.title)
    .sort((a, b) => (b.created ?? 0) - (a.created ?? 0));
  // 未指定书时沿用当前选中，切书后再次进入书架不会跳回第一本。
  const wanted = id ?? previousId;
  current = Math.max(
    0,
    library.findIndex((b) => b.id === wanted),
  );
  expanded = keepExpanded && library.length > 1;
  if (spineView) keepRack();
  drawShelf();
}
$("home").onclick = () => {
  view("welcome");
  spark();
};
$("shelf").onclick = $("enter").onclick = () => shelf(book?.id);
$("prevBook").onclick = () => shift(-1);
$("nextBook").onclick = () => shift(1);
$("layout").onclick = () => {
  expanded = !expanded;
  drawShelf();
};
// 两套视图共存：叠放视图底部进书脊书架，书脊书架底部回叠放。
$("toSpines").onclick = () => {
  spineView = true;
  expanded = false;
  keepRack();
  drawShelf();
};
$("toStack").onclick = () => {
  spineView = false;
  drawShelf();
};
$("rackPrev").onclick = () => {
  if (rack > 0) {
    rack--;
    drawSpines();
  }
};
$("rackNext").onclick = () => {
  rack++;
  drawSpines();
};
$("spineManage").onclick = () => choose(library[current], false);
$("continue").onclick = () => open(library[current]);
$("cover").onclick = () => choose(library[current], false);
$("addFirst").onclick = () => $("import").click();
async function removalCounts(item) {
  const [list, copies] = await Promise.all([
    db.annotations(item.id),
    db.copiesForBook(item.id),
  ]);
  const entries = list.filter((entry) => entry.kind !== "answer");
  const pen = entries.filter((entry) => entry.tool === "pen");
  const marker = entries.filter((entry) => entry.tool === "marker");
  return {
    pen: pen.length,
    marker: marker.length,
    notes: pen.filter((entry) => (entry.note || "").trim()).length,
    answers: list.filter((entry) => entry.kind === "answer").length,
    tags: (item.tags ?? []).length,
    bookmark: item.bookmark ? 1 : 0,
    progress: item.position ? 1 : 0,
    // 信笺挂在书籍记录上，随「保留记录」一并保留。
    letters: hasLetter(item) ? 1 : 0,
    // 笔记本里的条目是独立副本，不随本书删除，只提示数量。
    copies: copies.length,
  };
}
function keptSummary(counts) {
  const parts = [
    "勾画 " + (counts.pen + counts.marker) + " 处",
    "AI 记录 " + counts.answers + " 条",
    "彩签 " + counts.tags + " 枚",
  ];
  if (counts.letters) parts.push("整书信笺 " + counts.letters + " 张");
  if (counts.bookmark) parts.push("返回书签 1 枚");
  if (counts.progress) parts.push("阅读进度");
  return "将保留：" + parts.join(" · ") + "。";
}
function scopeList(counts) {
  const list = element("ul", "", "scopeList");
  for (const line of clearScopeLines(counts))
    list.append(element("li", line));
  return list;
}
async function confirmRemoval(item) {
  let counts;
  try {
    counts = await removalCounts(item);
  } catch (error) {
    failure(error);
    return;
  }
  const c = popup("移出书架？");
  const sample = samples.some((s) => s.id === item.id);
  const info = element("p");
  const kept = element("p", keptSummary(counts), "aiHint");
  // 笔记本里的副本独立存放，既不随书保留，也不随书删除；这里明确告知。
  const copiesNote = counts.copies
    ? element(
        "p",
        "跨书笔记本中还有 " +
          counts.copies +
          " 条来自这本书的副本；摘录是独立副本，不随本书移出或删除，仍可在笔记本中阅读。",
        "aiHint",
      )
    : null;
  const label = element("label", "", "clearData");
  const clear = element("input");
  clear.type = "checkbox";
  label.append(clear, "同时删除阅读记录，无法恢复");
  const scope = element("section", "", "removeScope");
  const actions = element("div", "", "manageActions");
  const cancel = action("取消", () => $("popup").close(), "secondary");
  const remove = action("确认移出", () => {}, "primary danger");
  const perform = async () => {
    remove.disabled = true;
    cancel.disabled = true;
    const index = library.findIndex((b) => b.id === item.id);
    const next =
      item.id === library[current].id
        ? (library[index + 1] ?? library[index - 1])
        : library[current];
    try {
      await db.removeBook(item.id, clear.checked, sample);
    } catch (error) {
      remove.disabled = false;
      cancel.disabled = false;
      failure(error);
      return;
    }
    if (book?.id === item.id) {
      book = active = null;
      marks = [];
      answers = [];
      text = "";
      for (const id of ["left", "right", "aside", "name", "ribbons"])
        $(id).replaceChildren();
      CSS.highlights?.delete("translation");
    }
    $("popup").close();
    await shelf(next?.id, expanded);
    say(
      clear.checked
        ? "已移出书籍并删除阅读记录。"
        : "已移出书籍，阅读记录已保留，重新导入同一文件即可恢复。",
    );
  };
  const finalConfirm = () => {
    const final = element("section", "", "finalConfirm");
    const row = element("div", "", "manageActions");
    const back = action(
      "返回",
      () => {
        final.remove();
        clear.disabled = false;
        remove.disabled = false;
        remove.focus();
      },
      "secondary",
    );
    const confirm = action(
      "确认删除并移出",
      async () => {
        confirm.disabled = true;
        back.disabled = true;
        await perform();
      },
      "primary danger",
    );
    row.append(back, confirm);
    final.append(
      element(
        "p",
        "请再确认一次：以下阅读记录将从本机删除，无法恢复。",
        "aiCallout",
      ),
      scopeList(counts),
      element(
        "p",
        "电脑里的原文件不受影响；重新导入同一文件得到的是一本没有阅读记录的新书。",
        "aiHint",
      ),
      row,
    );
    clear.disabled = true;
    remove.disabled = true;
    c.append(final);
    final.scrollIntoView({ block: "nearest" });
    back.focus();
  };
  remove.onclick = () => {
    if (clear.checked) finalConfirm();
    else perform();
  };
  const sync = () => {
    scope.replaceChildren();
    kept.hidden = clear.checked;
    if (clear.checked)
      scope.append(
        element("h3", "将删除的范围", "sectionTitle"),
        scopeList(counts),
        element(
          "p",
          "删除后无法恢复；电脑里的原文件不受影响。",
          "aiHint",
        ),
      );
    remove.textContent = clear.checked ? "移出并删除记录" : "确认移出";
    info.textContent = clear.checked
      ? "开卷会一并删除这本书的阅读记录；下一步还会再确认一次。"
      : sample
        ? "默认只移除书架上的正文并保留阅读记录，可从「导入电子书」恢复试读书。"
        : "默认只移除书架上的正文并保留阅读记录。电脑里的原文件不受影响，重新导入同一文件即可恢复。";
  };
  clear.onchange = sync;
  actions.append(cancel, remove);
  c.append(
    element("p", "《" + item.title + "》", "bookTitle"),
    info,
    kept,
    ...(copiesNote ? [copiesNote] : []),
    label,
    scope,
    actions,
  );
  sync();
  cancel.focus();
}
function choose(item, isNew) {
  const c = popup(isNew ? "为新书选择封面" : "管理书籍");
  const title = element("input");
  title.value = item.title;
  title.maxLength = 120;
  title.setAttribute("aria-label", "书名");
  title.placeholder = "输入书名";
  let design = item.cover ?? 0;
  const options = element("div", "", "choices");
  function draw() {
    options.replaceChildren();
    designs.forEach((label, index) => {
      const b = cover(title.value.trim() || "书名", index, () => {
        design = index;
        for (const [i, x] of Array.from(options.children).entries())
          x.setAttribute("aria-pressed", i === index);
      });
      b.title = label;
      b.setAttribute("aria-pressed", design === index);
      options.append(b);
    });
  }
  const error = element("p");
  error.setAttribute("role", "alert");
  title.oninput = () => {
    error.textContent = "";
    draw();
  };
  draw();
  const submit = action(
    isNew ? "加入书架" : "保存修改",
    async () => {
      if (!title.value.trim()) {
        error.textContent = "请填写书名。";
        return;
      }
      submit.disabled = true;
      const fields = { cover: design, title: title.value.trim() };
      try {
        if (isNew) await db.addBook({ ...item, ...fields });
        else await db.changeBook(item.id, fields);
        $("popup").close();
        await shelf(item.id, !isNew && expanded);
        say(isNew ? "已加入书架，点击封面开始阅读。" : "书名与封面已保存。");
      } catch (e) {
        error.textContent =
          e.name === "ConstraintError"
            ? "这本书已在书架。"
            : "保存失败，请检查浏览器存储空间。";
        submit.disabled = false;
      }
    },
    "primary",
  );
  const label = element("label", isNew ? "书名" : "修改书名");
  label.append(title);
  title.onkeydown = (e) => {
    if (e.key === "Enter" && !e.isComposing) submit.click();
  };
  const actions = element("div", "", "manageActions");
  if (!isNew)
    actions.append(
      action(
        "编辑信笺",
        () => openLetter(item),
        "letterEntry",
      ),
      action("移出书架", () => confirmRemoval(item), "removeBook"),
    );
  actions.append(submit);
  c.append(label, options, error);
  if (!isNew)
    c.append(
      element(
        "p",
        "改名或换封面只更新显示；书籍身份、原文位置与勾画、批注、AI 记录都不变。",
        "aiHint",
      ),
      element(
        "p",
        "整书信笺从「编辑信笺」单独写作或取下，不影响书籍与任何记录。",
        "aiHint",
      ),
    );
  c.append(actions);
}
// 首次开书询问一次：4 种纸色 × 3 种返回书签样式。关闭弹窗等于沿用默认，
// 之后随时可从阅读页的「外观」重新选择，两本书各存各的。
let appearanceRevert = null;
function openAppearance(item, first) {
  const stored = normalizeAppearance(item.appearance);
  const sample = Array.from(item.title || "开卷").slice(0, 2).join("");
  let picked = { ...stored };
  const c = popup(first ? "选择阅读外观" : "阅读外观");
  $("popup").classList.add("lookDialog");
  c.append(
    element(
      "p",
      "仅应用于《" +
        item.title +
        "》，之后可在阅读页「外观」中更改。",
      "aiHint",
    ),
    element("h3", "纸张", "sectionTitle"),
  );
  const papers = element("div", "", "paperChoices");
  papers.setAttribute("role", "radiogroup");
  papers.setAttribute("aria-label", "纸张");
  const paperButtons = PAPERS.map((paper, index) => {
    const b = action("", () => pick({ ...picked, paper: index }), "paperChoice");
    b.style.setProperty("--card-paper", paper.color);
    b.style.setProperty("--card-ink", paper.ink);
    b.dataset.paper = String(index);
    b.setAttribute("role", "radio");
    b.setAttribute("aria-label", paper.name + "纸");
    b.append(
      element("span", sample, "paperSample"),
      element("small", paper.name, "lookLabel"),
    );
    return b;
  });
  papers.append(...paperButtons);
  c.append(papers, element("h3", "返回书签", "sectionTitle"));
  const ribbons = element("div", "", "ribbonChoices");
  ribbons.setAttribute("role", "radiogroup");
  ribbons.setAttribute("aria-label", "返回书签样式");
  const ribbonButtons = RIBBONS.map((ribbon, index) => {
    const b = action("", () => pick({ ...picked, ribbon: index }), "ribbonChoice");
    b.dataset.ribbon = String(index);
    b.setAttribute("role", "radio");
    b.setAttribute("aria-label", ribbon.name + "书签");
    const stage = element("span", "", "ribbonStage");
    stage.append(element("span", "", "ribbonPreview ribbon-" + ribbon.id));
    b.append(stage, element("small", ribbon.name, "lookLabel"));
    return b;
  });
  ribbons.append(...ribbonButtons);
  c.append(ribbons);
  const actions = element("div", "", "lookActions");
  const state = element("p", "", "lookState");
  state.setAttribute("role", "status");
  const finish = async (value, message) => {
    const appearance = applyAppearance(value);
    if (book) renderSource();
    if (book?.id === item.id) {
      state.textContent = "正在保存…";
      for (const button of actions.querySelectorAll("button"))
        button.disabled = true;
      const previous = book.appearance;
      try {
        await save({ appearance });
      } catch (e) {
        book.appearance = previous;
        for (const button of actions.querySelectorAll("button"))
          button.disabled = false;
        state.textContent = failureText(e, "外观保存失败");
        return;
      }
    }
    appearanceRevert = null;
    $("popup").close();
    item.appearance = appearance;
    if (message) say(message, 2800);
  };
  const sync = () => {
    for (const [index, b] of paperButtons.entries())
      b.setAttribute("aria-checked", String(index === picked.paper));
    for (const [index, b] of ribbonButtons.entries())
      b.setAttribute("aria-checked", String(index === picked.ribbon));
    c.style.setProperty("--preview-paper", PAPERS[picked.paper].color);
    c.style.setProperty("--preview-ink", PAPERS[picked.paper].ink);
  };
  const pick = (next) => {
    picked = next;
    applyAppearance(picked);
    if (book) renderSource();
    sync();
  };
  actions.append(
    action(
      first ? "沿用默认并开书" : "恢复默认",
      () =>
        finish(
          DEFAULT_APPEARANCE,
          first
            ? "已沿用默认外观，可在阅读页「外观」中更改。"
            : "已恢复默认外观。",
        ),
      "linkButton",
    ),
    action(first ? "开始阅读" : "保存外观", () => finish(picked, "阅读外观已保存。"), "primary"),
  );
  c.append(actions, state);
  sync();
  appearanceRevert = {
    value: first ? DEFAULT_APPEARANCE : stored,
    save: first,
  };
  // 焦点落在当前纸色上，键盘读者从选项开始，而不是先撞到关闭按钮。
  paperButtons[picked.paper].focus({ preventScroll: true });
}
// 点是预览、关掉就回退；首次开书时关掉视为沿用默认并记下，避免每次重开都问。
$("popup").addEventListener("close", () => {
  $("popup").classList.remove("lookDialog");
  $("popup").classList.remove("letterDialog");
  const pending = appearanceRevert;
  appearanceRevert = null;
  if (!pending) return;
  const appearance = applyAppearance(pending.value);
  if (book) renderSource();
  if (!pending.save) return;
  save({ appearance })
    .then(() => say("已沿用默认外观，可在阅读页「外观」中更改。", 2800))
    .catch((error) => {
      const info = describeFailure(error, "外观保存失败");
      say(info.title + " · " + info.detail, 6200);
    });
});
// 整书信笺（画板 S6）：从「管理书籍」进入，左侧直接书写，右侧换纸张、装饰与夹子色。
// 保存后封面与书脊的夹子同步换色；直接关闭即放弃本次修改；空信笺不创建对象。
function openLetter(item) {
  const existing = normalizeLetter(item.letter);
  const picked = { ...(existing ? letterStyle(existing) : DEFAULT_LETTER_STYLE) };
  const c = popup(existing ? "整书信笺" : "写一张整书信笺");
  $("popup").classList.add("letterDialog");
  c.append(
    element(
      "p",
      "《" +
        item.title +
        "》附带的私人信，只保存在这台设备，不进正文、不算批注，也不会随勾画一起删除。",
      "aiHint",
    ),
  );
  const stage = element("div", "", "letterStage");
  const sheet = element("div", "", "letterSheet");
  sheet.dataset.paper = String(picked.paper);
  const ornament = ornamentIcon(picked.ornament, "letterOrnament");
  const body = element("textarea", "", "letterBody");
  body.value = existing?.body ?? "";
  body.maxLength = LETTER_MAX_BODY;
  body.placeholder = "写一封只给这本书的信……";
  body.setAttribute("aria-label", "信笺正文");
  const clip = clipShape("letter", picked);
  const heading = element("strong", item.title, "letterBookTitle");
  const stamp = element("time", "", "letterDate");
  const date = new Date(existing?.updatedAt ?? Date.now());
  stamp.dateTime = date.toISOString();
  stamp.textContent = date.toLocaleDateString("zh-CN", { month: "long", day: "numeric" });
  sheet.append(clip, heading, body, ornament, stamp);
  stage.append(sheet);
  // 画板 S6：左侧直接书写，右侧换纸张、装饰与夹子颜色。
  const studio = element("div", "", "letterStudio");
  const options = element("div", "", "letterOptions");
  studio.append(stage, options);
  c.append(studio);
  const preview = element("div", "", "letterPreview");
  const previewWrap = element("div", "", "letterPreviewBook");
  const previewArt = element("span", "", "letterPreviewArt");
  const previewClip = clipShape("cover", picked);
  previewWrap.append(previewArt, previewClip);
  previewArt.style.setProperty("--art", "url(art/cover-" + (item.cover ?? 0) + ".png)");
  const previewLabel = element("small", "", "letterPreviewLabel");
  preview.append(previewWrap, previewLabel);
  options.append(preview);

  const group = (title) => {
    const head = element("h3", title, "sectionTitle");
    const box = element("div", "", "letterChoices");
    options.append(head, box);
    return box;
  };
  const papers = group("信纸");
  papers.setAttribute("role", "group");
  papers.setAttribute("aria-label", "信纸");
  const paperButtons = LETTER_PAPERS.map((paper, index) => {
    const b = action("", () => pick({ paper: index }), "letterChoice letterPaper");
    b.dataset.paper = String(index);
    b.style.setProperty("--swatch", paper.color);
    b.style.setProperty("--swatch-ink", paper.ink);
    b.setAttribute("aria-pressed", "false");
    b.setAttribute("aria-label", paper.name + "信纸");
    b.append(element("i"), element("small", paper.name));
    return b;
  });
  papers.append(...paperButtons);
  const ornaments = group("装饰");
  ornaments.setAttribute("role", "group");
  ornaments.setAttribute("aria-label", "装饰");
  const ornamentButtons = LETTER_ORNAMENTS.map((value, index) => {
    const b = action("", () => pick({ ornament: index }), "letterChoice letterOrnamentChoice");
    b.dataset.ornament = String(index);
    b.setAttribute("aria-pressed", "false");
    b.setAttribute("aria-label", value.name + "装饰");
    b.append(ornamentIcon(index), element("small", value.name));
    return b;
  });
  ornaments.append(...ornamentButtons);
  const metals = group("夹子金属色");
  metals.setAttribute("role", "group");
  metals.setAttribute("aria-label", "夹子金属色");
  const metalButtons = LETTER_METALS.map((value, index) => {
    const b = action("", () => pick({ metal: index }), "letterChoice letterMetal");
    b.dataset.metal = String(index);
    b.style.setProperty("--swatch", value.color);
    b.setAttribute("aria-pressed", "false");
    b.setAttribute("aria-label", value.name + "夹子");
    b.append(element("i"), element("small", value.name));
    return b;
  });
  metals.append(...metalButtons);

  const state = element("p", "", "letterState");
  state.setAttribute("role", "status");
  const actions = element("div", "", "letterActions");
  if (existing)
    actions.append(
      action(
        "取下信笺",
        () => confirmRemoveLetter(item, c),
        "secondary danger",
      ),
    );
  const submit = action(
    "保存信笺",
    async () => {
      const now = Date.now();
      const value = normalizeLetter({
        ...picked,
        body: body.value,
        created: existing?.created ?? now,
        updatedAt: now,
      });
      if (!value) {
        state.textContent = "空信笺不会保存；写上几行字再保存。";
        body.focus();
        return;
      }
      submit.disabled = true;
      try {
        await db.changeBook(item.id, { letter: value });
      } catch (e) {
        submit.disabled = false;
        state.textContent = failureText(e, "信笺保存失败");
        return;
      }
      item.letter = value;
      $("popup").close();
      if (!$("library").hidden) drawShelf();
      say(
        existing
          ? "整书信笺已保存，封面与书脊的夹子同步更新。"
          : "已留下整书信笺，封面与书脊都有夹子了。",
      );
    },
    "primary",
  );
  actions.append(submit);
  options.append(actions, state);

  const pick = (patch) => {
    Object.assign(picked, patch);
    sync();
  };
  const sync = () => {
    const paper = LETTER_PAPERS[picked.paper];
    sheet.dataset.paper = String(picked.paper);
    sheet.style.setProperty("--letter-paper", paper.color);
    sheet.style.setProperty("--letter-ink", paper.ink);
    sheet.style.setProperty("--letter-rule", paper.rule);
    sheet.style.setProperty("--letter-metal", LETTER_METALS[picked.metal].color);
    const artwork = clipArtwork(picked);
    clip.querySelector("image").setAttribute("href", artwork);
    previewClip.querySelector("image").setAttribute("href", artwork);
    previewLabel.textContent = LETTER_ORNAMENTS[picked.ornament].name + " · " +
      LETTER_METALS[picked.metal].name;
    ornament.replaceChildren(...ornamentShapes(picked.ornament));
    for (const [index, b] of paperButtons.entries())
      b.setAttribute("aria-pressed", String(index === picked.paper));
    for (const [index, b] of ornamentButtons.entries())
      b.setAttribute("aria-pressed", String(index === picked.ornament));
    for (const [index, b] of metalButtons.entries())
      b.setAttribute("aria-pressed", String(index === picked.metal));
    submit.disabled = !body.value.trim();
    state.textContent = body.value.trim()
      ? letterStyleSummary(picked)
      : "空信笺不会创建，也不会保存；写上几行字再保存。";
  };
  body.oninput = sync;
  sync();
  body.focus({ preventScroll: true });
}
function letterStyleSummary({ paper, ornament, metal }) {
  return (
    "将保存：" +
    LETTER_PAPERS[paper].name +
    " · " +
    LETTER_ORNAMENTS[ornament].name +
    " · " +
    LETTER_METALS[metal].name +
    "夹子。换样式不改动正文。"
  );
}
// 取下需再确认一次；只移除信笺与夹子，书籍、勾画、批注与 AI 记录都不动。
function confirmRemoveLetter(item, container) {
  if (container.querySelector(".letterRemoveConfirm")) return;
  const box = element("section", "", "letterRemoveConfirm");
  const row = element("div", "", "manageActions");
  const cancel = action("保留信笺", () => box.remove(), "secondary");
  const remove = action(
    "确认取下",
    async () => {
      remove.disabled = true;
      cancel.disabled = true;
      try {
        await db.changeBook(item.id, { letter: null });
      } catch (error) {
        remove.disabled = false;
        cancel.disabled = false;
        failure(error);
        return;
      }
      item.letter = null;
      $("popup").close();
      if (!$("library").hidden) drawShelf();
      say("已取下整书信笺；书籍与阅读记录都没有改动。");
    },
    "primary danger",
  );
  row.append(cancel, remove);
  box.append(
    element("p", "取下这张信笺？只移除信笺与封面、书脊上的回形针。", "aiCallout"),
    element(
      "p",
      "书籍、原文、勾画、个人批注、彩签与 AI 记录都不会改动；取下后这封信的正文不再保留。",
      "aiHint",
    ),
    row,
  );
  container.append(box);
  box.scrollIntoView({ block: "nearest" });
  cancel.focus();
}
// 导入失败的记录保留文件名与原因，重新打开导入时仍能看到；书架不会留下空书。
const importFailures = [];
function noteFailure(file, error) {
  importFailures.unshift({
    name: file?.name || "未命名文件",
    reason: error?.message || "无法读取文件",
  });
  if (importFailures.length > 5) importFailures.length = 5;
}
function renderFailures(container) {
  container.replaceChildren();
  if (!importFailures.length) return;
  container.append(element("h3", "最近的导入失败", "sectionTitle"));
  const list = element("ul", "", "importFailures");
  for (const item of importFailures)
    list.append(element("li", "《" + item.name + "》 · " + item.reason));
  container.append(
    list,
    element(
      "p",
      "失败的文件没有加入书架，也不会留下空书；修正后可以重新选择或拖入。",
      "aiHint",
    ),
  );
}
async function importFile(file, setStatus = () => {}) {
  if (!file) return false;
  setStatus("正在读取《" + file.name + "》…");
  try {
    const parsed = await parseBook(file);
    const old = (await db.books()).find((b) => b.id === parsed.id);
    if (old?.removed) {
      choose(
        { ...parsed, title: old.title ?? parsed.title, cover: old.cover ?? parsed.cover },
        true,
      );
      return true;
    }
    if (old?.pendingText) {
      await db.addBook({
        ...parsed,
        title: old.title || parsed.title,
        cover: old.cover ?? parsed.cover,
      });
      if ($("popup").open) $("popup").close();
      await shelf(old.id);
      say("已补上正文，原有阅读记录已恢复。");
      return true;
    }
    if (old) {
      if ($("popup").open) $("popup").close();
      await shelf(old.id);
      say("书架已有这本书，已定位到原书。");
      return true;
    }
    choose(parsed, true);
    return true;
  } catch (e) {
    noteFailure(file, e);
    setStatus("《" + file.name + "》导入失败：" + (e.message || "无法读取文件"));
    return false;
  }
}
async function retiredStats(item) {
  let list = [];
  try {
    list = await db.annotations(item.id);
  } catch {}
  const total = item.textLength || 0;
  return {
    tags: (item.tags ?? []).length,
    marks: list.filter((entry) => entry.kind !== "answer").length,
    answers: list.filter((entry) => entry.kind === "answer").length,
    progress: item.position
      ? Math.min(100, Math.floor((item.position / Math.max(1, total)) * 100))
      : 0,
  };
}
// 常驻管理入口：只列出正文不在书架、记录仍在本机的书，状态与恢复方式逐本说明。
async function openRetired() {
  const c = popup("已移出的书");
  let list = [];
  try {
    list = (await db.books()).filter(
      (item) => (item.removed || item.pendingText) && item.title,
    );
  } catch (error) {
    failure(error);
    return;
  }
  list.sort((a, b) => (b.created ?? 0) - (a.created ?? 0));
  if (!list.length) {
    c.append(
      element(
        "p",
        "没有已移出的书。移出时保留阅读记录的书会出现在这里。",
        "aiHint",
      ),
    );
    return;
  }
  c.append(
    element(
      "p",
      "这里只列出正文已移出、阅读记录仍在本机的书。重新导入同一文件即可接着读，记录不会因导入而重置。",
      "aiHint",
    ),
  );
  for (const item of list) {
    const state = retiredState(item, samples.some((s) => s.id === item.id));
    const stats = await retiredStats(item);
    const row = element("section", "", "retiredRow");
    const error = element("p");
    error.setAttribute("role", "alert");
    row.append(
      element("h3", "《" + (item.title || "未命名") + "》", "bookTitle"),
      element("p", state.label, "retiredState"),
      element(
        "p",
        "保留：彩签 " +
          stats.tags +
          " 枚 · 勾画 " +
          stats.marks +
          " 处 · AI 记录 " +
          stats.answers +
          " 条" +
          (stats.progress ? " · 阅读进度 " + stats.progress + "%" : ""),
        "aiHint",
      ),
    );
    if (state.kind === "sample") {
      const restore = action(
        state.action,
        async () => {
          restore.disabled = true;
          try {
            await db.addBook({ ...samples.find((s) => s.id === item.id), ...item });
          } catch {
            restore.disabled = false;
            error.textContent = "恢复失败，请检查浏览器存储空间。";
            return;
          }
          $("popup").close();
          await shelf(item.id);
          say("试读书已恢复，阅读记录仍在。");
        },
        "secondary",
      );
      row.append(restore);
    } else {
      const input = element("input");
      input.type = "file";
      input.accept = ".epub,.txt";
      input.hidden = true;
      input.className = "restoreInput";
      const pick = action(state.action, () => input.click(), "secondary");
      input.onchange = async () => {
        if (!input.files.length) return;
        const picked = input.files[0];
        pick.disabled = true;
        error.textContent = "正在读取《" + picked.name + "》…";
        let parsed;
        try {
          parsed = await parseBook(picked);
        } catch (e) {
          error.textContent =
            "《" + picked.name + "》导入失败：" + (e.message || "无法读取文件");
          pick.disabled = false;
          input.value = "";
          return;
        }
        if (parsed.id !== item.id) {
          error.textContent =
            "《" +
            picked.name +
            "》与《" +
            (item.title || "这本书") +
            "》内容不同，未做任何更改。";
          pick.disabled = false;
          input.value = "";
          return;
        }
        try {
          await db.addBook({
            ...parsed,
            title: item.title || parsed.title,
            cover: item.cover ?? parsed.cover,
          });
        } catch {
          error.textContent = "恢复失败，请检查浏览器存储空间。";
          pick.disabled = false;
          input.value = "";
          return;
        }
        $("popup").close();
        await shelf(item.id);
        say("已恢复《" + (item.title || parsed.title) + "》，阅读记录仍在。");
      };
      row.append(pick, input);
    }
    row.append(error);
    c.append(row);
  }
}
$("retired").onclick = () => openRetired();
$("import").onclick = async () => {
  const c = popup("导入电子书");
  const file = element("input");
  file.type = "file";
  file.accept = ".epub,.txt";
  const info = element(
    "p",
    "选择或拖入文字版 EPUB / TXT，单本最大 " +
      Math.round(LIMITS.file / 1024 / 1024) +
      " MiB。TXT 支持 UTF-8、带 BOM 的 UTF-16 与 GB18030。书籍保存在当前浏览器。",
  );
  info.setAttribute("role", "status");
  const failures = element("section");
  c.append(file, info, failures);
  file.onchange = async () => {
    if (!file.files.length) return;
    file.disabled = true;
    const ok = await importFile(file.files[0], (text) => {
      if (info.isConnected) info.textContent = text;
    });
    file.value = "";
    file.disabled = false;
    renderFailures(failures);
    if (!ok) file.focus();
  };
  await initialized;
  const allBooks = await db.books();
  const pending = allBooks.filter(
    (item) => item.pendingText && !item.removed,
  );
  if (pending.length && file.isConnected)
    c.append(
      element(
        "p",
        "有 " + pending.length + " 本书的阅读记录已暂存，导入同一文件后即可阅读：" +
          pending.map((item) => "《" + item.title + "》").join("、"),
        "aiHint",
      ),
    );
  const kept = allBooks.filter(
    (item) => (item.removed || item.pendingText) && item.title,
  );
  if (kept.length && file.isConnected)
    c.append(
      action(
        retiredSummary(kept.length) + " · 管理与恢复",
        () => openRetired(),
        "secondary",
      ),
    );
  if (file.isConnected)
    c.append(
      element("h3", "阅读数据备份", "sectionTitle"),
      element(
        "p",
        "把书目、彩签、返回书签、进度、勾画、整书信笺与 AI 回答导出为一个 JSON 文件，不含书籍正文、密钥，也不含迁移前/恢复前自动备份。已移出但保留记录的书会连同信笺一并导出。",
        "aiHint",
      ),
      action("导出阅读数据", () => exportReadingData(), "secondary"),
      action("从备份恢复", () => importReadingData(), "secondary"),
    );
};
// 拖入导入：整页接收，一次处理一本；失败同样保留文件名与原因。
let dragDepth = 0;
const hasFiles = (event) =>
  Array.from(event.dataTransfer?.types || []).includes("Files");
function dropHint(show) {
  $("dropHint").hidden = !show;
  if (!show) dragDepth = 0;
}
addEventListener("dragenter", (e) => {
  if (!hasFiles(e)) return;
  e.preventDefault();
  dragDepth++;
  dropHint(true);
});
addEventListener("dragover", (e) => {
  if (hasFiles(e)) e.preventDefault();
});
addEventListener("dragleave", () => {
  if (!dragDepth) return;
  dragDepth = Math.max(0, dragDepth - 1);
  if (!dragDepth) dropHint(false);
});
addEventListener("drop", (e) => {
  if (!hasFiles(e)) return;
  e.preventDefault();
  dropHint(false);
  const files = Array.from(e.dataTransfer.files || []);
  if (!files.length) return;
  if (files.length > 1)
    say("一次导入一本，已读取《" + files[0].name + "》。", 4200);
  importFile(files[0], (text) => say(text, 5600)).catch(failure);
});
addEventListener("blur", () => dropHint(false));
function formatSize(bytes) {
  return bytes < 1024 ? bytes + " B" : (bytes / 1024).toFixed(1) + " KB";
}
async function exportReadingData() {
  const c = popup("导出阅读数据");
  const state = element("p", "正在统计范围…");
  state.setAttribute("role", "status");
  c.append(state);
  let payload;
  try {
    payload = createExport(await db.snapshot());
  } catch {
    state.textContent = "读取本机数据失败，请稍后重试。";
    return;
  }
  const summary = summarizeExport(payload);
  state.textContent =
    "范围：书籍 " +
    summary.books +
    " 本" +
    (summary.removed ? "（含已移出但保留记录 " + summary.removed + " 本）" : "") +
    " · 彩签 " +
    summary.tags +
    " 枚 · 返回书签 " +
    summary.bookmarks +
    " 枚 · 阅读进度 " +
    summary.progresses +
    " 条 · 勾画 " +
    summary.marks +
    " 处 · 整书信笺 " +
    summary.letters +
    " 张 · AI 回答 " +
    summary.answers +
    " 条 · 笔记本 " +
    summary.notebooks +
    " 本 · 摘录 " +
    summary.copies +
    " 条 · 想法 " +
    summary.thoughts +
    " 条。";
  const json = JSON.stringify(payload);
  c.append(
    element(
      "small",
      "备份不含书籍正文、翻译缓存、AI 密钥与迁移前/恢复前自动备份。已移出但保留记录的书会按原状态导出；用户主动清空的记录不再导出。跨书笔记本与摘录副本独立导出，来源书移出后仍保留。恢复后新书需重新导入同一文件才能阅读。",
      "aiHint",
    ),
    action(
      "生成备份文件（" + formatSize(summary.bytes) + "）",
      () => {
        const url = URL.createObjectURL(
          new Blob([json], { type: "application/json" }),
        );
        const a = document.createElement("a");
        a.href = url;
        a.download =
          "开卷阅读数据-" + new Date().toISOString().slice(0, 10) + ".json";
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 10000);
        say("备份文件已生成，请用自己的方式保存。");
      },
      "primary",
    ),
  );
}
async function importReadingData() {
  const c = popup("从备份恢复阅读数据");
  const file = element("input");
  file.type = "file";
  file.accept = ".json,application/json";
  const info = element(
    "p",
    "选择由开卷导出的 JSON 备份。恢复前先显示范围与冲突，不会直接写入。",
  );
  info.setAttribute("role", "status");
  c.append(file, info);
  file.onchange = async () => {
    if (!file.files.length) return;
    file.disabled = true;
    info.textContent = "正在读取备份…";
    let payload;
    try {
      payload = readExport(await file.files[0].text());
    } catch (e) {
      info.textContent = e.message;
      file.disabled = false;
      file.value = "";
      return;
    }
    let snap;
    try {
      snap = await db.snapshot();
    } catch {
      info.textContent = "读取本机数据失败，请稍后重试。";
      return;
    }
    const plan = planImport(payload, snap);
    const summary = summarizeExport(payload);
    const preview = element("section", "", "restorePreview");
    const removedToAdd = plan.booksToAdd.filter((book) => book.removed).length;
    preview.append(
      element("h3", "将恢复", "sectionTitle"),
      element(
        "p",
        "备份时间 " +
          new Date(payload.exportedAt).toLocaleString("zh-CN") +
          "；书籍 " +
          summary.books +
          " 本" +
          (summary.removed ? "（含已移出但保留记录 " + summary.removed + " 本）" : "") +
          "，勾画 " +
          summary.marks +
          " 处，整书信笺 " +
          summary.letters +
          " 张，AI 回答 " +
          summary.answers +
          " 条，彩签 " +
          summary.tags +
          " 枚，笔记本 " +
          summary.notebooks +
          " 本，摘录 " +
          summary.copies +
          " 条，想法 " +
          summary.thoughts +
          " 条。",
      ),
      element(
        "p",
        "新增书籍 " +
          plan.booksToAdd.length +
          " 本" +
          (removedToAdd ? "（其中已移出 " + removedToAdd + " 本）" : "") +
          "（都需重新导入正文后才能阅读）· 已在书架 " +
          plan.booksExisting.length +
          " 本 · 补齐书目信息 " +
          plan.bookUpdates.length +
          " 本 · 新增记录 " +
          plan.recordsToAdd.length +
          " 条 · 已存在相同记录 " +
          plan.recordsExisting.length +
          " 条 · 新增笔记本 " +
          plan.notebooksToAdd.length +
          " 本 · 新增摘录与想法 " +
          plan.copiesToAdd.length +
          " 条。",
      ),
    );
    if (plan.bookUpdates.length)
      preview.append(
        element(
          "p",
          "补齐已有书籍：彩签 " +
            plan.filled.tags +
            " 枚 · 返回书签 " +
            plan.filled.bookmarks +
            " 枚 · 整书信笺 " +
            plan.filled.letters +
            " 张 · 阅读进度 " +
            plan.filled.progresses +
            " 条。",
          "aiHint",
        ),
      );
    if (plan.conflicts.length) {
      const list = element("ul", "", "conflictList");
      for (const item of plan.conflicts.slice(0, 5))
        list.append(
          element(
            "li",
            item.reason +
              (item.detail ? "（" + item.detail.slice(0, 24) + "）" : ""),
          ),
        );
      preview.append(
        element(
          "p",
          "冲突 " + plan.conflicts.length + " 条，全部保留本机数据：",
          "aiCallout",
        ),
        list,
      );
      if (plan.conflicts.length > 5)
        preview.append(
          element(
            "small",
            "还有 " + (plan.conflicts.length - 5) + " 条冲突，均保留本机。",
            "aiHint",
          ),
        );
    }
    preview.append(
      element(
        "small",
        "已在书架的书保留本机已有内容，只补缺失的彩签、返回书签、进度与记录；内容冲突不覆盖。恢复在一个事务内完成，任一步失败都不会写入任何记录。恢复前会自动备份本机当前数据。",
        "aiHint",
      ),
    );
    const confirm = action(
      "确认恢复",
      async () => {
        confirm.disabled = true;
        try {
          const now = Date.now();
          await db.saveBackup({
            id: "pre-import:" + now,
            kind: "pre-import",
            createdAt: now,
            payload: createExport(snap, { now }),
          });
          await db.applyImport({
            books: [...plan.booksToAdd, ...plan.bookUpdates],
            records: plan.recordsToAdd,
            notebooks: plan.notebooksToAdd,
            copies: plan.copiesToAdd,
          });
        } catch {
          confirm.disabled = false;
          preview.append(
            element(
              "p",
              "恢复失败，没有写入任何记录；本机原有数据未改变。",
              "aiCallout",
            ),
          );
          return;
        }
        $("popup").close();
        await shelf(book?.id);
        say(
          "已恢复 " +
            plan.booksToAdd.length +
            " 本书、" +
            plan.recordsToAdd.length +
            " 条记录、" +
            plan.notebooksToAdd.length +
            " 本笔记本与 " +
            plan.copiesToAdd.length +
            " 条摘录/想法" +
            (plan.bookUpdates.length
              ? "，并补齐 " + plan.bookUpdates.length + " 本书的书目信息"
              : "") +
            "。新书需导入正文后才能阅读。",
          5600,
        );
      },
      "primary",
    );
    c.append(preview, confirm);
    info.textContent = "已读取备份，请核对范围后再确认。";
    file.disabled = false;
  };
}
async function open(item, position) {
  const token = ++loadId;
  const [source, list] = await Promise.all([
    db.textFor(item.id),
    db.annotations(item.id),
  ]);
  if (token !== loadId) return;
  if (!source) {
    await shelf();
    say("这本书已从书架移出。");
    return;
  }
  book = item;
  current = library.findIndex((b) => b.id === item.id);
  text = source;
  chapters = chaptersFor(item, text);
  marks = list.filter((entry) => entry.kind !== "answer");
  answers = list
    .filter((entry) => entry.kind === "answer")
    .sort((a, b) => b.created - a.created);
  const located = locateRecords(item);
  history = [];
  active = null;
  view("reader");
  setTool("");
  applyAppearance(item.appearance);
  const start = position ?? located.position;
  const forward = start >= (item.position ?? 0);
  show(start);
  fly(forward, true);
  // 首次打开这本书才询问外观；已保存过的书直接沿用，重开不再重复询问。
  if (needsSetup(item)) openAppearance(item, true);
  // 键盘读者打开书后焦点落在正文，可直接按 Enter 开始选段。
  $("left").focus({ preventScroll: true });
  const lost =
    lostTags.length +
    lostMarks.length +
    lostAnswers.length +
    (bookmark?.unlocated ? 1 : 0);
  if (lost)
    say(
      "有 " +
        lost +
        " 处旧记录无法确认对应原文，已保留原始数据；可在「书签」或「笔记」中处理。",
      5200,
    );
  else if (located.moved.length) say("旧记录已按原文重新定位。", 2200);
  // 左页下方露出的笔记本封皮跟随当前书出现；不占用右页面板。
  refreshNotebookPeek();
}
const cleanTag = ({ unlocated, ...tag }) => tag;
// 定位以字位为准；引文只在唯一命中且上下文可信时改写字位，否则标记为待处理。
function locateRecords(item) {
  const result = relocateAll(text, {
    tags: item.tags ?? [],
    bookmark: item.bookmark ?? null,
    marks,
    answers,
    position: item.position ?? 0,
    positionQuote: item.positionQuote ?? "",
  });
  tags = result.tags;
  bookmark = result.bookmark;
  lostTags = tags.filter((tag) => tag.unlocated);
  marks = result.marks.filter((mark) => !mark.unlocated);
  lostMarks = result.marks.filter((mark) => mark.unlocated);
  answers = result.answers.filter((answer) => !answer.unlocated);
  lostAnswers = result.answers.filter((answer) => answer.unlocated);
  const fields = {};
  if (
    result.moved.some(
      (move) => move.kind === "tag" || move.kind === "bookmark",
    )
  ) {
    fields.tags = tags.map(cleanTag);
    if (bookmark && !bookmark.unlocated) fields.bookmark = bookmark;
  }
  if (Object.keys(fields).length) save(fields).catch(() => {});
  for (const move of result.moved)
    if (move.kind === "mark" || move.kind === "answer")
      db.moveEntry(move.id, { start: move.start, end: move.end }).catch(
        () => {},
      );
  return result;
}
function fly(forward, fan = false) {
  BookFlight.play($("desk"), {
    forward,
    fan,
    single: narrow.matches,
    paper: look.leaf,
    dark: look.dark,
  });
}
function save(fields) {
  Object.assign(book, fields);
  return db.changeBook(book.id, fields);
}
// Page boundaries use offsets in the original text, independent of the viewport.
function fit(node, start) {
  const limit = Math.min(start + 4096, text.length);
  const cut = text.slice(start, limit).indexOf("\f");
  let low = start,
    high = cut < 0 ? limit : start + cut;
  const end = high;
  while (low < high) {
    const mid = Math.ceil((low + high) / 2);
    node.textContent = text.slice(start, mid);
    if (node.scrollHeight <= node.clientHeight + 1) low = mid;
    else high = mid - 1;
  }
  if (low === end && cut >= 0) return low + 1;
  if (low < text.length && /[\uDC00-\uDFFF]/.test(text[low])) low--;
  return Math.max(start + 1, low);
}
const markLabel = (mark) => (mark.tool === "pen" ? "钢笔批注" : "荧光摘录");
function syncMarkFocus(span) {
  // In Edge a focusable span captures a drag that starts on its own text.
  if (["pen", "marker", "translate"].includes(tool)) {
    span.removeAttribute("tabindex");
  } else span.tabIndex = 0;
}
function chooseMark(options, erasing = false) {
  const c = popup(erasing ? "擦掉哪一层勾画？" : "查看哪一处勾画？");
  for (const mark of options) {
    const answersHere = answers.filter((answer) => answer.mark === mark.id).length;
    const layer = mark.tool === "pen" ? "钢笔批注" : "荧光高亮";
    const detail =
      (mark.note || "").trim() || text.slice(mark.start, mark.end);
    const b = action(
      "",
      () => {
        $("popup").close();
        if (erasing) erase(mark);
        else annotate(mark);
      },
      "entry markChoice",
    );
    b.append(
      element("span", layer),
      element(
        "small",
        detail +
          (answersHere
            ? " · " + answersHere + " 条 AI 记录会保留"
            : ""),
      ),
    );
    c.append(b);
  }
  if (erasing)
    c.append(
      element(
        "p",
        "只删除选中的这一层；另一层勾画与所有 AI 记录都会保留。",
        "aiHint",
      ),
    );
}
function renderPage(node, start, end) {
  node.dataset.start = start;
  node.replaceChildren();
  node.scrollTop = 0;
  let from = start;
  for (const { start: left, end: right, pen, marker } of markedRuns(
    marks,
    start,
    end,
  )) {
    node.append(text.slice(from, left));
    const span = element("span", text.slice(left, right), "mark");
    syncMarkFocus(span);
    span.setAttribute("role", "button");
    if (marker) span.style.background = fillFor(colors[marker.color], look);
    if (pen) {
      const ink = inkFor(colors[pen.color], look, !!marker);
      span.style.textDecoration = "underline 2px " + ink;
    }
    const mark = pen || marker;
    span.title =
      pen && marker ? "钢笔批注 · 荧光摘录" : mark.note || markLabel(mark);
    span.onclick = () => {
      if (!getSelection().isCollapsed) return;
      if (tool === "translate") {
        translateSelection(
          pen && marker
            ? { start: left, end: right }
            : { start: mark.start, end: mark.end },
        );
      } else if (tool === "eraser") {
        if (pen && marker) chooseMark([pen, marker], true);
        else erase(mark);
      } else annotate(tool === "marker" && marker ? marker : mark);
    };
    span.onkeydown = (e) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        span.click();
      }
    };
    node.append(span);
    from = right;
  }
  node.append(text.slice(from, end));
}
function useReaderTag(tag) {
  // 只更新这一枚的使用时间，正文、进度与返回书签都不动。
  tags = usageTime(tags, tag.id);
  save({ tags: tags.map(cleanTag) }).catch(() => {});
  jump(tag.start);
}
function renderRibbons() {
  const view = sideTags(tags);
  const nodes = view.items.map((tag, i) =>
    ribbon(tag, i * 0.24, () => useReaderTag(tag)),
  );
  if (view.total > view.items.length) {
    const more = action(view.label, () => $("tabs").click(), "ribbonCount");
    more.title = "全部彩签（" + view.total + " 枚）";
    more.setAttribute("aria-label", "全部彩签，共 " + view.total + " 枚");
    nodes.push(more);
  }
  $("ribbons").replaceChildren(...nodes);
}
function renderBookmark() {
  const button = $("returnMark");
  button.hidden = false;
  button.classList.toggle("has", !!bookmark && !bookmark.unlocated);
  button.classList.toggle("lost", !!bookmark?.unlocated);
  button.setAttribute(
    "aria-label",
    !bookmark
      ? "插入返回书签"
      : bookmark.unlocated
        ? "返回书签无法定位，打开选项"
        : "打开返回书签选项",
  );
}
// 页眉只读当前书页：卷名取最近的卷／章标题，页码按单页容量展示，不写回数据。
function updateReaderHead(position, capacity = 600) {
  const volume = volumeAt(text, position);
  $("volume").textContent = volume.name;
  $("volume").title = volume.name;
  const page = pageAt(text, position, Math.max(160, Math.floor(capacity)));
  $("pageNo").textContent = pageLabel(page.page, page.total);
  $("pageNo").setAttribute(
    "aria-label",
    "第 " + page.page + " 页，共 " + page.total + " 页",
  );
}
function show(start, keepPanel = false) {
  const wasPanel = !!active;
  if (!keepPanel) {
    cancelTranslation();
    active = null;
    $("aside").hidden = true;
    $("right").hidden = false;
  }
  $("name").title = $("name").textContent = book.title;
  $("smaller").disabled = size <= 14;
  $("larger").disabled = size >= 30;
  document.documentElement.style.setProperty("--size", size + "px");
  offset = Math.min(text.length - 1, Math.max(0, start));
  const middle = fit($("left"), offset);
  const end =
    narrow.matches || middle === text.length ? middle : fit($("left"), middle);
  ends = [middle, end];
  updateReaderHead(offset, middle - offset);
  renderSource();
  renderPage($("right"), middle, end);
  $("prev").disabled = offset === 0;
  $("next").disabled = end === text.length;
  $("progress").value = (offset / text.length) * 1000;
  const percent = Math.floor((offset / text.length) * 100) + "%";
  $("percent").textContent = percent;
  $("progress").setAttribute("aria-valuetext", percent);
  renderRibbons();
  renderBookmark();
  if (wasPanel && !keepPanel && $("aside").contains(document.activeElement))
    $("left").focus({ preventScroll: true });
  if (wasPanel && !keepPanel) refreshNotebookPeek();
  const progress = progressPatch(text, offset);
  if (
    book.position !== progress.position ||
    book.positionQuote !== progress.positionQuote
  )
    save(progress);
}
$("returnMark").onclick = () => {
  if (!bookmark) placeBookmark();
  else openBookmarkSummary();
};
$("look").onclick = () => {
  if (book) openAppearance(book, false);
};
function jump(target) {
  const forward = target >= offset;
  history = [];
  show(target);
  fly(forward, true);
}
// After a jump or reopen we have no forward history. Measure backwards
// from the current boundary, using the same paper width as forward paging.
function precedingStart() {
  const page = $("left");
  const maxHeight = page.clientHeight + 1;
  const fits = (candidate) => {
    page.textContent = candidate;
    return page.scrollHeight <= maxHeight;
  };
  const last = previousPageStart(text, offset, fits);
  return narrow.matches ? last : previousPageStart(text, last, fits);
}
// 减少动态时不做翻页动画，但保留一次静态的边缘提示，反馈不减少。
let turnTimer;
function turnFeedback(forward) {
  if (!matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const spread = $("spread");
  spread.classList.remove("turnStaticForward", "turnStaticBack");
  void spread.offsetWidth;
  spread.classList.add(forward ? "turnStaticForward" : "turnStaticBack");
  clearTimeout(turnTimer);
  turnTimer = setTimeout(
    () => spread.classList.remove("turnStaticForward", "turnStaticBack"),
    240,
  );
}
function move(forward) {
  if ($(forward ? "next" : "prev").disabled) {
    say(forward ? "已经是最后一页了" : "已经是第一页了", 1050);
    return;
  }
  $("message").hidden = true;
  let next;
  if (forward) {
    history.push(offset);
    next = ends[1];
  } else next = history.pop() ?? precedingStart();
  show(next);
  fly(forward);
  turnFeedback(forward);
}
$("prev").onclick = () => move(false);
$("next").onclick = () => move(true);

// Leave text selection, notes, bookmarks and the tool strip to their own handlers.
let pagePress = null;
const pageControl =
  "button, a, input, textarea, select, label, dialog, header, footer, #tools, #fontControls, #aside, #notebookDrawer, #notebookPeek, .tagStack";
// 只有纸面留白参与翻页：控件、正文选区、面板与页边距之外一律不响应。
function turnZone(event) {
  if (!event.target.closest) return null;
  if (event.target.closest(pageControl)) return null;
  if (!event.target.closest(".page, #spread, #desk")) return null;
  const desk = $("desk").getBoundingClientRect();
  if (
    event.clientY < desk.top + desk.height * 0.1 ||
    event.clientY > desk.bottom - desk.height * 0.03
  )
    return null;
  const page = event.target.closest(".page");
  if (page) {
    const rect = page.getBoundingClientRect();
    const style = getComputedStyle(page);
    const left = rect.left + parseFloat(style.paddingLeft);
    const right = rect.right - parseFloat(style.paddingRight);
    // 正文区域留给划选与勾画；批注面板展开时仍可点页边翻页。
    if (event.clientX > left && event.clientX < right && (active || tool))
      return null;
  }
  const left = $("left").getBoundingClientRect();
  const forward =
    active || narrow.matches
      ? event.clientX >= left.left + left.width / 2
      : event.clientX >= desk.left + desk.width / 2;
  return { x: event.clientX, y: event.clientY, forward };
}
$("reader").addEventListener("pointerdown", (e) => {
  pagePress = null;
  if (!e.isPrimary || e.button !== 0 || !getSelection().isCollapsed) return;
  if (e.shiftKey || e.ctrlKey || e.altKey || e.metaKey) return;
  pagePress = turnZone(e);
});
$("reader").addEventListener("mousedown", (e) => {
  // Repeated clicks at one spot should turn pages, not select a word on the next page.
  if (pagePress && e.detail > 1) e.preventDefault();
});
$("reader").addEventListener("pointercancel", () => {
  pagePress = null;
});
$("reader").addEventListener("click", (e) => {
  const press = pagePress;
  pagePress = null;
  if (!press || !getSelection().isCollapsed || e.defaultPrevented) return;
  if (e.shiftKey || e.ctrlKey || e.altKey || e.metaKey) return;
  if (Math.hypot(e.clientX - press.x, e.clientY - press.y) > 7) return;
  move(press.forward);
});

$("progress").onchange = () =>
  jump(Math.floor((Number($("progress").value) / 1000) * (text.length - 1)));
function resize(amount) {
  size = Math.min(30, Math.max(14, size + amount));
  localStorage.setItem("typeSize", size);
  history = [];
  show(offset, !!active);
  if (active && (active.end <= offset || active.start >= ends[1]))
    show(active.start, true);
}
$("smaller").onclick = () => resize(-2);
$("larger").onclick = () => resize(2);
let resizeTimer, refitTimer;
addEventListener("resize", () => {
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => {
    if (
      !$("reader").hidden &&
      !document.activeElement.matches("textarea,input")
    ) {
      resize(0);
      // 跨单双页断点时样式可能仍在更新，下一拍按新尺寸再排一次，
      // 避免用旧页宽算出一页只有一行。
      clearTimeout(refitTimer);
      refitTimer = setTimeout(() => {
        if (
          !$("reader").hidden &&
          !document.activeElement.matches("textarea,input")
        )
          resize(0);
      }, 200);
    }
  }, 120);
});
// 单双页断点变化时，等样式真正切换后再按新页宽复排一次。
narrow.addEventListener("change", () => {
  clearTimeout(refitTimer);
  refitTimer = setTimeout(() => {
    if (
      !$("reader").hidden &&
      !document.activeElement.matches("textarea,input")
    )
      resize(0);
  }, 60);
  // 跨断点时每层本数从 8 变 4（或反之），顺序不变、选中书不丢。
  if (spineView && !$("library").hidden) {
    keepRack();
    drawShelf();
  }
  // 叠放视图不重绘，跨断点时把已有夹子按新断点重算尺寸与位置。
  if (!$("library").hidden)
    for (const node of document.querySelectorAll(".paperClip")) {
      const kind = node.classList.contains("clip-spine")
        ? "spine"
        : node.classList.contains("clip-letter")
          ? "letter"
          : "cover";
      fitClip(node, kind);
    }
});
addEventListener("keydown", (e) => {
  if (
    $("popup").open ||
    e.target.matches("input,textarea,select") ||
    e.altKey ||
    e.ctrlKey ||
    e.metaKey
  )
    return;
  // 正文获得焦点时，键盘选段优先于翻页。
  if (e.target.closest?.(".page")) {
    if (keySelect) {
      if (e.key === "Escape") {
        clearKeySelect();
        say("已取消选段。", 1400);
        e.preventDefault();
        return;
      }
      if (e.key === "Enter") {
        e.preventDefault();
        confirmKeySelect();
        return;
      }
      if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
        e.preventDefault();
        extendKeySelect((e.key === "ArrowRight" ? 1 : -1) * (e.shiftKey ? 1 : 4));
        return;
      }
      if (e.key === "Tab") clearKeySelect();
    } else if (e.key === "Enter" && !e.shiftKey) {
      if (!getSelection().isCollapsed) return;
      e.preventDefault();
      startKeySelect();
      return;
    }
  }
  if (e.key === "Escape" && !$("reader").hidden) {
    if (keySelect) clearKeySelect();
    if (active) show(offset);
    setTool("");
    return;
  }
  if (!["ArrowLeft", "ArrowRight"].includes(e.key)) return;
  // Shift+方向键或正在拖选/键盘选字时，不翻页，避免位置跳动。
  if (e.shiftKey || !getSelection().isCollapsed) return;
  const forward = e.key === "ArrowRight";
  if (!$("reader").hidden) move(forward);
  else if (!$("library").hidden && !expanded) shift(forward ? 1 : -1);
});
let flashTimer;
// 只给当前排出的正文加高亮；页面重排后由 dataset.start 重新对齐字位。
function rangeHighlight(name, start, end) {
  if (!CSS.highlights) return false;
  const ranges = [];
  for (const page of [$("left"), $("right")]) {
    if (!page || page.hidden) continue;
    const base = Number(page.dataset.start);
    if (!Number.isFinite(base)) continue;
    const walker = document.createTreeWalker(page, NodeFilter.SHOW_TEXT);
    let pos = base;
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const from = Math.max(0, start - pos);
      const to = Math.min(node.length, end - pos);
      if (from < to) {
        const range = new Range();
        range.setStart(node, from);
        range.setEnd(node, to);
        ranges.push(range);
      }
      pos += node.length;
    }
  }
  if (!ranges.length) return false;
  CSS.highlights.set(name, new Highlight(...ranges));
  return true;
}
// 原句已可见时只短暂突出，不重排页面，也不移动书签。
function flashBookmark() {
  if (!bookmark || bookmark.unlocated) return;
  const end = Math.min(bookmark.end, bookmark.start + 80);
  if (!rangeHighlight("bookmarkFlash", bookmark.start, end)) return;
  clearTimeout(flashTimer);
  flashTimer = setTimeout(() => CSS.highlights?.delete("bookmarkFlash"), 1600);
}
async function placeBookmark(message = "已插入返回书签。") {
  const value = nextBookmark(bookmark, text, offset);
  try {
    await save({ bookmark: value });
  } catch (error) {
    failure(error);
    return;
  }
  bookmark = value;
  renderBookmark();
  say(message);
}
async function clearBookmark() {
  try {
    await save({ bookmark: null });
  } catch (error) {
    failure(error);
    return;
  }
  bookmark = null;
  renderBookmark();
  $("popup").close();
  say("已取下返回书签。");
}
function goBookmark() {
  if (!bookmark || bookmark.unlocated) return;
  $("popup").close();
  if (!bookmarkVisible(bookmark, offset, ends[1])) {
    const forward = bookmark.start >= offset;
    history = [];
    show(bookmark.start);
    fly(forward, true);
  }
  flashBookmark();
}
function positionReadingDialog() {
  const dialog = $("popup");
  if (!dialog.open || narrow.matches) return;
  if (dialog.classList.contains("bookmarkDialog")) {
    const tab = $("returnMark").getBoundingClientRect();
    dialog.style.setProperty("--dialog-right", Math.max(16, innerWidth - tab.right + 4) + "px");
    dialog.style.setProperty("--dialog-top", (tab.bottom + 4) + "px");
  } else if (dialog.classList.contains("tagsDialog")) {
    const page = $("spread").getBoundingClientRect();
    dialog.style.setProperty("--dialog-right", (innerWidth - page.right + 18) + "px");
    dialog.style.setProperty("--dialog-top", (page.top + 12) + "px");
    dialog.style.setProperty("--dialog-width", (page.width / 2 - 36) + "px");
    dialog.style.setProperty("--dialog-height", (page.height - 24) + "px");
  }
}
addEventListener("resize", positionReadingDialog);
addEventListener("scroll", positionReadingDialog, { passive: true });
function openBookmarkSummary() {
  const c = popup("返回书签");
  $("popup").classList.add("bookmarkDialog");
  positionReadingDialog();
  const insert = action(
    "在这一页插入返回书签",
    () => {
      $("popup").close();
      placeBookmark();
    },
    "primary",
  );
  if (!bookmark) {
    c.append(
      element(
        "p",
        "用来记住一个落点。查看笔记、AI 记录、彩签或译文都不会移动它。",
        "aiHint",
      ),
      insert,
    );
    return;
  }
  if (bookmark.unlocated) {
    c.append(
      element(
        "p",
        "这枚返回书签无法在原文中确认位置，已保留原始数据。",
        "aiCallout",
      ),
      action(
        "移到此页",
        () => {
          $("popup").close();
          placeBookmark("书签已移到此页。");
        },
        "primary",
      ),
      action("取下", () => clearBookmark(), "secondary"),
    );
    return;
  }
  const visible = bookmarkVisible(bookmark, offset, ends[1]);
  const row = element("div", "", "bookmarkActions");
  row.append(
    action("取下", () => clearBookmark(), "bookmarkRemove"),
    action(
      "移到此页",
      () => {
        $("popup").close();
        placeBookmark("书签已移到此页。");
      },
      "secondary",
    ),
    action("回到书签", goBookmark, "primary"),
  );
  c.append(
    element(
      "p",
      visible ? "当前页 · " + volumeAt(text, bookmark.start).name : volumeAt(text, bookmark.start).name,
      "aiHint",
    ),
    element("blockquote", bookmarkQuote(bookmark, text), "contextText"),
    row,
  );
  if (visible) flashBookmark();
}
function openTabs() {
  const c = popup("我的彩签");
  $("popup").classList.add("tagsDialog");
  positionReadingDialog();
  const bar = element("div", "", "tagsBar");
  const editor = element("div", "", "tagEditor");
  editor.hidden = tags.length > 0;
  const add = action("＋ 新建彩签", () => {
    editor.hidden = !editor.hidden;
    add.setAttribute("aria-expanded", String(!editor.hidden));
    if (!editor.hidden) input.focus();
  }, "secondary");
  add.setAttribute("aria-expanded", String(!editor.hidden));
  bar.append(
    element("span", tags.length ? tags.length + " 枚 · 按原文顺序" : "还没有彩签", "aiHint"),
    add,
  );
  const input = element("input");
  input.placeholder = "彩签名，最多 4 字";
  input.setAttribute("aria-label", "彩签名");
  input.maxLength = 4;
  const tagState = element("p", "", "tagState");
  tagState.setAttribute("role", "status");
  c.append(bar, editor, tagState);
  editor.append(
    input,
    action(
      "添加彩签",
      async () => {
        const name = cleanName(input.value);
        const tag = {
          id: crypto.randomUUID(),
          name,
          color: tags.length % colors.length,
          ...capturePoint(text, offset),
          created: Date.now(),
          usedAt: Date.now(),
        };
        const next = [...tags, tag];
        try {
          await save({ tags: next.map(cleanTag) });
        } catch (e) {
          tagState.textContent = failureText(e, "彩签保存失败");
          return;
        }
        tags = next;
        $("popup").close();
        renderRibbons();
        say("已添加彩签「" + name + "」。");
      },
      "primary",
    ),
  );
  if (narrow.matches)
    c.append(action("返回书签", openBookmarkSummary, "secondary compactBookmark"));
  for (const tag of listTags(tags)) {
    const remove = async () => {
      const next = tags.filter((item) => item.id !== tag.id);
      try {
        await save({ tags: next.map(cleanTag) });
      } catch (e) {
        tagState.textContent = failureText(e, "彩签移除失败");
        return;
      }
      tags = next;
      renderRibbons();
      openTabs();
      say("已移除彩签「" + tag.name + "」。");
    };
    if (tag.unlocated) {
      c.append(
        element("p", "「" + tag.name + "」无法定位，已保留原始数据。", "aiCallout"),
        action("移除这枚彩签", remove),
      );
      continue;
    }
    const row = element("div", "", "tagListRow");
    const item = action(
        "",
        () => {
          $("popup").close();
          useReaderTag(tag);
        },
        "tagListEntry",
    );
    const dot = element("span", "", "tagDot");
    dot.style.setProperty("--tab", colors[tag.color]);
    const location = chapterAt(chaptersFor(book, text), tag.start);
    item.append(dot, element("strong", tag.name),
      element("small", location?.title ?? "正文"), element("span", "›", "tagArrow"));
    row.append(item, action("移除", remove, "tagRemove"));
    c.append(row);
  }
}
$("tabs").onclick = openTabs;
function clampNote(label, body, cls) {
  const block = element("div", "", "noteBlock " + cls);
  const content = element("p", body, "noteText clamp2");
  const toggle = action(
    "展开全文",
    () => {
      const open = block.classList.toggle("open");
      toggle.textContent = open ? "收起" : "展开全文";
    },
    "noteExpand",
  );
  toggle.hidden = true;
  block.append(element("small", label, "noteLabel"), content, toggle);
  requestAnimationFrame(() => {
    toggle.hidden = content.scrollHeight <= content.clientHeight + 1;
  });
  return block;
}
function answerHistoryFor(list, { title = "AI 记录", back = null } = {}) {
  const c = popup(title);
  if (!list.length)
    c.append(element("p", "这里还没有 AI 回答。", "aiHint"));
  for (const a of list) {
    const entry = action(
      "",
      () => {
        $("popup").close();
        history = [];
        show(a.start);
        const source = marks.find((mark) => mark.id === a.mark);
        if (source) annotate(source, a);
        else {
          const side = openPanel(a, "AI 记录");
          const panel = element("section");
          side.append(element("blockquote", text.slice(a.start, a.end)), panel);
          renderAnswer(panel, a);
        }
      },
      "entry answerEntry",
    );
    entry.append(
      element("small", answerDate.format(a.created) + " · " + a.mode),
      element("span", a.question || a.summary),
      element("small", text.slice(a.start, Math.min(a.end, a.start + 55))),
    );
    c.append(entry);
  }
  if (back) c.append(action("返回笔记", back, "secondary"));
}
function openGroupAI(group) {
  if (group.answers.length) {
    const ids = new Set(group.answers.map((answer) => answer.id));
    answerHistoryFor(
      answers.filter((answer) => ids.has(answer.id)),
      { title: "这段的 AI 记录", back: openNotes },
    );
    return;
  }
  const source =
    marks.find(
      (mark) => group.markIds.includes(mark.id) && mark.tool === "marker",
    ) || marks.find((mark) => group.markIds.includes(mark.id));
  $("popup").close();
  if (!source) return;
  history = [];
  show(source.start);
  annotate(source);
}
function noteCard(group) {
  const card = element("section", "", "noteItem");
  const head = element("div", "", "row noteHead");
  head.append(
    element("small", "原文字位 " + group.start, "notePos"),
    action(
      "回到原文",
      () => {
        $("popup").close();
        history = [];
        show(group.start);
      },
      "noteJump",
    ),
  );
  card.append(head, clampNote("原文", group.quote, "quoteBlock"));
  for (const note of group.notes)
    card.append(clampNote("我的批注", note.text, "mineBlock"));
  if (group.tools.includes("pen") && !group.notes.length)
    card.append(element("small", "这里有划线，还没有写下文字批注。", "aiHint"));
  if (group.hasAi) {
    const row = element("div", "", "noteAiRow");
    const count = group.answers.length;
    row.append(element("small", "AI 记录", "noteLabel"));
    row.append(
      action(
        count ? "查看 " + count + " 条回答" : "去提问",
        () => openGroupAI(group),
        "noteAi",
      ),
    );
    const hint = count
      ? group.answers.at(-1).question || group.answers.at(-1).summary || ""
      : "还没有回答，打开后可提问";
    if (hint) row.append(element("small", hint, "noteAiHint"));
    card.append(row);
  }
  // 笔记列表复用阅读页的收录入口：同一句的批注层与回答层可各收一条独立副本。
  const layers = group.markIds
    .map((id) => marks.find((mark) => mark.id === id))
    .filter(Boolean);
  const penMark = layers.find((mark) => mark.tool === "pen");
  const markerMark = layers.find((mark) => mark.tool === "marker");
  if (penMark || markerMark) {
    const row = element("div", "", "noteCollectRow");
    if (penMark)
      row.append(
        collectButton(penMark, markerMark ? "收进笔记本 · 批注" : "收进笔记本"),
      );
    if (markerMark)
      row.append(
        collectButton(
          markerMark,
          penMark
            ? group.answers.length
              ? "收进笔记本 · 回答"
              : "收进笔记本 · 摘录"
            : "收进笔记本",
        ),
      );
    card.append(row);
  }
  return card;
}
function openNotes() {
  const c = popup("本书笔记");
  const exportRow = element("div", "", "outlineExport");
  exportRow.append(
    element("small", "导出本书笔记（离线文件）", "noteLabel"),
    action("导出 HTML", () => exportBookNotes("html"), "secondary"),
    action("导出 Markdown", () => exportBookNotes("md"), "secondary"),
  );
  c.append(exportRow);
  const groups = noteGroups({ text, marks, answers });
  if (answers.length)
    c.append(
      action(
        "本书全部 AI 记录（" + answers.length + "）",
        () =>
          answerHistoryFor(answers, {
            title: "本书 AI 记录",
            back: openNotes,
          }),
        "secondary",
      ),
    );
  if (!groups.length && !lostMarks.length && !lostAnswers.length) {
    c.append(
      element(
        "p",
        "本书还没有摘录或批注。用钢笔写下想法，或用荧光笔圈定想讨论的句子。",
        "aiHint",
      ),
    );
    return;
  }
  if (groups.length) {
    c.append(
      element("h3", "按原文顺序 · " + groups.length + " 处", "sectionTitle"),
    );
    for (const group of groups) c.append(noteCard(group));
  }
  if (lostMarks.length) {
    c.append(
      element("h3", "无法定位的勾画（" + lostMarks.length + "）", "sectionTitle"),
      element(
        "p",
        "这些记录的原句已无法确认，已保留原始数据，未显示在正文上。",
        "aiHint",
      ),
    );
    for (const m of lostMarks) {
      const row = element("div", "", "noteLost");
      row.append(
        clampNote(
          "划线记录",
          text.slice(Math.min(m.start, text.length), Math.min(m.end, text.length)) ||
            "（原文已变化）",
          "quoteBlock",
        ),
        action(
          "删除这条记录",
          async () => {
            try {
              await db.eraseEntry(m.id);
            } catch (error) {
              failure(error);
              return;
            }
            lostMarks = lostMarks.filter((item) => item !== m);
            openNotes();
            say("已删除无法定位的记录。");
          },
          "secondary",
        ),
      );
      c.append(row);
    }
  }
  if (lostAnswers.length) {
    c.append(
      element(
        "h3",
        "无法定位的 AI 记录（" + lostAnswers.length + "）",
        "sectionTitle",
      ),
      element(
        "p",
        "这些回答的原句已无法确认，回答正文仍保留在本机。",
        "aiHint",
      ),
    );
    for (const a of lostAnswers) {
      const row = element("div", "", "noteLost");
      row.append(
        clampNote("AI 记录", a.question || a.summary, "aiBlock"),
        action(
          "查看完整回答",
          () => {
            const detail = popup("无法定位的 AI 记录");
            detail.append(
              element(
                "p",
                "这条回答的原句已无法在原文中确认，回答正文仍保留在本机。",
                "aiHint",
              ),
            );
            const panel = element("section");
            renderAnswer(panel, a, null);
            detail.append(panel, action("返回笔记", openNotes, "secondary"));
          },
          "secondary",
        ),
        action(
          "删除这条回答",
          () => deleteAnswer(a, { lost: true }),
          "secondary",
        ),
      );
      c.append(row);
    }
  }
}
$("notes").onclick = openNotes;

// ---- R7 目录、书内检索与笔记导出 ----
// 三者都只读当前书的字位与记录：目录项与检索结果只带标题、字位，跳转复用 show()；
// 导出用 Blob 在本机生成文件，不请求服务端，断网也能用。
let findFlashTimer;
function findFlash(start, end = start) {
  const to = Math.min(text.length, Math.max(end, start + 40), start + 200);
  if (!rangeHighlight("findFlash", start, to)) return;
  clearTimeout(findFlashTimer);
  findFlashTimer = setTimeout(() => CSS.highlights?.delete("findFlash"), 2000);
}
function jumpToLocated(start, length = 60) {
  $("popup").close();
  history = [];
  const forward = start >= offset;
  show(start);
  fly(forward, true);
  findFlash(start, start + length);
}
function downloadText(name, content, type) {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}
async function exportBookNotes(format = "html") {
  if (!book) return;
  let copies = [];
  let list = [];
  try {
    [copies, list] = await Promise.all([db.copiesForBook(book.id), db.notebooks()]);
  } catch (error) {
    failure(error);
    return;
  }
  const model = buildBookNotes({
    book,
    text,
    marks,
    answers,
    tags,
    bookmark,
    position: offset,
    chapters: chaptersFor(book, text),
    copies,
    notebooks: list,
  });
  const markdown = format === "md";
  downloadText(
    notesFileName(model, markdown ? "md" : "html"),
    markdown ? renderNotesMarkdown(model) : renderNotesHtml(model),
    markdown ? "text/markdown;charset=utf-8" : "text/html;charset=utf-8",
  );
  say(
    "已导出《" +
      model.book.title +
      "》：原文与勾画 " +
      model.counts.groups +
      " 处、个人批注 " +
      model.counts.notes +
      " 条、AI 问答 " +
      model.counts.answers +
      " 条。",
    4200,
  );
}
async function exportNotebook(item) {
  if (!item) return;
  let entries = [];
  let list = [];
  try {
    [entries, list] = await Promise.all([db.copiesFor(item.id), db.books()]);
  } catch (error) {
    failure(error);
    return;
  }
  const model = buildNotebookExport({ notebook: item, entries, books: list });
  downloadText(
    notesFileName(model, "html"),
    renderNotesHtml(model),
    "text/html;charset=utf-8",
  );
  say(
    "已导出笔记本《" +
      item.title +
      "》：" +
      model.counts.copies +
      " 条摘录，来源 " +
      model.counts.sources +
      " 本。",
    4200,
  );
}
function outlineEntry(chapter, index) {
  const button = action("", () => jumpToLocated(chapter.start, 80), "outlineItem");
  button.append(
    element("span", chapter.title, "outlineTitle"),
    element("small", "原文第 " + chapter.start + " 字", "outlineMeta"),
  );
  if (
    index >= 0 &&
    chapterAt(chapters, offset).start === chapter.start
  )
    button.classList.add("current");
  return button;
}
function searchPanel(body) {
  const form = element("div", "", "searchRow");
  const input = element("input");
  input.type = "search";
  input.placeholder = "在本书中查找词句";
  input.setAttribute("aria-label", "书内检索关键词");
  const state = element("p", "", "aiHint");
  state.setAttribute("role", "status");
  const listBox = element("div", "", "searchList");
  const run = action("检索", () => execute(), "primary");
  input.onkeydown = (e) => {
    if (e.key === "Enter" && !e.isComposing) {
      e.preventDefault();
      execute();
    }
  };
  function execute() {
    const query = normalizeQuery(input.value);
    listBox.replaceChildren();
    if (!query) {
      state.textContent = "请输入要查找的词或句子。";
      return;
    }
    const started = performance.now();
    const found = findInText(text, query, { chapters });
    const spent = Math.round(performance.now() - started);
    state.textContent =
      "命中 " +
      found.total +
      " 处 · 按原文顺序 · 用时 " +
      spent +
      " ms" +
      (found.truncated
        ? "（只列出前 " + found.items.length + " 条，可换更具体的关键词）"
        : "");
    if (!found.total) {
      listBox.append(element("p", "没有找到「" + query + "」。", "aiHint"));
      return;
    }
    for (const item of found.items) {
      const row = action(
        "",
        () => jumpToLocated(item.start, item.end - item.start),
        "searchItem",
      );
      const meta = element("div", "", "searchMeta");
      meta.append(
        element("small", item.chapter, "searchChapter"),
        element("small", "原文第 " + item.start + " 字", "searchPos"),
      );
      const snippet = element("p", "", "searchSnippet");
      snippet.append(
        document.createTextNode(item.before),
        element("mark", item.match, "searchHit"),
        document.createTextNode(item.after),
      );
      row.append(meta, snippet);
      listBox.append(row);
    }
  }
  form.append(input, run);
  body.append(
    form,
    element(
      "small",
      "结果按原文顺序排列，显示所在章节与上下文；点一条跳到原句并短暂突出，返回书签不受影响。",
      "aiHint",
    ),
    state,
    listBox,
  );
}
function openOutline(startTab = "outline") {
  if (!book) return;
  const c = popup("目录与检索");
  const tabs = [
    { id: "outline", label: "目录" },
    { id: "find", label: "检索" },
  ];
  const row = element("div", "", "outlineTabs");
  const body = element("div", "", "outlineBody");
  let current = startTab;
  const buttons = tabs.map((tab) =>
    action(
      tab.label,
      () => {
        current = tab.id;
        draw();
      },
      "outlineTab",
    ),
  );
  function draw() {
    for (const [i, button] of buttons.entries())
      button.setAttribute("aria-pressed", String(tabs[i].id === current));
    body.replaceChildren();
    if (current === "find") {
      searchPanel(body);
    } else {
      const list = chaptersFor(book, text);
      const segmented = list.every(
        (chapter) => chapter.title === "正文" || /^第 \d+ 段$/.test(chapter.title),
      );
      body.append(
        element(
          "p",
          "共 " +
            list.length +
            " 个章节" +
            (segmented ? " · 本书没有可识别的章节结构，已按篇幅分段" : "") +
            "；点一条跳到该章起始原句。",
          "aiHint",
        ),
      );
      const box = element("div", "", "outlineList");
      const shown = list.slice(0, RESULT_LIMIT);
      shown.forEach((chapter, index) => box.append(outlineEntry(chapter, index)));
      body.append(box);
      if (list.length > shown.length)
        body.append(
          element(
            "small",
            "目录较长，只列出前 " + shown.length + " 个章节。",
            "aiHint",
          ),
        );
    }
    const exportRow = element("div", "", "outlineExport");
    exportRow.append(
      element("small", "导出本书笔记（离线文件）", "noteLabel"),
      action("导出 HTML", () => exportBookNotes("html"), "secondary"),
      action("导出 Markdown", () => exportBookNotes("md"), "secondary"),
    );
    body.append(exportRow);
  }
  row.append(...buttons);
  c.append(row, body);
  draw();
}
$("outline").onclick = () => openOutline("outline");
const tools = ["pen", "marker", "eraser", "translate"];
function setTool(value) {
  if (tool === "translate" && value !== tool) getSelection().removeAllRanges();
  tool = value;
  $("spread").querySelectorAll(".mark").forEach(syncMarkFocus);
  $("translate").title =
    tool === "translate"
      ? "再次点击退出翻译（Esc）"
      : "划选原文，在本机进行中英互译";
  $("message").hidden = true;
  for (const name of tools) $(name).setAttribute("aria-pressed", name === tool);
  $("palette").hidden = !["pen", "marker"].includes(tool);
  $("palette").replaceChildren(
    ...colors.map((paint, i) => {
      const b = action("", () => {
        color = i;
        setTool(tool);
      });
      b.title = names[i];
      b.setAttribute("aria-label", names[i]);
      b.setAttribute("aria-pressed", i === color);
      b.style.background = paint;
      return b;
    }),
  );
}
for (const name of tools)
  $(name).onclick = () => {
    if (active) show(offset);
    setTool(tool === name ? "" : name);
    if (tool === "translate") say("划选原文查看译文，再点「翻译」退出。");
    else if (tool)
      say(tool === "eraser" ? "点选要擦掉的勾画。" : "选好颜色，再划过原文。");
  };
function anchor(node, pos) {
  const page =
    node.parentElement?.closest(".page") ||
    (node.matches?.(".page") ? node : null);
  if (!page) return null;
  const range = document.createRange();
  range.selectNodeContents(page);
  range.setEnd(node, pos);
  return Number(page.dataset.start) + range.toString().length;
}
function selectedRange() {
  const sel = getSelection();
  if (sel.isCollapsed || !sel.rangeCount) return;
  const r = sel.getRangeAt(0);
  const start = anchor(r.startContainer, r.startOffset),
    end = anchor(r.endContainer, r.endOffset);
  if (
    start === null ||
    end === null ||
    end <= start ||
    !text.slice(start, end).trim()
  )
    return;
  return { start, end };
}
async function selected() {
  if (!["pen", "marker", "translate"].includes(tool)) return;
  const range = selectedRange();
  if (!range) return;
  getSelection().removeAllRanges();
  await applyTool(range);
}
async function applyTool({ start, end }) {
  if (tool === "translate") return translateSelection({ start, end });
  if (!["pen", "marker"].includes(tool)) return;
  const existing = marks.find(
    (m) => m.tool === tool && m.start < end && m.end > start,
  );
  if (existing) {
    if (existing.start === start && existing.end === end) annotate(existing);
    else say("这里已有" + markLabel(existing) + "，可以换另一支笔叠加勾画。");
    return;
  }
  const m = {
    id: crypto.randomUUID(),
    book: book.id,
    ...capture(text, start, end),
    tool,
    color,
    note: "",
  };
  marks.push(m);
  try {
    await db.addEntry(m);
  } catch (error) {
    marks = marks.filter((x) => x !== m);
    failure(error);
    return;
  }
  if (
    book.id !== m.book ||
    $("reader").hidden ||
    m.end <= offset ||
    m.start >= ends[1]
  )
    return;
  $("message").hidden = true;
  // 划亮只圈定原文并打开右页，不发起任何 AI 请求。
  annotate(m);
}
// 键盘选段：正文获得焦点后按 Enter 进入，← → 按字扩展，Enter 确认。
let keySelect = null;
function clearKeySelect() {
  keySelect = null;
  CSS.highlights?.delete("keyboardSelection");
}
function paintKeySelect() {
  if (keySelect)
    rangeHighlight("keyboardSelection", keySelect.start, keySelect.end);
}
function startKeySelect() {
  if (!["pen", "marker", "translate"].includes(tool)) {
    say("先选钢笔、荧光笔或翻译，再按 Enter 选段。");
    return;
  }
  if (!text) return;
  const start = offset;
  const end = Math.min(text.length, start + 6);
  keySelect = { start, end };
  paintKeySelect();
  say("键盘选段：← → 调整范围，Shift 加方向键微调，Enter 确认，Esc 取消。", 5200);
}
function extendKeySelect(delta) {
  if (!keySelect) return;
  const end = Math.max(
    keySelect.start + 1,
    Math.min(text.length, keySelect.end + delta),
  );
  keySelect = { ...keySelect, end };
  paintKeySelect();
}
function confirmKeySelect() {
  if (!keySelect) return;
  const range = { ...keySelect };
  clearKeySelect();
  applyTool(range);
}
$("spread").addEventListener("pointerup", () => setTimeout(selected, 0));
$("spread").addEventListener("keyup", (e) => {
  if (e.key === "Enter") selected();
});
function erase(m) {
  const answerCount = answers.filter((answer) => answer.mark === m.id).length;
  const copy = eraseCopy(m, answerCount);
  const perform = async () => {
    aiSession.cancel(m.id);
    offers.delete(m.id);
    drafts.delete("mark:" + m.id);
    try {
      await db.eraseEntry(m.id);
    } catch (error) {
      failure(error);
      return false;
    }
    if (book.id !== m.book) return true;
    marks = marks.filter((x) => x !== m);
    show(offset);
    say("已擦除这处" + copy.layer + "。");
    return true;
  };
  const c = popup(copy.title);
  c.append(
    element("p", "将删除这一层：" + copy.layer + "。", "aiCallout"),
    element("p", text.slice(m.start, m.end), "contextText"),
  );
  if (copy.note) c.append(element("blockquote", copy.note));
  c.append(element("p", copy.keep, "aiHint"));
  const row = element("div", "", "manageActions");
  const cancel = action("取消", () => $("popup").close(), "secondary");
  const confirm = action(
    copy.confirm,
    async () => {
      confirm.disabled = true;
      if (await perform()) $("popup").close();
      else confirm.disabled = false;
    },
    "primary danger",
  );
  row.append(cancel, confirm);
  c.append(row);
  cancel.focus();
}
function renderSource() {
  const onRight = active && active.start >= ends[0];
  renderPage(
    $("left"),
    onRight ? ends[0] : offset,
    onRight ? ends[1] : ends[0],
  );
  // Translation is a transient range across text nodes, including any saved marks.
  CSS.highlights?.delete("translation");
  if (active && !active.tool && CSS.highlights) {
    const source = $("left");
    const walker = document.createTreeWalker(source, NodeFilter.SHOW_TEXT);
    const highlight = new Highlight();
    let pos = Number(source.dataset.start);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const a = Math.max(0, active.start - pos);
      const b = Math.min(node.length, active.end - pos);
      if (a < b) {
        const range = new Range();
        range.setStart(node, a);
        range.setEnd(node, b);
        highlight.add(range);
      }
      pos += node.length;
    }
    CSS.highlights.set("translation", highlight);
  }
}
// 右页只保留一个内容面板；批注、AI、翻译与后续彩签/笔记本都从这里进入。
function openPanel(range, title, name = "") {
  BookFlight.stop();
  cancelTranslation();
  active = range;
  // 窄屏是底部抽屉：先收起笔记本层，避免两个底部浮层叠在一起。
  if (narrow.matches) {
    if (drawerOpen) closeNotebookDrawer();
    $("notebookPeek").hidden = true;
  }
  panelId = name;
  $("right").hidden = true;
  renderSource();
  const side = $("aside");
  side.hidden = false;
  side.scrollTop = 0;
  for (const old of side.querySelectorAll(".panelSheet")) {
    // 旧面板渐隐期间不再参与 id 查找，也不接收点击。
    for (const node of old.querySelectorAll("[id]")) node.removeAttribute("id");
    old.classList.add("panelLeaving");
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) old.remove();
    else
      old
        .animate([{ opacity: 1 }, { opacity: 0 }], {
          duration: 80,
          easing: "ease-in",
        })
        .finished.finally(() => old.remove());
  }
  const sheet = element("div", "", "panelSheet");
  const top = element("div", "", "row panelTop");
  top.append(element("h3", title), action("收起", () => show(offset)));
  sheet.append(top);
  // 窄屏抽屉：在标题栏下滑即收起，不提交任何输入；正文区域仍可滚动。
  if (narrow.matches) {
    let from = null;
    top.addEventListener("pointerdown", (e) => {
      from = e.clientY;
    });
    top.addEventListener("pointercancel", () => {
      from = null;
    });
    top.addEventListener("pointerup", (e) => {
      const moved = from === null ? 0 : e.clientY - from;
      from = null;
      if (moved > 56) show(offset);
    });
  }
  side.append(sheet);
  if (!matchMedia("(prefers-reduced-motion: reduce)").matches)
    sheet.animate([{ opacity: 0 }, { opacity: 1 }], {
      duration: 150,
      easing: "ease-out",
    });
  else {
    sheet.classList.add("panelStatic");
    setTimeout(() => sheet.classList.remove("panelStatic"), 240);
  }
  // 面板打开后焦点进入内容区，键盘读者不必再从头遍历工具栏。
  requestAnimationFrame(() => {
    if (!side.hidden && sheet.isConnected)
      top.querySelector("button")?.focus({ preventScroll: true });
  });
  return sheet;
}
function layerTitle(mark) {
  return mark.tool === "pen" ? "批注" : "AI 记录";
}
function annotate(m, saved) {
  const side = openPanel(m, layerTitle(m), "mark:" + m.id);
  const related = marks
    .filter(
      (other) =>
        other.tool !== m.tool && other.start < m.end && other.end > m.start,
    )
    .sort((a, b) => a.start - b.start || a.end - b.end);
  if (related.length) {
    const nav = element("div", "", "markSwitch");
    const current = element("span", layerTitle(m), "markTab current");
    current.setAttribute("aria-current", "true");
    nav.append(current);
    if (related.length > 1)
      nav.append(
        element(
          "small",
          "这段与 " + related.length + " 处勾画重叠，可分别查看各段原文：",
          "markSwitchHint",
        ),
      );
    for (const other of related) {
      const button = action(layerTitle(other), () => annotate(other), "markTab");
      if (related.length > 1 || other.start !== m.start || other.end !== m.end)
        button.append(
          element("small", text.slice(other.start, other.end), "markTabQuote"),
        );
      button.title = text.slice(other.start, other.end);
      nav.append(button);
    }
    side.firstElementChild.after(nav);
  }
  side.append(element("blockquote", text.slice(m.start, m.end)));
  if (m.tool === "pen") {
    const input = element("textarea");
    input.placeholder = "写下此刻的想法…";
    input.value = m.note;
    input.setAttribute("aria-label", "我的笔记");
    const state = element("small", m.note ? "已保存" : "笔记自动保存");
    const retry = action("重试保存", () => saveNote(), "secondary");
    retry.hidden = true;
    const saveNote = async () => {
      state.textContent = "保存中…";
      retry.hidden = true;
      const value = m.note;
      try {
        await db.editMark(m.id, value);
        if (value === m.note) state.textContent = "已保存";
      } catch (e) {
        const info = describeFailure(e, "笔记保存失败");
        state.textContent = info.title + " · " + info.detail;
        retry.hidden = false;
      }
    };
    input.oninput = () => {
      m.note = input.value;
      saveNote();
    };
    side.append(input, state, retry, collectButton(m));
    return;
  }
  // 荧光笔只负责圈定 AI 的讨论范围；旧版荧光笔记仅保留展示，不在此改写数据。
  if (m.note.trim() && !m.noteMigratedAt)
    side.append(
      element("p", m.note, "legacyNote"),
      element(
        "small",
        "旧版荧光笔笔记，仅保留展示。新的个人批注请用钢笔。",
        "aiHint",
      ),
    );
  else if (m.noteMigratedAt)
    side.append(
      element(
        "small",
        "旧版荧光笔笔记已并入同段钢笔批注，原文与高亮保持不变。",
        "aiHint",
      ),
    );
  renderAiPanel(side, m, saved);
  side.append(collectButton(m));
}
function renderAiPanel(side, m, saved) {
  const panel = element("section");
  panel.id = "response";
  const last = saved ?? answers.find((a) => a.mark === m.id);
  if (last) renderAnswer(panel, last, m);
  else if (ai && aiSession.busy(m.id))
    panel.append(element("p", "正在阅读选段…", "aiPending"));
  else
    panel.append(
      element(
        "p",
        ai
          ? "划亮只圈定原文，不会自动发送。点一个快捷问题，或写下自己的问题再发送。"
          : "划亮只保存标记，不会发送原文。已有回答仍可在此回看。",
        "aiHint",
      ),
    );
  if (!ai) {
    const guide = element("section", "", "aiGuide");
    guide.append(
      element(
        "p",
        "AI 伴读已关闭。想听讲解时先开启，开启后仍需自行选择问题。",
        "aiHint",
      ),
      action("开启 AI 伴读", () => $("ai").click(), "primary"),
    );
    side.append(panel, guide);
    return;
  }
  const modes = element("div", "", "aiModes");
  for (const mode of [
    "解释词义",
    "逐句拆解",
    "时间线",
    "溯源与争议",
    "换个说法",
  ])
    modes.append(action(mode, () => ask(m, mode)));
  const question = element("input");
  question.placeholder = "围绕这段话追问…";
  question.value = drafts.get(panelId) ?? "";
  question.setAttribute("aria-label", "围绕选段提问");
  const submit = () => {
    const value = question.value.trim();
    if (!value || aiSession.busy(m.id)) return;
    ask(m, "读者提问", value);
  };
  const send = action("发送", submit, "primary");
  const sync = () => {
    send.disabled = !question.value.trim() || aiSession.busy(m.id);
  };
  question.oninput = () => {
    drafts.set(panelId, question.value);
    sync();
  };
  question.onkeydown = (e) => {
    if (e.key === "Enter" && !e.isComposing) {
      e.preventDefault();
      submit();
    }
  };
  sync();
  side.append(
    modes,
    panel,
    question,
    send,
    element(
      "small",
      "首轮只发送选段、模式和你的问题；需要前后文时会先给你预览。",
      "aiHint",
    ),
  );
  const offer = offers.get(m.id);
  if (offer?.status === "need_context")
    showContextOffer(panel, m, offer.data, offer.meta);
  else if (offer?.status === "need_metadata")
    showMetadataOffer(panel, m, offer.data, offer.meta);
}
const answerDate = new Intl.DateTimeFormat("zh-CN", {
  dateStyle: "medium",
  timeStyle: "short",
});
function answerHistory(mark) {
  answerHistoryFor(
    answers.filter((a) => a.mark === mark.id),
    { title: "这段话的 AI 记录" },
  );
}
function deleteAnswer(a, { lost = false } = {}) {
  const c = popup("删除这条 AI 记录？");
  const row = element("div", "", "manageActions");
  const cancel = action("取消", () => $("popup").close(), "secondary");
  const remove = action(
    "确认删除",
    async () => {
      remove.disabled = true;
      try {
        await db.eraseEntry(a.id);
      } catch {
        remove.disabled = false;
        c.append(element("p", "删除失败，请重试。"));
        return;
      }
      answers = answers.filter((item) => item.id !== a.id);
      if (lost) lostAnswers = lostAnswers.filter((item) => item.id !== a.id);
      $("popup").close();
      if (lost) openNotes();
      else if (active?.tool) annotate(active);
      else show(offset);
      say("已删除这条 AI 记录。");
    },
    "primary danger",
  );
  row.append(cancel, remove);
  c.append(
    element("p", a.question || a.summary),
    element(
      "p",
      "只删除这条问题与回答；其他回答、原文、勾画和个人批注都会保留。删除后无法恢复。",
    ),
    row,
  );
  cancel.focus();
}
function renderAnswer(panel, a, m, saved = true) {
  panel.replaceChildren();
  panel.dataset.answer = saved ? a.id : "";
  const top = element("div", "", "row answerMeta");
  top.append(
    element(
      "small",
      (a.status === "uncertain" ? "依据不足" : a.mode) +
        " · " +
        answerDate.format(a.created),
    ),
  );
  if (a.scope?.includes("context")) top.append(element("small", "含前后文"));
  else if (a.scope?.includes("title")) top.append(element("small", "含书名"));
  if (a.mock) top.append(element("small", "模拟回答 · 未写入阅读记录"));
  if (saved) {
    const count = answers.filter((item) => item.mark === a.mark).length;
    if (m && count > 1)
      top.append(action("共 " + count + " 条", () => answerHistory(m)));
    top.append(action("删除", () => deleteAnswer(a, { lost: !!a.unlocated }), "removeAnswer"));
  } else top.append(element("small", "保存失败，请复制回答留存。"));
  panel.append(top);
  if (a.status === "uncertain")
    panel.append(element("p", "模型表示依据不足，以下内容请对照原文核对。", "aiCallout"));
  if (a.question) panel.append(element("p", "问 · " + a.question));
  panel.append(element("h4", a.summary), element("p", a.detail));
  if (a.uncertainty) panel.append(element("p", "待核实 · " + a.uncertainty));
  if (a.followUp) {
    if (ai && m) {
      panel.append(
        element(
          "small",
          "追问会发送：原句、这个问题、上一条回答（最多 1,000 字）。",
          "aiHint",
        ),
        action(a.followUp, () =>
          ask(m, "继续追问", a.followUp, { previous: previousAnswer(a) }),
        ),
      );
    } else panel.append(element("p", "延伸问题 · " + a.followUp));
  }
}
function previousAnswer(a) {
  return [a.summary, a.detail, a.uncertainty]
    .filter(Boolean)
    .join("\n")
    .slice(0, 1000);
}
function translateSelection(range) {
  $("message").hidden = true;
  const side = openPanel(
    range,
    "选段翻译",
    "translate:" + range.start + "-" + range.end,
  );
  const quote = text.slice(range.start, range.end);
  side.append(
    element("blockquote", quote),
    renderTranslation(quote, { onExit: () => show(offset) }),
  );
}
async function ask(
  m,
  mode,
  question = "",
  { previous = "", context = "", title = "" } = {},
) {
  if (!ai || active !== m || m.tool !== "marker") return;
  if (aiSession.busy(m.id)) return;
  const panel = $("response");
  if (!panel) return;
  const draftKey = panelId;
  offers.delete(m.id);
  panel.replaceChildren(
    element("p", "正在阅读选段…", "aiPending"),
    action("取消", () => aiSession.cancel(m.id)),
  );
  let data;
  try {
    data = await aiSession.ask(m.id, {
      mode,
      quote: text.slice(m.start, m.end),
      question,
      context,
      title,
      previous,
    });
  } catch (e) {
    if (active !== m) return;
    const target = $("response");
    if (!target) return;
    target.replaceChildren(
      element("p", e.message || "连接失败，请检查本地服务后重试。"),
      action("重试", () =>
        ask(m, mode, question, { previous, context, title }),
      ),
    );
    return;
  }
  if (data.status === "stale") {
    // 只在取消后仍停留在等待面板时恢复；关闭 AI 等已重建面板的情况不重复绘制。
    if (
      active === m &&
      !$("reader").hidden &&
      $("response")?.querySelector(".aiPending")
    )
      annotate(m);
    return;
  }
  if (data.status === "ignored") return;
  const meta = { mode, question, context, title, previous, draftKey };
  const target = active === m ? $("response") : null;
  if (data.status === "need_context" || data.status === "need_metadata") {
    // 即使读者已切换面板，也保留这次结果，回到原句时再给出预览/确认。
    offers.set(m.id, { status: data.status, data, meta });
    if (!target) return;
    if (data.status === "need_context")
      showContextOffer(target, m, data, meta);
    else showMetadataOffer(target, m, data, meta);
    return;
  }
  // 成功或依据不足的回答始终归档到原句，不因读者切换面板而丢失。
  await saveAnswer(target, m, data, meta);
}
function showContextOffer(panel, m, data, meta) {
  const { mode, question } = meta;
  panel.replaceChildren(
    element("p", data.summary || "要看前后文才能回答这个问题。", "aiCallout"),
    element("small", "模型只看到选段和问题。确认后才补发下面预览的原文。", "aiHint"),
  );
  let before = CONTEXT_LIMIT,
    after = CONTEXT_LIMIT;
  const beforeLabel = element("small");
  const afterLabel = element("small");
  const beforeText = element("p", "", "contextText");
  const afterText = element("p", "", "contextText");
  const send = action(
    "补发这段前后文",
    () => {
      const context = composeContext(
        contextWindows(text, m.start, m.end, before, after),
      );
      if (!context) {
        say("前后没有可补充的原文。");
        return;
      }
      ask(m, mode, question, { context });
    },
    "primary",
  );
  const sync = () => {
    const windows = contextWindows(text, m.start, m.end, before, after);
    beforeLabel.textContent = "前文 " + windows.before.length + " 字";
    afterLabel.textContent = "后文 " + windows.after.length + " 字";
    beforeText.textContent = windows.before || "（书页开头，没有前文）";
    afterText.textContent = windows.after || "（书页结尾，没有后文）";
    send.disabled = !composeContext(windows);
  };
  const slider = (label, value, update) => {
    const row = element("label", "", "contextSlider");
    const range = element("input");
    range.type = "range";
    range.min = "0";
    range.max = String(CONTEXT_LIMIT);
    range.value = String(value);
    range.setAttribute("aria-label", "补充" + label + "范围");
    range.oninput = () => {
      update(Number(range.value));
      sync();
    };
    row.append(element("span", label), range);
    return row;
  };
  sync();
  const actions = element("div", "", "aiActions");
  actions.append(
    send,
    action("不用了", () => {
      offers.delete(m.id);
      annotate(m);
    }),
  );
  panel.append(
    element("h4", "补充前后文预览"),
    slider("前文", before, (value) => (before = value)),
    beforeLabel,
    beforeText,
    slider("后文", after, (value) => (after = value)),
    afterLabel,
    afterText,
    element(
      "small",
      "前后各最多 250 字，可先缩小范围。不补充则不会补发。",
      "aiHint",
    ),
    actions,
  );
}
function showMetadataOffer(panel, m, data, meta) {
  const { mode, question } = meta;
  const actions = element("div", "", "aiActions");
  actions.append(
    action(
      "附上书名《" + book.title + "》再问",
      () => ask(m, mode, question, { title: book.title }),
      "primary",
    ),
    action("暂不补充", () => {
      offers.delete(m.id);
      annotate(m);
    }),
  );
  panel.replaceChildren(
    element("p", data.summary || "这条回答需要确认书名或版本。", "aiCallout"),
    element(
      "small",
      "模型没有拿到书名。只有你点下面的按钮时才会发送当前书名。",
      "aiHint",
    ),
    actions,
  );
}
async function saveAnswer(panel, m, data, meta) {
  const requestId = data.requestId || "";
  const duplicate = requestId
    ? answers.find((a) => a.requestId === requestId)
    : null;
  if (duplicate) {
    if (active === m) renderAnswer(panel, duplicate, m);
    return;
  }
  const record = {
    id: crypto.randomUUID(),
    kind: "answer",
    created: Date.now(),
    book: m.book,
    mark: m.id,
    ...capture(text, m.start, m.end),
    requestId,
    status: data.status === "uncertain" ? "uncertain" : "answered",
    scope: requestScope(meta),
    mode: meta.mode,
    question: meta.question,
    summary: data.summary,
    detail: data.detail,
    uncertainty: data.uncertainty,
    followUp: data.followUp,
  };
  let saved = true;
  if (mockMode || data.mock) {
    // 模拟服务的回答只留在本次页面，不写入阅读记录，也不会进入备份。
    record.mock = true;
    if (book?.id === m.book) answers.unshift(record);
  } else {
    try {
      await db.addEntry(record);
    } catch {
      saved = false;
    }
    if (saved && book?.id === m.book) answers.unshift(record);
  }
  if (saved) {
    const draftKey = meta.draftKey ?? panelId;
    if (meta.question && drafts.get(draftKey)?.trim() === meta.question)
      drafts.delete(draftKey);
  }
  if (active !== m) return;
  const target = $("response") || panel;
  renderAnswer(target, record, m, saved);
  if (!saved || !meta.question) return;
  const input = target
    .closest(".panelSheet")
    ?.querySelector('input[aria-label="围绕选段提问"]');
  if (input && input.value.trim() === meta.question) {
    input.value = "";
    input.dispatchEvent(new Event("input"));
  }
}
function toggle(enabled) {
  ai = enabled;
  $("ai").setAttribute("aria-checked", enabled);
  $("ai").setAttribute(
    "aria-label",
    enabled ? "AI 伴读，已开启" : "AI 伴读，已关闭",
  );
  $("ai").title = enabled ? "关闭伴读并清除临时密钥" : "启用 DeepSeek 伴读";
  if (!enabled) {
    stopAI();
    key = "";
  }
  if (active?.tool && !$("reader").hidden) annotate(active);
}
$("ai").onclick = async () => {
  if (ai) {
    toggle(false);
    return;
  }
  const c = popup("启用 DeepSeek 伴读");
  c.append(
    element(
      "p",
      "伴读由 DeepSeek 提供。开启后，只有你点快捷问题或「发送」时，才会把选段、所选模式和你的问题发给它。首轮不发送书名、前后文、历史回答和私人批注。",
    ),
    element(
      "p",
      "模型表示需要前后文或书名时，开卷先展示预览，经你确认后才补发；也可以拒绝。追问只附你选中的上一条回答的必要内容（最多 1,000 字）。",
    ),
    element(
      "p",
      "荧光笔只圈定 AI 的讨论范围，个人批注请用钢笔。问题与讲解保存在本机，可从「笔记」查看或删除。临时密钥只保留在本次开启的内存里，关闭开关或刷新页面即清除。调用费用由密钥所属账户承担。",
    ),
  );
  if (mockMode)
    c.append(
      element(
        "p",
        "当前连接的是本机模拟服务：回答带「模拟」标识，不写入阅读记录，刷新即消失。正式使用请关闭模拟服务。",
        "aiCallout",
      ),
    );
  let configured;
  try {
    configured = (await (await fetch("/api/status")).json()).configured;
  } catch {
    c.append(element("p", "请通过启动开卷.cmd 或 npm start 运行本地服务。"));
    return;
  }
  const input = element("input");
  input.type = "password";
  input.placeholder = "DeepSeek API Key";
  input.autocomplete = "off";
  if (!configured)
    c.append(input, element("small", "密钥仅用于本次开启，关闭或刷新即清除。"));
  c.append(
    action(
      "开启伴读",
      () => {
        if (!configured && !input.value.trim()) {
          input.focus();
          return;
        }
        key = input.value.trim();
        input.value = "";
        toggle(true);
        $("popup").close();
      },
      "primary",
    ),
  );
};
function spark() {
  if (matchMedia("(prefers-reduced-motion:reduce)").matches) return;
  const cvs = $("stars"),
    ctx = cvs.getContext("2d"),
    w = (cvs.width = innerWidth),
    h = (cvs.height = innerHeight);
  const points = Array.from({ length: 110 }, () => [
    Math.random() * Math.PI * 2,
    Math.random(),
    Math.random() * 2 + 1,
  ]);
  const start = performance.now();
  function frame(now) {
    const t = (now - start) / 1000;
    ctx.clearRect(0, 0, w, h);
    if (t > 2.15 || $("welcome").hidden) return;
    for (const [a, r, d] of points) {
      const p = Math.max(0, (t - 0.57) / 1.58);
      const x = w / 2 + Math.cos(a) * r * (p ? Math.sqrt(p) * w * 0.58 : 10);
      const y = p
        ? 56 + Math.sin(a) * r * Math.sqrt(p) * h * 0.75 + p * p * h * 0.47
        : h - ((h - 56) * t) / 0.57 + r * 45;
      ctx.fillStyle = "rgba(255,232,171," + (1 - p) + ")";
      ctx.beginPath();
      ctx.arc(x, y, d, 0, 7);
      ctx.fill();
    }
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
}
function migrationFailure(result) {
  const c = popup("旧记录尚未整理完成");
  c.append(
    element(
      "p",
      "有 " +
        result.failed.length +
        " 本书的旧记录未能转换。开卷没有改写它们，也没有把它们当成已保存。",
    ),
    element(
      "p",
      result.failed
        .map((item) => "《" + (item.title || item.id) + "》")
        .join("、"),
    ),
    element(
      "small",
      "迁移前备份已写入本机；下次打开开卷会自动重试，也可以先导出阅读数据再处理。",
      "aiHint",
    ),
  );
}
function startupFailure(error) {
  const info = describeFailure(error, "本机阅读数据无法打开");
  const c = popup(info.title);
  c.append(
    element(
      "p",
      "开卷没有覆盖、删除或改写任何已有数据，也没有自动重建空数据库。",
      "aiCallout",
    ),
    element("p", info.detail),
    element(
      "p",
      "可先备份浏览器数据或联系维护者确认原因；不要清除站点数据。",
      "aiHint",
    ),
    action("尝试导出阅读数据", () => exportReadingData(), "secondary"),
    action("重新加载", () => location.reload(), "primary"),
  );
}
function integrityNotice(issues) {
  const c = popup("发现需要留意的本机数据");
  c.append(
    element("p", integritySummary(issues)),
    element(
      "p",
      "开卷没有删除、覆盖或自动修正这些记录，原有数据保持原样。可以先导出阅读数据留存，再决定如何处理。",
      "aiHint",
    ),
    action("导出阅读数据", () => exportReadingData(), "primary"),
  );
}
async function init() {
  spark();
  fetch("/api/status")
    .then((res) => res.json())
    .then((data) => {
      mockMode = !!data.mock;
      $("mockBadge").hidden = !mockMode;
    })
    .catch(() => {
      // 静态托管没有本地服务：只在首页说明伴读与翻译不可用，不启用任何模拟回答。
      $("staticNote").hidden = false;
    });
  let snap;
  try {
    await db.opened;
    snap = await db.snapshot();
  } catch (error) {
    startupFailure(error);
    return;
  }
  let migrated;
  try {
    migrated = await db.migrate();
  } catch (error) {
    migrated = {
      books: 0,
      tags: 0,
      notes: 0,
      failed: [{ message: error?.message || "迁移失败" }],
    };
  }
  const existing = await db.books();
  for (const sample of samples)
    if (!existing.some((b) => b.id === sample.id)) {
      try {
        await db.addBook(sample);
      } catch (e) {
        if (e.name !== "ConstraintError") throw e;
      }
    }
  // 迁移完成后再盘点，避免把即将被修正的旧格式误报为损坏。
  let issues = { total: 0 };
  try {
    issues = inspectSnapshot(await db.snapshot());
  } catch {}
  if (issues.total) integrityNotice(issues);
  else if (migrated.failed.length) migrationFailure(migrated);
  else if (migrated.books)
    say(
      "已整理 " +
        migrated.books +
        " 本书的旧记录：彩签 " +
        migrated.tags +
        " 枚，旧荧光笔记 " +
        migrated.notes +
        " 条；迁移前备份已保留。",
      6400,
    );
}
const initialized = init();

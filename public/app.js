import * as db from "./store.js";
import { parseBook } from "./import.js";
import { samples } from "./samples.js";
import { renderTranslation, cancelTranslation } from "./translation.js";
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
const narrow = matchMedia("(max-width:760px),(max-height:540px)");
let library = [],
  current = 0,
  expanded = false,
  book,
  text = "",
  marks = [],
  answers = [],
  offset = 0,
  ends = [],
  history = [],
  active = null,
  tool = "",
  color = 3;
let size = Number(localStorage.getItem("typeSize")) || 18;
let ai = false,
  key = "",
  controller,
  noticeTimer,
  loadId = 0;
function say(message) {
  clearTimeout(noticeTimer);
  $("message").textContent = message;
  $("message").hidden = false;
  noticeTimer = setTimeout(() => ($("message").hidden = true), 3200);
}
function popup(title) {
  $("heading").textContent = title;
  $("content").replaceChildren();
  $("popup").showModal();
  return $("content");
}
$("close").onclick = () => $("popup").close();
function failure() {
  const c = popup("无法保存到浏览器");
  c.append(
    element("p", "请检查网站存储权限和可用空间。尚未保存的文字请先复制留存。"),
  );
}
window.addEventListener("unhandledrejection", (e) => {
  console.error(e.reason);
  failure();
});
function stopAI() {
  controller?.abort();
  controller = null;
}
function view(page) {
  ++loadId;
  $("message").hidden = true;
  stopAI();
  cancelTranslation();
  BookFlight.stop();
  for (const name of ["reader", "library", "welcome"])
    $(name).hidden = name !== page;
  window.scrollTo(0, 0);
}
function cover(title, index, fn) {
  const b = action("", fn, "cover");
  b.style.setProperty("--art", "url(art/cover-" + index + ".png)");
  b.title = title;
  b.setAttribute("aria-label", title + " · " + designs[index]);
  const count = Array.from(title).length;
  if (count > 10 || /[a-z]{3}/i.test(title)) b.classList.add("long");
  const font = b.classList.contains("long")
    ? Math.min(10, 46 / Math.sqrt(count))
    : Math.min(11, 55 / count);
  b.style.setProperty("--titleSize", font + "cqw");
  b.append(element("span", title));
  return b;
}
function ribbon(tag, index, fn) {
  const b = action(tag.name, fn, "tag");
  b.style.top = index * 24 + "%";
  b.style.setProperty("--tab", colors[tag.color]);
  return b;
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
  rack.hidden = $("libraryControls").hidden = !library.length;
  if (!library.length) return;
  rack.classList.toggle("all", expanded);
  const max = Math.min(2, Math.floor(library.length / 2));
  const visible = expanded
    ? library.map((_, i) => i - current)
    : Array.from({ length: Math.min(5, library.length) }, (_, i) => i - max);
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
    wrap.append(b);
    if (expanded) {
      const manage = action(
        "管理书籍",
        () => choose(item, false),
        "manageBook",
      );
      manage.setAttribute("aria-label", "管理《" + item.title + "》");
      wrap.append(manage);
    }
    if (!order || expanded)
      item.tags
        .slice(0, 4)
        .forEach((tag, i) =>
          wrap.append(ribbon(tag, i, () => open(item, tag.start))),
        );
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
        { duration: 380, easing: "cubic-bezier(.2,.7,.22,1)" },
      );
    }
  }
  $("layout").textContent = expanded ? "✦　收起书架" : "✦　全部展开";
  $("currentBook").hidden = expanded;
  $("prevBook").hidden = $("nextBook").hidden =
    expanded || library.length === 1;
  $("layout").hidden = library.length === 1;
  $("continue").textContent = "阅读《" + library[current].title + "》";
}
async function shelf(id, keepExpanded = false) {
  view("library");
  const token = loadId;
  await initialized;
  const list = await db.books();
  if (token !== loadId) return;
  library = list
    .filter((item) => !item.removed)
    .sort((a, b) => b.created - a.created);
  current = Math.max(
    0,
    library.findIndex((b) => b.id === id),
  );
  expanded = keepExpanded && library.length > 1;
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
$("continue").onclick = () => open(library[current]);
$("cover").onclick = () => choose(library[current], false);
$("addFirst").onclick = () => $("import").click();
function confirmRemoval(item) {
  const c = popup("移出书架？");
  const sample = samples.some((s) => s.id === item.id);
  const label = element("label", "", "clearData");
  const clear = element("input");
  clear.type = "checkbox";
  label.append(clear, "同时删除勾画、笔记、AI 记录、书签和进度，无法恢复");
  const actions = element("div", "", "manageActions");
  const cancel = action("取消", () => $("popup").close(), "secondary");
  const remove = action(
    "确认移出",
    async () => {
      remove.disabled = true;
      cancel.disabled = true;
      const index = library.findIndex((b) => b.id === item.id);
      const next =
        item.id === library[current].id
          ? (library[index + 1] ?? library[index - 1])
          : library[current];
      try {
        await db.removeBook(item.id, clear.checked, sample);
      } catch {
        failure();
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
          : "已移出书籍，阅读记录已保留。",
      );
    },
    "primary danger",
  );
  actions.append(cancel, remove);
  const info = element("p");
  clear.onchange = () => {
    info.textContent = clear.checked
      ? "移出后，开卷会一并删除这本书的所有阅读记录。电脑里的文件不受影响。"
      : sample
        ? "可从「导入电子书」恢复试读书。默认保留阅读记录。"
        : "只移除书架上的正文，电脑里的原文件不受影响。重新导入同一文件可恢复阅读记录。";
    remove.textContent = clear.checked ? "移出并删除记录" : "确认移出";
  };
  clear.onchange();
  c.append(
    element("p", "《" + item.title + "》", "bookTitle"),
    info,
    label,
    actions,
  );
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
      action("移出书架", () => confirmRemoval(item), "removeBook"),
    );
  actions.append(submit);
  c.append(label, options, error, actions);
}
$("import").onclick = async () => {
  const c = popup("导入电子书");
  const file = element("input");
  file.type = "file";
  file.accept = ".epub,.txt";
  const info = element(
    "p",
    "选择文字版 EPUB 或 TXT，单本最大 32 MB。书籍保存在当前浏览器。",
  );
  info.setAttribute("role", "status");
  c.append(file, info);
  file.onchange = async () => {
    if (!file.files.length) return;
    file.disabled = true;
    info.textContent = "正在读取正文…";
    try {
      const parsed = await parseBook(file.files[0]);
      const old = (await db.books()).find((b) => b.id === parsed.id);
      if (!file.isConnected || !$("popup").open) return;
      if (old?.removed) {
        choose({ ...parsed, title: old.title, cover: old.cover }, true);
      } else if (old) {
        $("popup").close();
        await shelf(old.id);
        say("书架已有这本书，已定位到原书。");
      } else choose(parsed, true);
    } catch (e) {
      info.textContent = e.message;
      file.value = "";
      file.disabled = false;
    }
  };
  await initialized;
  const removed = (await db.books()).filter((item) => item.removed);
  const missing = samples.filter((sample) =>
    removed.some((item) => item.id === sample.id),
  );
  if (missing.length && file.isConnected) {
    const restore = action(
      "恢复已移出的试读书（" + missing.length + "）",
      async () => {
        restore.disabled = true;
        for (const sample of missing) {
          const saved = removed.find((item) => item.id === sample.id);
          await db.addBook({ ...sample, ...saved });
        }
        $("popup").close();
        await shelf(missing[0].id);
        say("试读书已恢复。");
      },
      "secondary",
    );
    c.append(restore);
  }
};
async function open(item, position = item.position) {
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
  marks = list.filter((entry) => entry.kind !== "answer");
  answers = list
    .filter((entry) => entry.kind === "answer")
    .sort((a, b) => b.created - a.created);
  history = [];
  active = null;
  view("reader");
  setTool("");
  const forward = position >= item.position;
  show(position);
  fly(forward, true);
}
function fly(forward, fan = false) {
  BookFlight.play($("desk"), {
    forward,
    fan,
    single: narrow.matches,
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
function renderPage(node, start, end) {
  node.dataset.start = start;
  node.replaceChildren();
  node.scrollTop = 0;
  let from = start;
  for (const mark of marks
    .filter((m) => m.start < end && m.end > start)
    .sort((a, b) => a.start - b.start)) {
    const left = Math.max(start, mark.start),
      right = Math.min(end, mark.end);
    if (left < from) continue;
    node.append(text.slice(from, left));
    const span = element("span", text.slice(left, right), "mark");
    span.tabIndex = 0;
    span.setAttribute("role", "button");
    if (mark.tool === "marker") span.style.background = colors[mark.color];
    else span.style.textDecoration = "underline 2px " + colors[mark.color];
    span.title = mark.note || "查看笔记";
    span.onclick = () => {
      if (!getSelection().isCollapsed) return;
      if (tool === "translate")
        translateSelection({ start: mark.start, end: mark.end });
      else if (tool === "eraser") erase(mark);
      else annotate(mark);
    };
    span.onkeydown = (e) => {
      if (e.key === "Enter") span.click();
    };
    node.append(span);
    from = right;
  }
  node.append(text.slice(from, end));
}
function show(start, keepPanel = false) {
  if (!keepPanel) {
    stopAI();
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
  renderSource();
  renderPage($("right"), middle, end);
  $("prev").disabled = offset === 0;
  $("next").disabled = end === text.length;
  $("progress").value = (offset / text.length) * 1000;
  $("percent").textContent = Math.floor((offset / text.length) * 100) + "%";
  $("ribbons").replaceChildren(
    ...book.tags.slice(0, 4).map((t, i) => ribbon(t, i, () => jump(t.start))),
  );
  if (book.position !== offset) save({ position: offset });
}
function jump(target) {
  const forward = target >= offset;
  history = [];
  show(target);
  fly(forward, true);
}
// On a fresh session or jump, find the preceding spread by measuring its
// contents. The final spread may contain only one character.
function precedingStart() {
  $("aside").hidden = true;
  $("right").hidden = false;
  let low = Math.max(0, offset - 8192),
    high = offset - 1;
  while (low < high) {
    const candidate = Math.floor((low + high) / 2);
    let end = fit($("left"), candidate);
    if (!narrow.matches && end < offset) end = fit($("right"), end);
    if (end >= offset) high = candidate;
    else low = candidate + 1;
  }
  return low;
}
function move(forward) {
  if ($(forward ? "next" : "prev").disabled) return;
  let next;
  if (forward) {
    history.push(offset);
    next = ends[1];
  } else next = history.pop() ?? precedingStart();
  show(next);
  fly(forward);
}
$("prev").onclick = () => move(false);
$("next").onclick = () => move(true);

// Leave text selection, notes, bookmarks and the tool strip to their own handlers.
let pagePress = null;
$("reader").addEventListener("pointerdown", (e) => {
  pagePress = null;
  if (!e.isPrimary || e.button !== 0 || !getSelection().isCollapsed) return;
  if (!e.target.matches(".page, #desk, #reader")) return;
  if (
    e.target.matches(".page") &&
    (active || tool === "eraser" || tool === "translate")
  )
    return;
  const paper = $("spread").getBoundingClientRect();
  if (e.clientY < paper.top || e.clientY > paper.bottom) return;
  pagePress = { x: e.clientX, y: e.clientY };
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
  const desk = $("desk").getBoundingClientRect();
  move(press.x >= desk.left + desk.width / 2);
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
let resizeTimer;
addEventListener("resize", () => {
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => {
    if (
      !$("reader").hidden &&
      !document.activeElement.matches("textarea,input")
    )
      resize(0);
  }, 120);
});
addEventListener("keydown", (e) => {
  if (
    $("popup").open ||
    e.target.matches("input,textarea,select") ||
    e.altKey ||
    e.ctrlKey
  )
    return;
  if (e.key === "Escape" && !$("reader").hidden) {
    if (active) show(offset);
    setTool("");
    return;
  }
  if (!["ArrowLeft", "ArrowRight"].includes(e.key)) return;
  const forward = e.key === "ArrowRight";
  if (!$("reader").hidden) move(forward);
  else if (!$("library").hidden && !expanded) shift(forward ? 1 : -1);
});
$("tabs").onclick = () => {
  const c = popup("书签");
  const input = element("input");
  input.placeholder = "给这一页写个短标签";
  input.maxLength = 4;
  c.append(
    input,
    action(
      "添加书签",
      async () => {
        const tag = {
          name: input.value.trim() || "书签",
          start: offset,
          color: book.tags.length % colors.length,
        };
        await save({ tags: [tag, ...book.tags] });
        $("popup").close();
        show(offset);
      },
      "primary",
    ),
  );
  for (const tag of book.tags) {
    const row = element("div", "", "row");
    row.append(
      action(
        tag.name + "　" + text.slice(tag.start, tag.start + 21),
        () => {
          $("popup").close();
          jump(tag.start);
        },
        "entry",
      ),
      action("移除", async () => {
        await save({ tags: book.tags.filter((t) => t !== tag) });
        row.remove();
        show(offset);
      }),
    );
    c.append(row);
  }
};
$("notes").onclick = () => {
  const c = popup("本书笔记");
  if (answers.length)
    c.append(
      action(
        "AI 记录（" + answers.length + "）",
        () => answerHistory(),
        "secondary",
      ),
    );
  if (!marks.length)
    c.append(element("p", "选一支笔，再划过正文，就能在这里找到摘录和笔记。"));
  for (const m of marks.slice().sort((a, b) => a.start - b.start)) {
    c.append(
      action(
        text.slice(m.start, m.end) + "\n" + m.note,
        () => {
          $("popup").close();
          history = [];
          show(m.start);
          annotate(m);
        },
        "entry",
      ),
    );
  }
};
const tools = ["pen", "marker", "eraser", "translate"];
function setTool(value) {
  if (tool === "translate" && value !== tool) getSelection().removeAllRanges();
  tool = value;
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
  const { start, end } = range;
  getSelection().removeAllRanges();
  if (tool === "translate") return translateSelection(range);
  if (marks.some((m) => m.start < end && m.end > start)) {
    say("与已有勾画重叠，请选取其他文字。");
    return;
  }
  const m = {
    id: crypto.randomUUID(),
    book: book.id,
    start,
    end,
    tool,
    color,
    note: "",
  };
  marks.push(m);
  try {
    await db.addEntry(m);
  } catch {
    marks = marks.filter((x) => x !== m);
    failure();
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
  annotate(m);
  if (ai && m.tool === "marker") ask(m, "白话解释");
}
$("spread").addEventListener("pointerup", () => setTimeout(selected, 0));
$("spread").addEventListener("keyup", (e) => {
  if (e.key === "Enter") selected();
});
function erase(m) {
  const perform = async () => {
    await db.eraseEntry(m.id);
    if (book.id !== m.book) return;
    marks = marks.filter((x) => x !== m);
    show(offset);
    say("已擦除这处勾画。");
  };
  if (!m.note) {
    perform();
    return;
  }
  const c = popup("擦掉勾画和这条笔记？");
  c.append(
    element("p", m.note),
    action(
      "确认擦除",
      () => {
        $("popup").close();
        perform();
      },
      "primary",
    ),
    action("取消", () => $("popup").close()),
  );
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
function openPanel(range, title) {
  BookFlight.stop();
  stopAI();
  cancelTranslation();
  active = range;
  $("right").hidden = true;
  renderSource();
  const side = $("aside");
  side.hidden = false;
  side.replaceChildren();
  side.scrollTop = 0;
  const top = element("div", "", "row");
  top.append(
    element("h3", title),
    action("收起", () => show(offset)),
  );
  side.append(top);
  return side;
}
function annotate(m, saved = answers.find((a) => a.mark === m.id)) {
  const side = openPanel(m, m.tool === "pen" ? "钢笔批注" : "荧光摘录");
  const input = element("textarea");
  input.placeholder = "写下此刻的想法…";
  input.value = m.note;
  input.setAttribute("aria-label", "我的笔记");
  const state = element("small", m.note ? "已保存" : "笔记自动保存");
  input.oninput = async () => {
    m.note = input.value;
    state.textContent = "保存中…";
    const value = m.note;
    try {
      await db.editMark(m.id, value);
      if (value === m.note) state.textContent = "已保存";
    } catch {
      state.textContent = "保存失败，请复制笔记留存。";
    }
  };
  side.append(element("blockquote", text.slice(m.start, m.end)), input, state);
  if (m.tool !== "marker") return;
  const response = element("section");
  response.id = "response";
  if (ai) {
    const modes = element("div");
    for (const mode of [
      "白话解释",
      "逐句拆解",
      "时间线",
      "溯源与争议",
      "换个说法",
    ])
      modes.append(action(mode, () => ask(m, mode)));
    const question = element("input");
    question.placeholder = "围绕这段话追问…";
    const submit = () => {
      if (question.value.trim())
        ask(m, "读者提问", question.value.trim().slice(0, 500));
    };
    question.onkeydown = (e) => {
      if (e.key === "Enter" && !e.isComposing) submit();
    };
    side.append(modes, response, question, action("提问", submit));
  } else if (saved) {
    side.append(response);
  }
  if (saved) renderAnswer(response, saved, m);
}
const answerDate = new Intl.DateTimeFormat("zh-CN", {
  dateStyle: "medium",
  timeStyle: "short",
});
function answerHistory(mark) {
  const c = popup(mark ? "这段话的 AI 记录" : "本书 AI 记录");
  for (const a of answers) {
    if (mark && a.mark !== mark.id) continue;
    const entry = action(
      "",
      () => {
        $("popup").close();
        if (!mark) {
          history = [];
          show(a.start);
        }
        const source = marks.find((m) => m.id === a.mark);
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
}
function deleteAnswer(a) {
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
      $("popup").close();
      if (active?.tool) annotate(active);
      else show(offset);
      say("已删除这条 AI 记录。");
    },
    "primary danger",
  );
  row.append(cancel, remove);
  c.append(
    element("p", a.question || a.summary),
    element("p", "删除后无法恢复。原文勾画、笔记和其他回答都会保留。"),
    row,
  );
  cancel.focus();
}
function renderAnswer(panel, a, m, saved = true) {
  panel.replaceChildren();
  panel.dataset.answer = saved ? a.id : "";
  const top = element("div", "", "row answerMeta");
  top.append(element("small", a.mode + " · " + answerDate.format(a.created)));
  if (saved) {
    const count = answers.filter((item) => item.mark === a.mark).length;
    if (m && count > 1)
      top.append(action("共 " + count + " 条", () => answerHistory(m)));
    top.append(action("删除", () => deleteAnswer(a), "removeAnswer"));
  } else top.append(element("small", "保存失败，请复制回答留存。"));
  panel.append(top);
  if (a.question) panel.append(element("p", "问 · " + a.question));
  panel.append(element("h4", a.summary), element("p", a.detail));
  if (a.uncertainty) panel.append(element("p", "待核实 · " + a.uncertainty));
  if (a.followUp)
    panel.append(
      ai && m
        ? action(a.followUp, () => ask(m, "继续追问", a.followUp))
        : element("p", "延伸问题 · " + a.followUp),
    );
}
function translateSelection(range) {
  $("message").hidden = true;
  const side = openPanel(range, "选段翻译");
  const quote = text.slice(range.start, range.end);
  side.append(element("blockquote", quote), renderTranslation(quote));
}
async function ask(m, mode, question = "") {
  if (!ai || active !== m || m.tool !== "marker") return;
  stopAI();
  controller = new AbortController();
  const signal = controller.signal;
  const panel = $("response");
  const last = answers.find((a) => a.id === panel.dataset.answer);
  const previous = last
    ? [last.summary, last.detail, last.uncertainty]
        .filter(Boolean)
        .join("\n")
        .slice(0, 1000)
    : "";
  panel.textContent = "正在阅读选段…";
  function reportError(message) {
    if (last) renderAnswer(panel, last, m);
    else panel.replaceChildren();
    panel.prepend(element("p", message));
  }
  try {
    const res = await fetch("/api/read", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(key ? { "X-Reader-Key": key } : {}),
      },
      signal,
      body: JSON.stringify({
        title: book.title,
        quote: text.slice(m.start, m.end),
        context:
          text.slice(Math.max(0, m.start - 250), m.start) +
          " … " +
          text.slice(m.end, m.end + 250),
        mode,
        question,
        previous,
      }),
    });
    const data = await res.json();
    if (signal.aborted) return;
    if (!res.ok) {
      reportError(data.error);
      return;
    }
    const record = {
      id: crypto.randomUUID(),
      kind: "answer",
      created: Date.now(),
      book: m.book,
      mark: m.id,
      start: m.start,
      end: m.end,
      mode,
      question,
      summary: data.summary,
      detail: data.detail,
      uncertainty: data.uncertainty,
      followUp: data.followUp,
    };
    try {
      await db.addEntry(record);
    } catch {
      if (!signal.aborted) renderAnswer(panel, record, m, false);
      return;
    }
    if (book?.id === m.book) answers.unshift(record);
    if (!signal.aborted) renderAnswer(panel, record, m);
  } catch {
    if (!signal.aborted) reportError("连接失败，请检查本地服务后重试。");
  }
}
function toggle(enabled) {
  ai = enabled;
  $("ai").setAttribute("aria-checked", enabled);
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
      "开启后，荧光笔划亮会发送书名、选段和前后各至多 250 字。追问时还会发送问题与上一次讲解。问题和讲解保存在本机，可从「笔记」查看或删除。调用费用由密钥所属账户承担。",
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
async function init() {
  spark();
  const existing = await db.books();
  for (const sample of samples)
    if (!existing.some((b) => b.id === sample.id)) {
      try {
        await db.addBook(sample);
      } catch (e) {
        if (e.name !== "ConstraintError") throw e;
      }
    }
}
const initialized = init();

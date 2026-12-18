// 笔记导出的纯逻辑：把一本书（或一本跨书笔记本）的原文、个人批注、AI 问答、
// 彩签与阅读位置整理成可离线打开的通用文件。渲染成 HTML 与 Markdown 两种文本，
// 下载由界面用 Blob 与 a[download] 在本机完成，不请求服务端。
// 同一条原句出现在不同书里时各写各的条目，始终带来源书名，绝不按原句合并。
import { noteGroups } from "./notes.js";
import { chapterAt } from "./chapters.js";

export const NOTES_FORMAT = "kaijuan.notes";
export const NOTES_VERSION = 1;
export const ANSWER_LIMIT = 30;

const str = (value, max = Infinity) =>
  typeof value === "string" ? value.slice(0, max) : "";
const int = (value, fallback = 0) =>
  Number.isFinite(value) ? Math.max(0, Math.floor(value)) : fallback;
const usableRange = (record) =>
  record &&
  Number.isFinite(record.start) &&
  Number.isFinite(record.end) &&
  record.end > record.start;

function pickAnswer(answer) {
  return {
    question: str(answer?.question, 1000),
    summary: str(answer?.summary, 4000),
    detail: str(answer?.detail, 4000),
    uncertainty: str(answer?.uncertainty, 1000),
    followUp: str(answer?.followUp, 1000),
    mode: str(answer?.mode, 40),
    created: int(answer?.created),
  };
}

function dateText(ms) {
  const date = new Date(int(ms));
  const pad = (value) => String(value).padStart(2, "0");
  return (
    date.getFullYear() +
    "-" +
    pad(date.getMonth() + 1) +
    "-" +
    pad(date.getDate()) +
    " " +
    pad(date.getHours()) +
    ":" +
    pad(date.getMinutes())
  );
}

const shortId = (id) => (typeof id === "string" && id ? id.slice(0, 8) : "");

// 本书笔记：勾画与 AI 回答按原句分组，彩签、返回书签与自动进度单列。
export function buildBookNotes({
  book = null,
  text = "",
  marks = [],
  answers = [],
  tags = [],
  bookmark = null,
  position = 0,
  chapters = [],
  copies = [],
  notebooks = [],
  now = Date.now(),
} = {}) {
  const body = typeof text === "string" ? text : "";
  const usableMarks = marks.filter(usableRange);
  const usableAnswers = answers.filter(
    (answer) => answer && !answer.mock && usableRange(answer),
  );
  const groups = noteGroups({
    text: body,
    marks: usableMarks,
    answers: usableAnswers,
  }).map((group) => ({
    start: group.start,
    end: group.end,
    quote: group.quote || body.slice(group.start, group.end),
    chapter: chapterAt(chapters, group.start).title,
    notes: group.notes.map((note) => note.text),
    answers: group.answers.slice(0, ANSWER_LIMIT).map(pickAnswer),
  }));
  const names = new Map(
    (notebooks ?? []).filter(Boolean).map((item) => [item.id, item.title || "未命名笔记本"]),
  );
  const at = Math.min(body.length, Math.max(0, int(position)));
  const progress = {
    position: at,
    percent: body.length ? Math.floor((at / body.length) * 100) : 0,
    chapter: chapterAt(chapters, at).title,
    quote: body.slice(at, Math.min(body.length, at + 40)).replace(/\s+/g, " ").trim(),
  };
  const keptBookmark =
    bookmark && Number.isFinite(bookmark.start)
      ? {
          start: int(bookmark.start),
          chapter: chapterAt(chapters, bookmark.start).title,
          quote: (
            str(bookmark.quote) ||
            body.slice(
              int(bookmark.start),
              Math.min(body.length, int(bookmark.start) + 40),
            )
          )
            .replace(/\s+/g, " ")
            .trim(),
        }
      : null;
  const keptTags = tags
    .filter((tag) => tag && Number.isFinite(tag.start))
    .map((tag) => ({
      name: str(tag.name, 20) || "书签",
      start: int(tag.start),
      chapter: chapterAt(chapters, tag.start).title,
      quote: body
        .slice(int(tag.start), Math.min(body.length, int(tag.start) + 28))
        .replace(/\s+/g, " ")
        .trim(),
    }))
    .sort((a, b) => a.start - b.start);
  const keptCopies = (copies ?? [])
    .filter((copy) => copy && copy.kind !== "thought" && str(copy.quote).trim())
    .map((copy) => ({
      id: str(copy.id),
      notebook: str(copy.notebook),
      notebookTitle: names.get(copy.notebook) || "跨书笔记本",
      source: str(copy.bookTitle, 120) || book?.title || "未命名书籍",
      start: int(copy.start),
      quote: str(copy.quote),
      note: str(copy.note).trim(),
      answers: (Array.isArray(copy.answers) ? copy.answers : [])
        .slice(0, ANSWER_LIMIT)
        .map(pickAnswer),
    }))
    .sort((a, b) => a.start - b.start);
  const counts = {
    groups: groups.length,
    notes: groups.reduce((sum, group) => sum + group.notes.length, 0),
    answers: groups.reduce((sum, group) => sum + group.answers.length, 0),
    tags: keptTags.length,
    copies: keptCopies.length,
    bookmark: keptBookmark ? 1 : 0,
   };
  return {
    format: NOTES_FORMAT,
    version: NOTES_VERSION,
    scope: "book",
    exportedAt: int(now),
    title: "《" + (str(book?.title, 120) || "未命名书籍") + "》阅读笔记",
    book: {
      id: str(book?.id),
      title: str(book?.title, 120) || "未命名书籍",
      textLength: body.length,
    },
    notebook: null,
    progress,
    bookmark: keptBookmark,
    tags: keptTags,
    groups,
    copies: keptCopies,
    thoughts: [],
    sources: [],
    counts,
  };
}

// 笔记本导出：条目跨书，逐条写来源书名与内容标识；同一句原文来自两本书也
// 各占一条，不做任何按原句的合并。
export function buildNotebookExport({
  notebook = null,
  entries = [],
  books = [],
  now = Date.now(),
} = {}) {
  const shelf = new Map((books ?? []).filter(Boolean).map((book) => [book.id, book]));
  const sources = new Map();
  const copies = [];
  const thoughts = [];
  for (const entry of entries ?? []) {
    if (!entry || typeof entry !== "object") continue;
    if (entry.kind === "thought") {
      const body = str(entry.body).trim();
      if (!body) continue;
      thoughts.push({ id: str(entry.id), body, created: int(entry.created) });
      continue;
    }
    const quote = str(entry.quote);
    if (!quote.trim()) continue;
    const owner = entry.book ? shelf.get(entry.book) : null;
    const source = str(entry.bookTitle, 120) || owner?.title || "未命名书籍";
    const key = str(entry.book) || "title:" + source;
    if (!sources.has(key))
      sources.set(key, {
        id: str(entry.book),
        title: source,
        copies: 0,
        notes: 0,
        answers: 0,
        lost: !owner,
      });
    const record = sources.get(key);
    record.copies++;
    const note = str(entry.note).trim();
    if (note) record.notes++;
    const answers = (Array.isArray(entry.answers) ? entry.answers : [])
      .slice(0, ANSWER_LIMIT)
      .map(pickAnswer);
    record.answers += answers.length;
    copies.push({
      id: str(entry.id),
      source,
      sourceId: str(entry.book),
      lostSource: !owner,
      start: int(entry.start),
      quote,
      note,
      answers,
      created: int(entry.created),
    });
  }
  copies.sort(
    (a, b) =>
      a.source.localeCompare(b.source, "zh-CN") || a.start - b.start,
  );
  thoughts.sort((a, b) => b.created - a.created);
  const list = [...sources.values()].sort((a, b) =>
    a.title.localeCompare(b.title, "zh-CN"),
  );
  const counts = {
    groups: 0,
    copies: copies.length,
    thoughts: thoughts.length,
    notes: copies.reduce((sum, copy) => sum + (copy.note ? 1 : 0), 0),
    answers: copies.reduce((sum, copy) => sum + copy.answers.length, 0),
    tags: 0,
    sources: list.length,
    bookmark: 0,
  };
  return {
    format: NOTES_FORMAT,
    version: NOTES_VERSION,
    scope: "notebook",
    exportedAt: int(now),
    title: "笔记本《" + (str(notebook?.title, 120) || "未命名笔记本") + "》",
    book: null,
    notebook: {
      id: str(notebook?.id),
      title: str(notebook?.title, 120) || "未命名笔记本",
    },
    progress: null,
    bookmark: null,
    tags: [],
    groups: [],
    copies,
    thoughts,
    sources: list,
    counts,
  };
}

const sourceLine = (model) =>
  model.scope === "notebook"
    ? "来源：" +
      (model.sources.length
        ? model.sources
            .map((item) => "《" + item.title + "》" + item.copies + " 条")
            .join("；")
        : "还没有摘录")
    : "来源：《" +
      model.book.title +
      "》（内容标识 " +
      shortId(model.book.id) +
      "…，共 " +
      model.book.textLength.toLocaleString("en-US") +
      " 字）";

const summaryLine = (model) => {
  const parts = [];
  if (model.scope === "notebook") {
    parts.push("摘录 " + model.counts.copies + " 条");
    if (model.counts.thoughts)
      parts.push("想法 " + model.counts.thoughts + " 条");
  } else {
    parts.push("原文与勾画 " + model.counts.groups + " 处");
  }
  parts.push("个人批注 " + model.counts.notes + " 条");
  parts.push("AI 问答 " + model.counts.answers + " 条");
  if (model.counts.tags) parts.push("彩签 " + model.counts.tags + " 枚");
  if (model.counts.bookmark) parts.push("返回书签 1 枚");
  if (model.counts.copies && model.scope === "book")
    parts.push("笔记本摘录 " + model.counts.copies + " 条");
  return parts.join(" · ");
};

const answersText = (answers, indent = "") =>
  answers.map((answer, index) => {
    const lines = [
      indent + (index + 1) + ". 问：" + (answer.question || "（未填写问题）"),
      indent + "   答：" + (answer.summary || "（无摘要）"),
    ];
    if (answer.detail) lines.push(indent + "   补充：" + answer.detail);
    if (answer.uncertainty) lines.push(indent + "   待核实：" + answer.uncertainty);
    if (answer.followUp) lines.push(indent + "   延伸：" + answer.followUp);
    if (answer.mode) lines.push(indent + "   方式：" + answer.mode);
    return lines.join("\n");
  });

const blockquote = (value) =>
  String(value)
    .split("\n")
    .map((line) => "> " + line)
    .join("\n");

export function renderMarkdown(model) {
  const lines = ["# " + model.title, ""];
  lines.push("- 导出时间：" + dateText(model.exportedAt));
  lines.push("- " + sourceLine(model));
  if (model.progress)
    lines.push(
      "- 阅读位置：" +
        model.progress.chapter +
        " · 原文第 " +
        model.progress.position.toLocaleString("en-US") +
        " 字（" +
        model.progress.percent +
        "%）",
    );
  if (model.bookmark)
    lines.push(
      "- 返回书签：" +
        model.bookmark.chapter +
        " · 原文第 " +
        model.bookmark.start.toLocaleString("en-US") +
        " 字" +
        (model.bookmark.quote ? " · 「" + model.bookmark.quote + "」" : ""),
    );
  lines.push("- 合计：" + summaryLine(model));
  lines.push("");
  lines.push(
    "> 本文件由开卷在本机生成，可离线打开；不包含书籍正文全文，不含任何网络请求。",
  );
  lines.push("");

  if (model.scope === "book") {
    lines.push("## 一、原文与批注", "");
    if (!model.groups.length) lines.push("（本书还没有原文摘录或批注。）", "");
    model.groups.forEach((group, index) => {
      lines.push(
        "### " +
          (index + 1) +
          ". " +
          group.chapter +
          " · 原文第 " +
          group.start.toLocaleString("en-US") +
          " 字",
      );
      lines.push(blockquote(group.quote));
      if (group.notes.length) {
        lines.push("");
        for (const note of group.notes) lines.push("**我的批注**：" + note);
      }
      if (group.answers.length) {
        lines.push("");
        lines.push("**AI 问答（" + group.answers.length + " 条）**");
        lines.push("");
        lines.push(answersText(group.answers).join("\n"));
      }
      lines.push("");
    });

    lines.push("## 二、彩签（" + model.tags.length + " 枚）", "");
    if (!model.tags.length) lines.push("（没有彩签。）", "");
    model.tags.forEach((tag, index) => {
      lines.push(
        (index + 1) +
          ". 「" +
          tag.name +
          "」· " +
          tag.chapter +
          " · 原文第 " +
          tag.start.toLocaleString("en-US") +
          " 字" +
          (tag.quote ? " · " + tag.quote : ""),
      );
    });
    if (model.tags.length) lines.push("");

    lines.push("## 三、阅读位置", "");
    lines.push(
      "- 自动进度：" +
        model.progress.chapter +
        " · 原文第 " +
        model.progress.position.toLocaleString("en-US") +
        " 字（" +
        model.progress.percent +
        "%）",
    );
    lines.push(
      model.bookmark
        ? "- 返回书签：" +
            model.bookmark.chapter +
            " · 原文第 " +
            model.bookmark.start.toLocaleString("en-US") +
            " 字" +
            (model.bookmark.quote ? " · 「" + model.bookmark.quote + "」" : "")
        : "- 返回书签：未插入",
    );
    lines.push("");

    lines.push("## 四、收进笔记本的摘录（" + model.copies.length + " 条）", "");
    if (!model.copies.length) lines.push("（本书还没有收进笔记本的摘录。）", "");
    model.copies.forEach((copy, index) => {
      lines.push(
        "### " +
          (index + 1) +
          ". 笔记本《" +
          copy.notebookTitle +
          "》 · " +
          copy.source +
          " · 原文第 " +
          copy.start.toLocaleString("en-US") +
          " 字",
      );
      lines.push("来源：《" + copy.source + "》");
      lines.push(blockquote(copy.quote));
      if (copy.note) {
        lines.push("");
        lines.push("**我的批注**：" + copy.note);
      }
      if (copy.answers.length) {
        lines.push("");
        lines.push("**AI 问答（" + copy.answers.length + " 条）**");
        lines.push("");
        lines.push(answersText(copy.answers).join("\n"));
      }
      lines.push("");
    });
  } else {
    lines.push("## 一、来源书", "");
    if (!model.sources.length) lines.push("（这本笔记本还没有摘录。）", "");
    model.sources.forEach((source) => {
      lines.push(
        "- 《" +
          source.title +
          "》" +
          (source.id ? "（内容标识 " + shortId(source.id) + "…）" : "") +
          " · 摘录 " +
          source.copies +
          " 条 · 批注 " +
          source.notes +
          " 条 · AI 问答 " +
          source.answers +
          " 条" +
          (source.lost ? " · 来源书已不在本机" : ""),
      );
    });
    lines.push("");
    lines.push("## 二、摘录（按来源书与原文位置）", "");
    let currentSource = null;
    model.copies.forEach((copy, index) => {
      if (copy.source !== currentSource) {
        currentSource = copy.source;
        lines.push("### 《" + copy.source + "》", "");
      }
      lines.push(
        "#### " +
          (index + 1) +
          ". 原文第 " +
          copy.start.toLocaleString("en-US") +
          " 字",
      );
      lines.push("来源：《" + copy.source + "》");
      lines.push(blockquote(copy.quote));
      if (copy.note) {
        lines.push("");
        lines.push("**我的批注**：" + copy.note);
      }
      if (copy.answers.length) {
        lines.push("");
        lines.push("**AI 问答（" + copy.answers.length + " 条）**");
        lines.push("");
        lines.push(answersText(copy.answers).join("\n"));
      }
      lines.push("");
    });
    if (!model.copies.length) lines.push("");
    lines.push("## 三、想法（" + model.thoughts.length + " 条）", "");
    if (!model.thoughts.length) lines.push("（还没有单独写的想法。）", "");
    model.thoughts.forEach((thought, index) => {
      lines.push("### " + (index + 1) + ". " + dateText(thought.created));
      lines.push(blockquote(thought.body));
      lines.push("");
    });
  }
  return lines.join("\n").replace(/\n{3,}/g, "\n\n");
}

const escapeHtml = (value) =>
  String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");

const paragraph = (value) =>
  escapeHtml(value).replace(/\n/g, "<br />");

function answersHtml(answers) {
  if (!answers.length) return "";
  const items = answers
    .map((answer) => {
      const rows = [
        "<p class=\"q\">问：" + escapeHtml(answer.question || "（未填写问题）") + "</p>",
        "<p class=\"a\">答：" + escapeHtml(answer.summary || "（无摘要）") + "</p>",
      ];
      if (answer.detail) rows.push("<p>补充：" + paragraph(answer.detail) + "</p>");
      if (answer.uncertainty)
        rows.push("<p class=\"hint\">待核实：" + paragraph(answer.uncertainty) + "</p>");
      if (answer.followUp)
        rows.push("<p class=\"hint\">延伸：" + paragraph(answer.followUp) + "</p>");
      return "<li>" + rows.join("") + "</li>";
    })
    .join("");
  return (
    "<h4>AI 问答（" + answers.length + " 条）</h4><ol class=\"answers\">" + items + "</ol>"
  );
}

function entryHtml(copy, index, { showNotebook = false } = {}) {
  const head =
    (showNotebook ? "笔记本《" + copy.notebookTitle + "》 · " : "") +
    copy.source +
    " · 原文第 " +
    copy.start.toLocaleString("en-US") +
    " 字";
  return (
    "<article class=\"entry\">" +
    "<h3>" +
    escapeHtml(index + ". " + head) +
    "</h3>" +
    "<p class=\"src\">来源：《" + escapeHtml(copy.source) + "》" +
    (copy.sourceId ? "（内容标识 " + escapeHtml(shortId(copy.sourceId)) + "…）" : "") +
    (copy.lostSource ? " · 来源书已不在本机" : "") +
    "</p>" +
    "<blockquote>" + paragraph(copy.quote) + "</blockquote>" +
    (copy.note ? "<p class=\"note\"><strong>我的批注</strong>：" + paragraph(copy.note) + "</p>" : "") +
    answersHtml(copy.answers) +
    "</article>"
  );
}

export function renderHtml(model) {
  const meta = [
    "<li>导出时间：" + escapeHtml(dateText(model.exportedAt)) + "</li>",
    "<li>" + escapeHtml(sourceLine(model)) + "</li>",
  ];
  if (model.progress)
    meta.push(
      "<li>阅读位置：" +
        escapeHtml(model.progress.chapter) +
        " · 原文第 " +
        model.progress.position.toLocaleString("en-US") +
        " 字（" +
        model.progress.percent +
        "%）</li>",
    );
  if (model.bookmark)
    meta.push(
      "<li>返回书签：" +
        escapeHtml(model.bookmark.chapter) +
        " · 原文第 " +
        model.bookmark.start.toLocaleString("en-US") +
        " 字" +
        (model.bookmark.quote ? " · 「" + escapeHtml(model.bookmark.quote) + "」" : "") +
        "</li>",
    );
  meta.push("<li>合计：" + escapeHtml(summaryLine(model)) + "</li>");

  const sections = [];
  if (model.scope === "book") {
    const groups = model.groups.length
      ? model.groups
          .map((group, index) => {
            const body =
              "<article class=\"entry\">" +
              "<h3>" +
              escapeHtml(
                index +
                  1 +
                  ". " +
                  group.chapter +
                  " · 原文第 " +
                  group.start.toLocaleString("en-US") +
                  " 字",
              ) +
              "</h3>" +
              "<blockquote>" + paragraph(group.quote) + "</blockquote>" +
              group.notes
                .map(
                  (note) =>
                    "<p class=\"note\"><strong>我的批注</strong>：" +
                    paragraph(note) +
                    "</p>",
                )
                .join("") +
              answersHtml(group.answers) +
              "</article>";
            return body;
          })
          .join("")
      : "<p class=\"hint\">（本书还没有原文摘录或批注。）</p>";
    sections.push(
      "<section><h2>一、原文与批注</h2>" + groups + "</section>",
    );
    const tags = model.tags.length
      ? "<ol class=\"tags\">" +
        model.tags
          .map(
            (tag) =>
              "<li>「" +
              escapeHtml(tag.name) +
              "」· " +
              escapeHtml(tag.chapter) +
              " · 原文第 " +
              tag.start.toLocaleString("en-US") +
              " 字" +
              (tag.quote ? " · " + escapeHtml(tag.quote) : "") +
              "</li>",
          )
          .join("") +
        "</ol>"
      : "<p class=\"hint\">（没有彩签。）</p>";
    sections.push(
      "<section><h2>二、彩签（" + model.tags.length + " 枚）</h2>" + tags + "</section>",
    );
    const marks = [
      "<li>自动进度：" +
        escapeHtml(model.progress.chapter) +
        " · 原文第 " +
        model.progress.position.toLocaleString("en-US") +
        " 字（" +
        model.progress.percent +
        "%）</li>",
      model.bookmark
        ? "<li>返回书签：" +
          escapeHtml(model.bookmark.chapter) +
          " · 原文第 " +
          model.bookmark.start.toLocaleString("en-US") +
          " 字" +
          (model.bookmark.quote ? " · 「" + escapeHtml(model.bookmark.quote) + "」" : "") +
          "</li>"
        : "<li>返回书签：未插入</li>",
    ];
    sections.push(
      "<section><h2>三、阅读位置</h2><ul>" + marks.join("") + "</ul></section>",
    );
    const copies = model.copies.length
      ? model.copies
          .map((copy, index) => entryHtml(copy, index + 1, { showNotebook: true }))
          .join("")
      : "<p class=\"hint\">（本书还没有收进笔记本的摘录。）</p>";
    sections.push(
      "<section><h2>四、收进笔记本的摘录（" +
        model.copies.length +
        " 条）</h2>" +
        copies +
        "</section>",
    );
  } else {
    const sources = model.sources.length
      ? "<ul class=\"sources\">" +
        model.sources
          .map(
            (source) =>
              "<li>《" +
              escapeHtml(source.title) +
              "》" +
              (source.id ? "（内容标识 " + escapeHtml(shortId(source.id)) + "…）" : "") +
              " · 摘录 " +
              source.copies +
              " 条 · 批注 " +
              source.notes +
              " 条 · AI 问答 " +
              source.answers +
              " 条" +
              (source.lost ? " · 来源书已不在本机" : "") +
              "</li>",
          )
          .join("") +
        "</ul>"
      : "<p class=\"hint\">（这本笔记本还没有摘录。）</p>";
    sections.push("<section><h2>一、来源书</h2>" + sources + "</section>");
    const copies = model.copies
      .map((copy, index) => entryHtml(copy, index + 1))
      .join("");
    sections.push(
      "<section><h2>二、摘录（按来源书与原文位置）</h2>" +
        (copies || "<p class=\"hint\">（还没有摘录。）</p>") +
        "</section>",
    );
    const thoughts = model.thoughts.length
      ? model.thoughts
          .map(
            (thought, index) =>
              "<article class=\"entry\"><h3>" +
              (index + 1) +
              ". " +
              escapeHtml(dateText(thought.created)) +
              "</h3><blockquote>" +
              paragraph(thought.body) +
              "</blockquote></article>",
          )
          .join("")
      : "<p class=\"hint\">（还没有单独写的想法。）</p>";
    sections.push(
      "<section><h2>三、想法（" +
        model.thoughts.length +
        " 条）</h2>" +
        thoughts +
        "</section>",
    );
  }

  return (
    "<!doctype html>\n<html lang=\"zh-CN\">\n<head>\n<meta charset=\"utf-8\" />\n" +
    "<meta name=\"viewport\" content=\"width=device-width,initial-scale=1\" />\n" +
    "<meta name=\"generator\" content=\"开卷\" />\n" +
    "<meta name=\"kaijuan-format\" content=\"" + NOTES_FORMAT + "/" + NOTES_VERSION + "\" />\n" +
    "<title>" + escapeHtml(model.title) + "</title>\n<style>\n" +
    "body{margin:0;padding:40px 18px 72px;background:#f6f1e7;color:#2d2a26;" +
    "font:16px/1.9 \"Songti SC\",\"Noto Serif CJK SC\",\"Source Han Serif SC\",serif;}\n" +
    "main{max-width:46em;margin:0 auto;}\n" +
    "h1{font-size:26px;line-height:1.4;margin:0 0 18px;font-weight:600;}\n" +
    "h2{font-size:20px;margin:36px 0 14px;padding-bottom:8px;border-bottom:1px solid #d8cfbe;}\n" +
    "h3{font-size:16px;margin:22px 0 8px;font-weight:600;color:#4a4036;}\n" +
    "h4{font-size:14px;margin:12px 0 6px;color:#6b5f52;}\n" +
    "ul.meta{list-style:none;padding:0;margin:0 0 22px;color:#5a5045;font-size:14px;}\n" +
    "ul.meta li{margin:2px 0;}\n" +
    "blockquote{margin:6px 0 10px;padding:8px 14px;border-left:3px solid #b9a88b;" +
    "background:#fbf7ee;color:#3a342d;}\n" +
    ".note{margin:6px 0 10px;}\n" +
    ".note strong{color:#8a5a3b;}\n" +
    ".src{font-size:13px;color:#7a6c5c;margin:0 0 6px;}\n" +
    ".entry{margin:0 0 22px;}\n" +
    ".answers{padding-left:1.4em;margin:6px 0 10px;}\n" +
    ".answers li{margin:0 0 10px;}\n" +
    ".answers .q{font-weight:600;margin:0;}\n" +
    ".answers .a{margin:0;}\n" +
    ".hint{color:#7a6c5c;font-size:14px;margin:4px 0;}\n" +
    "footer{margin-top:40px;padding-top:14px;border-top:1px solid #d8cfbe;" +
    "color:#8a7c6b;font-size:13px;}\n" +
    "ol.tags,ul.sources{padding-left:1.4em;}\n" +
    "</style>\n</head>\n<body>\n<main>\n<h1>" +
    escapeHtml(model.title) +
    "</h1>\n<ul class=\"meta\">" +
    meta.join("") +
    "</ul>\n" +
    sections.join("\n") +
    "\n<footer>由开卷在本机生成，可离线打开；不包含书籍正文全文，不含任何网络请求。</footer>\n" +
    "</main>\n</body>\n</html>\n"
  );
}

// 文件名去掉系统不允许的字符，并限制长度；保留书名便于在文件夹里辨认。
export function notesFileName(model, extension = "html") {
  const ext = String(extension || "html").replace(/[^a-z0-9]/gi, "") || "html";
  const date = new Date(int(model.exportedAt));
  const pad = (value) => String(value).padStart(2, "0");
  const stamp =
    date.getFullYear() + "-" + pad(date.getMonth() + 1) + "-" + pad(date.getDate());
  const raw =
    model.scope === "notebook"
      ? "开卷笔记本-" + (model.notebook?.title || "未命名")
      : "开卷笔记-" + (model.book?.title || "未命名");
  const safe = raw
    .replace(/[\\/:*?"<>|\r\n\t]/g, "-")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 60);
  return safe + "-" + stamp + "." + ext;
}

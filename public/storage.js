// 本机存储与数据完整性的纯逻辑：异常只按真实原因分支，不把所有失败都说成
// 「无法保存到浏览器」；完整性检查只统计，不改写、不删除任何记录。
import { SCHEMA } from "./migrate.js";
import { normalizeCopy, normalizeNotebook } from "./notebook.js";

const text = (value) => String(value ?? "").trim();

export function describeFailure(error, fallbackTitle = "操作未完成") {
  const name = text(error?.name);
  const message = text(error?.message);
  if (
    name === "QuotaExceededError" ||
    /quota/i.test(name) ||
    error?.code === 22 ||
    /quota/i.test(message)
  )
    return {
      code: "quota",
      title: "本机存储空间不足",
      detail:
        "浏览器没有足够的空间保存这次改动。你输入的内容仍在，可清理空间或减少记录后重试。",
      retry: true,
    };
  if (name === "AbortError" || /abort/i.test(name) || message === "存储失败")
    return {
      code: "aborted",
      title: "保存被中断",
      detail:
        "这次写入的事务被中止，没有留下半套数据。你输入的内容仍在，可以重试。",
      retry: true,
    };
  if (name === "VersionError" || /version/i.test(message))
    return {
      code: "version",
      title: "本机数据版本不兼容",
      detail:
        "本机的阅读数据库来自更新版本的开卷。为避免覆盖或降级损坏，当前版本不会打开或改写它；请使用更新版本的开卷，或先备份浏览器数据。",
      retry: false,
    };
  if (
    ["DataError", "DataCloneError", "InvalidStateError", "UnknownError", "ConstraintError"].includes(
      name,
    ) ||
    /corrupt|损坏|无法读取/i.test(message)
  )
    return {
      code: "corrupt",
      title: "本机数据格式异常",
      detail:
        "这次操作读到的记录格式不正确。开卷没有删除或覆盖原始数据；可以先导出阅读数据留存，再重试。",
      retry: true,
    };
  return {
    code: "unknown",
    title: fallbackTitle,
    detail: message
      ? "原因：" + message + "。本次操作没有完成，原有数据没有被删除或覆盖。"
      : "本次操作没有完成，原有数据没有被删除或覆盖。可以重试，或先导出阅读数据留存。",
    retry: true,
  };
}

// 打开时的完整性盘点：只识别明显不完整的记录、孤立记录与更新版本的数据。
export function inspectSnapshot({
  books = [],
  marks = [],
  notebooks = [],
  copies = [],
  schema = SCHEMA,
} = {}) {
  const bookIds = new Set(books.map((book) => book?.id).filter(Boolean));
  const notebookIds = new Set(
    notebooks.map((notebook) => notebook?.id).filter(Boolean),
  );
  const badBooks = books.filter(
    (book) =>
      !book ||
      typeof book !== "object" ||
      !book.id ||
      (typeof book.title !== "string" && !book.removed),
  );
  const badMarks = marks.filter(
    (mark) =>
      !mark ||
      typeof mark !== "object" ||
      !mark.id ||
      !mark.book ||
      !Number.isFinite(mark.start) ||
      !Number.isFinite(mark.end) ||
      mark.end <= mark.start,
  );
  const badNotebooks = notebooks.filter((item) => !normalizeNotebook(item));
  const badCopies = copies.filter((item) => !normalizeCopy(item));
  const orphanMarks = marks.filter(
    (mark) => mark?.book && !bookIds.has(mark.book),
  );
  const orphanCopies = copies.filter(
    (copy) => copy?.notebook && !notebookIds.has(copy.notebook),
  );
  const futureBooks = books.filter(
    (book) => Number(book?.schema ?? 1) > schema,
  );
  const total =
    badBooks.length +
    badMarks.length +
    badNotebooks.length +
    badCopies.length +
    orphanMarks.length +
    orphanCopies.length +
    futureBooks.length;
  return {
    total,
    badBooks,
    badMarks,
    badNotebooks,
    badCopies,
    orphanMarks,
    orphanCopies,
    futureBooks,
  };
}

// 给界面用的短句；没有问题时返回空串，避免启动时弹出无关提示。
export function integritySummary(issues) {
  if (!issues?.total) return "";
  const parts = [];
  if (issues.badBooks.length)
    parts.push("无法识别的书籍 " + issues.badBooks.length + " 本");
  if (issues.badMarks.length)
    parts.push("无法识别的勾画 " + issues.badMarks.length + " 条");
  if (issues.badNotebooks.length)
    parts.push("无法识别的笔记本 " + issues.badNotebooks.length + " 本");
  if (issues.badCopies.length)
    parts.push("无法识别的摘录 " + issues.badCopies.length + " 条");
  if (issues.orphanMarks.length)
    parts.push("找不到所属书籍的勾画 " + issues.orphanMarks.length + " 条");
  if (issues.orphanCopies.length)
    parts.push("找不到所属笔记本的摘录 " + issues.orphanCopies.length + " 条");
  if (issues.futureBooks.length)
    parts.push("由更新版本保存的书籍 " + issues.futureBooks.length + " 本");
  return parts.join(" · ");
}

// v1 → v2 旧记录迁移计划。只计算要写什么，不直接写库；
// 执行时由单个事务提交，失败即回退，旧记录在核对通过前不清理。

import { capture, capturePoint } from "./locator.js";
import { normalizeLetter } from "./letter.js";

export const SCHEMA = 2;

// 删除已并入钢笔的旧荧光批注时，在同一次擦除里清空来源文字的墓碑字段。
// 迁移前自动备份仍保留完整原文，日常导出与后续迁移依据墓碑不再复活它。
export function tombstoneSource(pen, now = Date.now()) {
  if (!pen?.migratedFrom) return null;
  return { note: "", noteRemovedAt: now };
}

function stableTagId(bookId, index, start, name) {
  return ["tag", bookId.slice(0, 12), index, start, name].join(":");
}

export function planBook(book, entries = [], text = "", { now = Date.now() } = {}) {
  if ((book.schema ?? 1) >= SCHEMA) return null;
  const notes = entries.filter((entry) => entry.kind !== "answer");
  const tags = (Array.isArray(book.tags) ? book.tags : []).map(
    (tag, index) => {
      const name = String(tag.name ?? "").trim().slice(0, 4) || "书签";
      const start = Number.isFinite(tag.start)
        ? Math.max(0, Math.floor(tag.start))
        : 0;
      const point = text
        ? capturePoint(text, start)
        : { start, end: start, quote: "", before: "", after: "" };
      const created = Number.isFinite(tag.created)
        ? tag.created
        : (book.created ?? now);
      return {
        ...point,
        id: tag.id || stableTagId(book.id, index, start, name),
        name,
        color: Number.isInteger(tag.color)
          ? Math.max(0, Math.min(4, tag.color))
          : index % 5,
        created,
        usedAt: Number.isFinite(tag.usedAt) ? tag.usedAt : created,
      };
    },
  );
  const writes = [];
  const byId = new Set(entries.map((entry) => entry.id));
  let migrated = 0;
  let already = 0;
  for (const entry of notes) {
    if (entry.tool !== "marker") continue;
    const note = String(entry.note ?? "").trim();
    if (!note) continue;
    // 墓碑：用户已删除并入钢笔的那条批注，后续迁移不得再把它恢复。
    if (entry.noteRemovedAt || entry.noteMigratedAt || entry.migratedTo) {
      already++;
      continue;
    }
    const id = "pen:" + entry.id;
    if (byId.has(id)) {
      already++;
      continue;
    }
    const pen = notes.find(
      (item) =>
        item.tool === "pen" &&
        item.start < entry.end &&
        item.end > entry.start,
    );
    const anchor = text
      ? capture(text, entry.start, entry.end)
      : {
          start: entry.start,
          end: entry.end,
          quote: "",
          before: "",
          after: "",
        };
    writes.push({
      ...anchor,
      id,
      kind: "pen-migration",
      book: entry.book,
      tool: "pen",
      color: Number.isInteger(pen?.color)
        ? pen.color
        : Number.isInteger(entry.color)
          ? entry.color
          : 0,
      note,
      created: Number.isFinite(entry.created) ? entry.created : now,
      migratedFrom: entry.id,
    });
    // 旧荧光记录保留高亮与文字，只补迁移标记；绝不覆盖同段已有钢笔批注。
    writes.push({ ...entry, noteMigratedAt: now, migratedTo: id });
    migrated++;
  }
  const position = Number.isFinite(book.position)
    ? Math.max(0, Math.floor(book.position))
    : 0;
  return {
    book: {
      ...book,
      position,
      positionQuote:
        book.positionQuote || (text ? text.slice(position, position + 40) : ""),
      tags,
      bookmark: book.bookmark ?? null,
      // 信笺与外观一样按同一套 v1→v2 迁移归一化，越界目录收回到默认值。
      letter: normalizeLetter(book.letter),
      schema: SCHEMA,
      migratedAt: now,
    },
    writes,
    stats: { tags: tags.length, notes: migrated, already },
  };
}

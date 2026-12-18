// Books and their annotations have independent records so a stale view cannot
// overwrite another page's annotations when it saves reading progress.
import { createExport } from "./backup.js";
import { SCHEMA, planBook, tombstoneSource } from "./migrate.js";
const ready = new Promise((resolve, reject) => {
  const open = indexedDB.open("kaijuan", 3);
  open.onupgradeneeded = (event) => {
    const db = open.result;
    if (event.oldVersion < 1) {
      db.createObjectStore("shelf", { keyPath: "id" });
      db.createObjectStore("texts");
      db.createObjectStore("marks", { keyPath: "id" }).createIndex(
        "book",
        "book",
      );
    }
    // v2 只新增迁移前的自动备份仓，既有仓名与键不变。
    if (event.oldVersion < 2)
      db.createObjectStore("backups", { keyPath: "id" });
    // v3 新增跨书笔记本与独立条目；书籍、勾画与备份仓原样保留。
    if (event.oldVersion < 3) {
      db.createObjectStore("notebooks", { keyPath: "id" });
      const copies = db.createObjectStore("copies", { keyPath: "id" });
      copies.createIndex("notebook", "notebook");
      copies.createIndex("book", "book");
    }
  };
  open.onsuccess = () => resolve(open.result);
  open.onerror = () => reject(open.error);
});
// 打开本身可能因版本过新或浏览器拒绝而失败；启动流程需要单独接住，避免误报保存失败。
export const opened = ready;
async function transaction(names, mode, work) {
  const db = await ready;
  return new Promise((resolve, reject) => {
    const tx = db.transaction(names, mode);
    let result;
    try {
      result = work(...names.map((name) => tx.objectStore(name)));
    } catch (error) {
      // 同步写入异常必须中止事务，避免已排队的写入单独提交。
      try {
        tx.abort();
      } catch {}
      reject(error);
      return;
    }
    tx.oncomplete = () => resolve(result?.result);
    tx.onabort = () => reject(tx.error || Error("存储失败"));
  });
}
export const books = () =>
  transaction(["shelf"], "readonly", (s) => s.getAll());
export const textFor = (id) =>
  transaction(["texts"], "readonly", (s) => s.get(id));
export const annotations = (id) =>
  transaction(["marks"], "readonly", (s) => s.index("book").getAll(id));
export const addBook = ({
  id,
  title,
  cover,
  text,
  chapters = [],
  created = Date.now(),
}) =>
  transaction(["shelf", "texts"], "readwrite", (s, t) => {
    // The text key enforces uniqueness. Reimport can reuse a removed book's location.
    t.add(text, id);
    const request = s.get(id);
    request.onsuccess = () => {
      // 重导同一文件时保留彩签、返回书签、进度与迁移状态，只补正文本地标记。
      const {
        removed,
        pendingText,
        position = 0,
        tags = [],
        ...kept
      } = request.result || {};
      s.put({
        ...kept,
        id,
        title,
        cover,
        created,
        position,
        tags,
        // 章节随正文一起写入；重导同一文件时按新解析结果覆盖旧目录。
        chapters: Array.isArray(chapters) ? chapters : [],
        textLength: text.length,
        schema: SCHEMA,
      });
    };
  });
export const removeBook = (id, clearData, sample) =>
  transaction(["shelf", "texts", "marks"], "readwrite", (s, t, m) => {
    const request = s.get(id);
    request.onsuccess = () => {
      const item = request.result;
      if (!item || item.removed) return;
      t.delete(id);
      if (!clearData) {
        s.put({ ...item, removed: true });
        return;
      }
      // Remember dismissed samples so startup won't recreate them.
      if (sample) s.put({ id, removed: true });
      else s.delete(id);
      const cursor = m.index("book").openCursor(id);
      cursor.onsuccess = () => {
        if (!cursor.result) return;
        cursor.result.delete();
        cursor.result.continue();
      };
    };
  });
export const changeBook = (id, fields) =>
  transaction(["shelf"], "readwrite", (s) => {
    const request = s.get(id);
    request.onsuccess = () => {
      if (!request.result || request.result.removed)
        return s.transaction.abort();
      s.put({ ...request.result, ...fields });
    };
  });
// Both marks and AI answers have their own IDs. Erasing a mark leaves its answers intact.
export const addEntry = (m) =>
  transaction(["shelf", "marks"], "readwrite", (s, marks) => {
    const request = s.get(m.book);
    request.onsuccess = () => {
      if (!request.result || request.result.removed)
        return s.transaction.abort();
      marks.add(m);
    };
  });
export const editMark = (id, note) =>
  transaction(["marks"], "readwrite", (s) => {
    const request = s.get(id);
    request.onsuccess = () => {
      if (request.result) s.put({ ...request.result, note });
    };
  });
export const eraseEntry = (id) =>
  transaction(["marks"], "readwrite", (s) => {
    const request = s.get(id);
    request.onsuccess = () => {
      const entry = request.result;
      const patch = tombstoneSource(entry);
      if (patch) {
        // 删除已并入钢笔的旧荧光批注时，同事务清空来源文字并留下墓碑，
        // 日常导出与后续迁移都不能再把它恢复。
        const source = s.get(entry.migratedFrom);
        source.onsuccess = () => {
          if (source.result) s.put({ ...source.result, ...patch });
          s.delete(id);
          s.transaction.commit();
        };
        return;
      }
      s.delete(id);
      // Queue commit now, even if the reader reloads immediately after confirmation.
      s.transaction.commit();
    };
  });
// 字位校正只改定位字段，不动笔记、回答与所属书籍。
export const moveEntry = (id, fields) =>
  transaction(["marks"], "readwrite", (s) => {
    const request = s.get(id);
    request.onsuccess = () => {
      if (request.result) s.put({ ...request.result, ...fields });
    };
  });
// 跨书笔记本与条目分开存放：改名、换封面只改本子；条目副本不改动原书记录。
export const notebooks = () =>
  transaction(["notebooks"], "readonly", (s) => s.getAll());
export const allCopies = () =>
  transaction(["copies"], "readonly", (s) => s.getAll());
export const copiesFor = (id) =>
  transaction(["copies"], "readonly", (s) =>
    s.index("notebook").getAll(id),
  );
export const copiesForBook = (id) =>
  transaction(["copies"], "readonly", (s) => s.index("book").getAll(id));
export const addNotebook = (item) =>
  transaction(["notebooks"], "readwrite", (s) => s.put(item));
export const changeNotebook = (id, fields) =>
  transaction(["notebooks"], "readwrite", (s) => {
    const request = s.get(id);
    request.onsuccess = () => {
      if (request.result) s.put({ ...request.result, ...fields });
    };
  });
export const addCopy = (item) =>
  transaction(["notebooks", "copies"], "readwrite", (s, c) => {
    const request = s.get(item.notebook);
    request.onsuccess = () => {
      // 笔记本不存在时整笔回退，避免出现没有归属的条目。
      if (!request.result) return s.transaction.abort();
      c.add(item);
    };
  });
export const editCopy = (id, fields) =>
  transaction(["copies"], "readwrite", (s) => {
    const request = s.get(id);
    request.onsuccess = () => {
      if (request.result) s.put({ ...request.result, ...fields });
    };
  });
export const eraseCopy = (id) =>
  transaction(["copies"], "readwrite", (s) => s.delete(id));
// 删除整本笔记本：本子与其中全部摘录副本、想法在同一事务里删除；
// 书籍、勾画、AI 回答与其他笔记本不参与该事务，因此不受影响。
export const removeNotebook = (id) =>
  transaction(["notebooks", "copies"], "readwrite", (s, c) => {
    s.delete(id);
    const cursor = c.index("notebook").openCursor(id);
    cursor.onsuccess = () => {
      if (!cursor.result) return;
      cursor.result.delete();
      cursor.result.continue();
    };
  });
export async function snapshot() {
  const db = await ready;
  return new Promise((resolve, reject) => {
    const tx = db.transaction(
      ["shelf", "marks", "texts", "notebooks", "copies"],
      "readonly",
    );
    const shelf = tx.objectStore("shelf").getAll();
    const marks = tx.objectStore("marks").getAll();
    const texts = tx.objectStore("texts").getAllKeys();
    const notebooks = tx.objectStore("notebooks").getAll();
    const copies = tx.objectStore("copies").getAll();
    tx.oncomplete = () =>
      resolve({
        books: shelf.result,
        marks: marks.result,
        textIds: texts.result,
        notebooks: notebooks.result,
        copies: copies.result,
      });
    tx.onabort = () => reject(tx.error || Error("读取失败"));
  });
}
export const saveBackup = (record) =>
  transaction(["backups"], "readwrite", (s) => {
    s.put(record);
  });
// 恢复只在一个事务内补缺失书目、记录、笔记本与条目；任一步失败即整体回退，不产生半套数据。
export const applyImport = ({
  books = [],
  records = [],
  notebooks = [],
  copies = [],
} = {}) =>
  transaction(["shelf", "marks", "notebooks", "copies"], "readwrite",
    (s, m, n, c) => {
      for (const book of books) s.put(book);
      for (const record of records) m.put(record);
      for (const notebook of notebooks) n.put(notebook);
      for (const copy of copies) c.put(copy);
    });
// 按书迁移：先写迁移前备份，再在单个事务里提交该书的全部改动。
export async function migrate({ now = Date.now() } = {}) {
  const summary = { books: 0, tags: 0, notes: 0, failed: [] };
  for (const item of await books()) {
    if ((item.schema ?? 1) >= SCHEMA) continue;
    try {
      const entries = await annotations(item.id);
      const text = item.removed ? "" : (await textFor(item.id)) || "";
      const plan = planBook(item, entries, text, { now });
      if (!plan) continue;
      await saveBackup({
        id: "pre-migration:" + item.id,
        kind: "pre-migration",
        createdAt: now,
        payload: createExport(
          { books: [item], marks: entries },
          { now, includeRemoved: true },
        ),
      });
      await transaction(["shelf", "marks"], "readwrite", (s, m) => {
        s.put(plan.book);
        for (const write of plan.writes) m.put(write);
      });
      summary.books++;
      summary.tags += plan.stats.tags;
      summary.notes += plan.stats.notes;
    } catch (error) {
      summary.failed.push({
        id: item.id,
        title: item.title,
        message: error?.message || "迁移失败",
      });
    }
  }
  return summary;
}

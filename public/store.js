// Books and their annotations have independent records so a stale view cannot
// overwrite another page's annotations when it saves reading progress.
const ready = new Promise((resolve, reject) => {
  const open = indexedDB.open("kaijuan", 1);
  open.onupgradeneeded = () => {
    const db = open.result;
    db.createObjectStore("shelf", { keyPath: "id" });
    db.createObjectStore("texts");
    db.createObjectStore("marks", { keyPath: "id" }).createIndex(
      "book",
      "book",
    );
  };
  open.onsuccess = () => resolve(open.result);
  open.onerror = () => reject(open.error);
});
async function transaction(names, mode, work) {
  const db = await ready;
  return new Promise((resolve, reject) => {
    const tx = db.transaction(names, mode);
    const result = work(...names.map((name) => tx.objectStore(name)));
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
export const addBook = ({ id, title, cover, text, created = Date.now() }) =>
  transaction(["shelf", "texts"], "readwrite", (s, t) => {
    // The text key enforces uniqueness. Reimport can reuse a removed book's location.
    t.add(text, id);
    const request = s.get(id);
    request.onsuccess = () => {
      const { position = 0, tags = [] } = request.result || {};
      s.put({ id, title, cover, created, position, tags });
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
  transaction(["marks"], "readwrite", (s) => s.delete(id));

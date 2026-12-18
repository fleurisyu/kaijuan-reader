// I01 导入边界集中在此，界面与单测共用同一组数字，避免文案与校验漂移。
// EPUB 同时按书脊顺序与目录条目（nav / NCX）记录章节标题与起始字位，
// 交给 chapters.js 拼接正文，使目录跳转与正文逐字对齐。
import { chaptersFromText, epubContent, normalizeText } from "./chapters.js";
export const LIMITS = Object.freeze({
  file: 32 * 1024 * 1024, // 单本上限严格 32 MiB
  entries: 12000, // EPUB 目录项数
  entry: 8 * 1024 * 1024, // EPUB 单项解压后
  text: 32 * 1024 * 1024, // EPUB 正文累计
});
const crcTable = Array.from({ length: 256 }, (_, value) => {
  for (let i = 0; i < 8; i++)
    value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
  return value;
});
export function decodeText(buffer) {
  const head = new Uint8Array(buffer, 0, Math.min(2, buffer.byteLength));
  if (head[0] === 255 && head[1] === 254)
    return new TextDecoder("utf-16le").decode(buffer);
  if (head[0] === 254 && head[1] === 255)
    return new TextDecoder("utf-16be").decode(buffer);
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(buffer);
  } catch {
    return new TextDecoder("gb18030", { fatal: true }).decode(buffer);
  }
}
// EPUB 的项数、单项与累计三项上限；返回空串表示在范围内。
export function epubBudget({ count, size = 0, total = 0 }) {
  if (count > LIMITS.entries) return "此书资源数量超过导入上限。";
  if (size > LIMITS.entry) return "单项章节超过导入上限。";
  if (total + size > LIMITS.text) return "正文累计超过导入上限。";
  return "";
}
export async function parseBook(file) {
  if (!/\.(epub|txt)$/i.test(file.name))
    throw Error("请选择 EPUB 或 TXT 文件。");
  if (!file.size) throw Error("这个文件是空的。");
  if (file.size > LIMITS.file)
    throw Error(
      "文件超过 32 MiB 上限（" + (file.size / 1024 / 1024).toFixed(1) + " MiB）。",
    );
  const bytes = await file.arrayBuffer();
  const hash = await crypto.subtle.digest("SHA-256", bytes);
  const id = Array.from(new Uint8Array(hash), (n) =>
    n.toString(16).padStart(2, "0"),
  ).join("");
  let data;
  try {
    data = /\.epub$/i.test(file.name)
      ? await readEpub(bytes)
      : { text: decodeText(bytes) };
  } catch (e) {
    throw Error(
      /[\u4e00-\u9fff]/.test(e.message)
        ? e.message
        : "无法解析，请检查文件是否完整及编码是否正确。",
    );
  }
  const text = normalizeText(data.text);
  if (!text || text.includes("\0"))
    throw Error("未找到有效正文。请使用文字版电子书。");
  const chapters =
    Array.isArray(data.chapters) && data.chapters.length
      ? data.chapters
      : chaptersFromText(text);
  return {
    id,
    title: (data.title || file.name.replace(/\.[^.]+$/, "") || "未命名").slice(
      0,
      120,
    ),
    text,
    chapters,
  };
}
async function readEpub(buffer) {
  const dv = new DataView(buffer),
    bytes = new Uint8Array(buffer),
    decoder = new TextDecoder(),
    entries = new Map();
  if (bytes.length > LIMITS.file) throw Error("文件超过 32 MiB 上限。");
  let tail = bytes.length - 22;
  for (; tail >= Math.max(0, bytes.length - 65557); tail--) {
    if (dv.getUint32(tail, true) === 0x06054b50) break;
  }
  if (tail < 0 || dv.getUint32(tail, true) !== 0x06054b50)
    throw Error("电子书容器损坏。");
  let pos = dv.getUint32(tail + 16, true);
  const count = dv.getUint16(tail + 10, true);
  // 0xFFFF 表示目录项数溢出到 ZIP64，按超限处理。
  const countError =
    count === 0xffff ? "此书资源数量超过导入上限。" : epubBudget({ count });
  if (countError) throw Error(countError);
  for (let i = 0; i < count; i++) {
    if (dv.getUint32(pos, true) !== 0x02014b50)
      throw Error("无法读取电子书目录。");
    const nl = dv.getUint16(pos + 28, true),
      ex = dv.getUint16(pos + 30, true),
      cm = dv.getUint16(pos + 32, true);
    entries.set(decoder.decode(bytes.slice(pos + 46, pos + 46 + nl)), {
      off: dv.getUint32(pos + 42, true),
      size: dv.getUint32(pos + 20, true),
      len: dv.getUint32(pos + 24, true),
      crc: dv.getUint32(pos + 16, true),
      method: dv.getUint16(pos + 10, true),
      flag: dv.getUint16(pos + 8, true),
    });
    pos += 46 + nl + ex + cm;
  }
  let total = 0;
  async function read(path) {
    const e = entries.get(path);
    if (!e) throw Error("缺少电子书章节文件。");
    if (e.flag & 1) throw Error("这本书含加密章节。");
    const budgetError = epubBudget({ size: e.len, total });
    if (budgetError) throw Error(budgetError);
    const start =
      e.off +
      30 +
      dv.getUint16(e.off + 26, true) +
      dv.getUint16(e.off + 28, true);
    if (start + e.size > bytes.length) throw Error("章节数据损坏。");
    let data = bytes.subarray(start, start + e.size);
    if (e.method === 8) {
      const stream = new Blob([data])
          .stream()
          .pipeThrough(new DecompressionStream("deflate-raw"))
          .getReader(),
        chunks = [];
      let n = 0;
      while (true) {
        const r = await stream.read();
        if (r.done) break;
        n += r.value.length;
        if (n > e.len) {
          await stream.cancel();
          throw Error("章节大小异常。");
        }
        chunks.push(r.value);
      }
      data = new Uint8Array(await new Blob(chunks).arrayBuffer());
    } else if (e.method !== 0) throw Error("当前不支持这种压缩方式。");
    if (data.length !== e.len) throw Error("章节长度异常。");
    let crc = -1;
    for (const byte of data) crc = crcTable[(crc ^ byte) & 255] ^ (crc >>> 8);
    if (~crc >>> 0 !== e.crc) throw Error("章节校验失败，文件可能已损坏。");
    total += data.length;
    return decoder.decode(data);
  }
  const xml = (s) => {
    const d = new DOMParser().parseFromString(s, "application/xml");
    if (d.querySelector("parsererror")) throw Error("书内 XML 格式有误。");
    return d;
  };
  const encrypted = new Set();
  if (entries.has("META-INF/encryption.xml")) {
    const manifest = xml(await read("META-INF/encryption.xml"));
    for (const ref of manifest.getElementsByTagNameNS("*", "CipherReference"))
      encrypted.add(decodeURIComponent(ref.getAttribute("URI") || ""));
  }
  const opf = xml(await read("META-INF/container.xml"))
    .getElementsByTagNameNS("*", "rootfile")[0]
    ?.getAttribute("full-path");
  if (!opf) throw Error("没有找到 EPUB 的书目。");
  const doc = xml(await read(opf)),
    byId = new Map(
      [...doc.getElementsByTagNameNS("*", "item")].map((n) => [
        n.getAttribute("id"),
        n,
      ]),
    );
  // 目录条目：EPUB3 取 properties="nav" 的导航文件，EPUB2 取 NCX；
  // 条目只用于给书脊上的每一页配标题，正文顺序始终以书脊为准。
  const tocTitles = new Map();
  const base = new URL(opf, "https://local.invalid/");
  const items = [...doc.getElementsByTagNameNS("*", "item")];
  const navItem = items.find((n) =>
    (n.getAttribute("properties") || "").split(/\s+/).includes("nav"),
  );
  const ncxItem = items.find(
    (n) => n.getAttribute("media-type") === "application/x-dtbncx+xml",
  );
  const tocItem = navItem || ncxItem;
  if (tocItem) {
    try {
      const url = new URL(tocItem.getAttribute("href") || "", base);
      if (url.origin === "https://local.invalid") {
        const path = decodeURIComponent(url.pathname.slice(1));
        if (entries.has(path)) {
          const markup = await read(path);
          const parsed = new DOMParser().parseFromString(markup, "application/xml");
          const toc = parsed.querySelector("parsererror")
            ? new DOMParser().parseFromString(markup, "text/html")
            : parsed;
          const base2 = new URL(path, "https://local.invalid/");
          const link = (title, href) => {
            const name = String(title ?? "").replace(/\s+/g, " ").trim().slice(0, 60);
            if (!name || !href || href.startsWith("#")) return;
            let target;
            try {
              target = new URL(href, base2);
            } catch {
              return;
            }
            if (target.origin !== "https://local.invalid") return;
            const file = decodeURIComponent(target.pathname.slice(1));
            if (!tocTitles.has(file)) tocTitles.set(file, name);
          };
          for (const a of toc.querySelectorAll("a[href]"))
            link(a.textContent, a.getAttribute("href"));
          for (const point of toc.querySelectorAll("navpoint, navPoint")) {
            const label = point.querySelector("navlabel, navLabel");
            const content = point.querySelector("content");
            if (content) link(label?.textContent, content.getAttribute("src"));
          }
        }
      }
    } catch {
      // 目录文件损坏不影响正文导入；章节标题会退回页内标题或篇幅分段。
    }
  }
  const pages = [];
  for (const ref of doc.getElementsByTagNameNS("*", "itemref")) {
    const it = byId.get(ref.getAttribute("idref"));
    if (!it) throw Error("目录指向了缺失的章节。");
    if (
      !["application/xhtml+xml", "text/html"].includes(
        it.getAttribute("media-type"),
      )
    )
      continue;
    const url = new URL(it.getAttribute("href"), base);
    if (url.origin !== "https://local.invalid") continue;
    const filename = decodeURIComponent(url.pathname.slice(1));
    if (encrypted.has(filename)) throw Error("暂不支持带 DRM 的加密章节。");
    const markup = await read(filename);
    const template = document.createElement("template");
    template.innerHTML = markup;
    const body = template.content;
    const heading = (body.querySelector("h1,h2,h3,h4")?.textContent || "")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 60);
    for (const n of body.querySelectorAll(
      "script,style,svg,head,title,iframe,noscript",
    ))
      n.remove();
    for (const n of body.querySelectorAll(
      "p,div,h1,h2,h3,h4,h5,h6,li,br,tr,blockquote",
    ))
      n.after(document.createTextNode("\n"));
    pages.push({ title: tocTitles.get(filename) || heading, text: body.textContent });
  }
  const content = epubContent(pages);
  return {
    title: doc.getElementsByTagNameNS("*", "title")[0]?.textContent.trim(),
    text: content.text,
    chapters: content.chapters,
  };
}

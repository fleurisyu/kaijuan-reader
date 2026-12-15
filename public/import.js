const crcTable = Array.from({ length: 256 }, (_, value) => {
  for (let i = 0; i < 8; i++)
    value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
  return value;
});
function decodeText(buffer) {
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
export async function parseBook(file) {
  if (!/\.(epub|txt)$/i.test(file.name))
    throw Error("请选择 EPUB 或 TXT 文件。");
  if (!file.size || file.size > 32 * 1024 * 1024)
    throw Error("请选择非空且不超过 32 MB 的文件。");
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
  const text = data.text
    .replace(/\r\n?/g, "\n")
    .replace(/[ \t]*\n[ \t]*/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  if (!text || text.includes("\0"))
    throw Error("未找到有效正文。请使用文字版电子书。");
  return {
    id,
    title: (data.title || file.name.replace(/\.[^.]+$/, "") || "未命名").slice(
      0,
      120,
    ),
    text,
  };
}
async function readEpub(buffer) {
  const dv = new DataView(buffer),
    bytes = new Uint8Array(buffer),
    decoder = new TextDecoder(),
    entries = new Map();
  let tail = bytes.length - 22;
  for (; tail >= Math.max(0, bytes.length - 65557); tail--) {
    if (dv.getUint32(tail, true) === 0x06054b50) break;
  }
  if (tail < 0 || dv.getUint32(tail, true) !== 0x06054b50)
    throw Error("电子书容器损坏。");
  let pos = dv.getUint32(tail + 16, true);
  const count = dv.getUint16(tail + 10, true);
  if (count > 12000) throw Error("此书资源数量超过导入上限。");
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
    if (total + e.len > 32e6 || e.len > 8e6) throw Error("正文超过导入上限。");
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
    const url = new URL(
      it.getAttribute("href"),
      new URL(opf, "https://local.invalid/"),
    );
    if (url.origin !== "https://local.invalid") continue;
    const filename = decodeURIComponent(url.pathname.slice(1));
    if (encrypted.has(filename)) throw Error("暂不支持带 DRM 的加密章节。");
    const markup = await read(filename);
    const template = document.createElement("template");
    template.innerHTML = markup;
    const body = template.content;
    for (const n of body.querySelectorAll(
      "script,style,svg,head,title,iframe,noscript",
    ))
      n.remove();
    for (const n of body.querySelectorAll(
      "p,div,h1,h2,h3,h4,h5,h6,li,br,tr,blockquote",
    ))
      n.after(document.createTextNode("\n"));
    pages.push(body.textContent.trim());
  }
  return {
    title: doc.getElementsByTagNameNS("*", "title")[0]?.textContent.trim(),
    text: pages.join("\n\n"),
  };
}

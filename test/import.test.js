import { test } from "node:test";
import assert from "node:assert/strict";
import { LIMITS, decodeText, epubBudget, parseBook } from "../public/import.js";

const txt = (bytes, name) => new File([bytes], name);

test("TXT 同时支持 UTF-8、BOM UTF-16 与 GB18030", async () => {
  const source = "第一章 雨夜";
  const utf8 = await parseBook(txt(Buffer.from(source, "utf8"), "utf8.txt"));
  assert.equal(utf8.text, source);

  const le = await parseBook(
    txt(
      Buffer.concat([
        Buffer.from([0xff, 0xfe]),
        Buffer.from(source, "utf16le"),
      ]),
      "utf16.txt",
    ),
  );
  assert.equal(le.text, source);

  const be = Buffer.from(source, "utf16le");
  for (let i = 0; i < be.length; i += 2) {
    const first = be[i];
    be[i] = be[i + 1];
    be[i + 1] = first;
  }
  const big = await parseBook(
    txt(Buffer.concat([Buffer.from([0xfe, 0xff]), be]), "utf16be.txt"),
  );
  assert.equal(big.text, source);

  // GBK/GB18030 的「第一章 雨夜」
  const gb = Buffer.from([
    0xb5, 0xda, 0xd2, 0xbb, 0xd5, 0xc2, 0x20, 0xd3, 0xea, 0xd2, 0xb9,
  ]);
  const gbBook = await parseBook(txt(gb, "gb18030.txt"));
  assert.equal(gbBook.text, source);
  assert.equal(decodeText(gb.buffer.slice(gb.byteOffset, gb.byteOffset + gb.length)), source);
});

test("单本上限严格按 32 MiB 判定，超出即拒绝且不读正文", async () => {
  await assert.rejects(
    parseBook(txt(new Uint8Array(LIMITS.file + 1), "超限.txt")),
    /32 MiB/,
  );
  const exact = await parseBook(
    txt(Buffer.alloc(LIMITS.file, 0x61), "刚好.txt"),
  );
  assert.equal(exact.text.length, LIMITS.file);
  await assert.rejects(parseBook(txt([], "空.txt")), /空的/);
  await assert.rejects(parseBook(txt(["x"], "书.pdf")), /EPUB 或 TXT/);
});

test("EPUB 项数 12,000、单项 8 MiB 与累计 32 MiB 的边界", () => {
  assert.equal(epubBudget({ count: LIMITS.entries }), "");
  assert.match(epubBudget({ count: LIMITS.entries + 1 }), /资源数量/);
  assert.equal(epubBudget({ size: LIMITS.entry }), "");
  assert.match(epubBudget({ size: LIMITS.entry + 1 }), /单项章节/);
  const room = LIMITS.text - LIMITS.entry;
  assert.equal(epubBudget({ size: LIMITS.entry, total: room }), "");
  assert.match(epubBudget({ size: LIMITS.entry, total: room + 1 }), /累计/);
});

test("同名不同内容独立入库，改名后同一内容仍回到原书", async () => {
  const first = await parseBook(txt(["甲书正文"], "同名.txt"));
  const second = await parseBook(txt(["乙书正文"], "同名.txt"));
  assert.equal(first.title, second.title);
  assert.notEqual(first.id, second.id);

  const renamed = await parseBook(txt(["甲书正文"], "改过的名字.txt"));
  assert.equal(renamed.id, first.id);
  assert.equal(renamed.title, "改过的名字");
});

test("正文含空字符时按无效正文拒绝，不产生空书", async () => {
  await assert.rejects(parseBook(txt(["有效\0无效"], "夹空.txt")), /有效正文/);
});

import { test } from "node:test";
import assert from "node:assert/strict";
import { parseBook } from "../public/import.js";
import { explain } from "../server.js";
import { segments, translate } from "../translate.js";

test("本机翻译仅支持中英互译，拒绝空白、超长及未知方向", () => {
  for (const quote of ["   ", null, "a".repeat(8193)]) {
    assert.throws(() => translate({ quote, direction: "en-zh" }), /字符/);
  }
  assert.throws(
    () => translate({ quote: "例句", direction: "zh-fr" }),
    /英译中/,
  );
});

test("按句拆分英中文本，长句截断不丢字也不拆开代理对", () => {
  assert.deepEqual(segments("I read. She writes.", "en-zh"), [
    "I read.",
    "She writes.",
  ]);
  assert.deepEqual(segments("春去。秋来！", "zh-en"), ["春去。", "秋来！"]);
  const original = "句".repeat(239) + "𠮷" + "字".repeat(424);
  const pieces = segments(original, "zh-en");
  assert.equal(pieces.join(""), original);
  assert.ok(
    pieces.every((piece) => piece.length <= 240 && piece.isWellFormed()),
  );
});

test("取消选段不会下载语言包或执行推理", async () => {
  await assert.rejects(
    translate(
      { quote: "The library.", direction: "en-zh" },
      AbortSignal.abort(),
    ),
    { name: "AbortError" },
  );
});
test("TXT 文件改名后保留相同标识，书名取文件名", async () => {
  const raw = "引言\r\n第一章";
  const a = await parseBook(new File([raw], "示例.txt"));
  const b = await parseBook(new File([raw], "重命名.TXT"));
  assert.equal(a.id, b.id);
  assert.equal(b.title, "重命名");
  assert.equal(b.text, "引言\n第一章");
});
test("拒绝损坏或空白的电子书", async () => {
  await assert.rejects(parseBook(new File(["bad"], "bad.epub")), /损坏/);
  await assert.rejects(parseBook(new File(["  "], "blank.txt")), /有效正文/);
});
test("发送 JSON 请求，只传选段及允许的字段", async () => {
  const answer = await explain(
    { title: "书名", quote: "片段", note: "私人手记" },
    "stub",
    async (url, opts) => {
      const body = JSON.parse(opts.body);
      assert.equal(body.response_format.type, "json_object");
      assert.equal(JSON.parse(body.messages.at(-1).content).quote, "片段");
      assert(!opts.body.includes("私人手记"));
      return Response.json({
        choices: [
          {
            message: {
              content: JSON.stringify({ summary: "直答", detail: "说明" }),
            },
          },
        ],
      });
    },
  );
  assert.equal(answer.summary, "直答");
});
test("缺少密钥、服务错误或空响应均有可读提示", async () => {
  const input = { quote: "一句话" };
  await assert.rejects(explain(input, ""), /密钥|Key/);
  await assert.rejects(
    explain(input, "stub", async () => new Response(null, { status: 401 })),
    /密钥/,
  );
  await assert.rejects(
    explain(input, "stub", async () => Response.json({ choices: [] })),
    /完整讲解/,
  );
});

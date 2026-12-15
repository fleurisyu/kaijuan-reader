import { test } from "node:test";
import assert from "node:assert/strict";
import { parseBook } from "../public/import.js";
import { explain } from "../server.js";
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

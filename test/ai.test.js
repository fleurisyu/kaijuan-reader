import { test } from "node:test";
import assert from "node:assert/strict";
import {
  AiSession,
  CONTEXT_LIMIT,
  composeContext,
  contextWindows,
  requestBody,
  requestScope,
} from "../public/ai.js";

const fields = { mode: "读者提问", quote: "帝从之", question: "之指什么？" };

test("首轮请求只含选段、模式与问题，不带书名、前后文和历史回答", () => {
  const body = requestBody({
    requestId: "q01",
    ...fields,
    note: "私人批注",
  });
  assert.deepEqual(body, {
    requestId: "q01",
    mode: "读者提问",
    quote: "帝从之",
    question: "之指什么？",
  });
  assert.deepEqual(Object.keys(body).sort(), [
    "mode",
    "question",
    "quote",
    "requestId",
  ]);
  assert(!("title" in body));
  assert(!("context" in body));
  assert(!("previous" in body));
  assert.deepEqual(requestScope(), ["quote", "question"]);
});

test("只有显式确认后才加入前后文、书名与上一条回答", () => {
  const body = requestBody({
    requestId: "q02",
    ...fields,
    context: "郡中大水 … 帝从之",
    title: "示例书名",
    previous: "答".repeat(1200),
  });
  assert.equal(body.context, "郡中大水 … 帝从之");
  assert.equal(body.title, "示例书名");
  assert.equal(body.previous.length, 1000);
  assert.deepEqual(requestScope(body), [
    "quote",
    "question",
    "context",
    "title",
    "previous",
  ]);
});

test("前后文窗口前后各不超过 250 字，可缩小且不拆开生僻字", () => {
  const text = "甲".repeat(400) + "选段" + "乙".repeat(400);
  const full = contextWindows(text, 400, 402);
  assert.equal(full.before.length, CONTEXT_LIMIT);
  assert.equal(full.after.length, CONTEXT_LIMIT);
  assert.equal(full.before, "甲".repeat(250));
  assert.equal(full.after, "乙".repeat(250));

  const narrow = contextWindows(text, 400, 402, 0, 10);
  assert.equal(narrow.before, "");
  assert.equal(narrow.after, "乙".repeat(10));

  const rare = "𠮷".repeat(300) + "选段" + "𠮷".repeat(300);
  const edge = contextWindows(rare, 600, 602, 249, 249);
  assert.ok(edge.before.length <= 249 && edge.before.isWellFormed());
  assert.ok(edge.after.length <= 249 && edge.after.isWellFormed());
  assert.equal(composeContext(edge), edge.before + " … " + edge.after);
  assert.equal(composeContext({ before: "前", after: "" }), "前");
});

test("连点同一处选段只产生一次请求", async () => {
  let calls = 0;
  let release;
  const gate = new Promise((resolve) => (release = resolve));
  const session = new AiSession(async () => {
    calls++;
    await gate;
    return { status: "answered", summary: "直答", detail: "说明" };
  });
  const first = session.ask("mark:1", fields);
  const second = await session.ask("mark:1", fields);
  assert.deepEqual(second, { status: "ignored" });
  release();
  const result = await first;
  assert.equal(calls, 1);
  assert.equal(result.status, "answered");
  assert.equal(session.busy("mark:1"), false);
});

test("取消后迟到的响应被忽略，也不留下挂起请求", async () => {
  let release;
  const gate = new Promise((resolve) => (release = resolve));
  let signal;
  const session = new AiSession(async (body, current) => {
    signal = current;
    await gate;
    return { status: "answered", summary: "迟到", detail: "说明" };
  });
  const pending = session.ask("mark:1", fields);
  assert.equal(session.cancel("mark:1"), true);
  assert.equal(signal.aborted, true);
  release();
  const result = await pending;
  assert.equal(result.status, "stale");
  assert.equal(session.busy("mark:1"), false);
  assert.equal(session.cancel("mark:1"), false);
});

test("失败不重试、不生成结果，之后仍可手动再发", async () => {
  let calls = 0;
  const session = new AiSession(async () => {
    calls++;
    throw Error("连接失败");
  });
  await assert.rejects(session.ask("mark:1", fields), /连接失败/);
  assert.equal(session.busy("mark:1"), false);
  await assert.rejects(session.ask("mark:1", fields), /连接失败/);
  assert.equal(calls, 2);
});

test("每次请求使用独立编号并随请求体发送", async () => {
  const ids = [];
  const session = new AiSession(async (body) => {
    ids.push(body.requestId);
    return {
      status: "answered",
      summary: "直答",
      detail: "说明",
      requestId: body.requestId,
    };
  });
  const first = await session.ask("mark:1", { mode: "解释词义", quote: "片段" });
  const second = await session.ask("mark:2", { mode: "解释词义", quote: "片段" });
  assert.equal(ids.length, 2);
  assert.notEqual(ids[0], ids[1]);
  assert.equal(first.requestId, ids[0]);
  assert.equal(second.requestId, ids[1]);
});

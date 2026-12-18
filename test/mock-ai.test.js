import { test } from "node:test";
import assert from "node:assert/strict";
import {
  mockEnabled,
  mockNames,
  mockReply,
  mockRequests,
  mockScenario,
  resetMock,
  setMockScenario,
} from "../mock-ai.js";

test("模拟服务默认关闭，设置 KAIJUAN_MOCK_AI=1 才生效", () => {
  const saved = process.env.KAIJUAN_MOCK_AI;
  delete process.env.KAIJUAN_MOCK_AI;
  assert.equal(mockEnabled(), false);
  process.env.KAIJUAN_MOCK_AI = "1";
  assert.equal(mockEnabled(), true);
  if (saved === undefined) delete process.env.KAIJUAN_MOCK_AI;
  else process.env.KAIJUAN_MOCK_AI = saved;
});

test("记录真实请求次数与每次请求体，可模拟全部状态", async () => {
  process.env.KAIJUAN_MOCK_AI = "1";
  resetMock();
  const bodies = [];
  for (const name of ["answered", "need_context", "need_metadata", "uncertain"]) {
    const body = {
      requestId: "q-" + name,
      mode: "读者提问",
      quote: "帝从之",
      question: "之指什么？",
    };
    bodies.push(body);
    setMockScenario(name);
    const reply = await mockReply(body);
    assert.equal(reply.status, name);
    assert.equal(reply.requestId, body.requestId);
  }
  setMockScenario("answered");
  const log = mockRequests();
  assert.equal(log.length, 4);
  assert.deepEqual(
    log.map((item) => item.body),
    bodies,
  );
  assert.ok(log.every((item) => typeof item.at === "number"));
  resetMock();
  assert.equal(mockRequests().length, 0);
  assert.equal(mockScenario().scenario, "answered");
});

test("失败不返回伪回答，超时可被取消", async () => {
  process.env.KAIJUAN_MOCK_AI = "1";
  resetMock();
  setMockScenario("error");
  await assert.rejects(mockReply({ requestId: "error" }), /模拟服务失败/);

  setMockScenario("timeout");
  const controller = new AbortController();
  const pending = mockReply({ requestId: "timeout" }, controller.signal);
  controller.abort();
  await assert.rejects(pending, { name: "AbortError" });
  assert.equal(mockRequests().length, 2);
  assert.deepEqual(mockNames(), [
    "answered",
    "need_context",
    "need_metadata",
    "uncertain",
    "instruction",
    "error",
    "timeout",
  ]);
  resetMock();
});

import http from "node:http";
import { spawn } from "node:child_process";
import { readFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { resolve, dirname, extname, sep } from "node:path";
import { fileURLToPath } from "node:url";
import prompt from "./assistant.json" with { type: "json" };
import { MODEL_SIZE, cachedDirections, translate } from "./translate.js";
import {
  mockEnabled,
  mockReply,
  mockRequests,
  mockScenario,
  mockTranslate,
  mockTranslateEnabled,
  resetMock,
  setMockScenario,
} from "./mock-ai.js";
const root = dirname(fileURLToPath(import.meta.url));
if (existsSync(resolve(root, ".env")))
  process.loadEnvFile(resolve(root, ".env"));
const port = Number(process.env.PORT || 4317);
const address = "127.0.0.1:" + port;
const files = resolve(root, "public");
const mime = {
  ".html": "text/html",
  ".js": "text/javascript",
  ".css": "text/css",
  ".png": "image/png",
  ".svg": "image/svg+xml",
};
export async function explain(data, key, send = fetch) {
  const { requestId, mode, quote, title, context, question, previous } =
    data ?? {};
  if (!key) throw Error("请先配置 DeepSeek API Key。");
  if (typeof quote !== "string" || !quote.trim() || quote.length > 4000)
    throw Error("请选取 1 至 4000 字。");
  // 只转发读者已确认的字段，首轮不带书名、前后文与历史回答。
  const payload = {
    requestId,
    mode,
    quote,
    question: typeof question === "string" ? question : "",
  };
  if (typeof context === "string" && context.trim())
    payload.context = context;
  if (typeof title === "string" && title.trim())
    payload.title = title.trim().slice(0, 120);
  if (typeof previous === "string" && previous.trim())
    payload.previous = previous.slice(0, 1000);
  const request = {
    ...prompt,
    model: process.env.DEEPSEEK_MODEL || prompt.model,
    messages: [
      ...prompt.messages,
      {
        role: "user",
        content: JSON.stringify(payload),
      },
    ],
  };
  const result = await send("https://api.deepseek.com/chat/completions", {
    method: "POST",
    headers: {
      Authorization: "Bearer " + key,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(request),
    signal: AbortSignal.timeout(45000),
  });
  if (!result.ok)
    throw Error(
      {
        401: "密钥无效，请重新设置。",
        402: "DeepSeek 账户余额不足。",
        429: "请求频繁，请稍后重试。",
      }[result.status] || "伴读服务暂时不可用。",
    );
  const body = await result.json();
  const content = body.choices?.[0]?.message?.content;
  let answer;
  try {
    answer = JSON.parse(content);
  } catch {}
  const text = (name) => (typeof answer?.[name] === "string" ? answer[name] : "");
  const status = ["answered", "need_context", "need_metadata", "uncertain"].includes(
    answer?.status,
  )
    ? answer.status
    : "answered";
  const summary = text("summary");
  const detail = text("detail");
  if (!summary.trim() || (status === "answered" && !detail.trim()))
    throw Error("没有收到完整讲解，请重试。");
  return {
    requestId: payload.requestId ?? "",
    status,
    summary,
    detail,
    uncertainty: text("uncertainty"),
    followUp: text("followUp"),
  };
}
async function readJson(req) {
  let raw = "";
  req.setEncoding("utf8");
  for await (const chunk of req) {
    raw += chunk;
    if (raw.length > 20000) {
      const error = Error("选段太长，请缩短。");
      error.status = 413;
      throw error;
    }
  }
  try {
    return JSON.parse(raw);
  } catch {
    const error = Error("请求格式有误。");
    error.status = 400;
    throw error;
  }
}
function sameOrigin(req) {
  return (
    req.headers.origin === "http://" + address &&
    req.headers["content-type"] === "application/json"
  );
}
async function handleMock(req, res, url, json) {
  if (url.pathname === "/api/mock/requests" && req.method === "GET")
    return json(200, { count: mockRequests().length, requests: mockRequests() });
  if (url.pathname === "/api/mock/scenario") {
    if (req.method === "GET") {
      const name = url.searchParams.get("name") || "";
      if (name === "reset") {
        resetMock();
        return json(200, { ...mockScenario(), count: 0 });
      }
      if (!name) return json(200, mockScenario());
      try {
        setMockScenario(name, url.searchParams.get("delay") || 0);
      } catch (e) {
        return json(400, { error: e.message });
      }
      return json(200, mockScenario());
    }
    if (req.method === "POST") {
      if (!sameOrigin(req)) return json(403, { error: "请求来源异常。" });
      let body;
      try {
        body = await readJson(req);
      } catch (e) {
        return json(e.status, { error: e.message });
      }
      try {
        setMockScenario(body.scenario, body.delay);
      } catch (e) {
        return json(400, { error: e.message });
      }
      return json(200, mockScenario());
    }
  }
  if (url.pathname === "/api/mock/reset" && req.method === "POST") {
    if (!sameOrigin(req)) return json(403, { error: "请求来源异常。" });
    resetMock();
    return json(200, { ...mockScenario(), count: 0 });
  }
  return json(404, { error: "没有此模拟接口" });
}
async function serve(req, res) {
  const url = new URL(req.url, "http://" + address);
  const json = (code, obj) => {
    res.writeHead(code, {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
    });
    res.end(JSON.stringify(obj));
  };
  res.setHeader(
    "Content-Security-Policy",
    "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self'; frame-ancestors 'none'; object-src 'none'; base-uri 'none'",
  );
  res.setHeader("X-Content-Type-Options", "nosniff");
  if (req.headers.host !== address)
    return json(403, { error: "请使用本机地址打开开卷。" });
  if (mockEnabled() && url.pathname.startsWith("/api/mock/"))
    return handleMock(req, res, url, json);
  if (url.pathname === "/api/status")
    return json(200, {
      configured: mockEnabled() || !!process.env.DEEPSEEK_API_KEY,
      mock: mockEnabled(),
    });
  if (url.pathname === "/api/translate/status" && req.method === "GET")
    return json(200, {
      size: MODEL_SIZE,
      ready: cachedDirections(),
      mock: mockTranslateEnabled(),
    });
  if (
    req.method === "POST" &&
    ["/api/read", "/api/translate"].includes(url.pathname)
  ) {
    if (!sameOrigin(req)) return json(403, { error: "请求来源异常。" });
    let data;
    try {
      data = await readJson(req);
    } catch (e) {
      return json(e.status, { error: e.message });
    }
    if (url.pathname === "/api/translate") {
      if (mockTranslateEnabled()) {
        // 模拟服务仅测试环境启用：可用 x-kaijuan-mock: fail 验证失败与重试。
        try {
          return json(
            200,
            mockTranslate(data ?? {}, req.headers["x-kaijuan-mock"] === "fail"),
          );
        } catch (e) {
          return json(502, { error: e.message });
        }
      }
      const controller = new AbortController();
      res.once("close", () => controller.abort());
      try {
        return json(200, await translate(data ?? {}, controller.signal));
      } catch (e) {
        if (controller.signal.aborted) return;
        const message =
          e.code === "ERR_MODULE_NOT_FOUND"
            ? "翻译组件尚未安装，请在开卷目录运行 npm ci --ignore-scripts 后重启。"
            : "本地翻译暂时不可用。首次使用需联网下载语言包，请检查网络后重试。";
        return json(502, {
          error: e.message.startsWith("请选") ? e.message : message,
        });
      }
    }
    if (mockEnabled()) {
      const controller = new AbortController();
      req.once("aborted", () => controller.abort());
      res.once("close", () => controller.abort());
      try {
        return json(200, {
          ...(await mockReply(data ?? {}, controller.signal)),
          mock: true,
        });
      } catch (e) {
        if (controller.signal.aborted) return;
        return json(502, {
          error: e.message.startsWith("模拟")
            ? e.message
            : "模拟服务请求失败。",
        });
      }
    }
    try {
      return json(
        200,
        await explain(
          data,
          req.headers["x-reader-key"] || process.env.DEEPSEEK_API_KEY,
        ),
      );
    } catch (e) {
      return json(502, {
        error: /[\u4e00-\u9fff]/.test(e.message)
          ? e.message
          : "连接 DeepSeek 失败，请稍后重试。",
      });
    }
  }
  const file = resolve(
    files,
    "." + (url.pathname === "/" ? "/index.html" : url.pathname),
  );
  const type = mime[extname(file)];
  if (req.method !== "GET" || !file.startsWith(files + sep) || !type)
    return json(404, { error: "没有此页面" });
  const bytes = await readFile(file);
  res.writeHead(200, {
    "Content-Type": type + (type.startsWith("text") ? "; charset=utf-8" : ""),
    "Cache-Control": type === "image/png" ? "max-age=3600" : "no-cache",
  });
  res.end(bytes);
}
if (resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  http
    .createServer((req, res) =>
      serve(req, res).catch(() => {
        res.writeHead(404);
        res.end();
      }),
    )
    .listen(port, "127.0.0.1", () => {
      const url = "http://" + address;
      console.log("开卷 " + url);
      if (process.platform === "win32" && process.argv.includes("--open")) {
        spawn("explorer.exe", [url], {
          windowsHide: true,
          stdio: "ignore",
        }).unref();
      }
    });
}

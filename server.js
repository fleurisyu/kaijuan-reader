import http from "node:http";
import { spawn } from "node:child_process";
import { readFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { resolve, dirname, extname, sep } from "node:path";
import { fileURLToPath } from "node:url";
import prompt from "./assistant.json" with { type: "json" };
import { translate } from "./translate.js";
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
  const { title, quote, context, mode, question, previous } = data;
  if (!key) throw Error("请先配置 DeepSeek API Key。");
  if (typeof quote !== "string" || !quote.trim() || quote.length > 4000)
    throw Error("请选取 1 至 4000 字。");
  const request = {
    ...prompt,
    model: process.env.DEEPSEEK_MODEL || prompt.model,
    messages: [
      ...prompt.messages,
      {
        role: "user",
        content: JSON.stringify({
          title,
          quote,
          context,
          mode,
          question,
          previous,
        }),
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
  if (
    typeof answer?.summary !== "string" ||
    !answer.summary.trim() ||
    typeof answer.detail !== "string"
  )
    throw Error("没有收到完整讲解，请重试。");
  return Object.fromEntries(
    ["summary", "detail", "uncertainty", "followUp"].map((k) => [
      k,
      typeof answer[k] === "string" ? answer[k] : "",
    ]),
  );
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
  if (url.pathname === "/api/status")
    return json(200, { configured: !!process.env.DEEPSEEK_API_KEY });
  if (
    req.method === "POST" &&
    ["/api/read", "/api/translate"].includes(url.pathname)
  ) {
    if (
      req.headers.origin !== "http://" + address ||
      req.headers["content-type"] !== "application/json"
    )
      return json(403, { error: "请求来源异常。" });
    let raw = "";
    req.setEncoding("utf8");
    for await (const chunk of req) {
      raw += chunk;
      if (raw.length > 20000) return json(413, { error: "选段太长，请缩短。" });
    }
    let data;
    try {
      data = JSON.parse(raw);
    } catch {
      return json(400, { error: "请求格式有误。" });
    }
    if (url.pathname === "/api/translate") {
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

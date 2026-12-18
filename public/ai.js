// AI 请求的发送边界：首轮只送选段、模式与问题；书名、前后文、上一条回答
// 都必须由读者明确确认后才进入请求体。这里保持纯函数，便于脱离界面单测。

export const MAX_QUOTE = 4000;
export const CONTEXT_LIMIT = 250;
export const PREVIOUS_LIMIT = 1000;

const optionalText = (value) =>
  typeof value === "string" && value.trim() ? value : null;

export function requestBody(fields = {}) {
  const body = {
    requestId: fields.requestId,
    mode: fields.mode,
    quote: fields.quote,
    question: typeof fields.question === "string" ? fields.question : "",
  };
  const context = optionalText(fields.context);
  const title = optionalText(fields.title);
  const previous = optionalText(fields.previous);
  if (context) body.context = context;
  if (title) body.title = title.trim();
  if (previous) body.previous = previous.slice(0, PREVIOUS_LIMIT);
  return body;
}

// 书名、前后文、上一条回答是否进入请求，取决于读者做了什么确认动作。
export function requestScope({ context = "", title = "", previous = "" } = {}) {
  const scope = ["quote", "question"];
  if (context) scope.push("context");
  if (title) scope.push("title");
  if (previous) scope.push("previous");
  return scope;
}

function inwardBoundary(text, index, side) {
  // 不把代理对切成半个字；边界向区间内侧收，保证前后文长度不超过上限。
  if (side === "start") {
    if (index > 0 && index < text.length && /[\uDC00-\uDFFF]/.test(text[index]))
      return index + 1;
    return index;
  }
  if (index > 0 && index < text.length && /[\uDC00-\uDFFF]/.test(text[index]))
    return index - 1;
  return index;
}

export function contextWindows(
  text,
  start,
  end,
  before = CONTEXT_LIMIT,
  after = CONTEXT_LIMIT,
) {
  const clamp = (value) =>
    Math.max(
      0,
      Math.min(CONTEXT_LIMIT, Number.isFinite(value) ? Math.floor(value) : 0),
    );
  let from = Math.max(0, start - clamp(before));
  let to = Math.min(text.length, end + clamp(after));
  from = inwardBoundary(text, from, "start");
  to = inwardBoundary(text, to, "end");
  return {
    before: text.slice(from, start),
    after: text.slice(end, to),
    beforeStart: from,
    afterEnd: to,
  };
}

export function composeContext({ before = "", after = "" } = {}) {
  return [before.trim(), after.trim()].filter(Boolean).join(" … ");
}

// 同一处选段同时只允许一个请求；连点返回 ignored，取消后迟到的结果返回 stale。
export class AiSession {
  #send;
  #pending = new Map();
  #sequence = 0;

  constructor(send) {
    if (typeof send !== "function") throw TypeError("缺少请求发送函数");
    this.#send = send;
  }

  get size() {
    return this.#pending.size;
  }

  busy(key) {
    return this.#pending.has(key);
  }

  cancel(key) {
    const job = this.#pending.get(key);
    if (!job) return false;
    this.#pending.delete(key);
    job.controller.abort();
    return true;
  }

  cancelAll() {
    for (const key of [...this.#pending.keys()]) this.cancel(key);
  }

  async ask(key, fields = {}) {
    if (this.#pending.has(key)) return { status: "ignored" };
    const requestId =
      "q" + Date.now().toString(36) + "-" + (++this.#sequence).toString(36);
    const controller = new AbortController();
    const job = { controller, requestId };
    this.#pending.set(key, job);
    try {
      const data = await this.#send(
        requestBody({ ...fields, requestId }),
        controller.signal,
      );
      if (controller.signal.aborted || this.#pending.get(key) !== job)
        return { status: "stale", requestId };
      return { ...data, requestId: data?.requestId || requestId };
    } catch (error) {
      if (controller.signal.aborted || this.#pending.get(key) !== job)
        return { status: "stale", requestId };
      throw error;
    } finally {
      if (this.#pending.get(key) === job) this.#pending.delete(key);
    }
  }
}

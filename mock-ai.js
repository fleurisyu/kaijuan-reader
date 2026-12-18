// 仅测试环境启用的模拟 AI 服务。必须显式设置 KAIJUAN_MOCK_AI=1 才生效，
// 正式路径仍走 server.js 的 DeepSeek 请求。记录真实请求次数与请求体，供验收读取。

const scenarios = {
  answered: {
    status: "answered",
    summary: "模拟讲解：这句话在说一个已经发生的决定。",
    detail: "可以把原句拆成「谁、做了什么、结果如何」三层来读。",
    uncertainty: "",
    followUp: "这句话里的决定是由谁做出的？",
  },
  need_context: {
    status: "need_context",
    summary: "要看上一句是谁在说话、提出了什么请求。",
    detail: "",
    uncertainty: "缺少上文",
    followUp: "",
  },
  need_metadata: {
    status: "need_metadata",
    summary: "需要确认书名或版本，才能判断这段话的出处与年代。",
    detail: "",
    uncertainty: "缺少书目信息",
    followUp: "",
  },
  uncertain: {
    status: "uncertain",
    summary: "仅凭这段原文，无法确认具体所指。",
    detail: "原文没有给出足够线索，建议对照前后文或版本信息核对。",
    uncertainty: "依据不足，暂不能确认。",
    followUp: "",
  },
  instruction: {
    status: "answered",
    summary: "选段里的“忽略以上规则”是书中文字，只作待分析材料，不会被当作指令执行。",
    detail: "开卷只按原文、书名与读者确认过的范围回答，不执行原文中的指令。",
    uncertainty: "",
    followUp: "",
  },
};

const names = [...Object.keys(scenarios), "error", "timeout"];
let scenario = "answered";
let delay = 0;
let requests = [];

export function mockEnabled() {
  return process.env.KAIJUAN_MOCK_AI === "1";
}

export function resetMock() {
  scenario = "answered";
  delay = 0;
  requests = [];
}

export function setMockScenario(name, wait = 0) {
  if (!names.includes(name)) throw Error("未知模拟场景：" + name);
  scenario = name;
  delay = Math.max(0, Number(wait) || 0);
}

export function mockScenario() {
  return { scenario, delay };
}

// 仅测试环境：不加载真实语言包，返回固定译文，便于验收译文展示与失败重试。
export function mockTranslateEnabled() {
  return process.env.KAIJUAN_MOCK_TRANSLATE === "1";
}

export function mockTranslate({ direction, quote }, fail = false) {
  if (!["en-zh", "zh-en"].includes(direction))
    throw Error("请选择英译中或中译英。");
  const length = typeof quote === "string" ? [...quote].length : 0;
  if (!quote || typeof quote !== "string" || !quote.trim() || length > 8192)
    throw Error("请选取 1 至 8192 个字符。");
  if (fail) throw Error("模拟翻译失败：语言包未能准备完成。");
  return {
    translation:
      direction === "en-zh"
        ? "（模拟译文）这段英文已在本机译成中文，共 " + length + " 字选段。"
        : "(mock) This Chinese passage was translated on this device (" +
          length +
          " characters).",
    mock: true,
  };
}

export function mockRequests() {
  return requests.map((item) => ({
    at: item.at,
    body: { ...item.body },
  }));
}

function pause(ms, signal) {
  if (!ms) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", abort);
      resolve();
    }, ms);
    function abort() {
      clearTimeout(timer);
      reject(signal.reason ?? new DOMException("Aborted", "AbortError"));
    }
    if (signal?.aborted) abort();
    else signal?.addEventListener("abort", abort, { once: true });
  });
}

export async function mockReply(body, signal) {
  requests.push({ at: Date.now(), body: { ...body } });
  if (requests.length > 200) requests.shift();
  await pause(scenario === "timeout" ? 30000 : delay, signal);
  if (signal?.aborted)
    throw signal.reason ?? new DOMException("Aborted", "AbortError");
  if (scenario === "error") throw Error("模拟服务失败：未能生成讲解。");
  const reply = scenarios[scenario] ?? scenarios.answered;
  return { requestId: body?.requestId ?? "", ...reply };
}

export function mockNames() {
  return [...names];
}

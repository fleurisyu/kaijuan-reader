import {
  TRANSLATION_LIMIT,
  gateCopy,
  grantConsent,
  hasConsent,
} from "./translation-consent.js";

let pending;

export function cancelTranslation() {
  pending?.abort();
  pending = null;
}

function button(label, className = "") {
  const b = document.createElement("button");
  b.type = "button";
  b.textContent = label;
  if (className) b.className = className;
  return b;
}

// 首次使用某个方向：先说明体积与作用范围，确认后才请求本机翻译。
// 失败时只提供「重试」和「退出翻译」，不自动重发，也不改投外部服务。
export function renderTranslation(quote, { onExit = () => {} } = {}) {
  cancelTranslation();
  const section = document.createElement("section");
  section.className = "translation";
  section.setAttribute("aria-label", "选段翻译");

  const controls = document.createElement("div");
  controls.className = "row";
  const direction = document.createElement("select");
  direction.setAttribute("aria-label", "翻译方向");
  direction.append(
    new Option("英译中", "en-zh"),
    new Option("中译英", "zh-en"),
  );
  const han = quote.match(/\p{Script=Han}/gu)?.length ?? 0;
  const latin = quote.match(/[a-z]/gi)?.length ?? 0;
  direction.value = han * 2 > latin ? "zh-en" : "en-zh";

  const result = document.createElement("p");
  result.className = "translationResult";
  result.setAttribute("role", "status");
  result.setAttribute("aria-live", "polite");

  const gate = document.createElement("div");
  gate.className = "translationGate";
  gate.hidden = true;

  const actions = document.createElement("div");
  actions.className = "row translationActions";
  const retry = button("重试");
  const exit = button("退出翻译", "secondary");
  actions.append(retry, exit);
  actions.hidden = true;

  controls.append(direction);
  section.append(controls, result, gate, actions);

  let ready = null;
  let offline = false;
  let closed = false;
  let primary = null;

  const tooLong = [...quote].length > TRANSLATION_LIMIT;

  function showActions(...buttons) {
    actions.replaceChildren(...buttons);
    actions.hidden = false;
  }

  function renderGate() {
    const chars = [...quote].length;
    const copy = gateCopy(direction.value, { ready: ready === true, chars });
    primary = button(copy.primary, "primary");
    const cancel = button(copy.secondary, "secondary");
    primary.onclick = () => {
      grantConsent(localStorage, direction.value);
      gate.hidden = true;
      gate.replaceChildren();
      start();
    };
    cancel.onclick = () => {
      cancelTranslation();
      result.textContent =
        "已取消，没有开始翻译，也没有发送原文。重新点「翻译」即可再来。";
      gate.hidden = true;
      gate.replaceChildren();
      showActions(exit);
      exit.focus();
    };
    gate.replaceChildren(
      (() => {
        const heading = document.createElement("p");
        heading.className = "aiCallout";
        heading.textContent = copy.title;
        return heading;
      })(),
      (() => {
        const size = document.createElement("p");
        size.textContent = copy.size;
        return size;
      })(),
      (() => {
        const scope = document.createElement("p");
        scope.className = "aiHint";
        scope.textContent = copy.scope;
        return scope;
      })(),
      (() => {
        const row = document.createElement("div");
        row.className = "row translationActions";
        row.append(primary, cancel);
        return row;
      })(),
    );
    gate.hidden = false;
    actions.hidden = true;
    result.textContent = "";
    requestAnimationFrame(() => {
      if (!gate.hidden && primary?.isConnected) primary.focus();
    });
  }

  async function start() {
    gate.hidden = true;
    actions.hidden = true;
    result.textContent =
      ready === false
        ? "正在下载语言包（约 253 MB）…完成后开始本机翻译。"
        : "正在本机翻译…";
    const controller = new AbortController();
    pending = controller;
    try {
      const response = await fetch("/api/translate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: controller.signal,
        body: JSON.stringify({ quote, direction: direction.value }),
      });
      let data = null;
      try {
        data = await response.json();
      } catch {}
      if (controller.signal.aborted) return;
      if (!response.ok) {
        result.textContent =
          (data?.error || "本地翻译暂时不可用。") +
          " 原文没有改发到外部服务，也没有写入 AI 记录。";
        showActions(retry, exit);
        retry.focus();
        return;
      }
      result.textContent = data?.translation || "";
      hideActions();
    } catch {
      if (controller.signal.aborted) return;
      result.textContent =
        "本地翻译连接失败，原文没有改发到外部服务，也没有写入 AI 记录。";
      showActions(retry, exit);
      retry.focus();
    } finally {
      if (pending === controller) pending = null;
    }
  }

  function hideActions() {
    actions.hidden = true;
    actions.replaceChildren();
  }

  retry.onclick = () => start();
  exit.onclick = () => {
    cancelTranslation();
    if (closed) return;
    closed = true;
    onExit();
  };

  function begin() {
    if (closed) return;
    if (offline) {
      result.textContent =
        "本地服务连接失败。本机翻译需要先运行开卷，原文不会发送到外部服务。";
      showActions(exit);
      exit.focus();
      return;
    }
    if (tooLong) {
      result.textContent =
        "选段超过 " + TRANSLATION_LIMIT + " 字，请缩短后再译；不会自动截断。";
      showActions(exit);
      exit.focus();
      return;
    }
    if (!hasConsent(localStorage, direction.value)) {
      renderGate();
      return;
    }
    start();
  }

  async function inspect() {
    result.textContent = "正在检查本机语言包…";
    try {
      const response = await fetch("/api/translate/status");
      if (!response.ok) throw Error("status");
      const data = await response.json();
      ready = !!data?.ready?.[direction.value];
      offline = false;
    } catch {
      ready = null;
      offline = true;
    }
    if (closed) return;
    begin();
  }

  direction.onchange = () => {
    cancelTranslation();
    hideActions();
    ready = null;
    offline = false;
    inspect();
  };

  inspect();
  return section;
}

let pending;
export function cancelTranslation() {
  pending?.abort();
  pending = null;
}

export function renderTranslation(quote) {
  cancelTranslation();
  const section = document.createElement("section");
  section.className = "translation";
  const controls = document.createElement("div");
  controls.className = "row";
  const direction = document.createElement("select");
  direction.setAttribute("aria-label", "翻译方向");
  direction.add(new Option("英译中", "en-zh"));
  direction.add(new Option("中译英", "zh-en"));
  const han = quote.match(/\p{Script=Han}/gu)?.length ?? 0;
  const latin = quote.match(/[a-z]/gi)?.length ?? 0;
  direction.value = han * 2 > latin ? "zh-en" : "en-zh";
  const result = document.createElement("p");
  result.setAttribute("role", "status");
  const retry = document.createElement("button");
  retry.textContent = "重试";
  controls.append(direction);
  section.append(controls, result, retry);

  async function run() {
    cancelTranslation();
    const controller = new AbortController();
    pending = controller;
    retry.hidden = true;
    result.textContent = "正在本机翻译…";
    const notice = setTimeout(() => {
      result.textContent =
        "正在准备翻译。首次使用这个方向会下载约 253 MB 的语言包，之后可离线使用。";
    }, 5000);
    try {
      const response = await fetch("/api/translate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: controller.signal,
        body: JSON.stringify({ quote, direction: direction.value }),
      });
      const data = await response.json();
      if (controller.signal.aborted) return;
      result.textContent = response.ok ? data.translation : data.error;
      retry.hidden = response.ok;
    } catch {
      if (!controller.signal.aborted) {
        result.textContent = "本地服务连接失败，请重新启动开卷后再试。";
        retry.hidden = false;
      }
    } finally {
      clearTimeout(notice);
      if (pending === controller) pending = null;
    }
  }
  direction.onchange = run;
  retry.onclick = run;
  run();
  return section;
}

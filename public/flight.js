// Project a bowed leaf around the spine, with a slightly leading lower corner.
const BookFlight = (() => {
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  const paper = new Image();
  paper.src = "art/paper.png";
  let running;
  // 记录最近一次翻动的张数，便于验收「普通翻页只翻一张」。
  let last = { count: 0, fan: false, single: false, forward: true };

  function stop() {
    if (!running) return;
    cancelAnimationFrame(running.frame);
    running.canvas.remove();
    running = null;
  }
  reduced.addEventListener("change", stop);
  addEventListener("resize", stop);
  addEventListener("pagehide", stop);

  function drawLeaf(ctx, width, height, progress, tone) {
    const phase = (Math.PI * (1 - Math.cos(Math.PI * progress))) / 2;
    const lift = Math.sin(phase);
    const top = width * Math.cos(phase - 0.19 * lift);
    const bottom = width * Math.cos(phase + 0.22 * lift);
    const arch = height * lift;
    const curl = width * lift * (0.11 + 0.09 * Math.cos(phase));
    const path = new Path2D();
    path.moveTo(0, 0);
    path.bezierCurveTo(
      top * 0.26 + curl,
      -0.095 * arch,
      top * 0.81,
      -0.055 * arch,
      top,
      -0.023 * arch,
    );
    path.bezierCurveTo(
      top - curl * 0.25,
      height * 0.33,
      bottom + curl * 0.22,
      height * 0.74,
      bottom,
      height + 0.032 * arch,
    );
    path.bezierCurveTo(
      bottom * 0.73 + curl,
      height + 0.055 * arch,
      bottom * 0.24 + curl,
      height - 0.048 * arch,
      0,
      height,
    );
    path.closePath();
    ctx.save();
    // 翻页底色跟随本书纸色；深墨纸用略亮的同族色，翻动的纸叶才看得出边。
    ctx.fillStyle = tone.paper;
    ctx.shadowColor = "rgba(57, 36, 14," + 0.34 * lift + ")";
    ctx.shadowBlur = 22 * lift;
    ctx.shadowOffsetX = 14 * lift;
    ctx.shadowOffsetY = 7 * lift;
    ctx.fill(path);
    ctx.restore();

    ctx.save();
    ctx.clip(path);
    if (paper.naturalWidth) {
      // Sample only the unprinted paper inside the binding, away from the tabs.
      const w = paper.naturalWidth,
        h = paper.naturalHeight;
      ctx.drawImage(
        paper,
        w * 0.11,
        h * 0.17,
        w * 0.33,
        h * 0.71,
        -width,
        -height * 0.1,
        width * 2,
        height * 1.2,
      );
      // 纹理与纸色相乘，保留纸纹同时换成当前纸色。
      ctx.globalCompositeOperation = "multiply";
      ctx.fillStyle = tone.paper;
      ctx.fill(path);
      ctx.globalCompositeOperation = "source-over";
    }
    const light = ctx.createLinearGradient(0, 0, top || 1, bottom - top);
    light.addColorStop(0, "rgba(86,57,25,.17)");
    light.addColorStop(0.09, "rgba(119,84,49,.04)");
    light.addColorStop(0.46, tone.dark ? "rgba(255,253,229,.2)" : "rgba(255,253,229,.35)");
    light.addColorStop(0.88, "rgba(144,106,59,.06)");
    light.addColorStop(1, "rgba(91,65,35,.18)");
    ctx.globalAlpha *= 0.35 + 0.65 * lift;
    ctx.fillStyle = light;
    ctx.fill(path);
    ctx.strokeStyle = "rgba(173,142,98,.55)";
    ctx.stroke(path);
    ctx.restore();
  }

  function play(host, { forward, fan, single, paper: tone, dark }) {
    stop();
    if (reduced.matches || !host.isConnected) return;
    const leaf = { paper: tone || "#f3e8d8", dark: !!dark };
    const { width: w, height: h } = host.getBoundingClientRect();
    if (!w || !h) return;
    const canvas = document.createElement("canvas");
    canvas.className = "page-flight";
    canvas.setAttribute("aria-hidden", "true");
    const scale = Math.min(devicePixelRatio, 1.6);
    canvas.width = Math.round(w * scale);
    canvas.height = Math.round(h * scale);
    host.append(canvas);
    const ctx = canvas.getContext("2d");
    ctx.scale(scale, scale);
    const width = w * (single ? 0.89 : 0.4375);
    const spine = single ? (forward ? 0.1 : 0.99) : 0.4975;
    const count = fan ? 4 : 1,
      duration = fan ? 560 : 440,
      delay = fan ? 85 : 0;
    last = { count, fan: !!fan, single: !!single, forward: !!forward };
    const job = { canvas, frame: 0 };
    running = job;
    const start = performance.now();
    function tick(now) {
      const elapsed = Math.max(0, now - start);
      if (elapsed >= duration + (count - 1) * delay) {
        stop();
        return;
      }
      ctx.clearRect(0, 0, w, h);
      ctx.save();
      ctx.translate(w * spine, h * 0.11);
      ctx.scale(forward ? 1 : -1, 1);
      for (let i = count - 1; i >= 0; i--) {
        const t = (elapsed - i * delay) / duration;
        if (t < 0 || t >= 1) continue;
        ctx.globalAlpha = Math.min(1, (1 - t) * 7);
        drawLeaf(ctx, width, h * 0.84, t, leaf);
      }
      ctx.restore();
      job.frame = requestAnimationFrame(tick);
    }
    tick(start);
  }
  return { play, stop, shape: () => last };
})();

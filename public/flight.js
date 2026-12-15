/* Book-bound transition. Each leaf is a set of projected paper strips. */
const BookFlight = (() => {
  const motion = matchMedia("(prefers-reduced-motion: reduce)");
  let running = null;
  function stop() {
    if (!running) return;
    cancelAnimationFrame(running.frame);
    running.canvas.remove();
    running = null;
  }
  motion.addEventListener("change", stop);
  addEventListener("resize", stop);
  addEventListener("pagehide", stop);
  function paper(text, title) {
    const image = document.createElement("canvas");
    image.width = 500;
    image.height = 660;
    const g = image.getContext("2d");
    g.fillStyle = "#f2ecdc";
    g.fillRect(0, 0, 500, 660);
    g.fillStyle = "#746e60";
    g.font = "16px SimSun,serif";
    g.fillText(title || "", 50, 60, 400);
    g.fillStyle = "#443e34";
    g.font = "21px SimSun,serif";
    let line = "",
      y = 124;
    for (const c of (text || "").slice(0, 600)) {
      if (c === "\n" || g.measureText(line + c).width > 405) {
        g.fillText(line, 50, y);
        y += 36;
        line = "";
      }
      if (c !== "\n") line += c;
      if (y > 603) break;
    }
    if (y <= 603) g.fillText(line, 50, y);
    return image;
  }
  function play(host, options = {}) {
    stop();
    if (motion.matches || !host.isConnected) return;
    const {
      forward = true,
      fan = false,
      front = paper("", ""),
      back = front,
      inset = [0, 0, 0, 0],
      single = false,
    } = options;
    const bounds = host.getBoundingClientRect(),
      w = bounds.width,
      h = bounds.height;
    if (!w || !h) return;
    const canvas = document.createElement("canvas");
    canvas.className = "page-flight";
    canvas.setAttribute("aria-hidden", "true");
    canvas.inert = true;
    Object.assign(canvas.style, {
      position: "absolute",
      inset: "0",
      width: "100%",
      height: "100%",
      zIndex: "8",
      pointerEvents: "none",
    });
    const pixel = Math.min(devicePixelRatio, 1.6);
    canvas.width = Math.round(w * pixel);
    canvas.height = Math.round(h * pixel);
    host.append(canvas);
    const g = canvas.getContext("2d");
    g.scale(pixel, pixel);
    const [left, top, right, bottom] = inset,
      span = w * (1 - left - right),
      ph = h * (1 - top - bottom);
    const sign = forward ? 1 : -1,
      length = single ? span : span / 2;
    const hinge = single
      ? forward
        ? w * left
        : w * (1 - right)
      : w * left + span / 2;
    const count = fan ? 6 : 1,
      duration = fan ? 760 : 510,
      delay = fan ? 82 : 0;
    const begin = performance.now(),
      job = { canvas, frame: 0 };
    running = job;
    function drawLeaf(t) {
      const phase = Math.PI * (0.5 - 0.5 * Math.cos(t * Math.PI)),
        bend = Math.sin(phase);
      const segments = 48,
        step = length / segments;
      let x = 0,
        z = 0;
      const strips = [];
      for (let i = 0; i < segments; i++) {
        const u = (i + 0.5) / segments,
          angle = phase + (u - 0.48) * 1.35 * bend;
        const nx = x + step * Math.cos(angle),
          nz = z + step * Math.sin(angle);
        const project = (a, b) => [
          hinge + sign * a * (1 + (0.13 * b) / length),
          h * top - b * 0.18,
          ph + b * 0.28,
        ];
        strips.push({
          i,
          angle,
          a: project(x, z),
          b: project(nx, nz),
          depth: (nz + z) / 2,
        });
        x = nx;
        z = nz;
      }
      g.save();
      const shadowWidth = Math.max(2, length * 0.25 * bend);
      const shade = g.createLinearGradient(
        hinge - shadowWidth,
        0,
        hinge + shadowWidth,
        0,
      );
      shade.addColorStop(0, "transparent");
      shade.addColorStop(0.5, "rgba(51,40,26," + 0.13 * bend + ")");
      shade.addColorStop(1, "transparent");
      g.fillStyle = shade;
      g.fillRect(hinge - shadowWidth, h * top, shadowWidth * 2, ph);
      strips.sort((a, b) => a.depth - b.depth);
      for (const s of strips) {
        const face = Math.cos(s.angle) >= 0,
          img = face ? front : back;
        const x0 = Math.min(s.a[0], s.b[0]),
          dx = Math.abs(s.a[0] - s.b[0]) + 0.65;
        const u = (face === forward ? s.i : segments - 1 - s.i) / segments;
        g.drawImage(
          img,
          u * img.width,
          0,
          img.width / segments,
          img.height,
          x0,
          (s.a[1] + s.b[1]) * 0.5,
          dx,
          (s.a[2] + s.b[2]) * 0.5,
        );
        const dim = bend * (0.05 + 0.2 * (1 - Math.abs(Math.cos(s.angle))));
        g.fillStyle = "rgba(65,49,30," + dim + ")";
        g.fillRect(x0, (s.a[1] + s.b[1]) * 0.5, dx, (s.a[2] + s.b[2]) * 0.5);
      }
      g.restore();
    }
    function tick(now) {
      const elapsed = now - begin;
      g.clearRect(0, 0, w, h);
      if (elapsed >= duration + (count - 1) * delay) {
        stop();
        return;
      }
      const pages = [];
      for (let i = 0; i < count; i++) {
        const t = (elapsed - i * delay) / duration;
        if (t >= 0 && t <= 1) pages.push(t);
      }
      pages.sort((a, b) => Math.sin(a * Math.PI) - Math.sin(b * Math.PI));
      pages.forEach(drawLeaf);
      job.frame = requestAnimationFrame(tick);
    }
    tick(begin);
  }
  return { play, stop, paper };
})();

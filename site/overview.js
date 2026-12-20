const figure = document.querySelector(".signal");
const canvas = figure.querySelector("canvas");
const ctx = canvas.getContext("2d");
const reduced = matchMedia("(prefers-reduced-motion: reduce)");
let visible = false,
  frame = 0,
  previous = 0,
  phase = 0,
  width,
  height,
  count;

// A single folded sheet. The two folds drift independently while the
// tangent at the waist stays continuous across every filament.
function paint() {
  ctx.clearRect(0, 0, width, height);
  const t = phase,
    sway = Math.sin(t),
    lift = Math.cos(t * 0.73);
  const waist = 0.5 + 0.023 * sway,
    y = 0.5 + 0.062 * Math.sin(t * 0.86);
  const baseLeft = 0.236 + 0.021 * Math.sin(t * 0.77 + 0.6);
  const baseRight = 0.764 + 0.024 * Math.sin(t * 0.64 - 0.4);
  for (let line = 0; line < count; line++) {
    const u = line / (count - 1),
      k = 2 * u - 1;
    const bend = 1 - k * k;
    const left = baseLeft + k * (0.049 + 0.014 * lift);
    const right = baseRight + k * (0.046 + 0.014 * sway);
    const tilt = 0.066 * Math.cos(t + 2.3 * k);
    const a = 0.5 - 0.355 * k + 0.075 * sway;
    const b = 0.5 + 0.355 * k - 0.075 * lift;
    const l = 0.48 + 0.33 * k + 0.12 * bend + 0.052 * lift;
    const r = 0.52 - 0.33 * k - 0.12 * bend + 0.052 * sway;
    const mid = y + 0.043 * k + 0.083 * bend * lift;
    const slope = 0.121 * k + 0.109 * bend + tilt;
    ctx.globalAlpha = 0.23 + 0.51 * u + 0.11 * Math.cos(k * 4 - t);
    ctx.beginPath();
    ctx.moveTo(0, a * height);
    ctx.bezierCurveTo(
      left * 0.54 * width,
      a * height,
      (left - 0.082) * width,
      l * height,
      left * width,
      l * height,
    );
    ctx.bezierCurveTo(
      (left + 0.11) * width,
      l * height,
      (waist - 0.105) * width,
      (mid + slope) * height,
      waist * width,
      mid * height,
    );
    ctx.bezierCurveTo(
      (waist + 0.105) * width,
      (mid - slope) * height,
      (right - 0.11) * width,
      r * height,
      right * width,
      r * height,
    );
    ctx.bezierCurveTo(
      (right + 0.082) * width,
      r * height,
      (right + (1 - right) * 0.46) * width,
      b * height,
      width,
      b * height,
    );
    ctx.stroke();
  }
}
function resize() {
  width = canvas.clientWidth;
  height = canvas.clientHeight;
  if (!width || !height) return;
  const scale = Math.min(
    devicePixelRatio,
    2,
    Math.sqrt(1600000 / (width * height)),
  );
  canvas.width = Math.round(width * scale);
  canvas.height = Math.round(height * scale);
  ctx.setTransform(scale, 0, 0, scale, 0, 0);
  count = width < 620 ? 29 : 59;
  ctx.lineWidth = width < 620 ? 0.72 : 0.86;
  ctx.strokeStyle = getComputedStyle(figure).color;
  paint();
}
function tick(now) {
  if (previous) phase += Math.min(now - previous, 65) * 0.00048;
  previous = now;
  paint();
  frame = requestAnimationFrame(tick);
}
function sync() {
  cancelAnimationFrame(frame);
  previous = 0;
  const running = visible && !document.hidden && !reduced.matches;
  figure.classList.toggle("flowing", running);
  if (running) frame = requestAnimationFrame(tick);
}
resize();
new ResizeObserver(resize).observe(canvas);
new MutationObserver(resize).observe(document.documentElement, {
  attributes: true,
  attributeFilter: ["data-theme"],
});
new IntersectionObserver(([entry]) => {
  visible = entry.isIntersecting;
  sync();
}).observe(figure);
document.addEventListener("visibilitychange", sync);
reduced.addEventListener("change", sync);
for (const row of document.querySelectorAll(".record"))
  row.addEventListener("toggle", () => {
    if (row.open)
      for (const other of document.querySelectorAll(".record"))
        if (other !== row) other.open = false;
  });

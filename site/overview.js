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

// One travelling bundle. Sample its centre and spread once per column,
// then interpolate the strands without per-frame layout or DOM writes.
const columns = 160;
const centre = new Float32Array(columns + 1),
  spread = new Float32Array(columns + 1);
function paint() {
  ctx.clearRect(0, 0, width, height);
  for (let i = 0; i <= columns; i++) {
    const x = i / columns,
      a = 2 * Math.PI * x - phase;
    centre[i] =
      height *
      (0.5 + 0.195 * Math.sin(a) + 0.038 * Math.sin(2 * a + phase * 0.52));
    spread[i] =
      height *
      (0.146 +
        0.096 * Math.cos(a + 1.22) +
        0.017 * Math.sin(a * 2 - phase * 0.3));
  }
  for (let line = 0; line < count; line++) {
    const k = (2 * line) / (count - 1) - 1;
    ctx.globalAlpha = 0.26 + 0.42 * (1 - Math.abs(k));
    ctx.beginPath();
    for (let i = 0; i <= columns; i++)
      ctx.lineTo((i * width) / columns, centre[i] + k * spread[i]);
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
  count = width < 620 ? 24 : 44;
  ctx.lineWidth = width < 620 ? 0.64 : 0.78;
  ctx.strokeStyle = getComputedStyle(figure).color;
  paint();
}
function tick(now) {
  if (previous) phase += Math.min(now - previous, 65) * 0.00039;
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

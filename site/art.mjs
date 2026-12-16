// Vector drawings are built at compile time. All lines use the same 2:1 projection.
export const mark =
  '<path fill="currentColor" d="M2 12 16 4l14 8-7.3 4.2-6.7-3.9L9.2 16.2zM2 19.8l7.2-4.2 6.8 4 6.7-4 7.3 4.2-14 8.3z"/><path fill="currentColor" d="m11.1 16 4.9-2.8 4.9 2.8-4.9 2.9z"/>';
export const logo = `<svg class="mark" aria-hidden="true" viewBox="0 0 32 32">${mark}</svg>`;
export const favicon = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-4 -4 40 40" color="#fff"><rect x="-4" y="-4" width="40" height="40" fill="#2445ee" rx="7"/>${mark}</svg>`;
const rep = (n, fn) => Array.from({ length: n }, (_, i) => fn(i)).join("");
const blue = "#274bff",
  ink = "#17233c",
  white = "#fcfcf8";
const layer = (
  y,
  w,
  h,
  t,
  l,
  r,
  stroke = ink,
) => `<g transform="translate(0 ${y})" stroke="${stroke}" stroke-width="1.2" stroke-linejoin="round">
<path d="M-${w} 0 0 ${w / 2}v${h}l-${w}-${w / 2}Z" fill="${l}"/>
<path d="M${w} 0 0 ${w / 2}v${h}l${w}-${w / 2}Z" fill="${r}"/>
<path d="M-${w} 0 0 -${w / 2} ${w} 0 0 ${w / 2}Z" fill="${t}"/></g>`;
const vents = (w, y, c, num) =>
  rep(
    num,
    (i) =>
      `<path stroke="${c}" stroke-width="2" d="M${-w + 10 + i * 4} ${y + 5 + i * 2}v7"/>`,
  );
const light = (x, y, c) =>
  `<ellipse cx="${x}" cy="${y}" rx="2" ry="2.6" fill="${c}"/>`;
const line = (d, stroke, width = 1, attr = "") =>
  `<path d="${d}" fill="none" stroke="${stroke}" stroke-width="${width}" ${attr}/>`;
const symbols = [
  '<path d="M-23-9-9-17 8-10 24-18V10L9 18-9 11-23 18Z M-9-17V11M9-10V18"/>',
  '<path d="M-12-12-24 0-12 12M12-12 24 0 12 12M5-17-5 17"/>',
  '<path d="M0-10Q-12-20-24-17V12Q-11 10 0 18Q10 10 24 12V-17Q11-20 0-10V18M-19-9-7-5M8-5 19-9"/>',
];
function node(i, x, y, active) {
  const stroke = active ? blue : ink;
  return `<g transform="translate(${x} ${y})">
 ${layer(33, 80, 4, "url(#shade)", "url(#shade)", "url(#shade)", "none")}
 ${layer(18, 76, 9, white, "#d9dee7", "#c0c6d4")}
 ${layer(13, 70, 7, ink, ink, ink)}
 ${layer(0, 76, 16, white, "#f4f5f7", "#e0e4ec")}
 ${vents(76, 4, ink, 7)}${light(-12, 40, active ? blue : ink)}
 ${line("M10 40l56-28", ink, 4)}${line("M11 40l54-27", active ? blue : "#a5abb7", 2)}
 <g transform="matrix(1 .5 -1 .5 0 0)" fill="none" stroke="${stroke}" stroke-width="2.7" stroke-linejoin="round" stroke-linecap="round">
 ${symbols[i]}<rect x="-33" y="-33" width="66" height="66" rx="4" stroke-width=".7" stroke-dasharray="2 3"/></g>
 <g font-size="11" fill="${stroke}" letter-spacing="1"><text x="94" y="9">0${i + 1}</text>
 ${line("M85 1h-5", stroke)}</g></g>`;
}
function hub() {
  return `<g transform="translate(139 217)">
 ${layer(69, 115, 5, "url(#shade)", "url(#shade)", "url(#shade)", "none")}
 ${layer(47, 105, 11, "#96b1ff", "#e6eaff", "#b8caff")}
 ${layer(36, 100, 11, ink, ink, "#162489")}
 ${layer(23, 105, 16, "#b6c6fa", "#ebf1ff", "#c8d4ff")}
 ${vents(105, 28, ink, 13)}
 ${light(-17, 75, blue)}${light(-25, 71, blue)}
 ${layer(15, 99, 8, ink, ink, "#142481")}
 ${layer(-4, 105, 20, blue, "#173bdc", "#102eb2", "#172780")}
 ${line("M-105-4 0 48.5 105-4", "#8fa8ff", 1)}
 <g transform="matrix(1 .5 -1 .5 0 -4)" color="#fff">
 <rect x="-44" y="-44" width="88" height="88" rx="7" stroke="#a3b9ff" stroke-width=".8" fill="none"/>
 <g transform="scale(2) translate(-16 -16)">${mark}</g></g>
 ${rep(8, (i) => line(`M${-92 + i * 4} ${8 + i * 2}v8`, "#8fa8ff", 1.4))}
 ${line("M15 52.5l77-38.5", "#9db0fd", 1.5)}
 ${rep(3, (i) => light(-14 - 7 * i, 52 - 3.5 * i, white))}
 </g>`;
}
export function drawing() {
  const paths = [
    "M194 264L276 223Q292 215 292 197V173Q292 154 310 145L437 81",
    "M197 279L298 228Q319 218 339 228L372 244Q389 253 403 246L457 219",
    "M164 314L225 284Q241 276 259 285L373 342Q389 350 406 342L458 316",
  ];
  return `<svg xmlns="http://www.w3.org/2000/svg" class="plate" viewBox="0 0 600 452" role="img" aria-labelledby="fig-title fig-desc"><title id="fig-title">A home agent negotiating with three providers</title><desc id="fig-desc">The home agent sends terms to three providers. Only the selected top provider receives the task.</desc>
 <defs>
  <pattern id="plate-dots" width="20" height="20" patternUnits="userSpaceOnUse"><circle cx="1" cy="1" r=".83" fill="#a6aec2"/></pattern>
  <pattern id="shade" patternUnits="userSpaceOnUse" width="4" height="4"><path d="M0 2h4" stroke="#3b4b6d" stroke-width=".85"/></pattern>
  <radialGradient id="fade"><stop offset=".5" stop-color="white"/><stop offset="1" stop-color="white" stop-opacity="0"/></radialGradient>
  <mask id="dotmask"><ellipse cx="295" cy="220" rx="360" ry="265" fill="url(#fade)"/></mask>
 </defs>
 <g font-family="Google Sans Code, monospace">
 <path d="M0 0h600v452H0z" fill="url(#plate-dots)" mask="url(#dotmask)" opacity=".7"/>
 <g stroke="#bfc7d0" stroke-width=".9" fill="none" stroke-dasharray="4 5">
 <path d="M8 212 412 10M3 288 294 433M66 370 521 142M204 134 548 306M337 52 595 181M264 424 566 273M463 12V420M139 131V387"/></g>
 ${[
   [65, 144],
   [538, 144],
   [538, 352],
   [139, 369],
   [301, 65],
   [280, 420],
 ]
   .map(([x, y]) => line(`M${x - 4} ${y}h8m-4-4v8`, "#9ba4b6"))
   .join("")}
 ${paths.map((p, i) => `<g>${line(p, i ? "#344056" : blue, i ? 3.6 : 6)}${line(p, i ? "#f9fafa" : "#b5c9ff", i ? 1.7 : 2)}${line(p, i ? "#52647a" : blue, i ? 2 : 4, 'stroke-dasharray="6 330" class="pulse"')}</g>`).join("")}
 ${node(0, 463, 65, true)}${node(1, 463, 200, false)}${node(2, 463, 331, false)}
 ${hub()}
 <g font-size="11.5" font-weight="500" fill="${ink}" letter-spacing=".7">
 ${line("M34 122H118L139 143V160", ink)}<circle cx="139" cy="160" r="2" fill="${ink}"/>
 <text x="34" y="113">HOME AGENT</text>
 ${line("M288 53H348L397 78", blue)}<circle cx="397" cy="78" r="2.5" fill="${blue}"/>
 <text x="288" y="44" fill="${blue}">SELECTED</text>
 ${line("M277 395H355L396 374", ink)}
 <text x="277" y="412">PROVIDERS</text>
 </g></g></svg>`;
}

import { readFileSync } from "node:fs";

// The brand files are the original outlined combination and symbol.
const symbol = readFileSync(
  new URL("brand/symbol.svg", import.meta.url),
  "utf8",
);
export const favicon = symbol
  .replace(
    'width="840" height="520" viewBox="0 0 840 520"',
    'width="64" height="64" viewBox="-104 -264 1048 1048"',
  )
  .replace(
    /<path /,
    '<style>rect{fill:#131211}path{fill:white}@media(prefers-color-scheme:dark){rect{fill:white}path{fill:#131211}}</style><rect x="-104" y="-264" width="1048" height="1048" rx="270"/><path ',
  );

// A series of sections between the two discs, drawn once at build time.
// The central opening is a reference to the negative space in the symbol.
export function drawing(count = 73, ink = "#173eff") {
  const lines = Array.from({ length: count }, (_, i) => {
    const u = i / (count - 1) - 0.5;
    const t = 1 - 4 * u * u;
    const radius = 184;
    const x = 262 * u;
    const rx = radius - 118 * t;
    const ry = radius - 38 * t;
    return `<ellipse rx="${rx.toFixed(2)}" ry="${ry.toFixed(2)}" transform="translate(${x.toFixed(2)} 0) rotate(${(180 * u).toFixed(2)})"/>`;
  });
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-320 -190 640 380" fill="none" stroke="${ink}" stroke-width="1.42">${lines.join("")}</svg>`;
}

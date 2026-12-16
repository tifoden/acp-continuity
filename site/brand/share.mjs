// Run node brand/share.mjs from site/ to refresh the Open Graph image.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { drawing } from "../art.mjs";
import { launch } from "../tests/browser.mjs";

function font(name) {
  const path = `../node_modules/@fontsource-variable/${name}/files/${name}-latin-wght-normal.woff2`;
  const bytes = readFileSync(new URL(path, import.meta.url));
  return `@font-face { font-family: ${name}; font-weight: 100 900;
    src: url(data:font/woff2;base64,${bytes.toString("base64")}) format("woff2"); }`;
}

const logo = readFileSync(new URL("acp.svg", import.meta.url), "utf8");
const browser = await launch();
try {
  const page = await browser.newPage({
    viewport: { width: 1200, height: 630 },
  });
  await page.setContent(`<!doctype html><html lang="en">
    <style>
      ${font("google-sans-flex")}
      ${font("inter")}
      body { margin: 0; background: white; color: #111214 }
      header svg { position: absolute; left: 70px; top: 60px; width: 316px; height: auto }
      main { position: absolute; left: 70px; top: 192px }
      h1 { margin: 0 0 20px -7px; font: 510 208px/1 google-sans-flex; letter-spacing: -.065em }
      p { margin: 0; font: 420 30px/1.34 inter; letter-spacing: -.03em; color: #34373c }
      aside svg { position: absolute; width: 576px; right: 58px; top: 164px }
    </style>
    <header>${logo}</header>
    <main><h1>ACP</h1><p>An open protocol for delegating<br>work across AI services.</p></main>
    <aside>${drawing()}</aside>
  </html>`);
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({
    path: fileURLToPath(new URL("../share.png", import.meta.url)),
  });
} finally {
  await browser.close();
}

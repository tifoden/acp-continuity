// node tests/home.mjs [https://example.org/project/]
import assert from "node:assert/strict";
import { once } from "node:events";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { extname } from "node:path";

import { languages } from "../languages.mjs";
import { launch } from "./browser.mjs";

const types = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript",
  ".css": "text/css",
  ".svg": "image/svg+xml",
  ".woff2": "font/woff2",
};
const server = createServer(async (req, res) => {
  const path = new URL(req.url, "http://localhost").pathname;
  if (/^\/acp\/[a-zA-Z0-9./_-]*$/.test(path) && !path.includes("..")) {
    const route = path.slice(5) + (path.endsWith("/") ? "index.html" : "");
    try {
      const bytes = await readFile(
        new URL("../dist/" + route, import.meta.url),
      );
      return res
        .writeHead(200, {
          "Content-Type": types[extname(route)] || "application/octet-stream",
        })
        .end(bytes);
    } catch {
      // Missing assets must fail, even if the landing page exists.
    }
  }
  res.writeHead(404).end();
});

async function preview() {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  return "http://127.0.0.1:" + server.address().port + "/acp/";
}

async function fits(page) {
  const width = page.viewportSize().width;
  const actual = await page.evaluate(
    () => document.documentElement.scrollWidth,
  );
  assert(actual <= width, `${page.url()} is ${actual}px wide at ${width}px`);
}

async function checkBrand(page, cdp, base) {
  assert.equal(await page.locator(".top .brand").innerText(), "ACP Continuity");
  assert.equal(await page.title(), "ACP Continuity — Agent Coordination Protocol");
  assert.equal(await page.locator('meta[property="og:site_name"]').getAttribute("content"), "ACP Continuity");
  const logo = page.locator(".top .brand img");
  await logo.waitFor();
  assert.deepEqual(
    await logo.evaluate((img) => [
      img.currentSrc,
      img.naturalWidth,
      img.naturalHeight,
    ]),
    [new URL("assets/symbol.svg", base).href, 840, 520],
  );
  const heading = page.locator(".home h1");
  assert.equal(
    await heading.innerText(),
    await page.evaluate(() =>
      [window.acpText.headingA, window.acpText.headingB].join("\n"),
    ),
  );
  await page.evaluate(() => document.fonts.ready);
  // A computed family alone would miss fallback to a system font.
  const { root } = await cdp.send("DOM.getDocument");
  async function rendered(selector, family) {
    const { nodeId } = await cdp.send("DOM.querySelector", {
      nodeId: root.nodeId,
      selector,
    });
    const { fonts } = await cdp.send("CSS.getPlatformFontsForNode", { nodeId });
    assert(
      fonts.some((f) => f.isCustomFont && f.familyName === family),
      `${page.url()} ${selector} did not use ${family}`,
    );
  }
  await rendered(
    (await page.locator("html").getAttribute("lang")) === "en"
      ? ".home h1"
      : ".label-line b",
    "Google Sans Flex",
  );
  // The non-English paragraphs may consist entirely of CJK characters.
  if ((await page.locator("html").getAttribute("lang")) === "en")
    await rendered(".opening p", "Inter");
  assert.match(
    await page
      .locator(".opening p")
      .evaluate((p) => getComputedStyle(p).fontFamily),
    /^"?Inter"?(?:,|$)/,
  );
}

async function visit(browser, base, width) {
  const page = await browser.newPage({ viewport: { width, height: 850 } });
  page.setDefaultTimeout(12000);
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("response", (r) => {
    if (r.status() >= 400) errors.push(r.status() + " " + r.url());
  });
  await page.context().route("**/*", (route) => {
    const request = route.request();
    if (request.method() === "GET" && request.url().startsWith(base.href))
      return route.continue();
    errors.push("Unexpected request " + request.method() + " " + request.url());
    return route.abort();
  });
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "clipboard", {
      value: {
        writeText: async (value) => {
          window.copied = value;
        },
      },
    });
  });
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("DOM.enable");
  await cdp.send("CSS.enable");
  for (const { path, lang, wire } of languages) {
    const url = new URL(path, base);
    await page.goto(url.href);
    assert.equal(await page.locator("html").getAttribute("lang"), lang);
    await checkBrand(page, cdp, base);
    assert.equal(await page.locator(".signal img").count(), 0);
    const wave = page.locator(".signal canvas");
    assert.equal(await wave.count(), 1);
    if (lang === "en") {
      await page.emulateMedia({ reducedMotion: "no-preference" });
      await wave.scrollIntoViewIfNeeded();
      await page.waitForSelector(".signal.flowing");
      const pixels = () => wave.evaluate((el) => el.toDataURL());
      const first = await pixels();
      await page.waitForFunction(
        (data) => document.querySelector(".wave").toDataURL() !== data,
        first,
      );
      await page
        .locator("footer")
        .evaluate((el) => el.scrollIntoView({ behavior: "instant" }));
      await page.waitForSelector(".signal:not(.flowing)");
      await page.emulateMedia({ reducedMotion: "reduce" });
      await wave.scrollIntoViewIfNeeded();
      await page.waitForSelector(".signal:not(.flowing)");
      const still = await pixels();
      await page.waitForTimeout(120);
      assert(still === (await pixels()));
      await page.emulateMedia({ reducedMotion: "no-preference" });
    }
    const toggle = page.locator(".theme");
    await toggle.click();
    assert.equal(
      await page.locator("html").getAttribute("data-theme"),
      "light",
    );
    await toggle.click();
    assert.equal(await page.locator("html").getAttribute("data-theme"), "dark");

    await fits(page);
    assert.equal(await page.locator(".record").count(), 4);
    for (let i = 0; i < 4; i++) {
      const record = page.locator(".record").nth(i);
      if (i) await record.locator("summary").click();
      await record.locator(".account").waitFor();
      assert.equal(await page.locator(".record[open]").count(), 1);
      assert.doesNotMatch(
        await record.innerText(),
        /Grok|Devin|Restful Booker|PayU|그록|데빈/i,
      );
      assert.equal(await record.locator("dd").count(), 4);
      await fits(page);
    }
    assert.equal(
      await page
        .locator(".records a")
        .first()
        .evaluate((a) => a.href),
      new URL("playground/", url).href,
    );
    assert.deepEqual(errors, []);
    console.log("PASS", width, lang, "brand, theme, case studies");
  }
  await page.close();
}

const base = new URL(process.argv[2] || (await preview()));
if (!base.pathname.endsWith("/")) base.pathname += "/";
const browser = await launch();
try {
  for (const width of [320, 390, 1280]) await visit(browser, base, width);
} finally {
  await browser.close();
  if (server.listening) server.close();
}

// Run against the static build at a project prefix, or pass a deployed site URL.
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
  const pathname = new URL(req.url, "http://localhost").pathname;
  if (/^\/acp\/[a-zA-Z0-9./-]*$/.test(pathname) && !pathname.includes("..")) {
    const route =
      pathname.slice(5) + (pathname.endsWith("/") ? "index.html" : "");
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
      /* No fallback to the home page. */
    }
  }
  res.writeHead(404).end();
});

async function preview() {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  return "http://127.0.0.1:" + server.address().port + "/acp/";
}
const base = new URL(process.argv[2] || (await preview()));
const errors = [];
async function visit(browser, width) {
  const page = await browser.newPage({ viewport: { width, height: 850 } });
  page.setDefaultTimeout(12000);
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("response", (r) => {
    if (r.status() >= 400) errors.push(r.status() + " " + r.url());
  });
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "clipboard", {
      value: {
        writeText: async (v) => {
          window.copied = v;
        },
      },
    });
  });
  const find = (sel) => page.locator(sel);
  async function fits() {
    await page.evaluate(() => document.fonts.ready);
    assert(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
      page.url() + " overflows at " + width,
    );
  }
  async function ready() {
    await find("#run:enabled").waitFor();
    await find("#peers button").first().waitFor();
    await fits();
  }
  async function payload() {
    return JSON.parse(await find("#payload").textContent()).message.parts[0]
      .data;
  }
  for (const [i, language] of languages.entries()) {
    const { path, lang, wire } = language;
    const next = languages[(i + 1) % languages.length];
    const url = new URL(path, base);
    await page.goto(url.href);
    await fits();
    assert.equal(await find("html").getAttribute("lang"), lang);
    await page.keyboard.press("/");
    const term = await page.evaluate(() => window.acpText.quickstart);
    await find("#search").fill(term);
    await find("#matches a[aria-current]").waitFor();
    await find("#search").dispatchEvent("keydown", {
      key: "Enter",
      isComposing: true,
      bubbles: true,
    });
    assert(await find("#lookup").isVisible());
    await page.keyboard.press("Enter");
    await page.waitForURL(new URL("docs/", url).href);
    await fits();
    const link = find("article h2 .anchor").first();
    const anchor = await link.getAttribute("href");
    await link.focus();
    await page.keyboard.press("Enter");
    await page.waitForURL(new URL("docs/" + anchor, url).href);
    await find(".languages summary").click();
    await find(`.languages a[lang="${next.lang}"]`).click();
    await page.waitForURL(new URL(next.path + "docs/" + anchor, base).href);
    assert(await find(anchor).count());
    await fits();
    await page.goto(new URL("playground/", url).href);
    await find("#practice").click();
    await ready();
    assert.equal(await find("#task-language").inputValue(), wire);
    assert.equal(await find("#answer").getAttribute("lang"), wire);
    await find("#scenario").selectOption("code");
    await ready();
    await find("#task-language").selectOption(next.wire);
    await ready();
    await find("#fast").check();
    await ready();
    await find("#trace button").first().click();
    assert.equal((await payload()).locale, next.wire);
    assert.equal(await find("#answer").getAttribute("lang"), next.wire);
    await find("#peers button").last().click();
    if (next.wire !== "en") assert.equal((await payload()).reason, "locale");
    await find("#share").uncheck();
    await ready();
    assert.equal(await find(".candidate.winner").count(), 0);
    await find("#share-link").click();
    const shared = await page.evaluate(() => window.copied);
    assert.equal(
      shared,
      new URL(`playground/?scenario=code&task=${next.wire}&share=0&fast=1`, url)
        .href,
    );
    await page.goto(shared);
    await ready();
    assert.equal(await find(".candidate.winner").count(), 0);
    assert.equal(await find("#scenario").inputValue(), "code");
    assert.equal(await find("#task-language").inputValue(), next.wire);
    assert(await find("#fast").isChecked());
    await find("#reset").click();
    await ready();
    assert.equal(await find("#task-language").inputValue(), wire);
    assert.equal(await find(".candidate.winner b").textContent(), "Atlas");
    console.log(
      "PASS",
      width,
      lang,
      "search, section switching, negotiation, sharing and reset",
    );
  }
  await page.close();
}
const browser = await launch();
try {
  for (const width of [390, 1280]) await visit(browser, width);
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
  if (server.listening) server.close();
}

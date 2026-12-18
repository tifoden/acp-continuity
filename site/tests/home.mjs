// node tests/home.mjs [https://example.org/project/]
import assert from "node:assert/strict";
import { once } from "node:events";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { extname } from "node:path";
import Ajv2020 from "ajv/dist/2020.js";
import { languages } from "../languages.mjs";
import { launch } from "./browser.mjs";

const schema = new URL("../../spec/profile.schema.json", import.meta.url);
const ajv = new Ajv2020();
const validate = ajv.compile(JSON.parse(await readFile(schema, "utf8")));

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
  const logo = page.locator(".top .brand img");
  await logo.waitFor();
  assert.deepEqual(
    await logo.evaluate((img) => [
      img.currentSrc,
      img.naturalWidth,
      img.naturalHeight,
    ]),
    [new URL("assets/acp.svg", base).href, 5554, 520],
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

const ops = ["propose", "offer", "accept", "result"];
async function checkMessages(page, wire) {
  const details = page.locator("details#show-messages");
  await details.locator("summary").click();
  const code = details.locator(".wire-view pre code");
  const copy = details.locator(".wire-view button.copy");
  let requestId, offerId;
  for (const [i, op] of ops.entries()) {
    await details.locator(`button[data-step="${op}"]`).click();
    const source = await code.textContent();
    const body = JSON.parse(source);
    assert(validate(body), ajv.errorsText(validate.errors));
    const { messageId, parts } = body.message;
    const data = parts[0].data;
    assert.equal(data.op, op);
    if (i % 2) assert.equal(data.inReplyTo, requestId);
    else requestId = messageId;
    if (op === "propose" || op === "offer") assert.equal(data.locale, wire);
    if (op === "offer") offerId = data.offerId;
    if (op === "accept" || op === "result") assert.equal(data.offerId, offerId);
    if (op === "accept")
      assert.deepEqual(Object.keys(data.context), ["district"]);
    await copy.click();
    assert.equal(await page.evaluate(() => window.copied), source);
    await fits(page);
  }
  await details.locator("summary").click();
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
  const district = page.locator('input[type="checkbox"]#give-district');
  const speed = page.locator('input[type="checkbox"]#prefer-fast');
  const link = page.locator("#full-example");
  const steps = page.locator("#show-messages button[data-step]");
  for (const { path, lang, wire } of languages) {
    const url = new URL(path, base);
    await page.goto(url.href);
    assert.equal(await page.locator("html").getAttribute("lang"), lang);
    await checkBrand(page, cdp, base);
    const toggle = page.locator(".theme");
    await toggle.click();
    assert.equal(
      await page.locator("html").getAttribute("data-theme"),
      "light",
    );
    await toggle.click();
    assert.equal(await page.locator("html").getAttribute("data-theme"), "dark");

    async function checkSelection(selected, share, fast) {
      await page.locator(`#walkthrough[data-selected="${selected}"]`).waitFor();
      assert.deepEqual(
        await page
          .locator("[data-recipient][aria-current]")
          .evaluateAll((rows) => rows.map((row) => row.dataset.recipient)),
        share ? [selected] : [],
      );
      assert.equal(await district.isChecked(), share);
      assert.equal(await speed.isChecked(), fast);
      // Revoking permission must remove the previous accept and result.
      assert.deepEqual(
        await steps.allTextContents(),
        share ? ops : ops.slice(0, 2),
      );
      const target = new URL(await link.evaluate((a) => a.href));
      assert.deepEqual(Object.fromEntries(target.searchParams), {
        scenario: "places",
        task: wire,
        share: share ? "1" : "0",
        fast: fast ? "1" : "0",
      });
      target.search = "";
      assert.equal(target.href, new URL("playground/", url).href);
      await fits(page);
    }

    await page.locator("#give-district:enabled").waitFor();
    await checkSelection("Atlas", true, false);
    await checkMessages(page, wire);
    for (const scenario of ["research", "code", "places"]) {
      await page.locator('[data-sample="' + scenario + '"]').click();
      await page.waitForFunction(
        () => !document.getElementById("walkthrough").hasAttribute("aria-busy"),
      );
      assert.equal(
        new URL(await link.evaluate((a) => a.href)).searchParams.get(
          "scenario",
        ),
        scenario,
      );
      assert((await page.locator("#response-text").textContent()).length > 0);
      await fits(page);
    }
    await speed.check();
    await checkSelection("Relay", true, true);
    await district.uncheck();
    await checkSelection("none", false, true);
    await district.check();
    await checkSelection("Relay", true, true);
    await speed.uncheck();
    await checkSelection("Atlas", true, false);
    await district.uncheck();
    await checkSelection("none", false, false);
    assert.deepEqual(errors, []);
    console.log(
      "PASS",
      width,
      lang,
      "home, selection, playground links and messages",
    );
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

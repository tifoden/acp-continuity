// node tests/portal.mjs [https://example.org/project/]
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { extname } from "node:path";
import { languages } from "../languages.mjs";
import { launch } from "./browser.mjs";

const types = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript",
  ".json": "application/json",
  ".css": "text/css",
  ".svg": "image/svg+xml",
  ".woff2": "font/woff2",
};
const server = createServer(async (req, res) => {
  const path = new URL(req.url, "http://localhost").pathname;
  if (/^\/acp\/[a-zA-Z0-9./-]*$/.test(path) && !path.includes("..")) {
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
      // Missing files must fail even when the home page exists.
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
if (!base.pathname.endsWith("/")) base.pathname += "/";

const directions = {
  card: "Card",
  propose: "Request",
  accept: "Request",
  offer: "Reply",
  decline: "Reply",
  result: "Reply",
  error: "Error",
};
const sdks = ["python", "typescript", "go", "rust", "java", "swift"];

async function json(page, path) {
  const response = await page.request.get(new URL(path, base).href, {
    maxRedirects: 0,
  });
  assert.equal(response.status(), 200, path);
  return response.json();
}

async function checkBodies(page) {
  const select = page.locator("#direction");
  const editor = page.locator("#body-json");
  const output = page.locator("#body-result");
  async function check(direction, body, status, name) {
    await select.selectOption(direction);
    await editor.fill(body);
    assert.equal(await output.textContent(), "", "clear previous validation");
    await page.locator("#validate").click();
    assert.equal(await output.getAttribute("data-result"), status, name);
    assert.ok((await output.textContent()).trim(), name);
  }

  const fixtures = {};
  for (const [name, kind] of Object.entries(directions)) {
    const body = await json(page, "wire/fixtures/" + name + ".json");
    fixtures[name] = body;
    await check(kind, JSON.stringify(body), "pass", name);
  }
  // Binding vectors require a transcript and policy. This UI checks one body.
  const vectors = await json(page, "wire/fixtures/negative.json");
  const shapes = vectors.filter((v) => v.check === "shape");
  assert.ok(shapes.length >= 25);
  for (const { name, fixture, pointer, value } of shapes) {
    const body = structuredClone(fixtures[fixture]);
    const path = pointer
      .slice(1)
      .split("/")
      .map((s) => s.replaceAll("~1", "/").replaceAll("~0", "~"));
    const key = path.pop();
    const parent = path.reduce((obj, part) => obj[part], body);
    parent[key] = value;
    await check(directions[fixture], JSON.stringify(body), "fail", name);
  }

  const request = JSON.stringify(fixtures.propose);
  await check("Reply", request, "fail", "request in reply mode");
  await check("Request", request.slice(0, -1), "fail", "truncated JSON");
  // The final key would mask the first in a permissive JSON parser.
  const duplicate = '{"mess\\u0061ge":null,' + request.slice(1);
  await check("Request", duplicate, "fail", "escaped duplicate key");
  await page.locator("#load-example").click();
  assert.equal(await output.getAttribute("data-result"), "pass");
  assert.deepEqual(JSON.parse(await editor.inputValue()), fixtures.propose);
  console.log(
    "PASS",
    Object.keys(fixtures).length,
    "fixtures,",
    shapes.length,
    "schema rejections, wrong direction, truncated and duplicate JSON",
  );
}

async function checkReports(page) {
  const summary = page.locator("#report-summary");
  const checks = page.locator("#checks");
  async function upload(body, status, name) {
    const file = page.locator("#report-file");
    await file.setInputFiles({
      name: "local.json",
      mimeType: "application/json",
      buffer: Buffer.from(body),
    });
    // The input resets after File.arrayBuffer() and the synchronous render.
    await page.waitForFunction(
      () => !document.querySelector("#report-file").value,
    );
    assert.equal(await summary.getAttribute("data-result"), status, name);
    assert.ok((await summary.textContent()).trim(), name);
  }
  for (const [role, key] of [
    ["home", "python"],
    ["provider", "provider"],
  ]) {
    const report = await json(page, "wire/evidence/" + key + ".json");
    const groups = new Set(report.assertions.map((a) => a.case)).size;
    await page.locator("#" + role + "-example").click();
    assert.equal(await checks.locator('[data-result="pass"]').count(), groups);
    await upload(JSON.stringify(report), "pass", role);
    assert.equal(await checks.locator('[data-result="pass"]').count(), groups);

    const partial = structuredClone(report);
    partial.assertions.pop();
    partial.passed--;
    await upload(
      JSON.stringify(partial),
      "partial",
      role + " missing assertion",
    );
    assert.equal(await checks.locator('[data-result="partial"]').count(), 1);

    const failed = structuredClone(report);
    failed.assertions[0].passed = false;
    failed.passed--;
    failed.failed++;
    await upload(JSON.stringify(failed), "fail", role + " failing assertion");
    assert.equal(await checks.locator('[data-result="fail"]').count(), 1);
    assert.ok(
      (await checks.textContent()).includes(failed.assertions[0].assertion),
    );

    const repeated = structuredClone(report);
    repeated.assertions[1] = repeated.assertions[0];
    const unknown = structuredClone(report);
    unknown.assertions[0].case = "<b>untrusted-case</b>";
    for (const [name, body] of [
      [
        "false totals",
        JSON.stringify({ ...failed, passed: report.passed, failed: 0 }),
      ],
      ["duplicate assertion", JSON.stringify(repeated)],
      ["unknown case", JSON.stringify(unknown)],
      ["duplicate key", '{"suite":"bogus",' + JSON.stringify(report).slice(1)],
      ["malformed JSON", "{"],
      ["oversized file", JSON.stringify(report).padEnd(1048577)],
    ]) {
      await upload(body, "fail", name);
      assert.equal(
        await checks.textContent(),
        "",
        name + " must clear old rows",
      );
      assert.ok(!(await summary.textContent()).includes("untrusted-case"));
    }
  }
  console.log(
    "PASS home and provider report import, missing, failed and invalid assertions",
  );
}

async function checkRegistry(page) {
  const search = page.locator("#entry-query");
  const locale = page.locator("#entry-locale");
  const kind = page.locator("#entry-kind");
  const visible = page.locator("#listings .listing:visible");
  async function matches(n) {
    assert.equal(await visible.count(), n);
    assert.equal(
      parseInt(await page.locator("#matches-count").textContent(), 10),
      n,
    );
    assert.equal(await page.locator("#none-found").isVisible(), n === 0);
  }
  await kind.selectOption("sandbox");
  const catalog = await json(page, "registry/catalog.json");
  const sandboxes = catalog.entries.filter((e) => e.kind === "sandbox");
  await matches(sandboxes.flatMap((e) => e.skills).length);
  await search.fill("  CODE.Review  ");
  await matches(3);
  await locale.selectOption("ko");
  await matches(2);
  for (const row of await visible.all()) {
    const link = new URL(await row.locator("a").evaluate((a) => a.href));
    assert.equal(link.pathname, new URL("../playground/", page.url()).pathname);
    assert.equal(link.searchParams.get("task"), "ko");
    assert.equal(link.searchParams.get("scenario"), "code");
  }
  await search.fill("Index");
  await matches(0);
  await locale.selectOption("");
  await matches(3);
  await search.fill("org.example.places.search.v1");
  await kind.selectOption("provider");
  assert.equal(
    await page.locator('#listings [data-kind="sandbox"]:visible').count(),
    0,
  );
  if (!catalog.entries.some((e) => e.kind === "provider")) await matches(0);
  await kind.selectOption("sandbox");
  await matches(3);
}

async function checkEvidence(page, full) {
  const rows = page.locator(".sdkLine");
  assert.equal(await rows.count(), sdks.length);
  assert.equal(
    await rows.nth(0).locator("pre code").textContent(),
    "python3 -m pip install acp-continuity==0.4.0a1",
  );
  assert.equal(
    await rows.nth(1).locator("pre code").textContent(),
    "npm install https://github.com/tifoden/acp-continuity/releases/download/npm-v0.4.0-draft.2/acp-continuity-client-0.4.0-draft.2.tgz",
  );
  for (const sdk of sdks) {
    const row = rows.filter({
      has: page.getByRole("heading", {
        name: new RegExp("^" + sdk + "$", "i"),
      }),
    });
    const path = "wire/evidence/" + sdk + ".json";
    const link = row.locator('a[href$=".json"]');
    assert.equal(await link.evaluate((a) => a.href), new URL(path, base).href);
    if (!full) continue;
    const report = await json(page, path);
    assert.equal(report.suite, "acp-continuity-home");
    assert.equal(report.failed, 0);
    assert.ok(report.assertions.every((a) => a.passed === true));
    assert.equal(report.assertions.length, report.passed);
    assert.equal(
      (await link.textContent()).trim(),
      report.passed + " / " + report.passed,
    );
  }
  const path = "wire/evidence/six-clients.json";
  const link = page.locator('a[href$="six-clients.json"]');
  assert.equal(await link.evaluate((a) => a.href), new URL(path, base).href);
  if (full) {
    const { cases } = await json(page, path);
    for (const sdk of sdks) {
      const matches = cases.filter((c) => c.home === sdk);
      assert.deepEqual(matches.map((c) => c.provider).sort(), [
        "python",
        "typescript",
      ]);
      assert.ok(
        matches.every((c) => c.lookup === "pass" && c.localeRefusal === "pass"),
      );
    }
  }
}

async function visit(page, { path, lang }, width) {
  const url = new URL(path, base);
  const full = width === 1280 && lang === "en";
  await page.goto(url.href);
  assert.equal(
    await page.locator(".evidence-note a").getAttribute("href"),
    "evidence/",
  );
  if (width === 390) await page.locator(".menubtn").click();
  await page.locator('header nav:visible a[href$="/interop/"]:visible').click();
  for (const section of [
    "interop",
    "registry",
    "sdks",
    "process",
    "evidence",
  ]) {
    const link = page.locator('.toolNav a[href$="/' + section + '/"]');
    if (section !== "interop") await link.click();
    await page.waitForURL(new URL(section + "/", url).href);
    assert.equal(await link.getAttribute("aria-current"), "page");
    assert.equal(await page.locator("html").getAttribute("lang"), lang);
    await page.evaluate(() => document.fonts.ready);
    assert.ok(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
      page.url() + " overflows at " + width,
    );
    if (section === "interop") {
      for (const id of ["#body-result", "#report-summary"]) {
        assert.equal(
          await page.locator(id).getAttribute("data-result"),
          "pass",
        );
      }
      if (full) {
        const requests = [];
        const observe = (request) => requests.push(request.resourceType());
        page.on("request", observe);
        await checkBodies(page);
        await checkReports(page);
        page.off("request", observe);
        assert.deepEqual(requests, [], "local checks must stay in the browser");
      }
    } else if (section === "registry") {
      await checkRegistry(page);
    } else if (section === "sdks") {
      await checkEvidence(page, full);
    } else if (section === "evidence") {
      assert.equal(await page.locator(".bench").count(), 6);
      assert.equal(await page.locator("#routing h3").count(), 4);
      assert.equal(await page.locator('#routing a[href$="docs/bridge/"]').count(), 1);
      assert.equal(await page.locator('#routing a[href$="/benchmark.json"]').count(), 1);
      assert.equal(await page.locator("#poppy h3").count(), 3);
      const packet = "wire/acp-spec-0.1.zip";
      assert.equal(await page.locator('#spec-only a[href$=".zip"]').count(), 1);
      if (full) {
        const zip = await page.request.get(new URL(packet, base).href);
        const digest = await page.request.get(new URL(packet + ".sha256", base).href);
        assert.equal(zip.status(), 200);
        assert.equal(digest.status(), 200);
        assert.equal(createHash("sha256").update(await zip.body()).digest("hex"),
          (await digest.text()).split(" ")[0]);
        const result = await json(page, "wire/evidence/spec-only.json");
        assert.equal(result.operator, "project");
        assert.equal(result.pairings.length, 12);
        assert.equal(result.concurrent.executions, 1);
        assert.equal(result.controls["python-clean"].badLookup, "uncertain");
      }
      assert.equal(
        await page.locator('.bench a[href$="/pull/2662"]').count(),
        1,
      );
      assert.equal(
        await page.locator('.tools a[href$="/docs/TRUST.md"]').count(),
        1,
      );
      assert.equal(
        await page.locator('.tools a[href$="/discussions/1"]').count(),
        2,
      );
    } else {
      assert.ok(await page.locator(".proposal").count());
    }
  }
  await page.locator('#poppy a[href$="docs/poppy/"]').click();
  await page.waitForURL(new URL("docs/poppy/", url).href);
  assert.equal(await page.locator("html").getAttribute("lang"), lang);
  const guide = await page.locator("article").innerText();
  for (const field of ["acp_actions", "quoted_terms", "acp_prepare", "acp_status", "DPoP", "PS384"]) {
    assert.ok(guide.includes(field), field);
  }
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  console.log(
    "PASS",
    width,
    lang,
    "portal navigation, registry filters and SDK links",
  );
}

const browser = await launch();
try {
  const errors = [];
  for (const width of [1280, 390]) {
    const page = await browser.newPage({ viewport: { width, height: 850 } });
    page.setDefaultTimeout(12000);
    page.on("pageerror", (error) => errors.push(error.message));
    page.on("response", (r) => {
      if (r.status() >= 400) errors.push(r.status() + " " + r.url());
    });
    for (const language of languages) await visit(page, language, width);
    await page.close();
  }
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
  if (server.listening) server.close();
}

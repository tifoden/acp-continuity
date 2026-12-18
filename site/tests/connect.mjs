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
const browser = await launch();
try {
  for (const { path, lang } of languages) {
    const width = lang === "ko" || lang === "en" ? 1310 : 375;
    const page = await browser.newPage({ viewport: { width, height: 850 } });
    const errors = [],
      calls = [];
    page.on("pageerror", (e) => errors.push(e.message));
    page.on("request", (request) => {
      if (new URL(request.url()).hostname === "mcp.deepwiki.com")
        calls.push(request.method());
    });
    const live = !!process.env.LIVE_LOOKUP;
    if (!live)
      await page.route("https://mcp.deepwiki.com/**", async (route) => {
        const { id, method, params } = route.request().postDataJSON();
        const headers = { "Access-Control-Allow-Origin": "*" };
        let result;
        if (method === "initialize")
          result = {
            capabilities: { tools: {} },
            protocolVersion: params.protocolVersion,
          };
        if (method === "notifications/initialized")
          return route.fulfill({ headers, status: 202, body: "" });
        if (method === "tools/list")
          result = {
            tools: [
              {
                name: "read_wiki_structure",
                inputSchema: {
                  type: "object",
                  properties: { repoName: { type: "string" } },
                  required: ["repoName"],
                },
              },
            ],
          };
        if (method === "tools/call")
          result = {
            content: [
              {
                type: "text",
                text: "Available pages for modelcontextprotocol/python-sdk:\n- 1 Overview\n- 1.1 Sample",
              },
            ],
          };
        return route.fulfill({ headers, json: { jsonrpc: "2.0", id, result } });
      });
    await page.goto(new URL(path + "docs/connect/", base).href);
    const root = page.locator("#connect-example"),
      input = root.locator("#public-subject");
    await input.waitFor({ timeout: 8000 });
    const setup = page.locator("#route-setup");
    for (const [i, keyword] of [
      "read_wiki_structure",
      "acp_result",
      "acp_claim",
    ].entries()) {
      await setup.locator("select").selectOption(String(i));
      const text = await setup.locator("textarea").inputValue();
      assert(text.includes(keyword) && text.length <= 1000);
      assert.equal(await setup.locator("textarea").isEditable(), false);
      const link = setup.locator("a");
      if (i === 2) assert.equal(await link.count(), 0);
      else {
        const url = new URL(await link.getAttribute("href"));
        assert.equal(url.protocol, "grokbot:");
        assert.equal(url.searchParams.get("text"), text);
      }
      assert.equal(calls.length, 0);
    }
    const submit = root.locator("form .button");
    await root.getByText("@instagram", { exact: true }).click();
    await submit.click();
    await root.locator("a[href='https://muse.ai/']").waitFor({ timeout: 7000 });
    assert.equal(calls.length, 0);
    assert(
      (await root.locator(".lookup-result p").innerText()).includes(
        "@instagram",
      ),
    );
    const urlField = root.locator("#post-return");
    await urlField.fill("https://www.threads.com/@wrong/post/12345");
    assert.equal(await root.locator("a[href^='grokbot:']").count(), 0);
    await urlField.fill(
      "https://www.threads.com/@instagram/post/Df5MmLBm0O7?tracking=strip",
    );
    const draft = decodeURIComponent(
      await root.locator("a[href^='grokbot:']").getAttribute("href"),
    );
    assert(draft.endsWith("/@instagram/post/Df5MmLBm0O7"));
    assert.equal(calls.length, 0);
    await input.fill("../private");
    await submit.click();
    assert.equal(calls.length, 0);
    await input.fill("modelcontextprotocol/python-sdk");
    await submit.click();
    await page.waitForFunction(
      () =>
        document.querySelector("#connect-example .button")?.disabled === false,
      undefined,
      { timeout: 33000 },
    );
    const result = await root.locator(".lookup-result").innerText();
    assert.match(result, /DeepWiki/, result);
    const digest = (
      await root.locator(".lookup-result pre").textContent()
    ).match(/SHA-256 ([0-9a-f]{64})/)[1];
    assert.equal(calls.filter((c) => c === "POST").length, 4);
    const { exchange, decisions } = JSON.parse(
      await root.locator("pre").last().textContent(),
    );
    assert.equal(decisions.filter((d) => d.reason === "selected").length, 1);
    const docs = exchange.map((packet) => packet.body.message.parts[0].data);
    assert.deepEqual(
      docs.map((d) => d.op),
      ["propose", "offer", "accept", "result"],
    );
    assert(!JSON.stringify(docs.slice(0, 2)).includes("python-sdk"));
    assert.deepEqual(docs[2].input, {
      subject: "modelcontextprotocol/python-sdk",
    });
    assert.deepEqual(errors, []);
    for (const size of [width, width === 375 ? 1310 : 375]) {
      await page.setViewportSize({ width: size, height: 850 });
      assert(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      );
      if (process.env.ACP_SHOTS && lang === "ko") {
        await root.scrollIntoViewIfNeeded();
        await page.screenshot({
          path: process.env.ACP_SHOTS + "/sample" + size + ".png",
        });
      }
    }
    console.log(
      "PASS",
      lang,
      live ? "live" : "offline",
      "single adapter + disclosure trace + response",
      digest,
    );
    await page.close();
    if (live && lang === "ko") break;
  }
} finally {
  await browser.close();
  server.close();
}

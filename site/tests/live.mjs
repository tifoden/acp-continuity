// Run against the static build at a project prefix, or pass a deployed site URL.
import assert from "node:assert/strict";
import { once } from "node:events";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { extname } from "node:path";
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
import { buildSync } from "esbuild";
import { randomUUID } from "node:crypto";
const { outputFiles } = buildSync({
  entryPoints: ["../sdk/typescript/src/provider.ts"],
  bundle: true,
  platform: "node",
  format: "esm",
  write: false,
});
const { Provider } = await import(
  "data:text/javascript;base64," +
    Buffer.from(outputFiles[0].contents).toString("base64")
);
const id = "org.example.lookup.v1";
const servers = [],
  calls = [],
  errors = [];
for (const etaMs of [300, 90]) {
  const token = randomUUID(),
    requests = [];
  const provider = new Provider({
    name: "Example",
    skills: [
      {
        id,
        description: "Test",
        etaMs,
        requiredContext: ["city"],
        handler: (input, context) => {
          calls.push(etaMs);
          return { input, context };
        },
      },
    ],
    credentials: [{ token, principal: "test", skills: [id] }],
  });
  let handle;
  const peer = createServer((req, res) => {
    res.setHeader("Access-Control-Allow-Origin", base.origin);
    res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
    res.setHeader(
      "Access-Control-Allow-Headers",
      "Authorization, Content-Type, A2A-Version, A2A-Extensions",
    );
    if (req.method === "OPTIONS") return res.writeHead(204).end();
    assert.equal(
      req.headers.authorization,
      req.method === "GET" ? undefined : "Bearer " + token,
    );
    requests.push(req.method);
    handle(req, res);
  });
  peer.listen(0, "127.0.0.1");
  await once(peer, "listening");
  const origin = "http://127.0.0.1:" + peer.address().port;
  handle = provider.handler(origin, { allowLoopback: true });
  servers.push({ origin, peer, token, requests });
}
const browser = await launch();
try {
  for (const width of [390, 1280]) {
    const page = await browser.newPage({ viewport: { width, height: 860 } });
    page.on("pageerror", (err) => errors.push(err.message));
    page.setDefaultTimeout(5000);
    const click = (id) => page.locator("#" + id).click();
    const visible = (id) => page.locator("#" + id).waitFor();
    await page.goto(new URL("playground/", base).href);
    await click("add");
    for (const [i, s] of servers.entries()) {
      s.requests.length = 0;
      await page.locator(".origin").nth(i).fill(s.origin);
      await page.locator(".token").nth(i).fill(servers[0].token);
    }
    await click("discover");
    assert.equal(servers[0].requests.length, 0);
    await page.locator(".token").nth(1).fill(servers[1].token);
    await click("discover");
    await visible("terms");
    assert.equal(await page.inputValue("#skill"), id);
    await click("propose");
    await visible("work");
    await page.fill(
      "#input",
      JSON.stringify({ query: "private-example", args: [1, true] }),
    );
    await page.fill("#context", '{"city":"Seoul","extra":true}');
    await click("review");
    assert(!(await page.isVisible("#approve")));
    await page.fill("#context", '{"city":"Seoul"}');
    await click("review");
    await visible("approve");
    assert(
      (await page.textContent("#destination")).includes(servers[1].origin),
    );
    await page.fill("#context", '{"city":"Busan"}');
    assert(!(await page.isVisible("#approve")));
    await click("review");
    await click("cancel");
    for (const s of servers) assert.deepEqual(s.requests, ["GET", "POST"]);
    await click("propose");
    await visible("work");
    await page.fill("#context", '{"city":"Busan"}');
    await click("review");
    await click("approve");
    await visible("output");
    assert.deepEqual(calls.splice(0), [90]);
    assert.deepEqual(JSON.parse(await page.textContent("#returned")), {
      input: { query: "private-example", args: [1, true] },
      context: { city: "Busan" },
    });
    assert.deepEqual(servers[0].requests, ["GET", "POST", "POST"]);
    assert.deepEqual(servers[1].requests, ["GET", "POST", "POST", "POST"]);
    const download = page.waitForEvent("download");
    await click("save");
    const data = await readFile(await (await download).path(), "utf8");
    assert.equal(JSON.parse(data).checks.length, 7);
    for (const value of [
      "private-example",
      "Busan",
      ...servers.map((s) => s.token),
    ])
      assert(!data.includes(value));
    assert(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    );
    await click("clear");
    assert.equal(await page.inputValue(".token"), "");
    console.log(
      "PASS",
      width,
      "external origins, discovery, policy, consent, read, export",
    );
    await page.locator(".origin").fill(servers[0].origin);
    await page.locator(".token").fill(randomUUID());
    await page.route("**/acp/message:send", (route) =>
      route.fulfill({
        status: 200,
        contentType: "application/a2a+json",
        headers: { "Access-Control-Allow-Origin": base.origin },
        body: '{"message":{}}',
      }),
    );
    await click("discover");
    await visible("terms");
    await click("propose");
    await page.locator("#events details[open]").waitFor();
    assert.match(await page.textContent("#events"), /Schema/);
    assert(!(await page.isVisible("#work")));
    await page.close();
  }
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
  for (const s of servers) s.peer.close();
  server.close();
}

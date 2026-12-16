// Build site/ and cache Python 3.13 + mcp==2.3.0 with uv before this offline check.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { basename } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { launch } from "../../site/tests/browser.mjs";

const cwd = fileURLToPath(new URL(".", import.meta.url));
let stage = "launch browser";

async function withServer(demo, run, arithmeticOnly = false) {
  stage = "start isolated " + (demo ? "demo" : "personal") + " relay";
  const child = spawn(
    "uv",
    [
      "run",
      "--no-project",
      "--with",
      "mcp==2.3.0",
      "--python",
      "3.13",
      "python",
      "-B",
      "connect.py",
      ...(demo ? ["--demo"] : []),
      ...(arithmeticOnly ? ["--arithmetic-only"] : []),
    ],
    {
      cwd,
      env: { ...process.env, UV_OFFLINE: "1" },
      stdio: ["ignore", "pipe", "ignore"],
    },
  );
  const closed = new Promise((resolve) => child.once("close", resolve));
  const lines = createInterface({ input: child.stdout });
  try {
    const url = await new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error("Timeout")), 15000);
      child.on("error", reject);
      lines.once("close", () => {
        clearTimeout(timeout);
        reject(new Error("Relay exited"));
      });
      lines.on("line", (line) => {
        const link = line.match(
          /http:\/\/127\.0\.0\.1:\d+\/#key=[A-Za-z0-9_-]+$/,
        );
        if (link) {
          clearTimeout(timeout);
          resolve(new URL(link[0]));
        }
      });
    });
    await run(url);
  } finally {
    lines.close();
    child.kill("SIGINT");
    const fallback = setTimeout(() => child.kill("SIGKILL"), 12000);
    const exit = await closed;
    clearTimeout(fallback);
    assert.equal(exit, 0);
  }
}

async function fit(page) {
  await page.evaluate(() => document.fonts.ready);
  assert(
    await page.evaluate(() => {
      const root = document.documentElement;
      return (
        root.scrollWidth <= root.clientWidth &&
        [...document.querySelectorAll("dialog[open]")].every(
          (d) => d.scrollWidth <= d.clientWidth,
        )
      );
    }),
  );
}

async function checkPage(browser, url, width, run) {
  const context = await browser.newContext({
    viewport: { width, height: 850 },
    serviceWorkers: "block",
  });
  try {
    const page = await context.newPage();
    page.setDefaultTimeout(12000);
    const violations = [];
    const owner = url.hash.slice(5);
    page.on("pageerror", () => violations.push("script error"));
    page.on("response", (r) => {
      if (r.status() >= 400) violations.push("HTTP " + r.status());
    });
    page.on("console", (msg) => {
      if (msg.type() === "error" || msg.text().includes(owner))
        violations.push("console error");
    });
    // Keep both the launch link and the MCP settings off disk and the system clipboard.
    await page.addInitScript(() => {
      window.cspErrors = 0;
      document.addEventListener("securitypolicyviolation", () => {
        window.cspErrors++;
      });
      Object.defineProperty(navigator, "clipboard", {
        value: {
          writeText: async (text) => {
            if (window.blockCopy)
              throw new DOMException("Blocked", "NotAllowedError");
            window.copy = text;
          },
        },
      });
    });
    await page.route("**/*", async (route) => {
      const request = route.request(),
        target = new URL(request.url()),
        headers = request.headers();
      const admin = target.pathname.startsWith("/admin/");
      if (
        target.origin !== url.origin ||
        target.hash ||
        target.search ||
        target.href.includes(owner) ||
        request.postData()?.includes(owner) ||
        headers.referer ||
        (admin
          ? headers.authorization !== "Bearer " + owner
          : headers.authorization)
      ) {
        violations.push("misdirected request");
        return route.abort();
      }
      await route.continue();
    });
    await page.goto(url.href);
    await page.locator("#workspace").waitFor();
    assert(page.url() === url.origin + "/");
    assert(!(await page.content()).includes(owner));
    await fit(page);
    await run(page, url.origin);
    await fit(page);
    assert.equal(await page.evaluate(() => window.cspErrors), 0);
    assert.deepEqual(violations, []);
  } finally {
    await context.close();
  }
}

async function demo(page) {
  assert.equal(await page.locator("#mode").textContent(), "Local demo");
  for (const [domain, agent, expected] of [
    ["coding", "Orca Bot", "42"],
    [
      "research",
      "Grok Bot",
      "An Agent Card describes an agent’s skills, endpoints and authentication requirements.",
    ],
  ]) {
    stage = "run " + domain + " at " + page.viewportSize().width + "px";
    await page.selectOption("#domain", domain);
    assert.equal(await page.textContent("#target"), agent);
    await page.click("#example");
    const typed = await page.inputValue("#question");
    await page.click("#send");
    await page.locator("#approve").waitFor();
    assert.equal(await page.textContent("#status"), "Pending");
    assert.equal(await page.textContent("#incoming"), typed);
    const sender = domain === "coding" ? "Grok Bot" : "Orca Bot";
    assert.equal(await page.textContent("#route"), sender + " → " + agent);
    await fit(page);
    await page.click("#approve");
    await page.waitForFunction(
      (answer) => document.querySelector("#answer").textContent === answer,
      expected,
    );
    assert.equal(await page.textContent("#status"), "Completed");
    assert.equal(
      await page.textContent("#attribution"),
      "Answer from " + agent,
    );
    await fit(page);
  }
}

async function arithmeticDemo(page) {
  stage = "check restricted demo questions";
  await page.selectOption("#domain", "research");
  assert.match(await page.textContent("#sharing"), /Arithmetic only/);
  for (const question of [
    "What does MCP stand for?",
    "100000000 * 2",
    "2 / 3",
  ]) {
    await page.fill("#question", question);
    assert(await page.isDisabled("#send"));
  }
  await page.fill("#question", "");
  await page.click("#example");
  assert.equal(await page.inputValue("#question"), "17 + 25");
  await page.click("#send");
  await page.click("#approve");
  await page.locator("#answer-block").waitFor();
  assert.equal(await page.textContent("#answer"), "42");
}

async function deniedClipboard(page) {
  stage = "check private copy fallback";
  await page.evaluate(() => {
    window.copy = null;
    window.blockCopy = true;
  });
  await page.click("#copy-config");
  assert.match(await page.textContent("#clipboard"), /Ctrl\+C/);
  // A synthetic copy must not receive any configuration, even on the focused button.
  assert(
    await page.evaluate(() => {
      const clipboardData = new DataTransfer();
      document.activeElement.dispatchEvent(
        new ClipboardEvent("copy", {
          bubbles: true,
          cancelable: true,
          clipboardData,
        }),
      );
      window.blockCopy = false;
      return !window.copy && !clipboardData.types.length;
    }),
  );
  await page.focus("#setup .close");
  assert.equal(await page.textContent("#clipboard"), "");
}

async function connector(page, base, agent) {
  stage = "copy " + agent + " setup";
  await page.locator("[data-agent=" + agent + "]").click();
  await page.locator("#copy-config").waitFor();
  await fit(page);
  await page.evaluate(() => {
    window.copy = null;
  });
  await page.click("#copy-config");
  await page.waitForFunction(() => !!window.copy);
  const { args } = JSON.parse(await page.evaluate(() => window.copy))
    .mcpServers["acp-connect"];
  assert.equal(args.at(-2), "--profile");
  assert.equal(basename(args.at(-1)), agent + ".json");
  const { url, token } = JSON.parse(await readFile(args.at(-1), "utf8"));
  assert(url === base + "/call" && !!token);
  assert(!(await page.content()).includes(token));
  if (agent === "orca") await deniedClipboard(page);
  await page.click("#setup .close");
  return async (action, args = {}) => {
    const response = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer " + token,
      },
      redirect: "error",
      signal: AbortSignal.timeout(8000),
      body: JSON.stringify({ action, args }),
    });
    assert.equal(response.status, 200);
    return response.json();
  };
}

async function personal(page, base) {
  assert.equal(await page.textContent("#mode"), "Personal relay");
  const grok = await connector(page, base, "grok");
  const orca = await connector(page, base, "orca");
  stage = "request owner approval";
  const question = "<b>What is 17 + 25?</b>",
    answer = "<i>42</i>";
  const requestId = randomUUID();
  const request = await grok("delegate", {
    domain: "coding",
    question,
    request_id: requestId,
  });
  assert.equal(request.status, "pending");
  const job = { job_id: request.id };
  assert.equal((await orca("claim", job)).status, "empty");
  await page.click("#pending");
  await page.locator("#approve").waitFor();
  assert.equal(await page.textContent("#incoming"), question);
  assert.equal(await page.locator("#incoming *").count(), 0);
  await fit(page);
  stage = "approve and complete";
  await page.click("#approve");
  await page.waitForFunction(
    () => document.querySelector("#status").textContent === "Queued",
  );
  const claim = await orca("claim", job);
  assert.equal(claim.question, question);
  assert(!("request_id" in claim));
  const receipt = await orca("complete", { ...job, answer });
  assert(!("request_id" in receipt));
  const result = await grok("result", job);
  assert.equal(result.answer, answer);
  assert.equal(result.request_id, requestId);
  await page.locator("#answer-block").waitFor();
  assert.equal(await page.textContent("#answer"), answer);
  assert.equal(await page.locator("#answer *").count(), 0);
  assert.equal(await page.textContent("#status"), "Completed");
}

try {
  const browser = await launch();
  try {
    await withServer(true, async (url) => {
      for (const width of [390, 1280]) {
        await checkPage(browser, url, width, demo);
        console.log("PASS", width, "local arithmetic and Agent Card");
      }
    });
    await withServer(false, (url) => checkPage(browser, url, 390, personal));
    console.log(
      "PASS private setup, owner approval, agent claim and literal reply",
    );
    await withServer(
      true,
      (url) => checkPage(browser, url, 390, arithmeticDemo),
      true,
    );
    console.log("PASS arithmetic-only examples and validation");
  } finally {
    await browser.close();
  }
} catch {
  // A browser diagnostic may contain the private bootstrap URL or a credential.
  console.error("Console check failed during " + stage + ".");
  process.exitCode = 1;
}

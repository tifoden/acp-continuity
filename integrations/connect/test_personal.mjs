// Browser checks use the actual loopback app. No user account or tunnel.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { createInterface } from "node:readline";
import { launch } from "../../site/tests/browser.mjs";
const cwd = fileURLToPath(new URL(".", import.meta.url));
const child = spawn(
  "uv",
  [
    "run",
    "--offline",
    "--no-project",
    "--python",
    "3.13",
    "--with",
    "mcp==2.3.0",
    "--with",
    "certifi==2026.11.20",
    "python",
    "-B",
    "-u",
    "-c",
    "import personal; personal.main(launch=print)",
  ],
  { cwd, stdio: ["ignore", "pipe", "ignore"] },
);
const lines = createInterface({ input: child.stdout });
const stopped = new Promise((resolve) => child.once("close", resolve));
let browser,
  stage = "startup";
try {
  const url = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(Error()), 15000);
    lines.once("line", (line) => {
      clearTimeout(timer);
      resolve(line);
    });
  });
  assert.ok(/^http:\/\/127\.0\.0\.1:\d+\/#key=/.test(url));
  browser = await launch();
  for (const [locale, width] of [
    ["ko-KR", 1200],
    ["en-US", 375],
  ]) {
    stage = "new request " + locale;
    const page = await browser.newPage({
      locale,
      viewport: { width, height: 830 },
    });
    const errors = [];
    page.on("pageerror", (err) => errors.push(err));
    await page.goto(url);
    const service = page.locator(".row select");
    await service.waitFor({ timeout: 8000 });
    assert.ok(!page.url().includes("key"));
    assert.equal(
      await page.locator("#language").inputValue(),
      locale.slice(0, 2),
    );
    const fits = async () =>
      assert.ok(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      );
    await fits();
    if (process.env.ACP_SHOTS)
      await page.screenshot({
        path: process.env.ACP_SHOTS + "/" + locale + ".png",
        fullPage: true,
      });
    await service.selectOption("reference");
    await page.locator(".row input").fill("Observatory");
    await page.locator(".primary").click();
    stage = "request " + locale;
    const reply = page.locator("textarea");
    await reply.waitFor({ timeout: 8000 });
    await page.locator("summary").click();
    assert.match(await page.locator("pre").innerText(), /Observatory/);
    await reply.fill("A public answer <b>no markup<\/b>");
    await page.locator(".actions").last().getByRole("button").click();
    stage = "reply " + locale;
    await page
      .getByText("A public answer", { exact: false })
      .waitFor({ timeout: 8000 });
    assert.equal(await page.locator("pre b").count(), 0);
    await fits();
    await page.reload();
    await page.locator(".strip button").click();
    await service.waitFor({ timeout: 8000 });
    await page.close();
    assert.equal(errors.length, 0);
  }
  console.log(
    "PASS ACP Connect desktop and mobile · two languages, review, resume and stop",
  );
} catch {
  console.error("Failed at " + stage);
  process.exitCode = 1;
} finally {
  await browser?.close();
  lines.close();
  child.kill("SIGTERM");
  const fallback = setTimeout(() => child.kill("SIGKILL"), 8000);
  await stopped;
  clearTimeout(fallback);
}

import assert from "node:assert/strict";
import { launch } from "../../../site/tests/browser.mjs";
import { controls } from "./browser.mjs";
const browser = await launch();
try {
  const origin = "https://company.invalid";
  const context = await browser.newContext();
  await context.route("**/*", (route) =>
    route.fulfill({
      contentType: "text/html",
      body: `
<form id="f" data-poppy-user-step="submission">
<input id="public"><input id="private" data-poppy-user-step="interaction">
<button id="submit">Buy</button></form>
<button id="outside" form="f">Submit</button>
<form data-poppy-user-step="unknown" id="g"></form>
<input id="other" form="g">
<label for="private" id="label">Private</label>`,
    }),
  );
  const { page, host } = await controls(context, origin, true);
  await page.goto(origin);
  const owner = () => page.evaluate(() => navigator.poppy.controller);
  assert.equal(await owner(), "agent");
  assert.ok((await host.act("#public", "fill", "demo")).done);
  for (const selector of [
    "#private",
    "#outside",
    "#submit",
    "#other",
    "#label",
  ]) {
    assert.ok(
      (
        await host.act(
          selector,
          selector === "#private" || selector === "#other" ? "fill" : "click",
          "refused",
        )
      ).handoff,
    );
    assert.equal(await owner(), "user");
    await assert.rejects(host.act("#public", "fill", "bad"));
    await assert.rejects(host.visit("/"));
    await page.reload();
    assert.equal(await owner(), "user");
    await host.resume();
    assert.equal(await owner(), "agent");
  }
  await assert.rejects(host.visit("https://other.invalid"));
  await host.close();
  console.log("Chromium browser-control checks passed");
} finally {
  await browser.close();
}

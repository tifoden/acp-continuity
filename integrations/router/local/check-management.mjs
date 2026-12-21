import { launch } from "../../../site/tests/browser.mjs";
import { manage } from "./manage.mjs";
import { options, save } from "./core.mjs";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
const b = await launch();
try {
  for (const width of [360, 1280]) {
    const file = join(
      mkdtempSync(join(tmpdir(), "acp-manager-")),
      "review.json",
    );
    save(file, [
      { source: { id: "1/reference" }, tool: "search", signature: "stub" },
    ]);
    const m = await manage(file, {
      recent: () => [
        {
          provider: "1/reference",
          fields: 2,
          kind: "static",
          stage: "destination",
          at: "12:00",
          ms: 10,
          ok: 1,
          checked: 1,
        },
      ],
    });
    try {
      const p = await b.newPage({ viewport: { width, height: 800 } });
      await p.goto(m.url);
      await p.locator("main").waitFor({ timeout: 3000 });
      assert.equal(await p.locator("#summary progress").count(), 1);
      await p.locator("summary").click();
      await p.getByLabel("Shared skill ID").fill("org.example.search.v1");
      await p.getByLabel("Input key").fill("q");
      await p.getByLabel("Maximum fee").fill("0");
      await p.getByLabel("Record local metadata").check();
      assert(
        await p.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      );
      if (process.env.ACP_TEST_SCREEN)
        await p.screenshot({
          path: process.env.ACP_TEST_SCREEN + "/" + width + ".png",
        });
      await p.locator("#save").click();
      await p.waitForFunction(
        () => document.querySelector("output").innerText.startsWith("Saved"),
        null,
        { timeout: 3000 },
      );
      assert.equal(options(file).policy.maxPriceMicros, 0);
      assert.equal(options(file).policy.history, true);
      assert.equal(options(file).grants[0].map.argument, "q");
      console.log("PASS", width);
      await p.close();
    } finally {
      m.close();
    }
  }
} finally {
  await b.close();
}

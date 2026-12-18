import { connect } from "./client.mjs";
import { checkEvents } from "./events.mjs";
import fs from "node:fs";
import assert from "node:assert/strict";
import { launch } from "../../../site/tests/browser.mjs";
const origin = "https://www.cliffside-retail.com",
  clientId = process.env.POPPY_CLIENT_ID,
  redirect = new URL("/poppy/callback", clientId).href;
const who = origin + "/api/whoami",
  stock = origin + "/api/products/stormline-shell/inventory";
const c = await connect({
  origin,
  clientId,
  key: fs.readFileSync(".private/poppy.pem"),
  apis: [who, stock],
  extensions: ["browser-control"],
});
const identity = async () => (await c.api(who)).json();
const first = await identity();
assert.ok(first.session_id && first.client_id === clientId && !first.signed_in);
assert.ok((await c.api(stock)).ok);
console.log(
  "Signed anonymous session and inventory OK",
  c.capabilities.extensions,
);
await checkEvents(c);
const browser = await launch();
try {
  const anonymous = await c.join(browser);
  await anonymous.visit("/sizes");
  assert.ok(!(await anonymous.act("body")).text.includes("Shoe size"));
  await anonymous.close();
  console.log("Anonymous browser could not read sizes");
  const page = await browser.newPage();
  const flow = c.signIn(redirect, "orders:read poppy:browser-sign-in");
  assert.ok(new URL(flow.url).origin === origin);
  await page.goto(flow.url);
  assert.ok(new URL(page.url()).origin === origin);
  assert.match(
    await page.locator("body").innerText(),
    /Any username and password work/,
  );
  await page.getByLabel("Username").fill("acp-" + crypto.randomUUID());
  await page.getByLabel("Password", { exact: true }).fill(crypto.randomUUID());
  await page
    .getByRole("button", { name: "Sign in", exact: true })
    .last()
    .click();
  await page.getByRole("button", { name: "Allow", exact: true }).click();
  await page
    .waitForURL((u) => u.origin + u.pathname === redirect, { timeout: 12000 })
    .catch(() => {
      throw Error("Missing callback");
    });
  await flow.finish(page.url());
  console.log("Token exchange OK");
  const user = await identity();
  assert.ok(
    user.signed_in &&
      user.session_id === first.session_id &&
      user.user_id === first.user_id,
  );
  await c.refresh();
  assert.ok((await identity()).signed_in);
  console.log("Account continuity and refresh OK");
  const host = await c.join(browser, { signedIn: true });
  assert.equal(await host.visit("/sizes"), 200);
  const { text } = await host.act("body");
  assert.ok(
    text.includes("session is signed in") && text.includes("Shoe size"),
  );
  console.log("Browser session and scoped page OK");
  await host.close();
} finally {
  await browser.close();
  await c.revoke();
}
assert.ok(!(await identity()).signed_in);
console.log("Signed out");
const stays = "https://stays.poppysandbox.dev";
const rooms = stays + "/rooms";
const hotel = await connect({
  origin: stays,
  origins: [stays, "https://auth.stays.poppysandbox.dev"],
  clientId,
  key: fs.readFileSync(".private/poppy.pem"),
  apis: [rooms],
});
assert.ok(hotel.capabilities.apis.some((api) => api.type === "openapi"));
const result = await (await hotel.api(rooms)).json();
assert.ok(Array.isArray(result.rooms));
console.log("Stays discovery and signed room search OK");

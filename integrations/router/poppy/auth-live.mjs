// Fixed public demo hosts only. Never substitute a real account or phone.
import assert from "node:assert/strict";
import { randomInt } from "node:crypto";
import { readFileSync } from "node:fs";
import { connect } from "./client.mjs";
import { blindRoot, blindService } from "./blind.mjs";
const clientId = process.env.POPPY_CLIENT_ID;
const origin = "https://www.cliffside-retail.com",
  url = origin + "/mcp";
const privateKey = readFileSync(".private/poppy.pem");
async function load(name, usage) {
  return crypto.subtle.importKey(
    "jwk",
    JSON.parse(readFileSync(".private/" + name)),
    { name: "RSA-PSS", hash: "SHA-384" },
    true,
    [usage],
  );
}
let permits = 5;
const key = await blindRoot(
  await load("blind.public", "verify"),
  blindService(await load("blind.key", "sign"), () => permits-- > 0),
);
const c = await connect({
  origin,
  key,
  clientId,
  apis: [url, origin + "/api/whoami"],
});
try {
  const f = await c.mediated("orders:read", {
    phone: "41555501" + randomInt(10, 100),
  });
  await f.finish("123456");
  assert.ok((await (await c.api(origin + "/api/whoami")).json()).signed_in);
  console.log(
    "Cliffside signed-in identity verified using blind PS384 and mediated grant",
  );
  const send = await c.mcp(url, { signedIn: true });
  const init = await send({
    jsonrpc: "2.0",
    id: 1,
    method: "initialize",
    params: {
      protocolVersion: "2025-11-25",
      clientInfo: { name: "ACP Interoperability", version: "1" },
      capabilities: {},
    },
  });
  assert.ok((await init.json()).result?.serverInfo);
  await send({ jsonrpc: "2.0", method: "notifications/initialized" });
  const response = await send({
    jsonrpc: "2.0",
    id: 2,
    method: "tools/list",
    params: {},
  });
  assert.ok(
    (await response.json()).result.tools.some(
      (x) => x.name === "plan_trip_gear",
    ),
  );
  console.log("Resource-scoped MCP discovery OK");
} finally {
  await c.revoke();
}
const site = "https://stays.poppysandbox.dev";
const st = await connect({
  origin: site,
  origins: [site, "https://auth.stays.poppysandbox.dev"],
  clientId,
  key: privateKey,
  dpop: true,
});
const auth = await st.signIn(
  new URL("/poppy/callback", clientId).href,
  "stays:read stays:write",
  { pushed: true },
);
assert.ok(new URL(auth.url).searchParams.has("request_uri"));
console.log(
  "Stays accepted PAR with DPoP. No account sign-in or booking attempted.",
);

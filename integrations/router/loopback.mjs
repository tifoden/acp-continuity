// Test transport for the two SDK clients in verify.py. Never accepts a real key.
import { createHash, randomBytes } from "node:crypto";
import { createServer } from "node:http";
import { transition } from "./inbox.mjs";
import { grants } from "./routes.mjs";
import { serve } from "./server.mjs";

const token = () => randomBytes(32).toString("hex");
const digest = (key) => createHash("sha256").update(key).digest("hex");
const home = token(),
  receiver = token(),
  owner = token();
const env = {
  OWNER_HASH: digest(owner),
  HOME_HASH: digest(home),
  MUSE_HASH: digest(receiver),
};
const only = grants.filter(
  (r) => r.transport === "inbox" && r.receiver === "MUSE_HASH",
);
only[0].observe = only[0].personal = only[0].executeObserved = true;
if (process.argv.includes("--operations")) only[0].operations = true;
const state = { jobs: [] };
const exchange = (_, op, data) => transition(state, op, data);
const server = createServer(async (req, res) => {
  if (
    req.headers.host !== address ||
    !["/mcp", "/receiver/mcp", "/owner", "/operations"].includes(req.url)
  ) {
    res.writeHead(403).end();
    return;
  }
  try {
    const request = new Request("https://test.invalid" + req.url, {
      headers: req.headers,
      method: req.method,
      ...(req.method === "POST" ? { body: req, duplex: "half" } : {}),
    });
    const response = await serve(request, env, only, exchange, 0);
    res.writeHead(response.status, Object.fromEntries(response.headers));
    res.end(Buffer.from(await response.arrayBuffer()));
  } catch {
    res.writeHead(500).end();
  }
});
let address;
server.listen(0, "127.0.0.1", () => {
  address = "127.0.0.1:" + server.address().port;
  // Send temporary credentials only over the private parent process pipe.
  if (process.stdout.isTTY) return server.close();
  console.log(JSON.stringify({ address, home, receiver, owner }));
});
process.stdin.resume();
process.stdin.on("end", () => server.close());
setTimeout(() => process.exit(1), 30000).unref();

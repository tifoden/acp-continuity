// Run with Node.js 22+ after installing https://github.com/tifoden/acp-continuity/releases/download/npm-v0.4.0-draft.2/acp-continuity-client-0.4.0-draft.2.tgz.
// Disposable read-only example. Only synthetic inputs belong here.
import { Provider } from "acp-continuity-client";
import { randomUUID } from "node:crypto";
import { createServer } from "node:http";

const site = process.env.PLAYGROUND_ORIGIN || "https://tifoden.github.io";
const token = randomUUID();
const id = "org.example.lookup.v1";
const provider = new Provider({
  name: "Browser interoperability fixture",
  credentials: [{ token, principal: "test", skills: [id] }],
  skills: [
    {
      id,
      description: "Echo a synthetic query",
      handler: ({ query }) => ({ value: query }),
    },
  ],
});
const server = createServer();
server.listen(0, "127.0.0.1", () => {
  const origin = "http://127.0.0.1:" + server.address().port;
  const handle = provider.handler(origin, { allowLoopback: true });
  server.on("request", (req, res) => {
    if (
      req.headers.host !== new URL(origin).host ||
      req.headers.origin !== site
    )
      return res.writeHead(403).end();
    res.setHeader("Access-Control-Allow-Origin", site);
    res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
    res.setHeader(
      "Access-Control-Allow-Headers",
      "Authorization, Content-Type, A2A-Version, A2A-Extensions",
    );
    if (req.method === "OPTIONS") return res.writeHead(204).end();
    handle(req, res);
  });
  console.log("Origin", origin);
  console.log("Disposable local token", token);
  console.log("Stop with Ctrl+C to invalidate this token.");
});

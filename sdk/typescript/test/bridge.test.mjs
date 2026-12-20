import test from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import { createServer } from "node:http";
import { once } from "node:events";
import { mkdtempSync, writeFileSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openJournal } from "../cli/journal.mjs";
import { invoke } from "../cli/upstream.mjs";

const run = promisify(execFile),
  home = mkdtempSync(join(tmpdir(), "acp-node-"));
const cli = fileURLToPath(new URL("../bridge.mjs", import.meta.url)),
  peer = fileURLToPath(new URL("./peer.mjs", import.meta.url));
const args = join(home, "args.json"),
  log = join(home, "calls");
writeFileSync(args, '{"message":"hello"}');
function bridge(...args) {
  return run(process.execPath, [cli, "--retention", "60", ...args], {
    env: { HOME: home, USERPROFILE: home, PATH: home },
    timeout: 10000,
  });
}
test("Node alone reads MCP stdio, rejects write hints and requires an interactive approval", async () => {
  const call = ["--", "" + process.execPath, peer, log];
  for (const mode of [[], ["--legacy"]]) {
    const r = await bridge(
      "--check",
      "hi",
      "--read-only",
      ...mode,
      "--mcp",
      "stock",
      ...call,
    );
    assert.equal(JSON.parse(r.stdout).text, "hi");
  }
  await assert.rejects(
    bridge("--read-only", "--check", "hi", "--mcp", "deliver", ...call),
  );
  await assert.rejects(
    bridge(
      "--action",
      "payment",
      "--id",
      "charge",
      "--input",
      args,
      "--mcp",
      "deliver",
      ...call,
    ),
    /Declined/,
  );
  assert.equal(readFileSync(log, "utf8"), "call\ncall\n");
});
test("A2A direct read and guarded Task recovery validate context and never repeat a POST", async (t) => {
  let posts = 0,
    contextId = "first";
  const server = createServer((req, res) => {
    const task = {
      id: "one",
      contextId,
      status: { state: "TASK_STATE_WORKING" },
    };
    res.setHeader("Content-Type", "application/json");
    if (req.method === "POST") {
      posts++;
      res.end(
        JSON.stringify(
          posts === 1
            ? {
                message: {
                  role: "ROLE_AGENT",
                  messageId: "m",
                  parts: [{ text: "open" }],
                },
              }
            : { task },
        ),
      );
    } else {
      assert.equal(req.url, "/tasks/one");
      res.end(
        JSON.stringify({
          ...task,
          status: { state: "TASK_STATE_COMPLETED" },
          artifacts: [{ parts: [{ text: "ok" }] }],
        }),
      );
    }
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => server.close());
  const target = "http://127.0.0.1:" + server.address().port;
  assert.equal(
    JSON.parse(
      (await bridge("--read-only", "--check", "hi", "--a2a", target)).stdout,
    ).text,
    "open",
  );
  const config = {
    operationId: "stay",
    target,
    action: "reservation",
    task: true,
    arguments: { rooms: 1 },
  };
  // Use an isolated ledger outside the CLI user's home.
  const prior = process.env.HOME;
  process.env.HOME = home;
  t.after(() => {
    process.env.HOME = prior;
  });
  let journal = await openJournal(config, null, false);
  journal.claim();
  assert.equal((await invoke(config, journal)).status, "working");
  journal.close();
  await assert.rejects(
    openJournal({ ...config, arguments: { rooms: 2 } }, null, true),
  );
  await assert.rejects(openJournal(config, null, false));
  journal = await openJournal(config, null, true);
  contextId = "other";
  await assert.rejects(invoke(config, journal));
  contextId = "first";
  assert.equal((await invoke(config, journal)).text, "ok");
  journal.close();
  assert.equal(posts, 2);
});
test("MCP Streamable HTTP pins credentials and collects the completed task", async (t) => {
  const methods = [];
  const server = createServer(async (req, res) => {
    assert.equal(req.headers.authorization, "Bearer " + "a".repeat(32));
    if (req.method === "GET") return res.writeHead(405).end();
    let body = "";
    for await (const c of req) body += c;
    const { id, method } = JSON.parse(body);
    methods.push(method);
    if (id === undefined) return res.writeHead(202).end();
    const result = {
      initialize: {
        protocolVersion: "2025-11-25",
        capabilities: {
          tools: {},
          tasks: { requests: { tools: { call: {} } } },
        },
        serverInfo: { name: "sample", version: "1" },
      },
      "tools/list": {
        tools: [
          {
            name: "reserve",
            inputSchema: { type: "object" },
            execution: { taskSupport: "required" },
          },
        ],
      },
      "tools/call": { task: { taskId: "one", status: "working" } },
      "tasks/get": { taskId: "one", status: "completed" },
      "tasks/result": { content: [{ type: "text", text: "done" }] },
    }[method];
    res
      .writeHead(200, { "Content-Type": "application/json" })
      .end(JSON.stringify({ jsonrpc: "2.0", id, result }));
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => server.close());
  const config = {
    target: "http://127.0.0.1:" + server.address().port + "/mcp",
    tool: "reserve",
    task: true,
    action: "reservation",
    arguments: { rooms: 1 },
    token: "a".repeat(32),
  };
  const journal = {
    record(state, key) {
      this.task = key;
    },
  };
  assert.equal((await invoke(config, journal)).status, "working");
  assert.equal((await invoke(config, journal)).text, "done");
  assert.equal(methods.filter((x) => x === "tools/call").length, 1);
});

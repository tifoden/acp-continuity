import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { writeFileSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
export async function verifyInstalled({ root, peer, resources, fileScope }) {
  const cli =
    process.env.ACP_TEST_ROUTER ||
    fileURLToPath(new URL("./router.mjs", import.meta.url));
  const file = join(root, "grant.json");
  const { origin, issuer, home, publicKey, token, privateKey } = peer;
  const base = {
    origin,
    issuer,
    home,
    publicKey,
    tokenEnv: "PROBE_TOKEN",
    keyEnv: "PROBE_KEY",
    skill: "org.example.lookup.v1",
    context: { region: "EU" },
    limits: { maxPrice: 0, maxRetention: 60, minRecovery: 0, maxEta: 1000 },
    inputs: { query: ["public"] },
    outputs: ["text"],
    format: "flat",
    attachments: [],
    loopback: true,
  };
  async function run(config, test) {
    writeFileSync(file, JSON.stringify(config), { mode: 0o600 });
    const client = new Client({ name: "read-probe", version: "1" });
    const transport = new StdioClientTransport({
      command: process.execPath,
      args: [cli, "signed", "--config", file],
      env: { PROBE_TOKEN: token, PROBE_KEY: privateKey },
    });
    try {
      await client.connect(transport);
      const {
        tools: [tool],
      } = await client.listTools();
      assert.equal(tool.name, "acp_signed_read");
      await test((args) =>
        client.callTool({ name: tool.name, arguments: args }),
      );
    } finally {
      await client.close();
    }
  }
  await run(base, async (call) => {
    assert((await call({ query: "public", extra: "hidden" })).isError);
    assert((await call({ query: "public plus internal notes" })).isError);
    const r = await call({ query: "public" });
    assert.deepEqual(r.structuredContent, { text: "public" });
    assert(r._meta["acp-continuity/verified"].acknowledged);
    writeFileSync(file, "{}");
    assert((await call({ query: "public" })).isError);
  });
  await run(
    { ...base, publicKey: randomBytes(32).toString("base64url") },
    async (call) => assert((await call({ query: "public" })).isError),
  );
  console.log(
    "PASS signed stdio, undeclared fields, free text, changed settings and wrong issuer key",
  );
  if (!process.env.ACP_MEDIA_TEST) return;
  const media = process.env.ACP_MEDIA_TEST;
  const { pilot } = await import("./pilot.mjs");
  const report = await pilot(cli);
  console.log("Public checks", JSON.stringify(report));
  assert(report.results.every((r) => r.passed));
  const checks = report.results.map((r) => r.skill);
  const attachments = [];
  for (const [name, mime] of [
    ["still.png", "image/png"],
    ["clip.mp4", "video/mp4"],
  ]) {
    const bytes = readFileSync(join(media, name));
    attachments.push(
      await resources.put(
        { ...fileScope, expires: Math.floor(Date.now() / 1000) + 35 },
        mime,
        bytes,
      ),
    );
  }
  const config = {
    ...base,
    context: {},
    skill: "org.example.media.v1",
    format: "packed",
    attachments,
    inputs: {
      checks: [["docs.lookup.v1", "repository.read.v1", "web.search.v1"]],
      project: ["public"],
      items: [["cover", "clip"]],
    },
    outputs: ["project", "assets", "checks"],
  };
  const args = { checks, project: "public", items: ["cover", "clip"] };
  await run(config, async (call) => {
    const r = await call(args);
    assert.deepEqual(r.structuredContent, {
      checks,
      project: "public",
      assets: attachments.map((x, i) => ({
        name: args.items[i],
        bytes: x.size,
        type: x.mediaType,
      })),
    });
    assert(r._meta["acp-continuity/verified"].acknowledged);
    console.log(
      "PASS signed media manifest",
      JSON.stringify(r.structuredContent),
    );
  });
  const bad = structuredClone(config);
  bad.attachments[0].sha256 = "0".repeat(64);
  await run(bad, async (call) => assert((await call(args)).isError));
  console.log("PASS altered digest rejected");
}

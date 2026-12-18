const { Miniflare } = require("miniflare");
const { build } = require("esbuild");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const keys = Array.from({ length: 4 }, () =>
  crypto.randomBytes(32).toString("hex"),
);
const [HOME_HASH, MUSE_HASH, OWNER_HASH, HOSTED_HASH] = keys.map((k) =>
  crypto.createHash("sha256").update(k).digest("hex"),
);
(async () => {
  const {
    outputFiles: [{ text: script }],
  } = await build({
    stdin: {
      contents: `
        import { grants } from "./routes.mjs";
        import { hostedRoute } from "./hosted.mjs";
        import { booker } from "./hosted-sandboxes.mjs";
        const local = grants.find(r => r.receiver === "MUSE_HASH");
        Object.assign(local, { operations: true, personal: true });
        let count = 0;
        grants.push(hostedRoute(
          { ...local, provider: "scheduled", receiver: "HOSTED_HASH" },
          [{
            ...booker,
            submit: async () => "ref" + (++count),
            lookup: async (ctx, ref) => "confirmed " + ref
          }]
        ));
        export { Inbox, default } from "./worker.mjs";
      `,
      resolveDir: __dirname,
    },
    bundle: true,
    format: "esm",
    external: ["cloudflare:workers"],
    write: false,
  });
  const mf = new Miniflare({
    workers: [
      {
        name: "acp",
        modules: true,
        script,
        compatibilityDate: "2026-07-01",
        bindings: {
          HOME_HASH,
          MUSE_HASH,
          OWNER_HASH,
          HOSTED_HASH,
          OAUTH_ORIGIN: "https://example.org",
        },
        kvNamespaces: ["OAUTH_KV"],
        durableObjects: { INBOX: { className: "Inbox", useSQLite: true } },
      },
    ],
  });
  try {
    const base = "https://example.org";
    const meta = await mf.dispatchFetch(
      base + "/.well-known/oauth-protected-resource/connect/mcp",
    );
    assert.equal((await meta.json()).resource, base + "/connect/mcp");
    const protectedResult = await mf.dispatchFetch(base + "/connect/mcp", {
      method: "POST",
    });
    assert.equal(protectedResult.status, 401);
    assert.match(
      protectedResult.headers.get("www-authenticate"),
      /resource_metadata/,
    );
    const auth = await mf
      .dispatchFetch(base + "/.well-known/oauth-authorization-server")
      .then((x) => x.json());
    assert.deepEqual(auth.scopes_supported, ["acp.read"]);
    assert.ok(auth.code_challenge_methods_supported.includes("S256"));
    console.log(
      "PASS local OAuth resource metadata, scope and unauthenticated challenge",
    );
    const post = async (i, data) => {
      const r = await mf.dispatchFetch(
        "https://example.org/" + ["mcp", "operations", "owner"][i],
        {
          method: "POST",
          headers: {
            Authorization: "Bearer " + keys[i],
            "Content-Type": "application/json",
          },
          body: JSON.stringify(data),
        },
      );
      assert.equal(r.status, 200);
      return r.json();
    };
    const mcp = async (name, args) =>
      JSON.parse(
        (
          await post(0, {
            jsonrpc: "2.0",
            method: "tools/call",
            id: 1,
            params: { name, arguments: args },
          })
        ).result.content[0].text,
      );
    await post(1, {
      op: "sync",
      tools: [
        {
          connector: "test",
          account: "sandbox",
          action: "send",
          effect: "message",
          version: "v1",
        },
      ],
    });
    const {
      operation_id,
      expires_at,
      tools: [{ tool }],
    } = await mcp("acp_actions", {});
    const { revision } = await mcp("acp_prepare", {
      tool,
      operation_id,
      expires_at,
      terms: { channel: "sandbox", recipient: "loopback", body: "Hello" },
    });
    const approve = () =>
      post(2, {
        provider: "muse",
        op: "approveAction",
        operation_id,
        revision,
      });
    await Promise.all(Array.from({ length: 10 }, approve));
    const results = await Promise.all(
      Array.from({ length: 24 }, () => post(1, { op: "claim" })),
    );
    const claimed = results.filter((x) => x.status === "claimed");
    assert.equal(claimed.length, 1);
    await post(1, {
      op: "finish",
      operation_id,
      revision,
      lease: claimed[0].lease,
      status: "completed",
      receipt: "test-receipt",
    });
    assert.equal((await approve()).receipt, "test-receipt");
    assert.equal(
      (await mcp("acp_status", { operation_id, tool })).receipt,
      "test-receipt",
    );
    console.log(
      "PASS local Worker: 10 approvals, 24 concurrent claims, 1 delivery, 1 receipt",
    );
    const catalog = await mcp("acp_actions", {});
    const selected = catalog.tools.find((x) => x.tool.startsWith("scheduled/"));
    const intent = {
      operation_id: catalog.operation_id,
      expires_at: catalog.expires_at,
      tool: selected.tool,
      terms: {
        checkin: "2028-02-28",
        checkout: "2028-03-01",
        total_minor: 355,
      },
      wait_ms: 12000,
    };
    assert.equal(
      (
        await mcp("acp_prepare", {
          ...intent,
          terms: { ...intent.terms, total_minor: -2 },
        })
      ).status,
      "invalid",
    );
    const pending = mcp("acp_prepare", intent);
    await new Promise((resolve) => setTimeout(resolve, 300));
    const draft = (await post(2, { provider: "scheduled", op: "inspect" }))
      .operations[0];
    assert.equal(draft.terms.quantity, 2);
    assert.equal(draft.status, "approval_required");
    await Promise.all(
      Array.from({ length: 4 }, () =>
        post(2, {
          op: "approveAction",
          provider: "scheduled",
          operation_id: intent.operation_id,
          revision: draft.revision,
        }),
      ),
    );
    // No receiver or MCP calls drive execution between approval and the read.
    const inline = await pending;
    assert.equal(inline.delivery, "inline");
    assert.equal(inline.receipt, "confirmed ref1");
    assert.equal(
      (
        await mcp("acp_status", {
          tool: intent.tool,
          operation_id: intent.operation_id,
        })
      ).receipt,
      "confirmed ref1",
    );
    console.log(
      "PASS hosted alarm submits once, verifies and delivers without a receiver",
    );
  } finally {
    await mf.dispose();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});

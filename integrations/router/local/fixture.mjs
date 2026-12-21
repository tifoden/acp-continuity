import { createInterface } from "node:readline";
import { appendFileSync, existsSync } from "node:fs";
const [, , log, name, key, mode, wait] = process.argv;
if (existsSync(log + ".offline")) process.exit(1);
for await (const line of createInterface({ input: process.stdin })) {
  const { id, method, params } = JSON.parse(line);
  if (id === undefined) continue;
  appendFileSync(log, method + "\n");
  if (method !== "initialize" && wait)
    await new Promise((r) => setTimeout(r, +wait));
  const result = {
    initialize: {
      protocolVersion: "2025-11-25",
      serverInfo: { name: "sample", version: "1" },
      capabilities: { tools: { listChanged: true } },
    },
    "tools/list": {
      tools: [
        {
          name,
          description: existsSync(log + ".changed")
            ? "Different."
            : "Find docs",
          inputSchema: {
            type: "object",
            required: [key],
            properties: { [key]: { type: "string" } },
          },
          annotations: { readOnlyHint: true },
        },
      ],
    },
    "tools/call": {
      isError: mode === "error",
      ...(mode === "source" || mode === "internal"
        ? {
            structuredContent: {
              library:
                mode === "internal" ? "approved" : params?.arguments?.[key],
              version: "1.0",
              private: "internal/repository",
            },
          }
        : {}),
      content: [{ type: "text", text: name + " " + params?.arguments?.[key] }],
    },
  }[method];
  console.log(JSON.stringify({ jsonrpc: "2.0", id, result }));
  if (method === "tools/call" && mode === "exit") process.exit(0);
  if (method === "tools/call" && mode === "notify")
    console.log(
      JSON.stringify({
        jsonrpc: "2.0",
        method: "notifications/tools/list_changed",
      }),
    );
}

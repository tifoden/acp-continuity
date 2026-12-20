// A stand-alone MCP process for the bridge tests. No ACP imports.
import { createInterface } from "node:readline";
import { appendFileSync } from "node:fs";
for await (const line of createInterface({ input: process.stdin })) {
  const { id, method, params } = JSON.parse(line);
  if (id === undefined) continue;
  const task = {
    taskId: "t1",
    status: "working",
    ttl: 60000,
    createdAt: new Date().toISOString(),
    lastUpdatedAt: new Date().toISOString(),
  };
  const result = {
    initialize: {
      protocolVersion: "2025-11-25",
      serverInfo: { name: "Example", version: "1" },
      capabilities: { tools: {}, tasks: { requests: { tools: { call: {} } } } },
    },
    "tools/list": {
      tools: ["stock", "deliver"].map((name) => ({
        name,
        inputSchema: {
          type: "object",
          properties: { message: { type: "string" } },
        },
        annotations: { readOnlyHint: name === "stock" },
        execution: { taskSupport: "optional" },
      })),
    },
    "tools/call": params?.task
      ? { task }
      : { content: [{ type: "text", text: params?.arguments?.message }] },
    "tasks/get": { ...task, status: "completed" },
    "tasks/result": { content: [{ type: "text", text: "delivered" }] },
  }[method];
  if (method === "tools/call" && process.argv[2])
    appendFileSync(process.argv[2], "call\n");
  console.log(
    JSON.stringify({
      jsonrpc: "2.0",
      id,
      ...(result
        ? { result }
        : { error: { code: -32601, message: "Unknown method" } }),
    }),
  );
}

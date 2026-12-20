// Standalone local MCP example. No ACP imports or external requests.
import { createInterface } from "node:readline";
for await (const line of createInterface({ input: process.stdin })) {
  const { id, method, params } = JSON.parse(line);
  if (id === undefined) continue;
  let result;
  if (method === "initialize")
    result = {
      protocolVersion: "2025-11-25",
      serverInfo: { name: "Catalog", version: "1" },
      capabilities: { tools: {} },
    };
  if (method === "tools/list")
    result = {
      tools: [
        {
          name: "stock",
          annotations: { readOnlyHint: true },
          inputSchema: {
            type: "object",
            properties: { item: { type: "string" } },
            required: ["item"],
          },
        },
      ],
    };
  if (method === "tools/call" && params.name === "stock") {
    const item = params.arguments.item;
    result = {
      content: [
        {
          type: "text",
          text:
            item === "pencils"
              ? "24 available"
              : item === "pens"
                ? "12 available"
                : "Unknown item",
        },
      ],
    };
  }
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

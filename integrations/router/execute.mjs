// Bind a credential-scoped, read-only MCP session to the existing receiver.
// Trust comes from the operator-controlled session, never from annotations.
import { validateSubject } from "./routing.mjs";

function input(schema) {
  if (
    !schema ||
    schema.type !== "object" ||
    !schema.properties ||
    Object.keys(schema.properties).length !== 1
  )
    return;
  const [key] = Object.keys(schema.properties);
  if (
    !/^[A-Za-z][A-Za-z0-9_]{0,63}$/.test(key) ||
    ["constructor", "prototype"].includes(key)
  )
    return;
  const field = schema.properties[key];
  if (
    field?.type !== "string" ||
    Object.keys(field).some(
      (k) =>
        ![
          "type",
          "title",
          "description",
          "minLength",
          "maxLength",
          "enum",
        ].includes(k),
    )
  )
    return;
  if (
    Object.keys(schema).some(
      (k) =>
        ![
          "type",
          "title",
          "description",
          "properties",
          "required",
          "additionalProperties",
        ].includes(k),
    )
  )
    return;
  if (
    schema.required &&
    (!Array.isArray(schema.required) || schema.required.some((k) => k !== key))
  )
    return;
  return { key, field };
}

export function bindReads({ connector, session, project }) {
  if (
    typeof connector !== "string" ||
    !/^[a-z][a-z0-9_.-]{0,63}$/.test(connector) ||
    typeof session !== "function" ||
    typeof project !== "function"
  )
    throw Error("Invalid binding");
  async function current() {
    const binding = await session();
    if (
      binding?.connected === false ||
      binding?.sameAccount === false ||
      binding?.readOnly === false
    )
      return { tools: [] };
    if (
      binding?.connected !== true ||
      binding.readOnly !== true ||
      binding.sameAccount !== true
    )
      throw Error("Binding unavailable");
    const { client } = binding,
      seen = new Set(),
      pages = new Set(),
      tools = [];
    let cursor;
    do {
      if (pages.has(cursor) || pages.size >= 8) throw Error("Invalid catalog");
      pages.add(cursor);
      const page = await client.listTools(cursor ? { cursor } : {});
      for (const tool of page.tools) {
        const name = tool.name.toLowerCase();
        if (seen.has(name) || seen.size >= 256)
          throw Error("Ambiguous catalog");
        seen.add(name);
        if (
          !/^([a-z][a-z0-9_.-]{0,63})$/.test(name) ||
          name.startsWith("acp_") ||
          tool.annotations?.readOnlyHint !== true ||
          tool.annotations.destructiveHint === true ||
          !input(tool.inputSchema)
        )
          continue;
        tools.push(tool);
      }
      cursor = page.nextCursor;
      if (
        cursor !== undefined &&
        (typeof cursor !== "string" || !cursor || cursor.length > 512)
      )
        throw Error("Invalid cursor");
    } while (cursor);
    return { client, tools };
  }
  return {
    async scan() {
      return [
        { connector, state: "connected", tools: (await current()).tools },
      ];
    },
    async observed({ personal: t, subject, expires }) {
      if (
        t?.source !== "observed" ||
        t.account !== "current" ||
        t.output !== "summary" ||
        t.connector !== connector ||
        t.id !== "observed:" + connector + "/" + t.action ||
        !validateSubject({ pattern: "filter" }, subject) ||
        !(expires > Date.now())
      )
        throw Error("Invalid claim");
      const { client, tools } = await current();
      const tool = tools.find((x) => x.name.toLowerCase() === t.action);
      if (!tool) throw Error("Unavailable");
      const { key, field } = input(tool.inputSchema);
      if (
        subject.length < (field.minLength ?? 0) ||
        subject.length > (field.maxLength ?? 100) ||
        (field.enum && !field.enum.includes(subject)) ||
        !(expires > Date.now())
      )
        throw Error("Invalid input");
      const response = await client.callTool({
        name: tool.name,
        arguments: { [key]: subject },
      });
      if (response.isError || !(expires > Date.now()))
        throw Error("Unavailable");
      return project(response);
    },
  };
}

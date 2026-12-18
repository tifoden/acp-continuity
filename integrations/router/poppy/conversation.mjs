import { nonce } from "./session.mjs";
function id(value) {
  if (typeof value !== "string" || !/^[-_a-zA-Z0-9]{1,256}$/.test(value))
    throw Error("Invalid ID");
  return value;
}
export async function* frames(body) {
  let buffer = "";
  for await (const chunk of body.pipeThrough(new TextDecoderStream())) {
    buffer += chunk;
    let boundary;
    while ((boundary = /\r?\n\r?\n/.exec(buffer))) {
      const lines = buffer.slice(0, boundary.index).split(/\r?\n/);
      buffer = buffer.slice(boundary.index + boundary[0].length);
      const field = (name) =>
        lines
          .filter((l) => l.startsWith(name + ":"))
          .map((l) => l.slice(name.length + 1).replace(/^ /, ""));
      const kind = field("event").at(-1) ?? "message";
      if (
        !["message", "working", "text-delta"].includes(kind) ||
        !field("data").length
      )
        continue;
      const data = JSON.parse(field("data").join("\n"));
      if (kind === "message" && id(data.id) !== field("id").at(-1))
        throw Error("Event ID mismatch");
      yield { kind, data };
    }
    if (buffer.length > 1048576) throw Error("Frame too large");
  }
}
export function thread(endpoint, request) {
  async function open(body, direct = false) {
    const result = await (await request(endpoint, { body })).json();
    return resume(result.conversation_id, {}, direct);
  }
  function resume(conversation, checkpoint = {}, direct = false) {
    const base = endpoint + "/" + id(conversation);
    let cursor = checkpoint.cursor,
      reading = false;
    const seen = new Set(checkpoint.seen);
    const post = (path, fields = {}, key = nonce()) =>
      request(base + "/" + path, { body: { id: id(key), ...fields } });
    async function read(
      handle,
      { stream = false, wait = 0, signal, transient = () => {} } = {},
    ) {
      if (reading || !Number.isInteger(wait) || wait < 0 || wait > 30)
        throw Error("Invalid read");
      reading = true;
      async function accept(event) {
        const key = id(event.id);
        if (!seen.has(key)) {
          if (
            [
              "message",
              "state",
              "authorization",
              "user_requested",
              "direct_opened",
              "direct_closed",
            ].includes(event.type)
          )
            await handle(event);
          seen.add(key);
        }
        cursor = key;
      }
      try {
        let reset = false;
        for (;;) {
          const url = new URL(base + "/events");
          const headers = {};
          if (stream) {
            headers.Accept = "text/event-stream";
            if (cursor) headers["Last-Event-ID"] = id(cursor);
          } else {
            url.searchParams.set("wait", wait);
            if (cursor) url.searchParams.set("cursor", id(cursor));
          }
          let r;
          try {
            r = await request(url.href, { signal, headers });
          } catch (e) {
            if (e.code !== "cursor_expired" || !cursor || reset) throw e;
            cursor = undefined;
            reset = true;
            continue;
          }
          if (r.headers.get("content-type")?.startsWith("text/event-stream")) {
            try {
              for await (const { kind, data } of frames(r.body)) {
                if (kind === "message") await accept(data);
                else await transient(kind, data);
              }
            } finally {
              await transient("reset");
            }
            return;
          }
          const page = await r.json();
          if (
            page.conversation_id !== conversation ||
            !Array.isArray(page.events) ||
            typeof page.has_more !== "boolean" ||
            page.cursor !== (page.events.at(-1)?.id ?? cursor ?? null) ||
            (page.has_more && !page.events.length)
          )
            throw Error("Invalid event page");
          for (const event of page.events) await accept(event);
          if (!page.has_more)
            return {
              working: page.working,
              closed: page.closed,
              handoff: page.handoff,
              responder: page.responder,
            };
        }
      } finally {
        reading = false;
      }
    }
    return {
      conversation,
      checkpoint: () => ({ cursor, seen: [...seen] }),
      read,
      send: (text, key) =>
        post(
          "messages",
          { message: { author: { type: direct ? "human" : "agent" }, text } },
          key,
        ),
      close: (key) => post("close", {}, key),
      ...(!direct && {
        handoff: (key) => post("handoff", {}, key),
        cancel: (key) => post("handoff/cancel", {}, key),
        acceptUserRequest: (event, key = nonce()) =>
          open(
            {
              id: id(key),
              parent_conversation_id: conversation,
              user_requested_event_id: id(event),
            },
            true,
          ),
      }),
    };
  }
  return {
    resume,
    start: (text, key = nonce()) =>
      open({ id: id(key), message: { author: { type: "agent" }, text } }),
  };
}

import { createServer } from "node:http";
import { once } from "node:events";
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { options, replace } from "./core.mjs";
import { policy, validateGrant } from "./policy.mjs";

export async function manage(file, history) {
  const token = randomBytes(32).toString("hex");
  const original = readFileSync(file, "utf8");
  const data = options(file);
  const overview = () => ({
    policy: data.policy,
    grants: data.grants.map((g) => ({
      provider: g.source.id,
      tool: g.tool,
      map: g.map,
      terms: g.terms,
    })),
    native: data.native.map((r) => ({ provider: r.provider, skill: r.skill })),
    events: history?.recent() ?? [],
  });
  let origin;
  const server = createServer(async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("Referrer-Policy", "no-referrer");
    res.setHeader(
      "Content-Security-Policy",
      "default-src 'none'; connect-src 'self'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
    );
    const end = (status, text = "") => res.writeHead(status).end(text);
    if (req.headers.host !== origin.slice(7)) return end(403);
    if (req.method === "GET" && req.url === "/") {
      res.setHeader("Content-Type", "text/html; charset=utf-8");
      return end(200, readFileSync(new URL("./manage.html", import.meta.url)));
    }
    if (
      req.headers.authorization !== "Bearer " + token ||
      req.method !== "POST" ||
      req.headers.origin !== origin ||
      req.headers["content-type"] !== "application/json"
    )
      return end(403);
    try {
      let n = 0;
      const chunks = [];
      for await (const b of req) {
        n += b.length;
        if (n > 131072) return end(413);
        chunks.push(b);
      }
      const body = JSON.parse(Buffer.concat(chunks));
      res.setHeader("Content-Type", "application/json");
      if (req.url === "/rate" && history) history.rate(body.id, body.value);
      else if (req.url === "/save") {
        if (original !== readFileSync(file, "utf8")) return end(409);
        const grants = data.grants.flatMap((g, i) => {
          const edited = body.grants[i];
          if (edited.remove === true) return [];
          const entry = {
            source: g.source,
            tool: g.tool,
            signature: g.signature,
          };
          if (edited.map) entry.map = edited.map;
          if (edited.terms && (g.terms || Object.keys(edited.terms).length))
            entry.terms = edited.terms;
          validateGrant(entry);
          return [entry];
        });
        const native = data.native.filter(
          (_, i) => body.native[i].remove !== true,
        );
        if (!grants.length && !native.length) return end(400);
        replace(file, { grants, native, policy: policy(body.policy) });
        return end(200, "{}");
      } else if (req.url !== "/data") return end(404);
      end(200, JSON.stringify(overview()));
    } catch {
      return end(400);
    }
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  origin = "http://127.0.0.1:" + server.address().port;
  return { url: origin + "/#" + token, close: () => server.close() };
}

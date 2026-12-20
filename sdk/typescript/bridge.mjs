#!/usr/bin/env node
import { parseArgs } from "node:util";
import { randomBytes } from "node:crypto";
import { readFileSync, statSync } from "node:fs";
import { setTimeout as pause } from "node:timers/promises";
import { Router, Provider, serve } from "./dist/index.js";
import { reviewedWrite } from "./dist/provider.js";
import { check, decode, LIMIT, proposal } from "./dist/wire.js";
import { checkOrigin, validToken } from "./dist/transport.js";
import { invoke, validId } from "./cli/upstream.mjs";
import { openJournal, review } from "./cli/journal.mjs";

const answer = "acp.continuity.answer.v1";
const usage = `acp-bridge --retention SECONDS [--price MICROS]
  --mcp TOOL [--argument KEY] [--field KEY] [--legacy] (--mcp-url URL | -- COMMAND ARG...)
  --a2a URL
  --ask ORIGIN --check QUESTION
Reads: --read-only [--check QUESTION | --port PORT]
Reviewed operations: (--action reservation|payment|message | --read-only --task)
  --input FILE --id ID [--task] [--wait 0..60] [--resume]
Set ACP_ACCESS_TOKEN for listeners and --ask. Use ACP_UPSTREAM_TOKEN for HTTP upstreams.`;
const secret = () => randomBytes(32).toString("base64url");
function number(v) {
  check(/^\d+$/.test(v) && Number.isSafeInteger(+v));
  return +v;
}
function router(origin, token) {
  return new Router([{ origin, token }], {
    allowLoopback: true,
    timeoutMs: 120000,
  });
}
function provider(skill, token) {
  return new Provider({
    name: "Bridge",
    skills: [skill],
    ttlSeconds: 120,
    credentials: [{ token, principal: "local", skills: [skill.id] }],
  });
}
function protect(v, secrets) {
  check(secrets.every((s) => !s || !JSON.stringify(v).includes(s)));
}
async function main() {
  const argv = process.argv.slice(2),
    split = argv.indexOf("--");
  const command = split < 0 ? [] : argv.splice(split).slice(1);
  const options = {};
  for (const key of "help read-only legacy task resume".split(" "))
    options[key] = { type: "boolean" };
  for (const key of "mcp mcp-url a2a ask check argument field port retention price action input id wait".split(
    " ",
  ))
    options[key] = { type: "string" };
  options.help.short = "h";
  const { values: a, tokens } = parseArgs({
    args: argv,
    options,
    tokens: true,
  });
  check(new Set(tokens.map((t) => t.name)).size === tokens.length);
  if (a.help) return console.log(usage);
  for (const v of Object.values(a)) check(v);
  const port = number(a.port ?? "0"),
    wait = number(a.wait ?? "15"),
    retentionSeconds = number(a.retention),
    priceMicros = number(a.price ?? "0");
  check(port <= 65535 && port !== 80 && wait <= 60);
  check([a.mcp, a.a2a, a.ask].filter(Boolean).length === 1);
  check(
    Number(Boolean(a.mcp)) ===
      Number(Boolean(command.length)) + Number(Boolean(a["mcp-url"])),
  );
  check(a.mcp || !(a.argument || a.field || a.legacy));
  const target = a.a2a || a["mcp-url"] || command;
  const token =
    typeof target === "string"
      ? (process.env.ACP_UPSTREAM_TOKEN ?? null)
      : null;
  if (typeof target === "string") {
    const url = new URL(target);
    checkOrigin(url.origin, true);
    check(
      (target === url.origin || target === url.origin + url.pathname) &&
        /^(\/[a-zA-Z0-9_.~-]+)*\/?$/.test(
          url.pathname.replace(/\/message:send$/, ""),
        ) &&
        !url.username &&
        !url.password,
    );
    check(token === null || validToken(token));
  }
  const policy = {
    maxPriceMicros: priceMicros,
    maxRetentionSeconds: retentionSeconds,
  };
  const terms = { retentionSeconds, priceMicros, etaMs: 20000 };
  const route = {
    target,
    tool: a.mcp ?? null,
    task: !!a.task,
    legacy: !!a.legacy,
    field: a.field ?? null,
  };
  if (a.action || a.task || a.resume || a.input || a.id || a.wait) {
    check(
      !port &&
        !a.ask &&
        !a.check &&
        !a.argument &&
        a.input &&
        validId(a.id) &&
        !!a["read-only"] !== !!a.action,
    );
    check(
      a.action
        ? ["reservation", "payment", "message"].includes(a.action)
        : a.task,
    );
    check(!a.resume || a.task);
    const stat = statSync(a.input);
    check(stat.isFile() && stat.size <= LIMIT);
    const args = decode(readFileSync(a.input));
    check(Object.keys(args).length);
    protect(args, [token, process.env.ACP_ACCESS_TOKEN]);
    const action = a.action || "read",
      effect = a.action ? "write" : "read",
      id = "acp.bridge." + action + ".v1";
    policy.effect = effect;
    proposal(id, policy);
    const config = {
      operationId: a.id,
      action,
      ...route,
      arguments: args,
      retentionSeconds,
      priceMicros,
    };
    const journal = await openJournal(config, token, a.resume);
    try {
      async function dispatch() {
        return {
          operationId: a.id,
          ...(await invoke({ ...config, token }, journal, wait)),
        };
      }
      if (a.resume) return console.log(JSON.stringify(await dispatch()));
      let approved;
      const access = secret();
      const skill = {
        id,
        ...terms,
        description: "One reviewed bridge operation",
        async handler(input, context, call) {
          check(
            approved === call.offerId &&
              !Object.keys(context).length &&
              JSON.stringify(input) === JSON.stringify(args),
          );
          journal.claim();
          return dispatch();
        },
      };
      const server = await serve(
        provider(a.action ? reviewedWrite(skill) : skill, access),
      );
      try {
        const r = await router(server.origin, access).delegate(id, args, {
          policy,
          approve: async ({ offer }) => {
            if (!(await review({ ...config, offer }))) return false;
            approved = offer.offerId;
            return true;
          },
        });
        console.log(
          JSON.stringify({
            ...r.output,
            offerId: r.offer.offerId,
            messageId: r.messageId,
          }),
        );
      } finally {
        await server.close();
      }
    } finally {
      journal.close();
    }
    return;
  }
  check((a.ask ? a.check : a["read-only"]) && !(port && a.check));
  const access = a.check && !a.ask ? secret() : process.env.ACP_ACCESS_TOKEN;
  check(validToken(access) && access !== token);
  proposal(answer, policy);
  let server;
  if (!a.ask) {
    server = await serve(
      provider(
        {
          id: answer,
          ...terms,
          description: "Answer using a read-only specialist",
          async handler(input) {
            const q = input.question;
            check(
              Object.keys(input).length === 1 &&
                typeof q === "string" &&
                q &&
                [...q].length <= 4000,
            );
            protect(q, [token, access]);
            const { text } = await invoke({
              ...route,
              token,
              action: "read",
              argument: a.argument,
              arguments: { text: q },
            });
            check(
              typeof text === "string" && text && [...text].length <= 16000,
            );
            protect(text, [access]);
            return { text, sources: [] };
          },
        },
        access,
      ),
      port,
    );
    if (!a.check) return console.log(server.origin);
  }
  try {
    const home = router(a.ask || server.origin, access);
    if (a.ask?.startsWith("http://127.0.0.1:")) {
      for (let i = 0; i < 30; i++) {
        if ((await home.discover())[0].skills?.includes(answer)) break;
        await pause(100);
      }
    }
    protect(a.check, [access]);
    const r = await home.delegate(answer, { question: a.check }, { policy });
    check(
      typeof r.output.text === "string" &&
        r.output.text &&
        [...r.output.text].length <= 16000 &&
        Array.isArray(r.output.sources),
    );
    protect(r.output.text, [access]);
    console.log(
      JSON.stringify({
        status: "completed",
        skill: answer,
        text: r.output.text,
        offerId: r.offer.offerId,
        messageId: r.messageId,
      }),
    );
  } finally {
    await server?.close();
  }
}
main().catch((e) => {
  console.error(
    e.code === "denied"
      ? "Declined. No upstream request sent."
      : e.code === "uncertain"
        ? "Operation unconfirmed. Check the upstream before retrying. Never resubmit with a new ID."
        : "Check the endpoint, tool, input, credentials, operation ID and protected state. Use acp-bridge --help for options.",
  );
  process.exitCode = 2;
});

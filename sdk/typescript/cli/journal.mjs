import { createHash, randomBytes } from "node:crypto";
import { homedir } from "node:os";
import { join } from "node:path";
import { mkdirSync, lstatSync, existsSync } from "node:fs";
import { createInterface } from "node:readline/promises";
import { check } from "../dist/wire.js";
import { validId } from "./upstream.mjs";

export async function review(details) {
  const challenge = randomBytes(3).toString("hex");
  const display = JSON.stringify(details, null, 2).replace(
    /[^\x20-\x7e\n]/g,
    (c) => "\\u" + c.charCodeAt(0).toString(16).padStart(4, "0"),
  );
  console.error(
    "Review one upstream request. The bridge fee is separate from the transaction amount.\n" +
      display,
  );
  if (!process.stdin.isTTY || !process.stderr.isTTY) return false;
  const prompt = createInterface({
    input: process.stdin,
    output: process.stderr,
  });
  try {
    const answer = await prompt.question(
      "Type " +
        challenge +
        " to authorize this request once. Anything else declines.\n",
      { signal: AbortSignal.timeout(90000) },
    );
    return answer.trim() === challenge;
  } finally {
    prompt.close();
    process.stdin.pause();
  }
}

// Share the legacy Python CLI ledger, including the order of binding fields.
export async function openJournal(config, token, resume) {
  const { DatabaseSync } = await import("node:sqlite");
  const dir = join(homedir(), ".acp", "bridge"),
    path = join(dir, "operations.sqlite");
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const stat = lstatSync(dir);
  check(
    stat.isDirectory() &&
      (!process.getuid ||
        (stat.uid === process.getuid() && !(stat.mode & 0o077))),
  );
  if (existsSync(path)) check(lstatSync(path).isFile());
  const id = config.operationId;
  const binding = createHash("sha256")
    .update(
      JSON.stringify({
        ...config,
        credential: token,
        cwd: Array.isArray(config.target) ? process.cwd() : null,
      }),
    )
    .digest("hex");
  const db = new DatabaseSync(path);
  const pending = ["submitted", "working", "input_required", "auth_required"];
  try {
    db.exec(
      "PRAGMA busy_timeout=5000; PRAGMA synchronous=FULL; CREATE TABLE IF NOT EXISTS jobs(id TEXT PRIMARY KEY,binding TEXT,state TEXT,task TEXT,context TEXT,version INTEGER)",
    );
    const row = db.prepare("SELECT * FROM jobs WHERE id=?").get(id);
    if (resume)
      check(
        row?.binding === binding &&
          pending.includes(row.state) &&
          validId(row.task),
      );
    else check(!row);
    let version = row?.version ?? 0,
      task = row?.task,
      context = row?.context,
      state = row?.state;
    return {
      get task() {
        return task;
      },
      claim() {
        db.prepare("INSERT INTO jobs VALUES(?,?,'unknown',NULL,NULL,0)").run(
          id,
          binding,
        );
      },
      record(next, key = null, ctx = null) {
        if (task)
          check(
            task === key &&
              context === ctx &&
              (next !== "submitted" || state === "submitted"),
          );
        const final = ["completed", "failed", "canceled", "rejected"].includes(
          next,
        );
        check(final || (pending.includes(next) && validId(key)));
        const result = db
          .prepare(
            "UPDATE jobs SET state=?,task=?,context=?,version=version+1 WHERE id=? AND binding=? AND version=?",
          )
          .run(
            next,
            final ? null : key,
            final ? null : ctx,
            id,
            binding,
            version,
          );
        check(result.changes === 1);
        version++;
        task = key;
        context = ctx;
        state = next;
      },
      close() {
        db.close();
      },
    };
  } catch (e) {
    db.close();
    throw e;
  }
}

// Node-only reference store. Authentication and owner resolution precede this API.
// Never select a tenant, a quota, an origin or a credential from model input.
import { DatabaseSync } from "node:sqlite";
import { createHash, randomUUID } from "node:crypto";
import { transition } from "./inbox.mjs";
import { serve } from "./server.mjs";
import { check } from "../../site/engine/wire.js";

const bounds = {
  jobs: [1, 10000],
  catalog: [1, 4096],
  operations: [1, 10000],
  revisions: [0, 64],
  approvalMs: [300000, 3600000],
  retentionMs: [7200000, 2592000000],
  tasks: [1, 10000],
};
const digest = (s) => createHash("sha256").update(s).digest("hex");
export function ledger(path) {
  const db = new DatabaseSync(path);
  db.exec(`PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL;
 CREATE TABLE IF NOT EXISTS channels(tenant TEXT, channel TEXT, body TEXT NOT NULL,PRIMARY KEY(tenant,channel));
 CREATE TABLE IF NOT EXISTS events(tenant TEXT, at INTEGER,kind TEXT,ref TEXT);
 CREATE TABLE IF NOT EXISTS tasks(tenant TEXT, id TEXT, body TEXT NOT NULL, due INTEGER, lease TEXT, expires INTEGER NOT NULL, PRIMARY KEY(tenant,id));
 CREATE INDEX IF NOT EXISTS ready ON tasks(tenant,due);`);
  const sql = (s) => db.prepare(s);
  function atomic(fn) {
    db.exec("BEGIN IMMEDIATE");
    try {
      const result = fn();
      db.exec("COMMIT");
      return result;
    } catch (e) {
      db.exec("ROLLBACK");
      throw e;
    }
  }
  function scope(owner, limits = {}) {
    check(typeof owner === "string" && owner.trim() && owner.length <= 256);
    limits = Object.freeze({ ...limits });
    for (const [name, value] of Object.entries(limits)) {
      check(
        Object.hasOwn(bounds, name) &&
          Number.isSafeInteger(value) &&
          value >= bounds[name][0] &&
          value <= bounds[name][1],
      );
    }
    const tenant = digest(owner);
    const audit = (kind, id) =>
      sql("INSERT INTO events VALUES(?,?,?,?)").run(
        tenant,
        Date.now(),
        kind,
        digest(id),
      );
    function store(channel, op, data) {
      const key = digest(channel);
      return atomic(() => {
        const record = sql(
          "SELECT body FROM channels WHERE tenant=? AND channel=?",
        ).get(tenant, key);
        const state = record ? JSON.parse(record.body) : { jobs: [] };
        const result = transition(state, op, data, Date.now(), limits);
        const body = JSON.stringify(state);
        if (record?.body !== body) {
          sql("INSERT OR REPLACE INTO channels VALUES(?,?,?)").run(
            tenant,
            key,
            body,
          );
          audit(op, channel);
        }
        return result;
      });
    }
    const get = (id) =>
      sql("SELECT * FROM tasks WHERE tenant=? AND id=? AND expires>?").get(
        tenant,
        id,
        Date.now(),
      );
    return {
      store,
      serve: (request, env, config, wait) =>
        serve(request, env, config, store, wait),
      audit: () =>
        sql("SELECT at,kind,ref FROM events WHERE tenant=? ORDER BY rowid").all(
          tenant,
        ),
      enqueue(id, body, ready = true) {
        return atomic(() => {
          check(
            sql(
              "SELECT count(*) AS n FROM tasks WHERE tenant=? AND expires>?",
            ).get(tenant, Date.now()).n < (limits.tasks ?? 128),
          );
          sql("INSERT INTO tasks VALUES(?,?,?,?,NULL,?)").run(
            tenant,
            id,
            JSON.stringify(body),
            ready ? Date.now() : null,
            Date.now() + (limits.retentionMs ?? 86400000),
          );
          audit("queued", id);
        });
      },
      activate(id, expected, body, ready = true) {
        return atomic(() => {
          const changed = sql(
            "UPDATE tasks SET body=?,due=? WHERE tenant=? AND id=? AND body=? AND due IS NULL AND expires>?",
          ).run(
            JSON.stringify(body),
            ready ? Date.now() : null,
            tenant,
            id,
            JSON.stringify(expected),
            Date.now(),
          );
          check(changed.changes === 1);
          audit(body.status, id);
        });
      },
      read(id) {
        const row = get(id);
        return row && JSON.parse(row.body);
      },
      wake(id) {
        sql(
          "UPDATE tasks SET due=? WHERE tenant=? AND id=? AND lease IS NULL AND due IS NOT NULL",
        ).run(Date.now(), tenant, id);
      },
      take(id) {
        return atomic(() => {
          const row =
            id === undefined
              ? sql(
                  "SELECT * FROM tasks WHERE tenant=? AND expires>? AND due<=? ORDER BY due LIMIT 1",
                ).get(tenant, Date.now(), Date.now())
              : get(id);
          if (!row || row.due === null || row.due > Date.now()) return;
          const lease = randomUUID();
          sql("UPDATE tasks SET lease=?,due=? WHERE tenant=? AND id=?").run(
            lease,
            Date.now() + 60000,
            tenant,
            row.id,
          );
          return { id: row.id, body: JSON.parse(row.body), lease };
        });
      },
      commit(job, body, delay = null) {
        return atomic(() => {
          check(delay === null || (Number.isSafeInteger(delay) && delay >= 0));
          const row = sql(
            "UPDATE tasks SET body=?,lease=NULL,due=? WHERE tenant=? AND id=? AND lease=? AND expires>?",
          ).run(
            JSON.stringify(body),
            delay === null ? null : Date.now() + delay,
            tenant,
            job.id,
            job.lease,
            Date.now(),
          );
          check(row.changes === 1);
          audit(body.status, job.id);
        });
      },
      sweep() {
        return atomic(() => {
          const now = Date.now();
          sql("DELETE FROM tasks WHERE tenant=? AND expires<=?").run(
            tenant,
            now,
          );
          sql("DELETE FROM events WHERE tenant=? AND at<=?").run(
            tenant,
            now - (limits.retentionMs ?? 86400000),
          );
          for (const row of sql(
            "SELECT channel,body FROM channels WHERE tenant=?",
          ).all(tenant)) {
            const state = JSON.parse(row.body);
            transition(state, "collect", {}, now, limits);
            sql("UPDATE channels SET body=? WHERE tenant=? AND channel=?").run(
              JSON.stringify(state),
              tenant,
              row.channel,
            );
          }
        });
      },
    };
  }
  return { scope, close: () => db.close() };
}

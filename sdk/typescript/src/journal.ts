import { DatabaseSync } from "node:sqlite";
import { check, object, type JsonObject } from "./wire.js";
import type { Journal } from "./signed.js";

// Use a private database. Scope is authenticated by the host, never supplied by the model.
export class SignedStore {
  readonly #db: DatabaseSync;
  constructor(path: string) {
    this.#db = new DatabaseSync(path);
    this.#db.exec(`PRAGMA busy_timeout=5000; PRAGMA synchronous=FULL;
    CREATE TABLE IF NOT EXISTS delivered(gid TEXT PRIMARY KEY);
    CREATE TABLE IF NOT EXISTS authority(root TEXT PRIMARY KEY,seq INTEGER,hash TEXT,revoked TEXT);
    CREATE TABLE IF NOT EXISTS grants(owner TEXT,thread TEXT,gid TEXT PRIMARY KEY,binding TEXT,issuer TEXT,rid TEXT,receipt TEXT,acked INTEGER DEFAULT 0, UNIQUE(issuer,rid))`);
  }
  close() {
    this.#db.close();
  }
  checkpoint = async (
    root: string,
    seq: number,
    hash: string,
    revoked: readonly string[],
  ) => {
    return (
      this.#db
        .prepare(
          `INSERT INTO authority VALUES(?,?,?,?) ON CONFLICT(root)
    DO UPDATE SET seq=excluded.seq,hash=excluded.hash,revoked=excluded.revoked
    WHERE (excluded.seq>authority.seq OR (excluded.seq=authority.seq AND excluded.hash=authority.hash))
    AND NOT EXISTS (SELECT value FROM json_each(authority.revoked) EXCEPT SELECT value FROM json_each(excluded.revoked))`,
        )
        .run(root, seq, hash, JSON.stringify(revoked)).changes === 1
    );
  };
  scope(owner: string, thread: string) {
    check(owner.trim() && thread.trim());
    const db = this.#db;
    function gid(record: JsonObject) {
      check(
        object(record.grant) &&
          object(record.grant.body) &&
          typeof record.grant.body.id === "string",
      );
      return record.grant.body.id;
    }
    const journal: Journal = {
      async acknowledge(record) {
        db.prepare(
          "UPDATE grants SET acked=1 WHERE owner=? AND thread=? AND gid=? AND receipt IS NOT NULL",
        ).run(owner, thread, gid(record));
      },
      async reserve(record) {
        return (
          db
            .prepare(
              "INSERT OR IGNORE INTO grants(owner,thread,gid,binding) VALUES(?,?,?,?)",
            )
            .run(owner, thread, gid(record), JSON.stringify(record)).changes ===
          1
        );
      },
      async commit(record, receipt) {
        check(
          object(receipt.body) &&
            typeof receipt.body.id === "string" &&
            typeof receipt.body.from === "string" &&
            receipt.body.grant === gid(record),
        );
        const payload = JSON.stringify(receipt);
        return (
          db
            .prepare(
              `UPDATE grants SET issuer=?,rid=?,receipt=? WHERE owner=? AND thread=? AND gid=? AND binding=? AND (receipt IS NULL OR receipt=?)`,
            )
            .run(
              receipt.body.from,
              receipt.body.id,
              payload,
              owner,
              thread,
              gid(record),
              JSON.stringify(record),
              payload,
            ).changes === 1
        );
      },
    };
    return {
      journal,
      load(id: string) {
        const row = db
          .prepare(
            "SELECT binding,receipt FROM grants WHERE owner=? AND thread=? AND gid=?",
          )
          .get(owner, thread, id);
        check(row);
        return {
          record: JSON.parse(String(row.binding)) as JsonObject,
          receipt: row.receipt
            ? (JSON.parse(String(row.receipt)) as JsonObject)
            : undefined,
        };
      },
      // Local conversation acknowledgement is independent of provider ACK.
      deliveries() {
        return db
          .prepare(
            "SELECT gid FROM grants WHERE owner=? AND thread=? AND receipt IS NOT NULL AND gid NOT IN (SELECT gid FROM delivered) ORDER BY rowid",
          )
          .all(owner, thread)
          .map((row) => String(row.gid));
      },
      delivered(id: string) {
        db.prepare(
          "INSERT OR IGNORE INTO delivered SELECT gid FROM grants WHERE owner=? AND thread=? AND gid=? AND receipt IS NOT NULL",
        ).run(owner, thread, id);
      },
      pending() {
        return db
          .prepare(
            "SELECT gid FROM grants WHERE owner=? AND thread=? AND acked=0",
          )
          .all(owner, thread)
          .map((row) => String(row.gid));
      },
    };
  }
}

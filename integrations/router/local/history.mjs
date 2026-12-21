import { DatabaseSync } from "node:sqlite";
import { openSync, closeSync, constants, fstatSync } from "node:fs";

// This database is per owner and intentionally contains no request or response text.
export function privateFile(file) {
  const fd = openSync(
    file,
    constants.O_RDWR | constants.O_CREAT | (constants.O_NOFOLLOW ?? 0),
    0o600,
  );
  const s = fstatSync(fd);
  closeSync(fd);
  if (
    !s.isFile() ||
    (process.getuid && (s.uid !== process.getuid() || s.mode & 0o077))
  )
    throw Error("Protect the history file.");
}
export function history(file) {
  privateFile(file);
  const db = new DatabaseSync(file);
  db.exec(`PRAGMA busy_timeout=3000;
 CREATE TABLE IF NOT EXISTS events(
 id TEXT PRIMARY KEY, at TEXT DEFAULT CURRENT_TIMESTAMP, provider TEXT, route TEXT,
 kind TEXT, fields INTEGER, priceMicros INTEGER, ok INTEGER, ms INTEGER, rating INTEGER);
 CREATE INDEX IF NOT EXISTS by_route ON events(route);`);
  const columns = db.prepare("PRAGMA table_info(events)").all();
  for (const [key, type] of [
    ["checked", "INTEGER"],
    ["stage", "TEXT"],
  ])
    if (!columns.some((c) => c.name === key))
      db.exec("ALTER TABLE events ADD COLUMN " + key + " " + type);
  return {
    close() {
      db.close();
    },
    record(e) {
      db.prepare(
        "INSERT INTO events(id,provider,route,kind,fields,priceMicros,ok,ms,checked,stage) VALUES(?,?,?,?,?,?,?,?,?,?)",
      ).run(
        e.id,
        e.provider,
        e.route,
        e.kind,
        e.fields,
        e.priceMicros,
        +e.ok,
        e.ms,
        e.checked == null ? null : +e.checked,
        e.stage ?? "call",
      );
      db.exec(
        "DELETE FROM events WHERE rowid <= (SELECT rowid FROM events ORDER BY rowid DESC LIMIT 1 OFFSET 1000)",
      );
    },
    rate(id, value) {
      if (
        !["up", "down"].includes(value) ||
        !db
          .prepare("UPDATE events SET rating=? WHERE ok=1 AND id=?")
          .run(+(value === "up"), id).changes
      )
        throw Error("Unknown result");
    },
    recent() {
      return db
        .prepare(
          "SELECT id,at,provider,kind,fields,priceMicros,ok,ms,rating,checked,stage FROM events ORDER BY rowid DESC LIMIT 100",
        )
        .all();
    },
    stats(key) {
      return db
        .prepare(
          `SELECT count(checked) AS checked,(1.0+coalesce(sum(checked),0))/(2+count(checked)) AS evidence,count(*) AS samples,count(rating) AS ratings,avg(ms) AS ms,(1.0+sum(ok))/(2+count(*)) AS reliability,
 (1.0+coalesce(sum(rating),0))/(2+count(rating)) AS quality FROM
 (SELECT * FROM events WHERE route=? ORDER BY rowid DESC LIMIT 50)`,
        )
        .get(key);
    },
  };
}

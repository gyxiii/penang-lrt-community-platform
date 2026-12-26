"use strict";
// A one-time, private rollback copy on the mounted volume. No application routes expose it.
const fs = require("node:fs");
const path = require("node:path");
const { createHash, randomUUID } = require("node:crypto");
const { DatabaseSync, backup } = require("node:sqlite");

function inspect(db) {
  if (db.prepare("PRAGMA quick_check").get().quick_check !== "ok" ||
      db.prepare("PRAGMA foreign_key_check").get()) {
    throw new Error("Database integrity check failed during cutover.");
  }
  const schema = db.prepare("SELECT type, name, sql FROM sqlite_schema ORDER BY type, name").all();
  const hash = createHash("sha256").update(JSON.stringify(schema));
  let tables = 0;
  for (const { type, name } of schema) {
    if (type !== "table") continue;
    if (!name.startsWith("sqlite_")) tables++;
    const table = '"' + name.replaceAll('"', '""') + '"';
    hash.update(JSON.stringify(name));
    for (const row of db.prepare("SELECT * FROM " + table + " ORDER BY rowid").iterate()) {
      hash.update(JSON.stringify(row));
    }
  }
  return { tables, digest: hash.digest("hex") };
}

async function preservePreviousRelease(file) {
  const folder = path.join(path.dirname(file), "recovery");
  const target = path.join(folder, "before-lrt-cutover.sqlite");
  if (fs.existsSync(target)) {
    if (!fs.existsSync(file)) throw new Error("Existing volume is missing its live database.");
    return; // Never overwrite the original copy on a restart.
  }
  if (!fs.existsSync(file)) return; // First installation on a new volume.
  const source = new DatabaseSync(file, { readOnly: true });
  try {
    if (!source.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='registrations'").get()) return;
    const before = inspect(source);
    fs.mkdirSync(folder, { recursive: true, mode: 0o700 });
    const pending = path.join(folder, randomUUID() + ".pending");
    await backup(source, pending);
    fs.chmodSync(pending, 0o600);
    // Let SQLite close the copy's WAL cleanly so the backup is a standalone file.
    const copy = new DatabaseSync(pending);
    try {
      copy.exec("PRAGMA query_only = ON");
      if (inspect(copy).digest !== before.digest) throw new Error("Cutover copy verification failed.");
    } finally { copy.close(); }
    // Only publish a verified file. The Railway service runs one replica.
    fs.renameSync(pending, target);
    console.info("Cutover copy verified against source schema and rows:", before.tables, "application tables");
  } finally { source.close(); }
}

module.exports = { preservePreviousRelease };

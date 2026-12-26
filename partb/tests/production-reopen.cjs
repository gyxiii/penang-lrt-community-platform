"use strict";
// Exercise the production startup path only on freshly created temporary fixtures.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { randomBytes } = require("node:crypto");
const { DatabaseSync } = require("node:sqlite");
const { test } = require("node:test");

Object.assign(process.env, {
  NODE_ENV: "production", DB_FILE: ":memory:",
  ADMIN_PASSWORD: randomBytes(24).toString("hex"),
  STAFF_PASSWORD: randomBytes(24).toString("hex")
});
const { openDb } = require("../lib/db");

function temporaryFile(t) {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "mc-reopen-"));
  const file = path.join(folder, "fixture.db");
  t.after(() => {
    for (const suffix of ["", "-shm", "-wal", "-journal"]) {
      if (fs.existsSync(file + suffix)) fs.unlinkSync(file + suffix);
    }
    fs.rmdirSync(folder);
  });
  return file;
}

test("Production reopens a populated file without changing rows or filling absent samples", t => {
  const file = temporaryFile(t);
  const initial = openDb(file);
  try {
    initial.exec("UPDATE announcements SET id='TEST-EXISTING' WHERE id='MC-DEMO-005'");
  } finally { initial.close(); }
  const before = fs.readFileSync(file);
  const reopened = openDb(file);
  try {
    assert.equal(reopened.prepare("SELECT total_changes() AS n").get().n, 0);
    assert.equal(reopened.prepare("PRAGMA foreign_keys").get().foreign_keys, 1);
    assert.equal(reopened.prepare("PRAGMA query_only").get().query_only, 0);
    assert.equal(reopened.prepare("SELECT count(*) AS n FROM announcements WHERE id='MC-DEMO-005'").get().n, 0);
  } finally { reopened.close(); }
  assert.ok(before.equals(fs.readFileSync(file)), "Database bytes must be unchanged by a restart");
  const active = openDb(file);
  try {
    assert.equal(active.prepare("INSERT INTO audit_log (actor,action,target,at) VALUES (?,?,?,?)")
      .run("test", "check", "fixture", new Date().toISOString()).changes, 1);
  } finally { active.close(); }
});

test("An incompatible production file is rejected without migration or new tables", t => {
  const file = temporaryFile(t);
  const db = new DatabaseSync(file);
  try { db.exec("CREATE TABLE sessions (id TEXT PRIMARY KEY)"); } finally { db.close(); }
  const before = fs.readFileSync(file);
  assert.throws(() => openDb(file), /last_seen/);
  assert.ok(before.equals(fs.readFileSync(file)));
});

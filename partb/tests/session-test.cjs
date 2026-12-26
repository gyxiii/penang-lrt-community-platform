"use strict";
// Exercise the migration and session clocks against a disposable legacy database.
const assert = require("node:assert/strict");
const { DatabaseSync } = require("node:sqlite");
const { once } = require("node:events");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { hashPassword } = require("../lib/security");
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mc-session-"));
const file = path.join(dir, "upgrade.db");
Object.assign(process.env, {
  HOST: "127.0.0.1", PORT: "0", DB_FILE: file, NODE_ENV: "test", SECURE_COOKIE: "1",
  ADMIN_PASSWORD: "", STAFF_PASSWORD: "", TRUST_HTTPS_PROXY: "1", SESSION_HOURS: "8", IDLE_MINUTES: "30",
});
const fixture = new DatabaseSync(file);
fixture.exec(`
  CREATE TABLE users(id INTEGER PRIMARY KEY AUTOINCREMENT, email TEXT UNIQUE, name TEXT, password_hash TEXT,
    role TEXT CHECK (role IN ('staff','admin')), created_at TEXT);
  CREATE TABLE sessions(id TEXT PRIMARY KEY, user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
    csrf TEXT, created_at TEXT, expires_at TEXT);
  INSERT INTO users VALUES (77,'owner@example.test','Existing Owner','', 'admin',datetime('now'));
  INSERT INTO sessions VALUES ('existing',77,'legacy',datetime('now'),datetime('now','+8 hours'));
`);
fixture.prepare("UPDATE users SET password_hash=? WHERE id=77").run(hashPassword("ExistingOwner!"));
fixture.close();
const server = require("../server");
const db = new DatabaseSync(file);
const check = (message, result) => { assert.ok(result, message); console.log("PASS  " + message); };
async function run() {
  if (!server.listening) await once(server, "listening");
  const base = "http://127.0.0.1:" + server.address().port;
  const headers = { "X-Forwarded-Proto": "https" };
  const read = route => fetch(base + route, { headers, redirect: "manual" });
  check("Upgrade preserves account IDs, sessions and references", !db.prepare("PRAGMA foreign_key_check").get() &&
    db.prepare("SELECT user_id FROM sessions WHERE id = 'existing'").get().user_id === 77);
  check("Public routes reject insecure proxy requests", (await fetch(base + "/announcements.html")).status === 403);
  const first = await read("/api/auth/me");
  check("HTTPS proxy response includes HSTS", first.headers.has("Strict-Transport-Security"));
  const { csrfToken } = await first.json();
  const login = await fetch(base + "/api/auth/login", {
    method: "POST", headers: { ...headers, "Content-Type": "application/json", Cookie: "mc_csrf=" + csrfToken, "X-CSRF-Token": csrfToken },
    body: JSON.stringify({ email: "owner@example.test", password: "ExistingOwner!" }),
  });
  check("An upgraded account can still sign in", login.status === 200 && (await login.json()).user.id === 77);
  headers.Cookie = login.headers.getSetCookie().map(line => line.split(";")[0]).join("; ");
  const id = headers.Cookie.match(/mc_sid=([^;]+)/)[1];
  const row = () => db.prepare("SELECT * FROM sessions WHERE id=?").get(id);
  const previous = new Date(Date.now() - 20 * 60000).toISOString();
  const update = db.prepare("UPDATE sessions SET last_seen=? WHERE id=?");
  update.run(previous, id);
  await read("/css/style.css");
  await read("/api/health");
  check("Static assets and health checks do not prolong a session", row().last_seen === previous);
  const poll = await read("/api/feedback/MC-FB-DEMO-002?since=2");
  check("Background status checks do not prolong a session", poll.status === 200 && row().last_seen === previous);
  const queue = await read("/api/feedback");
  check("Active use refreshes the inactivity timer", queue.status === 200 && row().last_seen > previous);
  update.run(new Date(Date.now() - 31 * 60000).toISOString(), id);
  check("Idle sessions expire, lose access and are deleted", (await read("/api/feedback")).status === 403 &&
    !row() && (await read("/admin.html")).status === 302);
}
run().catch(error => { console.error(error); process.exitCode = 1; }).finally(async () => {
  db.close();
  const done = once(server, "close");
  server.close();
  server.closeAllConnections();
  await done;
  for (const suffix of ["","-wal","-shm","-journal"]) fs.rmSync(file + suffix, { force:true });
  fs.rmdirSync(dir);
});

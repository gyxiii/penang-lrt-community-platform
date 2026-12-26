"use strict";
// Run only against throwaway data, including the simulated older installation.
const assert = require("node:assert/strict");
const { once } = require("node:events");
const { randomBytes } = require("node:crypto");
const { mkdtempSync, readdirSync, rmdirSync, unlinkSync } = require("node:fs");
const { tmpdir } = require("node:os");
const { join } = require("node:path");
const { DatabaseSync } = require("node:sqlite");
const { test } = require("node:test");
const { hashPassword } = require("../lib/security");

const password = randomBytes(24).toString("hex");
Object.assign(process.env, {
  HOST: "127.0.0.1", PORT: "0", NODE_ENV: "test", DB_FILE: ":memory:",
  TRUST_HTTPS_PROXY: "0", SECURE_COOKIE: "0", ADMIN_PASSWORD: password,
  STAFF_PASSWORD: randomBytes(24).toString("hex"), SESSION_HOURS: "1", IDLE_MINUTES: "30"
});
const { openDb } = require("../lib/db");

test("A fresh database contains only the seven portal tables and two internal roles", () => {
  const fresh = openDb(":memory:");
  try {
    const names = fresh.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name");
    assert.deepEqual(names.all().map(row => row.name), [
      "announcements", "audit_log", "feedback", "feedback_history", "locations", "sessions", "users"
    ]);
    assert.deepEqual(fresh.prepare("SELECT role FROM users ORDER BY role").all().map(row => row.role), ["admin", "staff"]);
  } finally { fresh.close(); }
});

test("Retired endpoints are absent and existing records remain isolated", async t => {
  const dir = mkdtempSync(join(tmpdir(), "mc-scope-"));
  const file = join(dir, "fixture.db");
  const fixture = new DatabaseSync(file);
  let server;
  t.after(async () => {
    if (server?.listening) {
      const done = once(server, "close");
      server.close();
      server.closeAllConnections();
      await done;
    }
    fixture.close();
    for (const name of readdirSync(dir)) {
      if (/^fixture\.db(?:-wal|-shm|-journal)?$/.test(name)) unlinkSync(join(dir, name));
    }
    rmdirSync(dir);
  });
  // Synthetic records only. Do not copy a real database or reference a configured service.
  fixture.exec(`
    CREATE TABLE users (id INTEGER PRIMARY KEY, email TEXT UNIQUE, name TEXT,
      password_hash TEXT, role TEXT, created_at TEXT);
    CREATE TABLE sessions (id TEXT PRIMARY KEY, user_id INTEGER, csrf TEXT,
      created_at TEXT, last_seen TEXT, expires_at TEXT);
    CREATE TABLE events (id INTEGER PRIMARY KEY, title TEXT);
    CREATE TABLE registrations (event_id INTEGER, user_id INTEGER);
    CREATE TABLE tasks (event_id INTEGER, assigned_to INTEGER);
    INSERT INTO events VALUES (10,'Archived');
    INSERT INTO registrations VALUES (10,2);
    INSERT INTO tasks VALUES (10,3);
  `);
  const roles = ["admin", "participant", "reviewer", "staff"];
  const hash = hashPassword(password);
  const now = new Date().toISOString();
  const expires = new Date(Date.now() + 3600000).toISOString();
  for (const [i, role] of roles.entries()) {
    fixture.prepare("INSERT INTO users VALUES (?,?,?,?,?,?)").run(i+1, role+"@example.test", role, hash, role, now);
    fixture.prepare("INSERT INTO sessions VALUES (?,?,?,?,?,?)").run("test-"+role, i+1, "fixture", now, now, expires);
  }
  const stored = () => ["events", "registrations", "tasks", "users"].map(table =>
    fixture.prepare("SELECT * FROM " + table + " ORDER BY rowid").all());
  const before = stored();
  process.env.DB_FILE = file;
  server = require("../server");
  if (!server.listening) await once(server, "listening");
  const base = "http://127.0.0.1:" + server.address().port;
  async function send(path, role = "admin", method = "GET", data = {}) {
    const headers = { Origin: base, "Content-Type": "application/json", "X-CSRF-Token": "fixture",
      Cookie: "mc_sid=test-" + role + "; mc_csrf=fixture" };
    return fetch(base + path, { headers, redirect: "manual", method,
      body: method === "GET" ? undefined : JSON.stringify(data) });
  }
  await t.test("Staff can still open the dashboard and view feedback totals", async () => {
    const page = await send("/admin.html", "staff");
    assert.equal(page.status, 200);
    assert.match(page.headers.get("permissions-policy"), /camera=\(\)/);
    assert.equal((await send("/api/stats", "staff")).status, 200);
    assert.equal((await send("/api/users", "staff")).status, 403);
    assert.deepEqual((await (await send("/api/users")).json()).map(u => u.role), ["admin", "staff"]);
  });
  await t.test("Old pages, QR library and browser assets return 404", async () => {
    for (const path of ["/events.html", "/operations.html", "/vendor/jsQR.js", "/js/events.js", "/js/operations.js",
      "/js/analytics.js", "/css/operations.css", "/css/events.css", "/css/analytics.css"]) {
      assert.equal((await send(path)).status, 404, path);
    }
  });
  await t.test("No registration, admission, task or analytics API remains, even for an administrator", async () => {
    for (const path of ["/api/events", "/api/events/10/ticket", "/api/tasks", "/api/tasks/assignees",
      "/api/analytics", "/api/analytics/csv", "/api/analytics/pdf"]) {
      assert.equal((await send(path)).status, 404, path);
    }
    for (const path of ["/api/auth/register", "/api/events", "/api/events/10/register", "/api/events/check-in", "/api/tasks"]) {
      assert.equal((await send(path, "admin", "POST")).status, 404, path);
    }
    assert.equal((await send("/api/tasks/1", "admin", "PATCH")).status, 404);
  });
  await t.test("Inactive roles cannot sign in, reuse sessions or receive staff privileges", async () => {
    for (const [id, role] of [[2, "participant"], [3, "reviewer"]]) {
      assert.equal((await (await send("/api/auth/me", role)).json()).user, null);
      assert.equal((await send("/admin.html", role)).status, 302);
      assert.equal((await send("/api/feedback", role)).status, 403);
      assert.equal((await send("/api/auth/login", role, "POST", { email: role+"@example.test", password })).status, 401);
      assert.equal((await send("/api/users", "admin", "POST", { role, email: "other@example.test", name: "Fixture", password })).status, 400);
      assert.equal((await send("/api/users/"+id, "admin", "PATCH", { role: "staff" })).status, 404);
    }
  });
  await t.test("The synthetic historical rows stay intact", () => {
    assert.deepEqual(stored(), before);
    assert.equal(fixture.prepare("SELECT count(*) AS n FROM sessions WHERE user_id IN (2,3)").get().n, 2);
  });
});

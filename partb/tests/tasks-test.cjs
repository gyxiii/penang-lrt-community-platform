"use strict";
// Run as a stand-alone test process. The committee workflow uses an in-memory database only.
const assert = require("node:assert/strict");
const { test, after } = require("node:test");

Object.assign(process.env, { NODE_ENV: "test", STAFF_PASSWORD: "", ADMIN_PASSWORD: "" });
const { openDb } = require("../lib/db");
const { initEvents } = require("../lib/events");
const { initTasks, handleTasks } = require("../lib/tasks");
const db = openDb(":memory:");
after(() => db.close());
initEvents(db);
initTasks(db);
const users = Object.fromEntries(db.prepare("SELECT id AS user_id, name, email, role FROM users").all()
  .map((u) => [u.role, u]));
const task = {
  eventId: 1, title: "Arrange folding chairs", category: "Logistics",
  details: "24 chairs", assignedTo: users.staff.user_id, dueDate: "2028-02-29",
};

async function call(role, method, suffix = "", data = {}) {
  const url = new URL("/api/tasks" + suffix, "http://localhost");
  return handleTasks({
    db, method, url, pathname: url.pathname, session: users[role],
    requireRole: (session, roles) => session && roles.includes(session.role),
    readJson: async () => data,
    json: (_, status, body) => ({ status, body }),
    fail: (_, status, error) => ({ status, error }),
  });
}

test("Only staff and administrators choose assignees or write tasks", async () => {
  for (const role of ["anonymous", "participant", "reviewer"]) {
    assert.equal((await call(role, "POST", "", task)).status, 403);
    assert.equal((await call(role, "PATCH", "/1", { progress: 25 })).status, 403);
    assert.equal((await call(role, "GET", "/assignees")).status, 403);
    assert.equal((await call(role, "GET")).status, role === "reviewer" ? 200 : 403);
  }
  const { body } = await call("staff", "GET", "/assignees");
  assert.deepEqual(body.map(u => u.role).sort(), ["admin", "reviewer", "staff"]);
  assert.ok(body.every(u => !("email" in u) && !("password_hash" in u)));
});

test("Invalid event, assignment, due date and progress cause no writes", async () => {
  for (const invalid of [
    { eventId: 99999 }, { assignedTo: users.participant.user_id }, { dueDate: "2027-02-29" },
    { category: "Other" }, { progress: -1 }, { progress: 101 }, { progress: 0.5 }, { title: "   " },
  ]) {
    assert.equal((await call("admin", "POST", "", { ...task, ...invalid })).status, 422);
  }
  assert.equal((await call("staff", "PATCH", "/999", { progress: 10 })).status, 404);
  assert.equal((await call("admin", "GET", "?eventId=abc")).status, 400);
  assert.equal((await call("admin", "GET")).body.length, 0);
});

test("Assignment, progress, completion and audit trail stay consistent across events", async () => {
  const { status, body } = await call("staff", "POST", "", task);
  assert.equal(status, 201);
  assert.equal(body.status, "To do");
  const route = "/" + body.id;
  const update = await call("admin", "PATCH", route, { assignedTo: users.reviewer.user_id, progress: 45 });
  assert.equal(update.body.status, "In progress");
  assert.equal(update.body.assignee, users.reviewer.name);
  assert.equal((await call("staff", "PATCH", route, { progress: 150 })).status, 422);
  assert.equal((await call("reviewer", "GET", "?eventId=1")).body[0].progress, 45);
  assert.equal((await call("staff", "PATCH", route, { progress: 100 })).body.status, "Completed");
  const second = { ...task, category: "Committee", eventId: 2, assignedTo: users.admin.user_id };
  assert.equal((await call("admin", "POST", "", second)).status, 201);
  assert.equal((await call("reviewer", "GET", "?eventId=1")).body.length, 1);
  assert.equal((await call("staff", "GET", "?eventId=2")).body[0].category, "Committee");
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE action LIKE 'task.%'").get().n, 4);
});

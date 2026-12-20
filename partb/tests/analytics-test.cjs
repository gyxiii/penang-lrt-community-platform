"use strict";
// Run with node --experimental-sqlite tests/analytics-test.cjs
const assert = require("node:assert/strict");
Object.assign(process.env, { NODE_ENV: "test", ADMIN_PASSWORD: "", STAFF_PASSWORD: "" });
const { openDb } = require("../lib/db");
const { initEvents } = require("../lib/events");
const { initTasks } = require("../lib/tasks");
const { handleAnalytics } = require("../lib/analytics");
const db = openDb(":memory:");
initEvents(db);
initTasks(db);

async function read(suffix = "", role = "staff") {
  const url = new URL("http://localhost/api/analytics" + suffix);
  const res = {
    writeHead(status, headers) { this.status = status; this.headers = headers; },
    end(body) { this.body = body; },
  };
  const send = (response, status, body) => Object.assign(response, { status, body });
  await handleAnalytics({
    url, db, res, method: "GET", pathname: url.pathname, session: role ? { role } : null,
    requireRole: (user, roles) => user && roles.includes(user.role),
    json: send, fail: send,
  });
  return res;
}

async function run() {
  for (const suffix of ["", "/pdf", "/csv"]) {
    for (const role of [null, "participant"]) assert.equal((await read(suffix, role)).status, 403);
  }
  assert.equal((await read("?event=0")).status, 400);
  assert.equal((await read("?event=1&eventId=2")).status, 400);
  assert.equal((await read("?event=99999")).status, 404);
  const first = (await read("", "reviewer")).body.events[0];
  assert.equal(first.attendanceRate, null);
  assert.equal(first.completionRate, null);
  const title = '=Example, "槟城" & café';
  db.prepare("UPDATE events SET title = ?, capacity = 8 WHERE id = ?").run(title, first.id);
  const insert = db.prepare(`INSERT INTO registrations (event_id, user_id, token, created_at, checked_in_at)
    VALUES (?, ?, ?, CURRENT_TIMESTAMP, ?)`);
  insert.run(first.id, 1, "private-token-one", null);
  insert.run(first.id, 2, "private-token-two", new Date().toISOString());
  for (const [progress, status] of [[0, "To do"], [40, "In progress"], [100, "Completed"]]) {
    db.prepare(`INSERT INTO tasks (event_id, title, category, assigned_to, due_date, progress, status,
      created_by, created_at, updated_at) VALUES (?, 'Private details', 'Logistics', 1, '2027-01-01',
      ?, ?, 1, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)`).run(first.id, progress, status);
  }
  const query = "?event=" + first.id;
  const selected = (await read(query, "admin")).body;
  assert.equal(selected.events.length, 1);
  assert.deepEqual(selected.totals, {
    capacity: 8, registered: 2, attended: 1, tasks: 3, completed: 1, underway: 1, todo: 1,
    registrationRate: 25, attendanceRate: 50, completionRate: 33.3,
  });
  assert.doesNotMatch(JSON.stringify(selected), /private-token|Private details/);
  const all = (await read()).body.totals;
  assert.equal(all.registrationRate, Math.round(2000 / all.capacity) / 10);
  assert.equal(all.attendanceRate, 50);

  const csv = await read("/csv" + query, "reviewer");
  assert.equal(csv.status, 200);
  assert.match(csv.headers["Content-Disposition"], /attachment; filename=".+\.csv"/);
  const text = csv.body.toString("utf8");
  assert.ok(text.startsWith("\uFEFF"));
  assert.equal(text.trimEnd().split("\r\n").length, 2);
  assert.ok(text.includes(`"'=Example, ""槟城"" & café"`));
  assert.doesNotMatch(text, /private-token|Private details/);
  const pdf = await read("/pdf" + query, "reviewer");
  assert.equal(pdf.headers["Content-Type"], "application/pdf");
  assert.equal(pdf.body.subarray(0, 5).toString(), "%PDF-");
  assert.match(pdf.body.toString("latin1"), /%%EOF\s*$/);
  db.exec("DELETE FROM tasks; DELETE FROM registrations; DELETE FROM events");
  assert.deepEqual((await read()).body.events, []);
  assert.equal((await read("/csv")).body.toString().trimEnd().split("\r\n").length, 1);
  assert.equal((await read("/pdf")).status, 200);
  console.log("PASS  Event analytics: roles, filtered totals, empty events, CSV safety and PDF exports");
}

run().catch(error => { console.error(error); process.exitCode = 1; }).finally(() => db.close());

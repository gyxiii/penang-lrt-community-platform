"use strict";
// Always start private, throwaway servers. Never submit test data to a configured site.
const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const { once } = require("node:events");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { randomBytes } = require("node:crypto");
const { DatabaseSync } = require("node:sqlite");

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mutiarachat-"));
const file = path.join(dir, "test.db");
const env = { ...process.env, HOST: "127.0.0.1", PORT: "0", NODE_ENV: "test", SECURE_COOKIE: "0",
  TRUST_HTTPS_PROXY: "0", IDLE_MINUTES: "30", DB_FILE: file, ADMIN_PASSWORD: "", STAFF_PASSWORD: "", SESSION_HOURS: "1" };
let server;
let url;
let count = 0;
function pass(name, ok) {
  assert.ok(ok, name);
  count++;
  console.log("PASS  " + name);
}

async function start(overrides = {}) {
  server = spawn(process.execPath, [...process.execArgv, require.resolve("../server")],
    { env: { ...env, ...overrides }, stdio: ["ignore", "pipe", "inherit"] });
  const output = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("Server startup timeout")), 10000);
    server.once("error", reject);
    server.once("exit", () => { clearTimeout(timer); reject(new Error("Server exited during startup")); });
    server.stdout.once("data", (data) => { clearTimeout(timer); resolve(data.toString()); });
  });
  url = output.match(/http:\/\/127\.0\.0\.1:\d+/)[0];
}
async function stop() {
  if (server && server.exitCode === null && server.signalCode === null) {
    const done = once(server, "exit");
    server.kill();
    await done;
  }
}
function client() {
  const jar = new Map();
  return async (method, route, body, options = {}) => {
    const headers = { Origin: url, "Content-Type": "application/json",
      Cookie: Array.from(jar, ([key, value]) => key + "=" + value).join("; ") };
    if (method !== "GET" && jar.has("mc_csrf")) headers["X-CSRF-Token"] = jar.get("mc_csrf");
    const response = await fetch(url + route, { method, headers: { ...headers, ...options },
      body: body ? JSON.stringify(body) : undefined, redirect: "manual" });
    for (const line of response.headers.getSetCookie()) {
      const [key, value] = line.split(";")[0].split("=");
      if (value) jar.set(key, value); else jar.delete(key);
    }
    return { status: response.status, data: await response.json(), cookies: response.headers.getSetCookie(),
      etag: response.headers.get("etag") };
  };
}

async function checkNoticeManagement({ guest, staff, admin, item, samples }) {
  const list = "/api/announcements";
  const route = list + "/" + item.id;
  const before = await guest("GET", route);
  const managed = (await staff("GET", list + "?manage=1")).data.find(n => n.id === item.id);
  pass("The dashboard gets the current notice version", before.etag && managed.etag === before.etag);
  const match = { "If-Match": before.etag };
  const update = { title: "Updated pedestrian access at Gate C", locationId: "CS-GE-01" };
  for (const method of ["PATCH", "DELETE"]) {
    const body = method === "PATCH" ? update : null;
    pass("Only signed-in staff can " + method + " a notice", (await guest(method, route, body, match)).status === 403);
    pass(method + " requires a CSRF token and a matching origin",
      (await staff(method, route, body, { "X-CSRF-Token": "" })).status === 403 &&
      (await admin(method, route, body, { Origin: "https://other.example" })).status === 403);
  }
  for (const fields of [{}, { published: 0 }, { title: "no" }, { endDate: "2026-10-01" }, { locationId: "CS-BL-01" },
    { locationId: "" }, { location: { name: "Gate C", lat: 91, lng: 100 } }]) {
    assert.equal((await admin("PATCH", route, fields, match)).status, 422);
  }
  pass("Invalid edits leave the original record and locations intact",
    (await guest("GET", route)).etag === before.etag && (await guest("GET", "/api/locations")).data.length === 4);
  const moved = await staff("PATCH", route, update, match);
  pass("Editing keeps the original reference, unchanged fields and shared location",
    moved.status === 200 && moved.data.id === item.id && moved.data.title === update.title &&
    moved.data.location === "Gelugor" && moved.data.access === item.access && moved.etag !== before.etag &&
    (await guest("GET", list)).data.filter(n => n.locationId === item.locationId).length === 1);
  pass("Stale edits and deletes cannot overwrite a colleague's changes",
    (await admin("PATCH", route, { title: "Obsolete edit" }, match)).status === 412 &&
    (await admin("DELETE", route, null, match)).status === 412);
  const site = { name: "Gate C", lat: 5.365, lng: 100.31 };
  const changed = await admin("PATCH", route, { location: site }, { "If-Match": moved.etag });
  const places = (await guest("GET", "/api/locations")).data;
  pass("An administrator can link a new site without creating another notice",
    changed.status === 200 && places.length === 5 && places.some(p => p.id === changed.data.locationId &&
      p.lat === site.lat && p.lng === site.lng) && (await guest("GET", list)).data.length === 10);
  const removed = await staff("DELETE", route, null, { "If-Match": changed.etag });
  pass("Deleting removes the notice from search and detail",
    removed.status === 200 && removed.data.id === item.id && (await guest("GET", route)).status === 404 &&
    (await guest("GET", list + "?q=" + item.id)).data.length === 0);
  pass("Deleted notices cannot be edited or deleted again",
    (await admin("PATCH", route, update)).status === 404 && (await staff("DELETE", route)).status === 404);
  const demo = list + "/MC-DEMO-006";
  const neighbour = samples.find(n => n.id === "MC-DEMO-002");
  pass("Deleting a sample leaves its neighbour and the shared map site intact",
    (await admin("DELETE", demo)).status === 200 &&
    (await guest("GET", list + "/" + neighbour.id)).data.locationId === neighbour.locationId &&
    (await guest("GET", "/api/locations")).data.some(p => p.id === neighbour.locationId));
  const edited = await staff("PATCH", list + "/" + neighbour.id, { title: update.title });
  assert.equal(edited.status, 200);
  await stop();
  const audit = new DatabaseSync(file, { readOnly: true });
  try {
    const rows = audit.prepare("SELECT action, actor FROM audit_log WHERE target = ? ORDER BY id").all(item.id);
    pass("Each successful change has exactly one audit entry",
      rows.map(r => r.action).join() === "announcement.create,announcement.update,announcement.update,announcement.delete" &&
      rows[2].actor === "admin@mutiara.local" && rows[3].actor === "staff@mutiara.local");
  } finally { audit.close(); }
  await start();
  const retained = (await guest("GET", list)).data;
  pass("Edits persist and neither sample nor staff deletions reappear after restart",
    retained.length === 8 && !retained.some(n => n.id === item.id || n.id === "MC-DEMO-006") &&
    retained.some(n => n.id === neighbour.id && n.title === update.title));
}

async function run() {
  await start();
  const original = spawn(process.execPath, [require.resolve("./api-test")],
    { env: { ...env, BASE_URL: url }, stdio: "inherit" });
  assert.equal((await once(original, "exit"))[0], 0, "Original API suite failed");

  const admin = client(), staff = client(), guest = client(), member = client();
  const login = "/api/auth/login", users = "/api/users", notices = "/api/announcements";
  const credentials = { email: "admin@mutiara.local", password: "Admin123!" };
  const account = { email: "reviewer@example.test", name: "Test Reviewer", role: "staff", password: "Reviewer123!" };
  const report = { title: "Blocked bus stop", area: "gelugor", category: "Road access",
    location: "Bus stop near crossing", description: "Passengers cannot access the temporary bus stop." };
  const notice = { title: "Changed entrance near stop", type: "Pedestrian access", area: "gelugor",
    startDate: "2026-12-21", endDate: "2026-12-24", impact: "Walkway closed at the south entrance.",
    access: "Use the north entrance.", location: { name: "North entrance", lat: 5.3595, lng: 100.3112 } };
  const initial = await admin("GET", "/api/auth/me");
  const samples = (await guest("GET", notices)).data;
  const additions = samples.filter(n => /^MC-DEMO-00[5-8]$/.test(n.id));
  pass("Four dated notices join the original four, across all three sites", samples.length === 8 &&
    additions.length === 4 && new Set(additions.map(n => n.locationId)).size === 3 &&
    additions.filter(n => n.phase === "Current").length === 3 && additions.filter(n => n.phase === "Upcoming").length === 1);
  const today = new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10);
  pass("Notices are grouped by the Malaysian day with ended notices last",
    additions.find(n => n.id === "MC-DEMO-007").startDate === today &&
    samples.every((n, i) => n.phase !== "Ended" || samples.slice(i).every(m => m.phase === "Ended")));
  pass("First request sets exactly one matching CSRF cookie", initial.cookies.length === 1 &&
    initial.cookies[0].startsWith("mc_csrf=" + initial.data.csrfToken + ";"));
  pass("Login requires its CSRF header", (await admin("POST", login, credentials, { "X-CSRF-Token": "" })).status === 403);
  pass("Unexpected origin rejected", (await admin("POST", login, credentials, { Origin: "https://other.example" })).status === 403);
  const signed = await admin("POST", login, credentials);
  pass("Admin signs in and CSRF token rotates", signed.data.user.role === "admin" && signed.data.csrfToken !== initial.data.csrfToken);
  pass("Logout requires CSRF", (await admin("POST", "/api/auth/logout", null, { "X-CSRF-Token": "" })).status === 403);
  await Promise.all([guest("GET", "/api/meta"), staff("GET", "/api/meta"), member("GET", "/api/meta")]);
  pass("Anonymous visitors cannot publish", (await guest("POST", notices, notice)).status === 403);
  await staff("POST", login, { email: "staff@mutiara.local", password: "Staff123!" });
  pass("Staff cannot create users", (await staff("POST", users, account)).status === 403);
  pass("Administrator creates a staff account", (await admin("POST", users, account)).status === 201);
  pass("Duplicate email rejected", (await admin("POST", users, account)).status === 409);
  const created = (await member("POST", login, account)).data.user;
  pass("New staff account can sign in", created.role === "staff");
  const target = users + "/" + created.id;
  pass("Staff cannot change roles", (await staff("PATCH", target, { role: "admin" })).status === 403);
  pass("Administrator cannot demote self", (await admin("PATCH", users + "/" + signed.data.user.id, { role: "staff" })).status === 409);
  pass("Invalid roles rejected", (await admin("PATCH", target, { role: "other" })).status === 400);
  pass("Role change saved", (await admin("PATCH", target, { role: "admin" })).data.role === "admin");
  pass("Role change invalidates earlier sessions", (await member("GET", "/api/feedback")).status === 403);
  await member("POST", login, account);
  const list = await member("GET", users);
  pass("Re-login grants updated permissions without exposing password data", list.status === 200 && list.data.every(u => !("password_hash" in u)));
  pass("Impossible notice dates rejected", (await staff("POST", notices, { ...notice, startDate: "2026-02-30" })).status === 422);
  pass("Area and site must match", (await staff("POST", notices, { ...notice, location: null, locationId: "CS-GT-01" })).status === 422);
  pass("Out-of-range coordinates rejected", (await staff("POST", notices, { ...notice, location: { ...notice.location, lat: 91 } })).status === 422);
  const published = await staff("POST", notices, notice);
  const item = published.data;
  const points = (await guest("GET", "/api/locations")).data;
  pass("A notice and new coordinates are linked", published.status === 201 && points.length === 4 &&
    points.some(p => p.id === item.locationId && p.lat === notice.location.lat && p.lng === notice.location.lng));
  pass("Public search resolves the exact site", (await guest("GET", notices + "?q=" + item.id)).data[0].locationId === item.locationId);
  pass("Existing work site can be reused", (await staff("POST", notices, { ...notice, location: null, locationId: item.locationId })).data.locationId === item.locationId);
  pass("Invalid image data rejected", (await guest("POST", "/api/feedback", { ...report, photo: { dataUrl: "data:image/png;base64,VGVzdA==" } })).status === 422);
  const photo = { name: "marker.png", dataUrl: "data:image/png;base64," +
    fs.readFileSync(path.join(__dirname, "../public/assets/vendor/leaflet/images/marker-icon.png")).toString("base64") };
  const ref = (await guest("POST", "/api/feedback", { ...report, photo })).data.reference;
  const pathToFeedback = "/api/feedback/" + ref;
  pass("Feedback photo readable in a separate session", (await staff("GET", pathToFeedback)).data.photo.dataUrl === photo.dataUrl);
  const poll = pathToFeedback + "?since=1";
  assert.deepEqual((await guest("GET", poll)).data, { unchanged: true });
  pass("Unchanged polls skip photo data and unknown feedback still returns 404",
    (await guest("GET", "/api/feedback/MC-FB-MISSING?since=1")).status === 404);
  pass("Status update written", (await staff("PATCH", pathToFeedback, { status: "Responded", note: "New signs installed." })).status === 200);
  pass("An open tracking page can retrieve the latest full response", (await guest("GET", poll)).data.history[1].note === "New signs installed.");
  await stop();
  // Recreate an older installation with a mixture of sample and officer-owned data.
  const old = new DatabaseSync(file);
  try {
    old.exec("DELETE FROM announcements WHERE id IN ('MC-DEMO-005','MC-DEMO-006','MC-DEMO-007')");
    old.exec("UPDATE announcements SET title='Saved local edit' WHERE id='MC-DEMO-008'");
    old.prepare("UPDATE announcements SET start_date=?, end_date=? WHERE id='MC-DEMO-004'").run(today, today);
  } finally { old.close(); }
  await start();
  const upgraded = (await client()("GET", notices)).data;
  pass("Upgrade fills missing samples and preserves existing edits, staff notices and inclusive end dates",
    upgraded.length === 10 && upgraded.some(n => n.id === "MC-DEMO-008" && n.title === "Saved local edit") &&
    upgraded.some(n => n.id === "MC-DEMO-004" && n.phase === "Current") &&
    upgraded.some(n => n.id === item.id && n.title === item.title));
  const saved = (await client()("GET", pathToFeedback)).data;
  pass("Feedback and response survive a local server restart", saved.status === "Responded" && saved.history.length === 2 && saved.history[1].note === "New signs installed.");
  pass("Announcement and map link survive restart", (await client()("GET", notices + "/" + item.id)).data.locationId === item.locationId);
  await stop();
  await start();
  assert.deepEqual((await client()("GET", notices)).data, upgraded);
  pass("A second restart creates no duplicates and keeps announcement dates fixed", upgraded.length === 10);
  await checkNoticeManagement({ guest, staff, admin, item, samples });
  await stop();
  const secret = () => randomBytes(20).toString("hex");
  const password = secret();
  await start({ NODE_ENV: "production", DB_FILE: ":memory:", ADMIN_PASSWORD: password, STAFF_PASSWORD: secret() });
  const production = client();
  pass("Production hides demo hints", (await production("GET", "/api/meta")).data.demoAccounts === false);
  pass("Production rejects default demo credentials", (await production("POST", login, credentials)).status === 401);
  const prodLogin = await production("POST", login, { ...credentials, password });
  pass("Production bootstraps separate passwords and marks cookies Secure", prodLogin.status === 200 &&
    prodLogin.cookies.every(c => c.includes("; Secure")) && prodLogin.cookies.some(c => c.startsWith("mc_sid=") && c.includes("HttpOnly")));
  pass("Database health probe succeeds", (await production("GET", "/api/health")).data.database === "ready");
  console.log("\n" + count + "/" + count + " additional checks passed");
}
run().catch(e => { console.error(e); process.exitCode = 1; }).finally(async () => {
  await stop();
  for (const suffix of ["", "-shm", "-wal", "-journal"]) fs.rmSync(file + suffix, { force: true });
  fs.rmdirSync(dir);
});

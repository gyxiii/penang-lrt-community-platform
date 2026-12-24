"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { once } = require("node:events");
const { DatabaseSync } = require("node:sqlite");
const { PNG } = require("pngjs");
const jsQR = require("jsqr");

// Isolated HTTP clients, a temporary test database and no external requests.
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mutiarachat-events-"));
const file = path.join(dir, "events.db");
Object.assign(process.env, {
  HOST: "127.0.0.1", PORT: "0", DB_FILE: file, NODE_ENV: "test", ADMIN_PASSWORD: "",
  STAFF_PASSWORD: "", SECURE_COOKIE: "0", TRUST_HTTPS_PROXY: "0", SESSION_HOURS: "1", IDLE_MINUTES: "30"
});
const server = require("../server");
let base, passed = 0;

function check(label, ok) {
  assert.ok(ok, label);
  passed++;
  console.log("PASS  " + label);
}

function client() {
  const jar = new Map();
  return async (route, body, skipToken = false) => {
    const headers = { Origin: base, Cookie: [...jar].map(([k, v]) => k + "=" + v).join("; ") };
    if (body) {
      headers["Content-Type"] = "application/json";
      if (!skipToken) headers["X-CSRF-Token"] = jar.get("mc_csrf");
    }
    const response = await fetch(base + "/api/" + route, {
      method: body ? "POST" : "GET", headers, body: body && JSON.stringify(body)
    });
    for (const cookie of response.headers.getSetCookie()) {
      const [key, value] = cookie.split(";")[0].split("=");
      jar.set(key, value);
    }
    return { status: response.status, data: await response.json() };
  };
}

async function run() {
  if (!server.listening) await once(server, "listening");
  base = "http://127.0.0.1:" + server.address().port;
  const guest = client(), staff = client(), user = client(), other = client(), reviewer = client();
  const listing = await guest("events");
  check("Sample events are public", listing.status === 200 && listing.data.length === 3);
  const first = listing.data[0].id;
  const signup = "events/" + first + "/register", pass = "events/" + first + "/ticket";
  const gate = "events/check-in";
  check("Guest registration requires sign-in", (await guest(signup, {})).status === 403);
  await Promise.all([user, other, staff, reviewer].map((call) => call("auth/me")));
  const account = { name: "Test Guest", email: "guest@example.test", password: "TestGuest123!" };
  check("Self-registration cannot grant staff access",
    (await user("auth/register", { ...account, role: "staff" })).status === 403);
  const created = await user("auth/register", account);
  check("New participant signs in automatically", created.status === 201 && created.data.user.role === "participant");
  await other("auth/login", { email: "participant@mutiara.local", password: "Participant123!" });
  await staff("auth/login", { email: "staff@mutiara.local", password: "Staff123!" });
  await reviewer("auth/login", { email: "reviewer@mutiara.local", password: "Reviewer123!" });
  check("Registration requires a CSRF token", (await user(signup, {}, true)).status === 403);
  check("Staff cannot register as a participant", (await staff(signup, {})).status === 403);
  const registration = await user(signup, {});
  const { token, qrDataUrl } = registration.data;
  check("Registration issues a QR e-pass", registration.status === 201 && qrDataUrl.startsWith("data:image/png;base64,"));
  const png = PNG.sync.read(Buffer.from(qrDataUrl.split(",")[1], "base64"));
  const scanned = jsQR(Uint8ClampedArray.from(png.data), png.width, png.height);
  check("Printed QR payload decodes to the personal code", scanned?.data === token && token.length === 32);
  check("A participant can reopen the same pass", (await user(pass)).data.token === token);
  check("Another participant cannot retrieve this pass", (await other(pass)).status === 404);
  check("Duplicate registration is blocked", (await user(signup, {})).status === 409);
  const publicList = (await guest("events")).data;
  check("Public counts contain no ticket secrets", publicList[0].registeredCount === 1 &&
    !publicList[0].registered && !JSON.stringify(publicList).includes(token));
  check("Participants cannot check in guests", (await user(gate, { token })).status === 403);
  check("Reviewers cannot check in guests", (await reviewer(gate, { token })).status === 403);
  check("Invalid code is rejected", (await staff(gate, { token: "invalid" })).status === 400);
  check("Another event cannot use this pass", (await staff(gate, { eventId: first + 1, token })).status === 409);
  const early = await staff(gate, { eventId: first, token });
  check("Future events cannot be checked into, even with a valid pass", early.status === 409 && /opens.*MYT/.test(early.data.error));
  check("Omitting the event selection does not allow early admission", (await staff(gate, { token })).status === 409);
  const pending = (await user(pass)).data;
  check("Early attempt keeps the same QR pass active", !pending.checkedInAt && pending.qrDataUrl === qrDataUrl);
  const fixture = new DatabaseSync(file);
  try {
    check("Early attempts leave attendance and its audit trail untouched",
      !fixture.prepare("SELECT 1 FROM registrations WHERE checked_in_at IS NOT NULL").get() &&
      !fixture.prepare("SELECT 1 FROM audit_log WHERE action = 'event.check-in'").get());
    // Open just this fixture without changing the machine's clock.
    fixture.prepare("UPDATE events SET starts_at = ?, ends_at = ? WHERE id = ?")
      .run(new Date(Date.now() - 60000).toISOString(), new Date(Date.now() + 3600000).toISOString(), first);
  } finally { fixture.close(); }
  const admitted = await staff(gate, { eventId: first, token: scanned.data });
  check("Staff admission records participant and time", admitted.status === 200 &&
    admitted.data.name === account.name && admitted.data.checkedInAt);
  check("Duplicate admission is blocked", (await staff(gate, { token })).status === 409);
  const used = await user(pass);
  check("Used pass displays attendance and retires the QR", used.data.checkedInAt === admitted.data.checkedInAt &&
    used.data.qrDataUrl === null);
  const event = { title: "Community meeting", venue: "Test Hall", description: "Accessible route discussion.",
    capacity: 1, startsAt: new Date(Date.now() + 3600000).toISOString(), endsAt: new Date(Date.now() + 7200000).toISOString() };
  check("Participants cannot publish", (await user("events", event)).status === 403);
  check("Invalid dates rejected", (await staff("events", { ...event, endsAt: event.startsAt })).status === 422);
  check("Invalid capacity rejected", (await staff("events", { ...event, capacity: 0 })).status === 422);
  const published = await staff("events", event);
  check("Published event appears in another session", published.status === 201 &&
    (await guest("events")).data.some((e) => e.id === published.data.id && e.title === event.title));
  const lastSeat = "events/" + published.data.id + "/register";
  const attempts = await Promise.all([other(lastSeat, {}), user(lastSeat, {})]);
  check("Concurrent requests reserve the last seat once", attempts.filter((r) => r.status === 201).length === 1 &&
    attempts.some((r) => r.status === 409 && /full/.test(r.data.error)));
  const issued = attempts.find((r) => r.status === 201).data;
  // Move only this test fixture into the past without changing the system clock.
  const db = new DatabaseSync(file);
  try {
    db.prepare("UPDATE events SET starts_at = ?, ends_at = ? WHERE id = ?")
      .run("2020-01-02T01:00:00.000Z", "2020-01-02T03:00:00.000Z", published.data.id);
  } finally { db.close(); }
  check("Expired events reject reservations", (await user(lastSeat, {})).status === 410);
  check("Expired passes cannot check in", (await staff(gate, { token: issued.token })).status === 410);
  console.log(`\n${passed}/${passed} event checks passed`);
}

run().catch((error) => { console.error(error); process.exitCode = 1; }).finally(() => {
  server.close(() => {
    for (const suffix of ["", "-wal", "-shm", "-journal"]) fs.rmSync(file + suffix, { force: true });
    fs.rmdirSync(dir);
  });
  server.closeAllConnections();
});

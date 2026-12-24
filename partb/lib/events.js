"use strict";

const QRCode = require("qrcode");
const { randomToken } = require("./security");
const { transaction, nowIso } = require("./db");

function initEvents(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      title TEXT NOT NULL,
      venue TEXT NOT NULL,
      description TEXT NOT NULL,
      starts_at TEXT NOT NULL,
      ends_at TEXT NOT NULL CHECK (ends_at > starts_at),
      capacity INTEGER NOT NULL CHECK (capacity > 0),
      created_by INTEGER REFERENCES users(id),
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS registrations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      event_id INTEGER NOT NULL REFERENCES events(id),
      user_id INTEGER NOT NULL REFERENCES users(id),
      token TEXT NOT NULL UNIQUE,
      created_at TEXT NOT NULL,
      checked_in_at TEXT,
      checked_in_by INTEGER REFERENCES users(id),
      UNIQUE(event_id, user_id)
    );
    CREATE INDEX IF NOT EXISTS idx_registrations_user ON registrations(user_id);
  `);
  transaction(db, () => {
    if (db.prepare("SELECT 1 FROM events LIMIT 1").get()) return;
    // Keep the fictional sessions upcoming on first launch. Dates persist across restarts.
    const today = new Date();
    const startOfDay = Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate());
    const insert = db.prepare(`INSERT INTO events
      (title, venue, description, starts_at, ends_at, capacity, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)`);
    const samples = [
      ["Pedestrian access briefing", "Gelugor Community Hall",
        "Walk through the temporary crossing plan with the project team and ask about accessible routes to bus stops.", 2, 10, 36],
      ["Shopfront and delivery access", "George Town Community Centre",
        "Bring a delivery schedule and discuss loading bays, customer entrances and proposed diversion signs.", 21, 14, 24],
      ["Construction noise and working hours", "Bayan Lepas Meeting Hall",
        "Review the upcoming work schedule and learn how to report evening noise near your home.", 45, 18, 48]
    ];
    for (const [title, venue, description, days, hourMYT, capacity] of samples) {
      const start = startOfDay + (days * 24 + hourMYT - 8) * 3600000;
      insert.run(title, venue, description, new Date(start).toISOString(),
        new Date(start + 3600000).toISOString(), capacity, nowIso());
    }
  });
}

// Expose the current participant's registration state only. QR tokens never appear in listings.
function listEvents(db, userId) {
  const now = nowIso();
  return db.prepare(`SELECT e.id, e.title, e.venue, e.description, e.capacity,
      e.starts_at AS startsAt, e.ends_at AS endsAt,
      (SELECT COUNT(*) FROM registrations WHERE event_id = e.id) AS registeredCount,
      mine.id AS registrationId, mine.checked_in_at AS checkedInAt
    FROM events e LEFT JOIN registrations mine ON mine.event_id = e.id AND mine.user_id = ?
    ORDER BY (e.ends_at <= ?), e.starts_at, e.id`).all(userId, now).map((event) => ({
      ...event, ended: event.endsAt <= now, registered: event.registrationId !== null,
      remaining: event.capacity - event.registeredCount
    }));
}

function isoDate(value) {
  if (typeof value !== "string" ||
      !/^\d{4}-\d\d-\d\dT\d\d:\d\d(?::\d\d(?:\.\d{1,3})?)?(?:Z|[+-]\d\d:\d\d)$/.test(value)) return null;
  const day = new Date(value.slice(0, 10));
  if (!Number.isFinite(day.getTime()) || day.toISOString().slice(0, 10) !== value.slice(0, 10)) return null;
  return Number.isFinite(Date.parse(value)) ? new Date(value).toISOString() : null;
}

function audit(db, session, action, id) {
  db.prepare("INSERT INTO audit_log (actor, action, target, at) VALUES (?, ?, ?, ?)")
    .run(session.email, action, String(id), nowIso());
}

function publish(db, session, body) {
  const fields = {};
  function readText(key, min, max) {
    const value = typeof body[key] === "string" ? body[key].trim() : "";
    if (value.length < min || value.length > max) fields[key] = `Enter ${min} to ${max} characters.`;
    return value;
  }
  const title = readText("title", 3, 120);
  const venue = readText("venue", 3, 150);
  const description = readText("description", 10, 1200);
  const start = isoDate(body.startsAt), end = isoDate(body.endsAt);
  if (!start) fields.startsAt = "Enter a valid start time.";
  if (!end || end <= start || end <= nowIso()) fields.endsAt = "End after the start time and the current time.";
  if (!Number.isInteger(body.capacity) || body.capacity < 1 || body.capacity > 10000) {
    fields.capacity = "Enter a whole number from 1 to 10,000.";
  }
  if (Object.keys(fields).length) return { status: 422, error: "Please check the event details.", fields };
  return transaction(db, () => {
    const id = db.prepare(`INSERT INTO events
      (title, venue, description, starts_at, ends_at, capacity, created_by, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(title, venue, description, start, end, body.capacity, session.user_id, nowIso()).lastInsertRowid;
    audit(db, session, "event.publish", id);
    return { status: 201, data: { id, title, venue, description, startsAt: start, endsAt: end, capacity: body.capacity } };
  });
}

function register(db, session, id) {
  // BEGIN IMMEDIATE serialises the last-seat check with the insert.
  return transaction(db, () => {
    const event = db.prepare("SELECT capacity, ends_at FROM events WHERE id = ?").get(id);
    if (!event) return { status: 404, error: "Event not found." };
    if (event.ends_at <= nowIso()) return { status: 410, error: "This event has ended." };
    if (db.prepare("SELECT 1 FROM registrations WHERE event_id = ? AND user_id = ?").get(id, session.user_id)) {
      return { status: 409, error: "You already have an e-pass for this event." };
    }
    if (db.prepare("SELECT COUNT(*) AS n FROM registrations WHERE event_id = ?").get(id).n >= event.capacity) {
      return { status: 409, error: "This event is full." };
    }
    const result = db.prepare("INSERT INTO registrations (event_id, user_id, token, created_at) VALUES (?, ?, ?, ?)")
      .run(id, session.user_id, randomToken(24), nowIso());
    audit(db, session, "event.register", result.lastInsertRowid);
    return { status: 201 };
  });
}

async function ticket(db, session, id) {
  const row = db.prepare(`SELECT r.id AS registrationId, r.event_id AS eventId, r.token, r.created_at AS registeredAt,
      r.checked_in_at AS checkedInAt, e.title, e.venue, e.starts_at AS startsAt, e.ends_at AS endsAt, u.name
    FROM registrations r JOIN events e ON e.id = r.event_id JOIN users u ON u.id = r.user_id
    WHERE r.event_id = ? AND r.user_id = ?`).get(id, session.user_id);
  if (!row) return { status: 404, error: "You have no e-pass for this event." };
  const ended = row.endsAt <= nowIso();
  const qrDataUrl = row.checkedInAt || ended ? null : await QRCode.toDataURL(row.token, {
    errorCorrectionLevel: "M", margin: 4, width: 320
  });
  return { status: 200, data: { ...row, ended, qrDataUrl } };
}

function checkIn(db, session, body) {
  const token = typeof body.token === "string" ? body.token.trim() : "";
  if (!/^[A-Za-z0-9_-]{32}$/.test(token)) return { status: 400, error: "Enter a valid e-pass code." };
  return transaction(db, () => {
    const row = db.prepare(`SELECT r.id, r.event_id, r.checked_in_at, e.title, e.starts_at, e.ends_at, u.name
      FROM registrations r JOIN events e ON e.id = r.event_id JOIN users u ON u.id = r.user_id
      WHERE r.token = ?`).get(token);
    if (!row) return { status: 404, error: "E-pass not found." };
    if (body.eventId != null && body.eventId !== row.event_id) return { status: 409, error: "This e-pass is for another event." };
    if (row.checked_in_at) return { status: 409, error: "This e-pass has already been checked in." };
    const checkedInAt = nowIso();
    if (checkedInAt < row.starts_at) {
      const opens = new Intl.DateTimeFormat("en-MY", { timeZone: "Asia/Kuala_Lumpur",
        dateStyle: "medium", timeStyle: "short" }).format(new Date(row.starts_at));
      return { status: 409, error: `Check-in opens at the start of this event (${opens} MYT). The pass is still valid.` };
    }
    if (row.ends_at <= checkedInAt) return { status: 410, error: "This e-pass has expired." };
    db.prepare("UPDATE registrations SET checked_in_at = ?, checked_in_by = ? WHERE id = ?")
      .run(checkedInAt, session.user_id, row.id);
    audit(db, session, "event.check-in", row.id);
    return { status: 200, data: { ok: true, eventId: row.event_id, title: row.title, name: row.name, checkedInAt } };
  });
}

async function handleEvents({ req, res, db, session, method, pathname, json, fail, readJson, requireRole }) {
  if (method === "GET" && pathname === "/api/events") {
    return json(res, 200, listEvents(db, session?.user_id ?? null));
  }
  let result;
  if (method === "POST" && ["/api/events", "/api/events/check-in"].includes(pathname)) {
    if (!requireRole(session, ["staff", "admin"])) return fail(res, 403, "Staff sign-in required.");
    const body = await readJson(req, 16384);
    result = pathname === "/api/events" ? publish(db, session, body) : checkIn(db, session, body);
  } else {
    const match = pathname.match(/^\/api\/events\/([1-9]\d{0,14})\/(register|ticket)$/);
    if (!match) return fail(res, 404, "Unknown event endpoint.");
    if (!requireRole(session, ["participant"])) return fail(res, 403, "Sign in with a participant account.");
    const id = Number(match[1]);
    if (method === "POST" && match[2] === "register") {
      const outcome = register(db, session, id);
      if (outcome.error) return fail(res, outcome.status, outcome.error);
      result = await ticket(db, session, id);
      result.status = 201;
    } else if (method === "GET" && match[2] === "ticket") {
      result = await ticket(db, session, id);
    } else return fail(res, 405, "Method not allowed.");
  }
  return result.error ? fail(res, result.status, result.error, result.fields) : json(res, result.status, result.data);
}

module.exports = { initEvents, handleEvents };

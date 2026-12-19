"use strict";
/* SQLite schema, seed data and small query helpers. */
const fs = require("node:fs");
const path = require("node:path");
const { DatabaseSync } = require("node:sqlite");
const { hashPassword } = require("./security");
const { AREAS } = require("./validate");

const SCHEMA = `
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS users (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  email         TEXT NOT NULL UNIQUE,
  name          TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  role          TEXT NOT NULL CHECK (role IN ('staff', 'admin')),
  created_at    TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  id         TEXT PRIMARY KEY,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  csrf       TEXT NOT NULL,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS locations (
  id     TEXT PRIMARY KEY,
  name   TEXT NOT NULL,
  area   TEXT NOT NULL,
  lat    REAL NOT NULL,
  lng    REAL NOT NULL,
  note   TEXT NOT NULL DEFAULT ''
);

CREATE TABLE IF NOT EXISTS announcements (
  id          TEXT PRIMARY KEY,
  title       TEXT NOT NULL,
  type        TEXT NOT NULL,
  area        TEXT NOT NULL,
  location_id TEXT REFERENCES locations(id),
  start_date  TEXT NOT NULL,
  end_date    TEXT NOT NULL,
  impact      TEXT NOT NULL,
  access      TEXT NOT NULL,
  published   INTEGER NOT NULL DEFAULT 1,
  created_by  INTEGER REFERENCES users(id),
  created_at  TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS feedback (
  id          TEXT PRIMARY KEY,
  title       TEXT NOT NULL,
  category    TEXT NOT NULL,
  area        TEXT NOT NULL,
  location    TEXT NOT NULL,
  description TEXT NOT NULL,
  photo_name  TEXT,
  photo_data  TEXT,
  status      TEXT NOT NULL CHECK (status IN ('Submitted', 'In Progress', 'Responded')),
  created_at  TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS feedback_history (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  feedback_id TEXT NOT NULL REFERENCES feedback(id) ON DELETE CASCADE,
  status      TEXT NOT NULL,
  note        TEXT NOT NULL,
  actor       TEXT NOT NULL,
  at          TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS audit_log (
  id       INTEGER PRIMARY KEY AUTOINCREMENT,
  actor    TEXT NOT NULL,
  action   TEXT NOT NULL,
  target   TEXT NOT NULL,
  at       TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_feedback_status ON feedback(status);
CREATE INDEX IF NOT EXISTS idx_history_feedback ON feedback_history(feedback_id);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);
`;

const LOCATIONS = [
  ["CS-GT-01", "George Town", "george-town", 5.4148, 100.329, "Sample work area near the heritage core."],
  ["CS-GE-01", "Gelugor", "gelugor", 5.356, 100.303, "Sample work area beside the main road corridor."],
  ["CS-BL-01", "Bayan Lepas", "bayan-lepas", 5.304, 100.285, "Sample work area near the industrial estate."],
];

const ANNOUNCEMENTS = [
  ["MC-DEMO-001", "Temporary road access changes", "Road access", "george-town", "CS-GT-01",
    "2026-11-05", "2026-11-08",
    "Road users may need to follow temporary diversion signs and allow additional travel time.",
    "Check official traffic directions at the location. This prototype does not provide verified route guidance."],
  ["MC-DEMO-002", "Pedestrian access arrangement", "Pedestrian access", "gelugor", "CS-GE-01",
    "2026-11-12", "2026-11-15",
    "Pedestrians may be directed to a clearly marked temporary walkway while nearby work is in progress.",
    "Follow on-site safety signs and directions from authorised personnel."],
  ["MC-DEMO-003", "Planned construction activity", "Construction schedule", "bayan-lepas", "CS-BL-01",
    "2026-11-19", "2026-11-21",
    "Nearby residents and businesses may notice construction activity during the illustrative period.",
    "For real construction schedules, consult verified official project channels."],
  ["MC-DEMO-004", "Community information update", "General update", "george-town", "CS-GT-01",
    "2026-11-24", "2026-12-24",
    "The example illustrates the type of information that may be relevant to residents and local businesses.",
    "This is sample content and should not be treated as a real construction advisory."],
];

const SAMPLES = [
  ["MC-FB-DEMO-001", "Evening construction noise", "Noise", "bayan-lepas",
    "Sample residential street near the work area",
    "Evening works can be heard from the nearby residential street. Please review the proposed working hours and share a community update.",
    "Submitted", "2026-10-24T02:30:00.000Z",
    [["Submitted", "Your sample report has been recorded.", "MutiaraChat", "2026-10-24T02:30:00.000Z"]]],
  ["MC-FB-DEMO-002", "Temporary walkway is difficult to follow", "Pedestrian access", "gelugor",
    "Sample walkway beside the construction boundary",
    "The temporary pedestrian route is unclear at the corner beside the work area. Additional directional signs would help people find the entrance.",
    "In Progress", "2026-10-22T01:15:00.000Z",
    [["Submitted", "Your sample report has been recorded.", "MutiaraChat", "2026-10-22T01:15:00.000Z"],
     ["In Progress", "The example site team is reviewing the temporary walkway signs.", "Project team (sample)", "2026-10-23T06:00:00.000Z"]]],
  ["MC-FB-DEMO-003", "Customer access to a shop entrance", "Business access", "george-town",
    "Sample shopfront next to temporary barriers",
    "Temporary barriers make the usual shop entrance difficult to find. Please explain how customers can access the premises during the works.",
    "Responded", "2026-10-20T03:00:00.000Z",
    [["Submitted", "Your sample report has been recorded.", "MutiaraChat", "2026-10-20T03:00:00.000Z"],
     ["In Progress", "The example team is reviewing access with the shop owner.", "Project team (sample)", "2026-10-21T02:00:00.000Z"],
     ["Responded", "Sample response: temporary entrance signs have been proposed and an access update has been shared with the shop owner. This is a fictional demonstration response.", "Project team (sample)", "2026-10-22T08:30:00.000Z"]]],
];

function nowIso() {
  return new Date().toISOString();
}

function openDb(file) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec(SCHEMA);
  seed(db);
  return db;
}

function seed(db) {
  const counts = db.prepare("SELECT (SELECT COUNT(*) FROM users) AS users, (SELECT COUNT(*) FROM announcements) AS notices").get();
  if (!counts.users) {
    const insert = db.prepare("INSERT INTO users (email, name, password_hash, role, created_at) VALUES (?, ?, ?, ?, ?)");
    insert.run("admin@mutiara.local", "Portal Administrator", hashPassword("Admin123!"), "admin", nowIso());
    insert.run("staff@mutiara.local", "Project Communication Officer", hashPassword("Staff123!"), "staff", nowIso());
  }
  if (!counts.notices) {
    const insertLoc = db.prepare("INSERT INTO locations (id, name, area, lat, lng, note) VALUES (?, ?, ?, ?, ?, ?)");
    LOCATIONS.forEach((row) => insertLoc.run(...row));

    const insertNotice = db.prepare(`INSERT INTO announcements
      (id, title, type, area, location_id, start_date, end_date, impact, access, published, created_by, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, NULL, ?)`);
    ANNOUNCEMENTS.forEach((row) => insertNotice.run(...row, nowIso()));

    const insert = db.prepare(`INSERT INTO feedback
      (id, title, category, area, location, description, photo_name, photo_data, status, created_at)
      VALUES (?, ?, ?, ?, ?, ?, NULL, NULL, ?, ?)`);
    const insertHistory = db.prepare("INSERT INTO feedback_history (feedback_id, status, note, actor, at) VALUES (?, ?, ?, ?, ?)");
    SAMPLES.forEach(([id, title, category, area, location, description, status, created, history]) => {
      insert.run(id, title, category, area, location, description, status, created);
      history.forEach((h) => insertHistory.run(id, ...h));
    });
  }
}

/* ---------- query helpers ---------- */

function areaName(key) {
  return AREAS[key] || key;
}

function listAnnouncements(db, { q = "", area = "", type = "" } = {}) {
  const rows = db.prepare(`SELECT a.*, l.name AS site_name FROM announcements a
    LEFT JOIN locations l ON l.id = a.location_id
    WHERE a.published = 1 ORDER BY a.start_date DESC`).all();
  const keyword = q.toLowerCase();
  return rows
    .filter((r) => (area ? r.area === area : true))
    .filter((r) => (type ? r.type === type : true))
    .filter((r) => (keyword ? `${r.title} ${r.impact} ${r.access} ${r.type} ${r.site_name || ""}`.toLowerCase().includes(keyword) : true))
    .map((r) => ({
      id: r.id,
      title: r.title,
      type: r.type,
      area: r.area,
      areaLabel: areaName(r.area),
      location: r.site_name || "",
      startDate: r.start_date,
      endDate: r.end_date,
      impact: r.impact,
      access: r.access,
      summary: r.impact,
    }));
}

function getAnnouncement(db, id) {
  const r = db.prepare(`SELECT a.*, l.name AS site_name FROM announcements a
    LEFT JOIN locations l ON l.id = a.location_id WHERE a.id = ? AND a.published = 1`).get(id);
  if (!r) return null;
  return {
    id: r.id,
    title: r.title,
    type: r.type,
    area: r.area,
    areaLabel: areaName(r.area),
    location: r.site_name || "",
    startDate: r.start_date,
    endDate: r.end_date,
    impact: r.impact,
    access: r.access,
    summary: r.impact,
  };
}

function listLocations(db) {
  return db.prepare("SELECT * FROM locations ORDER BY id").all().map((r) => ({ ...r, areaLabel: areaName(r.area) }));
}

function getFeedback(db, ref) {
  const row = db.prepare("SELECT * FROM feedback WHERE id = ?").get(String(ref).toUpperCase());
  if (!row) return null;
  const history = db.prepare("SELECT status, note, actor, at FROM feedback_history WHERE feedback_id = ? ORDER BY at ASC").all(row.id);
  return {
    id: row.id,
    title: row.title,
    category: row.category,
    area: row.area,
    areaLabel: areaName(row.area),
    location: row.location,
    description: row.description,
    status: row.status,
    createdAt: row.created_at,
    photo: row.photo_data ? { name: row.photo_name, dataUrl: row.photo_data } : null,
    history,
  };
}

function listFeedback(db, { q = "", status = "", area = "", category = "" } = {}) {
  const rows = db.prepare("SELECT * FROM feedback ORDER BY created_at DESC").all();
  const keyword = q.toLowerCase();
  return rows
    .filter((r) => (status ? r.status === status : true))
    .filter((r) => (area ? r.area === area : true))
    .filter((r) => (category ? r.category === category : true))
    .filter((r) => (keyword ? `${r.id} ${r.title} ${r.location} ${r.description}`.toLowerCase().includes(keyword) : true))
    .map((r) => ({
      id: r.id,
      title: r.title,
      category: r.category,
      area: r.area,
      areaLabel: areaName(r.area),
      location: r.location,
      status: r.status,
      createdAt: r.created_at,
    }));
}

function stats(db) {
  const rows = db.prepare("SELECT status, COUNT(*) AS n FROM feedback GROUP BY status").all();
  const out = { total: 0, Submitted: 0, "In Progress": 0, Responded: 0 };
  rows.forEach((r) => {
    out[r.status] = r.n;
    out.total += r.n;
  });
  return out;
}

module.exports = {
  openDb,
  nowIso,
  areaName,
  listAnnouncements,
  getAnnouncement,
  listLocations,
  getFeedback,
  listFeedback,
  stats,
};

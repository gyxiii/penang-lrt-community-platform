"use strict";
/* SQLite schema, seed data and small query helpers. */
const fs = require("node:fs");
const path = require("node:path");
const { DatabaseSync } = require("node:sqlite");
const { hashPassword } = require("./security");
const { AREAS } = require("./validate");

const USERS_SCHEMA = `CREATE TABLE IF NOT EXISTS users (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  email         TEXT NOT NULL UNIQUE,
  name          TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  role          TEXT NOT NULL CHECK (role IN ('staff', 'admin')),
  created_at    TEXT NOT NULL
);`;

const SCHEMA = `
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;

${USERS_SCHEMA}

CREATE TABLE IF NOT EXISTS sessions (
  id         TEXT PRIMARY KEY,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  csrf       TEXT NOT NULL,
  created_at TEXT NOT NULL,
  last_seen  TEXT,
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

// Malaysia observes UTC+8 all year. End dates include the full local calendar day.
function malaysiaDay(now = new Date(), offset = 0) {
  return new Date(now.getTime() + (8 + 24 * offset) * 3600000).toISOString().slice(0, 10);
}

// Date each sample once on upgrade. Never extend it on restart or overwrite staff content.
function addCurrentNotices(db) {
  const now = new Date();
  const insert = db.prepare(`INSERT INTO announcements
    (id, title, type, area, location_id, start_date, end_date, impact, access, published, created_by, created_at)
    SELECT ?, ?, ?, area, id, ?, ?, ?, ?, 1, NULL, ? FROM locations WHERE id = ? AND area = ?
    ON CONFLICT(id) DO NOTHING`);
  const notices = [
    ["MC-DEMO-005", "Morning deliveries near the heritage district", "Road access", "CS-GT-01", "george-town", -2, 42,
      "Morning deliveries share a narrower lane with construction vehicles in this example.",
      "The sample plan keeps the marked loading bay open and leaves the shop entrances clear."],
    ["MC-DEMO-006", "Step-free path to the bus stop", "Pedestrian access", "CS-GE-01", "gelugor", -1, 49,
      "In this example, barriers narrow the usual pedestrian route beside the bus stop.",
      "The sample plan shows a temporary walkway with ramps and a signed crossing beside the shelter."],
    ["MC-DEMO-007", "Daytime works near the industrial estate", "Construction schedule", "CS-BL-01", "bayan-lepas", 0, 56,
      "In this example, daytime resurfacing may cause intermittent noise and short waits at the estate entrance.",
      "The sample plan keeps one entrance open for deliveries and a separate path for people on foot."],
    ["MC-DEMO-008", "Shopfront access during the next phase", "General update", "CS-GT-01", "george-town", 7, 63,
      "The next phase of this sample project moves the work fence closer to the shopfronts.",
      "The example layout retains a covered path to the shops and a separate delivery point."]
  ];
  for (const [id, title, type, site, area, start, end, impact, access] of notices) {
    insert.run(id, title, type, malaysiaDay(now, start), malaysiaDay(now, end), impact, access, now.toISOString(), site, area);
  }
}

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

function checkProductionAccounts(db) {
  // Keep the production guard for all historic demo accounts, including retired roles.
  const { verifyPassword } = require("./security");
  for (const row of db.prepare("SELECT password_hash FROM users WHERE email IN (?, ?, ?, ?)").all("admin@mutiara.local", "staff@mutiara.local", "participant@mutiara.local", "reviewer@mutiara.local")) {
    if (["Admin123!", "Staff123!", "Participant123!", "Reviewer123!"].some(password => verifyPassword(password, row.password_hash))) {
      throw new Error("Production cannot use the local demonstration database. Configure a separate DB_FILE.");
    }
  }
}

// A deployment must not re-seed, migrate or rebuild an existing production database.
// Restrict this connection to reads until the checks have passed, before serving requests.
function verifyExistingDatabase(db) {
  db.exec("PRAGMA foreign_keys = ON; PRAGMA query_only = ON");
  if (db.prepare("PRAGMA quick_check").get().quick_check !== "ok" ||
      db.prepare("PRAGMA foreign_key_check").get()) {
    throw new Error("Existing database failed integrity checks. No changes were made.");
  }
  db.prepare("SELECT last_seen FROM sessions LIMIT 0").get();
  const counts = db.prepare(`SELECT
    (SELECT count(*) FROM users) AS users,
    (SELECT count(*) FROM announcements) AS announcements,
    (SELECT count(*) FROM locations) AS locations,
    (SELECT count(*) FROM feedback) AS feedback,
    (SELECT count(*) FROM feedback_history) AS history,
    (SELECT count(*) FROM audit_log) AS audit`).get();
  if (!counts.users) throw new Error("Existing production database has no accounts. Refusing to seed it.");
  checkProductionAccounts(db);
  db.exec("PRAGMA query_only = OFF");
  console.info("Existing database verified, no startup writes:", JSON.stringify(counts));
}

function openDb(file) {
  const existing = production && file !== ":memory:" && fs.existsSync(file);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  try {
    if (existing) {
      verifyExistingDatabase(db);
    } else {
      db.exec(SCHEMA);
      ensureSessionClock(db);
      transaction(db, () => seed(db));
    }
    return db;
  } catch (error) {
    db.close();
    throw error;
  }
}

// Support older session clocks without rebuilding users or any domain table.
function ensureSessionClock(db) {
  if (!db.prepare("PRAGMA table_info(sessions)").all().some(col => col.name === "last_seen")) {
    db.exec("ALTER TABLE sessions ADD COLUMN last_seen TEXT");
    db.exec("UPDATE sessions SET last_seen = created_at WHERE last_seen IS NULL");
  }
}

// Group writes with their history/audit rows. Keep callbacks synchronous.
function transaction(db, fn) {
  db.exec("BEGIN IMMEDIATE");
  try {
    const result = fn();
    db.exec("COMMIT");
    return result;
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

const production = process.env.NODE_ENV === "production";
const demoAccounts = !production && !process.env.ADMIN_PASSWORD && !process.env.STAFF_PASSWORD;

function seed(db) {
  const counts = db.prepare("SELECT (SELECT COUNT(*) FROM users) AS users, (SELECT COUNT(*) FROM announcements) AS notices").get();
  if (!counts.users) {
    const admin = demoAccounts ? "Admin123!" : process.env.ADMIN_PASSWORD;
    const staff = demoAccounts ? "Staff123!" : process.env.STAFF_PASSWORD;
    if (!demoAccounts && (!admin || !staff || admin === staff ||
        [admin, staff].some(p => p.trim().length < 12 || p.length > 200))) {
      throw new Error("Set distinct ADMIN_PASSWORD and STAFF_PASSWORD values (12–200 characters) for initial setup.");
    }
    const insert = db.prepare("INSERT INTO users (email, name, password_hash, role, created_at) VALUES (?, ?, ?, ?, ?)");
    insert.run("admin@mutiara.local", "Portal Administrator", hashPassword(admin), "admin", nowIso());
    insert.run("staff@mutiara.local", "Project Communication Officer", hashPassword(staff), "staff", nowIso());
  }
  if (production && counts.users) checkProductionAccounts(db);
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
  addCurrentNotices(db);
}

/* ---------- query helpers ---------- */

function areaName(key) {
  return AREAS[key] || key;
}

const noticeQuery = `SELECT a.*, l.name AS site_name FROM announcements a
  LEFT JOIN locations l ON l.id = a.location_id WHERE a.published = 1`;

function listAnnouncements(db, { q = "", area = "", type = "" } = {}) {
  const today = malaysiaDay();
  const rows = db.prepare(noticeQuery + `
    AND (? = '' OR a.area = ?) AND (? = '' OR a.type = ?)
    ORDER BY (a.end_date < ?), (a.start_date > ?), a.created_at DESC, a.start_date DESC, a.id DESC`)
    .all(area, area, type, type, today, today);
  const keyword = q.trim().toLowerCase();
  return rows.filter(r => !keyword || [r.id, r.title, r.impact, r.access, r.type, r.site_name, areaName(r.area)]
    .join(" ").toLowerCase().includes(keyword)).map(row => noticeView(row, today));
}

function getAnnouncement(db, id) {
  const row = db.prepare(noticeQuery + " AND a.id = ?").get(id);
  return row ? noticeView(row) : null;
}

function noticeView(r, today = malaysiaDay()) {
  return {
    id: r.id,
    title: r.title,
    type: r.type,
    area: r.area,
    areaLabel: areaName(r.area),
    locationId: r.location_id,
    location: r.site_name || "",
    startDate: r.start_date,
    endDate: r.end_date,
    phase: r.end_date < today ? "Ended" : r.start_date > today ? "Upcoming" : "Current",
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
  const history = db.prepare("SELECT status, note, actor, at FROM feedback_history WHERE feedback_id = ? ORDER BY at ASC, id ASC").all(row.id);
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
  const rows = db.prepare(`SELECT id, title, category, area, location, description, status, created_at
    FROM feedback WHERE (? = '' OR status = ?) AND (? = '' OR area = ?) AND (? = '' OR category = ?)
    ORDER BY created_at DESC, id DESC`).all(status, status, area, area, category, category);
  const keyword = q.trim().toLowerCase();
  return rows
    .filter(r => !keyword || [r.id, r.title, r.category, r.location, r.description, areaName(r.area)]
      .join(" ").toLowerCase().includes(keyword))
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
  transaction,
  demoAccounts,
  nowIso,
  areaName,
  listAnnouncements,
  getAnnouncement,
  listLocations,
  getFeedback,
  listFeedback,
  stats,
};

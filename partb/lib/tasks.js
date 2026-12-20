"use strict";

const { transaction, nowIso } = require("./db");

function initTasks(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS tasks (
      id INTEGER PRIMARY KEY,
      event_id INTEGER NOT NULL REFERENCES events(id),
      title TEXT NOT NULL,
      category TEXT NOT NULL CHECK (category IN ('Logistics', 'Committee')),
      details TEXT NOT NULL DEFAULT '',
      assigned_to INTEGER NOT NULL REFERENCES users(id),
      due_date TEXT NOT NULL,
      progress INTEGER NOT NULL CHECK (progress BETWEEN 0 AND 100),
      status TEXT NOT NULL CHECK (status IN ('To do', 'In progress', 'Completed')),
      created_by INTEGER NOT NULL REFERENCES users(id),
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_tasks_event_due ON tasks(event_id, due_date);
  `);
}

const SELECT = `SELECT t.id, t.event_id AS eventId, e.title AS eventTitle, t.title, t.category, t.details,
    t.assigned_to AS assignedTo, u.name AS assignee, t.due_date AS dueDate, t.status, t.progress,
    t.created_at AS createdAt, t.updated_at AS updatedAt
  FROM tasks t JOIN users u ON u.id = t.assigned_to JOIN events e ON e.id = t.event_id`;
const ELIGIBLE = "SELECT id, name, role FROM users WHERE role IN ('admin', 'staff', 'reviewer')";
const validId = (value) => Number.isSafeInteger(value) && value > 0;
const trim = (value) => typeof value === "string" ? value.trim() : "";

function validDate(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(value);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

async function handleTasks({ req, res, db, session, method, pathname, url, json, fail, readJson, requireRole }) {
  if (!requireRole(session, ["staff", "admin", "reviewer"])) return fail(res, 403, "Committee access required.");
  if (method === "GET" && pathname === "/api/tasks") {
    const filter = url.searchParams.get("eventId");
    const eventId = filter === null ? null : Number(filter);
    if (eventId !== null && !validId(eventId)) return fail(res, 400, "Choose a valid event.");
    const tasks = db.prepare(`${SELECT} WHERE (? IS NULL OR t.event_id = ?)
      ORDER BY (t.progress = 100), t.due_date, t.id DESC`).all(eventId, eventId);
    return json(res, 200, tasks);
  }

  if (!requireRole(session, ["staff", "admin"])) return fail(res, 403, "Staff access required.");
  if (method === "GET" && pathname === "/api/tasks/assignees") {
    return json(res, 200, db.prepare(`${ELIGIBLE} ORDER BY name, id`).all());
  }

  const create = method === "POST" && pathname === "/api/tasks";
  const match = method === "PATCH" && pathname.match(/^\/api\/tasks\/(\d+)$/);
  if (!create && !match) return fail(res, 404, "Unknown task endpoint.");
  const body = await readJson(req, 12 * 1024);
  const existing = match && db.prepare(`${SELECT} WHERE t.id = ?`).get(Number(match[1]));
  if (match && !existing) return fail(res, 404, "Task not found.");
  if (match && !["assignedTo", "dueDate", "progress"].some(key => Object.hasOwn(body, key))) {
    return fail(res, 422, "Change the assignee, deadline or progress.");
  }

  const { assignedTo, dueDate, progress = 0 } = { ...existing, ...body };
  if (!validId(assignedTo) || !db.prepare(`${ELIGIBLE} AND id = ?`).get(assignedTo)) {
    return fail(res, 422, "Assign the task to a committee member.");
  }
  if (!validDate(dueDate)) return fail(res, 422, "Choose a valid deadline.");
  if (!Number.isInteger(progress) || progress < 0 || progress > 100) {
    return fail(res, 422, "Enter a whole percentage from 0 to 100.");
  }
  const status = progress === 100 ? "Completed" : progress === 0 ? "To do" : "In progress";
  const { eventId, category } = body;
  const title = trim(body.title);
  const details = trim(body.details);
  if (create) {
    if (!validId(eventId) || !db.prepare("SELECT 1 FROM events WHERE id = ?").get(eventId)) {
      return fail(res, 422, "Choose an existing event.");
    }
    if (!["Committee", "Logistics"].includes(category)) return fail(res, 422, "Choose Committee or Logistics.");
    if (title.length < 3 || title.length > 120) return fail(res, 422, "Use 3 to 120 characters for the task title.");
    if (details.length > 1000) return fail(res, 422, "Use up to 1,000 characters for the notes.");
  }

  const at = nowIso();
  let id = existing && existing.id;
  transaction(db, () => {
    if (create) {
      id = db.prepare(`INSERT INTO tasks
        (event_id, title, category, details, assigned_to, due_date, progress, status, created_by, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .run(eventId, title, category, details, assignedTo, dueDate, progress, status, session.user_id, at, at).lastInsertRowid;
    } else {
      db.prepare(`UPDATE tasks SET assigned_to = ?, due_date = ?, progress = ?, status = ?, updated_at = ? WHERE id = ?`)
        .run(assignedTo, dueDate, progress, status, at, id);
    }
    db.prepare("INSERT INTO audit_log (actor, action, target, at) VALUES (?, ?, ?, ?)")
      .run(session.email, create ? "task.create" : "task.update", String(id), at);
  });
  return json(res, create ? 201 : 200, db.prepare(`${SELECT} WHERE t.id = ?`).get(id));
}

module.exports = { initTasks, handleTasks };

"use strict";
/* MutiaraChat — Part B full-stack server.
 * Zero external dependencies: node:http + node:sqlite + node:crypto. */
const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const { openDb, nowIso, listAnnouncements, getAnnouncement, listLocations, getFeedback, listFeedback, stats } = require("./lib/db");
const { hashPassword, verifyPassword, randomToken, safeEqual, feedbackReference } = require("./lib/security");
const {
  AREAS, CATEGORIES, STATUSES, NOTICE_TYPES,
  ValidationError, validateFeedback, validateStatusUpdate, validateEmail, validatePassword,
} = require("./lib/validate");

const PORT = Number(process.env.PORT || 8100);
const HOST = process.env.HOST || "0.0.0.0";
const DB_FILE = process.env.DB_FILE || path.join(__dirname, "data", "app.db");
const PUBLIC_DIR = path.join(__dirname, "public");
const SESSION_MS = Number(process.env.SESSION_HOURS || 8) * 60 * 60 * 1000;
const SECURE_COOKIE = process.env.SECURE_COOKIE === "1" || process.env.NODE_ENV === "production";
const COOKIE = "mc_sid";

const db = openDb(DB_FILE);

/* ---------- small helpers ---------- */

function json(res, status, body, extra = {}) {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(payload),
    "Cache-Control": "no-store",
    ...extra,
  });
  res.end(payload);
}

function fail(res, status, message, fields) {
  json(res, status, fields ? { error: message, fields } : { error: message });
}

function cookies(req) {
  const out = {};
  const raw = req.headers.cookie || "";
  raw.split(";").forEach((part) => {
    const i = part.indexOf("=");
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  });
  return out;
}

function pushCookie(res, value) {
  const previous = res.getHeader("Set-Cookie");
  if (!previous) res.setHeader("Set-Cookie", value);
  else res.setHeader("Set-Cookie", [].concat(previous, value));
}

function setCookie(res, value, maxAgeMs) {
  const attrs = [
    `${COOKIE}=${encodeURIComponent(value)}`,
    "Path=/",
    "HttpOnly",
    "SameSite=Lax",
    `Max-Age=${Math.floor(maxAgeMs / 1000)}`,
  ];
  if (SECURE_COOKIE) attrs.push("Secure");
  pushCookie(res, attrs.join("; "));
}

function clearCookie(res) {
  pushCookie(res, `${COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`);
}

function readJson(req, limit) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > limit) {
        reject(Object.assign(new Error("Request body too large"), { status: 413 }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      if (!chunks.length) return resolve({});
      try {
        const parsed = JSON.parse(Buffer.concat(chunks).toString("utf8"));
        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("bad shape");
        resolve(parsed);
      } catch {
        reject(Object.assign(new Error("Invalid JSON body"), { status: 400 }));
      }
    });
    req.on("error", reject);
  });
}

/* ---------- sessions, CSRF and rate limiting ---------- */

function currentSession(req) {
  const sid = cookies(req)[COOKIE];
  if (!sid) return null;
  const row = db.prepare(`SELECT s.id, s.csrf, s.expires_at, u.id AS user_id, u.email, u.name, u.role
    FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.id = ?`).get(sid);
  if (!row) return null;
  if (Date.parse(row.expires_at) <= Date.now()) {
    db.prepare("DELETE FROM sessions WHERE id = ?").run(sid);
    return null;
  }
  return row;
}

function originAllowed(req) {
  const origin = req.headers.origin;
  if (!origin) return true;
  try {
    return new URL(origin).host === req.headers.host;
  } catch {
    return false;
  }
}

/* Double-submit CSRF: the token lives in a readable cookie and must be echoed in a header. */
function ensureCsrf(req, res) {
  const existing = cookies(req).mc_csrf;
  if (existing) return existing;
  const token = randomToken(24);
  const attrs = [
    `mc_csrf=${token}`,
    "Path=/",
    "SameSite=Lax",
    `Max-Age=${Math.floor(SESSION_MS / 1000)}`,
  ];
  if (SECURE_COOKIE) attrs.push("Secure");
  pushCookie(res, attrs.join("; "));
  return token;
}

function guardUnsafe(req, session) {
  if (!originAllowed(req)) return "Request origin rejected.";
  const header = req.headers["x-csrf-token"];
  const cookie = cookies(req).mc_csrf;
  if (!header || !cookie || !safeEqual(header, cookie)) return "Invalid or missing CSRF token.";
  return null;
}

const attempts = new Map();
function rateLimit(key, limit, windowMs) {
  const now = Date.now();
  const entry = attempts.get(key);
  if (!entry || entry.reset <= now) {
    attempts.set(key, { count: 1, reset: now + windowMs });
    return true;
  }
  entry.count += 1;
  return entry.count <= limit;
}

/* ---------- authorsation helpers ---------- */

function requireRole(session, roles) {
  return Boolean(session) && roles.includes(session.role);
}

/* ---------- handlers ---------- */

async function handleLogin(req, res, session) {
  const ip = req.socket.remoteAddress || "local";
  if (!rateLimit(`login:${ip}`, 8, 15 * 60 * 1000)) return fail(res, 429, "Too many sign-in attempts. Try again later.");
  const blocked = guardUnsafe(req, null);
  if (blocked) return fail(res, 403, blocked);

  const body = await readJson(req, 8 * 1024);
  const email = validateEmail(body.email);
  const password = typeof body.password === "string" ? body.password : "";
  if (!email || password.length < 8) return fail(res, 400, "Enter your email address and password.");

  const user = db.prepare("SELECT * FROM users WHERE email = ?").get(email);
  const ok = user ? verifyPassword(password, user.password_hash) : false;
  if (!ok) {
    db.prepare("INSERT INTO audit_log (actor, action, target, at) VALUES (?, ?, ?, ?)")
      .run(email, "login.failed", "-", nowIso());
    return fail(res, 401, "Email or password is incorrect.");
  }

  const sid = randomToken(32);
  const csrf = randomToken(24);
  const expires = new Date(Date.now() + SESSION_MS).toISOString();
  db.prepare("INSERT INTO sessions (id, user_id, csrf, created_at, expires_at) VALUES (?, ?, ?, ?, ?)")
    .run(sid, user.id, csrf, nowIso(), expires);
  db.prepare("INSERT INTO audit_log (actor, action, target, at) VALUES (?, ?, ?, ?)")
    .run(user.email, "login.success", "-", nowIso());
  setCookie(res, sid, SESSION_MS);
  const token = ensureCsrf(req, res);
  return json(res, 200, { user: { id: user.id, email: user.email, name: user.name, role: user.role }, csrfToken: token });
}

function publicUser(session) {
  return { id: session.user_id, email: session.email, name: session.name, role: session.role };
}

function handleLogout(req, res, session) {
  if (session) {
    db.prepare("DELETE FROM sessions WHERE id = ?").run(session.id);
    db.prepare("INSERT INTO audit_log (actor, action, target, at) VALUES (?, ?, ?, ?)")
      .run(session.email, "logout", "-", nowIso());
  }
  clearCookie(res);
  return json(res, 200, { ok: true });
}

async function handleCreateFeedback(req, res, session) {
  const ip = req.socket.remoteAddress || "local";
  if (!rateLimit(`feedback:${ip}`, 20, 60 * 60 * 1000)) return fail(res, 429, "Too many submissions. Try again later.");
  const blocked = guardUnsafe(req, session);
  if (blocked) return fail(res, 403, blocked);

  const body = await readJson(req, 3 * 1024 * 1024);
  const clean = validateFeedback(body);

  let reference = feedbackReference();
  for (let i = 0; i < 5; i += 1) {
    if (!db.prepare("SELECT 1 FROM feedback WHERE id = ?").get(reference)) break;
    reference = feedbackReference();
  }
  const createdAt = nowIso();
  db.prepare(`INSERT INTO feedback (id, title, category, area, location, description, photo_name, photo_data, status, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'Submitted', ?)`)
    .run(reference, clean.title, clean.category, clean.area, clean.location, clean.description,
      clean.photo ? clean.photo.name : null, clean.photo ? clean.photo.dataUrl : null, createdAt);
  db.prepare("INSERT INTO feedback_history (feedback_id, status, note, actor, at) VALUES (?, 'Submitted', ?, ?, ?)")
    .run(reference, "Your report has been recorded by the portal.", "MutiaraChat", createdAt);
  db.prepare("INSERT INTO audit_log (actor, action, target, at) VALUES (?, ?, ?, ?)")
    .run(session ? session.email : "public", "feedback.create", reference, createdAt);

  return json(res, 201, { reference, status: "Submitted", createdAt });
}

async function handleUpdateFeedback(req, res, session, reference) {
  if (!requireRole(session, ["staff", "admin"])) return fail(res, 403, "Staff sign-in required.");
  const blocked = guardUnsafe(req, session);
  if (blocked) return fail(res, 403, blocked);

  const record = getFeedback(db, reference);
  if (!record) return fail(res, 404, "Feedback reference not found.");
  const body = await readJson(req, 16 * 1024);
  const clean = validateStatusUpdate(body);

  const at = nowIso();
  db.prepare("UPDATE feedback SET status = ? WHERE id = ?").run(clean.status, record.id);
  db.prepare("INSERT INTO feedback_history (feedback_id, status, note, actor, at) VALUES (?, ?, ?, ?, ?)")
    .run(record.id, clean.status, clean.note, session.name, at);
  db.prepare("INSERT INTO audit_log (actor, action, target, at) VALUES (?, ?, ?, ?)")
    .run(session.email, `feedback.status:${clean.status}`, record.id, at);

  return json(res, 200, getFeedback(db, record.id));
}

async function handleCreateAnnouncement(req, res, session) {
  if (!requireRole(session, ["staff", "admin"])) return fail(res, 403, "Staff sign-in required.");
  const blocked = guardUnsafe(req, session);
  if (blocked) return fail(res, 403, blocked);

  const body = await readJson(req, 32 * 1024);
  const errors = {};
  const title = String(body.title || "").trim();
  if (title.length < 5 || title.length > 120) errors.title = "Title must be 5 to 120 characters.";
  if (!NOTICE_TYPES.includes(body.type)) errors.type = "Choose a notice type.";
  if (!Object.keys(AREAS).includes(body.area)) errors.area = "Choose an area.";
  const start = String(body.startDate || "");
  const end = String(body.endDate || "");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(start)) errors.startDate = "Use YYYY-MM-DD.";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(end) || end < start) errors.endDate = "End date must be on or after the start date.";
  const impact = String(body.impact || "").trim();
  const access = String(body.access || "").trim();
  if (impact.length < 10 || impact.length > 600) errors.impact = "Impact must be 10 to 600 characters.";
  if (access.length < 5 || access.length > 600) errors.access = "Access guidance must be 5 to 600 characters.";
  if (Object.keys(errors).length) throw new ValidationError(errors);

  const id = `MC-${Date.now().toString(36).toUpperCase()}`;
  const locationId = body.locationId && db.prepare("SELECT 1 FROM locations WHERE id = ?").get(body.locationId) ? body.locationId : null;
  db.prepare(`INSERT INTO announcements (id, title, type, area, location_id, start_date, end_date, impact, access, published, created_by, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`)
    .run(id, title, body.type, body.area, locationId, start, end, impact, access, session.user_id, nowIso());
  db.prepare("INSERT INTO audit_log (actor, action, target, at) VALUES (?, ?, ?, ?)")
    .run(session.email, "announcement.create", id, nowIso());
  return json(res, 201, getAnnouncement(db, id));
}

async function handleCreateUser(req, res, session) {
  if (!requireRole(session, ["admin"])) return fail(res, 403, "Administrator sign-in required.");
  const blocked = guardUnsafe(req, session);
  if (blocked) return fail(res, 403, blocked);

  const body = await readJson(req, 8 * 1024);
  const email = validateEmail(body.email);
  const password = validatePassword(body.password);
  const name = String(body.name || "").trim();
  const role = body.role === "admin" ? "admin" : "staff";
  if (!email) return fail(res, 400, "Enter a valid email address.");
  if (!password) return fail(res, 400, "Password must be at least 8 characters.");
  if (name.length < 2 || name.length > 80) return fail(res, 400, "Enter a name of 2 to 80 characters.");
  if (db.prepare("SELECT 1 FROM users WHERE email = ?").get(email)) return fail(res, 409, "That email is already registered.");

  db.prepare("INSERT INTO users (email, name, password_hash, role, created_at) VALUES (?, ?, ?, ?, ?)")
    .run(email, name, hashPassword(password), role, nowIso());
  db.prepare("INSERT INTO audit_log (actor, action, target, at) VALUES (?, ?, ?, ?)")
    .run(session.email, "user.create", email, nowIso());
  return json(res, 201, { email, name, role });
}

/* ---------- static files ---------- */

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
  ".map": "application/json; charset=utf-8",
};

function serveStatic(req, res, pathname, session) {
  let rel = decodeURIComponent(pathname);
  if (rel.endsWith("/")) rel += "index.html";
  const file = path.join(PUBLIC_DIR, path.normalize(rel));
  if (!file.startsWith(PUBLIC_DIR)) return fail(res, 403, "Forbidden");

  if (rel === "/admin.html" || rel.startsWith("/admin")) {
    if (!requireRole(session, ["staff", "admin"])) {
      res.writeHead(302, { Location: "/login.html?next=/admin.html" });
      return res.end();
    }
  }

  fs.readFile(file, (err, data) => {
    if (err) {
      if (err.code === "ENOENT" || err.code === "EISDIR") return fail(res, 404, "Not found");
      return fail(res, 500, "Could not read file");
    }
    res.writeHead(200, {
      "Content-Type": MIME[path.extname(file).toLowerCase()] || "application/octet-stream",
      "Content-Length": data.length,
      "Cache-Control": rel.endsWith(".html") ? "no-cache" : "public, max-age=3600",
    });
    res.end(data);
  });
}

/* ---------- routing ---------- */

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || "localhost"}`);
  const pathname = url.pathname;
  const method = req.method || "GET";

  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Referrer-Policy", "same-origin");
  res.setHeader("Permissions-Policy", "geolocation=(), camera=(), microphone=()");
  res.setHeader(
    "Content-Security-Policy",
    "default-src 'self'; img-src 'self' data: https:; style-src 'self' 'unsafe-inline'; " +
      "script-src 'self'; connect-src 'self'; font-src 'self' data:; base-uri 'none'; " +
      "form-action 'self'; frame-ancestors 'none'",
  );

  try {
    if (method === "GET" || method === "HEAD") ensureCsrf(req, res);
    const session = currentSession(req);

    if (pathname.startsWith("/api/")) {
      if (method === "POST" && pathname === "/api/auth/login") return await handleLogin(req, res, session);
      if (method === "POST" && pathname === "/api/auth/logout") return handleLogout(req, res, session);
      if (method === "GET" && pathname === "/api/auth/me") {
        const token = ensureCsrf(req, res);
        return json(res, 200, { user: session ? publicUser(session) : null, csrfToken: token });
      }
      if (method === "GET" && pathname === "/api/health") return json(res, 200, { ok: true, time: nowIso() });

      if (method === "GET" && pathname === "/api/announcements") {
        return json(res, 200, listAnnouncements(db, {
          q: url.searchParams.get("q") || "",
          area: url.searchParams.get("area") || "",
          type: url.searchParams.get("type") || "",
        }));
      }
      const noticeMatch = pathname.match(/^\/api\/announcements\/([^/]+)$/);
      if (method === "GET" && noticeMatch) {
        const item = getAnnouncement(db, decodeURIComponent(noticeMatch[1]));
        return item ? json(res, 200, item) : fail(res, 404, "Announcement not found.");
      }
      if (method === "POST" && pathname === "/api/announcements") return await handleCreateAnnouncement(req, res, session);

      if (method === "GET" && pathname === "/api/locations") return json(res, 200, listLocations(db));

      if (method === "POST" && pathname === "/api/feedback") return await handleCreateFeedback(req, res, session);
      if (method === "GET" && pathname === "/api/feedback") {
        if (!requireRole(session, ["staff", "admin"])) return fail(res, 403, "Staff sign-in required.");
        return json(res, 200, listFeedback(db, {
          q: url.searchParams.get("q") || "",
          status: url.searchParams.get("status") || "",
          area: url.searchParams.get("area") || "",
          category: url.searchParams.get("category") || "",
        }));
      }
      const feedbackMatch = pathname.match(/^\/api\/feedback\/([^/]+)$/);
      if (feedbackMatch) {
        const reference = decodeURIComponent(feedbackMatch[1]);
        if (!/^MC-FB-[A-Z0-9-]{3,32}$/i.test(reference)) return fail(res, 400, "That reference is not in the expected format.");
        if (method === "GET") {
          const record = getFeedback(db, reference);
          return record ? json(res, 200, record) : fail(res, 404, "No feedback found for that reference.");
        }
        if (method === "PATCH") return await handleUpdateFeedback(req, res, session, reference);
      }

      if (method === "GET" && pathname === "/api/stats") {
        if (!requireRole(session, ["staff", "admin"])) return fail(res, 403, "Staff sign-in required.");
        return json(res, 200, stats(db));
      }
      if (pathname === "/api/users") {
        if (!requireRole(session, ["admin"])) return fail(res, 403, "Administrator sign-in required.");
        if (method === "GET") {
          return json(res, 200, db.prepare("SELECT id, email, name, role, created_at FROM users ORDER BY id").all());
        }
        if (method === "POST") return await handleCreateUser(req, res, session);
      }
      if (method === "GET" && pathname === "/api/meta") {
        return json(res, 200, { areas: AREAS, categories: CATEGORIES, statuses: STATUSES, noticeTypes: NOTICE_TYPES });
      }

      return fail(res, 404, "Unknown API endpoint.");
    }

    if (method !== "GET" && method !== "HEAD") return fail(res, 405, "Method not allowed.");
    return serveStatic(req, res, pathname, session);
  } catch (error) {
    if (error instanceof ValidationError) return fail(res, 422, "Please correct the highlighted fields.", error.fields);
    if (error && error.status) return fail(res, error.status, error.message);
    console.error("Unhandled error:", error);
    return fail(res, 500, "Unexpected server error.");
  }
});

server.listen(PORT, HOST, () => {
  console.log(`MutiaraChat Part B listening on http://${HOST}:${PORT} (db: ${DB_FILE})`);
});

module.exports = server;

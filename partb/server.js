"use strict";
/* MutiaraChat — Part B full-stack server.
 * Session middleware and API router for construction notices and feedback. */
const http = require("node:http");
const { createHash } = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { openDb, transaction, demoAccounts, nowIso, listAnnouncements, getAnnouncement, listLocations, getFeedback, listFeedback, stats } = require("./lib/db");
const { hashPassword, verifyPassword, randomToken, safeEqual, feedbackReference } = require("./lib/security");
const {
  AREAS, CATEGORIES, STATUSES, NOTICE_TYPES,
  ValidationError, validateAnnouncement, validateFeedback, validateStatusUpdate, validateEmail, validatePassword,
} = require("./lib/validate");

const PORT = Number(process.env.PORT || 8100);
const HOST = process.env.HOST || (process.env.NODE_ENV === "production" ? "0.0.0.0" : "127.0.0.1");
const DB_FILE = process.env.DB_FILE || path.join(__dirname, "data", "app.db");
const PUBLIC_DIR = path.join(__dirname, "public");
const SESSION_MS = Number(process.env.SESSION_HOURS || 8) * 60 * 60 * 1000;
const SECURE_COOKIE = process.env.SECURE_COOKIE === "1" || process.env.NODE_ENV === "production";
const COOKIE = "mc_sid";

const IDLE_MS = Number(process.env.IDLE_MINUTES || 30) * 60 * 1000;
if (![SESSION_MS, IDLE_MS].every(value => Number.isFinite(value) && value > 0)) {
  throw new Error("SESSION_HOURS and IDLE_MINUTES must be positive.");
}
const ROLES = ["admin", "staff"];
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
  const out = Object.create(null);
  const raw = req.headers.cookie || "";
  raw.split(";").forEach((part) => {
    const i = part.indexOf("=");
    if (i > 0) {
      try { out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim()); }
      catch { /* Ignore a malformed cookie without breaking the page. */ }
    }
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
        chunks.length = 0;
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      if (size > limit) return;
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
  const row = db.prepare(`SELECT s.id, s.csrf, s.expires_at, s.last_seen, s.created_at, u.id AS user_id, u.email, u.name, u.role
    FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.id = ?`).get(sid);
  // Ignore sessions for inactive roles in older databases without changing their records.
  if (!row || !ROLES.includes(row.role)) return null;
  const now = Date.now();
  if (Date.parse(row.expires_at) <= now || Date.parse(row.last_seen || row.created_at) + IDLE_MS <= now) {
    db.prepare("DELETE FROM sessions WHERE id = ?").run(sid);
    return null;
  }
  return row;
}

function recordActivity(session, pathname) {
  // Loading an image, fetching CSS or polling health must not extend an idle session.
  if (!session || pathname === "/api/health" || !(/\.html$/.test(pathname) || pathname === "/" || pathname.startsWith("/api/"))) return;
  db.prepare("UPDATE sessions SET last_seen = ? WHERE id = ?").run(nowIso(), session.id);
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
function ensureCsrf(req, res, session) {
  const existing = cookies(req).mc_csrf;
  if (session ? safeEqual(existing, session.csrf) : /^[A-Za-z0-9_-]{32}$/.test(existing || "")) return existing;
  return setCsrf(res, session ? session.csrf : randomToken(24));
}

function setCsrf(res, token) {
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
  if (!safeEqual(header, cookie) || (session && !safeEqual(header, session.csrf))) return "Invalid or missing CSRF token.";
  return null;
}

const attempts = new Map();
function rateLimit(key, limit, windowMs) {
  const now = Date.now();
  if (attempts.size > 1000) {
    for (const [k, v] of attempts) if (v.reset <= now) attempts.delete(k);
  }
  const entry = attempts.get(key);
  if (!entry || entry.reset <= now) {
    attempts.set(key, { count: 1, reset: now + windowMs });
    return true;
  }
  entry.count += 1;
  return entry.count <= limit;
}

/* ---------- authorisation helpers ---------- */

function requireRole(session, roles) {
  return Boolean(session) && roles.includes(session.role);
}

/* ---------- handlers ---------- */

async function handleLogin(req, res, session) {
  const ip = req.socket.remoteAddress || "local";

  const body = await readJson(req, 8 * 1024);
  const email = validateEmail(body.email);
  const password = validatePassword(body.password);
  if (!email || !password) return fail(res, 400, "Enter your email address and password.");

  const key = `login:${ip}:${email}`;
  if (!rateLimit(key, 8, 15 * 60 * 1000)) return fail(res, 429, "Too many sign-in attempts. Try again later.");
  const user = db.prepare("SELECT * FROM users WHERE email = ?").get(email);
  const ok = user && ROLES.includes(user.role) && verifyPassword(password, user.password_hash);
  if (!ok) {
    db.prepare("INSERT INTO audit_log (actor, action, target, at) VALUES (?, ?, ?, ?)")
      .run(email, "login.failed", "-", nowIso());
    return fail(res, 401, "Email or password is incorrect.");
  }

  attempts.delete(key);
  return beginSession(res, session, user, 200);
}

function beginSession(res, session, user, status) {
  if (session) db.prepare("DELETE FROM sessions WHERE id = ?").run(session.id);
  const sid = randomToken(32);
  const csrf = randomToken(24);
  const expires = new Date(Date.now() + SESSION_MS).toISOString();
  const created = nowIso();
  db.prepare("DELETE FROM sessions WHERE expires_at <= ? OR COALESCE(last_seen, created_at) <= ?")
    .run(created, new Date(Date.now() - IDLE_MS).toISOString());
  db.prepare("INSERT INTO sessions (id, user_id, csrf, created_at, last_seen, expires_at) VALUES (?, ?, ?, ?, ?, ?)")
    .run(sid, user.id, csrf, created, created, expires);
  db.prepare("INSERT INTO audit_log (actor, action, target, at) VALUES (?, ?, ?, ?)")
    .run(user.email, "login.success", "-", nowIso());
  setCookie(res, sid, SESSION_MS);
  const token = setCsrf(res, csrf);
  return json(res, status, { user: { id: user.id, email: user.email, name: user.name, role: user.role }, csrfToken: token });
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
  setCsrf(res, randomToken(24));
  return json(res, 200, { ok: true });
}

async function handleCreateFeedback(req, res, session) {
  const ip = req.socket.remoteAddress || "local";
  if (!rateLimit(`feedback:${ip}`, 20, 60 * 60 * 1000)) return fail(res, 429, "Too many submissions. Try again later.");

  const body = await readJson(req, 3 * 1024 * 1024);
  const clean = validateFeedback(body);

  let reference = feedbackReference();
  for (let i = 0; i < 5; i += 1) {
    if (!db.prepare("SELECT 1 FROM feedback WHERE id = ?").get(reference)) break;
    reference = feedbackReference();
  }
  const createdAt = nowIso();
  transaction(db, () => {
    db.prepare(`INSERT INTO feedback (id, title, category, area, location, description, photo_name, photo_data, status, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'Submitted', ?)`)
      .run(reference, clean.title, clean.category, clean.area, clean.location, clean.description,
        clean.photo ? clean.photo.name : null, clean.photo ? clean.photo.dataUrl : null, createdAt);
    db.prepare("INSERT INTO feedback_history (feedback_id, status, note, actor, at) VALUES (?, 'Submitted', ?, ?, ?)")
      .run(reference, "Your report has been recorded by the portal.", "MutiaraChat", createdAt);
    db.prepare("INSERT INTO audit_log (actor, action, target, at) VALUES (?, ?, ?, ?)")
      .run(session ? session.email : "public", "feedback.create", reference, createdAt);
  });
  return json(res, 201, { reference, status: "Submitted", createdAt });
}

async function handleUpdateFeedback(req, res, session, reference) {
  if (!requireRole(session, ["staff", "admin"])) return fail(res, 403, "Staff sign-in required.");

  const record = getFeedback(db, reference);
  if (!record) return fail(res, 404, "Feedback reference not found.");
  const body = await readJson(req, 16 * 1024);
  const clean = validateStatusUpdate(body);

  const at = nowIso();
  transaction(db, () => {
    db.prepare("UPDATE feedback SET status = ? WHERE id = ?").run(clean.status, record.id);
    db.prepare("INSERT INTO feedback_history (feedback_id, status, note, actor, at) VALUES (?, ?, ?, ?, ?)")
      .run(record.id, clean.status, clean.note, session.name, at);
    db.prepare("INSERT INTO audit_log (actor, action, target, at) VALUES (?, ?, ?, ?)")
      .run(session.email, `feedback.status:${clean.status}`, record.id, at);
  });
  return json(res, 200, getFeedback(db, record.id));
}

function noticeTag(item) {
  return '"' + createHash("sha256").update(JSON.stringify(item)).digest("base64url") + '"';
}

// Check the exact version the officer saw inside the same transaction as the write.
function currentNotice(req, id) {
  const item = getAnnouncement(db, id);
  if (!item) throw Object.assign(new Error("Announcement not found."), { status: 404 });
  const expected = req.headers["if-match"];
  if (expected !== undefined && expected !== "*" && expected !== noticeTag(item)) {
    throw Object.assign(new Error("This notice has changed. Review the latest version before trying again."), { status: 412 });
  }
  return item;
}

async function handleSaveAnnouncement(req, res, session, id) {
  if (!requireRole(session, ["staff", "admin"])) return fail(res, 403, "Staff sign-in required.");

  const body = await readJson(req, 32 * 1024);
  const editing = id !== undefined;
  if (!editing) id = `MC-${randomToken(9).toUpperCase()}`;
  transaction(db, () => {
    const previous = editing ? currentNotice(req, id) : null;
    if (editing && !["title", "type", "area", "startDate", "endDate", "impact", "access", "locationId", "location"]
      .some(key => Object.hasOwn(body, key))) {
      throw new ValidationError({ notice: "Provide at least one announcement field to update." });
    }
    // GET returns a display name for location. A write accepts a new site object or an existing ID.
    const fields = editing ? { ...previous, location: undefined,
      locationId: body.location != null ? null : previous.locationId, ...body } : body;
    const { title, type, area, startDate, endDate, impact, access, locationId, site } = validateAnnouncement(fields);
    if ((previous?.locationId && !site && !locationId) ||
        (locationId && !db.prepare("SELECT 1 FROM locations WHERE id = ? AND area = ?").get(locationId, area))) {
      throw new ValidationError({ locationId: "Select a work area within the chosen area." });
    }
    const place = site ? `CS-${randomToken(9).toUpperCase()}` : locationId || null;
    if (site) {
      db.prepare("INSERT INTO locations (id, name, area, lat, lng) VALUES (?, ?, ?, ?, ?)")
        .run(place, site.name, area, site.lat, site.lng);
    }
    if (editing) {
      db.prepare(`UPDATE announcements SET title = ?, type = ?, area = ?, location_id = ?,
        start_date = ?, end_date = ?, impact = ?, access = ? WHERE id = ? AND published = 1`)
        .run(title, type, area, place, startDate, endDate, impact, access, id);
    } else {
      db.prepare(`INSERT INTO announcements (id, title, type, area, location_id, start_date, end_date, impact, access, published, created_by, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`)
        .run(id, title, type, area, place, startDate, endDate, impact, access, session.user_id, nowIso());
    }
    db.prepare("INSERT INTO audit_log (actor, action, target, at) VALUES (?, ?, ?, ?)")
      .run(session.email, editing ? "announcement.update" : "announcement.create", id, nowIso());
  });
  const item = getAnnouncement(db, id);
  return json(res, editing ? 200 : 201, item, { ETag: noticeTag(item) });
}

function handleDeleteAnnouncement(req, res, session, id) {
  if (!requireRole(session, ["staff", "admin"])) return fail(res, 403, "Staff sign-in required.");
  transaction(db, () => {
    currentNotice(req, id);
    // Keep the ID reserved so demo seeding cannot recreate a deleted notice on restart.
    // All notice reads filter on published. Other notices can still use the same site.
    db.prepare("UPDATE announcements SET published = 0 WHERE id = ? AND published = 1").run(id);
    db.prepare("INSERT INTO audit_log (actor, action, target, at) VALUES (?, ?, ?, ?)")
      .run(session.email, "announcement.delete", id, nowIso());
  });
  return json(res, 200, { ok: true, id });
}

async function handleCreateUser(req, res, session) {
  if (!requireRole(session, ["admin"])) return fail(res, 403, "Administrator sign-in required.");

  const body = await readJson(req, 8 * 1024);
  const email = validateEmail(body.email);
  const password = validatePassword(body.password);
  const name = typeof body.name === "string" ? body.name.trim() : "";
  const role = body.role ?? "staff";
  if (!ROLES.includes(role)) return fail(res, 400, "Choose a valid role.");
  if (!email) return fail(res, 400, "Enter a valid email address.");
  if (!password) return fail(res, 400, "Password must be at least 8 characters.");
  if (name.length < 2 || name.length > 80) return fail(res, 400, "Enter a name of 2 to 80 characters.");
  if (db.prepare("SELECT 1 FROM users WHERE email = ?").get(email)) return fail(res, 409, "That email is already registered.");

  transaction(db, () => {
    db.prepare("INSERT INTO users (email, name, password_hash, role, created_at) VALUES (?, ?, ?, ?, ?)")
      .run(email, name, hashPassword(password), role, nowIso());
    db.prepare("INSERT INTO audit_log (actor, action, target, at) VALUES (?, ?, ?, ?)")
      .run(session.email, "user.create", email, nowIso());
  });
  return json(res, 201, { email, name, role });
}

async function handleChangeRole(req, res, session, id) {
  if (!requireRole(session, ["admin"])) return fail(res, 403, "Administrator sign-in required.");
  const { role } = await readJson(req, 8 * 1024);
  if (!ROLES.includes(role)) return fail(res, 400, "Choose a valid role.");
  if (id === session.user_id) return fail(res, 409, "You cannot change your own role.");
  const user = db.prepare("SELECT id, email, name, role FROM users WHERE id = ?").get(id);
  if (!user || !ROLES.includes(user.role)) return fail(res, 404, "Account not found.");
  if (role !== user.role) {
    transaction(db, () => {
      db.prepare("UPDATE users SET role = ? WHERE id = ?").run(role, id);
      db.prepare("DELETE FROM sessions WHERE user_id = ?").run(id);
      db.prepare("INSERT INTO audit_log (actor, action, target, at) VALUES (?, ?, ?, ?)")
        .run(session.email, `user.role:${user.role}->${role}`, user.email, nowIso());
    });
  }
  return json(res, 200, { ...user, role });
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

function serveStatic(req, res, url, session) {
  const decoded = decodeURIComponent(url.pathname);
  if (decoded.includes("\\") || decoded.includes("\0")) return fail(res, 400, "Invalid address.");
  let rel = path.posix.normalize(decoded);
  if (rel.endsWith("/")) rel += "index.html";
  const file = path.join(PUBLIC_DIR, path.normalize(rel));
  if (!file.startsWith(PUBLIC_DIR)) return fail(res, 403, "Forbidden");

  const signedIn = requireRole(session, ROLES);
  if ((!signedIn && rel.toLowerCase().startsWith("/admin")) || (signedIn && rel === "/login.html")) {
    // Only carry a report identifier. Never redirect to a user-supplied URL.
    const reference = url.searchParams.get("reference");
    let target = signedIn ? "/admin.html" : "/login.html?next=/admin.html";
    if (/^MC-FB-[A-Z0-9-]{3,32}$/i.test(reference)) {
      target += (signedIn ? "?" : "&") + "reference=" + reference.toUpperCase();
    }
    res.writeHead(302, { Location: target, "Cache-Control": "no-store" });
    return res.end();
  }

  fs.readFile(file, (err, data) => {
    if (err) {
      if (err.code === "ENOENT" || err.code === "EISDIR") return fail(res, 404, "Not found");
      return fail(res, 500, "Could not read file");
    }
    res.writeHead(200, {
      "Content-Type": MIME[path.extname(file).toLowerCase()] || "application/octet-stream",
      "Content-Length": data.length,
      "Cache-Control": rel.endsWith(".html") ? "no-store" : "public, max-age=3600",
    });
    res.end(data);
  });
}

/* ---------- routing ---------- */

const server = http.createServer(async (req, res) => {
  const method = req.method || "GET";

  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Referrer-Policy", "same-origin");
  res.setHeader("Permissions-Policy", "geolocation=(), camera=(), microphone=()");
  if (SECURE_COOKIE) res.setHeader("Strict-Transport-Security", "max-age=31536000");
  res.setHeader(
    "Content-Security-Policy",
    "default-src 'self'; img-src 'self' data: blob: https://tile.openstreetmap.org; style-src 'self' 'unsafe-inline'; " +
      "script-src 'self'; connect-src 'self'; font-src 'self' data:; base-uri 'none'; " +
      "form-action 'self'; frame-ancestors 'none'",
  );

  try {
    const url = new URL(req.url, "http://localhost");
    const pathname = url.pathname;
    if (process.env.TRUST_HTTPS_PROXY === "1" && pathname !== "/api/health" &&
        req.headers["x-forwarded-proto"] !== "https") {
      return fail(res, 403, "HTTPS is required.");
    }
    const session = currentSession(req);
    const token = ["GET", "HEAD"].includes(method) ? ensureCsrf(req, res, session) : null;

    if (pathname.startsWith("/api/")) {
      if (!token) {
        const blocked = guardUnsafe(req, session);
        if (blocked) return fail(res, 403, blocked);
      }
      // A tracking tab left open must not keep a signed-in session alive.
      const trackingPoll = method === "GET" && pathname.startsWith("/api/feedback/") && url.searchParams.has("since");
      if (!trackingPoll) recordActivity(session, pathname);
      if (method === "POST" && pathname === "/api/auth/login") return await handleLogin(req, res, session);
      if (method === "POST" && pathname === "/api/auth/logout") return handleLogout(req, res, session);
      if (method === "GET" && pathname === "/api/auth/me") {
        return json(res, 200, { user: session ? publicUser(session) : null, csrfToken: token });
      }
      if (method === "GET" && pathname === "/api/health") {
        db.prepare("SELECT id FROM users LIMIT 1").get();
        return json(res, 200, { ok: true, database: "ready", time: nowIso() });
      }

      if (method === "GET" && pathname === "/api/announcements") {
        const notices = listAnnouncements(db, {
          q: url.searchParams.get("q") || "",
          area: url.searchParams.get("area") || "",
          type: url.searchParams.get("type") || "",
        });
        if (session && url.searchParams.get("manage") === "1") {
          for (const item of notices) item.etag = noticeTag(item);
        }
        return json(res, 200, notices);
      }
      const noticeMatch = pathname.match(/^\/api\/announcements\/([^/]+)$/);
      if (noticeMatch) {
        const id = decodeURIComponent(noticeMatch[1]);
        if (method === "GET") {
          const item = getAnnouncement(db, id);
          return item ? json(res, 200, item, { ETag: noticeTag(item) }) : fail(res, 404, "Announcement not found.");
        }
        if (method === "PATCH") return await handleSaveAnnouncement(req, res, session, id);
        if (method === "DELETE") return handleDeleteAnnouncement(req, res, session, id);
      }
      if (method === "POST" && pathname === "/api/announcements") return await handleSaveAnnouncement(req, res, session);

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
          // Every staff update appends a history row, even when the status stays the same.
          // Avoid loading and sending the entire photo on each unchanged poll.
          const since = url.searchParams.get("since");
          if (/^[1-9]\d{0,8}$/.test(since)) {
            const count = db.prepare("SELECT COUNT(*) AS n FROM feedback_history WHERE feedback_id = ?").get(reference.toUpperCase()).n;
            if (count === Number(since)) return json(res, 200, { unchanged: true });
          }
          const record = getFeedback(db, reference);
          return record ? json(res, 200, record) : fail(res, 404, "No feedback found for that reference.");
        }
        if (method === "PATCH") return await handleUpdateFeedback(req, res, session, reference);
      }

      if (method === "GET" && pathname === "/api/stats") {
        if (!requireRole(session, ["staff", "admin"])) return fail(res, 403, "Staff sign-in required.");
        return json(res, 200, stats(db));
      }
      const userMatch = pathname.match(/^\/api\/users\/(\d+)$/);
      if (method === "PATCH" && userMatch) return await handleChangeRole(req, res, session, Number(userMatch[1]));
      if (pathname === "/api/users") {
        if (!requireRole(session, ["admin"])) return fail(res, 403, "Administrator sign-in required.");
        if (method === "GET") {
          return json(res, 200, db.prepare("SELECT id, email, name, role, created_at FROM users WHERE role IN (?, ?) ORDER BY id").all(...ROLES));
        }
        if (method === "POST") return await handleCreateUser(req, res, session);
      }
      if (method === "GET" && pathname === "/api/meta") {
        return json(res, 200, { demoAccounts, areas: AREAS, categories: CATEGORIES, statuses: STATUSES, noticeTypes: NOTICE_TYPES });
      }

      return fail(res, 404, "Unknown API endpoint.");
    }

    if (method !== "GET" && method !== "HEAD") return fail(res, 405, "Method not allowed.");
    recordActivity(session, pathname);
    return serveStatic(req, res, url, session);
  } catch (error) {
    if (error instanceof URIError || error.code === "ERR_INVALID_URL") return fail(res, 400, "Invalid address.");
    if (error instanceof ValidationError) return fail(res, 422, "Please correct the highlighted fields.", error.fields);
    if (error && error.status) return fail(res, error.status, error.message);
    console.error("Unhandled error:", error);
    return fail(res, 500, "Unexpected server error.");
  }
});

server.on("close", () => db.close());
server.listen(PORT, HOST, () => {
  console.log(`MutiaraChat Part B listening on http://${HOST}:${server.address().port} (db: ${DB_FILE})`);
});

module.exports = server;

# MutiaraChat — Penang LRT Community Information & Feedback Platform

Part B (full-stack) implementation for **CMT322 Web Engineering & Technologies**.
The browser-only prototype from Part A has been rebuilt as a server-rendered,
database-backed application with authentication, role-based access control and
three implemented security controls.

---

## 1. Stack

| Layer | Choice | Why |
|---|---|---|
| Runtime | Node.js 22.5+ (tested on 24.11) | `node:sqlite` is built in, so there are **zero npm dependencies** |
| HTTP | `node:http` | small, explicit routing; no framework to explain |
| Database | SQLite (file, WAL mode) | persistent storage with **prepared statements** |
| Auth | server-side sessions + scrypt password hashing | no third-party auth service |
| Front end | plain HTML/CSS/JS (the Part A design system) | the prototype's look is preserved |

No `npm install` is required.

## 2. Run locally

```bash
node --no-warnings server.js      # http://127.0.0.1:8100
```

The database is created and seeded on first start at `data/app.db`.

### Demo accounts

| Role | Email | Password |
|---|---|---|
| Project team (staff) | `staff@mutiara.local` | `Staff123!` |
| Administrator | `admin@mutiara.local` | `Admin123!` |

Public visitors do not need an account: they can read announcements, use the map,
submit feedback and track feedback by reference.

## 3. Configuration

| Variable | Default | Meaning |
|---|---|---|
| `PORT` | `8100` | HTTP port |
| `HOST` | `0.0.0.0` | bind address |
| `DB_FILE` | `data/app.db` | SQLite file path |
| `SESSION_HOURS` | `8` | session lifetime |
| `SECURE_COOKIE` | off | set to `1` behind HTTPS (adds `Secure` to cookies) |
| `NODE_ENV` | — | `production` also enables `Secure` cookies |

## 4. Deployment

The app is a single container. HTTPS is terminated by the platform.

**Render (recommended, free tier)**

1. New → Web Service → Docker → connect the repository.
2. Root directory: `partb`.
3. Set `SECURE_COOKIE=1` and `NODE_ENV=production`.
4. Deploy. Render routes `PORT` automatically; the health check is `/api/health`.

The repository root contains `render.yaml`, so **New → Blueprint → connect the repository** creates the
service with the right root directory and environment variables in one step.

Note: the Render free plan has no persistent disk, so the SQLite file is recreated on each restart
(the sample data is re-seeded). A paid instance with a disk mounted at `/app/data` keeps new reports.

**Railway / Fly.io** use the same `Dockerfile`.
**Own VPS**: run the container behind Caddy or nginx with a TLS certificate and
set `SECURE_COOKIE=1`.

## 5. Project structure

```
partb/
├── server.js              # HTTP server, routing, sessions, CSRF, RBAC, static files
├── lib/
│   ├── db.js              # schema, seed data, query helpers
│   ├── security.js        # scrypt hashing, tokens, constant-time compare
│   └── validate.js        # server-side input validation
├── public/
│   ├── index.html, announcements.html, announcement-detail.html
│   ├── map.html, feedback.html, feedback-success.html, tracking.html
│   ├── admin.html, login.html
│   ├── css/               # Part A design system
│   └── js/
│       ├── api.js         # fetch wrapper + CSRF header + formatting
│       ├── app.js         # announcements, homepage, detail
│       ├── feedback-pages.js # submission, receipt, tracking
│       ├── admin.js       # queue, filters, status updates
│       ├── map.js         # schematic map
│       └── login.js
├── tests/api-test.js      # 17 end-to-end API checks
└── data/                  # SQLite database (git-ignored)
```

## 6. API

| Method | Path | Access | Purpose |
|---|---|---|---|
| GET | `/api/health` | public | health check |
| GET | `/api/auth/me` | public | current user + CSRF token |
| POST | `/api/auth/login` | public | sign in (rate limited) |
| POST | `/api/auth/logout` | signed in | destroy session |
| GET | `/api/announcements?q&area&type` | public | filtered notices |
| GET | `/api/announcements/:id` | public | notice detail |
| POST | `/api/announcements` | staff | publish a notice |
| GET | `/api/locations` | public | map locations |
| POST | `/api/feedback` | public | submit feedback (rate limited) |
| GET | `/api/feedback/:ref` | public | track by reference |
| GET | `/api/feedback?q&status&area&category` | staff | queue |
| PATCH | `/api/feedback/:ref` | staff | status update + history |
| GET | `/api/stats` | staff | counts per status |
| GET/POST | `/api/users` | admin | account administration |
| GET | `/api/meta` | public | areas, categories, statuses |

## 7. Security controls (implemented)

1. **Password hashing** — `scrypt` with a per-user 16-byte salt; verification uses
   `crypto.timingSafeEqual`.
2. **Parameterised SQL** — every query uses `db.prepare(...).run/get/all` with bound
   parameters; no string concatenation.
3. **CSRF protection** — double-submit token: a `SameSite=Lax` cookie echoed in the
   `X-CSRF-Token` header on every state-changing request, plus an Origin check.
4. **Input validation and output encoding** — server-side validation with per-field
   errors; the client renders all data through `textContent`/escaping.
5. **Security headers** — CSP, `X-Frame-Options: DENY`, `nosniff`,
   `Referrer-Policy: same-origin`, `Permissions-Policy`.
6. **Session hardening** — `HttpOnly` `SameSite=Lax` cookie, 8-hour expiry,
   server-side session records, `Secure` when deployed over HTTPS.
7. **Rate limiting** — 8 sign-in attempts / 15 min and 20 submissions / hour per IP.

## 8. Tests

```bash
node --no-warnings tests/api-test.js
```

17 checks cover CSRF rejection, submission, tracking, authorisation, login,
status updates, validation and logout.

## 9. Known limitations

- The map is a self-authored schematic, not a geographic service.
- Email notification and file storage on disk are out of scope; photos are stored
  as data URLs in SQLite (2 MB limit).
- SQLite suits a coursework deployment; a production system would use PostgreSQL.

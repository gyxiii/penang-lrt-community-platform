# MutiaraChat Part B

MutiaraChat is a coursework demonstration for CMT322 Web Engineering & Technologies.
The Penang LRT work areas, notices and reports are fictional examples. A Node.js server
serves the pages and JSON API. Browser JavaScript renders the data from SQLite.

[Live site](https://mutiarachat-production.up.railway.app/) ·
[Sign in or register](https://mutiarachat-production.up.railway.app/login.html) ·
[Deployment and persistence](#railway-deployment)

Visitors can use the map and announcements without an account or a map key.
The credentials in the local setup section apply only to the local demo.

## Run locally

Use Node.js 24 with npm. The package declares Node.js 22.5 or later and the npm scripts
include the SQLite flag needed on early Node.js 22 releases. The lockfile pins the runtime dependencies. Use `npm ci` on a fresh checkout.

From the repository root, run the following commands.

```sh
cd partb
npm ci
npm start
```

Open [the portal](http://127.0.0.1:8100/) in a browser with JavaScript enabled.
Keep the terminal open while using the site. Press Ctrl+C to stop the server.
For development, `npm run dev` restarts the server when watched code changes.

The first start creates `data/app.db` with three locations, eight notices, three feedback
reports, three fictional community events and four local demo accounts. Other browsers using the same server see the same records.
The database directory is excluded from Git.

The original notices (`MC-DEMO-001` to `004`) retain their dates and links. On the first
start with this release, a database with the standard locations also gets four sample
notices (`MC-DEMO-005` to `008`). Three are current and one starts a week later.
Existing IDs are preserved and restarting the server does not reset dates. The end date
includes the full day in Malaysia. Home shows only current or upcoming work.

### Local demo accounts

Use [Sign in](http://127.0.0.1:8100/login.html) or the **Events** page. The following accounts apply to a fresh local database
when both password variables are unset.

| Access | Email | Local password |
|---|---|---|
| Participant | `participant@mutiara.local` | `Participant123!` |
| Reviewer | `reviewer@mutiara.local` | `Reviewer123!` |
| Staff | `staff@mutiara.local` | `Staff123!` |
| Administrator | `admin@mutiara.local` | `Admin123!` |

Visitors use the public pages without signing in. Use fictional details and photos.
Anyone with a feedback reference can retrieve the report, its attachment and its history.

## Demonstrate the workflows

1. **Announcements and map** — Search **Announcements** for `MC-DEMO-006`. Open the
   details and follow **View impact map** to Gelugor. Select a marker to read its
   linked notices. To compare with `MC-DEMO-002`, choose it in **Linked notices**.
   The list retains its filters when you return from a detail page.
2. **Feedback and tracking** — Submit a report, save the reference and look it up in
   **Track Feedback**. The optional JPEG, PNG or WebP attachment has a 2 MiB limit.
3. **Staff review** — Sign in as staff in another browser. Find the reference under
   **Feedback queue**, choose a status and save a response. Leave the public result
   visible for up to 15 seconds or select **Refresh status** to see the reply.
   The available statuses are `Submitted`,
   `In Progress` and `Responded`.
4. **Publishing** — Open **Announcements** in the staff dashboard and choose
   **Publish an announcement**. Choose an existing site in the selected area or
   enter a new site name, latitude and longitude. For example, use Gelugor and
   `5.3595, 100.3112`. Publish and open the public map to check the linked notice.
5. **Accounts** — Sign in as an administrator. The **Accounts** tab lets administrators
   create accounts for all four roles and change another user's role. A role
   change ends that user's current sessions. Administrators cannot change their own role.

### Event demonstration

Use separate browser profiles for the roles. Tabs in one profile share cookies.

1. Staff open **Events → Publish an event**. Enter a venue, capacity and times in Malaysia time. For a local check-in demonstration, start the event five minutes before the demo and end it an hour later.
2. A visitor chooses **Sign in to register** on a session. Signing in or creating a participant account returns them to the selected session. Only **Register** reserves a seat. Save the QR image or print the e-pass. Refresh **My e-passes** to check attendance.
3. Staff select **Check in guests** on that event. Check-in opens at the start time and closes at the end time. Early attempts leave the pass valid. Scan from a camera on HTTPS or localhost, upload the QR image or enter the code. The image is decoded locally. A used pass cannot be checked in again.
4. Under **Committee tasks**, assign a task, change progress and mark it complete. The reviewer can inspect tasks and statistics without modifying attendance or tasks.
5. In **Reports**, select the event to export its registration, attendance and task figures. Both the CSV and the PDF omit personal pass codes and identities.

When using a production database, an administrator can create a reviewer account. Participants can register themselves. Staff are the organisers. Anonymous visitors retain the public announcement, map and feedback features.

### Map behaviour

The bundled Leaflet library opens a locally stored schematic of Penang. **Street map**
requests attributed OpenStreetMap tiles without a key. If tiles fail to load, the map
returns to the schematic. Locations outside the drawing remain available in the list
and street view. Both views need the application server for location and notice data.

The map uses `locationId` to match notices to sites. A site can have several notices,
and markers that would overlap at the current zoom share a marker with a plus sign.
Select the marker and choose the exact location in the details panel. The displayed
coordinates are unchanged. The URL follows the selected notice so the link can be shared.
The sample points provide no live traffic information or official route guidance.

## Local tests

Run from `partb/`. Each suite runs independently with isolated temporary data.

| Command | Coverage |
|---|---|
| `npm test` | 17 core API checks and 37 additional checks for permissions, sessions, request validation, image handling, coordinates, notice upgrades, tracking, restart persistence and production configuration |
| `npm run test:events` | Event eligibility, capacity, QR decoding, check-in and replay rejection |
| `npm run test:tasks` | Task permissions, assignment, progress and audit trail |
| `npm run test:analytics` | Filtered totals, CSV safety, PDF and empty events |
| `npm run test:session` | Legacy database upgrade, HTTPS proxy settings and idle expiry |
| `npm run test:workflow` | Publish, sign up, reserve a ticket, read a screenshot of the QR pass, check in, complete tasks, export as reviewer and handle invalid photos |
| `npm run test:uat` | 12 original browser scenarios plus 8 regression scenarios covering live status updates, notice filters, map links and nearby markers, phone navigation, sign-up and role-specific redirects |

Set `UAT_EVIDENCE_DIR` to an empty folder before `npm run test:workflow` to save the local screenshots and example exports. The API suite uses temporary databases. The browser suite uses an in-memory database,
isolated browser contexts and local requests only. It exercises the schematic.
Check live street tiles and any hosted URL separately.

Playwright is optional for running the app and the API suite. For browser tests,
install it locally without adding a project dependency.

```sh
npm install --no-save --package-lock=false playwright@1.62.1
```

Windows uses installed Microsoft Edge by default. On other platforms, run
`npx playwright install chromium` first. To use downloaded Chromium on Windows,
run that installation command and set `$env:UAT_CHANNEL = "chromium"` in PowerShell
before running `npm run test:uat`.

## Environment and hosting

Set environment variables in the host or terminal before startup. The server reads
`process.env` directly.

| Variable | Default and effect |
|---|---|
| `PORT` | `8100` for the HTTP server |
| `HOST` | `127.0.0.1` locally and `0.0.0.0` in production |
| `DB_FILE` | `partb/data/app.db` in the repository and `/app/data/app.db` in the container |
| `IDLE_MINUTES` | `30` minutes since the last page or API request. Health checks and static assets do not extend the session. |
| `TRUST_HTTPS_PROXY` | `0` locally. Use `1` only behind a trusted HTTPS terminator that sets `X-Forwarded-Proto: https`. The health check is exempt. |
| `SESSION_HOURS` | `8` hours from sign-in |
| `SECURE_COOKIE` | `1` adds the Secure cookie flag. Production always enables it. |
| `NODE_ENV` | `production` enables production startup checks and hides local account hints |
| `ADMIN_PASSWORD`, `STAFF_PASSWORD` | Initial passwords for admin and staff. Set both to distinct values of 12–200 characters for a fresh production database or a customised local setup. |

Initial passwords are used when creating accounts in an empty database. Changing the
environment later leaves existing password hashes intact. Use a separate database for
production. Startup rejects a production database containing the built-in demo passwords
on built-in accounts.

### Railway deployment

The [live portal](https://mutiarachat-production.up.railway.app/) runs the frontend and Node.js 24 API
on one HTTPS domain. The current service was deployed with the Railway CLI. Pushing to GitHub
does not update it automatically.

To reproduce the deployment from this repository, use the following service settings.

1. Set the [service root](https://docs.railway.com/deployments/monorepo) to `/partb`. Set
   [`RAILWAY_DOCKERFILE_PATH`](https://docs.railway.com/builds/dockerfiles) to
   [`Dockerfile.railway`](Dockerfile.railway). Railway supplies the listening port.
2. Attach a [persistent volume](https://docs.railway.com/volumes) at `/app/data`. Use a single
   replica in the same region. The live service uses a 500 MB volume for `/app/data/app.db`.
   [The startup script](railway-start.cjs) checks the mount and runs the app as the Node user.
3. Set distinct `ADMIN_PASSWORD` and `STAFF_PASSWORD` values in the service's private variables
   before the first start. Create reviewer accounts through the admin dashboard.
4. Enable the public HTTPS domain and use `/api/health` for health checks. The
   [live health endpoint](https://mutiarachat-production.up.railway.app/api/health)
   should return `ok: true` and `database: "ready"`.
5. To verify persistence with test data, book a sample event and check in once while it is in progress. After a service restart,
   sign in again and compare the original registration ID and attendance time. The e-pass
   should still show the check-in and should no longer display the QR code.

### Other deployment options

The [Render Blueprint](../render.yaml) uses the generic [Dockerfile](Dockerfile).
Keep a writable volume at `/app/data` to retain records across container replacements.

GitHub Pages can serve the Part A static prototype. Part B requires a running Node.js
service and a writable SQLite database.

## JSON API

The browser uses [js/api.js](public/js/api.js). Clients should first fetch
`GET /api/auth/me`, keep the cookies and send the current `mc_csrf` cookie value
in `X-CSRF-Token` on every POST and PATCH, including sign-in and sign-out.
The token rotates at sign-in and sign-out. Send request bodies as JSON objects.
The server checks the host of any supplied Origin header.

In this table, **staff** includes administrators.

| Method | Path | Access | Function |
|---|---|---|---|
| GET | `/api/health` | Public | Check database connectivity |
| GET | `/api/meta` | Public | Read areas, categories, statuses, notice types and the local account hint flag |
| GET | `/api/auth/me` | Public | Read the current user or null, and the CSRF token |
| POST | `/api/auth/register` | Anonymous | Create a participant account and sign in |
| GET, POST | `/api/events` | Public read, staff publish | List events and publish new community briefings |
| POST | `/api/events/:id/register` | Participant | Reserve one place and issue a QR e-pass |
| GET | `/api/events/:id/ticket` | Participant | Show the signed-in participant’s e-pass and current status |
| POST | `/api/events/check-in` | Staff | Verify a token and record a single admission during the event |
| GET, POST | `/api/tasks` | Staff, reviewers read only | List by event or assign a committee or logistics task |
| GET | `/api/tasks/assignees` | Staff | List eligible task owners |
| PATCH | `/api/tasks/:id` | Staff | Update assignee, deadline or completion percentage |
| GET | `/api/analytics`, `/api/analytics/csv`, `/api/analytics/pdf` | Staff and reviewers | Aggregate event metrics with optional `?event=ID` |
| POST | `/api/auth/login` | Public | Sign in with email and password |
| POST | `/api/auth/logout` | Public | End the current session if present |
| GET | `/api/announcements` | Public | Filter published notices by `q`, `area` and `type` |
| GET | `/api/announcements/:id` | Public | Read one published notice |
| POST | `/api/announcements` | Staff | Publish a notice, optionally with an existing `locationId` or a new `location` object containing `name`, `lat` and `lng` |
| GET | `/api/locations` | Public | Read locations and coordinates |
| POST | `/api/feedback` | Public | Submit a report and obtain a reference |
| GET | `/api/feedback/:ref` | Public | Retrieve a report, optional photo and history |
| GET | `/api/feedback` | Staff | Filter the queue by `q`, `status`, `area` and `category` |
| PATCH | `/api/feedback/:ref` | Staff | Save `status` and `note` with a history entry |
| GET | `/api/stats` | Staff | Read totals and counts by status |
| GET, POST | `/api/users` | Administrator | List or create accounts |
| PATCH | `/api/users/:id` | Administrator | Change another account's `role` |

## Implementation and limits

- [server.js](server.js) serves the pages, checks permissions, sets security headers
  and stores session IDs in HttpOnly, SameSite=Lax cookies. Sign-in is limited to
  eight attempts per email and socket IP in 15 minutes, with a reset on success.
  Feedback accepts up to 20 attempts per socket IP per hour. Limits live in process
  memory, so clients behind a proxy can share a limit.
- [lib/security.js](lib/security.js) uses scrypt with random salts and timing-safe
  comparisons. [lib/validate.js](lib/validate.js) checks fields, dates, coordinate
  ranges, photo signatures and decoded size.
- [lib/db.js](lib/db.js) manages seven core tables and upgrades the two-role schema. [lib/events.js](lib/events.js) adds events and registrations. [lib/tasks.js](lib/tasks.js) adds tasks. The ten business tables use prepared statements, transactions and foreign keys where applicable.
- [lib/analytics.js](lib/analytics.js) aggregates attendance and progress independently for both exports. Photos are stored as data URLs.
- Public tracking requires a reference. A visible result checks for new history every
  15 seconds and when the tab becomes active. The optional `since` parameter holds
  the number of entries already shown, so unchanged reports do not resend the photo.
  The app has no email delivery or push notification service. Staff can publish new
  announcements. Editing or removing published notices is outside the current API.

## Third-party components

- [Leaflet](https://leafletjs.com/) and [OpenStreetMap](https://www.openstreetmap.org/copyright) for the optional street map.
- [qrcode](https://www.npmjs.com/package/qrcode) for PNG generation and [jsQR](https://github.com/cozmo/jsQR) for browser decoding.
- [PDFKit](https://pdfkit.org/) and [Noto Sans SC](https://fontsource.org/fonts/noto-sans-sc) for the event report.
- [pngjs](https://www.npmjs.com/package/pngjs) for automated QR image checks. [Playwright](https://playwright.dev/) is optional for browser tests.

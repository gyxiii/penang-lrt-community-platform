# MutiaraChat Part B implementation notes

These notes cover the [live Part B application](https://mutiarachat-production.up.railway.app/), its data model and the checks performed on 20 December 2026. The earlier Word draft predates the event module.

## How the event requirements fit the client brief

The Penang LRT public portal helps residents and businesses plan for changes to roads and footpaths. The project team can now invite them to a community briefing. The event has a venue, local time and seat limit. The portal supports registration and entry, then records attendance and committee progress. All examples use fictional information.

## Role matrix

| Capability | Visitor | Participant | Staff / organiser | Administrator | Reviewer |
|---|---|---|---|---|---|
| Read notices, map and events | Yes | Yes | Yes | Yes | Yes |
| Submit and track feedback with a reference | Yes | Yes | Yes | Yes | Yes |
| Reserve a place and view own pass | Sign in first | Yes | No | No | No |
| Publish notices, add locations, respond to reports | No | No | Yes | Yes | No |
| Publish events, check in guests, assign and update tasks | No | No | Yes | Yes | No |
| Read event tasks and export aggregate attendance and progress | No | No | Yes | Yes | Yes |
| Create internal accounts and change another account's role | No | No | No | Yes | No |

Self-registration creates only a participant account. A role change revokes the affected user's sessions. Reviewers see task owners and aggregate event figures. Staff and administrators record progress on behalf of committee members.

## Data model

The diagram shows all ten application tables and their actual foreign keys. The audit table stores snapshots of actor and target text and has no foreign key. The public feedback reference is the primary key of feedback. A unique constraint on registrations(event_id, user_id) prevents duplicate reservations.

```mermaid
erDiagram
  users ||--o{ sessions : user_id
  users o|--o{ announcements : created_by
  locations o|--o{ announcements : location_id
  feedback ||--o{ feedback_history : feedback_id
  users o|--o{ events : created_by
  events ||--o{ registrations : event_id
  users ||--o{ registrations : user_id
  users o|--o{ registrations : checked_in_by
  events ||--o{ tasks : event_id
  users ||--o{ tasks : assigned_to
  users ||--o{ tasks : created_by
  users {
    INTEGER id PK
    TEXT email UK
    TEXT name
    TEXT password_hash
    TEXT role
    TEXT created_at
  }
  sessions {
    TEXT id PK
    INTEGER user_id FK
    TEXT csrf
    TEXT created_at
    TEXT last_seen
    TEXT expires_at
  }
  locations {
    TEXT id PK
    TEXT name
    TEXT area
    REAL lat
    REAL lng
    TEXT note
  }
  announcements {
    TEXT id PK
    TEXT title
    TEXT type
    TEXT area
    TEXT location_id FK
    TEXT start_date
    TEXT end_date
    TEXT impact
    TEXT access
    INTEGER published
    INTEGER created_by FK
    TEXT created_at
  }
  feedback {
    TEXT id PK
    TEXT title
    TEXT category
    TEXT area
    TEXT location
    TEXT description
    TEXT photo_name
    TEXT photo_data
    TEXT status
    TEXT created_at
  }
  feedback_history {
    INTEGER id PK
    TEXT feedback_id FK
    TEXT status
    TEXT note
    TEXT actor
    TEXT at
  }
  events {
    INTEGER id PK
    TEXT title
    TEXT venue
    TEXT description
    TEXT starts_at
    TEXT ends_at
    INTEGER capacity
    INTEGER created_by FK
    TEXT created_at
  }
  registrations {
    INTEGER id PK
    INTEGER event_id FK
    INTEGER user_id FK
    TEXT token UK
    TEXT created_at
    TEXT checked_in_at
    INTEGER checked_in_by FK
  }
  tasks {
    INTEGER id PK
    INTEGER event_id FK
    TEXT title
    TEXT category
    TEXT details
    INTEGER assigned_to FK
    TEXT due_date
    INTEGER progress
    TEXT status
    INTEGER created_by FK
    TEXT created_at
    TEXT updated_at
  }
  audit_log {
    INTEGER id PK
    TEXT actor
    TEXT action
    TEXT target
    TEXT at
  }
```

## Technical evidence for a live demonstration

| Evidence | Source | What to show |
|---|---|---|
| Identity | server.js — handleRegister, beginSession, currentSession, recordActivity, handleLogout | A new server session, the HttpOnly cookie flags, the 30-minute inactivity rule, eight-hour maximum and row removal at logout |
| Access | server.js — serveStatic, requireRole, handleChangeRole | Open the staff queue while signed out, show reviewer read-only controls and compare staff permissions |
| Password storage | lib/security.js — hashPassword, verifyPassword | Per-user salt, scrypt and timing-safe comparison. Never show real credentials or token values. |
| Request checks | server.js — guardUnsafe and originAllowed | A request without the CSRF header is refused. The browser helper reads the current token after rotation. |
| Input and database | lib/validate.js and lib/db.js | Field errors, bound SQL values and grouped writes for history, feedback and audit |
| Event registration | lib/events.js — register, ticket, checkIn | A limited seat, a unique pass per participant, local QR decoding and one successful admission |
| Committee work | lib/tasks.js and public/js/operations.js | Link an assignee and deadline to one event. Progress determines the displayed status. |
| Reporting | lib/analytics.js | Registration and task counts are aggregated separately. The two export formats contain the same event totals. |

## Deployment and evidence boundaries

The [Railway deployment](../README.md#railway-deployment) serves the portal and API over HTTPS. We opened seven public pages, signed in as a participant, staff member, administrator and reviewer, and downloaded CSV and PDF reports. The map displayed three locations and four linked notices.

For the hosted restart test, we booked *Pedestrian access briefing* and submitted the e-pass token through the staff API. After the restart, the original registration and check-in time matched, and the pass no longer displayed a QR code. The [health endpoint](https://mutiarachat-production.up.railway.app/api/health) reported a ready database.

The automated browser tests use separate local databases and decode a QR image. Physical camera scanning and independent user feedback still need field testing. Use fictional data for demonstrations.

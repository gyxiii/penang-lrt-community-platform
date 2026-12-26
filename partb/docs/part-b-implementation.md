# MutiaraChat Part B implementation notes

A visitor can follow a construction notice to the map, report an access problem and use the receipt to track the response. The staff dashboard uses the same SQLite database as the public pages.

## Role matrix

| Capability | Visitor | Staff | Administrator |
|---|---|---|---|
| Read notices, locations and access information | Yes | Yes | Yes |
| Submit feedback and track it by reference | Yes | Yes | Yes |
| Review the queue, reply and update status | No | Yes | Yes |
| Publish notices and link a new or existing work area | No | Yes | Yes |
| Create internal accounts and change another account's role | No | No | Yes |

A role change ends the affected account’s sessions. Earlier accounts outside the two active roles cannot sign in or receive staff access through the dashboard. Historical records remain in place.

## Data model

New databases use seven application tables. The audit log stores an actor and target snapshot. A feedback reference identifies the report and its history.

```mermaid
erDiagram
  users ||--o{ sessions : user_id
  users o|--o{ announcements : created_by
  locations o|--o{ announcements : location_id
  feedback ||--o{ feedback_history : feedback_id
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
| Identity | server.js — handleLogin, beginSession, currentSession, recordActivity, handleLogout | A new server session, the HttpOnly cookie flags, the 30-minute inactivity rule, eight-hour maximum and row removal at logout |
| Access | server.js — serveStatic, requireRole, handleChangeRole | Check redirection when signed out and compare staff access with the administrator Accounts tab |
| Password storage | lib/security.js — hashPassword, verifyPassword | Per-user salt, scrypt and timing-safe comparison. Never show real credentials or token values. |
| Request checks | server.js — guardUnsafe and originAllowed | A request without the CSRF header is refused. The browser helper reads the current token after rotation. |
| Input and database | lib/validate.js and lib/db.js | Field errors, bound SQL values and grouped writes for history, feedback and audit |
| Construction information | public/js/app.js and public/js/map.js | Filter a notice, open its location and view linked access details. |
| Feedback | public/js/feedback-pages.js and public/js/admin.js | Submit a concern, reply from a staff session and follow the response using its reference. |

## Deployment and checks

The [deployment configuration](../README.md#railway-deployment) keeps server and database settings separate from local test data. The API tests use temporary files to verify that reports, replies and map links survive a restart. The browser suite runs on loopback with an in-memory database. These local checks do not establish the current state of the hosted service or independent user acceptance.

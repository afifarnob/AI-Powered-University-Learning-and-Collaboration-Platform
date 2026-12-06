# CampusConnect Database

CampusConnect uses PostgreSQL for application records, session state, default file uploads and queued email. The API uses the starter schema plus backend migrations. [Starter schema](schema.sql) · [Backend migration](../backend/migrations/001-backend.sql)

## Local setup and migrations

Run the database container from `backend/` with `docker compose up -d --wait`. The default database is `campusconnect` on `127.0.0.1:55432`. To use an existing PostgreSQL instance, point `DATABASE_URL` in `backend/.env` to the intended database. [Backend setup](../backend/README.md#local-setup)

The API applies migrations at startup. Run `npm run db:migrate` from `backend/` to apply them separately. The database role needs permissions to create or update the application schema.

| Migration record | Behavior |
| --- | --- |
| `000-starter` | Loads `database/schema.sql` into an empty application schema, or records an existing schema when all six starter tables are present. A partial starter schema fails migration. |
| `001-backend.sql` | Extends the starter tables and adds persistence for sessions, password recovery, stored files, Drive, notifications, AI history, meeting participants, moderation and auditing. |
| `002-course-progress.sql` | Stores resource completion for each student enrollment. [Course progress migration](../backend/migrations/002-course-progress.sql) |

The runner records applied migrations in `campusconnect_migrations` and uses a PostgreSQL transaction with an advisory lock to serialize concurrent migration attempts. The upgrade adds a unique index on `lower(email)`. Resolve any existing case-only email duplicates before applying it. [Migration runner](../backend/src/db.js) · [Schema upgrade](../backend/migrations/001-backend.sql)

## Current data model

| Area | Tables | Relationships and storage |
| --- | --- | --- |
| Accounts and sessions | `users`, `sessions`, `password_resets` | Users have a student, teacher or admin role. Sessions belong to one user. A user can have at most one pending password reset, with a hashed token and expiry. |
| Courses | `courses`, `course_enrollments` | A course can have one assigned teacher. Enrollment joins a student to a course and is unique for each course–student pair. |
| Course progress | `course_resource_completions` | Stores one completion per enrolled student and resource. Removing the enrollment or resource removes the completion. The API calculates the percentage from current shared resources. |
| Academic resources | `resources`, `resource_files` | A resource can reference a course and uploader. It can link to an external URL, reference a private Drive file or store its upload bytes in a one-to-one `resource_files` row. |
| Google Drive | `drive_accounts`, `drive_oauth_states` | A user can connect one Drive account. The refresh token is encrypted. One short-lived OAuth state per session tracks the authorization request. |
| Notices and email | `notices`, `notifications`, `email_outbox` | Notices can target a course or a university audience. A notification is unique per recipient and notice. The outbox tracks notice and password reset email attempts, timing and delivery. |
| Meetings | `meetings`, `meeting_participants` | Meetings may be tied to a course. Participants are recorded once per meeting and user when the API returns the join link. |
| Study tools | `ai_interactions` | Each interaction belongs to a user and can reference a course or resource. Current result records store labeled demo samples as JSONB. |
| Moderation and audit | `resource_reports`, `audit_events` | Reports track the reporter, review status and reviewer. The audit log records selected management actions and their target IDs. |

```mermaid
erDiagram
    USERS |o..o{ COURSES : teaches
    USERS ||--o{ COURSE_ENROLLMENTS : enrolls
    COURSES ||--o{ COURSE_ENROLLMENTS : has
    USERS |o..o{ RESOURCES : uploads
    COURSES |o..o{ RESOURCES : groups
    RESOURCES ||--o| RESOURCE_FILES : stores
    COURSE_ENROLLMENTS ||--o{ COURSE_RESOURCE_COMPLETIONS : tracks
    RESOURCES ||--o{ COURSE_RESOURCE_COMPLETIONS : completed
    COURSES |o..o{ NOTICES : scopes
    NOTICES ||..o{ NOTIFICATIONS : produces
    USERS ||..o{ NOTIFICATIONS : receives
    COURSES |o..o{ MEETINGS : scopes
    MEETINGS ||--o{ MEETING_PARTICIPANTS : has
    USERS ||--o{ MEETING_PARTICIPANTS : joins
    USERS ||..o{ AI_INTERACTIONS : requests
    RESOURCES |o..o{ AI_INTERACTIONS : supplies
```

The diagram shows the main academic relationships. The table above also covers operational storage. The project's original ER diagram captures the design baseline. [Original ER diagram](../CSE4104-7F-T03_ERDiagram.pdf)

## Verification

`GET /api/health/ready` checks that the API can query the PostgreSQL migration table. The integration suite runs in disposable schemas and verifies both fresh initialization and upgrades of existing starter records. [Integration test](../backend/test/backend.integration.test.js)

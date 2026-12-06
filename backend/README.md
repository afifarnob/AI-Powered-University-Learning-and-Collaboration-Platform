# CampusConnect API

CampusConnect runs on Node.js, Express and PostgreSQL. The API covers accounts, courses, academic resources, notices, meetings and study-tool previews.

## Local setup

Use Node.js 22.13 or newer. Run these commands from the `backend` directory in PowerShell.

```powershell
npm ci
if (-not (Test-Path .env)) {
  Copy-Item .env.example .env
  $jwtSecret = node -p "require('node:crypto').randomBytes(48).toString('hex')"
  (Get-Content .env) -replace '^JWT_SECRET=$', "JWT_SECRET=$jwtSecret" | Set-Content .env
}
docker compose up -d --wait
npm start
```

The API listens at `http://localhost:5000`. The bundled PostgreSQL container listens on loopback port `55432`. Set `DATABASE_URL` to use an existing PostgreSQL database instead of starting the Compose container. Keep `.env` private.

- `GET /api/health` checks the API process. `GET /api/health/ready` checks PostgreSQL.
- Startup applies migrations automatically. `npm run db:migrate` applies them separately. Keep the repository's `database/schema.sql` available alongside `backend` for initial setup.
- `npm run dev` restarts the API when source files change.
- `npm test` runs the API integration suite against PostgreSQL using disposable schemas. It uses `TEST_DATABASE_URL` if set, otherwise `DATABASE_URL`. The database account needs permission to create schemas. Database tests report a skip when neither variable is configured.

## Administrator setup

Set `ADMIN_EMAIL` and `ADMIN_PASSWORD` in your shell, optionally set `ADMIN_NAME`, then run `npm run admin:create`. Use a unique password of at least ten characters and remove the password variable from your shell after the command. Student accounts activate on registration. New teacher accounts need approval via `PATCH /api/admin/users/:id` with `{"active":true}`. `REGISTRATION_DOMAINS` optionally restricts the email domains accepted during self-registration.

## API

Requests use JSON except for multipart uploads. Authenticated requests use `Authorization: Bearer <token>`. Login and student registration return `user`, `token` and `expiresAt` inside `data`. Registration for a pending teacher returns `user` and `approvalRequired: true`. IDs in responses are strings so that PostgreSQL bigint values retain precision.

List endpoints accept `limit` and `offset`. They return `nextOffset` alongside `data`, with `null` on the last page. API errors include `success: false` and `message`. Successful JSON payloads normally include `success: true` and `data`. The health endpoints return a status message, and some mutations return HTTP 204 with an empty body. Resource downloads return uploaded file bytes or HTTP 302 for a stored HTTPS link.

| Area | Endpoints relative to `/api` | Main inputs and behavior |
| --- | --- | --- |
| Accounts | `POST /auth/register`, `POST /auth/login`, `POST /auth/logout`, `GET /auth/me`, `PATCH /auth/me` | Registration takes `fullName`, `email`, `password`, an optional `role` of `student` or `teacher`, and optional `department`. Profile edits accept `fullName`, `department` and `profileImage`. |
| Recovery | `POST /auth/password/forgot`, `POST /auth/password/reset` | Request a reset with `email`. Complete it with `token` and `password`. A reset invalidates the account's existing sessions. |
| Courses | `GET /courses`, `POST /courses`, `GET /courses/:id`, `PATCH /courses/:id`, `DELETE /courses/:id` | Course fields are `courseCode`, `courseTitle` and administrator-assigned `teacherId`. Students see enrolled courses with their `progress` percentage. |
| Enrollment | `GET /courses/:id/enrollments`, `PUT /courses/:id/enrollments/:studentId`, `DELETE /courses/:id/enrollments/:studentId` | The assigned teacher or an administrator manages membership. |
| Course progress | `GET /courses/:id/progress`, `PUT /courses/:id/resources/:resourceId/completion`, `DELETE /courses/:id/resources/:resourceId/completion` | Enrolled students can view their progress and mark or unmark a resource. The write endpoints are idempotent and accept no request body. |
| Resources | `GET /resources`, `POST /resources`, `POST /resources/upload`, `GET /resources/:id`, `PATCH /resources/:id`, `GET /resources/:id/download`, `DELETE /resources/:id` | Links take `title`, `fileUrl` and optional `type`. Multipart uploads use `file`, `title` and optional `storage` of `database` or `drive`. Both accept `description`, `courseId` and `visibility`. Search authorized metadata with `q`, `courseId` and `type`. |
| Drive | `GET /drive`, `POST /drive/connect`, `GET /drive/callback`, `DELETE /drive` | Open the returned `authorizationUrl` in a browser to authorize the connection. The callback returns account status. |
| Notices | `GET /notices`, `POST /notices`, `GET /notices/:id`, `DELETE /notices/:id` | Staff can publish `title`, `body`, `audience`, optional `courseId` and optional `sendEmail`. Audiences are `all`, `students`, `teachers` and `course`. |
| Notifications | `GET /notifications`, `PATCH /notifications/:id/read` | Use `unread=true` to list unread notices. Marking a notification read is idempotent. |
| Meetings | `GET /meetings`, `POST /meetings`, `GET /meetings/:id`, `POST /meetings/:id/join`, `PATCH /meetings/:id/status` | Create with `title`, `scheduledAt`, optional `endsAt`, `type`, `courseId` and `meetingUrl`. Times use ISO 8601 with an offset. A course is required for `online_class`. Join returns the provider URL once access and timing checks pass. |
| Study-tool previews | `POST /ai/chat`, `POST /ai/summarize`, `POST /ai/quiz`, `GET /ai/history`, `DELETE /ai/history/:id` | Chat takes `question` and optional `courseId`. The summary preview takes an uploaded PDF's `resourceId`. The quiz preview takes `content` or `resourceId` and optional `courseId` and `count`. History is account-specific. |
| Moderation | `POST /resources/:id/reports`, `GET /admin/reports`, `PATCH /admin/reports/:id` | Report a shared resource with `reason`. Administrators can set a report's `status` to `resolved` or `dismissed`. |
| Administration | `GET /admin/users`, `PATCH /admin/users/:id`, `GET /admin/activity` | Search users by `search` and `role`, enable or disable accounts with `active`, and view management events. |

Uploads support PDFs, UTF-8 text and Markdown up to 10 MiB. PostgreSQL stores the default upload data. Personal Drive uploads stay private. Disconnecting Drive or removing its resource entry leaves the original file in the user's Drive. Course and university sharing require a teacher or administrator. Access to externally hosted links also depends on the host's own permissions.

Course progress is the number of completed course resources divided by the number currently shared with the course or university, rounded down as a percentage. A course with zero shared resources starts at 0%. Resource list and detail responses return `completed` as a boolean for eligible enrolled students and `null` otherwise. The progress endpoint returns `courseId`, `progress`, `completedResources` and `totalResources`. The completion endpoints also return `resourceId` and `completed`. Unenrollment clears that student's completion records for the course.

The study-tool preview routes return fixed sample responses with `isMock: true`. Their `disclaimer` tells clients that AI has yet to be integrated and that more relevant responses will follow. The API validates request inputs and resource access before returning a sample. A separate endpoint is planned for live AI.

## Provider configuration

The core API runs with PostgreSQL and a JWT secret. Configure the following for live provider operations.

| Provider | Environment variables | Behavior |
| --- | --- | --- |
| SMTP | `SMTP_URL`, `MAIL_FROM`, `PASSWORD_RESET_URL` | Notice email and password recovery use a persistent outbox with retries. Set the reset URL to the client page that reads the token and calls the reset endpoint. Production SMTP requires TLS. |
| Google Drive | `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `DRIVE_TOKEN_KEY`, `PUBLIC_API_URL` | Enable the Drive API and register `<PUBLIC_API_URL>/api/drive/callback` as the OAuth redirect. The `drive.file` scope covers app-managed files. Generate the stable encryption key with `node -p "require('node:crypto').randomBytes(32).toString('base64')"`. |
| Meetings | `MEETING_BASE_URL` | Set a Jitsi Meet deployment's HTTPS URL to generate unique room links. Meeting organizers can supply an existing HTTPS provider link instead. Video and direct link access follow the provider's own settings. |

Provider references for [Google OAuth](https://developers.google.com/identity/protocols/oauth2/web-server), [Google Drive uploads](https://developers.google.com/workspace/drive/api/guides/manage-uploads), [SMTP](https://nodemailer.com/smtp), and [Jitsi Meet](https://jitsi.github.io/handbook/docs/user-guide/user-guide-start-a-jitsi-meeting/).

For production, serve the API behind HTTPS, set `NODE_ENV=production`, configure the client origin with `CLIENT_URL`, and set `PUBLIC_API_URL` to the API's public HTTPS URL. Set `TRUST_PROXY` to the exact trusted proxy hop count when a reverse proxy is in use.

## Verification

Run `npm test` from `backend/` with PostgreSQL available. The suite covers fresh and existing-schema migrations, authorization, enrollment, course progress, downloads, notices, meeting access, fixed study previews, moderation and password reset.

The integration suite checks study previews with outbound requests blocked, mocks Google Drive responses, sends emails to local SMTP, and checks externally hosted meeting links at the API level. [Integration test](test/backend.integration.test.js) · [Database guide](../database/README.md)

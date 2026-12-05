import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { once } from "node:events";
import test from "node:test";
import pg from "pg";
import { SMTPServer } from "smtp-server";
import { createApp } from "../src/app.js";
import { readConfig } from "../src/config.js";
import { migrate } from "../src/db.js";
import { hashPassword } from "../src/security.js";
import { startEmailWorker } from "../src/services/email.js";

const connectionString = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL;
const dbRequired = connectionString ? false : "Configure DATABASE_URL or TEST_DATABASE_URL for the PostgreSQL integration suite.";
const request = globalThis.fetch;
const passphrase = "example-test-password";
const newPassphrase = "updated-test-password";

async function isolatedDatabase(t) {
  const owner = new pg.Pool({ connectionString });
  const schema = `test_${randomUUID().replaceAll("-", "")}`;
  await owner.query(`CREATE SCHEMA "${schema}"`);
  const options = new URL(connectionString);
  options.searchParams.set("options", `-c search_path=${schema}`);
  const pool = new pg.Pool({ connectionString: options.href });
  t.after(async () => {
    await pool.end();
    await owner.query(`DROP SCHEMA "${schema}" CASCADE`);
    await owner.end();
  });
  return pool;
}

test("configuration validates optional provider groups and HTTPS in production", () => {
  const env = {
    DATABASE_URL: "postgres://u:p@127.0.0.1/db",
    JWT_SECRET: "x".repeat(40)
  };
  assert.throws(() => readConfig({ ...env, SMTP_URL: "smtp://127.0.0.1:1025" }), /MAIL_FROM/);
  assert.throws(() => readConfig({ ...env, NODE_ENV: "production" }), /HTTPS/);
  assert.equal(readConfig({ ...env, REGISTRATION_DOMAINS: " example.edu, UNIVERSITY.edu " }).registrationDomains[1], "university.edu");
});

test("migrates an existing starter database and preserves records", { skip: dbRequired }, async (t) => {
  const pool = await isolatedDatabase(t);
  await pool.query(await readFile(new URL("../../database/schema.sql", import.meta.url), "utf8"));
  await pool.query("INSERT INTO users(full_name, email, password_hash, role) VALUES ('Legacy', 'legacy@example.edu', 'old-hash', 'teacher')");
  await Promise.all([migrate(pool), migrate(pool)]);
  const { rows: [user] } = await pool.query("SELECT full_name, active FROM users WHERE email = 'legacy@example.edu'");
  assert.deepEqual(user, { full_name: "Legacy", active: true });
  const { rows } = await pool.query("SELECT name FROM campusconnect_migrations ORDER BY name");
  assert.deepEqual(rows.map(({ name }) => name), ["000-starter", "001-backend.sql", "002-course-progress.sql"]);
});

test("CampusConnect API workflows on real PostgreSQL", { skip: dbRequired, timeout: 40_000 }, async (t) => {
  const pool = await isolatedDatabase(t);
  await migrate(pool);
  await pool.query(
    "INSERT INTO users (full_name, email, password_hash, role) VALUES ('Admin', 'admin@example.edu', $1, 'admin')",
    [await hashPassword(passphrase)]
  );

  const emails = [];
  const smtp = new SMTPServer({
    authOptional: true,
    disabledCommands: ["STARTTLS", "AUTH"],
    onData(stream, session, done) {
      let raw = "";
      stream.on("data", (chunk) => { raw += chunk.toString(); });
      stream.on("end", () => {
        emails.push({ to: session.envelope.rcptTo[0].address, raw });
        done();
      });
    }
  });
  smtp.listen(0, "127.0.0.1");
  await once(smtp.server, "listening");
  const config = readConfig({
    NODE_ENV: "test", DATABASE_URL: connectionString, JWT_SECRET: randomBytes(48).toString("hex"),
    SMTP_URL: `smtp://127.0.0.1:${smtp.server.address().port}`, MAIL_FROM: "campus@example.edu",
    PASSWORD_RESET_URL: "http://127.0.0.1/reset",
    MEETING_BASE_URL: "https://meet.example.edu/",
    GOOGLE_CLIENT_ID: "test-client", GOOGLE_CLIENT_SECRET: "test-secret",
    DRIVE_TOKEN_KEY: randomBytes(32).toString("base64")
  });

  const app = createApp({ pool, config });
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  const stopEmail = startEmailWorker(pool, config);
  t.after(async () => {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    await stopEmail();
    await new Promise((resolve) => smtp.close(resolve));
  });
  const origin = `http://127.0.0.1:${server.address().port}/api`;

  async function api(path, { status = 200, method = "GET", token, body } = {}) {
    const headers = token ? { Authorization: `Bearer ${token}` } : {};
    if (body && !(body instanceof FormData)) {
      headers["Content-Type"] = "application/json";
      body = JSON.stringify(body);
    }
    const result = await request(`${origin}${path}`, { method, headers, body, redirect: "manual" });
    const type = result.headers.get("content-type") ?? "";
    const data = type.includes("application/json") ? await result.json() : await result.text();
    assert.equal(result.status, status, `${method} ${path} returned ${JSON.stringify(data)}`);
    return { result, data };
  }

  const register = async (email, role = "student") => (await api("/auth/register", {
    method: "POST", status: 201, body: { email, role, fullName: email.split("@")[0], password: passphrase }
  })).data.data;
  const login = async (email, status = 200, password = passphrase) => (await api("/auth/login", {
    method: "POST", status, body: { email, password }
  })).data.data;

  async function waitForEmail(match) {
    const deadline = Date.now() + 8_000;
    while (Date.now() < deadline) {
      const message = emails.find(match);
      if (message) return message;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    assert.fail("Expected email was not delivered to local SMTP.");
  }

  let admin, student, outsider, teacher, course, pdf, notice, meeting;

  await t.test("health, input validation, registration, approval, login and profile", async () => {
    await api("/health");
    await api("/health/ready");
    await api("/resources", { status: 401 });
    await api("/auth/register", {
      method: "POST", status: 400, body: { email: "fake@example.edu", role: "admin", fullName: "Fake Admin", password: passphrase }
    });
    admin = await login("admin@example.edu");
    student = await register("Student@Example.edu");
    assert.equal(student.user.email, "student@example.edu");
    assert.equal(student.user.password_hash, undefined);
    outsider = await register("outsider@example.edu");
    const pending = await register("teacher@example.edu", "teacher");
    assert.equal(pending.approvalRequired, true);
    assert.equal(pending.token, undefined);
    await login("teacher@example.edu", 403);
    await api(`/admin/users/${pending.user.id}`, { method: "PATCH", status: 403, token: student.token, body: { active: true } });
    await api(`/admin/users/${pending.user.id}`, { method: "PATCH", token: admin.token, body: { active: true } });
    teacher = await login("teacher@example.edu");
    const changed = await api("/auth/me", { method: "PATCH", token: student.token, body: { department: "CSE" } });
    assert.equal(changed.data.data.department, "CSE");
    await api("/auth/me", { method: "PATCH", token: student.token, status: 400, body: { role: "admin" } });
    await api("/courses/9223372036854775808", { token: admin.token, status: 400 });
  });

  await t.test("course ownership, idempotent enrollments and scoped resource downloads", async () => {
    const created = await api("/courses", {
      method: "POST", token: teacher.token, status: 201, body: { courseCode: "cse 4104", courseTitle: "Software Engineering" }
    });
    course = created.data.data;
    assert.equal(course.courseCode, "CSE 4104");
    const patched = await api(`/courses/${course.id}`, { method: "PATCH", token: teacher.token, body: { courseTitle: "Software Engineering Lab" } });
    assert.equal(patched.data.data.courseTitle, "Software Engineering Lab");
    const enrollment = `/courses/${course.id}/enrollments/${student.user.id}`;
    await api(enrollment, { method: "PUT", token: teacher.token, status: 204 });
    await api(enrollment, { method: "PUT", token: teacher.token, status: 204 });
    const enrollments = await api(`/courses/${course.id}/enrollments`, { token: teacher.token });
    assert.equal(enrollments.data.data.length, 1);
    const emptyCourse = (await api(`/courses/${course.id}`, { token: student.token })).data.data;
    assert.equal(emptyCourse.teacherId, teacher.user.id);
    assert.equal(emptyCourse.progress, 0);
    await api(`/courses/${course.id}`, { token: outsider.token, status: 404 });

    const privateItem = await api("/resources", {
      method: "POST", token: student.token, status: 201, body: { title: "Private notes", fileUrl: "https://example.edu/notes" }
    });
    await api(`/resources/${privateItem.data.data.id}`, { token: admin.token, status: 404 });
    await api(`/resources/${privateItem.data.data.id}/download`, { token: student.token, status: 302 });
    await api("/resources", {
      method: "POST", token: student.token, status: 403, body: {
        title: "Unauthorized share", courseId: course.id, visibility: "course", fileUrl: "https://example.edu/notes"
      }
    });

    const document = await readFile(new URL("../../CSE4104-7F-T03_SRS.pdf", import.meta.url));
    const form = new FormData();
    form.append("title", "SRS lecture material");
    form.append("courseId", course.id);
    form.append("visibility", "course");
    form.append("file", new Blob([document], { type: "application/pdf" }), "srs.pdf");
    pdf = (await api("/resources/upload", { method: "POST", token: teacher.token, body: form, status: 201 })).data.data;
    const search = await api(`/resources?courseId=${course.id}&q=lecture`, { token: student.token });
    assert.equal(search.data.data[0].id, pdf.id);
    const file = await request(`${origin}/resources/${pdf.id}/download`, { headers: { Authorization: `Bearer ${student.token}` } });
    assert.equal(file.status, 200);
    assert.deepEqual(Buffer.from(await file.arrayBuffer()), document);
    await api(`/resources/${pdf.id}/download`, { token: outsider.token, status: 404 });
    await api(enrollment, { method: "DELETE", token: teacher.token, status: 204 });
    await api(`/resources/${pdf.id}`, { token: student.token, status: 404 });
    await api(enrollment, { method: "PUT", token: teacher.token, status: 204 });
  });

  await t.test("student course progress counts current shared resources and persists idempotent completion", async () => {
    const coursePath = `/courses/${course.id}`;
    const progressPath = `${coursePath}/progress`;
    const completionPath = (resourceId) => `${coursePath}/resources/${resourceId}/completion`;
    const mark = (resourceId, method = "PUT") => api(completionPath(resourceId), { method, token: student.token });
    const addLink = async (visibility) => (await api("/resources", {
      method: "POST", token: teacher.token, status: 201,
      body: { title: `${visibility} reference`, courseId: course.id, visibility, fileUrl: "https://example.edu/study" }
    })).data.data.id;
    const sharedId = await addLink("university");
    const privateId = await addLink("private");
    const progress = async (token = student.token) => (await api(progressPath, { token })).data.data;

    assert.deepEqual(await progress(), { courseId: course.id, progress: 0, completedResources: 0, totalResources: 2 });
    await api(progressPath, { token: outsider.token, status: 404 });
    await api(completionPath(sharedId), { method: "PUT", token: outsider.token, status: 404 });
    await api(completionPath(pdf.id), { method: "PUT", token: teacher.token, status: 403 });
    await api(completionPath(privateId), { method: "PUT", token: student.token, status: 404 });

    const results = await Promise.all([mark(pdf.id), mark(pdf.id)]);
    for (const { data } of results) {
      assert.deepEqual(data.data, {
        courseId: course.id, resourceId: pdf.id, completed: true, progress: 50, completedResources: 1, totalResources: 2
      });
    }
    const courses = (await api("/courses", { token: student.token })).data.data;
    assert.equal(courses.find(({ id }) => id === course.id).progress, 50);
    const resources = (await api(`/resources?courseId=${course.id}`, { token: student.token })).data.data;
    assert.equal(resources.find(({ id }) => id === pdf.id).completed, true);
    assert.equal(resources.find(({ id }) => id === sharedId).completed, false);
    assert.equal((await api(`/resources/${sharedId}`, { token: outsider.token })).data.data.completed, null);

    const otherEnrollment = `${coursePath}/enrollments/${outsider.user.id}`;
    await api(otherEnrollment, { method: "PUT", token: teacher.token, status: 204 });
    assert.equal((await progress(outsider.token)).progress, 0);
    await api(otherEnrollment, { method: "DELETE", token: teacher.token, status: 204 });

    assert.equal((await mark(sharedId)).data.data.progress, 100);
    assert.equal((await api(coursePath, { token: student.token })).data.data.progress, 100);
    const undone = (await mark(pdf.id, "DELETE")).data.data;
    assert.equal(undone.progress, 50);
    assert.equal(undone.completed, false);
    await api(`/resources/${sharedId}`, { method: "DELETE", token: teacher.token, status: 204 });
    assert.deepEqual(await progress(), { courseId: course.id, progress: 0, completedResources: 0, totalResources: 1 });

    await mark(pdf.id);
    const enrollment = `${coursePath}/enrollments/${student.user.id}`;
    await api(enrollment, { method: "DELETE", token: teacher.token, status: 204 });
    await api(progressPath, { token: student.token, status: 404 });
    await api(enrollment, { method: "PUT", token: teacher.token, status: 204 });
    assert.equal((await progress()).progress, 0);
  });

  await t.test("course notices, recipient email and notification read state", async () => {
    notice = (await api("/notices", {
      method: "POST", token: teacher.token, status: 201,
      body: { title: "Course update", body: "Review the new resources.", audience: "course", courseId: course.id, sendEmail: true }
    })).data.data;
    await api(`/notices/${notice.id}`, { token: outsider.token, status: 404 });
    await api(`/notices/${notice.id}`, { token: student.token });
    const received = await api("/notifications?unread=true", { token: student.token });
    const notification = received.data.data[0];
    assert.equal(notification.noticeId, notice.id);
    await api(`/notifications/${notification.id}/read`, { method: "PATCH", token: outsider.token, status: 404 });
    const read = await api(`/notifications/${notification.id}/read`, { method: "PATCH", token: student.token });
    assert.ok(read.data.data.readAt);
    assert.deepEqual((await api("/notifications?unread=true", { token: student.token })).data.data, []);
    const mail = await waitForEmail(({ raw }) => raw.includes("Subject: Course update"));
    assert.equal(mail.to, "student@example.edu");
  });

  await t.test("external meeting room generation, scoped joins and cancellation", async () => {
    meeting = (await api("/meetings", {
      method: "POST", token: teacher.token, status: 201,
      body: { title: "Software Engineering Lab", type: "online_class", courseId: course.id, scheduledAt: new Date(Date.now() + 300_000).toISOString() }
    })).data.data;
    assert.equal(meeting.meetingUrl, undefined);
    await api(`/meetings/${meeting.id}/join`, { method: "POST", token: outsider.token, status: 404 });
    const joined = await api(`/meetings/${meeting.id}/join`, { method: "POST", token: student.token });
    assert.match(joined.data.data.meetingUrl, /^https:\/\/meet\.example\.edu\/campusconnect-/);
    await api(`/meetings/${meeting.id}/join`, { method: "POST", token: student.token });
    assert.equal((await pool.query("SELECT 1 FROM meeting_participants WHERE meeting_id = $1", [meeting.id])).rowCount, 1);
    await api(`/meetings/${meeting.id}/status`, { method: "PATCH", token: teacher.token, body: { status: "cancelled" } });
    await api(`/meetings/${meeting.id}/join`, { method: "POST", token: student.token, status: 409 });
  });

  await t.test("study routes return fixed, labeled demo responses without a provider and protect history", async (subtest) => {
    subtest.mock.method(globalThis, "fetch", async () => assert.fail("Study previews must not call external services"));

    await api("/ai/chat", { method: "POST", token: outsider.token, status: 404, body: { question: "Show me this course.", courseId: course.id } });
    await api("/ai/summarize", { method: "POST", token: outsider.token, status: 404, body: { resourceId: pdf.id } });
    const chat = await api("/ai/chat", { method: "POST", token: student.token, body: { question: "What is this course about?", courseId: course.id } });
    const otherChat = await api("/ai/chat", { method: "POST", token: student.token, body: { question: "How do I review old notes?" } });
    assert.equal(chat.data.data.answer, otherChat.data.data.answer);
    assert.deepEqual(chat.data.data.references, []);
    const summary = await api("/ai/summarize", { method: "POST", token: student.token, body: { resourceId: pdf.id } });
    assert.match(summary.data.data.answer, /^Sample summary:/);
    const quiz = await api("/ai/quiz", { method: "POST", token: student.token, body: { resourceId: pdf.id, count: 2 } });
    const fullQuiz = await api("/ai/quiz", { method: "POST", token: student.token, body: { content: "Sample course material", count: 10 } });
    assert.equal(fullQuiz.data.data.questions.length, 10);
    assert.deepEqual(quiz.data.data.questions, fullQuiz.data.data.questions.slice(0, 2));
    for (const response of [chat, summary, quiz]) {
      assert.equal(response.data.data.isMock, true);
      assert.match(response.data.data.disclaimer, /AI has not been integrated yet/);
    }
    const history = await api("/ai/history", { token: student.token });
    assert.equal(history.data.data.length, 5);
    assert.ok(history.data.data.every(({ result }) => result.isMock));
    await api(`/ai/history/${summary.data.data.interactionId}`, { method: "DELETE", token: outsider.token, status: 404 });
    await api(`/ai/history/${summary.data.data.interactionId}`, { method: "DELETE", token: student.token, status: 204 });
  });

  await t.test("Google Drive OAuth state, encrypted account credentials and private files", async (subtest) => {
    const googleFile = Buffer.from("Drive test file");
    const googleCalls = [];
    subtest.mock.method(globalThis, "fetch", async (url, options) => {
      googleCalls.push([url, options]);
      if (url.startsWith("https://oauth2.googleapis.com/token")) {
        return Response.json({
          access_token: "test-google-access", refresh_token: "test-google-refresh",
          scope: "https://www.googleapis.com/auth/drive.file"
        });
      }
      if (url.includes("/about?")) return Response.json({ user: { emailAddress: "drive@example.edu", permissionId: "drive-1" } });
      if (url.includes("/upload/")) return Response.json({ id: "file-1" });
      if (url.includes("/files/file-1?")) return new Response(googleFile);
      assert.fail(`Unexpected Google request: ${url}`);
    });
    const connect = await api("/drive/connect", { method: "POST", token: student.token });
    const url = new URL(connect.data.data.authorizationUrl);
    assert.equal(url.searchParams.get("code_challenge_method"), "S256");
    const callback = `/drive/callback?code=test-code&state=${url.searchParams.get("state")}`;
    const account = await api(callback);
    assert.equal(account.data.data.email, "drive@example.edu");
    assert.ok(googleCalls[0][1].body.get("code_verifier"));
    await api(callback, { status: 400 });
    const { rows: [stored] } = await pool.query("SELECT refresh_token_encrypted FROM drive_accounts WHERE user_id = $1", [student.user.id]);
    assert.doesNotMatch(stored.refresh_token_encrypted, /test-google-refresh/);

    const form = new FormData();
    form.append("title", "Drive notes");
    form.append("storage", "drive");
    form.append("file", new Blob([googleFile], { type: "text/plain" }), "notes.txt");
    const item = (await api("/resources/upload", { method: "POST", token: student.token, status: 201, body: form })).data.data;
    assert.equal(item.storage, "drive");
    const downloaded = await api(`/resources/${item.id}/download`, { token: student.token });
    assert.equal(downloaded.data, googleFile.toString());
    await api(`/resources/${item.id}/download`, { token: admin.token, status: 404 });
    await api("/drive", { method: "DELETE", token: student.token, status: 204 });
    await api(`/resources/${item.id}/download`, { token: student.token, status: 409 });
  });

  await t.test("moderation, account deactivation and password resets revoke access", async () => {
    const report = await api(`/resources/${pdf.id}/reports`, {
      method: "POST", token: student.token, status: 201, body: { reason: "Check the author attribution." }
    });
    await api("/admin/reports", { token: student.token, status: 403 });
    const reviewed = await api(`/admin/reports/${report.data.data.id}`, {
      method: "PATCH", token: admin.token, body: { status: "resolved" }
    });
    assert.equal(reviewed.data.data.status, "resolved");
    const activity = await api("/admin/activity", { token: admin.token });
    assert.ok(activity.data.data.some(({ action }) => action === "resource.report.resolved"));

    await api("/auth/password/forgot", { method: "POST", status: 202, body: { email: "student@example.edu" } });
    const mail = await waitForEmail(({ raw }) => raw.includes("Subject: Reset your CampusConnect password"));
    const token = mail.raw.replace(/=\r?\n/g, "").match(/token(?:=3D|=)([A-Za-z0-9_-]{43})/)?.[1];
    assert.ok(token);
    const body = { token, password: newPassphrase };
    await api("/auth/password/reset", { method: "POST", status: 204, body });
    await api("/auth/password/reset", { method: "POST", status: 400, body });
    await api("/auth/me", { token: student.token, status: 401 });
    await login("student@example.edu", 401);
    const next = await login("student@example.edu", 200, newPassphrase);
    await api("/auth/logout", { method: "POST", status: 204, token: next.token });
    await api("/auth/me", { token: next.token, status: 401 });

    await api(`/admin/users/${outsider.user.id}`, { method: "PATCH", token: admin.token, body: { active: false } });
    await api("/auth/me", { token: outsider.token, status: 401 });
    await login("outsider@example.edu", 403);
  });
});

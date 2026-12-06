import { randomUUID } from "node:crypto";
import { Router } from "express";
import { z } from "zod";
import { transaction } from "../db.js";
import { found, httpsUrl, HttpError, id, page, send, sendPage, text, validate } from "../http.js";
import { actorParams, allowRoles, audit, courseScope, requireCourse } from "../security.js";

const schedule = z.object({
  title: text(200),
  courseId: id.nullish(),
  type: z.enum(["online_class", "general_meeting"]).default("general_meeting"),
  scheduledAt: z.iso.datetime({ offset: true }),
  endsAt: z.iso.datetime({ offset: true }).nullish(),
  meetingUrl: httpsUrl.optional()
}).strict().superRefine((input, ctx) => {
  if (input.type === "online_class" && !input.courseId) {
    ctx.addIssue({ code: "custom", path: ["courseId"], message: "Choose a course for the online class." });
  }
  if (Date.parse(input.scheduledAt) <= Date.now()) {
    ctx.addIssue({ code: "custom", path: ["scheduledAt"], message: "Choose a start time in the future." });
  }
  if (input.endsAt && Date.parse(input.endsAt) <= Date.parse(input.scheduledAt)) {
    ctx.addIssue({ code: "custom", path: ["endsAt"], message: "End time must be after the start time." });
  }
});

const meetingEnd = `COALESCE(m.ends_at, m.scheduled_at + interval '1 hour')`;
const meetingStatus = `(CASE WHEN m.status = 'scheduled' AND ${meetingEnd} <= now() THEN 'completed' ELSE m.status END)`;
const columns = `
  m.id, m.course_id AS "courseId", m.created_by AS "createdBy", m.title, m.type,
  ${meetingStatus} AS status, m.scheduled_at AS "scheduledAt", ${meetingEnd} AS "endsAt",
  m.created_at AS "createdAt"
`;
const meetingScope = `(m.course_id IS NULL OR ${courseScope("c")})`;

export function meetingRoutes(pool, config) {
  const router = Router();
  const manager = allowRoles("teacher", "admin");

  router.get("/", async (req, res) => {
    const options = validate(page.extend({
      courseId: id.optional(),
      status: z.enum(["scheduled", "completed", "cancelled"]).optional()
    }), req.query);
    const { rows } = await pool.query(`
      SELECT ${columns} FROM meetings m LEFT JOIN courses c ON c.id = m.course_id
      WHERE ${meetingScope} AND ($3::bigint IS NULL OR m.course_id = $3)
        AND ($4::text IS NULL OR $4 = ${meetingStatus})
      ORDER BY m.scheduled_at DESC, m.id DESC LIMIT $5 OFFSET $6
    `, [...actorParams(req.user), options.courseId, options.status, options.limit + 1, options.offset]);
    sendPage(res, rows, options);
  });

  router.post("/", manager, async (req, res) => {
    const input = validate(schedule, req.body);
    if (!input.meetingUrl && !config.MEETING_BASE_URL) {
      throw new HttpError(400, "Provide an HTTPS meeting link or configure the meeting provider.");
    }
    const url = input.meetingUrl ?? new URL(`campusconnect-${randomUUID()}`, `${config.MEETING_BASE_URL.replace(/\/+$/, "")}/`).href;
    const endsAt = input.endsAt ?? new Date(Date.parse(input.scheduledAt) + 60 * 60 * 1000);
    const meeting = await transaction(pool, async (db) => {
      if (input.courseId) await requireCourse(db, req.user, input.courseId, true);
      const { rows: [created] } = await db.query(`
        INSERT INTO meetings AS m (course_id, created_by, title, meeting_url, scheduled_at, ends_at, type)
        VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING ${columns}
      `, [input.courseId, req.user.id, input.title, url, input.scheduledAt, endsAt, input.type]);
      await audit(db, req.user.id, "meeting.created", created.id);
      return created;
    });
    send(res, meeting, 201);
  });

  router.get("/:id", async (req, res) => {
    const meetingId = validate(id, req.params.id);
    const { rows: [meeting] } = await pool.query(`
      SELECT ${columns} FROM meetings m LEFT JOIN courses c ON c.id = m.course_id
      WHERE m.id = $3 AND ${meetingScope}
    `, [...actorParams(req.user), meetingId]);
    send(res, found(meeting, "Meeting"));
  });

  router.post("/:id/join", async (req, res) => {
    const meetingId = validate(id, req.params.id);
    const joining = await transaction(pool, async (db) => {
      const { rows: [meeting] } = await db.query(`
        SELECT m.meeting_url, ${meetingStatus} AS status, m.created_by,
          m.scheduled_at <= now() + interval '15 minutes' AS open
        FROM meetings m LEFT JOIN courses c ON c.id = m.course_id
        WHERE m.id = $3 AND ${meetingScope} FOR SHARE OF m
      `, [...actorParams(req.user), meetingId]);
      found(meeting, "Meeting");
      if (meeting.status !== "scheduled") throw new HttpError(409, "This meeting is closed.");
      if (!meeting.open && meeting.created_by !== req.user.id && req.user.role !== "admin") {
        throw new HttpError(409, "This meeting opens 15 minutes before its start time.");
      }
      const safe = httpsUrl.safeParse(meeting.meeting_url);
      if (!safe.success) throw new HttpError(409, "This meeting has no valid joining link.");
      await db.query("INSERT INTO meeting_participants (meeting_id, user_id) VALUES ($1, $2) ON CONFLICT DO NOTHING", [meetingId, req.user.id]);
      return { meetingUrl: safe.data };
    });
    send(res, joining);
  });

  router.patch("/:id/status", manager, async (req, res) => {
    const meetingId = validate(id, req.params.id);
    const { status } = validate(z.object({ status: z.enum(["cancelled", "completed"]) }).strict(), req.body);
    const meeting = await transaction(pool, async (db) => {
      const { rows: [changed] } = await db.query(`
        UPDATE meetings AS m SET status = $4
        WHERE m.id = $3 AND ($2 = 'admin' OR m.created_by = $1) AND (m.status = $4 OR ${meetingStatus} = 'scheduled')
        RETURNING ${columns}
      `, [...actorParams(req.user), meetingId, status]);
      found(changed, "Open meeting");
      await audit(db, req.user.id, `meeting.${status}`, meetingId);
      return changed;
    });
    send(res, meeting);
  });

  return router;
}

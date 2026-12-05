import { Router } from "express";
import { z } from "zod";
import { transaction } from "../db.js";
import { found, HttpError, id, page, send, sendPage, text, validate } from "../http.js";
import { actorParams, allowRoles, audit, courseScope, requireCourse } from "../security.js";

const createNotice = z.object({
  title: text(200),
  body: text(10_000),
  audience: z.enum(["all", "students", "teachers", "course"]).default("all"),
  courseId: id.nullish(),
  sendEmail: z.boolean().default(false)
}).strict().refine((input) => (input.audience === "course") === Boolean(input.courseId), {
  path: ["courseId"], message: "Provide a course ID for the course audience only."
});

const noticeColumns = `
  n.id, n.created_by AS "createdBy", n.course_id AS "courseId", n.title, n.body,
  n.audience, n.created_at AS "createdAt"
`;
const audienceScope = (role) => `(
  n.audience = 'all' OR (n.audience = 'students' AND ${role} = 'student')
  OR (n.audience = 'teachers' AND ${role} = 'teacher')
)`;
const noticeScope = `(
  $2 = 'admin' OR n.created_by = $1 OR ${audienceScope("$2")}
  OR (n.audience = 'course' AND c.id IS NOT NULL AND ${courseScope("c")})
)`;

export function noticeRoutes(pool, config) {
  const router = Router();

  router.get("/", async (req, res) => {
    const options = validate(page, req.query);
    const { rows } = await pool.query(`
      SELECT ${noticeColumns} FROM notices n LEFT JOIN courses c ON c.id = n.course_id
      WHERE ${noticeScope} ORDER BY n.id DESC LIMIT $3 OFFSET $4
    `, [...actorParams(req.user), options.limit + 1, options.offset]);
    sendPage(res, rows, options);
  });

  router.post("/", allowRoles("teacher", "admin"), async (req, res) => {
    const input = validate(createNotice, req.body);
    if (input.sendEmail && !config.SMTP_URL) throw new HttpError(503, "Notice email delivery is unavailable.");
    const notice = await transaction(pool, async (db) => {
      if (input.courseId) await requireCourse(db, req.user, input.courseId, true);
      const { rows: [created] } = await db.query(`
        INSERT INTO notices AS n (created_by, course_id, title, body, audience)
        VALUES ($1, $2, $3, $4, $5) RETURNING ${noticeColumns}
      `, [req.user.id, input.courseId, input.title, input.body, input.audience]);
      await db.query(`
        WITH recipients AS (
          INSERT INTO notifications (user_id, notice_id)
          SELECT u.id, n.id FROM notices n
          LEFT JOIN courses c ON c.id = n.course_id
          JOIN users u ON u.active AND u.id <> n.created_by
          WHERE n.id = $1 AND (
            ${audienceScope("u.role")}
            OR (n.audience = 'course' AND (c.teacher_id = u.id OR EXISTS (
              SELECT 1 FROM course_enrollments e WHERE e.course_id = c.id AND e.student_id = u.id
            )))
          )
          RETURNING user_id, notice_id
        )
        INSERT INTO email_outbox (user_id, notice_id, subject, body)
        SELECT user_id, notice_id, $2, $3 FROM recipients WHERE $4
      `, [created.id, created.title, created.body, input.sendEmail]);
      await audit(db, req.user.id, "notice.published", created.id);
      return created;
    });
    send(res, notice, 201);
  });

  router.get("/:id", async (req, res) => {
    const noticeId = validate(id, req.params.id);
    const { rows: [notice] } = await pool.query(`
      SELECT ${noticeColumns} FROM notices n LEFT JOIN courses c ON c.id = n.course_id
      WHERE n.id = $3 AND ${noticeScope}
    `, [...actorParams(req.user), noticeId]);
    send(res, found(notice, "Notice"));
  });

  router.delete("/:id", allowRoles("teacher", "admin"), async (req, res) => {
    const noticeId = validate(id, req.params.id);
    await transaction(pool, async (db) => {
      const { rows: [deleted] } = await db.query(`
        DELETE FROM notices WHERE id = $3 AND ($2 = 'admin' OR created_by = $1) RETURNING id
      `, [...actorParams(req.user), noticeId]);
      found(deleted, "Notice");
      await audit(db, req.user.id, "notice.deleted", noticeId);
    });
    res.status(204).end();
  });
  return router;
}

export function notificationRoutes(pool) {
  const router = Router();

  router.get("/", async (req, res) => {
    const options = validate(page.extend({ unread: z.enum(["true", "false"]).optional() }), req.query);
    const { rows } = await pool.query(`
      SELECT f.id, f.read_at AS "readAt", n.id AS "noticeId", n.title, n.course_id AS "courseId",
        n.created_at AS "createdAt"
      FROM notifications f JOIN notices n ON n.id = f.notice_id LEFT JOIN courses c ON c.id = n.course_id
      WHERE f.user_id = $1 AND ${noticeScope} AND ($3::text IS DISTINCT FROM 'true' OR f.read_at IS NULL)
      ORDER BY f.id DESC LIMIT $4 OFFSET $5
    `, [...actorParams(req.user), options.unread, options.limit + 1, options.offset]);
    sendPage(res, rows, options);
  });

  router.patch("/:id/read", async (req, res) => {
    const notificationId = validate(id, req.params.id);
    const { rows: [notification] } = await pool.query(`
      UPDATE notifications f SET read_at = COALESCE(f.read_at, now())
      FROM notices n LEFT JOIN courses c ON c.id = n.course_id
      WHERE n.id = f.notice_id AND f.user_id = $1 AND f.id = $3 AND ${noticeScope}
      RETURNING f.id, f.read_at AS "readAt"
    `, [...actorParams(req.user), notificationId]);
    send(res, found(notification, "Notification"));
  });

  return router;
}

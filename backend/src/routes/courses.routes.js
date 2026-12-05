import { Router } from "express";
import { z } from "zod";
import { transaction } from "../db.js";
import { found, HttpError, id, page, requireFields, send, sendPage, text, validate } from "../http.js";
import { actorParams, allowRoles, audit, courseScope, requireCourse } from "../security.js";
import { courseProgressJoin, getCourseProgress, setResourceCompletion } from "../services/course-progress.js";

const fields = z.object({
  courseCode: text(30).transform((value) => value.toUpperCase()),
  courseTitle: text(180),
  teacherId: id.nullish()
}).strict();

const columns = `
  c.id, c.course_code AS "courseCode", c.course_title AS "courseTitle",
  c.teacher_id AS "teacherId", c.created_at AS "createdAt"
`;
const progressResourceParams = z.object({ id, resourceId: id });

async function assignedTeacher(db, actor, requestedId) {
  if (actor.role === "teacher") {
    if (requestedId != null && requestedId !== actor.id) {
      throw new HttpError(403, "Teachers can only assign themselves.");
    }
    return actor.id;
  }
  if (requestedId == null) return null;
  const { rowCount } = await db.query("SELECT 1 FROM users WHERE id = $1 AND role = 'teacher' AND active FOR SHARE", [requestedId]);
  if (!rowCount) throw new HttpError(400, "Select an active teacher.");
  return requestedId;
}

export function courseRoutes(pool) {
  const router = Router();
  const manager = allowRoles("teacher", "admin");
  const student = allowRoles("student");

  router.get("/", async (req, res) => {
    const options = validate(page, req.query);
    const { rows } = await pool.query(`
      SELECT ${columns}, u.full_name AS "teacherName", cp.progress
      FROM courses c LEFT JOIN users u ON u.id = c.teacher_id
      ${courseProgressJoin}
      WHERE ${courseScope("c")}
      ORDER BY c.id DESC LIMIT $3 OFFSET $4
    `, [...actorParams(req.user), options.limit + 1, options.offset]);
    sendPage(res, rows, options);
  });

  router.post("/", manager, async (req, res) => {
    const input = validate(fields, req.body);
    const course = await transaction(pool, async (db) => {
      const teacherId = await assignedTeacher(db, req.user, input.teacherId);
      const { rows: [created] } = await db.query(`
        INSERT INTO courses AS c (course_code, course_title, teacher_id) VALUES ($1, $2, $3)
        RETURNING ${columns}
      `, [input.courseCode, input.courseTitle, teacherId]);
      await audit(db, req.user.id, "course.created", created.id);
      return created;
    });
    send(res, course, 201);
  });

  router.get("/:id", async (req, res) => {
    const courseId = validate(id, req.params.id);
    const { rows: [course] } = await pool.query(`
      SELECT ${columns}, u.full_name AS "teacherName", cp.progress
      FROM courses c LEFT JOIN users u ON u.id = c.teacher_id
      ${courseProgressJoin}
      WHERE c.id = $3 AND ${courseScope("c")}
    `, [...actorParams(req.user), courseId]);
    send(res, found(course, "Course"));
  });

  router.get("/:id/progress", student, async (req, res) => {
    const courseId = validate(id, req.params.id);
    send(res, await getCourseProgress(pool, req.user, courseId));
  });

  router.put("/:id/resources/:resourceId/completion", student, async (req, res) => {
    const { id: courseId, resourceId } = validate(progressResourceParams, req.params);
    send(res, await setResourceCompletion(pool, req.user, courseId, resourceId, true));
  });

  router.delete("/:id/resources/:resourceId/completion", student, async (req, res) => {
    const { id: courseId, resourceId } = validate(progressResourceParams, req.params);
    send(res, await setResourceCompletion(pool, req.user, courseId, resourceId, false));
  });

  router.patch("/:id", manager, async (req, res) => {
    const courseId = validate(id, req.params.id);
    const input = validate(fields.partial().refine(requireFields, "Provide at least one course field."), req.body);
    if ("teacherId" in input && req.user.role !== "admin") {
      throw new HttpError(403, "Only administrators can reassign courses.");
    }
    const course = await transaction(pool, async (db) => {
      const teacherId = await assignedTeacher(db, req.user, input.teacherId);
      const { rows: [changed] } = await db.query(`
        UPDATE courses AS c SET
          course_code = COALESCE($4, course_code),
          course_title = COALESCE($5, course_title),
          teacher_id = CASE WHEN $6 THEN $7 ELSE teacher_id END
        WHERE c.id = $3 AND ($2 = 'admin' OR c.teacher_id = $1)
        RETURNING ${columns}
      `, [...actorParams(req.user), courseId, input.courseCode, input.courseTitle, "teacherId" in input, teacherId]);
      found(changed, "Course");
      await audit(db, req.user.id, "course.updated", courseId);
      return changed;
    });
    send(res, course);
  });

  router.delete("/:id", allowRoles("admin"), async (req, res) => {
    const courseId = validate(id, req.params.id);
    await transaction(pool, async (db) => {
      const { rows: [deleted] } = await db.query("DELETE FROM courses WHERE id = $1 RETURNING id", [courseId]);
      found(deleted, "Course");
      await audit(db, req.user.id, "course.deleted", courseId);
    });
    res.status(204).end();
  });

  router.get("/:id/enrollments", manager, async (req, res) => {
    const courseId = validate(id, req.params.id);
    const options = validate(page, req.query);
    await requireCourse(pool, req.user, courseId, true);
    const { rows } = await pool.query(`
      SELECT u.id AS "studentId", u.full_name AS "fullName", u.email, e.enrolled_at AS "enrolledAt"
      FROM course_enrollments e
      JOIN users u ON u.id = e.student_id
      JOIN courses c ON c.id = e.course_id
      WHERE c.id = $3 AND ($2 = 'admin' OR c.teacher_id = $1)
      ORDER BY e.student_id LIMIT $4 OFFSET $5
    `, [...actorParams(req.user), courseId, options.limit + 1, options.offset]);
    sendPage(res, rows, options);
  });

  router.put("/:id/enrollments/:studentId", manager, async (req, res) => {
    const { id: courseId, studentId } = validate(z.object({ id, studentId: id }), req.params);
    await transaction(pool, async (db) => {
      const { rowCount: eligible } = await db.query(
        "SELECT 1 FROM users WHERE id = $1 AND role = 'student' AND active FOR SHARE", [studentId]
      );
      await requireCourse(db, req.user, courseId, true);
      if (!eligible) throw new HttpError(404, "Active student not found.");
      const { rowCount } = await db.query(`
        INSERT INTO course_enrollments (course_id, student_id) VALUES ($1, $2)
        ON CONFLICT DO NOTHING
      `, [courseId, studentId]);
      if (rowCount) await audit(db, req.user.id, "enrollment.created", courseId);
    });
    res.status(204).end();
  });

  router.delete("/:id/enrollments/:studentId", manager, async (req, res) => {
    const { id: courseId, studentId } = validate(z.object({ id, studentId: id }), req.params);
    await transaction(pool, async (db) => {
      await requireCourse(db, req.user, courseId, true);
      const { rowCount } = await db.query(`
        DELETE FROM course_enrollments WHERE course_id = $1 AND student_id = $2
      `, [courseId, studentId]);
      if (rowCount) await audit(db, req.user.id, "enrollment.deleted", courseId);
    });
    res.status(204).end();
  });

  return router;
}

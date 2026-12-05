import { transaction } from "../db.js";
import { found } from "../http.js";
import { actorParams } from "../security.js";

const countsTowardsProgress = "r.visibility IN ('course', 'university')";

export const courseProgressJoin = `
  LEFT JOIN LATERAL (
    SELECT count(r.id)::int AS "totalResources",
      count(crc.resource_id)::int AS "completedResources",
      COALESCE(100 * count(crc.resource_id) / NULLIF(count(r.id), 0), 0)::int AS progress
    FROM course_enrollments ce
    LEFT JOIN resources r ON r.course_id = ce.course_id AND ${countsTowardsProgress}
    LEFT JOIN course_resource_completions crc
      ON crc.course_id = ce.course_id AND crc.student_id = ce.student_id AND crc.resource_id = r.id
    WHERE ce.course_id = c.id AND ce.student_id = $1 AND $2 = 'student'
    GROUP BY ce.course_id
  ) cp ON true
`;

export const resourceCompletionColumn = `
  CASE WHEN $2 = 'student' AND ${countsTowardsProgress} AND EXISTS (
    SELECT 1 FROM course_enrollments ce WHERE ce.course_id = r.course_id AND ce.student_id = $1
  ) THEN EXISTS (
    SELECT 1 FROM course_resource_completions crc
    WHERE crc.course_id = r.course_id AND crc.student_id = $1 AND crc.resource_id = r.id
  ) END AS completed
`;

export async function getCourseProgress(db, student, courseId) {
  const { rows: [progress] } = await db.query(`
    SELECT c.id AS "courseId", cp.progress, cp."completedResources", cp."totalResources"
    FROM courses c ${courseProgressJoin}
    WHERE c.id = $3 AND cp.progress IS NOT NULL
  `, [...actorParams(student), courseId]);
  return found(progress, "Course enrollment");
}

export function setResourceCompletion(pool, student, courseId, resourceId, completed) {
  return transaction(pool, async (db) => {
    const { rows: [course] } = await db.query("SELECT id FROM courses WHERE id = $1 FOR KEY SHARE", [courseId]);
    found(course, "Course enrollment");
    const { rows: [enrollment] } = await db.query(`
      SELECT 1 FROM course_enrollments WHERE course_id = $1 AND student_id = $2 FOR UPDATE
    `, [courseId, student.id]);
    found(enrollment, "Course enrollment");
    const { rows: [resource] } = await db.query(`
      SELECT r.id FROM resources r
      WHERE r.course_id = $1 AND r.id = $2 AND ${countsTowardsProgress}
      FOR SHARE
    `, [courseId, resourceId]);
    found(resource, "Trackable course resource");

    const params = [courseId, student.id, resourceId];
    if (completed) {
      await db.query(`
        INSERT INTO course_resource_completions (course_id, student_id, resource_id)
        VALUES ($1, $2, $3) ON CONFLICT DO NOTHING
      `, params);
    } else {
      await db.query(`
        DELETE FROM course_resource_completions WHERE course_id = $1 AND student_id = $2 AND resource_id = $3
      `, params);
    }
    return { ...await getCourseProgress(db, student, courseId), resourceId, completed };
  });
}

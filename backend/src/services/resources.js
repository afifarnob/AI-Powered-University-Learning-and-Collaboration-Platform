import { basename } from "node:path";
import { found, HttpError } from "../http.js";
import { actorParams, courseScope, requireCourse } from "../security.js";
import { resourceCompletionColumn } from "./course-progress.js";
import { downloadFromDrive } from "./drive.js";

export const resourceColumns = `
  r.id, r.course_id AS "courseId", r.uploaded_by AS "uploadedBy", r.title, r.description,
  r.file_url AS "fileUrl", r.file_type AS "type", r.visibility, r.created_at AS "createdAt",
  r.original_filename AS "filename", r.mime_type AS "mimeType",
  CASE WHEN r.drive_file_id IS NOT NULL THEN 'drive'
    WHEN r.original_filename IS NOT NULL THEN 'database' ELSE 'link' END AS storage
`;

export const resourceScope = `(
  r.uploaded_by = $1 OR r.visibility = 'university'
  OR (r.visibility = 'course' AND c.id IS NOT NULL AND ${courseScope("c")})
)`;

export const resourceJoin = "FROM resources r LEFT JOIN courses c ON c.id = r.course_id";

export async function getResource(db, actor, resourceId) {
  const { rows: [resource] } = await db.query(`
    SELECT ${resourceColumns}, c.course_code AS "courseCode", r.drive_file_id, r.drive_permission_id,
      ${resourceCompletionColumn}
    ${resourceJoin}
    WHERE r.id = $3 AND ${resourceScope}
  `, [...actorParams(actor), resourceId]);
  return found(resource, "Resource");
}

export function publicResource(resource) {
  const { drive_file_id, drive_permission_id, ...data } = resource;
  return data;
}

export async function checkSharing(db, actor, visibility, courseId, storage) {
  if (visibility === "course" && !courseId) throw new HttpError(400, "Course visibility requires a course.");
  if (storage === "drive" && visibility !== "private") throw new HttpError(400, "Personal Drive files must use private visibility.");
  if (actor.role === "student" && visibility !== "private") {
    throw new HttpError(403, "Only teachers and administrators can share resources.");
  }
  if (courseId) await requireCourse(db, actor, courseId, visibility !== "private");
}

export function readUpload(file) {
  if (!file?.size) throw new HttpError(400, "A file is required.");
  const name = basename(file.originalname.replaceAll("\\", "/")).replace(/[\p{C}]/gu, "").trim();
  if (!name || name.length > 200) throw new HttpError(400, "Use a file name between 1 and 200 characters.");
  const extension = name.split(".").at(-1).toLowerCase();
  if (extension === "pdf" && file.buffer.subarray(0, 5).toString("ascii") === "%PDF-") {
    return { name, mime: "application/pdf", type: "PDF", data: file.buffer };
  }
  if (extension === "txt" || extension === "md") {
    const content = file.buffer.toString("utf8");
    if (!content.includes("\u0000") && Buffer.from(content, "utf8").equals(file.buffer)) {
      return { name, mime: "text/plain", type: "NOTE", data: file.buffer };
    }
  }
  throw new HttpError(415, "Upload a PDF, UTF-8 text file, or Markdown file.");
}

export async function getResourceBytes(pool, config, resource) {
  if (resource.storage === "drive") return downloadFromDrive(pool, config, resource);
  if (resource.storage !== "database") throw new HttpError(422, "This resource has a link and no stored file.");
  const { rows: [file] } = await pool.query("SELECT data FROM resource_files WHERE resource_id = $1", [resource.id]);
  return found(file, "File").data;
}

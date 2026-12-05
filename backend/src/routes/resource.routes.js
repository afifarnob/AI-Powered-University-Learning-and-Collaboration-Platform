import { Router } from "express";
import multer from "multer";
import { rateLimit } from "express-rate-limit";
import { z } from "zod";
import { transaction } from "../db.js";
import { found, httpsUrl, HttpError, id, page, requireFields, send, sendPage, text, validate } from "../http.js";
import { actorParams, audit, requireCourse } from "../security.js";
import { resourceCompletionColumn } from "../services/course-progress.js";
import { discardDriveUpload, maxFileSize, uploadToDrive } from "../services/drive.js";
import {
  checkSharing, getResource, getResourceBytes, publicResource, readUpload, resourceColumns, resourceJoin, resourceScope
} from "../services/resources.js";

const types = z.enum(["URL", "PDF", "NOTE", "DOCUMENT"]);
const visibility = z.enum(["private", "course", "university"]);
const resource = z.object({
  title: text(200),
  description: text(3000).nullish(),
  courseId: id.nullish(),
  visibility: visibility.default("private")
}).strict();
const link = resource.extend({ fileUrl: httpsUrl, type: types.default("URL") });
const uploadInput = resource.extend({ storage: z.enum(["database", "drive"]).default("database") });
const edit = z.object({
  title: text(200).optional(),
  description: text(3000).nullish(),
  visibility: visibility.optional()
}).strict().refine(requireFields, "Provide at least one resource field.");
const search = page.extend({
  courseId: id.optional(),
  type: types.optional(),
  q: text(200).optional()
});

const parseUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: maxFileSize, files: 1, fields: 5, parts: 7, fieldSize: 8192 }
}).single("file");

const writeLimit = rateLimit({
  windowMs: 60_000, limit: 30, standardHeaders: "draft-8", legacyHeaders: false,
  message: { success: false, message: "Too many uploads. Try again later." }
});

async function saveResource(pool, actor, input, type, file, cloud) {
  return transaction(pool, async (db) => {
    await checkSharing(db, actor, input.visibility, input.courseId, input.storage);
    const { rows: [created] } = await db.query(`
      INSERT INTO resources AS r (
        course_id, uploaded_by, title, description, file_url, file_type, visibility,
        original_filename, mime_type, drive_file_id, drive_permission_id
      )
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
      RETURNING ${resourceColumns}
    `, [
      input.courseId, actor.id, input.title, input.description, input.fileUrl, type, input.visibility,
      file?.name, file?.mime, cloud?.id, cloud?.permissionId
    ]);
    if (file && !cloud) {
      await db.query("INSERT INTO resource_files (resource_id, data) VALUES ($1, $2)", [created.id, file.data]);
    }
    if (input.visibility !== "private") await audit(db, actor.id, "resource.shared", created.id);
    return created;
  });
}

export function resourceRoutes(pool, config) {
  const router = Router();

  router.get("/", async (req, res) => {
    const options = validate(search, req.query);
    if (options.courseId) await requireCourse(pool, req.user, options.courseId);
    const { rows } = await pool.query(`
      SELECT ${resourceColumns}, c.course_code AS "courseCode", ${resourceCompletionColumn}
      ${resourceJoin}
      WHERE ${resourceScope} AND ($3::bigint IS NULL OR r.course_id = $3)
        AND ($4::text IS NULL OR upper(r.file_type) = $4)
        AND ($5::text IS NULL OR
          strpos(lower(concat_ws(' ', r.title, r.description, c.course_code, c.course_title)), lower($5)) > 0
          OR to_tsvector('simple', concat_ws(' ', r.title, r.description, c.course_code, c.course_title))
             @@ plainto_tsquery('simple', $5))
      ORDER BY r.id DESC LIMIT $6 OFFSET $7
    `, [...actorParams(req.user), options.courseId, options.type, options.q, options.limit + 1, options.offset]);
    sendPage(res, rows, options);
  });

  router.post("/", writeLimit, async (req, res) => {
    const input = validate(link, req.body);
    send(res, await saveResource(pool, req.user, input, input.type), 201);
  });

  router.post("/upload", writeLimit, parseUpload, async (req, res) => {
    const input = validate(uploadInput, req.body);
    const file = readUpload(req.file);
    let cloud;
    if (input.storage === "drive") {
      await checkSharing(pool, req.user, input.visibility, input.courseId, input.storage);
      cloud = await uploadToDrive(pool, config, req.user.id, file);
    }
    let created;
    try {
      created = await saveResource(pool, req.user, input, file.type, file, cloud);
    } catch (error) {
      if (cloud) {
        try {
          const { rowCount } = await pool.query("SELECT 1 FROM resources WHERE drive_file_id = $1", [cloud.id]);
          if (!rowCount) await discardDriveUpload(cloud);
        } catch {
          console.error("Could not clean up an incomplete Google Drive upload.");
        }
      }
      throw error;
    }
    send(res, created, 201);
  });

  router.get("/:id", async (req, res) => {
    const item = await getResource(pool, req.user, validate(id, req.params.id));
    send(res, publicResource(item));
  });

  router.get("/:id/download", async (req, res) => {
    const item = await getResource(pool, req.user, validate(id, req.params.id));
    if (item.storage === "link") {
      const safe = httpsUrl.safeParse(item.fileUrl);
      if (!safe.success) throw new HttpError(422, "This resource does not have a valid HTTPS link.");
      return res.redirect(302, safe.data);
    }
    const data = await getResourceBytes(pool, config, item);
    res.attachment(item.filename).type(item.mimeType).send(data);
  });

  router.patch("/:id", async (req, res) => {
    const resourceId = validate(id, req.params.id);
    const input = validate(edit, req.body);
    const changed = await transaction(pool, async (db) => {
      const before = await getResource(db, req.user, resourceId);
      if (before.uploadedBy !== req.user.id) throw new HttpError(404, "Resource not found.");
      if (input.visibility) await checkSharing(db, req.user, input.visibility, before.courseId, before.storage);
      const { rows: [result] } = await db.query(`
        UPDATE resources AS r SET title = COALESCE($3, title),
          description = CASE WHEN $4 THEN $5 ELSE description END,
          visibility = COALESCE($6, visibility)
        WHERE id = $1 AND uploaded_by = $2
        RETURNING ${resourceColumns}
      `, [resourceId, req.user.id, input.title, "description" in input, input.description, input.visibility]);
      return found(result, "Resource");
    });
    send(res, changed);
  });

  router.delete("/:id", async (req, res) => {
    const resourceId = validate(id, req.params.id);
    await transaction(pool, async (db) => {
      const { rows: [deleted] } = await db.query(`
        DELETE FROM resources
        WHERE id = $3 AND (uploaded_by = $1 OR ($2 = 'admin' AND visibility <> 'private'))
        RETURNING id, visibility
      `, [...actorParams(req.user), resourceId]);
      found(deleted, "Resource");
      if (deleted.visibility !== "private") await audit(db, req.user.id, "resource.deleted", resourceId);
    });
    res.status(204).end();
  });

  router.post("/:id/reports", async (req, res) => {
    const resourceId = validate(id, req.params.id);
    const { reason } = validate(z.object({ reason: text(1000) }).strict(), req.body);
    const { rows: [report] } = await pool.query(`
      INSERT INTO resource_reports (resource_id, reported_by, reason)
      SELECT r.id, $1, $4 ${resourceJoin}
      WHERE r.id = $3 AND r.visibility <> 'private' AND ${resourceScope}
      RETURNING id, status
    `, [...actorParams(req.user), resourceId, reason]);
    send(res, found(report, "Reportable resource"), 201);
  });

  return router;
}

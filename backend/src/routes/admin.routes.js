import { Router } from "express";
import { z } from "zod";
import { transaction } from "../db.js";
import { found, HttpError, id, page, send, sendPage, text, validate } from "../http.js";
import { allowRoles, audit, userColumns } from "../security.js";

const accountSearch = page.extend({
  search: text(150).optional(),
  role: z.enum(["student", "teacher", "admin"]).optional()
});

const reportStatus = z.enum(["pending", "resolved", "dismissed"]);
const reportColumns = `
  id, resource_id AS "resourceId", reported_by AS "reportedBy", reason, status,
  reviewed_by AS "reviewedBy", reviewed_at AS "reviewedAt", created_at AS "createdAt"
`;

export function adminRoutes(pool) {
  const router = Router();
  router.use(allowRoles("admin"));

  router.get("/users", async (req, res) => {
    const options = validate(accountSearch, req.query);
    const { rows } = await pool.query(`
      SELECT ${userColumns} FROM users
      WHERE ($1::text IS NULL OR strpos(lower(full_name || ' ' || email), lower($1)) > 0)
        AND ($2::text IS NULL OR role = $2)
      ORDER BY id DESC LIMIT $3 OFFSET $4
    `, [options.search, options.role, options.limit + 1, options.offset]);
    sendPage(res, rows, options);
  });

  router.patch("/users/:id", async (req, res) => {
    const userId = validate(id, req.params.id);
    const { active } = validate(z.object({ active: z.boolean() }).strict(), req.body);
    const user = await transaction(pool, async (db) => {
      const { rows: [account] } = await db.query("SELECT role FROM users WHERE id = $1 FOR UPDATE", [userId]);
      found(account, "User");
      if (account.role === "admin") throw new HttpError(403, "Administrator accounts are managed from the server.");

      const { rows: [changed] } = await db.query(`
        UPDATE users SET active = $2 WHERE id = $1 RETURNING ${userColumns}
      `, [userId, active]);
      if (!active) {
        await db.query("DELETE FROM sessions WHERE user_id = $1", [userId]);
        await db.query("DELETE FROM password_resets WHERE user_id = $1", [userId]);
      }
      await audit(db, req.user.id, active ? "user.enabled" : "user.disabled", userId);
      return changed;
    });
    send(res, user);
  });

  router.get("/activity", async (req, res) => {
    const options = validate(page, req.query);
    const { rows } = await pool.query(`
      SELECT id, actor_id AS "actorId", action, target_id AS "targetId", created_at AS "createdAt"
      FROM audit_events ORDER BY id DESC LIMIT $1 OFFSET $2
    `, [options.limit + 1, options.offset]);
    sendPage(res, rows, options);
  });

  router.get("/reports", async (req, res) => {
    const options = validate(page.extend({ status: reportStatus.optional() }), req.query);
    const { rows } = await pool.query(`
      SELECT ${reportColumns} FROM resource_reports WHERE ($1::text IS NULL OR status = $1)
      ORDER BY id DESC LIMIT $2 OFFSET $3
    `, [options.status, options.limit + 1, options.offset]);
    sendPage(res, rows, options);
  });

  router.patch("/reports/:id", async (req, res) => {
    const reportId = validate(id, req.params.id);
    const { status } = validate(z.object({ status: z.enum(["resolved", "dismissed"]) }).strict(), req.body);
    const report = await transaction(pool, async (db) => {
      const { rows: [changed] } = await db.query(`
        UPDATE resource_reports SET status = $2, reviewed_by = $3, reviewed_at = now()
        WHERE id = $1 AND status = 'pending' RETURNING ${reportColumns}
      `, [reportId, status, req.user.id]);
      if (!changed) {
        const { rows: [existing] } = await db.query("SELECT id FROM resource_reports WHERE id = $1", [reportId]);
        found(existing, "Report");
        throw new HttpError(409, "This report has already been reviewed.");
      }
      await audit(db, req.user.id, `resource.report.${status}`, reportId);
      return changed;
    });
    send(res, report);
  });

  return router;
}

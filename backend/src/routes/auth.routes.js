import { Router } from "express";
import { rateLimit } from "express-rate-limit";
import { z } from "zod";
import { transaction } from "../db.js";
import { email, found, httpsUrl, HttpError, password, requireFields, send, text, validate } from "../http.js";
import { createSession, digest, hashPassword, opaqueToken, seal, secretKey, userColumns, verifyPassword } from "../security.js";

const registration = z.object({
  fullName: text(150),
  email,
  password,
  role: z.enum(["student", "teacher"]).default("student"),
  department: text(120).optional()
}).strict();

const credentials = z.object({ email, password: z.string().min(1).max(128) }).strict();
const profile = z.object({
  fullName: text(150).optional(),
  department: text(120).nullish(),
  profileImage: httpsUrl.nullish()
}).strict().refine(requireFields, "Provide at least one profile field.");
const reset = z.object({ token: z.string().regex(/^[A-Za-z0-9_-]{43}$/), password }).strict();

export function authRoutes(pool, config, auth) {
  const router = Router();
  const attempts = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 30,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    message: { success: false, message: "Too many account requests. Try again later." }
  });

  router.post("/register", attempts, async (req, res) => {
    const input = validate(registration, req.body);
    if (config.registrationDomains.length && !config.registrationDomains.includes(input.email.split("@")[1])) {
      throw new HttpError(403, "Registration requires an allowed university email domain.");
    }
    const hash = await hashPassword(input.password);
    const result = await transaction(pool, async (db) => {
      const { rows: [user] } = await db.query(`
        INSERT INTO users (full_name, email, password_hash, role, department, active)
        VALUES ($1, $2, $3, $4, $5, $6) RETURNING ${userColumns}
      `, [input.fullName, input.email, hash, input.role, input.department ?? null, input.role === "student"]);
      if (!user.active) return { user, approvalRequired: true };
      return { user, ...await createSession(db, config, user.id) };
    });
    send(res, result, 201);
  });

  router.post("/login", attempts, async (req, res) => {
    const input = validate(credentials, req.body);
    const { rows: [login] } = await pool.query(`
      SELECT id, password_hash FROM users WHERE lower(email) = $1
    `, [input.email]);
    const valid = await verifyPassword(input.password, login?.password_hash);
    if (!login || !valid) throw new HttpError(401, "Email or password is incorrect.");

    const result = await transaction(pool, async (db) => {
      const { rows: [user] } = await db.query(`
        SELECT ${userColumns}
        FROM users WHERE id = $1 AND password_hash = $2 FOR UPDATE
      `, [login.id, login.password_hash]);
      if (!user) throw new HttpError(401, "Email or password is incorrect.");
      if (!user.active) throw new HttpError(403, "This account requires administrator approval or has been disabled.");

      await db.query("DELETE FROM sessions WHERE user_id = $1 AND expires_at <= now()", [user.id]);
      return { user, ...await createSession(db, config, user.id) };
    });
    send(res, result);
  });

  router.post("/logout", auth, async (req, res) => {
    await pool.query("DELETE FROM sessions WHERE id = $1", [req.user.sessionId]);
    res.status(204).end();
  });

  router.get("/me", auth, async (req, res) => {
    const { rows: [user] } = await pool.query(`SELECT ${userColumns} FROM users WHERE id = $1`, [req.user.id]);
    send(res, found(user, "User"));
  });

  router.patch("/me", auth, async (req, res) => {
    const input = validate(profile, req.body);
    const { rows: [user] } = await pool.query(`
      UPDATE users SET
        full_name = COALESCE($2, full_name),
        department = CASE WHEN $3 THEN $4 ELSE department END,
        profile_image = CASE WHEN $5 THEN $6 ELSE profile_image END
      WHERE id = $1 RETURNING ${userColumns}
    `, [req.user.id, input.fullName, "department" in input, input.department, "profileImage" in input, input.profileImage]);
    send(res, found(user, "User"));
  });

  router.post("/password/forgot", attempts, async (req, res) => {
    const input = validate(z.object({ email }).strict(), req.body);
    if (!config.SMTP_URL || !config.PASSWORD_RESET_URL) throw new HttpError(503, "Password recovery is unavailable.");

    await transaction(pool, async (db) => {
      const { rows: [user] } = await db.query("SELECT id FROM users WHERE lower(email) = $1 AND active FOR UPDATE", [input.email]);
      if (!user) return;
      const token = opaqueToken();
      const hash = digest(token);
      const link = new URL(config.PASSWORD_RESET_URL);
      link.searchParams.set("token", token);
      const body = seal(secretKey(config.JWT_SECRET, "password-reset-email"), link.href, hash);

      await db.query("DELETE FROM password_resets WHERE user_id = $1", [user.id]);
      await db.query(`
        INSERT INTO password_resets (token_hash, user_id, expires_at) VALUES ($1, $2, now() + interval '30 minutes')
      `, [hash, user.id]);
      await db.query(`
        INSERT INTO email_outbox (user_id, reset_token_hash, subject, body)
        VALUES ($1, $2, 'Reset your CampusConnect password', $3)
      `, [user.id, hash, body]);
    });

    send(res, { message: "If the account is eligible, a password reset link will be sent." }, 202);
  });

  router.post("/password/reset", attempts, async (req, res) => {
    const input = validate(reset, req.body);
    const tokenHash = digest(input.token);
    const { rows: [request] } = await pool.query(`
      SELECT user_id FROM password_resets WHERE token_hash = $1 AND expires_at > now()
    `, [tokenHash]);
    if (!request) throw new HttpError(400, "Password reset link is invalid or expired.");
    const hash = await hashPassword(input.password);

    await transaction(pool, async (db) => {
      const userId = request.user_id;
      const { rowCount: active } = await db.query("SELECT 1 FROM users WHERE id = $1 AND active FOR UPDATE", [userId]);
      const { rowCount: consumed } = await db.query(`
        DELETE FROM password_resets WHERE token_hash = $1 AND expires_at > now()
      `, [tokenHash]);
      if (!active || !consumed) throw new HttpError(400, "Password reset link is invalid or expired.");
      await db.query("UPDATE users SET password_hash = $1 WHERE id = $2", [hash, userId]);
      await db.query("DELETE FROM sessions WHERE user_id = $1", [userId]);
    });
    res.status(204).end();
  });

  return router;
}

import { createCipheriv, createDecipheriv, createHash, randomBytes, randomUUID, scrypt, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import jwt from "jsonwebtoken";
import { HttpError } from "./http.js";

const derive = promisify(scrypt);
const sessionSeconds = 12 * 60 * 60;
const issuer = "campusconnect";
const audience = "campusconnect-api";
const dummyHash = `${"0".repeat(32)}:${"0".repeat(128)}`;

export async function hashPassword(password) {
  const salt = randomBytes(16).toString("hex");
  const hash = await derive(password, salt, 64);
  return `${salt}:${hash.toString("hex")}`;
}

export async function verifyPassword(password, stored = dummyHash) {
  const [salt, encoded] = stored.split(":");
  const validHash = /^[0-9a-f]{32}$/.test(salt) && /^[0-9a-f]{128}$/.test(encoded);
  const actual = await derive(password, validHash ? salt : "invalid-stored-hash", 64);
  return validHash && timingSafeEqual(actual, Buffer.from(encoded, "hex"));
}

export const digest = (value) => createHash("sha256").update(value).digest("hex");
export const opaqueToken = () => randomBytes(32).toString("base64url");
export const secretKey = (secret, purpose) => createHash("sha256").update(purpose).update("\0").update(secret).digest();

export function seal(key, value, context) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(Buffer.from(context));
  return Buffer.concat([iv, cipher.update(value, "utf8"), cipher.final(), cipher.getAuthTag()]).toString("base64");
}

export function unseal(key, value, context) {
  const raw = Buffer.from(value, "base64");
  const decipher = createDecipheriv("aes-256-gcm", key, raw.subarray(0, 12));
  decipher.setAAD(Buffer.from(context));
  decipher.setAuthTag(raw.subarray(-16));
  return Buffer.concat([decipher.update(raw.subarray(12, -16)), decipher.final()]).toString("utf8");
}

export const userColumns = `
  id, full_name AS "fullName", email, role, department, profile_image AS "profileImage",
  active, created_at AS "createdAt"
`;

export async function createSession(db, config, userId) {
  const sessionId = randomUUID();
  const expiresAt = new Date(Date.now() + sessionSeconds * 1000);
  await db.query("INSERT INTO sessions (id, user_id, expires_at) VALUES ($1, $2, $3)", [sessionId, userId, expiresAt]);
  const token = jwt.sign({}, config.JWT_SECRET, {
    algorithm: "HS256", issuer, audience, subject: userId, jwtid: sessionId, expiresIn: sessionSeconds
  });
  return { token, expiresAt };
}

export function authenticate(db, config) {
  return async (req, _res, next) => {
    const token = req.get("authorization")?.match(/^Bearer ([^ ]+)$/i)?.[1];
    if (!token) throw new HttpError(401, "Sign in to continue.");

    let claims;
    try {
      claims = jwt.verify(token, config.JWT_SECRET, { algorithms: ["HS256"], issuer, audience });
    } catch {
      throw new HttpError(401, "Session is invalid or expired.");
    }

    const { rows: [user] } = await db.query(`
      SELECT u.id, u.role
      FROM sessions s
      JOIN users u ON u.id = s.user_id
      WHERE s.id = $1 AND s.user_id = $2 AND s.expires_at > now() AND u.active
    `, [claims.jti, claims.sub]);
    if (!user) throw new HttpError(401, "Session is invalid or expired.");

    req.user = { ...user, sessionId: claims.jti };
    next();
  };
}

export function allowRoles(...roles) {
  return (req, _res, next) => {
    if (!roles.includes(req.user.role)) throw new HttpError(403, "You do not have permission for this action.");
    next();
  };
}

export const actorParams = (user) => [user.id, user.role];

export function courseScope(alias) {
  return `(
    $2 = 'admin' OR ${alias}.teacher_id = $1
    OR EXISTS (
      SELECT 1 FROM course_enrollments ce WHERE ce.course_id = ${alias}.id AND ce.student_id = $1
    )
  )`;
}

export async function requireCourse(db, actor, courseId, manage = false) {
  const access = manage ? "($2 = 'admin' OR c.teacher_id = $1)" : courseScope("c");
  const { rowCount } = await db.query(`
    SELECT 1 FROM courses c WHERE c.id = $3 AND ${access}
    ${manage ? "FOR SHARE" : ""}
  `, [...actorParams(actor), courseId]);
  if (!rowCount) throw new HttpError(404, "Course not found.");
}

export function audit(db, actorId, action, targetId) {
  return db.query("INSERT INTO audit_events (actor_id, action, target_id) VALUES ($1, $2, $3)", [actorId, action, targetId]);
}

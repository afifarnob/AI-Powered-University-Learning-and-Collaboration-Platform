import { createHash } from "node:crypto";
import { Router } from "express";
import { rateLimit } from "express-rate-limit";
import { z } from "zod";
import { HttpError, send, validate } from "../http.js";
import { digest, opaqueToken, seal } from "../security.js";
import { driveAccountInfo, driveScope, exchangeToken, requireDrive } from "../services/drive.js";

const callbackQuery = z.object({
  state: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
  code: z.string().min(1).max(4096).optional(),
  error: z.string().optional()
});

export function driveRoutes(pool, config, auth) {
  const router = Router();
  const limitOAuth = rateLimit({
    windowMs: 60_000, limit: 20, standardHeaders: "draft-8", legacyHeaders: false,
    message: { success: false, message: "Too many Google Drive requests." }
  });

  router.get("/callback", limitOAuth, async (req, res) => {
    const key = requireDrive(config);
    const { state, code, error } = validate(callbackQuery, req.query);
    const { rows: [request] } = await pool.query(`
      DELETE FROM drive_oauth_states o USING sessions s, users u
      WHERE o.token_hash = $1 AND o.session_id = s.id AND s.user_id = u.id
        AND o.expires_at > now() AND s.expires_at > now() AND u.active
      RETURNING s.user_id, s.id AS session_id, o.verifier
    `, [digest(state)]);
    if (!request) throw new HttpError(400, "Google Drive authorization expired. Start again.");
    if (error || !code) throw new HttpError(400, "Google Drive authorization was declined or incomplete.");

    const token = await exchangeToken(config, {
      grant_type: "authorization_code",
      redirect_uri: config.driveRedirect,
      code,
      code_verifier: request.verifier
    });
    if (!token.refresh_token || !token.scope?.split(" ").includes(driveScope)) {
      throw new HttpError(409, "Google Drive access was incomplete. Grant access and try again.");
    }
    const { emailAddress, permissionId } = await driveAccountInfo(token.access_token);
    const encrypted = seal(key, token.refresh_token, `${request.user_id}:${permissionId}`);
    const { rows: [account] } = await pool.query(`
      INSERT INTO drive_accounts (user_id, permission_id, google_email, refresh_token_encrypted)
      SELECT u.id, $3, $4, $5 FROM sessions s JOIN users u ON u.id = s.user_id
      WHERE u.id = $1 AND s.id = $2 AND s.expires_at > now() AND u.active
      ON CONFLICT (user_id) DO UPDATE SET permission_id = EXCLUDED.permission_id,
        google_email = EXCLUDED.google_email, refresh_token_encrypted = EXCLUDED.refresh_token_encrypted,
        connected_at = now()
      RETURNING google_email AS email, connected_at AS "connectedAt"
    `, [request.user_id, request.session_id, permissionId, emailAddress, encrypted]);
    if (!account) throw new HttpError(401, "Session expired. Sign in and connect Google Drive again.");
    send(res, account);
  });

  router.use(auth);

  router.get("/", async (req, res) => {
    const { rows: [account] } = await pool.query(`
      SELECT google_email AS email, connected_at AS "connectedAt" FROM drive_accounts WHERE user_id = $1
    `, [req.user.id]);
    send(res, { connected: Boolean(account), account: account ?? null });
  });

  router.post("/connect", limitOAuth, async (req, res) => {
    requireDrive(config);
    const state = opaqueToken();
    const verifier = opaqueToken();
    const challenge = createHash("sha256").update(verifier).digest("base64url");
    await pool.query(`
      INSERT INTO drive_oauth_states (token_hash, session_id, verifier, expires_at)
      VALUES ($1, $2, $3, now() + interval '10 minutes')
      ON CONFLICT (session_id) DO UPDATE SET token_hash = EXCLUDED.token_hash,
        verifier = EXCLUDED.verifier, expires_at = EXCLUDED.expires_at
    `, [digest(state), req.user.sessionId, verifier]);
    const url = new URL("https://accounts.google.com/o/oauth2/v2/auth");
    url.search = new URLSearchParams({
      client_id: config.GOOGLE_CLIENT_ID,
      redirect_uri: config.driveRedirect,
      response_type: "code",
      scope: driveScope,
      access_type: "offline",
      prompt: "consent select_account",
      state,
      code_challenge: challenge,
      code_challenge_method: "S256"
    });
    send(res, { authorizationUrl: url.href });
  });

  router.delete("/", async (req, res) => {
    await pool.query(`
      WITH cleared AS (
        DELETE FROM drive_oauth_states o USING sessions s WHERE o.session_id = s.id AND s.user_id = $1
      )
      DELETE FROM drive_accounts WHERE user_id = $1
    `, [req.user.id]);
    res.status(204).end();
  });
  return router;
}

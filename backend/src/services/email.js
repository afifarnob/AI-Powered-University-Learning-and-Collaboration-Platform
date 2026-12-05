import nodemailer from "nodemailer";
import { secretKey, unseal } from "../security.js";

const maxAttempts = 5;

export function startEmailWorker(pool, config) {
  if (!config.SMTP_URL) return async () => {};
  const url = new URL(config.SMTP_URL);
  const secure = url.protocol === "smtps:";
  const transport = nodemailer.createTransport({
    host: url.hostname.replace(/^\[(.*)\]$/, "$1"),
    port: url.port ? Number(url.port) : secure ? 465 : 587,
    secure,
    auth: url.username ? { user: decodeURIComponent(url.username), pass: decodeURIComponent(url.password) } : undefined,
    requireTLS: config.NODE_ENV === "production" && !secure,
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 10_000,
    disableFileAccess: true,
    disableUrlAccess: true
  });
  const resetKey = secretKey(config.JWT_SECRET, "password-reset-email");

  async function deliver() {
    const { rows: [job] } = await pool.query(`
      WITH claim AS (
        SELECT o.id FROM email_outbox o JOIN users u ON u.id = o.user_id
        LEFT JOIN password_resets r ON r.token_hash = o.reset_token_hash
        WHERE o.sent_at IS NULL AND o.next_attempt_at <= now() AND o.attempts < $1 AND u.active
          AND (o.reset_token_hash IS NULL OR r.expires_at > now())
        ORDER BY o.next_attempt_at, o.id LIMIT 1 FOR UPDATE OF o SKIP LOCKED
      )
      UPDATE email_outbox o
      SET attempts = o.attempts + 1, next_attempt_at = now() + interval '90 seconds'
      FROM claim, users u
      WHERE o.id = claim.id AND u.id = o.user_id
      RETURNING o.id, o.attempts, o.subject, o.body, o.reset_token_hash, u.email
    `, [maxAttempts]);
    if (!job) return false;

    try {
      let message = job.body;
      if (job.reset_token_hash) {
        const link = unseal(resetKey, job.body, job.reset_token_hash);
        message = `Reset your CampusConnect password using this link. It expires in 30 minutes.\n\n${link}`;
      }
      await transport.sendMail({
        from: config.MAIL_FROM, to: job.email, subject: job.subject, text: message,
        signal: AbortSignal.timeout(45_000),
        messageId: `<campusconnect-${job.id}@${config.MAIL_FROM.split("@")[1]}>`
      });
      await pool.query("UPDATE email_outbox SET sent_at = now(), body = '' WHERE id = $1", [job.id]);
    } catch (error) {
      console.error("Email delivery failed:", error.code ?? error.name, "job", job.id, "attempt", job.attempts);
      await pool.query(`
        UPDATE email_outbox SET next_attempt_at = now() + $2 * interval '1 minute'
        WHERE id = $1
      `, [job.id, Math.min(2 ** job.attempts, 30)]);
    }
    return true;
  }

  let stopped = false;
  let timer;
  let current;
  const poll = () => {
    current = deliver()
      .catch((error) => console.error("Email worker failed:", error.code ?? error.name))
      .then((hadWork) => {
        if (!stopped) timer = setTimeout(poll, hadWork ? 100 : 2_000);
      });
  };
  poll();

  return async () => {
    stopped = true;
    clearTimeout(timer);
    await current;
    transport.close();
  };
}

import { z } from "zod";

export class HttpError extends Error {
  constructor(status, message, details) {
    super(message);
    this.status = status;
    this.details = details;
  }
}

export function validate(schema, value) {
  const { success, data, error } = schema.safeParse(value);
  if (success) return data;
  throw new HttpError(400, "Invalid request.", error.issues.map(({ path, message }) => ({
    field: path.join("."),
    message
  })));
}

export const text = (maximum, minimum = 1) => z.string().trim().min(minimum).max(maximum)
  .refine((value) => !value.includes("\0"), "Null characters are unsupported.");
export const email = z.string().trim().toLowerCase().pipe(z.email().max(255));
export const password = z.string().min(10).max(128);
export const id = z.union([
  z.string(),
  z.number().int().positive().max(Number.MAX_SAFE_INTEGER).transform(String)
]).pipe(z.string().regex(/^[1-9][0-9]{0,18}$/).refine((value) => BigInt(value) <= 9223372036854775807n));
export const httpsUrl = z.url({ protocol: /^https$/ }).max(2048).refine((value) => {
  const url = new URL(value);
  return !url.username && !url.password;
}, "URL credentials are unsupported");

export const page = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(25),
  offset: z.coerce.number().int().min(0).max(100_000).default(0)
});

export function requireFields(input) {
  return Object.keys(input).length > 0;
}

export function found(row, label) {
  if (!row) throw new HttpError(404, `${label} not found.`);
  return row;
}

export function send(res, data, status = 200) {
  return res.status(status).json({ success: true, data });
}

export function sendPage(res, rows, { limit, offset }) {
  return res.json({
    success: true,
    data: rows.slice(0, limit),
    nextOffset: rows.length > limit ? offset + limit : null
  });
}

export function errorHandler(error, _req, res, next) {
  if (res.headersSent) return next(error);

  const handled = {
    "entity.too.large": [413, "Request body exceeds the size limit."],
    "entity.parse.failed": [400, "Malformed JSON body."],
    "LIMIT_FILE_SIZE": [413, "File exceeds the size limit."],
    "23505": [409, "A record with these details already exists."],
    "23503": [409, "A related record is missing or still in use."],
    "57014": [503, "Database request timed out."],
    "ECONNREFUSED": [503, "Service is temporarily unavailable."]
  }[error.code ?? error.type];
  let status = 500;
  let message = "An unexpected error occurred.";
  let details;
  if (error instanceof HttpError) {
    ({ status, message, details } = error);
  } else if (handled) {
    [status, message] = handled;
  } else if (error.name === "MulterError" || error.status === 400 || error.status === 415) {
    status = error.status === 415 ? 415 : 400;
    message = "Request format is unsupported or malformed.";
  } else {
    console.error("Backend request failed:", error.name, error.code ?? "", error.stack?.split("\n").slice(1, 3).join("\n"));
  }

  return res.status(status).json({ success: false, message, details });
}

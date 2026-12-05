import "dotenv/config";
import { z } from "zod";

const httpUrl = z.url({ protocol: /^https?$/ });
const optional = (schema) => z.preprocess((value) => value || undefined, schema.optional());

const schema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().int().min(1).max(65535).default(5000),
  CLIENT_URL: httpUrl.default("http://localhost:5173"),
  PUBLIC_API_URL: httpUrl.default("http://localhost:5000"),
  DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }),
  JWT_SECRET: z.string().min(32),
  TRUST_PROXY: z.coerce.number().int().min(0).max(10).default(0),
  REGISTRATION_DOMAINS: z.string().default(""),
  SMTP_URL: optional(z.url({ protocol: /^smtps?$/ }).refine((value) => Boolean(new URL(value).hostname))),
  MAIL_FROM: optional(z.email()),
  PASSWORD_RESET_URL: optional(httpUrl),
  GOOGLE_CLIENT_ID: optional(z.string()),
  GOOGLE_CLIENT_SECRET: optional(z.string()),
  DRIVE_TOKEN_KEY: optional(z.base64().refine((value) => Buffer.from(value, "base64").length === 32)),
  MEETING_BASE_URL: optional(z.url({ protocol: /^https$/ }))
});

export function readConfig(env = process.env) {
  const result = schema.safeParse(env);
  if (!result.success) {
    const names = [...new Set(result.error.issues.map((issue) => issue.path.join(".")))];
    throw new Error(`Check backend environment variables: ${names.join(", ")}`);
  }

  const config = result.data;
  for (const fields of [
    ["SMTP_URL", "MAIL_FROM"],
    ["GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET", "DRIVE_TOKEN_KEY"]
  ]) {
    if (fields.some((field) => config[field]) && !fields.every((field) => config[field])) {
      throw new Error(`Configure these environment variables together: ${fields.join(", ")}`);
    }
  }

  if (config.NODE_ENV === "production") {
    for (const key of ["CLIENT_URL", "PUBLIC_API_URL", "PASSWORD_RESET_URL"]) {
      if (config[key] && !config[key].startsWith("https://")) {
        throw new Error(`${key} must use HTTPS in production`);
      }
    }
  }

  return {
    ...config,
    clientOrigin: new URL(config.CLIENT_URL).origin,
    driveRedirect: new URL("/api/drive/callback", config.PUBLIC_API_URL).href,
    registrationDomains: config.REGISTRATION_DOMAINS.split(",").map((entry) => entry.trim().toLowerCase()).filter(Boolean)
  };
}

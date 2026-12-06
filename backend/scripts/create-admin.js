import { z } from "zod";
import { readConfig } from "../src/config.js";
import { createPool, migrate } from "../src/db.js";
import { email, password, text, validate } from "../src/http.js";
import { hashPassword } from "../src/security.js";

let pool;
try {
  const account = validate(z.object({ email, password, fullName: text(150) }), {
    email: process.env.ADMIN_EMAIL,
    password: process.env.ADMIN_PASSWORD,
    fullName: process.env.ADMIN_NAME ?? "CampusConnect Administrator"
  });
  pool = createPool(readConfig().DATABASE_URL);
  await migrate(pool);
  const hash = await hashPassword(account.password);
  await pool.query(`
    INSERT INTO users (full_name, email, password_hash, role) VALUES ($1, $2, $3, 'admin')
  `, [account.fullName, account.email, hash]);
  console.log("CampusConnect administrator created.");
} catch (error) {
  const message = error.details?.map(({ field, message: detail }) => `${field}: ${detail}`).join("; ");
  console.error("Administrator creation failed:", message ?? error.code ?? error.message);
  process.exitCode = 1;
} finally {
  await pool?.end();
}

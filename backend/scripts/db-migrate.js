import { readConfig } from "../src/config.js";
import { createPool, migrate } from "../src/db.js";

let pool;
try {
  pool = createPool(readConfig().DATABASE_URL);
  await migrate(pool);
  console.log("CampusConnect PostgreSQL migrations are up to date.");
} catch (error) {
  console.error("Database migration failed:", error.code ?? error.message);
  process.exitCode = 1;
} finally {
  await pool?.end();
}

import { readFile } from "node:fs/promises";
import pg from "pg";

export function createPool(connectionString) {
  const pool = new pg.Pool({
    connectionString,
    connectionTimeoutMillis: 5_000,
    statement_timeout: 15_000,
    idle_in_transaction_session_timeout: 30_000
  });
  pool.on("error", (error) => console.error("Idle PostgreSQL connection failed:", error.code));
  return pool;
}

export async function transaction(pool, action) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const result = await action(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

const starterTables = ["users", "courses", "course_enrollments", "resources", "notices", "meetings"];
const upgrades = ["001-backend.sql", "002-course-progress.sql"];

export async function migrate(pool) {
  return transaction(pool, async (db) => {
    await db.query("SELECT pg_advisory_xact_lock(1287345012)");
    await db.query(`
      CREATE TABLE IF NOT EXISTS campusconnect_migrations (
        name TEXT PRIMARY KEY,
        applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )
    `);
    const { rows } = await db.query("SELECT name FROM campusconnect_migrations");
    const applied = new Set(rows.map(({ name }) => name));

    if (!applied.has("000-starter")) {
      const { rows: existing } = await db.query(
        "SELECT name FROM unnest($1::text[]) AS tables(name) WHERE to_regclass(name) IS NOT NULL",
        [starterTables]
      );
      if (existing.length === 0) {
        await db.query(await readFile(new URL("../../database/schema.sql", import.meta.url), "utf8"));
      } else if (existing.length !== starterTables.length) {
        throw new Error("The CampusConnect starter schema is incomplete");
      }
      await db.query("INSERT INTO campusconnect_migrations(name) VALUES ('000-starter')");
    }

    for (const name of upgrades) {
      if (applied.has(name)) continue;
      await db.query(await readFile(new URL(`../migrations/${name}`, import.meta.url), "utf8"));
      await db.query("INSERT INTO campusconnect_migrations(name) VALUES ($1)", [name]);
    }
  });
}

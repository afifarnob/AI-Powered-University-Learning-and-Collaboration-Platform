import { once } from "node:events";
import { createApp } from "./app.js";
import { readConfig } from "./config.js";
import { createPool, migrate } from "./db.js";
import { startEmailWorker } from "./services/email.js";

let pool;
try {
  const config = readConfig();
  pool = createPool(config.DATABASE_URL);
  await migrate(pool);
  const server = createApp({ pool, config }).listen(config.PORT);
  server.requestTimeout = 60_000;
  server.headersTimeout = 15_000;
  await once(server, "listening");
  const stopEmailWorker = startEmailWorker(pool, config);
  console.log(`CampusConnect API is listening on port ${config.PORT}`);

  const cleanExpired = async () => {
    try {
      await pool.query("DELETE FROM sessions WHERE expires_at <= now()");
      await pool.query("DELETE FROM drive_oauth_states WHERE expires_at <= now()");
      await pool.query("DELETE FROM password_resets WHERE expires_at <= now()");
    } catch (error) {
      console.error("Expired account data cleanup failed:", error.code ?? error.name);
    }
  };
  await cleanExpired();
  const cleanupTimer = setInterval(cleanExpired, 60 * 60_000);

  let stopping = false;
  async function shutDown() {
    if (stopping) return;
    stopping = true;
    clearInterval(cleanupTimer);
    const closeServer = new Promise((resolve) => server.close(resolve));
    const forceClose = setTimeout(() => server.closeAllConnections(), 50_000);
    forceClose.unref();
    try {
      await Promise.all([closeServer, stopEmailWorker()]);
      await pool.end();
    } finally {
      clearTimeout(forceClose);
    }
  }

  process.on("SIGINT", shutDown);
  process.on("SIGTERM", shutDown);
} catch (error) {
  console.error("CampusConnect could not start:", error.code ?? error.message);
  await pool?.end();
  process.exitCode = 1;
}

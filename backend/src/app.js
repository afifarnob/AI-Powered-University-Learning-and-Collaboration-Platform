import cors from "cors";
import express from "express";
import { rateLimit } from "express-rate-limit";
import helmet from "helmet";
import { errorHandler } from "./http.js";
import { adminRoutes } from "./routes/admin.routes.js";
import { aiRoutes } from "./routes/ai.routes.js";
import { authRoutes } from "./routes/auth.routes.js";
import { courseRoutes } from "./routes/courses.routes.js";
import { driveRoutes } from "./routes/drive.routes.js";
import { meetingRoutes } from "./routes/meetings.routes.js";
import { noticeRoutes, notificationRoutes } from "./routes/notices.routes.js";
import { resourceRoutes } from "./routes/resource.routes.js";
import { authenticate } from "./security.js";

export function createApp({ pool, config }) {
  const app = express();
  const auth = authenticate(pool, config);
  app.disable("x-powered-by");
  app.set("trust proxy", config.TRUST_PROXY);
  app.use(helmet({ strictTransportSecurity: config.NODE_ENV === "production" }));
  app.use(cors({ origin: config.clientOrigin }));
  app.use(express.json({ limit: "128kb" }));
  app.use("/api", (_req, res, next) => {
    res.set("Cache-Control", "no-store");
    next();
  });

  app.get("/api/health", (_req, res) => {
    res.json({ success: true, message: "CampusConnect API is running" });
  });

  app.get("/api/health/ready", async (_req, res) => {
    try {
      await pool.query("SELECT 1 FROM campusconnect_migrations LIMIT 1");
      return res.json({ success: true, message: "CampusConnect API can reach PostgreSQL" });
    } catch {
      return res.status(503).json({ success: false, message: "PostgreSQL is unavailable" });
    }
  });

  app.use("/api", rateLimit({
    windowMs: 60_000,
    limit: 240,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    message: { success: false, message: "Too many requests. Try again later." }
  }));
  app.use("/api/auth", authRoutes(pool, config, auth));
  app.use("/api/courses", auth, courseRoutes(pool));
  app.use("/api/resources", auth, resourceRoutes(pool, config));
  app.use("/api/ai", auth, aiRoutes(pool));
  app.use("/api/notices", auth, noticeRoutes(pool, config));
  app.use("/api/notifications", auth, notificationRoutes(pool));
  app.use("/api/meetings", auth, meetingRoutes(pool, config));
  app.use("/api/drive", driveRoutes(pool, config, auth));
  app.use("/api/admin", auth, adminRoutes(pool));

  app.use((_req, res) => {
    res.status(404).json({ success: false, message: "Route not found" });
  });
  app.use(errorHandler);
  return app;
}

import { Router } from "express";
const router = Router();

router.get("/", (_req, res) => {
  res.json({ success: true, message: "CampusConnect API is running" });
});

export default router;
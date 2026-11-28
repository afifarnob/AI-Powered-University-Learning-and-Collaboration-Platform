import { Router } from "express";
const router = Router();

// Placeholder only. Connect an approved AI provider securely on the server.
router.post("/chat", (req, res) => {
  const { question } = req.body ?? {};

  if (typeof question !== "string" || !question.trim()) {
    return res.status(400).json({
      success: false,
      message: "A non-empty question is required."
    });
  }

  return res.status(501).json({
    success: false,
    message: "AI integration is not configured yet.",
    receivedQuestion: question.trim()
  });
});

export default router;
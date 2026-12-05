import { Router } from "express";
import { rateLimit } from "express-rate-limit";
import { z } from "zod";
import { HttpError, id, page, send, sendPage, text, validate } from "../http.js";
import { requireCourse } from "../security.js";
import { getResource } from "../services/resources.js";

const demo = {
  isMock: true,
  disclaimer: "AI has not been integrated yet. This is sample content. More relevant responses will be available after AI integration."
};
const sampleChat = "Start by reviewing the lesson objectives. Then write the key ideas in your own words and try answering one practice question without your notes.";
const sampleSummary = "Sample summary: The study guide introduces a topic, explains key concepts with examples, and ends with practice questions for review.";

const sampleQuestions = [
  {
    question: "Which activity is an example of active recall?",
    options: ["Rereading a chapter", "Highlighting every paragraph", "Answering a question without notes", "Copying the title"],
    answerIndex: 2,
    explanation: "Active recall means retrieving an idea from memory."
  },
  {
    question: "When should you revisit a topic you struggled to remember?",
    options: ["In a later study session", "Only after the exam", "Once a year", "Only when you already know the answer"],
    answerIndex: 0,
    explanation: "Revisiting a difficult topic in a later session gives you another chance to retrieve it."
  },
  {
    question: "What makes a study goal easy to check?",
    options: ["It uses broad language", "It lists every course topic", "It is as long as possible", "It describes a specific task"],
    answerIndex: 3,
    explanation: "A specific task lets you check whether you completed the goal."
  },
  {
    question: "What should a short lesson summary capture?",
    options: ["Every sentence", "The main ideas", "Only the page numbers", "Only the title"],
    answerIndex: 1,
    explanation: "A summary condenses the main ideas into a shorter explanation."
  },
  {
    question: "How can you check whether you understand a concept?",
    options: ["Read the heading twice", "Count the words in the definition", "Explain it in your own words", "Underline the entire page"],
    answerIndex: 2,
    explanation: "Explaining a concept in your own words can reveal gaps in your understanding."
  },
  {
    question: "What is a useful first step when a practice answer is incorrect?",
    options: ["Identify where the reasoning went wrong", "Skip the topic permanently", "Copy the answer without checking it", "Retake the quiz immediately without review"],
    answerIndex: 0,
    explanation: "Finding the point of confusion helps you decide what to review."
  },
  {
    question: "Which study plan uses spaced practice?",
    options: ["One session the night before the exam", "Three short sessions on different days", "Reading the same page three times in a row", "Studying once at the start of term"],
    answerIndex: 1,
    explanation: "Spaced practice distributes sessions over time."
  },
  {
    question: "Which flashcard prompt is most focused?",
    options: ["Explain the whole course", "List all your notes", "Summarize every chapter", "Define one key term"],
    answerIndex: 3,
    explanation: "A focused prompt tests one idea at a time."
  },
  {
    question: "Which source should you check first for a course deadline?",
    options: ["A random forum", "Last year's group chat", "The current course syllabus or notice", "An unrelated tutorial"],
    answerIndex: 2,
    explanation: "The current syllabus or notice is the direct source for the course deadline."
  },
  {
    question: "What can you do after learning a new procedure?",
    options: ["Try it on a fresh example", "Memorize only the first word", "Skip every practice task", "Avoid checking your work"],
    answerIndex: 0,
    explanation: "A fresh example helps you see whether you can apply the procedure."
  }
];

const chat = z.object({ question: text(4000), courseId: id.optional() }).strict();
const summary = z.object({ resourceId: id }).strict();
const quiz = z.object({
  content: text(12_000).optional(),
  resourceId: id.optional(),
  courseId: id.optional(),
  count: z.number().int().min(1).max(10).default(5)
}).strict().refine((input) => Boolean(input.content) !== Boolean(input.resourceId), {
  path: ["content"], message: "Provide either content or a resource ID."
});

async function saveInteraction(pool, userId, type, input, result, courseId, resourceId) {
  const { rows: [record] } = await pool.query(`
    INSERT INTO ai_interactions (user_id, type, input, result, course_id, resource_id)
    VALUES ($1, $2, $3, $4, $5, $6) RETURNING id
  `, [userId, type, input, result, courseId, resourceId]);
  return { interactionId: record.id, ...result };
}

export function aiRoutes(pool) {
  const router = Router();
  const aiLimit = rateLimit({
    windowMs: 60_000,
    limit: 8,
    keyGenerator: (req) => req.user.id,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    message: { success: false, message: "Too many study-tool requests. Try again later." }
  });

  router.post("/chat", aiLimit, async (req, res) => {
    const input = validate(chat, req.body);
    if (input.courseId) await requireCourse(pool, req.user, input.courseId);
    const result = { answer: sampleChat, references: [], ...demo };
    send(res, await saveInteraction(pool, req.user.id, "chat", input.question, result, input.courseId));
  });

  router.post("/summarize", aiLimit, async (req, res) => {
    const input = validate(summary, req.body);
    const resource = await getResource(pool, req.user, input.resourceId);
    if (resource.mimeType !== "application/pdf") throw new HttpError(422, "Select an uploaded PDF resource.");
    const result = { answer: sampleSummary, truncated: false, ...demo };
    send(res, await saveInteraction(pool, req.user.id, "summarize", resource.title, result, resource.courseId, resource.id));
  });

  router.post("/quiz", aiLimit, async (req, res) => {
    const input = validate(quiz, req.body);
    if (input.courseId) await requireCourse(pool, req.user, input.courseId);

    let resource;
    if (input.resourceId) {
      resource = await getResource(pool, req.user, input.resourceId);
      if (input.courseId && resource.courseId !== input.courseId) throw new HttpError(400, "Select a resource from this course.");
      if (!["application/pdf", "text/plain"].includes(resource.mimeType)) {
        throw new HttpError(422, "Select an uploaded PDF or text resource.");
      }
    }
    const result = { questions: sampleQuestions.slice(0, input.count), truncated: false, ...demo };
    send(res, await saveInteraction(
      pool, req.user.id, "quiz", resource?.title ?? input.content, result, resource?.courseId ?? input.courseId, resource?.id
    ));
  });

  router.get("/history", async (req, res) => {
    const options = validate(page, req.query);
    const { rows } = await pool.query(`
      SELECT id, course_id AS "courseId", resource_id AS "resourceId", type, input, result, created_at AS "createdAt"
      FROM ai_interactions WHERE user_id = $1 ORDER BY id DESC LIMIT $2 OFFSET $3
    `, [req.user.id, options.limit + 1, options.offset]);
    sendPage(res, rows, options);
  });

  router.delete("/history/:id", async (req, res) => {
    const { rowCount } = await pool.query("DELETE FROM ai_interactions WHERE user_id = $1 AND id = $2", [
      req.user.id, validate(id, req.params.id)
    ]);
    if (!rowCount) throw new HttpError(404, "Interaction not found.");
    res.status(204).end();
  });

  return router;
}

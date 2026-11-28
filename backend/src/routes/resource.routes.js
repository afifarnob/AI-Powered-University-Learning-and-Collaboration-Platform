import { Router } from "express";
const router = Router();

// Temporary sample data. Replace with database queries after DB integration.
const sampleResources = [
  { id: 1, title: "Software Engineering - Lecture 01", courseCode: "CSE 4104", type: "PDF" },
  { id: 2, title: "Database Design Notes", courseCode: "CSE 3202", type: "PDF" }
];

const routerInstance = Router();

routerInstance.get("/", (_req, res) => {
  res.json({ success: true, data: sampleResources });
});

export default routerInstance;
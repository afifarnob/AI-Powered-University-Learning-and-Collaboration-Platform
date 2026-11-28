# Backend – CampusConnect

This folder contains the Node.js and Express API server.

## Requirements
- Node.js LTS
- npm

## Run locally
1. Open a terminal in this `backend` folder.
2. Run `npm install`.
3. Copy `.env.example` to `.env` and update local settings if needed.
4. Run `npm run dev`.
5. The API runs at `http://localhost:5000` by default.

## Starter endpoints
- `GET /api/health` – check whether the API is running.
- `GET /api/resources` – sample resource list.
- `POST /api/ai/chat` – placeholder response showing where AI integration will be added.

## Important
This is a development scaffold, not a production-ready backend. Authentication, authorization, input validation, database persistence, file storage, rate limiting and real AI provider integration must be implemented and tested before deployment.

Do not commit `.env`, passwords, tokens or API keys.

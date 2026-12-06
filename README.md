# AI-Powered University Learning, Resource Management and Collaboration Platform

## Project Description
This project aims to develop an AI-powered university platform where students and teachers can manage academic resources, collaborate, communicate, and use AI-based learning assistance.

## Team Information
- **Team Name:** CSE4104-7F-T03
- **Section:** 7F
- **Team Leader:** MD Afif Zaman Arnob

### Team Members
| Name                  | Student ID    |   
|-----------------------|---------------|
| Israt Zahan           | 11230321375   |
| Sumaya Rahman         | 11230321397   |
| Rumman Shek           | 11230321421   |
| MD Afif Zaman Arnob   | 11230321392   |

## Backend Features

- Student registration, teacher approval, JWT sessions, profile management and password recovery
- Courses, student enrollments, file uploads, downloads and permission-scoped resource search
- Study assistant, PDF summary and practice quiz previews with fixed samples and account-specific history
- Notice publishing, in-app notifications and email delivery through SMTP
- Online class and meeting scheduling, access checks and external joining links
- Administrator account management, resource reports and an activity log

## Technology Stack
- **Frontend:** React.js
- **Backend:** Node.js, Express.js
- **Database:** PostgreSQL
- **AI Integration:** Planned for a separate endpoint. Current study-tool responses use fixed samples.
- **Authentication:** JWT bearer tokens with PostgreSQL-backed sessions
- **Provider Integrations:** Google Drive OAuth, SMTP and Jitsi Meet room links
- **Version Control:** Git and GitHub

## Repository Structure
- `frontend/` – Frontend application
- [`backend/`](backend/README.md) – API setup, endpoint contracts, migrations and tests
- [`database/`](database/README.md) – PostgreSQL starter schema, migration flow and current data model
- [`documentation/`](documentation/DEVELOPMENT_ROADMAP_TEMPLATE.md#6-development-roadmap) – Development roadmap and backend requirements coverage
- `design/` – UI/UX designs and wireframes

## Project Status

The Express API and PostgreSQL integration are implemented and verified locally. The integration suite covers database migrations, role-based access and core academic workflows. Study tools return fixed samples with an AI integration notice. Drive tests use mocked provider responses, email tests use local SMTP, and meeting tests verify room link generation and API access. [Backend verification](backend/README.md#verification) · [Development roadmap](documentation/DEVELOPMENT_ROADMAP_TEMPLATE.md#6-development-roadmap)

## Run the Backend

From `backend/`, install dependencies with `npm ci`, configure `.env`, start PostgreSQL with `docker compose up -d --wait`, and run `npm start`. The default readiness endpoint is `GET http://localhost:5000/api/health/ready`. [Full setup and administrator bootstrap](backend/README.md#local-setup)

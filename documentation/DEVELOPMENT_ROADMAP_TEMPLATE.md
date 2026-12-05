# UI/UX DESIGN DOCUMENTATION

## AI-Powered University Learning, Resource Management and Collaboration Platform

### 1. Cover Page

**Project Title:** AI-Powered University Learning, Resource Management and Collaboration Platform

**Course:** Software Engineering

**Document Type:** UI/UX Design Documentation

**Team Name:** CSE4104-7F-T`03

**Section:** 7F

**Submitted To:** Course Instructor

### 2. Team Information

| Student Name | Student ID |
|---|---|
| MD Afif Zaman Arnob | [Student ID] |
| Israt Zahan | [Student ID] |
| Sumaya Rahman | [Student ID] |
| Rumman Shek | [Student ID] |

**Team Leader:** MD Afif Zaman Arnob

### 3. Project Information

**Project Overview:**

The AI-Powered University Learning, Resource Management and Collaboration Platform is a centralized digital platform designed for university students and teachers.

It provides learning resources, AI-powered academic assistance, communication facilities, and online collaboration tools.

**Main Objectives:**
- Simplify academic resource management.
- Improve communication between students and teachers.
- Provide AI-powered learning assistance.
- Make educational resources accessible anytime.
- Support online academic collaboration.

**Main Features:**
- User Registration and Login
- Student and Teacher Dashboard
- Course Resource Management
- AI Study Assistant
- PDF Summarization
- AI Quiz Generation
- Notice and Notification System
- Online Meeting System

### 4. UI/Wireframe Screenshots

This section presents the proposed user interface designs and wireframes of the platform.

The following screens will be included:

1. Login and Registration Page
2. Student Dashboard
3. Teacher Dashboard
4. Course Resource Page
5. AI Study Assistant Page
6. PDF Summarizer Page
7. Notice and Notification Page
8. Online Meeting Page

**Note:** Actual UI/wireframe screenshots will be inserted in this section.

### 5. User Flow Diagram

The user flow represents how students and teachers interact with the platform.

**Main User Flow:**

Start → Open Website → Login/Register → User Dashboard

**Student Flow:**
- Access Dashboard
- Browse Courses
- View or Download Resources
- Use AI Study Assistant
- Generate Quiz
- View Notices
- Join Online Meetings

**Teacher Flow:**
- Access Dashboard
- Manage Courses
- Upload Learning Resources
- Publish Notices
- Schedule Online Meetings

### 6. Development Roadmap

| Phase | Development activities | Current evidence |
|---|---|---|
| Phase 1 | Project planning and requirement analysis | Requirements are recorded in the [SRS](../CSE4104-7F-T03_SRS.pdf). |
| Phase 2 | UI/UX design and wireframing | See the [design folder](../design/README.md). |
| Phase 3 | System architecture and database design | The original [architecture diagram](../CSE4104-7A-T01_ArchitectureDiagram.pdf) and [ER diagram](../CSE4104-7F-T03_ERDiagram.pdf) capture the design. The [database guide](../database/README.md) describes the implemented schema. |
| Phase 4 | Frontend development | The React prototype is in place. Connecting its screens to the backend API is pending. |
| Phase 5 | Backend development | Express routes cover authentication, role and course access, resource-based course progress, files, notices, meetings, study-tool previews and administration. [API reference](../backend/README.md#api) |
| Phase 6 | Database integration | PostgreSQL setup and migrations are implemented. Integration tests cover clean bootstrap and upgrades from the starter schema. [Database guide](../database/README.md) |
| Phase 7 | AI and provider integration | Chat, summary and quiz previews return fixed samples for now. Live AI is planned for a separate endpoint. Drive OAuth uses mocked responses in tests, SMTP was tested locally, and meeting room link generation and join authorization were verified at the API level. [Provider setup](../backend/README.md#provider-configuration) |
| Phase 8 | Testing and deployment | The local PostgreSQL integration suite passed all 11 tests. Live provider verification and deployment are pending. [Verification](../backend/README.md#verification) |

#### Backend coverage against the SRS

| Requirements | Implemented behavior and verification |
| --- | --- |
| FR-01–FR-06 · User management | Registration, login, logout, profile updates and role-based access work through the API. New teachers need administrator approval. Password recovery requires SMTP and a client reset page. The reset email and session revocation were verified against local SMTP. |
| FR-07–FR-12 · Academic resources | Database-backed uploads, owner and course access, links and metadata search work through the API. The provider test covers Drive OAuth, encrypted token storage and private Drive upload and download. Live Google credentials are required for end-to-end authorization with Google. |
| FR-13–FR-18 · AI study tools | Chat, summary and quiz return fixed sample content with a notice that AI integration is pending. Resource metadata search respects course access. Live answers, PDF text processing and content-based quizzes are deferred to the future AI endpoint. |
| FR-19–FR-22 · Notices | Staff can publish notices for course or university audiences. Recipients can read their notifications. Optional email sends through the SMTP outbox. Audience access and local SMTP delivery were verified. |
| FR-23–FR-27 · Online meetings | The API schedules classes and general meetings, checks access and returns an external join URL. Room URL generation and cancellation were tested. Video hosting and room controls are provided by the external service. |
| FR-28–FR-31 · Administration | Administrator routes support account activation and deactivation, course management, selected activity logs and review of reports on shared resources. The integration suite covers account deactivation and report review. |

### 7. Team Task Distribution

| Team Member | Assigned Responsibilities |
|---|---|
| MD Afif Zaman Arnob | Team Leadership, System Architecture and Backend Coordination |
| Israt Zahan | UI/UX Design and Frontend Development |
| Sumaya Rahman | Documentation, Database Design and Testing |
| Rumman Shek | Backend Development and AI Integration |

### 8. Final Technology Stack

**Frontend:**
- HTML5
- CSS3
- JavaScript
- React.js

**Backend:**
- Node.js
- Express.js

**Database:**
- PostgreSQL

**AI Integration:**
- A separate live AI endpoint is planned. The current API serves fixed study-tool previews.

**Backend Provider Integrations:**
- Google Drive OAuth for personal file storage
- SMTP for notice and password reset email
- Jitsi Meet or an existing HTTPS meeting link for video sessions

**Design Tools:**
- Figma
- Draw.io

**Development Tools:**
- Visual Studio Code
- Git
- GitHub

---

**End of Documentation**

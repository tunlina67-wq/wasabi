# WASABI

**Web Assessment with Secure Anti-cheating Browser Integrity**

WASABI is a web-based examination platform that combines exam authoring, automatic grading and browser-based proctoring. Teachers create courses and exams. Students sit them from any computer. The system monitors the session through the camera, microphone and browser, records time-stamped evidence, and leaves every disciplinary decision to the teacher.

![WASABI landing page](docs/screenshots/01-landing.png)

## Table of Contents

1. [Overview](#overview)
2. [Key Features](#key-features)
3. [Screenshots](#screenshots)
4. [Architecture and Technology](#architecture-and-technology)
5. [Privacy and Fairness](#privacy-and-fairness)
6. [Getting Started](#getting-started)
7. [Configuration Reference](#configuration-reference)
8. [Database Migrations](#database-migrations)
9. [Scripts](#scripts)
10. [Project Structure](#project-structure)
11. [Deployment Notes](#deployment-notes)
12. [Team](#team)
13. [License](#license)

## Overview

Remote examinations raise two problems: keeping the exam environment trustworthy, and keeping the process fair to students. WASABI addresses both. Detection runs inside the student's browser, produces events rather than video, and presents the result to a human reviewer. No violation is punished automatically.

The platform serves four roles:

| Role | Responsibilities |
|---|---|
| Student | Joins courses by course code, sits exams, receives results |
| Teacher | Builds courses and exams, monitors sessions live, reviews evidence, publishes grades |
| School administrator | Manages semesters, sections and student lists |
| Platform administrator | Approves teachers, plans and schools |

## Key Features

**Exam authoring and grading**
- Multiple choice, multiple answer, fill-in-the-blank and paragraph questions
- Automatic marking for objective questions; manual marking for paragraph answers
- Question sets, question and option shuffling, and a reusable bank of questions from past exams
- Grade export (CSV), full exam export (ZIP), grade publication to the student dashboard and by email

**Proctoring**
- In-browser camera analysis for missing face, additional faces and visible phones (MediaPipe)
- Voice detection, tab and window switch detection, fullscreen enforcement
- Screenshot shortcut, system key and copy/paste detection
- Optional hidden trap words to catch content copied into AI tools
- Random screen snapshots taken at violation time and at intervals

**Exam integrity controls**
- Exam types from open-book to fully proctored, each with a preset rule set
- Per-rule configuration: text selection, copy, cut, paste, right-click, printing, developer shortcuts, forward-only navigation, watermarking
- Waiting room, one-time exam code with a time limit, and teacher-approved late entry
- Honesty statement recorded with a timestamp before the exam starts

**Live monitoring and review**
- Real-time view of every student: ready, in progress, needs attention
- Teacher warnings delivered to the student mid-exam
- Fullscreen exit pauses the exam until the teacher approves the rejoin
- Evidence report per student with serious violations, warnings and a chronological event log
- Proctor links for helpers without accounts (exam code, late entry, rejoin, reconnect codes)

## Screenshots

### Student: exam briefing and consent

Before an exam, the student sees the rules in force, what counts as a violation, exactly what data is collected, and must test the camera and consent to monitoring.

![Exam briefing and monitoring consent](docs/screenshots/02-exam-briefing.png)

### Student: exam session

The exam interface shows the timer, answer-saving status and question navigation. The session runs in fullscreen with the configured restrictions applied.

![Exam session](docs/screenshots/03-exam-session.png)

### Teacher: exam configuration

Exam rules are grouped by area (entry and timing, exam flow, materials, blocking, browser monitoring, camera and microphone) and can be rehearsed through a test run before publishing.

![Exam settings](docs/screenshots/07-exam-settings.png)

### Teacher: live monitoring

The live view shows the exam code, the waiting room and each student's state, and lets the teacher admit late arrivals.

![Live monitoring](docs/screenshots/04-live-monitoring.png)

### Teacher: evidence report

Each student has an evidence report listing serious violations with time-stamped snapshots, recorded warnings and the full event timeline. Teachers confirm or dismiss each item.

![Evidence report](docs/screenshots/05-evidence-report.png)

### Teacher: results and grade publication

Results summarize submissions, absences, marking status and undecided violations before grades are released.

![Results](docs/screenshots/06-results.png)

### Teacher: dashboard

![Teacher dashboard](docs/screenshots/08-teacher-dashboard.png)

## Architecture and Technology

| Layer | Technology |
|---|---|
| Framework | Next.js 16 (App Router), React 19 |
| Styling | Tailwind CSS 4 |
| Database | TiDB (MySQL 8 compatible) |
| Computer vision | MediaPipe, executed in the browser |
| Authentication | JWT in secure cookies |
| Email | SMTP (falls back to terminal output in development) |

Face and object detection models are served from `public/mediapipe/` and run entirely on the client. Camera frames are analysed locally; only resulting events and selected snapshots are sent to the server.

## Privacy and Fairness

- Detection happens in the student's browser. No continuous video is recorded or uploaded.
- Only events (for example, "no face for 20 s") and a limited number of snapshots are stored.
- Snapshots and reports are visible to the exam's teacher only.
- Nothing is decided automatically. Every warning and violation is reviewed by the teacher.
- Loss of internet connection is recorded as a technical issue, not as cheating, and the student resumes where they stopped.
- Students are shown the full list of collected data and must consent before the exam begins.
- Snapshots that a teacher has downloaded are removed from the platform one day later to limit storage.

## Getting Started

### Prerequisites

- Node.js 20 or later
- A MySQL 8-compatible database, such as a free [TiDB Cloud](https://tidbcloud.com) cluster

### Installation

```bash
git clone https://github.com/tunlina67-wq/wasabi.git
cd wasabi
npm install
```

### Configuration

Copy `.env.example` to `.env.local` and provide values for the TiDB connection, a random `JWT_SECRET` and the SMTP settings. `.env.local` holds credentials and is excluded from version control. When `SMTP_HOST` is not set, outgoing email (including sign-up codes) is printed to the terminal, which is sufficient for local development. See the [Configuration Reference](#configuration-reference).

### Database

Create an empty database and build all tables:

```sql
CREATE DATABASE wasabi;
```

```bash
npm run migrate -- --all
```

### Run

```bash
npm run dev
```

The application is served at <http://localhost:3000>.

### First platform administrator

Register with the account type **Platform admin**. New administrator accounts start as pending and are activated once in the SQL editor:

```sql
UPDATE users SET status = 'active' WHERE email = 'admin@example.com' AND role = 'admin';

-- Optional: the master key allows creation of test accounts for every role
UPDATE users SET master_key = 1 WHERE email = 'admin@example.com' AND role = 'admin';
```

Afterwards, administrators approve teachers, plans and schools on the **Admin > Approvals** page.

## Configuration Reference

Required variables:

| Variable | Purpose |
|---|---|
| `TIDB_HOST` | TiDB Cloud gateway host |
| `TIDB_PORT` | Database port (4000 for TiDB Cloud) |
| `TIDB_USER` | Database user |
| `TIDB_PASSWORD` | Database password |
| `TIDB_DATABASE` | Database name (`wasabi`) |
| `JWT_SECRET` | Secret used to sign session tokens; a long random value |
| `SMTP_HOST` | SMTP server for sign-up codes and notifications |
| `SMTP_PORT` | SMTP port (465 for Gmail) |
| `SMTP_USER` | SMTP account |
| `SMTP_PASS` | SMTP password (an app password for Gmail) |
| `SMTP_FROM` | Sender shown on outgoing email, for example `WASABI <address@example.com>` |

Optional variables:

| Variable | Purpose |
|---|---|
| `APP_URL` | Public base URL used in email links; required in production |
| `NEXT_PUBLIC_SITE_URL` | Base URL for links that users copy; defaults to the browser address |
| `CRON_SECRET` | Authorizes calls to `/api/cron/exam-reminders` from an external scheduler |
| `REMINDER_TIMER` | Set to `off` to disable the built-in five-minute reminder timer (serverless hosts) |

## Database Migrations

Every schema change is a numbered file in `db/migrations/` (`000` contains the initial tables). A single migration is applied with:

```bash
npm run migrate -- db/migrations/031_example.sql
```

The `--all` flag is intended only for a new, empty database. On an existing database, earlier files fail because their tables already exist.

## Scripts

| Command | Description |
|---|---|
| `npm run dev` | Development server |
| `npm run build` | Production build |
| `npm start` | Run the production build |
| `npm run migrate` | Apply database migrations |
| `npx tsc --noEmit -p .` | Type-check |

## Project Structure

```
app/               Pages (student/, teacher/, admin/, ...) and API routes (app/api/**/route.ts)
components/        Shared React components
utils/             Server and browser helpers: access rules, grading, notifications, exam monitoring hooks
db/migrations/     Ordered database changes
scripts/           migrate.js, the migration runner
public/mediapipe/  In-browser detection models
```

## Deployment Notes

- Production requires HTTPS, because session cookies are marked secure, and a correct `APP_URL`.
- Exam reminders are sent every five minutes by the server process (`instrumentation.ts`). On serverless hosts, disable the internal timer with `REMINDER_TIMER=off` and schedule a call to `/api/cron/exam-reminders` authenticated with `CRON_SECRET`.
- Camera access in browsers requires a secure context (HTTPS or localhost).

## Team

WASABI was developed as a team project at Rangsit University.

| Name | Student ID | Role | Responsibility |
|---|---|---|---|
| Tun Lin Aung | 6708375 | Project manager | Team coordination |
| Ar Kar Min | 6703135 | Requirement analysis | Base design, use cases and requirement analysis |
| Phone Myat Thar | 6702884 | Developer | Implementation of the code base from the design |
| Aung Nyein Min | 6704510 | Tester | Testing |
| Pan Thu Zaw | 6704913 | Documentation | Project report and documents |

## License

Released under the MIT License. See [LICENSE](LICENSE) for details.

Repository: <https://github.com/tunlina67-wq/wasabi>

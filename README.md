# WASABI — AI-proctored online exams

Teachers create courses and exams; students take them in the browser while WASABI watches for cheating
(camera face / phone detection, voice, tab switches, fullscreen, copy-paste), with live monitoring, proctor links,
grading, results and evidence reports. Schools get a school admin, semesters, sections and student lists.

Built with Next.js 16 (App Router), React 19, Tailwind CSS 4, TiDB (MySQL-compatible) and MediaPipe (in the browser).

## Run it on your computer

[Node.js 20+](https://nodejs.org) and a database: a free [TiDB Cloud](https://tidbcloud.com) cluster
(any MySQL 8-compatible database works too).

1. **Install**
   ```bash
   npm install
   ```
2. **Settings:** copy `.env.example` to `.env.local` and fill it in (database, a random `JWT_SECRET`, email).
   Without `SMTP_HOST`, emails (sign-up codes too) are printed in the terminal instead of sent. This works with
   `npm run dev` only: a production build (`npm start`) refuses to run without email.
3. **Database:** create an empty database (e.g. `CREATE DATABASE wasabi;` in the TiDB SQL editor), then build all tables:
   ```bash
   npm run migrate -- --all
   ```
4. **Demo accounts:**
   ```bash
   npm run seed
   ```
   Creates `admin@example.com` (platform admin with the master key), `teacher@example.com` and
   `student1@` / `student2@` / `student3@example.com`, all with the password `wasabi-demo-2026`
   (change with `SEED_PASSWORD` / `SEED_EMAIL_DOMAIN`). They are active, verified, and skip the emailed login code.
   Run it on the demo database only.
5. **Start**
   ```bash
   npm run dev
   ```
   Open <http://localhost:3000>.

### Prototype mode

With `PROTOTYPE_MODE=1` (set it for `npm run build` too), the app runs as the demo prototype:
- teachers need no card verification and have no plan limits, so every exam mode (Full serious with camera,
  face, phone and voice checks) works right after sign-up;
- schools, plans and payments, the contact form and **Admin → Organizations / Approvals** are hidden
  (their pages redirect to the start page; the code and tables are still there);
- nobody can sign up as a platform admin: the admin comes from `npm run seed`.

Without it, the full system runs: sign up as **Platform admin** (it starts as "pending"), then activate it once in
the SQL editor with `UPDATE users SET status = 'active', master_key = 1 WHERE email = 'you@example.com' AND role = 'admin';`.
Admins then approve teachers, plans and schools on the **Admin → Approvals** page.

## Later database changes

Every change to the database is a numbered file in `db/migrations/`. When you pull new code that adds one, run just that file:
```bash
npm run migrate -- db/migrations/031_example.sql
```
(`--all` is only for a new, empty database: on an existing one, the older files would fail because their tables already exist.)

## Useful to know

| | |
|---|---|
| `npm run build` / `npm start` | production build / run it |
| `npx tsc --noEmit -p .` | type-check |
| Exam reminders | sent every 5 minutes by the server (`instrumentation.ts`); on serverless hosts set `REMINDER_TIMER=off` and call `/api/cron/exam-reminders` with `CRON_SECRET` |
| Plan reminders | "plan ends soon" emails: call `/api/cron/plan-reminders` daily with `CRON_SECRET` (otherwise they go out only when an admin opens Approvals) |
| Restarts | a server restart logs everyone out: run one long-lived `npm start` process (not serverless) and don't redeploy during an exam |
| Card check | `CARD_CHECK=test` (default) lets any card number through for testing; `live` = real checks and re-verification |
| Camera models | `public/mediapipe/` (face + object detection, run in the browser; nothing is sent to a server) |
| Production | needs HTTPS (secure cookies) and `APP_URL` (links in emails) |

## Project layout

```
app/            pages (student/, teacher/, admin/, …) and API routes (app/api/**/route.ts)
components/     shared React components
utils/          server + browser helpers (access rules, grading, notifications, exam monitoring hooks, …)
db/migrations/  database changes, in order (000 = the starting tables)
scripts/        migrate.js (runs the migrations), seed.js (demo accounts)
public/mediapipe/  in-browser detection models
```
## Troubleshooting

| Problem | Fix |
|---|---|
| `npm run migrate -- --all` fails with "table already exists" | The database is not empty. On an existing database, run only the new migration file (see [Later database changes](#later-database-changes)). |
| No sign-up or login code arrives by email | Without `SMTP_HOST`, codes are printed in the terminal running `npm run dev`. Check there, or set the SMTP settings in `.env.local`. |
| `npm start` refuses to run | A production build needs email settings (`SMTP_HOST` and the rest) in `.env.local`. |
| Everyone was logged out | The server restarted. Keep one long-lived `npm start` process and don't redeploy during an exam. |
| Camera, face or phone checks don't start | Browsers only allow the camera on `https://` or `localhost`. Allow camera access when the browser asks, and check that `public/mediapipe/` contains the model files. |
| Cookies or login don't work in production | Production needs HTTPS (secure cookies) and `APP_URL` set to the site's address. |
| Exam reminders never go out on a serverless host | Set `REMINDER_TIMER=off` and call `/api/cron/exam-reminders` with `CRON_SECRET` from a scheduler. |

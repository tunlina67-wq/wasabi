# WASABI — handoff for the next session

WASABI is an AI-proctored online exam system: teachers build exams, students take them in the browser with
monitoring (copy/paste blocks, focus tracking, fullscreen, camera/face/phone/voice checks, snapshots), and teachers
review evidence and mark. Individual teachers (Free / Pro plans) and schools (organizations with admins, teachers,
students) both use it.

Last updated: 2026-11-24. Everything below was built and type-checked; **most of it has not been clicked through in a
browser**, so expect small UI issues. All work is committed ("WASABI exam system"). The demo build is the `prototype` branch (`PROTOTYPE_MODE=1`, see README).

---

## 1. How the project works

| Thing | Detail |
|---|---|
| Stack | Next.js 16 App Router (route handlers in `app/api/**/route.ts`), React 19 client pages, Tailwind v4, `mysql2` to **TiDB** (MySQL-compatible), bcryptjs, jsonwebtoken, nodemailer (SMTP_*), mammoth (Word import in the browser) |
| Env (`.env.local`) | TIDB_HOST/PORT/USER/PASSWORD/DATABASE, JWT_SECRET, SMTP_HOST/PORT/USER/PASS/FROM. Production also needs **APP_URL** (emailed links; throws without it), optional **NEXT_PUBLIC_SITE_URL** (copied links), and **HTTPS** (secure cookies) |
| Database changes | Numbered SQL files in `db/migrations/000…030`, run with `npm run migrate` (`--all` for a new, empty database). Check which ones a database already has before running more. Additive migrations are run as part of finishing a feature (a small node runner: reads `.env.local`, splits statements, runs them; strips `USE` lines). Ask before anything destructive |
| TiDB quirks | No subqueries inside `JOIN … ON`. `LIKE … ESCAPE '!'` (a backslash ESCAPE fails). Subqueries in WHERE / SELECT are fine. `UPDATE … LIMIT` works |
| Sessions | **Per tab**: each tab has an id in sessionStorage sent as `X-Tab-Id` (`utils/tabSession.ts` patches `fetch`); cookie `sid_<tab>`. A pasted link / new tab must log in. Duplicated tabs now get a fresh id (localStorage claim + heartbeat). Server restart logs everyone out (boot id). 2-step login with emailed codes; "remember this device" 30 days (`utils/trustedDevice.ts`) |
| Login gate | `components/AuthGate.tsx` guards `/student`, `/teacher`, `/admin`. Public: `/`, `/login`, `/signup`, `/join/[code]`, `/t/[id]`, `/proctor/[token]`. On a 403 it re-checks `/api/me` and reloads if the tab's account changed |
| Downloads | Must go through `fetch` (tab header), not plain links: `downloadSecure()` in `components/SecureImg.tsx` |
| Copy / share | `utils/copyText.ts` (works on http too, falls back to a prompt), `components/ShareLink.tsx` (Copy, native share, LINE, WhatsApp, Telegram, Email), `utils/siteUrl.ts` (no hard-coded host) |
| Styling | Dark theme. Classes in `app/globals.css`: `.page .page-title .page-sub .card .btn .btn-primary .btn-danger .badge(-ok/-warn/-bad/-info/-accent) .stat .seg .table-wrap .auth-input .auth-button` |
| Lint | `npx tsc --noEmit -p .` is clean. ESLint shows many pre-existing `no-explicit-any` and "setState in effect" (load-on-open) patterns everywhere — that is the codebase style, not new bugs |

### Roles and access (`utils/access.ts`)
- **Platform admin** can do everything. **School admin** has power only inside their own school. Individual and school
  parts are separate (teacher dashboard has a tab per space). `manageScope`, `courseAccess`, `examAccess`,
  `EXAM_AUDIENCE_SQL` (exam ↔ sections via `exam_sections`), `examSectionChoices`, `setQuestionSections`.
- **Owner testing tools**: the owner's admin account has a **master key** (`users.master_key`, can't be granted by any
  API) and **test accounts** (`users.sandbox_owner_id`): "🔑 Test accounts" → sign in as a test teacher / student /
  school admin; "View as". Test views look exactly like the real user (no banner). Current test accounts include
  "Teacher Sushi" (teacher), "Student Sushi" and "Demo Student" (students). WASABI Company is an internal org.
- Testing exception: when a list upload (by the owner or their test account) contains the **owner's own admin email**, it
  stands for the test student with the same name (else the default test student).

---

## 2. What is built (complete)

### Accounts, sign-in, plans, schools
- Email verification on sign-up/login, 2-step login, per-tab sessions, remembered devices, admin approval of new admins.
- Landing page: Join as teacher / student / organization. Teacher verification (debit card: only holder, brand, last 4,
  expiry — never full number/CVV; optional certificate). Free plan (Light test only, limits) and Pro requests; school
  plans 1/2/3 years with 14-day grace (`utils/plans.ts`: `teachingAccess`, `planState`, `checkModeAndRules`).
  Payments are pretend.
- Organizations: contact-first, the platform admin creates the school and invites its admins; rosters, domain
  approval, staff; removed school-only teachers lose access; removed students leave the school's courses.
- Admin area: Overview, Students, Teachers, Organizations, Courses, Approvals, test accounts.
- **Teacher ID**: short public code per teacher (`users.public_code`, e.g. `T-TJABLA`, `utils/teacherCode.ts`), shown on
  the dashboard and Account page. Teacher profile `/t/<teacher ID>` (old `/t/<uuid>` still works), view-only, no
  email or internal id in the API.

### Courses, terms, sections, joining
- Course hub page (`app/teacher/courses/[courseId]/page.tsx`) with tabs: Overview, Exams, Students, Terms & sections,
  Invite links & list, Grades, Edit course. Terms (batches) with sections; an exam is for all or chosen sections.
- **Ways in**: invite links (step form: course → term → section → approval → expiry; share buttons), teacher ID search
  (Join → Teacher ID, teacher name links to profile), course search, teacher profile "Courses you can join", and the
  teacher's **CSV student list** (`name,email,student_no,section`; blank ID cell = no ID; `NULL`/`-`/`N/A` count as blank).
- **Join form**: name (prefilled, required) + optional student ID + section (required when the term has >1).
- **Auto-join rule** (`utils/courseJoin.ts`, `utils/rosterMatch.ts`): only when **this term's** list row matches
  email (verified) + name (case/space/word-order insensitive) + student ID (if listed) + section. Otherwise a request
  the teacher sees with the reason ("name differs", "student ID differs", "asked for another section", "same ID as …").
- **Student IDs**: unique per course **and term** only (blocked on join, accept, and upload); repeats across terms/courses allowed.
- Students already with an account on an uploaded list join at once. Requests made before the upload are accepted by
  the upload. **Joined students leave the list** (the list = who is still expected). Skipped rows are not saved.
- Students tab: table, per-row section change, **Move to another course** (dialog), Remove (also clears the old request).
- Dashboard "students →" card opens `/teacher/students` (all students by course/section, filters, search).
- Student dashboard: slim dismissible welcome tip, "My courses" (joined only), **"My requests"** (waiting / not
  accepted, cancel/remove).
- **Term record**: each term card has ⬇ Term record (CSV: section, name, email, ID, on list, joined, final mark per exam,
  total, %). For an ended term the download starts a clock: its student list is deleted 1 day later
  (`course_batches.record_downloaded_at`; purge runs when the course page loads).

### Exams and questions (`app/teacher/exams/[id]/page.tsx`)
- Page tabs: Questions / Settings / Details & notes. Questions: list on the left, sticky add/edit panel on the right
  (Write a question / Import a file), Papers overview (section × set grid of questions & points, red = empty).
- Question types: multiple choice, **multiple answers** (all-or-nothing), fill in the blank, paragraph. Options can be
  removed. Word/text import with automatic type detection (`utils/parseQuestions.ts`). Save as draft (unfinished).
- Sets (A–E) and **per-section questions** (`question_sections`; "Edit for Section B" makes a section version).
  Numbering per shown paper. Delete dialog: remove from this set / this section / everywhere.
- Settings: side menu (General, Entry & timing, Exam flow, Materials, Blocking, Browser monitoring, Camera &
  microphone). Rules live in `utils/examRules.ts`.
  - Presets: **Light** = record + block copy/paste, tab switches recorded, *quiet* (students never see warnings, no
    warning limit, no rejoin limit), no camera/screen pictures. **Open book / Notes** = no camera, screen snapshots on.
    **Full serious** = everything. `MODE_OFF` greys out what a type can't use.
  - Blocking split: select / copy+cut / paste / right-click / drag / print+save / dev-tools / no spellcheck.
  - Exam flow: honesty statement, forward-only, "leave this page?" prompt, hide correct answers, no-submit-before N min,
    exam-code window (minutes), show score (when I send grades / immediately / never).
  - Materials: digital note sheet (teacher's or student upload), digital scratch paper, calculator.
- Status: draft → published → closed; **Reopen** a closed exam. Late entry with personal codes; reload in a fullscreen
  exam counts as leaving fullscreen (pause + rejoin request when "pause" is on).
- **Test run** (`/teacher/exams/[id]/test`): take your own exam like a student, rules switchable live, clock skip,
  checklist of every ticked setting (auto/used/look ✓✗), reload-safe, result page with marks and what would be recorded.

### During the exam
- Student take page (`app/student/exams/[id]/take/page.tsx`) with `utils/useExamMonitor.ts` (also a local "preview"
  mode for the test run). Event levels decided on the server by the shared table `utils/eventRules.ts`.
- Live view (`/teacher/exams/[id]/live`): status table every 5 s, approve late entry / rejoins, codes. Not video.
- **Proctor links** (`proctor_links`, `/proctor/[token]`): helpers without an account (phone) see the exam code,
  late and paused students, give codes / let back in; per-section links; teacher can switch off; logged with their name.

### Results, marking, evidence, downloads
- Results list: who sat first, **Absent** at the bottom; rows open the student page.
- Student result page (`/teacher/attempts/[attemptId]`): 1 Answers & marks (override auto marks, mark paragraphs),
  2 Violations & evidence (report, timeline, photos), 3 Final result: **suggested rating** (rule-based, not AI, 0–100
  with reasons), teacher rating, **± points with reason** (`exam_attempts.mark_adjust/adjust_reason`), note,
  final mark. Prev/next student.
- Final mark (questions ± points, never below 0) used in results, gradebook, grade emails, student result.
- Students see real-exam results per the "show score" setting (`components/ExamResultView.tsx`).
- **Downloads**: one student or the whole exam as a zip (streamed, `utils/zip.ts`): result.html (offline, printable,
  with photos), answers.csv, violations.csv, photos/; whole exam adds summary.csv + index.html.
- **Photo retention**: a photo is removed (image blanked, row kept) **1 day after a zip containing it finished
  downloading**; never-downloaded photos are kept (`utils/photoRetention.ts`, runs when results are opened/downloaded).

---

## 3. Not done / open questions (start here)

1. ~~Commit the work.~~ Done.
2. **Browser testing.** Most features were only type-checked and query-tested on TiDB. Walk through: teacher creates
   course + term + sections → invite link / list / teacher ID join → exam with sets + section versions → test run →
   publish → student takes it (Light and Full) → results → marking → downloads.
3. **Grading scale with violations** ("violation or not" turning into marks): the user said *later*. Today the teacher
   applies ± points manually; the suggested rating is only a hint.
4. **Closing an exam while students are writing** cuts them off (their attempt stays unfinished). Proposed: block
   "Close" until the time is over, or hand everyone in on close. Waiting for the user's choice.
5. **Light test reloads** count as *serious* in the teacher's report (`page_closed` in `utils/eventRules.ts`). Offered to
   make it a warning/note for Light; no answer yet.
6. **Live screen watching** for online exams: the user decided **not** to build it.
7. Old test data: "student" and "student2" both accepted in one course/term with student ID 6702884 (from before the
   unique-ID rule). Fix one ID or remove one.
8. Term record's "On the list" column is now mostly "no" for joined students, because joined students leave the list.
   Consider removing that column or reading it from join history.
9. Small leftovers: two unused variables flagged by lint; photo and term-list clean-ups only run when pages load (no
   scheduler); `app/api/cron` exists but was not reviewed in this session.
10. Deployment checklist: HTTPS, `APP_URL`, optional `NEXT_PUBLIC_SITE_URL` (set before build), all `.env.local`
    values on the host, run migrations 000–023 on the production database.

## 4. Working agreements with the user
- Ask before destructive database changes; additive migrations may be run as part of a feature.
- Never store full card numbers or CVV. The master key is only for the owner's admin account. Test accounts are only
  the owner's sandbox accounts; there is no "log in as any real user".
- Keep the user's personal details (emails, names) out of external requests and committed files.
- The user tests on localhost with several accounts in separate tabs (not duplicated tabs).

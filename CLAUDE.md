# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project

Examlytic is an online exam proctoring SPA (React 19 + Vite 7 + React Router 7, plain JavaScript/JSX). There is no app server of its own: the backend is Supabase (Postgres + RLS, Auth with Google OAuth, Realtime, RPCs, three Deno Edge Functions). Live video goes through LiveKit, recordings upload to Cloudinary, and AI question generation and written-answer grading use Groq. It deploys to Netlify (`netlify.toml`, SPA redirect, camera/mic/display-capture Permissions-Policy). There is also a `vercel.json` rewrite.

## Commands

```bash
npm run dev        # Vite dev server
npm run build      # production build -> dist/
npm run lint       # eslint . (DEPLOYMENT.md expects 0 errors/0 warnings on `npx eslint src/`)
npm test           # node --test tests/**/*.test.js  (Node built-in test runner, no Jest/Vitest)

node --test tests/session-lifecycle.test.js                      # one file
node --test --test-name-pattern="expired" tests/*.test.js        # tests matching a name

supabase functions deploy rapid-task --project-ref <ref>        # LiveKit token function (same for generate-questions, grade-written)

cd face-service && python -m pytest -q                           # face service (Python 3.11; models: python scripts/download_models.py)
```

The tests come in two kinds. Pure modules are imported directly: `src/admin-v2/data/mappers/*.js`, `src/admin-v2/utils/*.js`, `src/admin-v2/pages/live-monitor/helpers.js`, `src/services/grading.js`, `src/services/proctoring/*.js` and `src/utils/livekitIdentity.js`; these must stay free of React, Vite and Supabase imports and use explicit `.js` extensions so Node can load them. The older tests (session lifecycle, heartbeat, concurrency, submit guards, recording) **re-implement the logic they check inline** and do not import from `src/`, so changing that app code does not break them on its own: when you change the timer, heartbeat thresholds or submission guards, update the matching test too. `tests/security-authorization.test.js` and `tests/migrations-contract.test.js` read the SQL in `supabase/migrations/` from disk and check its contents. The npm script's glob does not recurse (npm runs it with `sh`), so keep test files directly in `tests/`.

Env vars (`.env`, see `.env.example`): `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, `VITE_CLOUDINARY_CLOUD_NAME`, `VITE_CLOUDINARY_UPLOUD_PRESET` (misspelled this way in `.env.example` and `DEPLOYMENT.md`; `src/utils/cloudinary.js` accepts both spellings). Edge function secrets (`LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET`, `LIVEKIT_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `GROQ_API_KEY`, …) live in Supabase (`supabase secrets set`), never in the client. There is no browser Groq key: AI generation and grading run in the `generate-questions` and `grade-written` functions.

## Architecture

**Routing and auth** (`src/App.jsx`, `src/context/AuthProvider.jsx`): `AuthProvider` resolves the Supabase session, then looks up the user's row in `public.users` (by id, then by email, otherwise auto-creates a `student` row). `role` (`admin` | `student`) drives `ProtectedRoute`. **Sign-in is roster only** (migration `20261215000100`): only admins, testers, emails on `student_roster` and `admin_invites` may sign in. It's enforced by two Supabase Auth hooks (enabled in the dashboard), a `users` insert trigger and `examlytic_exam_availability_for_me`; `AuthProvider` asks `examlytic_my_sign_in_access_v1` and signs unlisted accounts out, and `/login` shows why (`src/student/pages/signInAccess.js`). The admin is `/admin/*` (`src/admin-v2`, see below). Old links redirect: `/admin/monitor/:examId` and `/monitor/:examId` → `/admin/live-monitor?exam=…`, `/create-exam` → `/admin/exams/new`, `/v2/admin/*` → `/admin/*`. The public landing page is `/landing` (`src/landing/`, a preview route that will later replace `/`). The student flow is `/examcode` → `/diagnostics/:examCode` → `/exam/:id` (an `ExamStatusCheck` wrapper with nested intro/`attempt`/`blocked` routes) → `/exam/:examId/done`. `ExamActivityProvider` is mounted only for admins.

**The student exam page is large and holds most of its logic.** `src/Pages/ExamAttempt.jsx` (~3.4k lines: proctoring, browser lock, recording, camera, scratchpad, submit). The old admin (`AdminDashboard.jsx`, `CreateExam.jsx`, `LiveMonitoring.jsx`) was removed in Phase 11; the admin's LiveKit viewer is `src/admin-v2/pages/live-monitor/useLiveKitViewer.js`.

**Server-authoritative exam lifecycle** (`src/services/examService.js`):
- The attempt state lives in `exam_attempts`, using the statuses in `EXAM_STATUS` (`in_progress`, `interrupted`, `completed`, `expired`, …). The timer is always derived from `started_at` against the exam's duration, never from client state, so a refresh resumes the same attempt.
- Every operation calls a **versioned RPC first and falls back to older RPCs or direct table writes**. Examples: `get_student_exam_questions_v1` (strips answer keys), `record_student_heartbeat_v2` → `record_student_heartbeat` → direct update, `save_student_answers_v1`, and `submit_student_exam_attempt_v1` (server-side grading, deadline, `FOR UPDATE` lock). Keep the fallbacks unless the user asks to drop them, because deployed databases may not have every migration.
- Heartbeat runs every 15s (`HEARTBEAT_INTERVAL_MS`). An attempt counts as interrupted after 45s without one.
- **One attempt per exam** (migration `20261212000100`): the insert guard `protect_exam_attempts_insert` refuses a new attempt with `ATTEMPT_IN_PROGRESS` or `ALREADY_ATTEMPTED:<status>`. The only exceptions are admins, tester accounts and a retake an admin allowed (`exam_retake_grants`, through `admin_grant_retake_v1`; Student profile → attempt → Retake). The exam pages ask `get_my_attempt_access_v1` first and keep their old browser check only as the fallback. A student is never given a fresh attempt when the old one's time ran out.
- The migrations in `supabase/migrations/` add triggers that **block clients from writing directly** to `score`, `status`, `started_at`, `submitted_at` and `last_heartbeat_at`, and from raising their own `users.role`. They also make `exam_logs`/`exam_flags` immutable. Lifecycle changes therefore have to go through RPCs.
- **Answer keys never leave the database directly** (migration `20261130000100`): the `exams.questions` column has no SELECT grant, so `select('*')` on `exams` fails for everyone. Read questions only through `get_student_exam_questions_v1` (no keys), `get_my_answer_sheet_v1` (after submitting; keys only when results are visible) and `admin_get_exam_v1` (admins). Writes are unchanged, but never `.select('questions')` after an insert/update. A new column on `exams` must be added to that migration's `GRANT SELECT (…)` list in a new migration. Migrations are applied by pasting them into the Supabase SQL editor or with `supabase db push`. Never apply anything in `supabase/migrations_superseded/`; it is kept for history and fails on current databases.

**Anti-cheating plan**: `docs/proctoring/ANTI-CHEATING-PLAN.md` is the source of truth for the proctoring phases (status, what was built where, the agreed Phase 7 design and the fairness rules for college conditions). Read it before touching proctoring.

**Proctoring events**: Every student activity event (TAB_SWITCH, WINDOW_BLUR, FULLSCREEN_EXIT, …) must go through `logExamEvent` in `src/services/examActivity.js`. That function retries, queues events in localStorage if inserts keep failing, holds events in memory until the attempt id exists, and must never throw or block submission. AI/webcam detections (TensorFlow.js coco-ssd/pose plus MediaPipe, which run in the browser) go to `exam_flags`. Admins receive both tables live through one Realtime channel, `admin-exam-activity` (`src/hooks/useRealtimeExamActivity.js`; setup is in `supabase/README-issue4.md`).

**Edge functions** (`supabase/functions/`): `generate-questions` and `grade-written` call Groq through `_shared/groq.ts`; AI marks never override a teacher's marks.

**Identity checks (Phase 8a)**: an exam setting, `identity_check` in the exam config. It needs `face-service/`, a separate Python server (FastAPI, OpenCV YuNet + SFace) that holds the service-role key and runs behind HTTPS; the site reaches it at `VITE_FACE_SERVICE_URL`, and an empty value turns the checks off.
- It records ID-card and head-turn start checks plus quiet checks during the exam in `attempt_identity_checks` (migration `20261213000100`), and raises the yellow `IDENTITY_MISMATCH` flag. It never blocks a student.
- Student code: `src/services/proctoring/identity.js` (pure), `useIdentityChecks.js`, `src/Components/identity/IdentityCheck.jsx`.
- Admin code: `IdentityPanel.jsx` and `FacePhotosModal.jsx`.
- The service's own rules and limits are in `face-service/README.md`. Its OpenCV models are not thread-safe, so keep the model pool.

**Review queue risk (Phase 9 step 1)**: `src/admin-v2/data/mappers/risk.js` (pure) turns a case's flags, its `signals` (Attempt insights facts from `admin_review_cases_v2`, migration `20261214000100`) and its Similar answers pairs into High / Medium / Low with reasons. It only orders the queue and explains it. `data/reviews.js` falls back to `admin_review_cases_v1`, which scores from the flags alone. The rules and thresholds are agreed in the anti-cheating plan: change the plan and `tests/admin-v2-risk.test.js` together.

**Browser-written data is untrusted**: telemetry payloads, `exam_logs.event_details` and `exam_flags.metadata` come from the student's browser in any shape. In SQL, check a value's format before casting it (`CASE WHEN x ~ '^[0-9]{1,6}$' THEN x::INT ELSE 0 END`), or one bad value fails the whole function. In admin mappers, only hand text and numbers to the page (`text()` in `mappers/insights.js`); an object rendered by React blanks the admin. Sections showing such data are wrapped in `components/SectionBoundary.jsx`. `tests/admin-v2-crafted-telemetry.test.js` checks this.

**Live video**: The `rapid-task` edge function (`supabase/functions/rapid-task/index.ts`) checks the caller's JWT and admin role and issues a LiveKit token. Students may only publish to their own room, and admins subscribe. The client fetches the token from `${VITE_SUPABASE_URL}/functions/v1/rapid-task`.

**Exam config storage**: `exams` has no dedicated columns for proctoring flags such as `webcam_proctoring` and `strict_tabs`. They are stored as JSON appended to `exams.instructions` after a `---CONFIG---` marker. Always use `src/utils/examConfig.js` (`serializeExamConfig`, `parseExamConfig`, `resolveExamConfigFlag`, `getDisplayInstructions`) and never parse it inline. Show candidates `getDisplayInstructions(...)`, never the raw column.

**Admin (`src/admin-v2/`)**: the admin UI, mounted at `/admin/*` (`AdminV2Routes.jsx`, admin-only via `ProtectedRoute` in `App.jsx`; base path `ADMIN_V2_BASE` in `layout/navItems.js`). Its rules:
- Styles are plain CSS scoped under `.admin-v2` with `v2-` class names and the CSS variables in `theme/tokens.css`. Don't add Tailwind, because its global reset would break the old app. Use only the 12 palette colors defined there; tints come from opacity variables, not new hex values. The font is Inter Tight, with the type scale in `theme/typography.css`.
- Pages read through async functions in `data/*.js` via `useData(fetcher, ...args)` (cached; register queries with `defineQuery(fn, { tags })` and refresh them with `invalidate(...tags)` after a write). Data files call `admin_*_v1` RPCs through `data/db.js` (`rpc` / `run`, which throw `DataError` with a `kind`). Row → UI shaping lives in pure, unit-tested `data/mappers/*.js` (import with `.js` extensions so `node --test` can load them). Each data file's header lists its tables, RPCs and migrations. The only mock left is the Results page's "Upgrade Conversion at a Glance" card, kept on purpose.
- New database objects need the user's approval first, are trial-tested in a rolled-back transaction (`supabase/sql-tests/*.test.sql`, run with `psql "service=examlytic" -X -f …`), and must pass `tests/migrations-contract.test.js` (definer functions pin `search_path` and revoke PUBLIC/anon, `protect_*` triggers are INVOKER with the `current_user` guard, `admin_*` functions check `examlytic_is_admin()`, no destructive SQL).
- Shared contexts and hooks (`useToast`, `useNotifications`, `useCommandPalette`) live in their own `.js` files, separate from their provider `.jsx`, to satisfy `react-refresh/only-export-components`. The `no-unused-vars` ignore pattern `^[A-Z_]` doesn't cover destructured arguments. So write `const Icon = item.icon`, not `({ icon: Icon })`.
- Animations use only transform, opacity and color, with `cubic-bezier(0.22,1,0.36,1)`, and honor `prefers-reduced-motion`.
- `docs/ROADMAP.md` is the resume point: each page's status, the next goals in order, and the working rules agreed with the user. `docs/admin-v2/improvements/*.md` collects per-page polish ideas.

**Build quirks**: `vite.config.js` adds Node polyfills, CommonJS interop, a `global`/`process` shim and a `@tensorflow/tfjs` alias so that TF.js, PeerJS and the recording libraries bundle. Be careful when editing it.

**Remaining work**: `docs/WHATS-LEFT.md` lists what is left before going live (including turning off the tester accounts `users.is_tester`, which can retake any exam). `docs/ISSUES.md` is the owner's bug list.

The root-level `*_REPORT.md`, `DEPLOYMENT.md`, `ROLLBACK_GUIDE.md` and similar files are deployment runbooks and audit history. `DEPLOYMENT.md` has the full deploy sequence and the post-deploy smoke tests.

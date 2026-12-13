# Examlytic roadmap

The single place to pick work back up. Last updated **2026-11-28**.
Branch: `ui-revamp`. Detailed checklists live in `docs/admin-v2/`.

---

## Where things stand

### Admin v2 UI: built (mock data), at `/v2/admin/*` (`src/admin-v2/`)
| Page | Route | User-approved? |
|---|---|---|
| Sidebar + Dashboard | `/v2/admin` | ✅ |
| Exams (cards/list, status, lock, duplicate, delete, copy code) | `/v2/admin/exams` | ✅ (page) · ⏳ (new actions) |
| Exam Builder (3-pane, AI generate, JSON import, from bank) | `/v2/admin/exams/new`, `/exams/:id/edit` | ⏳ |
| Results & Analytics | `/v2/admin/results` | ⏳ |
| Students | `/v2/admin/students` | ⏳ |
| Student Profile (recording player, attempt review, PDFs) | `/v2/admin/students/:id` | ⏳ |
| Live Monitor | `/v2/admin/live-monitor` | ⏳ |
| Question Bank | `/v2/admin/question-bank` | ⏳ |
| Settings | `/v2/admin/settings` | ⏳ |
| Review Queue | `/v2/admin/reviews` | ✅ |
| Help & Support | `/v2/admin/help` | ✅ |
| Notification bell, ⌘K search (global) | n/a | ⏳ |

✅ = user tested and approved · ⏳ = waiting for the user's manual test ("good / needs fixes" + improvements to note)

**Decided against:** Certificates and Survey pages (reasons in `docs/admin-v2/feature-gap.md` → "Decided against").

---

## Backend wiring (branch `backend-wiring`, started 2026-11-29)
The plan is in `~/.claude/plans/okay-so-we-are-tidy-puzzle-of-…md`. The DB audit is in `docs/backend/db-audit-2026-11-29.md`. SQL trial tests live in `supabase/sql-tests/` and run with `psql "service=examlytic"`. Every migration is pushed with `supabase db push` after the user approves it.

| Step | Status |
|---|---|
| 0. Audit, migration baseline (14-digit versions, history repaired) | ✅ |
| 1. Fix: marks not saved since 23 Nov (trigger blocked the submit RPC) | ✅ live, user-verified |
| Exams page: real list, lock, duplicate, archive, short codes, status/schedule, real widgets, invite box; student short-code entry and blocked reasons | ✅ approved |
| Exam Builder: real save, marks, pass %, result visibility, results table, AI generate + AI grading of written answers (edge functions `generate-questions`, `grade-written`), result card on the done page | ✅ approved |
| Live Monitor: real live exams/sessions (10s poll), realtime alerts, LiveKit video tiles, connection badge, Expired tab, Warn/Message/Flag/End exam (table `proctor_messages` + admin RPCs, student page listens), `rapid-task` secured (login required; viewers = admins; publishers = own open attempt). Fix 2026-11-29: shows only students mid-exam; dropdown lists only running exams (migration 20261129000500); camera + screen feeds both shown (track name read from the publication) | ✅ approved |
| Review Queue (done before Students, user request): real cases (proctor-flagged/reported + serious or 3+ events, finished attempts only), saved verdicts in `attempt_reviews` with reviewer + time, undo/reopen, real recording player with download, error state; Live Monitor flag/end refresh the queue (migration 20261129000600); risk score (anti-cheating Phase 9 step 1, 5 Dec 2026): High / Medium / Low from kinds of evidence, the top reasons in the list and a "Why" box in the case (migration 20261214000100 not pushed yet, then the owner's test) | ✅ approved |
| Students & Profile: real list/stats/integrity/top violations/top performers, class + roll no (edit one, bulk "Set class", CSV import matched by email; students can't change their own), Export CSV, Invite Students, row menu answer sheet + report incident; profile exam history with pass/fail, shared verdicts, answers & marks panel with teacher marks for written answers (AI never overrides) and per-answer warnings (Phase 7 step 5, 5 Dec 2026), "Allow a retake" in the attempt review (one attempt per exam, `docs/ISSUES.md` M0, 5 Dec 2026; waiting for the owner's test), Identity checks (Phase 8a, 5 Dec 2026; migration 20261213000100 pushed; waiting for the face service host and the owner's test): the Exam Builder's "Identity check" setting, the "Identity" section in the attempt review and Review queue case, and Students → "Face photos" (one or many reference photos, delete face data), real answer-sheet + report PDFs; Review Queue and Live Monitor show the student's own class/roll (migration 20261129000700) | ✅ approved |
| Incident reports (fix): a report on a decided case reopens it to Pending (old verdict kept in the report, shown as "previously marked …"), notes + reporter shown in an "Admin reports" box in the Review Queue and Attempt Review, optional time in recording, attempt start time in the Report picker (migration 20261129000800) | ✅ approved |
| Roster + exam access: CSV creates "Not signed in yet" students (Name/Email/Class/Roll), linked on first Google sign-in by verified email; students can't change their email; Exams ⋮ → Who can join (Open / Assigned: exam class + extra cohorts + add/remove single students); new exams Assigned to their class; DB-enforced at code lookup, exam link, attempt start and `exams` reads; publishing an assigned exam nobody can join is refused; blocked page with Switch account (migration 20261129000900) | ✅ approved |
| Results & Analytics: real stat cards, subject heatmap (weekly / monthly / yearly), Subjects Needing Attention (replaces Acceleration plan), question-level analysis, rule-based recommendation, growth over attempts, Export Report CSV, per-exam results drawer (score spread, hardest questions, students, Release / Hide results, CSV) also linked from Exams ⋮ → View results; Upgrade promo removed; "Upgrade Conversion at a Glance" kept unchanged (mock) at the user's request (migration 20261129001000) | ✅ approved |
| Question Bank: real `question_bank` table (free-text subjects, difficulty, same question format as exams), new / edit / duplicate / delete / Import JSON / **Import from exam**, real "Used in N exams" (exam copies keep `source_question_id`), "Add to exam" and the builder's "From bank" use it; sample questions removed (migrations 20261129001100, 20261129001200: no duplicate questions) | ✅ approved |
| Settings: settings saved in `workspace_settings` (institution, logo in Storage bucket `branding`, timezone, support email, exam defaults, alert preferences); institution name + logo on the student login / exam pages and in PDFs; timezone in PDFs + CSV; Live Monitor alert cooldown + sound; Team = real admins + email invites (admin on first sign-in by verified email, existing students promoted after confirm), remove admin (not yourself / last admin). Decisions: email digest hidden until email exists; no Proctor role yet (roadmap) (migration 20261129001300) | ✅ approved |
| Dashboard: all widgets on real data, no new database objects (live exams = window covering now or students inside, stat cards, attendance vs pass with a scaling axis, question insights, cheating confirmed, upcoming exams with candidates, result overview as Average score %); light/dark toggle and Invite Students removed from the header, Messages and Language unchanged; notification bell built from real flags (with cooldown), exams starting within an hour, recent submissions and pending reviews, following Settings → Alerts, read state per browser. Demo data: 3 exams live, 6 new scheduled exams | ✅ approved |
| Switchover + security (Phase 11): `/admin` is the new admin (old links redirect), old admin files removed; `exams.questions` can't be read from the table (students: questions without keys during the attempt, answer sheet after submitting with keys only when results are visible; admins: `admin_get_exam_v1`); student PDF uses marks-based scores; browser Groq key removed; `handle_new_user` / `is_admin` pin `search_path`; Open / Assigned badge on exam cards; assigned-only note in Invite (migration 20261130000100). **User to do:** rotate the Groq key + set it as a Supabase secret, reset the database password | 🧪 waiting for approval |
| Push `backend-wiring` to GitHub | ✅ pushed 2026-12-02 (not merged) |
| Merge `backend-wiring` → `main` | when the user says so. Everything left is in `docs/WHATS-LEFT.md` |

Notes:
- The Groq key is now a Supabase secret (`GROQ_API_KEY`). Rotate it at switchover, because the old `CreateExam` still ships `VITE_GROQ_API_KEY` in the browser.
- The DB password was shared in chat on 2026-11-29. Rotate it, then update `~/.pgpass`.

## Student UI redesign (branch `student-ui-revamp`, started 2026-12-11)

**⏸ In the backlog since 2026-12-12.** Everything built so far is committed and pushed on `student-ui-revamp` (commit `4ab1066f`); no pull request to `main` yet. To resume: the user tests the built pages, then reviews the two waiting mockups (`ui-mockups/exam.html`, `ui-mockups/done.html`, open `ui-mockups/index.html`), then build phases 3 and 4 below. Rule: mockup first, the user approves, then real code.

Agreed with the user: the student pages use the admin's design system (Inter Tight, the same 12 colors), so the student pages, the admin and the landing page look like one product. The exam screen keeps its 3 columns (question list | question | tools). Each phase is tested by the user before the next one starts. No proctoring, timer, recording or database logic changes.

| Phase | What | Status |
|---|---|---|
| 0 | Student UI kit in `src/student/` (`theme/tokens.css` scoped under `.student`, `ui/`: Button, Card, StatusPill, Banner, Field, EmptyState, ErrorState, Modal with focus trap, ConfirmDialog, StudentShell with header/account menu/footer). Gallery at `/dev/student-ui` (dev builds only). `tests/student-theme.test.js` keeps the palette equal to the admin's and bans other hex values in `src/student`. | ⏳ waiting for the user's test |
| 1 | Fake content removed: random internet speed, static REC / 1080p / CALIBRATED overlays, "Live Chat", ISO/GDPR/"AI Guardian"/"encrypted" claims, dead footer links, "Dr. Aris Thorne", "Midterm Assessment", neural-network filler text, quote and keyword-triggered diagram, "12ms latency", the 2 s fake delay. "MCQs" → "questions". Diagnostics button says "Continue to exam details". Shown now: the invalid-link message from `/exam-redirect` on `/examcode`, and the recording-upload warning on the done page. | ⏳ waiting for the user's test |
| 2a–2e | Student check-in pages rebuilt on the `src/student` kit from the approved `ui-mockups/`: sign-in (`Login.jsx`), exam code with 7 code boxes (`Examcode.jsx`), device check with real connection check and per-exam Block/Flag rows (`Diagnostics.jsx`), exam details with closes-in ring, question ring (pass mark), consent and 3-2-1 start (`ExamIntro.jsx`), can't-start page with opens-in countdown (`ExamBlocked.jsx`). Pure helpers + tests: `examCodeInput.js`, `deviceCheckRows.js`, `examDetails.js` | built 2026-12-11, waiting for the user's test |
| 2b taken | Exam code page: a code for an exam the student already used their one attempt on shows "You've already taken this exam" with See your result / See your submission (straight to `/exam/:id/done`, no device check). Same check at the start of the device check for exam links. Shared check `src/services/attemptAccess.js` (get_my_attempt_access_v1, old browser fallback), wording `src/student/pages/takenCard.js` + tests. No DB change | built 2026-12-11, waiting for the user's test |
| 2c v4 | Device check redesign (approved mockup v4): teal hero with "checks passed" ring, camera card with live Lighting / Picture / Smoothness readings and a full-width camera picker, check tiles with live readings (browser version, ms, 720p, hearing you), rotating tips, full-width sticky progress bar. The "Set by your teacher" section is gone: those checks still run and still gate Continue, but only a failing required one is shown. Lighting = average brightness of the preview, browser-only, never saved | built 2026-12-11, waiting for the user's test |
| Loader | App loader replaced with approved design J (ui-mockups/loader.html): the Examlytic mark assembles from four sliding pieces, then the wordmark appears letter by letter. `src/Components/common/Loader.jsx` keeps `message`/`fullPage` and adds `detail`, `progress` (recording upload bar) and a "taking longer than usual" note after 12 s. Plain messages at all 9 call sites. Old purple/blue spinner gone | built 2026-12-11, waiting for the user's test |
| 2d face | Identity check order: face check first, then ID card (`src/student/pages/IdentityCheck.jsx`). New face-service endpoint `POST /v1/identity/id-card` attaches the card to the start check; the card face is compared with the reference photo only (`card_vs_reference`), never a flag. Student still sees only "done"/"try again" (rule 6). Consent version `+id2`. No DB change | built 2026-12-11, needs the face service redeployed |
| 2d chart | Question split by type in the exam details chart needs `get_exam_public_info_v1` to return counts per question type (a DB change) | waiting for the user's approval |
| 3 pre | Fullscreen starts inside the student's click on the rules page ("I agree, continue" / identity check's last button), so the countdown and the exam open in fullscreen (`src/utils/fullscreen.js`). Answer saving rebuilt (`src/services/answerSync.js`): a copy on this computer at once, server save 0.3 s after a click / 1.5 s after typing stops, one save at a time, retries 2/5/10/30 s and on reconnect, last-chance keepalive save when the page closes, restore after a refresh, no background saves in the last 10 s (the save RPC would expire the attempt; submit carries everything). Notes and drawing kept on this computer (the drawing no longer vanishes on a tab switch). Save status shown in the header. One screen share for the whole check-in (`src/services/proctoring/screenShare.js`): the device check's entire-screen share is kept (nothing recorded or sent until the exam starts) and the exam page uses it for both the live view and the recording, so no picker opens after fullscreen starts; the pause screen asks for the screen before fullscreen. No DB change | built 2026-12-13, waiting for the user's test |
| 4b | Answer sheet PDF rebuilt to the approved mockup `ui-mockups/answer-sheet-pdf.html` in `src/student/pdf/answerSheet.js` (pure model + jsPDF drawing; tests `tests/student-answer-sheet-pdf.test.js`, which render every result mode and check the later/hidden copies never print scores, keys or notes). Header on every page with the college name and logo from Settings (Examlytic mark when none), document type and receipt number; cover page with student and submission boxes, teal score panel (ring, pass mark, verdict, bars) or the "not shown" panel, question overview tiles, about note and SUBMITTED stamp; one card per question that never splits unless taller than a page. Text goes through `pdfText()` (built-in Helvetica is Latin-1 only). File name `<exam>-<receipt>-answer-sheet.pdf`. No DB change (reads `exams.code`, `users.roll_no`, already readable) | built 2026-12-13, waiting for the user's test |
| 3a–3c | Exam screen rebuilt to the approved mockup v2 (`ui-mockups/exam.html`) in `ExamAttempt.jsx`, styles in `src/student/pages/exam.css`, small decisions in `src/student/pages/examScreen.js` (tests `tests/student-exam-screen.test.js`). Top bar: save chip, fullscreen chip, timer ring, Submit. Strips: welcome back (restored answers), time low, offline, fullscreen off, submit failed ("Submit again", the exam stays open instead of an error page). Left: camera with Recording chip and clock, Camera/Screen/Fullscreen tiles, camera hint from the webcam checks, navigator with ring and All/Not answered/For review filters. Centre: question card with watermark, pills, mark for review, A–D / ← → / F keys, slide between questions, word count. Right: rough work (notes, drawing with palette pens and a real eraser), overview bars with pace hint, Good to know. In-page submit check with jump-to-unanswered replaces the browser confirm() (it exited fullscreen); submitting / time's up dialog with the upload bar. Pause card (`LockOverlay`) shows one reason at a time. Old floating "Proctoring Status" box and the student-facing flag list removed (tiles and the camera hint replace them). Recording 1280×720 at 24 fps, about 6.5 MB per 2 minutes. No DB change | built 2026-12-13, waiting for the user's test |
| 4 | Done page rebuilt to the approved mockup v2 (`ui-mockups/done.html`; v1 replaced at the user's request) in `src/Pages/Examdone.jsx`, styles `src/student/pages/done.css`, decisions in `src/student/pages/doneView.js` (tests `tests/student-done-view.test.js`). Teal hero with animated seal and a submission receipt (receipt number = attempt id, answered, time used, who submitted, recording). Score ring that fills and counts up, pass-mark tick, confetti on a pass, verdict, bars; "being marked" view re-asks the answer sheet every 3 s. Results released later / not shown: no score, no key, only the student's own answers (the server already strips them), and the PDF card says what the PDF does and doesn't include. Answer review with filters and opening rows (your answer, correct/model answer, teacher's note). Notes for recording failed, already taken, ended by proctor, time ran out. `ExamResultCard.jsx` and `src/ExamDone.css` removed (replaced). The PDF itself is unchanged. No DB change | built 2026-12-13, waiting for the user's test |
| 4c | Camera on a resumed exam (bug: after a Mac power-off the reopened exam asked again for screen and fullscreen but never for the camera). `ExamAttempt.jsx`: camera is a pause-card item for every exam, first in the order (camera, screen, fullscreen), with a Turn on camera button and help per problem (`cameraProblemOf` / `cameraPauseText` in `src/student/pages/examScreen.js`); quiet retries (3 tries, 2.5 s apart) on load; the camera no longer waits on the notification prompt; a camera that ends mid-exam brings the pause card back; when it's back it's re-published to the live view and the webcam checks pick it up; the screen recording starts only once camera (mic) and screen are both on. Events `CAMERA_OFF` / `CAMERA_RESTORED`; `WEBCAM_ACCESS_DENIED` flag once per camera-off spell. No DB change | built 2026-12-13, waiting for the user's test |
| 4d | Question marks in the exam builder (user rules 2026-12-13: whole numbers 1-100 only; students who already submitted keep their old scores, no re-marking). Marks control at the top of each question (stepper + 1/2/5/10), marks tag per question in the list, **Set marks** (all multiple choice / all written, also the defaults for new, AI and imported questions; defaults start from the paper's most used marks). Old exams with no marks saved show 1 (what grading counted) with a notice; saving stores them. Notice when marks change on an exam with submissions (count from `exam_attempts`, admin RLS). Save refused while any question's marks are invalid. Helpers in `src/admin-v2/utils/questionFormat.js`, tests `tests/admin-v2-question-marks.test.js`. No DB change | built 2026-12-13, waiting for the user's test |
| 4e | Screen asked for again at exam start (regression from 4c: the camera no longer delays start-up, so React's dev double start-up raced for the one kept device-check share; the second found none and opened a picker, which exits fullscreen). `ExamAttempt.jsx`: the hand-over runs once per page (`shareTakingRef`) and stores the share before resizing it; a second caller waits for it; one picker at a time (`pickerOpenRef`); an automatic re-ask logs `SCREEN_SHARE_REASKED` with the reason (`none` / `ended`, from `takeScreenShareWithReason` in `screenShare.js`, tests in `tests/screen-share.test.js`). No DB change | built 2026-12-13, waiting for the user's test |
| 4f | Student-site audit, batch 1 (6 fix-first bugs). Exam page: a submit the server refuses (`success:false`, EXAM_EXPIRED / ATTEMPT_CLOSED) no longer deletes the local answers or looks like a normal submit (logs `SUBMIT_REFUSED`, done page says so); the recording is stopped only after a successful submit (a failed submit keeps recording) and uploaded once (`recordingFinalizedRef` set in the submit); the recording follows a new screen share and a restarted microphone (`src/services/proctoring/recordingTracks.js`, MediaStreamTrackProcessor/Generator, tests `tests/recording-tracks.test.js`; plain copy on other browsers). Done page: when the result can't load it shows a new 'unknown' mode (no guessed score, Try again, no PDF) instead of a locally worked-out score. Exam code: Backspace after the dash deletes the letter before it (`nextCodeValue`). No DB change | built 2026-12-13, waiting for the user's test |
| 4g | Student-site audit, batch 2 (exam page). Timer on the server's clock (`src/services/serverClock.js`, offset from heartbeat `last_heartbeat_at` and save `saved_at`; resume does one heartbeat first; new attempts use the row's `started_at`; the saver's deadline uses it too; tests `tests/server-clock.test.js`). Heartbeats pause in the last 3 s and during a submit (the heartbeat RPC expires the attempt at the deadline with no grace). A failed auto-submit at 00:00 retries by itself (4 s, 8 s, 16 s, 20 s, and on `online`). Reloading after the deadline but before the server's grace minute submits the saved + local answers (`submitLateAnswers`). Arrow shortcuts never run inside text boxes or with Alt/Cmd/Ctrl (Mac Option+arrow edits text again; hint updated). One tab per attempt (BroadcastChannel): an older tab pauses behind the pause card, logs `EXAM_OPEN_IN_ANOTHER_TAB`, no saves/submit; "Use this tab" reloads. No DB change | built 2026-12-13, waiting for the user's test |
| 4h | Student-site audit, batch 3. Kept screen share released on the waiting (blocked) and exam-code pages; when a scheduled exam opens the waiting page goes to the device check; "Check my device now" is a practice run (share not kept, "Done, back to waiting"). Device check: only the newest camera request counts (late cameras stopped, light goes off); an ended camera or share shows as not passed. Exam details: "Not yet"/Escape while the agreement saves cancels the start; past the closing time Start is disabled and the pill says Closed. ExamStatusCheck: network errors show "We couldn't open the exam" with Try again (not "invalid link"); toast once. AuthProvider: a failed profile lookup keeps the known role (retry once), never auto-provisions a student. Done page: time's-up attempts show start+duration, not now; marking poll says when it stops and offers Check again; separate no-submission message; part marks counted and filtered on their own (page + PDF); Copy failed shown; "You reached the X% pass mark". PDF: a long card's header moves with its first block. Exam page: "answers restored" counts real answers only; WEBCAM_ACCESS_DENIED only for a refused permission; pause card traps focus; no live-view connect after the page closes; one offline-queue replay at a time. Exam code: wait banner clears on a new try; bad-link banner punctuation. No DB change | built 2026-12-13, waiting for the user's test |
| 4i | Student-site audit, batch 4 (UI, mockup ui-mockups/narrow-screens.html; picked 1A, 2A, 3A, 4B). Exam page under 1100px: left column becomes a strip (small live camera, "N of M answered · on question X", progress, Show/Hide questions opens the palette; the camera keeps playing for the webcam checks). Top bar under 900px: one-word chips (`saveStatusText().short`; full text as title and visually hidden for screen readers), shorter timer/title; side columns stick below the measured bar height (`--st-x-bar-h`, ResizeObserver). Pause card shows the time left (yellow in the last 5 min). Sign-in and exam code under 1060px: brand strip on top (account menu on it), form right after; the duplicate name/email card on the code page removed; "Step 1 · Exam code". Done page under 960px: download card before the answers; under 640px answer labels above the text. Exam details: repeated lines said once, question count hidden when 0, "Marks shown on each". Device check: still grey dot on "Not recording". White see-through shades are tokens (`--color-white-08…85`). No DB change | built 2026-12-13, waiting for the user's test |
| 4j | Desktop only (mockup ui-mockups/desktop-only.html, design A "Teal scene"). `src/student/pages/DesktopOnly.jsx` wraps /login, /examcode, /exam-redirect(/:id), /diagnostics/:code, /exam/:id (details, blocked, attempt) and /exam/attempt/:id in `App.jsx`: phones and tablets (user agent, `userAgentData.mobile`, iPad-as-Mac by touch points; `deviceGate.js`, tests `tests/student-device-gate.test.js`) see "This exam needs a computer" with Copy link (the page they opened). A desktop window under 760 px gets "Make this window a bit larger" as a cover over the page (the page stays mounted, so an exam keeps recording). Not gated: the done page and PDF, admin, landing; never for admins. No DB change | built 2026-12-13, waiting for the user's test |
| 4k | Batch 5 (the review's leftovers). (1) The exam link survives Google sign-in: `src/student/pages/returnPath.js` (sessionStorage, own paths only, 15 min), saved in `Login.jsx`, used by `SignedInHome` in `App.jsx`. (2) Check-in pass: `src/student/pages/checkInPass.js`; the device check and the agreement mark this tab, and `ExamAttempt.jsx` only starts a NEW attempt with both (resume, admins and testers exempt), otherwise back to `/exam/:id`. (3) The device check's Continue waits for the exam's Block/Flag settings (3 tries, then every check blocks). (4) The recorder's audio and options are fixed constants (the library re-ran its setup every render). (5) `src/services/examRules.js` (heartbeat quiet time, auto-submit retry delays, refused submit, resume/done/fresh); the exam page and the old tests use it (`tests/exam-rules.test.js`). (6) Lint is clean. No DB change | built 2026-12-13, waiting for the user's test |
| 4l | First photo (mockup ui-mockups/first-photo.html, design A). A student with no reference photo is sent once to `/welcome/photo` (`src/student/pages/FirstPhoto.jsx`, gate `FirstPhotoGate.jsx` on /examcode, /diagnostics and /exam/:id but not the exam page; rules `firstPhotoRules.js`, tests `tests/student-first-photo.test.js`): agree, front photo, head turn, optional ID card, review. Face service: `GET /v1/identity/enrollment`, `POST /v1/identity/enroll/challenge`, `POST /v1/identity/enroll` (once: refused while an enrolled photo exists; `enrolled_by` = the student; ID card at `{uid}/reference-id.jpg`; 5 pytest tests). Admin Face photos: "Taken by the student · date", View ID card, Ask again (= delete face data), via `admin_face_profiles_v2` (migration 20261216000100, NOT applied yet; falls back to v1). Service down = carry on, asked next time | built 2026-12-13, waiting for the user's test; migration waiting for approval; face service needs redeploying |
| 5 | Student home page (optional). Clickable mockup: Claude artifact "Examlytic student home — clickable mockup". "Upcoming" needs a new read-only function (`get_my_exams_v1`), only with the user's OK | |
| 6 | Delete dead files: old `src/Components/identity/IdentityCheck.jsx`/`.css`, `src/ExamCode.css`, old `Diagnostics.css`, `ExamIntro.css`, `ExamBlocked.css`, unused Lottie assets, Navbar/Footer if unused, `src/Pages/homepage.jsx` (dead, has false competitor claims), login styles in `index.css`, unused packages. Update `CLAUDE.md` (drop the coco-ssd mention, point identity code to `src/student/pages/IdentityCheck.jsx`) and `WHATS-LEFT.md` | |

Face service: the user chose `main`'s per-exam identity checks. The old login-gate branch `feat/face-recognition-microservice` is not merged; its uncommitted work is kept in a local `git stash`.

## Future feature: student roster, cohorts and email invites
Planned and approved by the user on 2026-11-29. **Build this after the current backend-wiring phases.**

1. **Roster import** (CSV: name, email, roll no, cohort, optional phone).
   - Creates pre-registered student profiles before the student ever logs in. They are marked "Invited, not joined yet".
   - On the student's first Google sign-in the profile links automatically by matching the **signed** login email.
   - Shows an import preview ("48 new, 3 updated, 2 errors (row 7: bad email)"). Nothing is saved until the admin confirms.
2. **Cohorts** (table plus management UI on the Students page: create, rename, move students, see counts).
   - Each student is assigned one cohort. Multiple cohorts per student is a possible later option.
   - Exams can optionally be **restricted to selected cohorts**. Only those students can join, which also stops code sharing between batches.
   - The `users.class_name` values from the Students phase **migrate into cohorts** (decided: "Class" becomes the cohort).
3. **Invite wizard** (Students page → Invite Students):
   1. pick a published exam;
   2. pick cohorts, then untick individual students (each row shows already invited / already taken);
   3. preview the branded email (institute name and logo from Settings; exam name, window, duration, rules, a "Start exam" button);
   4. send now or schedule, with an optional reminder. A summary shows "Sending to N students".
4. **Personal one-time join links** (`/join/<token>`).
   - Each link is bound to the invited student's email and expires when the exam window closes. A forwarded link doesn't work for someone else.
   - Flow: sign in with Google → exam pre-selected → straight to the system check.
   - The exam code is still included as a fallback.
5. **Email delivery** with **Resend** (or SendGrid), from a Supabase Edge Function.
   - The API key is a Supabase secret, never in the browser.
   - A verified sending domain (SPF/DKIM) is required so mail doesn't go to spam.
   - Every email includes the institute name and contact.
6. **Tracking:**
   - per-student status: sent / delivered / opened / joined / submitted / bounced;
   - "Resend to students who haven't joined";
   - automatic reminders;
   - an audit log of who sent what to whom, and when.
7. **Later:** result-release emails, WhatsApp/SMS invites (popular in India), cohort comparison in Results.

**Until then:** the Students page "Invite Students" button opens the existing join-link + exam-code box (the same one as on the Exams page).

## Next goals, in order
> **Out of date (2026-12-02).** Most of the items below are done. The current list of remaining work is in `docs/WHATS-LEFT.md`.

### 0. Landing page ← current focus
- No landing page exists today. `/` redirects logged-out users to `/login`. `src/Pages/homepage.jsx` exists but no route uses it.
- To decide first:
  - a reference image, or layout proposals to choose from;
  - which sections it has;
  - whether it uses the admin v2 design system (Inter Tight and the 12 colors);
  - where the CTAs go (sign in, and enter exam code for students);
  - the route change in `src/App.jsx`: `/` shows the landing page for logged-out visitors, and logged-in users still redirect.

### 1. Commit and push the v2 work
Nothing in `src/admin-v2/`, `docs/` or `CLAUDE.md` has been committed yet.

### 2. Finish the reviews of built pages
For each ⏳ page above: get "good" or "fix" from the user, then save the improvements to `docs/admin-v2/improvements/<page>-improvements.md`. No notes file exists yet for:
- results
- students
- exam-builder
- question-bank
- settings

### 3. Small gaps from the old app (`feature-gap.md` A12–A16)
- [ ] Realtime connection badge (Live / Reconnecting / Offline) on the Dashboard and Live Monitor headers
- [ ] "Expired" tab in Live Monitor
- [ ] "Recent alerts" card on the Dashboard
- [ ] Timeline search and detected object names (e.g. "cell phone"). Consider the ReUI timeline (`docs/admin-v2/references-to-try.md`).
- [ ] "Download recording" button in Attempt Review (old `src/Components/StudentRecordings.jsx:244-277`)

### 4. Improvements pass
Do everything in `docs/admin-v2/improvements/*.md`. The biggest items:
- smooth Dashboard live-exam carousel;
- stop the cards below it from flickering;
- smooth chart hover and marker animation.

### 5. Backend phase
- **Replace the mock data with Supabase.** Each `src/admin-v2/data/*.js` header lists the tables and RPCs it needs, and the mock fields use the real column names. Reuse the old code listed in `feature-gap.md` §B:
  - `groqService`
  - `examConfig`
  - the PDF logic
  - `useRealtimeExamActivity`
  - `fetchLiveKitToken`
  - the interrupted/expired grouping
- **Security, before go-live:**
  - [ ] `rapid-task` edge function: issues LiveKit tokens without a proper auth check.
  - [ ] `VITE_GROQ_API_KEY` is exposed in the browser. Move AI generation into an edge function.
- **New DB columns and tables** (as migrations in `supabase/migrations/`):
  - exams: `status`, `start_at` / `end_at`, `code`;
  - question bank table;
  - `workspace_settings` and `admin_members`;
  - `attempt_reviews` (attempt_id, status, note, reviewer_id, decided_at);
  - `users.class_name` and `roll_no`;
  - notification read state.
- **Rules to keep:** RPC-first with fallbacks, and lifecycle writes only through RPCs (see `CLAUDE.md`).

### 6. Switchover
Point `/admin` to v2, delete the old admin files (`AdminDashboard.jsx`, `CreateExam.jsx` and the admin-only components), then merge `ui-revamp` → `main`.

---

## Working rules (agreed with the user)
- **Design system (locked):**
  - Inter Tight 400/500/600.
  - Type: H1 32/500, H2 24/500, H3 17/600, Body 16/400, 14/500, 12/500.
  - **Only 12 colors:** #174E4F primary; #FFFFFF, #F3F4F6, #E5E7EB, #D1D5DC, #99A1AF, #6A7282, #000000; #00A63E success, #FCC800 warning, #E7000B danger. Tints come only from their opacity.
  - Grid: 1440 width, 252px sidebar, 12 cols × 75px, 24px gutters. Light theme only.
- **Per page:**
  - ask for a reference image and copy it pixel for pixel; with no reference, offer layout proposals to pick from;
  - the user tests manually, so don't browser-test or screenshot;
  - after each page, give the localhost link and ask "good, or needs fixes?" plus which improvements to note.
- **Improvements are recorded per page** and implemented only after the whole UI is built.
- **Product feel:** professional SaaS. Few features, but each one impactful. Don't add pages just to fill the menu.
- **Commits:** only when the user says so.

## Roster and exam access (agreed with the user on 2026-11-29, built — see table above)

- **Roster:** CSV import creates students before they sign in (name, email, class, roll no), shown as "Not signed in yet". On first Google sign-in the exact verified email links the account to its roster entry (official name, class, roll no). `public.users.id` references `auth.users`, so pre-created students need their own roster table.
- **Cohort = the student's Class.** One student is in exactly one cohort.
- **Exam access**, set from the Exams page ⋮ menu → "Who can join":
  - *Open*: anyone signed in with the code. **All existing exams become Open.**
  - *Assigned*: one or more cohorts, plus individual students added (e.g. one Class-9 student on a Class-10 exam) or removed by the admin.
  - **New exams start Assigned to the Class chosen in the Exam Builder.** An Assigned exam with nobody assigned can't be published.
- **Enforced in the database** with the Google-verified email at: code lookup, exam link, attempt start (insert guard) and question loading. A different email is blocked from Assigned exams (message + "Switch account") but can take Open exams. Admins can always preview.
- Membership is checked when joining: added later = can join; removed = can't start (a running attempt finishes).


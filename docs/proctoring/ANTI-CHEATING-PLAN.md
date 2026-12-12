# Anti-cheating build plan

The single source for the anti-cheating work: phases, their status, what was built and where, and the agreed design for what's next. **Read this before working on proctoring.**

Last updated: 4 December 2026. Branch: `backend-wiring`.

Related docs:
- `docs/ISSUES.md`: the problems found in testing (M1–M6), with per-phase status notes.
- `docs/proctoring/data-collection-catalog.md`: the research behind the signals.
- `docs/WHATS-LEFT.md`: everything else that's left in the project.

---

## Rules for anyone working on this

1. **New database objects** (tables, columns, functions, triggers):
   - agree them with the owner first;
   - trial them in a rolled-back SQL test (`supabase/sql-tests/NN_*.test.sql`, run with `psql "service=examlytic" -X -f …`);
   - pass `tests/migrations-contract.test.js`;
   - push only after the owner says yes.
2. **Keep the RPC fallbacks** in `src/services/examService.js`. Deployed databases may lack a migration.
3. **Every student event goes through `logExamEvent`** (`src/services/examActivity.js`). It must never throw or block submission.
4. **The owner tests every phase by hand.** After a phase, ask: "Good to move on, or fixes?"
5. **Commit only when the owner asks. Never merge or push to `main`.**
6. **Fairness in college conditions.** The owner's college has these conditions:
   - everyone is on the same campus Wi-Fi (one IP);
   - everyone uses identical college-issued Mac M2s;
   - friends share phone hotspots.

   So:
   - **A shared network never flags on its own.** It is grey context: no badge, no queue, no score change.
   - **"Same device" means the random per-browser device id, never the hardware model.**
     - A shared lab computer used at **different times** is grey.
     - Two accounts on the **same computer at the same time in the same exam** is red.
   - **Matching correct answers never count.**
   - **A red flag needs two independent kinds of evidence**, or near-proof.
   - **Nothing is decided automatically.** A human reviewer decides, and the student can explain.
7. **Admin UI** follows `CLAUDE.md` → *Admin*: `v2-` classes, only the 12 palette colors, Inter Tight, `useData` plus pure tested mappers.

---

## Status

| Phase | What | Status |
|---|---|---|
| 1 | Webcam detection that doesn't miss | ✅ Done, owner tested |
| 2 | Flag times that match the recording | ✅ Done, migration pushed |
| 3 | Server-side recording (LiveKit Egress) | ⏸️ Deferred (cost) |
| 4 | Browser lock + pre-exam checks | ✅ Done, owner tested |
| 5 | Protect the questions (shuffle, watermark, code limit) | ✅ Done, owner tested |
| 6 | Telemetry, tamper signals, consent, Attempt insights panel | ✅ Done, owner tested (the network/device rule is fixed in Phase 7 step 1) |
| 7 | Group cheating: fair similarity check | ✅ Built, steps 1–5 (4–5 Dec 2026). Step 6, the rerun on real exams, waits for real exams with answer timing |
| 7b | Question pools (each student gets N of M questions) | ⏸️ **Later**: the owner moved it to afterwards (5 Dec 2026). Replaces "question variants" (owner, 4 Dec 2026) |
| 8 | 8a identity checks; 8b native desktop app | ✅ **8a built**, migration pushed (5 Dec 2026). Waiting for: hosting the face service and a live camera test. 8b later |
| 9 | Risk score, then a trained model | ▶️ **Step 1 built** (5 Dec 2026). Its migration `20261214000100` waits for the owner's yes, then the owner's test |

> Phases 4–6 are committed (`a218312`) and pushed on `backend-wiring`. Their migrations are applied on the shared Supabase.

---

## Phase 1: Webcam detection that doesn't miss (M1). Done

**Problems found:**
- Object detection almost never ran (a double cooldown).
- A 30 s cooldown per flag type dropped repeat events.
- Single-frame decisions.
- The loop stopped in a hidden tab.
- `saveFlag` made 2 network calls per flag, with no retry.
- Tab switches were logged only when `strict_tabs` was on.

**Built:**
- **Episodes** (`src/services/proctoring/episodes.js`, tests `tests/proctoring-episodes.test.js`):
  - a sliding-window confirmation;
  - one flag at the real start of each episode;
  - `PROCTOR_EPISODE_ENDED` logs `duration_ms`.
- **Rules** (`src/services/proctoring/webcamRules.js`):
  - eye gaze combines head pose, iris position and blendshapes, with a per-student baseline;
  - one tracker per direction;
  - lowered lids are not counted as blinks.
- **Hook** (`src/services/proctoring/useWebcamProctoring.js`): MediaPipe FaceLandmarker plus an ObjectDetector (EfficientDet-Lite2, GPU with CPU fallback, adaptive interval). TF.js and coco-ssd are out of the bundle.
- **Tab and window switches:**
  - always logged as `TAB_SWITCH` with `kind` set to `tab` or `window`;
  - `WINDOW_FOCUS` carries `away_ms`;
  - native permission prompts are not counted.

## Phase 2: Flag times that match the recording (M2). Done

- Each event keeps when it happened (`client_timestamp`). The server trusts it only within the window [created_at − 10 min, created_at + 5 s].
- Marker offsets are measured from the latest `RECORDING_STARTED`. Events from before the recording are marked "before recording".
- Episodes show as ranges in `RecordingPlayer.jsx` and in the Review case.
- Migration `20261206000100_recording_aligned_events.sql`; SQL test `16_*`.
- Late admin alerts were fixed:
  - the sessions refetch;
  - the cooldown now shows the newest alert;
  - a 15 s history poll runs while Realtime is down.

## Phase 3: Server-side recording (M5.1, M5.2). Deferred

LiveKit's free Build plan allows 60 track-egress minutes a month and 2 concurrent egresses. The Ship plan costs $50 a month plus $0.001 a minute. The owner skipped this phase for now.

The cheaper alternative, if needed: safe browser recording, uploading 10 s chunks during the exam to a private bucket.

Original plan:
- LiveKit Track Egress to private storage, driven by a `livekit-webhook` edge function;
- an `attempt_recordings` table;
- admin playback through signed URLs (`admin_recording_url_v1`);
- the student page stops recording and uploading;
- a `protect_*` trigger blocks client writes to `recording_url`.

## Phase 4: Lock the browser + pre-exam checks (M3, M4). Done

- **Per-exam Block / Flag policy** for each device check, stored as `device_checks` in the `---CONFIG---` JSON (`src/utils/examConfig.js`).
  - Default to **block:** second monitor, sharing less than the whole screen, virtual camera.
  - Default to **flag:** everything else.
  - The Exam Builder's *Device checks* section sets it.
- **Checks** (`src/services/proctoring/checks.js`, tests `tests/proctoring-checks.test.js`):
  - desktop Chrome or Edge;
  - `screen.isExtended`;
  - a whole-screen share;
  - virtual camera or mic labels;
  - automation;
  - VM hints from the WebGL renderer.

  They run on the Diagnostics page and again during the exam.
- **Lockdown** (`src/services/proctoring/useExamLockdown.js`):
  - re-checks every 15 s;
  - DevTools detection, by the window-gap baseline;
  - an extension / DOM-injection watcher;
  - `navigator.keyboard.lock()` in fullscreen.
- **`LockOverlay`** (`src/Components/exam/LockOverlay.jsx`) hides the questions until the problem is fixed.
- A web page can't block extension shortcuts. It hides the exam and logs the event; the desktop app (Phase 8) would block them for real.

## Phase 5: Protect the questions (M5.3, M5.5, M5.7). Done

Migration `20261207000100_question_protection.sql`; SQL test `17_*` (17/17).

- **Shuffle questions and options** (Exam Builder toggle; on for new exams, off for existing ones until switched on):
  - `get_student_exam_questions_v1` orders questions by `md5(attempt_id || question_id)`;
  - each MCQ gets an `option_order`;
  - nothing extra is stored, and a refresh keeps the same order;
  - **answers keep the original letter**: the page shows position labels A–D but saves the option's own letter. Grading, the answer sheet, Results and the stats are unchanged.
- **Watermark** (`src/Components/exam/QuestionWatermark.jsx`): name, roll number and short attempt id, faint and drifting over the question card. An invisible watermark is still open.
- **Exam-code limit:** 10 wrong codes per 10 minutes per student. The lookup then returns `availability: 'rate_limited'` with `retry_after_seconds`. Misses are stored in `exam_code_misses` (server-only).

## Phase 6: Telemetry, tamper signals, consent (M4.9–M4.14, M5.8, M5.10). Done

Migration `20261208000100_exam_telemetry.sql`; SQL test `18_*` (25/25).

- **Consent:** "Enter Exam Room" opens *Before you start* (`src/Pages/ExamIntro.jsx`). `record_exam_consent_v1` saves the version, time, IP and browser in `attempt_consents`. The version is `CONSENT_VERSION` in `telemetry.js`; bump it when the list changes.
- **Collectors** (`src/services/proctoring/telemetry.js`, tests `tests/proctoring-telemetry.test.js`):
  - `deviceSnapshot()`, once per page load: browser and client hints, screens, GPU, CPU and memory, timezone and languages, media devices, permissions, a random device id kept in localStorage, and page-vs-Web-Worker mismatches;
  - `createTypingTracker()` per question: keys, inserted / deleted characters, time on the question, fast bursts, a lot of text after a long pause, and machine-even typing;
  - `tamperSignals()`: browser functions that were replaced.
- **Sending:** `record_attempt_telemetry_v1`. One `snapshot` per page load, then a numbered `tick` every 15 s, in `attempt_telemetry` (64 KB max per row; students can only write to their own open attempt).
- **Paste attempts:** `COPY_CUT_PASTE` logs keep `pasted_text` (the first 2,000 characters) and `pasted_length`.
- **Admin summary** `admin_attempt_summary_v1(attempt)`:
  - counts and episode time;
  - time away;
  - pastes and typing;
  - tamper signals;
  - **gaps**: more than 60 s without a tick. `alive_during` means other events still arrived, so the checks were blocked;
  - device and IP;
  - linked students;
  - consent.
- **Admin UI: Attempt insights panel**
  - Files: `src/admin-v2/pages/student-profile/AttemptInsights.jsx` + `.css`, data in `data/insights.js`, mapper in `data/mappers/insights.js`, tests in `tests/admin-v2-insights-mappers.test.js`.
  - It appears in the Review queue case and the Student profile attempt review.
  - Layout: 5 number tiles, a "worth a look" list, and the Device & network and Pasted text panels.
  - The network / device part was changed in Phase 7 step 1 to follow rule 6 (see below).

---

## Phase 7: Group cheating, a fair similarity check. Built (step 6 waits for real exams)

### Why the simple idea isn't enough
"Flag students with the same wrong answers, plus the same network" fails in these cases:

| # | Problem | Fix in this design |
|---|---|---|
| 1 | Copying from the topper gives all-correct answers, which are ignored | "Unusual pattern" check, timing, question pools (7b) |
| 2 | Weak students share trap answers just by guessing | Compare each pair only with students of the **same score level** |
| 3 | 100 students make 4,950 pairs, so some coincidences are certain | Each exam's own baseline, and a stricter bar when there are more pairs |
| 4 | Small classes and short quizzes give too little data | Show "Not enough data to judge" |
| 5 | Studying together gives the same misconceptions | Red needs a second, independent clue (e.g. timing) |
| 6 | ChatGPT answers look alike across students | A separate "close to an AI-written answer" check |
| 7 | Short factual answers are naturally similar | Count only rare shared wording or mistakes, never text from the question or the model answer |
| 8 | Everyone starts at the same moment | Shuffle (Phase 5) plus each exam's own baseline |
| 9 | In a hall, the student copied from may be innocent | Flag the pair, judge each student separately; timing shows who answered first |

### Design: four layers
**Layer 1: Prevent copying from working.** Shuffle is done. Question pools are Phase 7b. (Question variants were dropped: most questions are conceptual, so there are no numbers to change.)

**Layer 2: Independent clues.** Each is scored as "how likely by luck":
1. **Shared rare wrong answers.** Compare by the original option letter, so shuffling doesn't matter. Weight each shared wrong answer by how many students *of the same score level* picked it. Correct answers never count.
2. **Unusual pattern** (person-fit): the hardest questions right and easy ones wrong, or far above the student's own past scores. Supporting evidence only.
3. **Answer timing (new data).** Record when each answer was picked or changed; add it to the Phase 6 tick payload, which needs no new table. Look for the same question answered or changed by both students within seconds, repeatedly, even though their question orders differ. Measure the baseline by shifting a student's timeline. Earlier answers suggest the source.
4. **Written answers.** Look for shared rare phrases and shared unusual mistakes, ignoring question and model-answer text and phrases that many students use. Add a separate check for **closeness to an AI-written reference answer** (generated with Groq).
5. **Network and device:** supporting evidence only (rule 6).

**Layer 3: Decide fairly.**
- Each exam is its own baseline. A pair counts only if it is far above the exam's other pairs, with a stricter bar as the number of pairs grows.
- Levels:
  - ⚪ **Context:** one weak clue. Never flagged.
  - 🟡 **Worth a look:** one strong clue.
  - 🔴 **Likely copying:** two independent clues, or near-proof (two accounts in the same browser at the same time in the same exam).
- Linked pairs are grouped, so a WhatsApp group of 4 shows as one case.
- The admin sees both students' answers side by side, the timeline, and plain-language reasons. Each student can be cleared with a note.

**Layer 4: Prove it works.**
- **Fake-cheater test:** make synthetic copiers from real attempts and measure how many are caught.
- **False-alarm test:** mix answers between random students, so no real copying exists, and count the flags.
- Set the cut-offs so false alarms are extremely rare. Missing a cheater is better than accusing an honest student.

### Build steps
1. ✅ **Network and device fix.** Migration `20261209000100_fair_network_device.sql` (replaces `admin_attempt_summary_v1`; SQL test `19_*`, 12/12 PASS), mapper `mapConnections` in `data/mappers/insights.js` (tests in `tests/admin-v2-insights-mappers.test.js`). Red only for the same browser in the same exam at the same time (page loads overlap); a lab computer handed over, another exam and any shared network are grey context with no count. The mapper also reads the old summary shape and keeps it grey. Pushed 4 Dec 2026. Original plan:
   - the summary reports how many students share each IP: campus/many vs. a small group;
   - it reports whether a shared device id was used **at the same time**;
   - the Attempt insights panel and its mapper and tests are updated to rule 6.
2. ✅ **Answer timing.** `createAnswerTimeline()` in `telemetry.js` (tests in `tests/proctoring-telemetry.test.js`). Each tick carries `answers: [{ q, kind: 'choose' | 'write', value | length, ago_ms }]`: every MCQ pick (original letter) and the start of each typing spell on a written answer (no text). Event time = the tick's `received_at` − `ago_ms`, so the student's clock doesn't matter. Events are dropped only after a tick is saved. No database change. Consent text updated (`CONSENT_VERSION` 2026-12-04.2).
3. ✅ **Data access + engine.** Read-only admin RPC `admin_similarity_v1(exam)` (migration `20261210000100_similarity.sql`, SQL test `20_*`, 9/9 PASS): the latest finished attempt per student with answers, right / wrong per question (`examlytic_question_results`), answer events with server times, page loads. The engine is `src/admin-v2/data/mappers/similarity.js` (tests `tests/admin-v2-similarity.test.js`):
   - **answers:** same wrong option on questions both missed; each match weighted by how common that wrong option is among students within 20 points of the pair's score (min 6 peers); chance = Poisson-binomial tail.
   - **timing:** same question answered (same option, or started writing) within 10 s; each match weighted by how many other students answered it at that moment.
   - **wording:** shared 5-word phrases nobody else wrote, minus question and model-answer text (needs 4+ written answers).
   - **browser:** two accounts in one browser at overlapping times: near-proof.
   - **support only:** same small network (≤ 5 students), unusual right / wrong pattern (Guttman errors ≥ 0.6, 8+ questions), weaker matches.
   - **levels:** a clue is strong when it has 3+ matches and chance × number of pairs < 0.01. Yellow = one strong clue. Red = two strong clues of different kinds, or **near-proof**: the browser clue, or 8+ matches with chance × pairs < 1 in a million (added 4 Dec 2026: a WhatsApp copier whose source got most answers right leaves few shared mistakes, but 20 answers within seconds in different question orders can't be luck).
   - **unshuffled exams** (median Spearman of answering order vs question number ≥ 0.7): timing is support only, because same-pace students answer in step naturally (found by the false-alarm test: 2 false flags in 10 unshuffled classes before this rule).
   - Fewer than 5 finished attempts: "Not enough data to judge".
4. ✅ **"Similar answers" view** in the Results exam drawer (`pages/results/SimilarAnswers.jsx` + `.css`), run on demand: groups (linked pairs), level, plain reasons with the chance by luck, who usually answered first, "Compare answers" table, notices for missing timing and unshuffled exams, and **Send to Review Queue** (reuses `admin_report_incident_v1`, one report per student). Clearing happens in the Review Queue.

   Migrations 20261209000100 and 20261210000100 pushed 4 Dec 2026.

   **Also built (owner request, 4 Dec 2026): "Logs" button** in the Review Queue case header (left of "1 of 2"). It opens every record kept for the attempt in one timeline: browser events, webcam flags, device snapshots, 15 s checks (hidden by default), answer times, proctor messages, consent, wrong exam codes, verdict and marks, plus an Identity & network card (public IP; private IP shown as not available, since browsers never reveal it). Search, type filters, raw record, Download JSON. Read-only RPC `admin_attempt_logs_v1` (migration `20261211000100_attempt_logs.sql`, SQL test `21_*`, 9/9 PASS, pushed 4 Dec 2026); mapper `data/mappers/attemptLogs.js` (tests `tests/admin-v2-attempt-logs.test.js`); UI `pages/review-queue/AttemptLogs.jsx`.
5. ✅ **Per-answer warnings** in the answer sheet (Student profile → attempt → Answers & marks), 4 Dec 2026. Six warnings, each with plain evidence and what an innocent explanation would look like: **tried to paste** (count + the text), **tried to copy the question** (the exam's own text was selected; copying from their own answer or notes never counts), **long pause, then a big chunk**, **very fast typing**, **robot-like typing** (red, the only one), **tricks aimed at the AI grader** (requests for marks, "ignore previous instructions", chat markers, hidden characters; grey when the question itself is about AI or prompts). Plus a grey activity line per answer (picks with times, characters typed / deleted, time on the question), a summary with "Show only these", and the count in the panel header. **The owner dropped the "close to an AI-written answer" check** (no AI cost, no new table). No database change: it reads `admin_attempt_logs_v1`. Mapper `data/mappers/answerSignals.js` (tests `tests/admin-v2-answer-signals.test.js`, incl. 11 honest sentences that must not match); UI `pages/student-profile/AnswersPanel.jsx`.
   - **Typing tracker version 2** (`telemetry.js`, `v: 2` in each question's totals): a pause is time *on* the question with no typing, counted from arriving at it (staring at a new question for minutes, then typing it out, was missed before; skipping a question and coming back was wrongly counted); a held-down key (auto-repeat) is no longer "fast" or "machine-like"; `peak_5s` and the details of each dump are kept. Version-1 data still shows, with machine-like typing as yellow and long pauses as grey.
   - **Copy / paste events** now carry `question_id`, and a copy carries what was selected and where (`describeSelection`: answer box, another field, or the page). Consent text: "text you try to copy or paste" (`CONSENT_VERSION` 2026-12-04.3).
6. 🟡 **The fake-cheater and false-alarm tests.** Synthetic classes (traps, ability, shuffle, pace) in `tests/admin-v2-similarity.test.js`. Stress run, 4 Dec 2026: **300 honest classes (10/25/60 students, shuffled and not), 211,500 pairs: 0 false flags.** WhatsApp copying (2–8 s after the source) out of 30 questions: 3 copied → missed, 5 → 1/40 yellow, 8 → 40/40 yellow, 12+ → 40/40 red; no innocent flagged beside a cheater. 120 students (7,140 pairs) take ~2 s in the browser. Still to do: rerun on real exams once they have answer timing.

### Owner's examples (expected results)
| Situation | Result |
|---|---|
| Same hotspot, both answer correctly | Nothing |
| Studied together, 2 shared wrong answers | Nothing (normal for the class, independent timing) |
| Two weak students fall for the same traps | Nothing (normal among weak pairs) |
| Friend sends answers on WhatsApp | 🔴 Timing plus shared rare mistakes |
| Copies the topper (all correct) | 🟡/🔴 Unusual pattern plus timing; with pools, only part of the topper's paper matches |
| 30 students use ChatGPT | Each gets "close to an AI answer", not hundreds of "copied" pairs |
| Neighbour reads your screen | Pair flagged; timing shows who answered first, so the innocent student is cleared |

### Limits that remain
- A student who copies only 1–2 answers gets through.
- Timing exists only for exams taken after step 2.
- Small exams will often show "Not enough data".
- The result is evidence for a human, never a verdict.

## Phase 7b: Question pools. Later

> **The owner moved this phase to afterwards on 5 Dec 2026** ("tag it as we can do afterwards"). When it starts, draw **by group**, not purely at random: every student gets the same number of each question type and the same total marks, so no paper is harder or worth more than another (proposed 5 Dec 2026, not yet agreed).

- The admin writes more questions than each student gets (e.g. 40), and each attempt gets a random N (e.g. 20), seeded by the attempt like the shuffle.
- Works for every question type, including conceptual and written ones. "What's the answer to Q5?" stops working, and leaked questions are only part of the next paper.
- Trade-off: two students share only part of their questions, so the similarity check has less data per pair.
- Later, optional: **option pools** for MCQs (several right and wrong options, each student sees one right and three wrong).
- **Dropped: question variants** (different numbers per student). The owner pointed out that most questions are conceptual ("What is JavaScript?"), with no numbers to change (4 Dec 2026).

## Phase 8a: Identity checks. Built and pushed (waits for hosting and a camera test)

Started and built 5 Dec 2026. It reuses the engine of the collaborator's branch `feat/face-recognition-microservice` (Python, OpenCV YuNet + SFace, matching on a server). The review of that branch (5 Dec) found four serious problems; this phase fixes them:
1. the server crashed when several students checked in at once;
2. the face check was only in the browser;
3. a photo fooled the liveness check;
4. it locked real students out of the whole platform on one score.

Its SQL was pasted into the live database by hand on 3 Dec, outside the migration history. The new migration adopts those tables as they are.

### Design (agreed 5 Dec 2026)
- **Per exam, never a login gate.** A new exam setting, *Identity check*, is off by default. With it on:
  - after the consent step, the student takes a photo **holding their college ID card**;
  - then the student does a short **face check with a head turn the server chooses**;
  - **Changed 11 Dec 2026 (owner's decision):** the face check now comes first, then the ID card photo (sent separately to `POST /v1/identity/id-card` and attached to that start check). The card's face is compared with the **reference photo** only; the old card-vs-holder score is no longer recorded. Still a hint for the reviewer, never a flag or a block;
  - during the exam, a **quiet face check runs every 4–6 minutes** with the exam's own camera.
- **Never a lockout (rule 6).** A mismatch is a yellow hint for the reviewer, with the photos side by side. The student is told only "done", or "try again" when no clear face was seen. After 3 tries they can continue; the failed tries are recorded.
  - If the face service is down, the exam goes ahead, and the review shows no identity check.
- **The server decides and records.** The face service compares the faces. The reference never leaves the server, and only the service (with the service-role key) writes results. A student who skips the start step shows up in the review as "no identity check at the start".
- **Compared with:**
  - **the start photo**, always: was it the same person for the whole exam?
  - **the enrolled reference photo**, when there is one.

  No reference is needed to use the feature.
- **References:** an admin can:
  - upload one photo per student;
  - upload many at once, matched to students by roll number or email in the file name;
  - turn a start photo into the reference after checking the ID card in it.
- **Honest limit:** a browser can't prove the camera is real. Someone who scripts the requests can send a photo. The periodic checks, the recording and the reviewer are what catch that.
- **Privacy:**
  - the consent list gains an identity line (only for exams with the check on);
  - photos stay in the private `face-references` bucket, readable only by admins;
  - face templates are encrypted (AES-256-GCM);
  - identity photos are deleted after 90 days;
  - an admin can delete a student's face data at any time.

### Build steps
1. **Face service fixes** (`face-service/`):
   - a pool of model copies (no more crash);
   - request limits and a per-student rate limit;
   - signed server challenges, and several frames required;
   - the 1:N cache fix;
   - revoked or unreadable references are ignored;
   - new endpoints: challenge, start check, check during the exam, and admin enrol / enrol from a check / delete;
   - the login gate endpoints are removed;
   - tests with real public-domain photos.
2. **Database:** a migration that adopts the live face tables and adds `attempt_identity_checks`, plus admin RPCs. Rolled-back trial and the migration rules test.
3. **Student screens:**
   - the identity step after consent (`ExamIntro.jsx`);
   - the checks during the exam (`ExamAttempt.jsx`);
   - the consent line.
4. **Admin screens:**
   - the *Identity check* setting in the Exam Builder;
   - an **Identity** section in the attempt review and the Review queue case;
   - **Face photos** on the Students page;
   - the `IDENTITY_MISMATCH` alert type.
5. **Docs and hosting:** `face-service/README.md` and `docs/WHATS-LEFT.md`. The service needs its own HTTPS server.

### What was built (5 Dec 2026)
1. **Face service:** `face-service/` (`app/`, `engine/`).
   - **Crash fixed:** `engine/pool.py` gives each request its own copy of the models. 80 requests from 16 threads on a real server: 80 × 200.
   - **Head turn:** `engine/liveness.py` needs 3+ frames with a face, a turn of 0.12 held for 2 frames, and no second face. The turn is measured as the nose's position along the line between the eyes (`engine/quality.py`).
     - Photos moved, tilted, resized, sheared or turned like a held-up print all fail (`tests/test_liveness.py`).
     - Blurred or face-less frames during the turn are skipped.
   - **Challenges:** chosen and signed by the server (`app/challenge.py`), for one student and exam, 90 s, single use.
   - **Limits:** 16 MB per request, 2 MB per image, 20 tries per 10 minutes per student, 15 s between checks during the exam.
   - **Decisions** (`app/identity.py`). During the exam a frame is compared with:
     - the attempt's **first** clear start photo (a start check redone on resume is compared with it too);
     - else the reference photo;
     - else the first clear frame.

     Two clear mismatches in a row raise one `IDENTITY_MISMATCH` flag; unclear frames neither count nor break a run.
   - **Endpoints:**
     - the login gate's `/v1/enroll`, `/v1/verify`, `/v1/identify` and `/v1/liveness` are gone, and the 1:N cache bug went with `/v1/identify`;
     - the new endpoints are listed in `face-service/README.md`.
   - **Retention:** photos and templates older than 90 days are deleted every 6 hours (the result rows stay).
   - **Tests:** 54 pytest tests (`face-service/tests`, two public-domain portraits).
2. **Database:** `supabase/migrations/20261213000100_identity_checks.sql`.
   - It adopts `face_profiles` / `face_templates` as they are live, with no direct access for students or visitors, and the same for the old `face_verification_logs`.
   - New: `attempt_identity_checks`, the bucket and policy (when missing), `admin_identity_checks_v1` and `admin_face_profiles_v1`.
   - Trial `supabase/sql-tests/23_identity_checks.test.sql`: 27 checks pass on live (rolled back); the live face data is unchanged.
   - **Pushed on 5 Dec 2026** (owner's OK). Checked after the push: the table and both functions are live, students and visitors can't read them, and the 2 live face profiles and templates are unchanged.
3. **Student screens:**
   - `src/Components/identity/IdentityCheck.jsx`: ID card photo, then the head turn; 3 tries, then "Start the exam". It opens after consent in `ExamIntro.jsx`.
   - `src/services/proctoring/useIdentityChecks.js`: in `ExamAttempt.jsx`; the first check after 45 s, then every 4–6 minutes; never throws or blocks.
   - The consent line and version `…+id` come from `consentFor()` in `src/services/proctoring/identity.js`.
   - Identity checks only run when `VITE_FACE_SERVICE_URL` is set.
4. **Admin screens:**
   - Exam Builder → Proctoring → **Identity check** (off by default).
   - **Identity** section (`IdentityPanel.jsx`) under Attempt insights, in the attempt review and the Review queue case: photos side by side, every check with its score, and "Use start photo as reference".
   - Students → **Face photos** (`FacePhotosModal.jsx`): add one photo or many (named by roll number or email), and delete a student's face data.
   - `IDENTITY_MISMATCH` is yellow, and `reviewAlone` lets one such flag put the attempt in the Review queue as a low-priority case.
5. **Node tests:** `tests/identity-checks.test.js` and `tests/admin-v2-identity-mappers.test.js`.

### Still to do
- **Owner:**
  - host the face service (HTTPS) and set `VITE_FACE_SERVICE_URL` on Netlify;
  - test with a real camera. If honest students often need a second head turn, lower `min_turn` in `engine/liveness.py`.
- **The two live templates** were encrypted with the collaborator's `FACE_EMBEDDING_SECRET`. Either reuse that secret, or let the service rebuild them from their photos with the new one; it does that the first time it needs them.
- **Reference photos need an account:** face data is kept per account, so a student who is only on the imported roster (not signed in yet) can get a reference photo only after their first sign-in. Face photos names them in a bulk upload instead of failing silently. Their exams still work: they are compared with their own start photo.
- **The branch's login-gate objects** are still in the live database, unused: `face_verification_logs` (16 rows), `get_my_face_auth_status_v1` and `admin_list_face_enrollments_v1`. Removing them needs the owner's OK.

## Phase 8b: Native desktop app. Later

- **Desktop app** (Tauri / Rust, Windows and macOS):
  - process and window lists, with capture-exclusion, topmost and transparent flags;
  - VM, remote-desktop and display detection;
  - closes prohibited apps;
  - a signed attestation with each heartbeat.

  It gets its own plan when this phase starts.

## Phase 9: Risk score, then a trained model. Step 1 built (waits for the push)

1. A rule-based, explainable risk score per attempt, from the Phase 6 and 7 signals. It sorts the Review queue and never punishes on its own.
2. After a few hundred reviewed attempts, train a small, explainable model on the signals and verdicts. Keep it only if it beats the rules.
3. A custom vision model (phone, earbuds, watch, notes), only if the webcam still misses things.

### Step 1 design (agreed 5 Dec 2026)

**Why.** Today the queue's High / Medium / Low counts events: a serious event counts 3, others 1, so 12+ is High.
- Four 2-second "no face" glimpses rank High, above a student who used an auto-typing tool.
- A student who switches the checks off never reaches the queue: switched-off checks send no flags. Replaced browser functions, checks gone silent, machine-like typing and a shared browser only show up when someone opens Attempt insights.

**What the reviewer sees.**
- Each pending case gets **High / Medium / Low** from the rules below, and the list shows its top reasons ("Phone seen 41 s · machine-like typing").
- The case opens with a **"Why High"** box: each kind of evidence, strongest first. It also lists what was left out on purpose ("Same campus network: not counted").

**Rules** (fairness rule 6 built in). The signals form 8 kinds, and each kind counts as weak or strong:

| Kind | Strong | Weak |
|---|---|---|
| Webcam | phone/book or another person seen 10 s+ in total or 3+ times; no face 60 s+ in total; looking away 2 min+ in total | shorter episodes; camera checks paused |
| Identity | 2+ "Face didn't match" flags | 1 flag |
| Screen | away from the exam 60 s+ in total; screen share stopped or refused; second monitor; only part of the screen shared | short tab switches; fullscreen exits; screen share paused |
| Typing | machine-like typing in any answer | paste attempts; fast bursts; a long answer right after a long pause |
| Tampering | browser functions replaced; checks silent while the page was open; automation tool; DevTools; virtual camera or audio | extension activity; virtual machine; unsupported browser; the browser hides its real settings |
| Shared browser | **near-proof:** another account in the same browser at the same time in this exam | device changed mid-exam |
| Similar answers | **near-proof:** a red pair in Similar answers. Strong: a yellow pair | — |
| Proctor | flagged for review (Live Monitor, Report incident, Send to Review Queue), or exam ended by a proctor | warning sent |

- **High:** near-proof, or strong evidence of 2+ different kinds.
- **Medium:** one strong kind, or weak evidence of 3+ kinds.
- **Low:** everything else.
- Within a level: more strong kinds first, then more weak kinds, then newest.
- **Never counted:** a shared network; a shared lab computer used at another time; matching correct answers; unclear face checks; connection drops; page reloads.
- **It only orders the queue and explains it.** Nothing is decided automatically, students never see it, and marks and the integrity score don't change.

**The queue also catches** attempts with replaced browser functions, checks gone silent, machine-like typing or a shared browser at the same time, even when they have no flags.

**Database** (the owner agreed to the new function; it is pushed only after a separate yes): `admin_review_cases_v2`.
- It is v1 plus a compact `signals` column per attempt: the Phase 6 facts Attempt insights already shows, computed by an internal helper. It also has the wider queue rule.
- Read-only, admins only.
- Without it, the site falls back to v1 and scores from the events alone.
- As usual: a rolled-back trial and the migration rules test.

**Similar answers:** the Results check runs for each exam that has pending cases and 5+ finished attempts, cached for 10 minutes. A partner who isn't in the queue is named, so the reviewer can send them from Results.

**Build steps:**
1. A pure `mappers/risk.js` with Node tests.
2. The migration and its trial.
3. The queue list, the sorting and the "Why" box.
4. Docs.

### Step 1: what was built (5 Dec 2026)

1. **Scoring:** `src/admin-v2/data/mappers/risk.js` (pure).
   - `scoreRisk({ events, signals, similarity })` gives the level and the kinds, strongest first, each with its reasons. It also gives a one-line summary for the list and a headline for the "Why" box.
   - `compareRisk` orders the pending cases. `NOT_COUNTED` is the fairness line under every explanation.
   - Flags from before Phase 2 have no duration, so for them the number of flags decides: no face 5+, looking away 10+.
   - Tests: `tests/admin-v2-risk.test.js` covers the examples above, every alert type and malformed facts.
2. **Database:** `supabase/migrations/20261214000100_review_risk.sql`. **Not pushed yet.**
   - `examlytic_attempt_signals` is internal (users can't call it). It computes an attempt's Attempt insights facts, and checks every value from the browser before reading it as a number, so a malformed payload can't break it.
   - `admin_review_cases_v2` is v1 plus `signals`, with the wider queue rule.
   - Trial `supabase/sql-tests/24_review_risk.test.sql`: 28 checks pass on live (rolled back). On live data it lists the same 39 cases as v1, in about 0.2 s.
3. **Data:** `src/admin-v2/data/reviews.js` asks for v2 and falls back to v1, which scores from the events alone.
   - Only the Review queue page adds Similar answers, through `data/risk.js` (per exam, cached for 10 minutes).
   - The sidebar badge, notifications and dashboard read the same list without it.
4. **Screens:**
   - The list shows the top two reasons on each case. The class moved up to the exam line.
   - The case opens with **"Why high / medium / low risk"** (`src/admin-v2/pages/review-queue/RiskWhy.jsx`). It replaces the "Why it was flagged" chips.
   - The Priority pill left the exam line, because the box shows the level.

### Still to do (step 1)
- **Owner:** say yes to the push, then test the Review queue.
- **Fixed and pushed 5 Dec 2026 (owner's OK): crafted browser data could hide or blank the review screens.**
  - Database: `admin_attempt_summary_v1` read some typing values without checking them, so one malformed value (for example `"bursts": "x"`) made Attempt insights fail for that attempt. Migration `20261213000200_attempt_summary_guard.sql` checks each value first. Trial `25_attempt_summary_guard.test.sql`: 17 checks pass, and all 93 live attempts give the identical result.
  - Page: a snapshot field or log detail sent as an object (camera name, platform, user agent, message…) was put on screen as-is, which blanks the whole admin. `mappers/insights.js` and `mappers/attemptLogs.js` now show only text and numbers (`tests/admin-v2-crafted-telemetry.test.js`).
  - Safety net: `components/SectionBoundary.jsx` wraps every section that shows browser data, so if one still fails, only that section shows an error.

---

## Before going live (from `docs/WHATS-LEFT.md`)
- M0: one attempt per exam, enforced on the server. Built and pushed on 5 Dec 2026 (migration `20261212000100`, trial `22_one_attempt_per_exam.test.sql`). Details in `docs/ISSUES.md` M0.
- Set `is_tester` to false on the test accounts.
- Rotate the Groq key and reset the database password.

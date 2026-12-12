# Software Testing handoff (Examlytic)

Written 2026-12-12 when the first session was stopped on request. **Read all of this before writing any code.**

**Status in one line:** the research and the test plan are finished and agreed. **No test code has been written yet**, and nothing has been run. Every test below is "not started".

## Who and where

- **Student:** Chaitanya (Shlok's classmate), working on Shlok's laptop. The project under test is **Examlytic**, which is Shlok's and Chaitanya's app (this repository).
- **Memory:** don't save Chaitanya's name or details to Claude's memory on Shlok's machine. The user asked for this.
- **Branches:**
  - This handoff branch, `software-testing`, was made from **`chaitanya-testing`**.
  - `chaitanya-testing` was made from `student-ui-revamp` at commit `c7847fa5`, and had no commits of its own.
  - So `software-testing` = `student-ui-revamp` + this file.
- **Never merge anything into `main`.**

---

## A. The assignment

Everything the user said about it, quoted:

> "i have got a exam. in which we have been told to choose your best project so far and do tests on that."
>
> "my exam subjest is Software Testing and Quality Assurance."
>
> "i have a spread sheet in which people have done tests in there best website app according to they."
>
> "we can only do 6 tests. the tests we are gonna choose for our project should be impressive."
>
> "in chaitanya field u can see there are tests but we are gonna remove them anyway."
>
> "u dont have to take inspiration from other peoples. u can do your own unique tests but 5 tests should be of Selenium test 6 should be of cypress and one more of load testing using JMeter."
>
> "this tests should also help our app in testing so test things which are helpfull for our own cheating and all."
> This was read as: test the app's **anti-cheating** features.

The stop request named the subject "Software Testing and Assurance", and the user first called it "Software Testing and Quality Assurance". It said the task is "we must choose our best project and do 6 types of testing on it".

**Format rules, from the class spreadsheet:**
- **Spreadsheet:** https://docs.google.com/spreadsheets/d/1cK438p1255PVi3RmzHbMiuS019DCoLYG/edit?gid=37848968
- **Columns:** `ROLL NO.`, `NAME OF STUDENT`, `Test case 1` … `Test case 6`, `Load testing`.
- **What the class does:** test cases 1–5 are Selenium, test case 6 is Cypress, and the `Load testing` column is Apache JMeter.
- **Titles:** each cell holds a test title, usually ending in "- Selenium" or "(Cypress)".
- **Chaitanya's current row:** library management tests, identical to another student's row. It will be replaced with the titles in section B.

**Not told yet. Ask the user:**
- What has to be handed in: report, screenshots, test case table, video, code.
- The deadline.
- Any report format.
- Whether the real Supabase project may be used, or only a local stand-in (see section F).

---

## B. The 7 tests (5 Selenium, 1 Cypress, 1 JMeter load test)

The final list was agreed in this order. The titles are exactly as they go into the spreadsheet.

**Shared facts for every test**
- **Status:** none of these has any code or results yet.
- **Paths:** all planned, none created.
- **Planned Selenium layout:** a Maven project at `qa/selenium/`, with tests in `qa/selenium/src/test/java/com/examlytic/qa/` and `qa/selenium/testng.xml`.
- **Selenium command (planned):** `cd qa/selenium && mvn test`, or one class with `mvn test -Dtest=<ClassName>`.
- **Versions:** Selenium 4.x with TestNG 7.x. Pick the latest stable; Selenium Manager downloads chromedriver by itself. Java 23.0.1, Maven 3.9.16 and Chrome 158 are installed on this Mac.

### Test case 1 (Selenium + TestNG)
**Title:** Exam Code Validation using Equivalence Partitioning & Boundary Value Analysis (Data-Driven: 6/7/8 characters, letters/digits/symbols, lowercase, pasted code with dash, expired and wrong codes)

- **Why this test:** students sign in with Google only (`signInWithOAuth` in `src/Pages/Login.jsx`), so there's no password field to test. The exam code is the real input a student types, so it shows both techniques on a real field. A TestNG `@DataProvider` runs all cases from one table.
- **Part of the app:**
  - `/examcode`: `src/Pages/Examcode.jsx` and `src/student/pages/examCodeInput.js`.
  - Code format: 3 letters, a dash, then 4 letters or digits (`PHY-7K2Q`), so 7 characters.
  - Server: `resolve_exam_code_v1`, which allows 10 wrong codes in 10 minutes (migration `20261207000100`).
- **Planned file:** `ExamCodeValidationTest.java`

**Planned cases.** Expected results come from reading the code. Check each against the running app.

| ID | Input | Class | Expected |
|---|---|---|---|
| TC1.1 | (empty) | invalid: empty | "Enter the exam code your teacher gave you." |
| TC1.2 | `PHY7K2` (6) | boundary: length − 1 | "That code is too short. Exam codes have 7 characters, like PHY-7K2Q." |
| TC1.3 | `PHY7K2Q` (7) | boundary: exact length | Found, then "Taking you to the device check…", then `/diagnostics/<examId>` |
| TC1.4 | `PHY7K2QX` (8) | boundary: length + 1 | Input stops at 7 (`PHY-7K2Q`), so it's accepted |
| TC1.5 | `phy-7k2q` | lowercase | Changed to uppercase and accepted |
| TC1.6 | `PHY-7K2Q` pasted | with dash | Accepted |
| TC1.7 | `12ABCDE` | digits in the letter part | Digits dropped (`ABC-DE`), so "too short" |
| TC1.8 | `PH!-7K@Q` | symbols | Symbols dropped, so "too short" |
| TC1.9 | `ZZZ-9999` | valid format, unknown code | "We couldn't find an exam with that code…" |
| TC1.10 | code of an ended exam | expired | Goes to `/exam/<id>/blocked` with the "ended" message |
| TC1.11 | 11 wrong codes in a row | rate limit boundary (10 allowed) | "Too many wrong codes." banner |
| TC1.12 | pasted exam link with an exam id | link | "Using the exam link you pasted." Accepted |

### Test case 2 (Selenium)
**Title:** Injection Security: SQL Injection & XSS Payloads in Exam Code, Written Answers & Notes Rejected or Safely Displayed to Teacher

- **Why this test:** written answers are later shown to the teacher. A script hidden in an answer would run on the teacher's screen, which is stored XSS.
- **Part of the app:**
  - The exam code input.
  - Written answers and the notes pad: `src/Pages/ExamAttempt.jsx`.
  - The done page answer review: `get_my_answer_sheet_v1` in `src/Pages/Examdone.jsx`.
  - The admin attempt view, if it can be rendered: `admin_attempt_detail_v1`.
  - Finding so far: `src/` has no `dangerouslySetInnerHTML` or `innerHTML`, so React escapes output. The test should prove that holds.
- **Planned file:** `InjectionSecurityTest.java`

**Planned cases**

| ID | Case | Expected |
|---|---|---|
| TC2.1 | `' OR 1=1 --` as the exam code | Cleaned to `OR`, so "too short". No request reaches the server |
| TC2.2 | `<script>alert(1)</script>` as the exam code | Becomes `SCR-IPTA`, so "not found". No alert pops up |
| TC2.3 | `<img src=x onerror="window.__xss=1">` in a written answer and in notes, then submit | Saved exactly as typed (plain text). `window.__xss` stays undefined |
| TC2.4 | Same answer shown on the done page review, and the teacher view if possible | Shown as visible text. No script runs |
| TC2.5 | Server error text | Never shows raw SQL or a stack trace to the student |

### Test case 3 (Selenium)
**Title:** Timer Tampering: Refresh, Browser Clock Change & Submit After Deadline Rejected (Boundary Value Analysis)

- **Why this test:** it's the main anti-cheating rule, that a student can't buy extra time.
- **Part of the app**
  - `src/Pages/ExamAttempt.jsx` lines ~760–1100: start or resume. A refresh resumes the same attempt with the time left, taken from the server's `started_at`.
  - Line ~1213: the timer. Line ~1806: `handleSubmit`. Line ~1910: the expired handling.
- **Server rule:** `submit_student_exam_attempt_v2` in `supabase/migrations/20261129000300_marks_results_grading.sql` rejects submits when `now > started_at + duration + 1 minute`. It returns `{success:false, status:'expired', error:'EXAM_EXPIRED'}`.
- **Finding to show:** the timer on screen is worked out from the **browser's clock** (`Date.now()`) minus the server's `started_at`. Setting the computer's clock back makes the screen show extra time, but the server still rejects the late submit. Report this as a finding.
- **Planned method:** fake the browser clock with ChromeDriver `executeCdpCommand("Page.addScriptToEvaluateOnNewDocument", …)` so `Date` runs behind. For exact boundary tests, the stand-in backend needs a frozen server clock.
- **Planned file:** `TimerTamperingTest.java`

**Planned cases**

| ID | Case | Expected |
|---|---|---|
| TC3.1 | Start the exam, wait, refresh | Same attempt id. Time left keeps counting down; it doesn't reset to the full time |
| TC3.2 | Browser clock set 30 min back | The screen may show more time (finding), but the server deadline is unchanged |
| TC3.3 | Submit at deadline + 59 s | Accepted (completed) |
| TC3.4 | Submit at exactly deadline + 60 s | Accepted (rule is `>`) |
| TC3.5 | Submit at deadline + 61 s | Rejected `EXAM_EXPIRED`. The UI shows expired, not "submitted" |
| TC3.6 | Open an exam whose time already ran out | Goes to the done page as expired. No fresh attempt |

### Test case 4 (Selenium)
**Title:** Pre-Exam Gate: Device Check Blocks Missing Camera/Mic & Scheduled/Unassigned Exam Blocking (Equivalence Partitioning)

- **Why this test:** a student must not enter without a working camera, or when the exam isn't open or isn't assigned to them.
- **Part of the app**
  - `/diagnostics/:examCode`: `src/Pages/Diagnostics.jsx` and `src/student/pages/deviceCheckRows.js`.
  - `/exam/:id/blocked`: `src/Pages/ExamBlocked.jsx`.
  - `src/Components/ExamStatusCheck.jsx`: the `availability` values are `open | locked | draft | closed | scheduled | ended | archived | missing`, plus `not_assigned`.
- **Chrome options**
  - Fake camera and mic: `--use-fake-ui-for-media-stream --use-fake-device-for-media-stream`.
  - Blocked camera: Chrome pref `profile.default_content_setting_values.media_stream_camera = 2`.
  - Screen share in automation is untested. Try `--auto-select-desktop-capture-source="Entire screen"`. On macOS Chrome may need Screen Recording permission.
- **Planned file:** `PreExamGateTest.java`

**Planned cases**

| ID | Case | Expected |
|---|---|---|
| TC4.1 | Camera blocked | Camera tile fails and Continue stays disabled, with a reason |
| TC4.2 | Mic blocked | Same, for the microphone |
| TC4.3 | Fake camera and mic allowed (and screen, if automatable) | Checks pass and Continue is enabled |
| TC4.4–4.9 | Exam state: scheduled, ended, closed, draft, not_assigned, missing (one per partition) | Blocked page with that state's single clear message. `scheduled` shows the opens-in countdown |
| TC4.10 | Open exam typed straight into `/exam/<id>` | Intro page loads (the valid partition) |

### Test case 5 (Selenium)
**Title:** Access Control & Session Security: Student Blocked from Admin Pages, Token Tampering & Logout Across Tabs

- **Part of the app**
  - `src/App.jsx`: `ProtectedRoute`. A logged-out user goes to `/login`; the wrong role goes to `/examcode` or `/admin`.
  - `src/context/AuthProvider.jsx`: the role is read from `public.users` by the user id in the stored session.
- **Session storage:** supabase-js keeps the session in localStorage under `sb-<first part of the Supabase host>-auth-token`.
- **Open question:** the `public.users` read policy isn't in `supabase/migrations/`; it was made in the dashboard.
  - If students can read the admin's row, then changing `user.id` in localStorage to an admin's id makes the admin UI appear.
  - The data would still be protected by the server-side `examlytic_is_admin()` check.
  - Check the real policy (read-only) with the owner's OK.
- **Planned file:** `AccessControlSessionTest.java`

**Planned cases**

| ID | Case | Expected |
|---|---|---|
| TC5.1 | Logged out, open `/examcode` and `/admin` | Redirect to `/login` |
| TC5.2 | Student opens `/admin`, `/admin/exams/new`, `/create-exam` | Redirect to `/examcode` |
| TC5.3 | Edit the JWT payload in localStorage (`role: admin`, another `sub`) | Server rejects the token (401). No admin UI or data |
| TC5.4 | Change the stored `user.id` to an admin's id | No admin UI. Depends on the real users policy (above) |
| TC5.5 | Expired session with a bad refresh token | Sent to `/login` |
| TC5.6 | Two tabs, log out in tab 1 | Tab 2 goes to `/login` (supabase-js shares the sign-out between tabs) |

### Test case 6 (Cypress)
**Title:** Answer Key Leak & Network Failure: Verify No Correct Answers in API Response, Duplicate Submit Lock & Offline/500 Error Handling (cy.intercept)

- **Why Cypress:** it can read and fake network traffic (`cy.intercept`), which Selenium can't do easily.
- **Part of the app**
  - Questions come only from `get_student_exam_questions_v1` (`src/services/examService.js`, `fetchExamDetails`).
  - If that function is missing, the app falls back to `exams.select('*')`. The real database blocks that read, because migration `20261130000100` takes away read access to the `questions` column.
  - Saving answers: `save_student_answers_v1`.
  - Submitting: `submit_student_exam_attempt_v2`, then v1. A second submit returns `already_submitted: true`.
- **Tool:** Cypress 16.5.1 is already in this Mac's Cypress cache. It isn't in `package.json`. The plan was a separate `qa/cypress/package.json` so the app's dependencies stay unchanged.
- **Planned files:** `qa/cypress/cypress.config.js` and `qa/cypress/e2e/answer-key-network.cy.js`
- **Planned command:** `cd qa/cypress && npx cypress run`

**Planned cases**

| ID | Case | Expected |
|---|---|---|
| TC6.1 | Watch the questions response | No answer key fields (`correct_answer`, `correctAnswer`, `answer`, `answer_key`, …) |
| TC6.2 | Every request the exam page makes | Never asks for the `questions` column or `select=*` on `exams` while the function exists |
| TC6.3 | Questions function reported missing (fake 404, `PGRST202`) and the fallback refused | Clean error. Nothing exposed |
| TC6.4 | Click Submit twice quickly | Exactly one submit request; second result `already_submitted` |
| TC6.5 | Answer save returns 500, or the network is cut (`forceNetworkError`) | Save or offline warning shown. Answers kept on the page, then saved when the network is back |
| TC6.6 | Submit returns 500 | "Submit failed" with a retry. Retry succeeds |
| TC6.7 | Optional live mode | With real test credentials in env vars, call the real function with `cy.request` and check no keys come back |

### Load testing (Apache JMeter)
**Title:** 100 Students Start & Submit an Exam at Once: Load, Spike & Heartbeat Stress with Pass Limits (95% under 1s, errors under 1%)

- **Why this test:** in a real exam, everyone starts in the same minute and then sends a heartbeat every 15 s (`HEARTBEAT_INTERVAL_MS`). That's when the app is most likely to fail.
- **Planned flow per virtual student:**
  1. `resolve_exam_code_v1`
  2. `get_my_attempt_access_v1`
  3. Create the attempt (insert into `exam_attempts`)
  4. `get_student_exam_questions_v1`
  5. Heartbeats: `record_student_heartbeat_v2`
  6. `save_student_answers_v1`
  7. `submit_student_exam_attempt_v2`
- **Three thread groups:**
  - Load: 100 users, 60 s ramp.
  - Spike: 100 users in 5 s.
  - Heartbeat stress: a long loop.
- **Pass limits:**
  - A Duration Assertion of 1000 ms.
  - A check after the run, reading the `.jtl` file: 95th percentile under 1000 ms and errors under 1%.
- **Tool:** Apache JMeter isn't installed. Install it with `brew install jmeter`.
- **Planned files:**
  - `qa/jmeter/exam-rush.jmx`
  - `qa/jmeter/users.csv` (one test token per virtual student; never real ones)
  - `qa/jmeter/check-thresholds` script
- **Planned command:** `jmeter -n -t qa/jmeter/exam-rush.jmx -l qa/jmeter/results.jtl -e -o qa/jmeter/report`
- **Warning:** don't run 100 users against the real Supabase project without the owner's (Shlok's) OK. Use the local stand-in or a separate test project.

---

## C. The plan

`~/.claude/plans/` doesn't exist, so there's no plan file. This was the plan:

1. ✅ Read the class spreadsheet and see what tests everyone did.
2. ✅ Suggest impressive tests. Revised three times with the user; the final list is in section B.
3. ✅ Create the branch `chaitanya-testing` from `student-ui-revamp`.
4. ✅ Map every Supabase call the student pages make (the list is in section D).
5. ⏳ **Next when stopped:** read the real SQL for `resolve_exam_code_v1` (rate limit, availability values), `get_exam_public_info_v1`, `get_my_attempt_access_v1`, `get_student_exam_questions_v1`, `get_my_exam_result_v1` and `get_my_answer_sheet_v1`, so the stand-in returns the same data shapes.
6. ⬜ Build the stand-in backend `qa/mock-backend/server.mjs`: plain Node `http`, no packages (details in section D).
7. ⬜ Start the app against it on port 5199.
8. ⬜ Write the 5 Selenium tests (Maven + TestNG) and run them until they pass. A failure that is a **real app bug** is reported, not hidden.
9. ⬜ Write the Cypress test and run it.
10. ⬜ Install JMeter, write the `.jmx`, run it against the stand-in, check the limits.
11. ⬜ Write `qa/run-all.sh`: start the stand-in and the app, run all three, stop everything.
12. ⬜ Write `TESTING.md`: the context, the method, how to run, each test case with expected and actual results and pass/fail.
13. ⬜ Commit and push to the testing branch. The user allowed pushing without asking for that branch.
14. ⬜ Ask the user what has to be handed in (report, screenshots, video) and prepare it.

---

## D. How the work was set up

**Installed on this Mac:**
- Java 23.0.1, Maven 3.9.16 and Node v25.2.0
- Chrome 158.0.8127.108
- Cypress 16.5.1 binary (`~/Library/Caches/Cypress`)
- **Not installed:** JMeter

**Changes so far:**
- Nothing was installed, and no package was added to `package.json`.
- No config file was made or changed.
- No test accounts or test data were created.
- The real Supabase database was **not** touched.

**Planned approach: a local stand-in for Supabase.** Students sign in only with Google, and Google blocks automated browsers, so the tests can't click "Sign in with Google". The plan was:

1. **The stand-in.** Run `qa/mock-backend/server.mjs` on `http://localhost:54329`. It answers like Supabase and copies the real database rules from `supabase/migrations/`. It also has test-only control routes: `/__test/reset`, `/__test/scenario` (exam states, attempts, a frozen server clock) and `/__test/log` (to check what the app sent).
2. **The app.** Start it against the stand-in. Real environment variables override `.env` in Vite, and `.env` stays untouched:
   ```bash
   VITE_SUPABASE_URL=http://localhost:54329 VITE_SUPABASE_ANON_KEY=qa-anon-key VITE_FACE_SERVICE_URL= npx vite --port 5199
   ```
3. **The login.** Tests sign in by writing a test session into localStorage under the key `sb-localhost-auth-token`. It's a JSON object with `access_token`, `refresh_token`, `expires_at` and `user`. The token is a JWT signed with a test-only secret, which the stand-in checks (tampered → 401).
4. **What the stand-in must answer.** Found by searching the student pages:

   **Auth**
   - `GET /auth/v1/health`
   - `GET /auth/v1/user`
   - `POST /auth/v1/logout`
   - `POST /auth/v1/token?grant_type=refresh_token`

   **Tables**
   - `users`: select, upsert
   - `exams`: select columns. The `questions` column must be refused.
   - `exam_attempts`: select with `eq`, `is.null`, `or=(…)`, `order` and `limit`; insert with the one-attempt rule (errors `ATTEMPT_IN_PROGRESS` and `ALREADY_ATTEMPTED:<status>`); update.
   - `exam_logs`, `exam_flags`: insert.

   **RPCs**
   - `resolve_exam_code_v1`
   - `get_exam_public_info_v1`
   - `get_my_attempt_access_v1`
   - `get_student_exam_questions_v1`
   - `save_student_answers_v1`
   - `record_student_heartbeat_v2`
   - `record_attempt_telemetry_v1`
   - `record_exam_consent_v1`
   - `submit_student_exam_attempt_v2` (deadline + 1 minute)
   - `get_my_exam_result_v1`
   - `get_my_answer_sheet_v1`
   - `get_workspace_branding_v1`

   **Everything else**
   - Any other function returns 404 `PGRST202`, so the app uses its fallbacks.
   - `functions/v1/*` returns an error. The realtime socket may just fail.

   **Response format**
   - `Accept: application/vnd.pgrst.object+json` means return one object; 406 `PGRST116` when there isn't exactly one row.
5. **The test exam.** Its config turns webcam AI checks off (`webcam_proctoring: false`, through `serializeExamConfig` in `src/utils/examConfig.js`). That stops the TensorFlow models from loading and slowing the tests.
6. **Run order:** start the stand-in, then the app, then `mvn test`, then `npx cypress run`, then JMeter, then stop both servers.
7. **Not needed:** the face service (an empty `VITE_FACE_SERVICE_URL` turns it off) and Cloudinary (a failed upload only shows a warning).

**Honesty note for the report:** these are end-to-end tests of the real app against a stand-in backend that copies the real rules. The rules inside the real database are separately covered by the repo's own SQL tests (`supabase/sql-tests/`) and `npm test`.

---

## E. Decisions and agreements

**Test choices**
- **Final list:** 5 Selenium + 1 Cypress + 1 JMeter, the titles in section B (approved: "okay this is done").
- **Project:** Examlytic, testing its anti-cheating features ("test things which are helpfull for our own cheating").
- **Originality:** the tests don't have to copy other students ("u can do your own unique tests").
- **Earlier ideas dropped**
  - "Core business rule boundary testing" — it overlapped with Timer Tampering.
  - "Proctoring event detection" (tab switch and similar) — the user didn't pick it.
  - A test for two windows editing the same record, and a separate cross-browser test — the user chose others. Cross-browser can still be a TestNG setting.
- **Two of the user's picks were adapted:**
  - **Login → exam code:** login validation became exam code validation, because the app has Google sign-in only.
  - **Injection security narrowed:** it now covers SQL injection and XSS only; protected routes moved to test 5.

**Git and privacy**
- **Branch name:** "chaitanya testing or smtg like that". It became `chaitanya-testing`, then `software-testing` for this handoff.
- **Pushing:** the user allowed pushing the testing branch without asking, and asked for a commit message or `.md` file that explains everything.
- **Memory:** don't save Chaitanya's name or details to Claude's memory.

**Standing rules from the repo owner (Shlok), still in force**
- Never merge or push to `main`.
- New database objects or changes need the owner's approval.
- Never commit `.env` or keys.

---

## F. Problems and open questions

1. **Real app finding (to confirm in test 3).** The exam timer on screen uses the student's computer clock. Changing the clock shows the wrong time left. The server still enforces the real deadline plus 1 minute.
2. **Open security question (test 5).** The `public.users` read policy isn't in the migrations. Students might be able to read admin rows, which would let a tampered `user.id` show the admin UI.
3. **Screen share in automation** is unknown on macOS (Chrome may need Screen Recording permission). It may limit TC4.3.
4. **JMeter** isn't installed yet.
5. **Questions for the user**
   - What has to be handed in: report, screenshots, test case table, video?
   - What's the deadline?
   - Any format rules?
   - May tests use the real Supabase project with test accounts, or only the local stand-in?
   - Is the load test against real Supabase allowed (it needs Shlok's OK)?

No tests have run, so there are no failures or flaky tests yet.

---

## G. The report

No report or `TESTING.md` exists yet. Planned sections:
1. Context and project
2. Test strategy and techniques
3. Environment and how to run
4. Test case table, one table per test (ID, title, steps, expected, actual, pass/fail)
5. Results and screenshots
6. Findings and bugs
7. Conclusion

None of these are written.

---

## H. Next steps for the next worker

1. Read this file and `CLAUDE.md`.
2. Ask the user for the deliverables, the deadline and the format.
3. Ask the user whether only the local stand-in is used, or a real test Supabase project.
4. Work on this branch (`software-testing`). Never merge into `main`.
5. Do step 5 of the plan (section C): read the SQL of the listed functions in `supabase/migrations/`.
6. Build `qa/mock-backend/server.mjs`, start the app against it (command in section D), and check by hand that `/examcode` loads with an injected session.
7. Write and run test case 1, the simplest one, to prove the setup works. Then do tests 4, 5, 2 and 3.
8. Write the Cypress test case 6.
9. Run `brew install jmeter`, then write and run the load test.
10. Write `qa/run-all.sh` and `TESTING.md` (the report), with real results and screenshots.
11. Commit and push to this branch.

---

## I. Files created or changed in this session

The testing session created **only this file**. Output when it was written, on branch `chaitanya-testing`:

```
$ git status --short
(nothing: working tree clean)

$ git diff --stat
(nothing)
```

After adding this file: `git status --short` shows `?? docs/software-testing/HANDOFF.md`.

Earlier in the same Claude session, before the testing work and on `student-ui-revamp`, Shlok's student UI redesign was committed and pushed. That work has nothing to do with testing:
- `4ab1066f` Student UI revamp: exam code, device check, rules, blocked page, loader
- `c7847fa5` docs: put the student UI redesign in the backlog and list what's left

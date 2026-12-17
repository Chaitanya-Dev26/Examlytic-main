# Examlytic – Test Plan

## 1. Scope
**In scope:** student sign-in (Google OAuth entry), route protection, exam-code entry, exam start/timer/refresh-resume/submit rules, retakes, proctoring violations (as visible to admin), admin exam/question management, device gating (phone/tablet/narrow window).
**Out of scope:** real Google OAuth, real Supabase DB/edge functions, LiveKit streaming, face-service accuracy (covered by the existing `face-service` pytest), load/performance testing.

## 2. Approach
| Level | Tool | Target |
|---|---|---|
| Unit (white-box) | Jest (ESM) | Pure logic: grading, timer/submit rules, exam-code validation, question validation, config parsing, device gate |
| Existing regression | `node --test` (`npm test` in repo root) | Pre-existing project tests |
| UI / E2E (black-box, stubbed backend) | Cypress, `cy.intercept` stubs every Supabase call | Student & admin flows at 3 viewports |
| Cross-browser smoke | Selenium WebDriver (JS) | Page load + key UI per browser |
| Manual / exploratory | `test-cases.xlsx` | Flows needing real camera, fullscreen, DB |

Techniques: boundary-value analysis (timer deadline, marks 1–100, code length 7), equivalence partitioning (valid/invalid codes), state-transition (attempt: in_progress → submitted/expired/terminated), negative testing, regression after each change.

## 3. Environments
Local Vite dev server (port 5199) with a **fake Supabase URL** (`http://127.0.0.1:54321`); the real database is never contacted. Node 25, macOS.

## 4. Browsers / Devices
Chrome (automated, Selenium + Cypress/Electron-Chrome), Safari (Selenium, needs `safaridriver --enable`), Firefox (not installed here → not run). Viewports: iPhone X (375×812), iPad 2 (768×1024), Desktop 1280×800, with matching user agents.

## 5. Entry criteria
Build starts (`npm run dev`); `npm install` complete in root and `qa/`; test data/stubs available.
## 6. Exit criteria
100 % of automated tests pass; no open Critical/High defects; all P1 manual cases executed; summary report published.

## 7. STLC phases
1. **Requirement analysis** – read routes/pages/services and migration comments.
2. **Test planning** – this document.
3. **Test-case design** – `test-cases.xlsx`, Jest/Cypress/Selenium specs.
4. **Environment setup** – stubbed dev server, `qa/package.json`.
5. **Execution** – `npm run qa`; defects logged per bug life cycle (New → Open → Fixed → Retest → Closed).
6. **Closure** – `test-summary-report.md`.

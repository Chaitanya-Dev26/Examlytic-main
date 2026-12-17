# Test Summary Report – Examlytic (2026-12-18)

Environment: macOS, Node 25, local Vite dev server with stubbed Supabase. Branch `qa-suite`.

| Suite | Total | Passed | Failed | Pass rate |
|---|---|---|---|---|
| Existing `npm test` (node --test) | 729 | 729 | 0 | 100 % |
| Jest unit tests | 38 | 38 | 0 | 100 % |
| Cypress E2E (4 specs × 3 viewports) | 31 | 31 | 0 | 100 % |
| Selenium smoke – Chrome | 6 | 6 | 0 | 100 % |
| Selenium – Safari | – | – | – | Skipped: "Allow Remote Automation" not enabled (needs user/sudo) |
| Selenium – Firefox | – | – | – | Skipped: Firefox not installed |
| Manual test cases (xlsx) | 43 | 33 Pass (backed by automated tests) | 0 | 10 Not Run (need real camera/DB/Google) |

Cypress per viewport: mobile iphone-x 9, tablet ipad-2 9, desktop 1280×800 13.
Defects: 0 (see bug-reports.md). Limitations: exam attempt page, proctoring and real login are not covered end-to-end (need camera/real backend); admin E2E checks are shallow (shell loads, no redirect, no real network).

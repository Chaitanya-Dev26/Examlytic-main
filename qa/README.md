# Examlytic QA suite

Everything runs against a local Vite dev server pointed at a **fake Supabase URL**; all backend calls are stubbed. The real database is never touched.

```bash
npm --prefix qa install      # once
npm run qa                   # from repo root: Jest + Cypress + Selenium
# or individually (from qa/):
npm run test:unit            # Jest (38 tests)
npm run test:e2e             # Cypress, iphone-x / ipad-2 / 1280x800, headless
npm run test:selenium        # Selenium; QA_BROWSERS=chrome,safari,firefox (default tries all, skips unavailable)
npm run test:app             # existing project tests
```
Safari needs: Safari → Settings → Developer → *Allow Remote Automation* (or `sudo safaridriver --enable`). Firefox must be installed.
Regenerate the test-case sheet: `python3 -m venv v && v/bin/pip install openpyxl && v/bin/python scripts/make_test_cases.py`.

Docs: `docs/test-plan.md`, `docs/test-cases.xlsx`, `docs/bug-reports.md`, `docs/test-summary-report.md`.

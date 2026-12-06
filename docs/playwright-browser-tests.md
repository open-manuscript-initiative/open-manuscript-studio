# Playwright browser tests

Open Manuscript Studio uses Playwright for deterministic browser-level smoke tests. The initial gate covers Chromium on a desktop viewport and Chromium with a Pixel 7 viewport. This matches the main rendering engines used by the hosted Studio, Windows WebView2 and Android while keeping pull-request feedback reasonably fast.

## Covered journeys

- public login, authenticated editor entry and logout;
- full-screen manuscript menu and the publication editor;
- publication-editor ribbon controls and document canvas;
- responsive login and editor layout without horizontal overflow;
- desktop selection panels without internal scrolling, pointer and keyboard move/resize to the viewport edges, explicit pinning at the current position, retained text selection, remembered placement after reload, viewport clamping and mobile layout isolation;
- release accessibility invariants on desktop and mobile viewports; and
- IndexedDB-backed unclosed-session recovery after a browser reload.

Authentication endpoints are intercepted inside the browser context. Tests therefore require neither a reusable account nor a database, and they never contact the production API. Any previously unknown `/api/` request receives a test-only 404 and is reported by the scenario so newly introduced dependencies cannot pass silently.

## Local commands

Install dependencies and the pinned Chromium headless shell once:

```bash
npm ci
npm run playwright:install
```

Run the suite:

```bash
npm run test:e2e
```

For investigation, use `npm run test:e2e:headed`, `npm run test:e2e:ui` or `npm run test:e2e:debug`. Open the last HTML report with `npm run test:e2e:report`.

Playwright starts Vite automatically on `127.0.0.1:5173`. To target an already running build, set `PLAYWRIGHT_BASE_URL`; in that mode Playwright does not start its own web server.

## CI diagnostics

The main Build job runs unit, server and production build checks once. Four independent browser smoke matrix jobs each run one Playwright shard with two workers (eight workers total); the matrix does not cancel other shards on failure. Existing explicit no-retry browser regression commands run in a separate mandatory job, unchanged. All browser jobs install pinned Chromium and start their own Vite development server; no production API or deployment secrets are used. A report job merges blob reports into one HTML artifact, including failed test results, and selects the newest available report per shard on partial reruns. Failed shards retain uniquely named diagnostic artifacts for 14 days. Production deployment requires Build, all smoke shards, the report job, strict regressions, collaboration and PostgreSQL gates to succeed.

GitHub-hosted runners supply the browser's runtime libraries. The workflows install the browser version matching the lockfile without `--with-deps`, so an Ubuntu mirror or DNS outage while downloading additional system fonts cannot block browser setup. Browser startup and all test gates remain mandatory. For a minimal local Linux system that lacks the runtime libraries, use `npx playwright install --with-deps --only-shell chromium`.

The test configuration retries failed cases twice in CI. A trace is captured on the first retry; screenshots and videos are retained only for failures.


## 1.0 hardening scenarios

The release-specific browser gates are:

```bash
npm run test:release-accessibility
npm run test:release-recovery:e2e
```

The accessibility gate checks labels, interactive accessible names, dialog
naming, image alt attributes, duplicate IDs, tabindex policy and a keyboard-only
login/menu path. The recovery gate edits a real manuscript surface, waits for
the debounced IndexedDB snapshot and requires the edited state to survive an
application reload.

These tests are regression evidence. They do not replace manual screen-reader
or platform assistive-technology acceptance where that is required for a
release.

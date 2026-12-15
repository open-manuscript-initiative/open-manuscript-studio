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

The compile job runs unit, server and production build checks once. Four smoke jobs each run a Playwright shard with two workers. The report job merges their blob reports into one HTML artifact, including failed results, and selects the newest report per shard on partial reruns.

Four separate **Browser regressions** jobs use one worker each and zero retries. The groups balance the measured run times of the strict checks. The two longest publication groups run on different machines.

| Suite | Coverage |
| --- | --- |
| `provenance` | JATS transfer, print validation, PDF provenance, response budgets and Office recovery |
| `print` | Cover workspace, print production and the slower-CPU typing stress run |
| `editor` | Publication editing, selection, layout, formatting and the normal typing run |
| `delivery` | Contributor forms, local processing, delivery and remote compute policy |

Each job installs pinned Chromium and starts its own Vite server without production credentials. A failure leaves the other suites running. Failed strict suites store diagnostics for 14 days under `playwright-diagnostics-strict-<suite>-<attempt>`. A failed suite can be rerun independently. The required Build check waits for every suite, smoke shard and other existing gate. Release evidence also requires all four strict suite results.

GitHub-hosted runners supply the browser's runtime libraries. The workflows install the browser version matching the lockfile without `--with-deps`, so an Ubuntu mirror or DNS outage while downloading additional system fonts cannot block browser setup. Browser startup and all test gates remain mandatory. For a minimal local Linux system that lacks the runtime libraries, use `npx playwright install --with-deps --only-shell chromium`.

Smoke tests retry failed cases twice in CI and capture a trace on the first retry. Both smoke and strict tests retain screenshots and videos only for failures.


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

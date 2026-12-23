# iOS / iPadOS CI evidence

PR and main CI run a Linux Playwright WebKit gate with iPhone, iPad portrait
and iPad landscape device profiles. The smoke checks authentication, accessibility,
touch navigation, text entry, viewport geometry and preservation of the live
editor state. This uses synthetic mocked API data and is **browser emulation**
rather than a native iOS test. Linux WebKit may report zero physical touch points; the tests verify the configured device profile and use Playwright touch input without overriding browser hardware properties. A failed assertion fails PR CI; no failure is
converted to success based on macOS availability.

The native Apple Silicon simulator **build** still runs daily on the default
branch and on manual request using macOS/Xcode, and is required on the exact
commit before generating an App Store Connect IPA in the manual iOS release
workflow. The simulator build produces a native app; it does not boot a device or
exercise native WKWebView, on-screen keyboards, native file pickers, entitlements,
signing, TestFlight or physical iPhone/iPad behavior. Those gates remain separate.
If macOS is unavailable, the native readiness evidence remains pending or failed,
not passed by the WebKit report. No native release is triggered by the daily
workflow.

Run the browser checks locally on Linux with:
```sh
npm ci
npx playwright install --with-deps webkit
npx playwright test --config=playwright.ios-webkit.config.ts --retries=0
```

If branch protection previously required the old iPhone / iPad simulator status,
a repository administrator must explicitly replace it with the new
`iPhone / iPad WebKit smoke (Linux)` status for daily development. Retain the
native release preflight; do not mark a cancelled native build successful.

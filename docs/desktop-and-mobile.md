# Open Manuscript Studio desktop and mobile builds

Open Manuscript Studio uses one React/Vite application for the web and native shells. The native application layer is implemented with Tauri 2.

## Architecture

The web application remains the canonical Studio frontend. `src-tauri/` contains only the native shell and platform integration layer. This separation allows normal Studio development to continue without maintaining separate Windows, macOS, Linux, Android, iOS, or iPadOS application forks.

The OMI manuscript schema version is intentionally independent from the Studio application version. Studio currently supports the canonical OMI-SPEC-320@0.3.0 standalone working-file boundary. The earlier experimental 0.1 standalone representation is rejected rather than migrated because no production compatibility commitment was made for it. Compatibility guarantees begin with the stable production format boundary.

## Web development

```bash
npm ci
npm run dev
```

The existing web deployment is unchanged.

## Desktop development

Prerequisites:

- Node.js 24 or a compatible current release
- Rust stable
- the platform prerequisites required by Tauri 2

Run the native shell in development mode:

```bash
npm ci
npm run desktop:dev
```

Build an installer/package for the current operating system:

```bash
npm run desktop:build
```

Tauri places generated desktop bundles below `src-tauri/target/release/bundle/`.

Typical outputs are:

- Windows: MSI and/or NSIS installer
- Linux: AppImage and DEB packages when supported by the build host
- macOS: application bundle and DMG when supported by the build host

## Installing interface languages

Save your open manuscripts before changing installers. To move from the per-user Windows EXE to the machine-wide MSI, close Studio, uninstall the EXE with **Delete the application data** unchecked, then install the MSI. The default destination is Program Files. Reopen Studio under the original Windows account and check the language list, startup language and your saved files. The MSI does not automatically remove an existing EXE installation.

In the interactive Windows EXE, click or press Space to select one or more interface languages before Finish. Search by native name, Windows display name or language code. Search ignores case and accents. Filtering keeps the choices outside the results, and the counter shows the total number selected. Clear the search to review the full list.

Choose the startup language from the selected languages. Adding another language preserves the default. Removing the default selects the first remaining language. The language page uses the Windows locale where supported and English otherwise. Silent installations and updates skip this page.

The EXE saves only the selected interface codes and the default in the per-user `installer-ui-languages.txt` file. Studio also accepts the comma-separated list from older installers. Once saved in Studio, the device preferences take precedence on later launches. With no usable selection, including MSI, Store, Linux, macOS and mobile installs, Studio opens a local setup dialog before sign-in. A previously customized list is preselected on upgrade. The website keeps its existing language controls.

Choose one or more interface languages and a default. Reopen the last item in the language switcher on the sign-in page or use Settings to change the selection later. At least one language must remain. Manuscript, metadata, proofreading, hyphenation and translation preferences are separate.

The signed package retains its offline sources, so selecting fewer languages does not reduce the installer download. Studio unpacks the chosen catalogs into a dedicated device store. English remains the built-in fallback, even when hidden from the switcher. Languages with partial coverage reuse English strings and any available platform translations. The Play catalog is read at runtime. Missing or older local copies are refreshed from the bundle on use.

If language setup reports a failure, keep your selection and retry after checking the device's available storage. Studio records the new selection only after the pack transaction commits. The language store is separate from manuscript recovery. Removing application data would also remove the profile you are trying to preserve.

### How the upgrade is tested

During installation, Studio allows up to eight seconds for the pack database to open. It retries the complete transaction once for `AbortError`, `UnknownError` or `TimeoutError`, reusing the unpacked dictionaries. A late open cannot write an obsolete selection. Ordinary cache lookups retain their three-second deadline.

`npm run icons:generate` also builds the Windows bitmaps, the NSIS list and localized text from the shared setup translations, and the macOS disk image background. Run `npx playwright test e2e/ui-language-installation.spec.ts` to exercise first launch, switching, removal and failed writes. The migration case delays the first database open, aborts the first transaction, checks that the profile is still absent at the abort, then verifies both language packs and the startup language after a reload.

The Windows build tests the generated controls in `tests/installer-language-page.nsi`. On a clean runner, `tests/windows-installer.py` drives the packaged EXE, selects Hungarian and German, and checks the saved file. The test first launches the installed application with its normal startup arguments. Where the runner exposes the WebView2 accessibility tree, Windows UI Automation provides an additional Hungarian greeting check. The mandatory native Playwright check also verifies that greeting when UI Automation is unavailable.

`tests/windows-installed-ui.mjs` then attaches to the installed application's actual WebView2 using the shared native launch helper and a temporary loopback CDP listener. It checks the Hungarian login, the selected language list and stored preferences, switches to German, and closes the application normally. After reapplying the same EXE in silent update mode, the original installer selection must remain byte-identical while the same native profile must reopen in German. Missing native automation or failed assertions fail the Windows build. Failures report bounded page-error, request and bootstrap diagnostics. The test then uninstalls Studio.

Before the MSI and same-version EXE checks, `tests/windows-upgrade.py` performs a separate, blocking version-upgrade regression on the disposable Windows runner. The baseline is the public `v0.3.0-beta.13` Windows x64 setup EXE, pinned by SHA-256, with the historical reference manuscript pinned to that release's commit and Git blob. The candidate must have a newer registered version and different installed executable bytes. Neither installation is published by this step.

On the first launch of the pinned historical application, the WebView2 listener can open before the Studio page appears. The launcher waits up to 90 seconds for a Studio page in the loopback CDP target list. It reports elapsed time, the number of direct WebView2 children and page readiness without logging page titles or URLs. Only continuous connection refusal permits one fresh launch on a different port after clean shutdown, listener cleanup and policy removal. The same installation and profile remain in place. A second refusal, a lost listener or a timeout after the listener responds fails the job. After attaching, both Windows UI checks allow 20 seconds to find the live Studio document. They check its exact origin, loading state and native Tauri bridge together, even if Playwright still reports the initial blank URL. A timeout reports only fixed page states such as “blank” or “no native bridge”. The driver runs only once. Restarts, migration, installer checks and assertions are never replayed.

The test writes representative legacy language, manuscript-language, metadata-language and device-storage preferences into the old installed application's real WebView2 profile, plus a historical session record. It verifies those values and the restored autosaved manuscript after restarting the old app. It copies the historical OMI working file into the Windows Documents folder and a test-only app-data subfolder. After `/S /UPDATE /NS`, it checks both files byte-for-byte, verifies the migrated language chooser's existing selection and startup language, and checks the new login and another process restart. The candidate's OMI parser reopens both files; the recovered native IndexedDB session must retain its document identity, sections, notes and revision history identifiers and be autosaved again. No browser profile or native IPC is mocked in this upgrade test. A loopback-only WebView2 CDP listener is enabled for each test launch using temporary app-specific HKLM policy values on the disposable runner, removed in a finally block after shutdown. WebView2 150 and later ignore environment/HKCU browser-argument overrides for elevated hosts ([Microsoft WebView2 issue #5645](https://github.com/MicrosoftEdge/WebView2Feedback/issues/5645)). Existing policy values are never overwritten, no wildcard is used, no production binary is changed, and no live account is used. Missing native automation or failed migration fails the Windows build instead of becoming a warning. The test uninstalls and removes only its own disposable profile before the original round-trip tests.

The old profile also receives a synthetic research fixture generated with the RC13 serializers at `caa790b39a5e3edeaca70264e9ad0abcab340590`. The test checks the genealogy project and its active binding, the statistical dataset and analysis settings, and the archive source selection on both sides of the installation and after restart. Only the initial seed can create these databases. Subsequent reads verify every stored field and reopen the records with the candidate parsers. The browser test in `e2e/research-upgrade.spec.ts` also opens the family tree and analysis in the Studio interface before and after reload.

A separate blocking step, `tests/windows-msi-transition.py`, verifies an explicit two-step migration from the pinned official `v0.3.0-beta.13` x64 MSI (SHA-256 `2974f792b0317bd9f4415da464cd03873bab50544cf16822ad43f98899d1a724`) to the candidate EXE. It installs the MSI machine-wide under Program Files, seeds and restarts the historical native profile, removes only that MSI using `msiexec /x`, checks that the machine-wide registration and old executable are absent while the two manuscript files remain byte-identical, and installs the EXE per user. The existing native WebView2 migration, restored-session, OMI parser and restart checks run without reseeding after uninstall. This proves the explicit remove-then-install route; it does not claim that the EXE's built-in WiX migration wizard or Store updates are covered. A reboot-required MSI result fails this test rather than counting as success.

The reverse explicit transition, `tests/windows-exe-to-msi.py`, starts with the same pinned official EXE, uninstalls it with `/S` without deleting application data, verifies the removal and preserved documents, then installs the candidate MSI. It requires a single machine-wide registration matching the candidate's configured WiX version, different executable bytes, and no remaining NSIS uninstaller. The native profile, language migration, session, OMI files and second launch must all pass the existing regression checks. The test now proves that the historical HKCU install path remains after removal and requires the candidate MSI to ignore it, install under Program Files and pass the installed ACL guard. It does not erase the registry value, pass an explicit INSTALLDIR or change the runner's ACLs. A user-profile installation directory, unknown path or parallel registration fails the build. The two directions are independent, with fresh profiles and separate blocking CI steps.

A second blocking Windows step repeats the same pinned-baseline regression from a clean installation using `--mode interactive`. It explicitly selects Tauri's English “Do not uninstall” option in the real setup wizard, verifies that the uninstall option is unchecked, and rejects an unexpected installer language page or a missing/changed maintenance choice. Both the silent and interactive paths must independently preserve the native profile, local files and recovered session. The wizard is driven without `/S` or `/UPDATE`; `/NS` suppresses shortcut creation. The existing fresh-install and same-version checks still run afterwards.

A third blocking scenario (`--mode uninstall-first`) selects “Uninstall before installing” in the candidate's maintenance page. It drives only the historical `uninstall.exe` child belonging to that installer, requires the real “Delete the application data” checkbox to remain unchecked, and verifies that the old executable and registration have disappeared while both local manuscript files remain byte-identical **before** allowing the candidate installer to continue. The same native WebView2, profile migration, restored session, parser and restart checks then run without reseeding or copying any data back. Unknown maintenance controls, missing confirmation or unexpected data deletion fail the build. A small Windows unit suite covers the maintenance radio and retention checkbox guards.

A direct MSI-to-MSI upgrade also installs the pinned public MSI and then the candidate MSI using WiX's actual MajorUpgrade sequence, without explicitly uninstalling the old version first. The new machine-wide version must replace the old binary and registration, remain in Program Files, pass the ACL guard, and retain the same local documents, native preferences and session through restart.

**Machine-wide MSI installation security.** The previous Tauri WiX template automatically read both the NSIS default registry value and the MSI `InstallDir` value from HKCU. An earlier EXE-to-MSI CI run demonstrated that this caused a machine-wide install in a user's LocalAppData. Studio uses a minimally modified, checked-in [Tauri 2.13.0 WiX template](https://github.com/tauri-apps/tauri/blob/tauri-cli-v2.13.0/crates/tauri-bundler/src/bundle/windows/msi/main.wxs) (MIT license included) which removes both automatic INSTALLDIR searches. The default comes from the architecture-specific Program Files directory. The explicit administrator-selected installation path remains available; an earlier custom MSI directory is no longer automatically inherited from HKCU and must be explicitly selected if appropriate. Review the upstream template and update its recorded source/CLI pin together whenever upgrading the Tauri CLI.

The Windows CI checks the actual clean MSI installation and both upgrade paths into MSI. `tests/windows-msi-acl.ps1` checks the Program Files parent, installation directory and all installed descendants for trusted owners, non-null DACLs, no reparse points and no write/delete/ACL or ownership-changing grants to principals outside System, Administrators and TrustedInstaller. It is a conservative ACL guard, not a full effective-access or custom-directory security certification. The test includes a valid read/execute descriptor and eight unsafe descriptors. No ACL is modified to make a test pass.

The baseline is deliberately fixed, not a mutable `latest` download. When updating it, review the historical preference/session shape and pin the official EXE digest, release commit and fixture blob together. Deliberately deleting application data, real-account workflows, automatic cross-installer wizard migration, custom installation-directory security and manually installed Store packages remain separate acceptance scenarios.

## GitHub Actions desktop builds

The `Tauri Desktop Builds` workflow builds and stores workflow artifacts for:

- Windows x86-64
- Linux x86-64
- macOS Apple Silicon
- macOS Intel

The workflow runs the Studio test suite before packaging each native build.

Tauri updater artifacts must be cryptographically signed before installed clients are allowed to auto-update.

## Android preparation

Tauri 2 uses the same frontend for Android. Android development additionally requires the Android SDK, NDK, Java/Kotlin tooling and the Rust Android targets.

After installing the platform prerequisites, initialize the generated Android project once:

```bash
npm run android:init
```

Development build:

```bash
npm run android:dev
```

Release build:

```bash
npm run android:build
```

The Android UI should remain responsive and may use platform-specific layout adaptations, but it must consume the same OMI document model and shared Studio feature modules.

### Android document storage

Android uses the system Storage Access Framework / Documents picker instead of exposing arbitrary filesystem paths to Studio. This gives the author explicit control over each opened or created document without requesting broad shared-storage permissions.

The Android save workflow provides:

- **Save**: writes the current manuscript back to the document selected during the current app session;
- **Save to another location**: opens the Android system save picker and establishes the newly selected document as the current manuscript location;
- **OMI backup**: builds the portable `.omi.zip` package and lets the author place it through the Android system picker;
- supported publication exports use the same system picker.

The Android picker can expose device storage, Downloads, SD cards and document providers supplied by installed storage applications. Studio does not hard-code or require credentials for those providers.

Android returns `content://` document URIs rather than desktop filesystem paths. These URIs are treated as implementation details and are not shown to users as filenames. Access granted by the picker is scoped to the selected document and the current native permission scope.

Android file filters use MIME types, because extension-based filtering is not generally supported by the platform document picker.

## iOS and iPadOS preparation

The iPhone/iPad application uses the same Tauri 2 mobile shell and Studio frontend. Development requires macOS, Xcode, CocoaPods and the Rust iOS targets.

```bash
rustup target add aarch64-apple-ios x86_64-apple-ios aarch64-apple-ios-sim
```

An Apple Development Team ID is required by Xcode/Tauri:

```bash
export APPLE_DEVELOPMENT_TEAM=YOUR_TEAM_ID
```

Initialize the generated Apple project:

```bash
npm run ios:init
```

Run an Apple Silicon simulator:

```bash
npm run ios:simulator
```

Build a simulator artifact:

```bash
npm run ios:build:simulator
```

Build a signed App Store Connect IPA after configuring the required Apple signing credentials:

```bash
npm run ios:build:app-store
```

The [iOS-specific Tauri configuration](../src-tauri/tauri.ios.conf.json) sets the minimum system version (14.0), numeric App Store version and build number. The bundle identifier is `org.openmanuscript.studio`. See the [current candidate notes](release/README.md) for the corresponding Studio prerelease version.

### iOS/iPadOS document storage

iOS and iPadOS use the system Files / UIDocumentPicker surface. The user can select locations exposed by Files such as On My iPhone/On My iPad, iCloud Drive, external storage and compatible third-party file providers.

When opening a manuscript, Studio explicitly requests document-picker mode and security-scoped access. The Tauri dialog layer returns `file://` document URLs and the filesystem plugin reads/writes those URLs directly. Studio therefore does not require broad device storage permissions.

The same own-device/shared-device policy applies as on the other native clients: a trusted personal device may use normal system storage; on a shared device normal persistent local-path association is disabled and portable one-off storage remains possible.

### Mobile export surface

Android, iOS and iPadOS expose the same mobile-focused export choices:

- portable OMI package (`.omi.zip`)
- OMI JSON (`.omi.json`)
- JATS XML (`.xml`)
- HTML document with embedded images (`.html`, default), or an HTML package (`.html.zip`)
- DOCX (`.docx`)
- LaTeX (`.tex`)
- EPUB (`.epub`)

Desktop-oriented publishing formats are hidden from mobile rather than appearing as non-functional choices:

- IDML
- XTG
- MIF
- SLA
- browser print/PDF export

They remain available on the platforms where their workflows are supported.

### iOS/iPadOS authentication return

ORCID and OIDC sign-in use the same one-time native handoff as Android. The production return target is the verified Universal Link at `https://app.openmanuscript.org/auth/orcid/`, with `openmanuscript://auth/` retained as a custom-scheme fallback.

Before public iOS distribution, `app.openmanuscript.org` must publish a valid `/.well-known/apple-app-site-association` file containing the real Apple Development Team ID and `org.openmanuscript.studio`. The Team ID cannot be generated by Studio and must come from the Apple Developer account.

See [iOS and iPadOS](./ios-ipados.md) for the complete build, signing and Universal Link procedure.

## Native file integration

Native file open/save integration uses narrowly scoped Tauri permissions rather than broad filesystem access. Browser builds retain their download/upload behavior as a fallback.

Native operations include:

- open `.omi` and `.omi.json` manuscripts;
- save manuscripts through the platform-native file/document picker;
- import DOCX through the native file picker;
- export the formats supported by the current platform to a user-selected destination.

Desktop installations can additionally work with normal filesystem paths such as locally synchronized cloud folders, NAS mounts and external drives. Android uses document-provider access and iOS/iPadOS uses the Files document-provider layer instead of desktop-style folder paths.

## Mobile authentication

The native clients use bearer-session transport to the Studio API and external identity providers open through the platform in-app browser. ORCID, Google, Microsoft and configured institutional OIDC providers return through the shared native handoff. One-time handoff codes are exchanged for the native Studio session; provider credentials are never placed in the return URL.

## iPad layout

iPadOS uses the responsive Studio application rather than a separate tablet product. The app declares portrait and landscape orientations, allows indirect input devices such as keyboard/trackpad input, and does not require full-screen presentation, enabling iPad multitasking where supported by the operating system.

## iOS GitHub Actions build

The manual **iOS and iPadOS Build** workflow runs on a macOS GitHub runner and offers two modes:

- `simulator` — generates the Apple project and builds an Apple Silicon simulator application;
- `app-store-connect` — builds a signed App Store Connect IPA.

The workflow requires `APPLE_DEVELOPMENT_TEAM`. The signed IPA path additionally requires these GitHub secrets:

```text
IOS_CERTIFICATE
IOS_CERTIFICATE_PASSWORD
IOS_MOBILE_PROVISION
```

Certificates and provisioning profiles are never committed to the repository.

## Versioning

Keep these versions conceptually separate:

- Studio application version: distributed software release
- platform store/build number: Apple/Google packaging requirement
- OMI schema/model version: portable document contract

A Studio release may change without changing the OMI schema. The experimental pre-0.2 format has no compatibility guarantee; after the production format boundary is established, every incompatible OMI schema change must have an explicit versioned migration path.


See [OMI file-format boundary in Studio](./omi-file-format.md) for the exact schema URI, profiles, validation rules, and compatibility policy.

### Adaptive Android workspaces

The Play AAB serves phones, foldables, tablets and compatible Android desktop windows. The Android file picker and update channel still belong to the installed application, including when its WebView uses a desktop user agent.

At 600 × 480 CSS pixels or larger, the current study's notes, outline or proofreading panel can sit beside the manuscript. A narrower split-screen window uses the compact controls again. Resizing changes the layout of the existing authoring editor.

Publication opens in the lightweight reader. A reader with local layout-editing access offers the publication editor when the window is at least 1151 × 600 CSS pixels and a fine pointer is available. The editor opens only on request. An already-open layout switches to its compact preview on resize so that draft style settings survive until the user leaves that workspace. Collaborative manuscripts continue to use the reader.

For device acceptance, fold and unfold with a selection and unsaved edits, rotate and enter split screen, and move the window to a monitor of a different density. On a Chromebook or external display, test keyboard editing, mouse scrolling, native save and reopening the same manuscript. The automated Android IPC and viewport tests cover app behavior in Chromium; physical-device checks also exercise Android activity and display transitions.

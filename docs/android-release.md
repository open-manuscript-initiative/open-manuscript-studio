# Android release signing and Google Play testing

Open Manuscript Studio Android releases are built as signed Android App Bundles (`.aab`) for Google Play and signed universal APKs (`.apk`) for direct testing or distribution.

The GitHub Actions workflow is `.github/workflows/android-release.yml`.

## 1. Create the upload keystore

Create this key once and preserve it securely. Do not commit the keystore or its passwords to Git.

On Windows PowerShell with JDK 21 installed:

```powershell
keytool -genkeypair `
  -v `
  -keystore "$env:USERPROFILE\open-manuscript-upload.jks" `
  -storetype JKS `
  -keyalg RSA `
  -keysize 2048 `
  -validity 10000 `
  -alias upload
```

The recommended alias is `upload`.

Keep an offline backup of the keystore and its passwords. The upload key is part of the application's release identity and is needed for future updates.

## 2. Encode the keystore for GitHub Actions

PowerShell:

```powershell
$bytes = [System.IO.File]::ReadAllBytes("$env:USERPROFILE\open-manuscript-upload.jks")
[Convert]::ToBase64String($bytes) | Set-Content -NoNewline "$env:USERPROFILE\open-manuscript-upload.base64.txt"
```

Copy the contents of `open-manuscript-upload.base64.txt` into the GitHub secret described below.

## 3. Add repository secrets

In GitHub, open:

`Settings -> Secrets and variables -> Actions -> New repository secret`

Create these secrets:

- `ANDROID_KEYSTORE_BASE64` — complete Base64 content of the upload keystore.
- `ANDROID_KEY_ALIAS` — normally `upload`.
- `ANDROID_KEYSTORE_PASSWORD` — keystore password.
- `ANDROID_KEY_PASSWORD` — key password. This is optional; when omitted, the workflow uses `ANDROID_KEYSTORE_PASSWORD`.
- `GOOGLE_PLAY_SERVICE_ACCOUNT_JSON` — complete JSON credential for the Google Play Developer API service account. This is only required for automated Play uploads.

Never place any of these values in source files, workflow YAML, issues, pull requests, or build logs.

## 4. Build a signed release in GitHub

### Automatic internal testing

Merge the Studio version bump and the higher Android `versionCode` together.
After **OMI Studio CI/CD** succeeds for that push to `main`, **Android Release**
checks the version against the first parent on `main`. Only the tested commit
at the head of `main` is eligible. By default the workflow builds and verifies
signed artifacts only. **Migration:** an unset variable no longer attempts a
deferred Play upload. Check the target in the run summary.

For CI-triggered builds, a release manager can configure the Actions repository
variable `ANDROID_INTERNAL_PLAY_REVIEW` before **Android Release** starts.
The variable controls only the internal testing track.

| Value | Effect on an eligible version bump |
| --- | --- |
| Unset, empty or `artifacts_only` | Keep the signed AAB and APK. Skip Google Play. |
| `automatic:<full commit SHA>` | Request automatic submission only for the matching tested main commit. A different SHA produces artifacts only. |
| `play_console` | Request deferred review for eligible internal uploads until changed. Use only if Play permits deferral. |
| Any other value, including bare `automatic` | Stop at selection before signing or uploading. |

For automatic submission, inspect **Publishing overview** and obtain approval
for all affected changes first. Use the 40 lowercase hex digits of the merged
commit, without angle brackets, after `automatic:`. Clear the variable after
the run. If the SHA or approval is unavailable before selection, leave the
variable unset and use a fresh, approved manual run later. Changing a variable
does not start a run or revoke an upload already selected.

Play uploads retain bundle, credential, action tag and live App Links checks
and use `status: completed`. The production track and public updater stay
unchanged.

PR builds, ordinary pushes and replays of a previously successful CI run do
not upload. A successful retry after failed CI is eligible. If another merge
supersedes the version bump before CI completes, or the upload fails, check
the latest green commit and Play Console before starting a fresh manual run.

### Reserve a fresh Android build number

The checked-in `bundle.android.versionCode` is the repository floor. The
**Android Release** workflow derives a fresh build code from its GitHub Actions
run number before packaging and refuses to continue if that code is not higher
than the checked-in floor. AAB and APK outputs from the same release run share
the derived code.

Do not use **Re-run jobs** from an already uploaded Android Release run as a new
Play upload: retries deliberately keep the same derived code. Start a new
workflow run so the next release receives a higher code.

Check the direct APK floor in [the Android configuration](../src-tauri/tauri.android.conf.json)
and the run offset in [Android Release](../.github/workflows/android-release.yml).
The [current candidate notes](release/README.md) list both identities. Check
the highest code on all active tracks when reserving a new range. The workflow
run counter includes skipped builds, so allow for gaps.

### Manual build or recovery

Open **Actions → Android Release → Run workflow** and select the tested
`main` branch. After a workflow fix, start a new run. **Re-run jobs** uses
the old revision. A workflow-only merge does not count as a version bump.

- To build the signed AAB and APK only, leave **Upload the signed AAB to Google Play after building** disabled.
- For a Play upload, verify the last version code and all pending changes in
  Play Console. Obtain approval for the selected track and review mode. Enable
  upload, select the testing track and explicitly choose a mode below.
  `choose_if_uploading` blocks an upload before signing. Manual runs ignore
  `ANDROID_INTERNAL_PLAY_REVIEW`. Choosing a mode alone never enables uploads.

### Confirm the release in Play Console

The workflow passes the effective mode to both the upload and the run summary.
The action's [review flag](https://developers.google.com/android-publisher/api-ref/rest/v3/edits/commit)
controls submission of the edit.

| Mode | `changesNotSentForReview` | Operator action |
| --- | --- | --- |
| `automatic` | `false` | Use when Play requires automatic submission and the pending changes are approved. Confirm the result in Play Console. |
| `play_console` | `true` | Use only if Play accepts deferred submission. After commit, check **Publishing overview**, set aside unrelated changes and [send the approved changes for review](https://support.google.com/googleplay/android-developer/answer/9859654). |

Check for reviews already in progress before uploading. A new edit can
interrupt an existing review and submit other changes. If in doubt, keep the
artifacts and wait. A rejected edit fails the workflow. It never retries with
a different review mode. Recheck Play Console and obtain approval before
changing modes.

For RC15 on `internal`, the file transfer succeeded in all three runs.
Play rejected deferred submission at commit for
[7380](https://github.com/open-manuscript-initiative/open-manuscript-studio/actions/runs/52004596288)
and [7381](https://github.com/open-manuscript-initiative/open-manuscript-studio/actions/runs/52007944534).
It accepted [7382](https://github.com/open-manuscript-initiative/open-manuscript-studio/actions/runs/52011371873)
in automatic mode. Do not resubmit that build to test this policy.

Confirm availability on the selected track before announcing the update.
Record the candidate SHA, run/artifact ID, version code, track, edit acceptance,
review submission and availability separately. An accepted edit does not
prove device delivery. E02, the release owner's Go/No-Go and production
promotion remain independent.

If the log shows a successful file transfer followed by a failed **Committing
the Edit** step, the track update is unconfirmed. The signed artifact is still
available in the run summary. Check the version code in Play Console before
creating another release. If the bundle is already listed, use the existing
bundle where possible. If it is absent, the signed AAB can be uploaded through
Play Console or a fresh workflow run can build a new version code. The APK
is for direct installation only.

If GitHub reports **Startup failure** with no jobs, check the run annotations.
The repository allows `r0adkll/upload-google-play@v1.1.5` by tag. GitHub checks
this reference even for a build without an upload. For Play runs the workflow
also checks that the tag still points to the reviewed commit before signing.

The workflow will:

1. install Node.js 24 and JDK 17;
2. install the Android SDK/NDK and Rust Android targets;
3. regenerate the Tauri Android project;
4. configure release signing from GitHub Secrets;
5. build a signed AAB;
6. build a signed universal APK;
7. store both as the `open-manuscript-studio-android-signed` workflow artifact.

The generated native project and all signing material remain outside version control.

## 5. First Google Play upload

The first release for package `org.openmanuscript.studio` must be created in Google Play Console before API-based publishing is used.

Create the Open Manuscript Studio application in Play Console, enable Play App Signing, create an **Internal testing** release, and manually upload the signed AAB produced by the workflow.

Google Play records the package identifier and upload certificate during this initial setup. Once this application/release foundation exists, subsequent testing releases can use the automated upload path described below.

## 6. Configure automated Play uploads

### Canonical Google Cloud project

Open Manuscript Studio uses **`open-manuscript-studio-508703`** as its
canonical Google Cloud project. The restored project must have project number
**`452031980278`**; verify that pairing in Google Cloud Console before changing
credentials.

Keep these integrations in the same project, while retaining separate
credentials and OAuth clients:

- **Google Play Developer API** — the dedicated service account stored in
  `GOOGLE_PLAY_SERVICE_ACCOUNT_JSON`;
- **Google OIDC login** — the server-side `GOOGLE_OIDC_*` client;
- **Google Drive storage** — the server-side `GOOGLE_DRIVE_OAUTH_*` client.

The OIDC and Drive clients must not be merged into one OAuth client: they use
different scopes and callback URIs. The Android workflow validates the
service-account JSON `project_id` against the canonical project before it
attempts a Play upload.

When consolidating the older projects, keep them intact until the canonical
project has passed a Play upload and the affected OIDC/Drive flows have been
tested. Only then remove unused clients or projects.

After the application exists in Play Console:

1. enable the Google Play Android Developer API in the canonical `open-manuscript-studio-508703` project;
2. create a dedicated service account;
3. grant it only the Play Console permissions required to create testing releases;
4. store the service-account JSON as `GOOGLE_PLAY_SERVICE_ACCOUNT_JSON` in GitHub Actions secrets.

CI-triggered Play uploads use only `internal`. For manual uploads, enable Play
upload in **Android Release** and select a testing track:

- `internal` — the same testing track as automatic releases;
- `alpha` — closed/alpha testing where configured;
- `beta` — beta testing where configured.

The workflow intentionally does not publish directly to the production track.

## 7. Direct APK distribution

The workflow also produces a signed universal APK. It can be used for direct installation outside Google Play while preserving a stable signing identity across releases.

Google Play Protect may still show a reputation warning for directly downloaded APKs, especially while the application is new or rarely installed. Store distribution and accumulated signing/reputation history normally reduce this friction.

## Security rules

- Never regenerate the upload key for routine releases.
- Keep at least one encrypted offline backup of the keystore and recovery information.
- Use GitHub Secrets only for CI credentials.
- Do not commit `src-tauri/gen/`, `*.jks`, `*.keystore`, or `keystore.properties`.
- Keep Google Play Console access and service-account permissions minimal.
- Use Play App Signing for Play-distributed builds.

## Play and direct-download update channels

Use `npm run android:build:play` for the signed Play AAB and
`npm run android:build:direct` for the signed direct-download APK, after Android
initialization and signing setup. The Android Release workflow runs both.

The Play command temporarily adds a release manifest overlay that removes
`REQUEST_INSTALL_PACKAGES` and the updater FileProvider. It builds the frontend
with `VITE_ANDROID_DISTRIBUTION=play`, so update actions open the app's Play listing,
including stale APK update actions. The native installer also refuses requests
when the installation permission is absent. The overlay is removed after the
build, including on failure, so the subsequent direct APK retains its updater.
An existing developer-owned release manifest is never overwritten.

CI uses bundletool to inspect every module's manifest in the finished AAB, and
checks the package identifier and versionCode before any Play upload. A failed
check blocks publication. The direct APK is not a Play upload artifact.

The beta.8 Play rebuild uses Android versionCode **1009** (previously 1008);
the displayed application version remains 0.1.0-beta.8. Increment versionCode
again for any later upload. Replace the previous bundle in the Play release
draft with this newly built AAB. If Play still requests a declaration, inspect
the version codes of other retained bundles and active testing releases too.

Update discovery still uses public release metadata; Play review or testing
track availability can lag behind it. The Play build always delegates installation
to Google Play and never downloads the GitHub APK.

References:
- [Google Play installation permission policy](https://support.google.com/googleplay/android-developer/answer/12085295)
- [Android bundletool](https://developer.android.com/tools/bundletool)

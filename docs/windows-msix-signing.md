# Windows MSIX signing and distribution (Open Manuscript Studio)

The Store build leaves update discovery and delivery to Microsoft Store. The native shell checks Windows package identity, and the MSIX build carries a Store distribution marker. Both checking and applying a cached update fail closed if the channel cannot be determined. Direct Windows installations retain signed Tauri updates and the existing GitHub fallback. A signed Store-to-Store upgrade still needs device evidence for file associations, profile and document preservation.

## Publisher-reported Store availability — 10 November 2026

On 10 November the publisher received a Microsoft notice that its Open Manuscript Studio submission had been processed and the app was **available in Microsoft Store**, with customer visibility possibly taking up to two hours. A separate IARC Live Rating Notice confirmed the ratings from the 9 November questionnaire were live; the specific age-category values were not shown.

A further **publisher-supplied Windows Microsoft Store screenshot dated 10 November 2026** shows the product listing, **PEGI 3** age label and a **"Megnyitás" (Open)** button. This provides visible listing and Store-recognized installation evidence for that device, but **not** successful app launch, package signature verification or update acceptance.

**Operator-confirmed Store install (10 November 2026):** The publisher reported installing Open Manuscript Studio **from Microsoft Store on a Windows PC**, in addition to the listing screenshot. The publisher subsequently confirmed **successful launch and account sign-in** on that installation. The publisher subsequently reported successful end-to-end handling of a previously saved local **`.omi` file: open, edit, save and reopen**, without errors. Package signing-chain verification, update routing and data persistence across Store updates remain unverified.

**Active Partner Center package, 10 November 2026:** Screenshot of **Open Manuscript Studio → Current packages → Submission 1** identifies `Open-Manuscript-Studio-Windows-x64.msix` with **version `1.0.0.0`**, **x64**, **7.9 MB**, **`en-US`** package language, minimum supported **Windows.Desktop OS `10.0.19041.0`**, and declared **`runFullTrust`** capability. This confirms that the active Store MSIX uses the required zero-valued fourth version component; it does not establish which unsigned GitHub artifact was uploaded, nor does it establish an independent signature/hash check of the device-installed package. The Windows 10 minimum includes compatible Windows 11 systems. The `en-US` package language is not a claim about available Studio UI locales. The Store MSIX version `1.0.0.0`, the Studio `1.0.0-rc.1` application version and the direct MSI/EXE package version are separate identities.

This notice supersedes the earlier **pending submission/publication** status below, which is retained as 8 November build history. Store listing URL, independently verified version/hash and Microsoft signature of the device-installed MSIX, Store-managed update routing and profile/document preservation have **not yet been independently evidenced**. Direct-download EXE/MSI packages remain an unsigned, distinct channel. No stable v1.0 approval is inferred.

**Status:** separate candidate workflow, not an approved Windows RC publication. Existing MSI/NSIS outputs, Android release artifacts and the seven-file 1.0 RC evidence/hash/approval gate remain unchanged.

## Verified MSIX packaging — 8 November 2026

[Run 42497264488](https://github.com/open-manuscript-initiative/open-manuscript-studio/actions/runs/42497264488) completed successfully at **17:03 CET** (16:03 UTC)
on source `87cbcfdfdca90b9391479351293225e47eeb4160`.
Compilation, MakeAppx packaging and artifact upload succeeded.

| Evidence | Value |
| --- | --- |
| Artifact / ID | `omi-studio-windows-msix-store-unsigned` / `13623708085` |
| Package | `Open-Manuscript-Studio-Windows-x64.msix` |
| App / package version | `1.0.0-rc.1` / `1.0.0.1` |
| MSIX file SHA-256 (job log) | `00901d9483045f7574090a385432cde8ed8ea3b036426a762d9a6149c343e502` |
| GitHub ZIP archive digest | `sha256:d7d892843a77acfcd683a23cbac181dc8f0580c49b90b2d8e4711ce50754fb28` |

The file hash and ZIP digest identify different bytes. This is an unsigned
candidate, not Store certification or a signed public installer.

**Before submission:** the 8 November artifact has inherited MSI version
`1.0.0.1` and **must not be uploaded** as the final Store candidate. The Store-only
manifest now converts this to **`1.0.0.0`**, leaving the existing MSI/NSIS release
version **`1.0.0.1` unchanged**. The fourth field is reserved by Microsoft and
new Store updates must increment one of the first three fields. Once this fix is
merged into `main`, dispatch a **new** `Windows MSIX candidates (Microsoft Store)`
build and inspect its manifest/version and SHA-256 before uploading that new artifact.
Run the Windows App Certification Kit and validate in Partner Center. A package
build alone does not imply certification.
MakeAppx success alone does not prove Store acceptance.

Listing, certification/Microsoft signing, Store-aware updates and actual Windows
install/update/data-preservation acceptance remain outstanding. Existing EXE/MSI
packages are not signed by this build. See the [1.0 completion checklist](release/2026-11-08-1.0-status.md).

## Distribution and trust

| Path | Package | Signature | Updates |
| --- | --- | --- | --- |
| Microsoft Store | Unsigned MSIX uploaded to Partner Center | Microsoft signs the package after certification | Store-managed |
| OMI website / GitHub direct download | Requires a separately implemented signing workflow | Not produced by the Store workflow | Separate identity and upgrade testing required |
| Local development | MSIX signed with an isolated self-signed test certificate | Only on machines that explicitly trust the test certificate | Not a public release |

MSIX is **not a drop-in replacement** for Tauri's existing MSI/NSIS installers. It introduces a Windows package identity, a different installation/state model and potentially different update handling. Do not publish an unsigned or self-signed MSIX as an official public installer.

## Microsoft Store onboarding (preferred for 1.0 RC; no Azure subscription)

1. Open https://storedeveloper.microsoft.com/ and use **Get started**. Registration through the new flow is free for both Individual and Company. Do not start through older Partner Center links because they can open the legacy registration route.
2. Pick the legal publisher: **Individual** if publishing in the person's own name as a non-business project, or **Company** only if a real incorporated business, university or nonprofit is the publisher and the registrant is authorized to act for it. Individual accounts cannot simply be converted to Company accounts.
3. Complete Microsoft verification. Individuals use government ID and selfie. Company registration normally requires organizational verification (D-U-N-S or official registry documents) and a domain-matching work contact email.
4. In Partner Center **Apps & Games → New product → MSIX or PWA app**, check availability and reserve **Open Manuscript Studio**. Do not choose **EXE or MSI app**, because that is a distinct distribution pipeline whose binaries need independent signing.
5. On the reserved app's **Product management → Product identity** page, copy the exact **Package/Identity/Name**, **Package/Identity/Publisher**, and **Package/Properties/PublisherDisplayName**. All three are input parameters for the workflow; never guess them from the Tauri identifier or project name.
6. Manually dispatch **Windows MSIX candidates (Microsoft Store)** on **main** and verify the three public package identity inputs against Partner Center. The reserved Open Manuscript Studio values are prefilled; override them only for another deliberately reserved identity. Obtain the **omi-studio-windows-msix-store-unsigned** artifact after a successful build. This workflow has no distribution selector or direct-signing job.
7. In Partner Center start a new submission and upload that unsigned `.msix` to Packages. Microsoft signs it only after certification. Fill out the listing, privacy, age rating and required geographic/pricing fields. Until Microsoft certification is complete, **the unsigned MSIX is not a public downloadable installer**.
8. Review app installation, WebView2, document persistence, file handlers, ORCID callback, and Store-managed updates on a real Windows device. Publish only after the separate RC manual Go/No-Go. Use the Store's listing URL for the OMI website once published.

**No Azure subscription, Azure service principal or code-signing certificate is needed for the Store path.** The workflow is Store-only and contains no Azure action or signing credentials. GitHub validates action allowlists before job conditions, so even a skipped, disallowed signing action would prevent the Store build from starting. The previous SignPath Foundation rejection does not block the Store route.

Reference: https://learn.microsoft.com/en-us/windows/apps/publish/partner-center/open-a-developer-account and https://learn.microsoft.com/en-us/windows/apps/publish/view-app-identity-details

## Reserved Store identity

The public Partner Center identity confirmed on 8 November 2026 is:

| Workflow input | Exact Partner Center value |
| --- | --- |
| `msix_identity` | `VargaIstvn.OpenManuscriptStudio` |
| `msix_publisher` | `CN=ED26F194-9F12-45EE-A4BC-C7DCD3A00E83` |
| `msix_publisher_display_name` | `Varga István` |

These values are application identifiers, not secrets. Keep Name and Publisher stable for updates and increase the four-part numeric MSIX version.

## IARC age-rating record

Publisher-supplied IARC Live Rating Notice, recorded on 2 December 2026:

| Field | Value |
| --- | --- |
| Product | Open Manuscript Studio |
| Publisher (Company field) | Varga István |
| Originating storefront | Microsoft |
| Questionnaire and rating date | 2026-11-09 |
| Global Rating ID / IARC Certificate ID | `c3156e1c-d656-8515-8250-3fbeb14e5f5d` |
| Notice status | Live |

The notice does not enumerate individual regional rating values. The separately documented Microsoft Store screenshot shows PEGI 3; do not infer other regional ratings from it.

For the same product, reuse the Global Rating ID during onboarding on an IARC-licensed storefront if that storefront supports the identifier. Follow each storefront's own submission requirements. Do not apply IARC ratings to physical products or unlicensed storefronts. Recomplete the questionnaire and obtain new ratings whenever an update changes the original questionnaire answers; routine version increments alone do not require a new rating. Review interactive features, user-generated content, sharing and communication when preparing releases, and update displayed ratings if a rating authority revises them. This record is not evidence of certification or approval of any later package or release.

## Build failure recovery

If an older run reports `azure/trusted-signing-action@v0 is not allowed`, merge the Store-only workflow fix and start a **new Run workflow on main**. **Re-run all jobs** reuses the old workflow revision and will repeat the startup failure. No action allowlist change or Azure provisioning is required for this Store path.

## Candidate verification before publication

1. Review the build's SHA-256, source commit, package identity and version. The artifact is unsigned and intended for Partner Center, not public installation.
2. Perform Windows x64 installation, launch and uninstall tests through the appropriate testing channel. Explicitly test native file open/save, login/ORCID protocol callback, app data and manuscript preservation, WebView2 availability, an update from an older MSIX and coexistence/migration from MSI/NSIS.
3. A green packaging workflow **does not approve an RC release**. Record device tests and the exact artifact hashes in the existing 1.0 RC approval process, then decide whether to publish through Partner Center. Update public links only for approved Store distribution.

Direct-download MSIX signing remains a separate future implementation requiring its own trusted certificate, approved action policy, protected signing credentials, signature verification and channel compatibility tests. The Store workflow does not produce directly signed packages.

## Files and responsibility boundaries

- scripts/build-windows-msix.mjs — validates identity, exact publisher DN and the four-number Windows installer version; stages the Tauri Windows binary and generated MSIX icons. The manifest registers the openmanuscript custom protocol and the full-trust desktop capability.
- scripts/pack-windows-msix.ps1 — uses Windows SDK MakeAppx to produce an unsigned x64 MSIX for review and later signing.
- .github/workflows/windows-msix.yml — manually dispatched Store-only candidate workflow with public identity defaults. No Azure actions, signing secrets, automatic GitHub release publication or change to the seven existing RC file hashes.
- tests/windows-msix-packaging.test.mjs — tests Publisher and identity validation, numeric version requirements and required manifest fields.
- docs/CODE_SIGNING_POLICY.md — continues to govern the existing MSI/NSIS / SignPath plan, which is **not** automatically signed by this new MSIX process.

The Studio checks Windows package identity before checking or installing a desktop update. The Store build also carries a Store distribution marker. Packaged installations leave updates to Windows, including when a previously prepared direct update is presented. Verify a real Store-to-Store update on Windows 11 against the exact release candidate, including file associations, settings and manuscript preservation.

## Official sources

- Microsoft Store signs submitted MSIX packages: https://learn.microsoft.com/en-us/windows/apps/publish/get-started
- MSIX signing, identities and direct delivery: https://learn.microsoft.com/en-us/windows/msix/package/sign-msix-package-guide
- MSIX certificate requirements: https://learn.microsoft.com/en-us/windows/msix/package/signing-package-overview
- Windows SDK MakeAppx: https://learn.microsoft.com/en-us/windows/uwp/packaging/create-app-package-with-makeappx-tool
- Tauri build without bundling: https://v2.tauri.app/distribute/


## Windows Explorer OMI activation

The MSIX manifest registers **only `.omi`** with Windows. General `.json`
files are intentionally not registered, including multi-extension
`.omi.json` files (open those through Studio's file picker). The existing
`openmanuscript` URI protocol and reserved Store identity remain unchanged.
An Explorer activation launches the native executable with the selected
absolute path. Studio receives only the one startup path through a one-shot,
read-only main-WebView command after authentication, applies the normal OMI
import size and integrity checks, and opens an independent working session.
Explicit Save As is required to select the original location again; no
filesystem scope or automatic permission to overwrite is granted. Existing
open manuscript identities are rejected before restoring assets, to protect
working sessions.

Before production publication, verify the signed test Store package on real
Windows: select Studio under **Open with** for a valid synthetic `.omi` file
with spaces/non-ASCII characters, test cold and already-running activation
(the latter may start a separate process), empty/corrupt and oversized OMI
files, ordinary startup, unchanged ORCID protocol, a saved work session, and
Save As. Confirm the original file hash is unchanged by opening. Verify Store
upgrade, data/profile preservation, signature and file association after the
upgrade. The automated manifest/receiver/path tests do not substitute for
this device acceptance.

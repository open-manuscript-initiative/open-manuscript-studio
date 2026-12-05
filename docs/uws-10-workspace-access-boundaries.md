# UWS-10 — Workspace access boundaries

The unified menu and dock are presentation adapters, not authorization layers. Local workflow-role preferences focus navigation; verified OJS/OMP roles apply only to the matching manuscript. The full legacy menu remains available as designed, and service authorization stays with the existing backend.

## Fixed

- External assignment context, contributor suggestions, native OMP revision context and verified workflow role are projected into desktop/mobile navigation only for the originating account and open manuscript. A different tab/document cannot use another document's assignment grant. Account changes invalidate stored context; a handoff checks that the account did not change during retrieval. Legacy menu panel state remounts on account/tab/manuscript or verified workflow role change, while the canonical editor is untouched.
- DTP continues to require the existing workflow visibility, local publication gate, non-collaborative owner, desktop and non-preview conditions. Research dock continues to intersect server module policy and active preferences. Proofreading history/validation use existing role visibility. No new authorization is inferred from workspace preferences.
- Institutional subscription observations are still advisory in the current pilot. Personal authoring/research/local export remain free, and institutional service previews stay read-only regardless of eligibility. No new paywall or server-side entitlement enforcement is introduced here.

## Verification

Extend existing workflow-role and UWS unified-menu tests with account/document/closed-document/no-account negatives and check both mobile and desktop integration wiring. Existing subscription policy/service preview, module policy and publication gate tests remain in the cumulative CI suite. Browser handoff and server authorization integration checks remain required before production validation.

## Regression correction

Do not key the complete legacy menu to a local document ID: a confirmed Office import replaces the document before its completion callback, and unmounting cancels that callback. The legacy DTP must also keep its menu owner across a document replacement. The menu is keyed by account; direct routes remain document-scoped, with the document-import route retained until its owning action closes the menu. External assignments and OMP revision actions have their own document/grant or document/context keys. Existing account/document handoff projection remains enforced. Formatting import browser tests explicitly open the shared toolbar and assert completion/closure of the import menu before editing.

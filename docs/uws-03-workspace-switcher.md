# UWS-03 — Compact workspace selector

Tracks #1216 and builds on UWS-01–02. The desktop Header now displays one icon/dropdown immediately after the existing primary menu button, outside the horizontally scrolling toolbar strip. There is no extra row. The menu exposes the three registered workspace IDs, displays the active icon/check, and supports Enter/Space, arrow keys, Home/End, Escape and native tab navigation. Closing restores focus to the trigger after keyboard dismissal or selection; outside pointer/focus closes without stealing focus. Labels are supplied for every current Studio UI locale using the supplemental translation convention.

## Safe transitional integration

The current active mode is derived from the existing document session's `proofingPanelOpen` flag. Manuscript and Proofreading switch the existing panel, without a new editor, reload, checkpoint, document schema change or separate persisted mode state. The existing proofing toggle, close action and automatic opening from changes remain synchronized. Existing tab/session persistence is still authoritative; automatic cross-document preference activation is deferred to UWS-09. No extra storage key is introduced.

Publication appears as a focusable, discoverable disabled radio item with a localized integration-pending reason. The UWS-02 prototype does not yet prove the real DTP editor lifecycle, volume topology or collaborative undo parity; do not activate that path from the new selector until UWS-07. The existing Publication editor route is unchanged, with all current authorization and mobile-reader boundaries. This is not a new permission decision or an alternate DTP handler.

The dedicated native/mobile header is unchanged. The desktop selector remains compact at narrow window sizes; mobile adaptation is UWS-11. The proofing panel remains the existing panel until UWS-06 changes its arrangement. The old proofing shortcut remains available for compatibility.

## Verification

New unit tests cover all interface locales, stable IDs and the transitional state binding. Playwright exercises same-row placement, keyboard navigation, disabled mode, focus restoration, existing proofing toggle synchronization, unchanged authoring DOM identity and narrow-window menu bounds/outside dismissal. No existing test/validator/CI requirement is weakened. Full real editor state and DTP mode transition tests are still required by UWS-04–07 and UWS-12.

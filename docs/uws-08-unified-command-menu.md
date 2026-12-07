# UWS-08 — Common thematic menu and command routing

Tracks #1216 and builds on UWS-01–07. The integrated desktop DTP command bar now uses the UWS registry's common categories and includes direct entries to the existing legacy panels. Existing DTP command IDs, availability guards, shortcut bindings, execution and active state are delegated to the original publication command registry. The original standalone DTP route retains its original menu for compatibility. No duplicate command implementations.

The desktop manuscript/proofreading main-menu drawer uses the same category map and existing navigation controls, with the original mobile grouping retained. File contains native/browser document lifecycle; Document contains metadata, validation and signatures; Research includes references and modules; Insert includes notes and lists; Proofreading includes editorial workflow and applicable assignment tools; Publishing contains publication profile; Integrations contains translations, agents and integrations; Workspace contains account/language/settings and legacy publication editor; Help contains help and feedback. Empty categories are hidden.

DTP routes are offered only under the existing workflow visibility predicate, logged-in account and assignment context. The integrated DTP is already active, so its legacy publication-editor route is not duplicated; Play feedback is not offered on desktop. Direct navigation is an explicit typed, account/tab/manuscript-scoped request, checked again by the receiving menu. It opens the original content panel (including supplementary help/module portals) through its existing state. Opening a legacy panel currently exits the integrated DTP and resumes the original author editor; returning to DTP is explicit via the selector. No authorization or entitlement changes; server checks remain authoritative.

This is route-level and existing DTP command convergence, not complete direct execution of every nested file/import/export/formatting action. Nested controls retain their original owners. The common command descriptor registry remains an inventory for those action families. Shared cross-mode undo/redo and persistent DTP transient state remain open; the desktop categories are HU/DE/EN with English fallback, while route labels reuse the existing localization. UWS-09 handles customization. UWS-10 and UWS-12 must audit role/entitlement and nested action parity before removing any compatibility route.

Four unit/source tests and one browser regression verify unique identities, role filtering, original DTP command delegation, desktop grouping and direct navigation. Existing tests are retained. Actual CI execution is required.

### Desktop route and nested control parity

The regression in `e2e/uws-menu-parity.spec.ts` opens each direct desktop panel twice for the same study, first from the manuscript menu and then from Publication. It compares the accessible headings, command names, field roles, order and disabled or selected states. The fixture has an editorial note and an enabled research module. A second check compares the actual route sets for the general, prepress and publisher profiles. Help and feedback have individual route identities in both menus.

The following contexts retain their existing command owners.

| Context | Where the command runs |
| --- | --- |
| Open, save, import and close | File opens the original document panel. File pickers, save dialogs and confirmation retain the document and platform checks of that panel. |
| Research, integrations and external assignments | The corresponding panel loads its modules and checks current service or assignment access. An assignment entry requires a grant for the active manuscript. |
| Selection formatting and proofing | The focused editor, its toolbar and the proofing panel own selection-sensitive actions. Switching a drawer page does not execute them. |
| Publication workspace entry | The manuscript menu opens Publication. Inside Publication the workspace selector handles returning to the manuscript or proofreading. |
| Google Play feedback | Android opens its store listing. Desktop Help and Studio feedback remain separate actions. |

The browser comparison covers the control tree visible to those fixtures. Native save dialogs, user-specific subscriptions, devices and external assignment grants have separate acceptance paths.

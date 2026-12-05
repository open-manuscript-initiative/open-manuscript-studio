# DTP-16 — Publication command registry and menu (first slice)

The twenty existing toolbar actions have stable command identifiers, categories,
localized names, availability rules and handlers in a shared registry. The
desktop publication rail and top disclosure menus dispatch through the same
guard. The compact export action uses the registry too. Print-only commands
are disabled in HTML view; the new menubar is not rendered in compact preview,
presentation or cover editing. Existing compact frame and OJS controls retain
their previous dedicated paths.

The nine initial categories expose implemented actions only. Menu groups
are independent of personalized toolbar order. Tab and native button
activation work without a mouse; Escape closes the active menu and returns
focus. Outside clicks and focus leaving the menu close it. The menu is
excluded from print. The existing document, layout engine and export paths
are unchanged.

The registry is a foundation for DTP-17 shortcuts; no global keyboard
bindings are added here. Contextual Tiptap text commands, detailed frame
and table operations, scientific actions, full edit and help menus, command
search and shortcut editing remain separate follow-up work. The initial
menu category translations are English, Hungarian and German, with English
fallback; command labels reuse the existing interface labels.

Unit and browser regressions cover command completeness, guarded dispatch,
menu/toolbar parity, keyboard disclosure and compact restrictions.
No new dependencies or schema changes.

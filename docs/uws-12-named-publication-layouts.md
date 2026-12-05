# UWS-12 — Named DTP workspaces

The existing Workspace command and settings panel provide named layout save, apply and delete. The Workspace command menu also lists saved layouts for direct switching without adding a toolbar row. A snapshot contains the effective tool group/tool order, toolbar visibility, dock side and width; not document content, export parameters, shortcuts, permissions or publication styles. Existing presets and custom arrangements remain valid. Reset restores default live arrangement and width without deleting saved layouts.

Toolbar group/tool visibility is presentation-only; the layout group and workspace command stay visible to recover hidden items. Existing registry availability, menu and shortcuts are unchanged, including preview and mobile restrictions. Both desktop entry paths use account-scoped storage with read-only migration of old geometry/arrangements. Named data never falls back to unscoped legacy keys; unknown future envelopes refuse writes. Up to 20 DTP layouts per account/device, in a separate collection from manuscript/proofreading layouts. Device synchronization and mobile editing remain out of scope.

Includes a fix for UWS-11 ESLint no-control-regex without relaxing name validation. Added two unit tests and one browser regression; cumulative CI is required.

# DTP-08 — Frame object stack (first slice)

The frame inspector now contains a front-to-back list of objects on the active
page. Each row selects a frame and independently toggles editor visibility
and direct-edit locking. The existing z-order controls remain authoritative.
A locked frame has no canvas handles and its individual inspector controls
are disabled; pointer and direct update handlers also reject locked edits.

Visibility and locking are session-only editing aids, scoped to the current
manuscript identity. They do not alter the frame layout extension, text flow,
story links, page order, diagnostics or output. Export capture temporarily
restores the full graphic display even when the editor uses hidden objects.
All objects remain in the output. Shared style and whole-page operations
remain available; this is not a permission or document-wide immutability
mechanism. Closing the frame editor resets the editing aids.

Browser regression coverage checks visibility, lock/unlock, canvas handles,
disabled inspector fields and unchanged manuscript extensions. New labels
are available in English, Hungarian and German with English fallback.

The later DTP-08 slice must define named multi-object layers, persistent
document layer membership, explicit output visibility rules and the
interaction of locked layers with page deletion and automatic continuation.
No schema migration or external dependencies are introduced here.

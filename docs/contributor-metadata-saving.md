# Saving contributor metadata

The Contributors panel, volume contributors tab and study author lists share
one **Save / update** action (disk icon) for the complete selected author list.
Names, contact details, affiliation/ROR, ORCID, biographies, publication names,
roles, declarations and CRediT selections are drafts while typing. Adding,
removing and reordering authors use the same draft. None of these operations
updates the canonical manuscript until Save / update is clicked.

This avoids canonical manuscript updates, revision work, document persistence
and publication layout refreshes on every keystroke. Save stages all changed
records in one store update, using the existing grouped revision/checkpoint
flow. Unrelated manuscript edits are retained. Concurrent changes to a record
being edited or to the target author list block application; the draft stays
available for inspection. Discard changes reloads the current canonical data.

Drafts are shared across views of the same document/target in the current app
session, and survive panel navigation. They are not exported or included in
cloud saves until applied. The page unload guard warns about outstanding
drafts. The UI marks these as unsaved. It does not claim that an external system
acknowledged a write: existing OJS/OMP transfer and reconciliation controls still
perform remote operations. This button saves OMI author metadata; it does not
create a new OJS contributor-write endpoint.

New-author invitations are requested after the author list is applied, rather
than while an email is still a draft. ORCID/ROR suggestion searches continue to
work with the draft values and do not apply author edits to the manuscript.

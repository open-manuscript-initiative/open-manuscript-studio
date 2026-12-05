# UWS-20F/6h — Live selection eligibility hardening

Fixes an actual live interaction issue: Alt-drag could consume pointer events before canonical full-volume ownership was established. The preview now resolves only exact current canonical owners, rejecting incomplete, duplicate, stale and detached views before intercepting gestures. Synthetic clipboard events cannot write the preview payload. Adds one regression test. The production atomic mutation adapter is still absent; this change does not enable cross-study formatting or grouped undo. CI pending.

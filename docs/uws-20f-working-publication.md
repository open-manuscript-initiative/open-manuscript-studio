# UWS-20F/6b — Canonical working-state publication reducer

Prepares a paired manuscript/pending-change patch and binds it to the exact original manuscript and pending batch references. Rejects closed documents, intervening metadata edits, changes to pending events and replay after successful publication. The reducer is deliberately pure: it is not wired into the live Zustand setter or checkpoint timer because the exclusive multi-editor/history boundary is not yet implemented. One regression test. CI pending.

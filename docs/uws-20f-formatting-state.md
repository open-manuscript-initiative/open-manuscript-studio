# UWS-20F/7b — Read-only formatting state

Aggregates explicit marks and direct paragraph overrides over current logical volume selection ranges. Distinguishes uniform, mixed, inherited (null) and unavailable values; checks schema support, stale snapshots and editability. Exposes a read-only query on the live shared study surface. Does not resolve inherited effective styles, update the visual toolbar or execute formatting. One regression test; CI pending. Includes #1273 by ancestry.

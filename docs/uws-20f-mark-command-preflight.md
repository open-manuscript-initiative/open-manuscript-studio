# UWS-20F/7c — Explicit shared mark command preflight

Converts current aggregate mark state into a uniform explicit set/unset command (mixed enables; uniformly enabled disables). Shared surface recalculates live selection and permission before preparing canonical projection; reuses the existing preflight implementation. No cached toolbar state or local fallback. Adds one regression test. The public preflight is not a commit token; toolbar activation and production atomic execution remain disabled. Includes #1273–1275. CI pending.

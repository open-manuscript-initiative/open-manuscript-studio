# DTP-13 — Press evidence overview (first slice)

The existing press proof review now provides a compact overview derived
from the validated worker report. Internal structural inspection, independent
partial preflight and full independent PDF/X validation are displayed separately.
Full validation is described as bound only when both the PDF SHA-256 and
the requested standard match the validator evidence; legacy evidence is
explicitly distinguished. Missing measurements are never counted as passes.

Printer-defined advisory thresholds are summarized by observed values within
limits, warnings and unmeasured checks. Sampling coverage remains separate.
The overview groups exact reported trim sizes and bleed values and compresses
one-based PDF page indices into ranges. Configured and observed spot-color
names are compared informationally: an unused configured ink is not a failure.

The existing immutable proof, worker, validator, PDF digest checks and
finalization policy are unchanged. This overview does not assert printer
approval, full artwork coverage, global TAC, or complete ISO conformance.
No schema migration, new dependencies or PDF renderer changes.

Unit tests exercise evidence binding, incomplete measurements, thresholds,
spot differences and page grouping. Browser coverage extends the existing
press proof test. New strings are English, Hungarian and German with English
fallback. Live printer/RIP acceptance and actual long-issue press validation
remain necessary.

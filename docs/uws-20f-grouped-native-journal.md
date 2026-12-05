# UWS-20F/6e — Grouped native history journal

Extends the existing native history journal with ordered multi-owner entries, whole-group depth validation and whole-group undo/redo acknowledgement. Legacy single-owner routing refuses grouped entries; a partial acknowledgement or ambiguous native history extension invalidates chronology. Three regression tests. No production group dispatch is enabled: the existing session still records individual events and requires a real atomic publication mechanism before using the grouped API. CI pending.

# UWS-20F/6f — Explicit grouped native history session

Connects the grouped journal to the existing session using an explicit exclusive adapter contract. Prepares all native undo/redo transactions without dispatch, validates owner/state coverage, verifies each observed transaction and native depth, and invalidates on incomplete or unexpected observations. Existing single-owner routing cannot execute a subset of a group. Two tests use simulated dispatch; no production caller or atomic live adapter is enabled. CI pending.

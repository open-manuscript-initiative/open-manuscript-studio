# DTP-01 — Publication workspace foundation

This is the first implementation slice of the Studio DTP programme. It extends
the existing publication editor rather than introducing a second layout engine.

## Implemented

- A typed registry of the existing publication panel identifiers.
- Stable workspace region identifiers for shell, existing controls, canvas and
  frame inspector, without wrapping or remounting the canvas.
- A versioned, bounded, browser-local dock width preference with graceful
  fallback when storage is corrupt or unavailable.
- The existing pointer and keyboard resizer uses the same width normalizer.
- A compact-mode admission rule preserves the existing export-only ribbon
  behavior; the separate native mobile presentation entry is unchanged.
- Regression tests in the existing publication visual editor suite.

## Boundaries

Workspace chrome is UI state, not manuscript content. It must not be added to
the OMI document, publication style, template, export artifact or PKP payload.
The existing publication editor, proofing, pagination and export code remains
authoritative. The first implementation keeps the current left-hand settings
rail and theme; no Adobe artwork, code or icons are introduced.

The width preference is per browser/device, not yet per authenticated user.
Opening or resizing the dock must not write manuscript state. Resizing can
legitimately change viewport geometry; full pagination performance is a
separate regression gate and is not certified by these unit tests.

## Subsequent work

- DTP-02/03: separate tool rail and dockable panels using the stable identifiers.
- DTP-04/16: context-sensitive toolbar and shared command registry.
- DTP-14: configurable workspace presets, reorderable icons, keyboard
  alternatives, floating panels, and profile-scoped persistence.
- DTP-15: browser and desktop regressions on large publications, including
  pagination and export equivalence, and mobile presentation isolation.

No new dependencies, server configuration, schema migration or new UI strings
are introduced in this slice.

# DTP-09 — Vector and transform tools (first slice)

The selected-frame inspector now offers proportional geometry scaling from
three fixed points (top left, center and bottom right), quarter-turn
rotation, regular polygon construction with 3–128 vertices, and horizontal
or vertical mirroring of polygon outlines. Scaling preserves the fixed
point even when the frame is rotated. Geometry bounds are checked before
applying changes. Existing lock controls remain authoritative.

These operations use the existing frame dimensions, rotation and normalized
polygon points, so the existing SVG outline, clipping, pagination and frame
export paths consume the same geometry. Scaling changes the frame boundary,
not the text size or intrinsic graphic size. Mirroring changes only the
outline, not the glyphs or graphic content. No schema or dependency changes.

Unit tests exercise geometry, anchors, bounds and polygon validity. Browser
coverage exercises the new controls. New labels are available in English,
Hungarian and German, with English fallback.

Independent freehand paths, Bezier curves, boolean path operations, multi-object
selection, shear, and full-content mirroring remain later work.

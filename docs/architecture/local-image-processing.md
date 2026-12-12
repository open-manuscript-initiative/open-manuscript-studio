# LCC-06 — Local image evidence and bounded screen renditions

Studio already keeps original image assets in its local asset repository and
creates reduced-resolution raster renditions for presentation graphics mode.
This increment strengthens that existing local path rather than changing the
portable OMI asset or the publication/print renderer.

## Original resource evidence

In Resources and links → Assets, **Check local payload** reads the actual
original bytes from the local repository. It compares the declared raw-byte
SHA-256 and size with the current payload and reports verified, mismatched,
missing, unverified (no recorded asset metadata) or unavailable evidence.
The digest and original dimensions are displayed where measurable.
A recognized header that differs from the declared media type is reported
separately. Results belong to the selected document and recorded asset metadata;
repeat the check to inspect later local changes.

PNG, JPEG and WebP headers are inspected without decoding pixels and with a
1 MiB header budget. Embedded ICC/EXIF and animation declarations are reported
as present, not detected or unknown. Unknown or truncated evidence is not
equivalent to absence. In particular PNG EXIF absence is not asserted from
only the metadata preceding IDAT. WebP VP8X declarations and PNG/JPEG
markers are not proof that the associated profile or metadata is valid.
The check does not perform ICC conversion, color-space certification,
image repair or independent press validation.

## Screen graphics

The PNG/JPEG/WebP screen resampler admits original sources up to 32 MiB
and 40 million measured pixels. It uses at most one active resampling job,
with at most 12 queued jobs and 64 MiB of queued source bytes. The device
target is capped at 4096 pixels per edge and approximately 8.5 million
pixels; images are not upscaled. Queued work is canceled when its component
is disposed. An active browser decode may still have to complete before its
resources can be released.

Animation declarations, EXIF markers and uncertain supported headers are
handled conservatively. If a safe reduced rendition cannot be produced, a
supported original within the preview pixel limit may be displayed unchanged;
otherwise screen mode displays a disclosed unavailable placeholder rather
than automatically decoding an oversized original. Unsupported formats such
as SVG stay on their existing original-rendering path; these resampler
limits are not a universal browser image sandbox. The original is available
through full graphics mode, subject to the device's resources.

Screen WebP/PNG renditions are transient display artifacts. They are never
written into the OMI asset repository or used as PDF, PDF/X, JATS, EPUB or
HTML publication originals. Screen conversions are not ICC-preserving
press proofs. Original bytes, their color profiles, their registered
identifiers and provenance remain untouched. Existing print/DPI preflight
and publication asset checksum checks remain authoritative for their
respective scopes.

## Mobile publication reader

The read-only reader resolves images in document order, including the image
behind SVG text labels. A figure with a missing source or asset record keeps
its caption and labels. The reader reports a partial preview if it skips an
image. Other rendering errors still stop the preview. HTML and print exports
keep their existing validation rules.

Each refresh reads a registered image at most once, verifies its size and
raw-byte SHA-256, and reuses the result for repeated figures. PNG, JPEG and
WebP use the screen pipeline above. The reader allows 8 MiB of input for
registered images and decoded legacy rasters together. It skips registered
files whose declared size exceeds the remaining allowance before reading
them. Embedded GIF and SVG data URLs pass through without resampling.

The reader counts the UTF-8 bytes of the page without image sources first.
Each inserted data URL and its attribute must fit in the space left under
8 MiB, including repeated uses. If the text and markup already exceed this
limit, the reader keeps them and omits the images. These allowances do not
bound total browser memory or the decoded size of GIF and SVG images.

Changing the manuscript, refreshing or leaving the reader cancels pending
work. The sandboxed frame receives only the current result. The reader
does not download missing artwork or write preview copies back to the document.

## Verification

The unit regressions check bounded PNG/JPEG/WebP header evidence, original
digest mismatches, missing assets and oversized/canceled previews. The
browser regression constructs a real PNG and resamples it locally, checks
serialized work and queued cancellation, and verifies the unchanged original
asset digest without invoking a publication processing endpoint.

Full device acceptance, image-rich issue/volume benchmarking, broader
format metadata support, worker-based processing and native packaging remain
follow-up work. This change is independent of the pending LCC-02–05
workstation-provider branches.

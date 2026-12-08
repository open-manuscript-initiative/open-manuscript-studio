# Editing across contributions and shared publication layouts

For a local volume on desktop, choose **Edit across contributions** in the manuscript workspace. It opens one editor for the full book on demand. A selection can span two studies, and one Undo reverses a formatting operation on the entire selection. Switch the control off to return to individual study editors. Their editing histories resume where they were parked. Whole-volume editing loads all body blocks and can use more memory than the default progressive editor.

In the HTML editor, single-column sections share a continuous view. For sections with different column settings, the HTML section selector displays the selected section at its own column count and gap. Choose **All sections in one column** for continuous cross-section selection. Publication preview can display the overall layout.

In a shared manuscript, a connected owner can initialize **Shared publication layout** from the committed shared revision. Owners and editors can save frame geometry, a named master’s dimensions, paragraph style font size, and text in plain table cells. Each save increments the shared layout version. When the version changes during an edit, review the new value before submitting the change again. The downloadable OMI contains the base revision, its assets and history, and a new revision with the saved layout. The working manuscript remains available for continued authoring. Changes made to its text after the layout baseline are independent.

Canonical layout and publication-authority endpoints use
`/api/v1/collaboration/documents/:documentId/`. The RC8 unversioned paths serve
the same handlers for compatibility. Only these publication endpoints have
been added to v1; manuscript collaboration and WebSocket routes are unchanged.
The export panel identifies the base revision and explains that subsequent
manuscript edits are outside the download. Export does not merge or publish.

## Physical Android acceptance

Use the universal APK from the **Android universal APK** job for the PR commit under test. Record the commit, APK SHA-256, phone model, Android and WebView versions. Use a separate device profile or test phone if the installed app uses a different signing key.

1. Copy the large DOCX and a previously saved OMI to local storage. Launch Studio, open the DOCX from the file picker, and record the time until a paragraph is visible and accepts a tap. Inspect a late section, a note and an image. Repeat by opening the file from Android’s file manager.
2. Enter a recognizable edit, switch through Proofreading and Publication, scroll through the mobile reader, rotate the phone and return to Manuscript. Check that the edit is present, then undo and redo it once.
3. Save a separate OMI copy, fully close Studio, and reopen the saved copy from the file manager. Verify the edit, note, image and section order. Record any crash, blank view or lost edit with the last completed step.

## Private Word fixture measurements

One local Chromium development run used a 6,134,218-byte document with 66 sections, 1,653 blocks and 93,708 words. The normalized model round trip matched. The Node import took 3.98 s and the first editable model was ready after 4.42 s.

| Browser measurement | Desktop | Emulated Android |
| --- | ---: | ---: |
| DOCX parsing | 3.29 s | 3.11 s |
| Start of parsing through first rendered workspace | 14.75 s | 15.32 s |
| Switch to visible publication workspace or reader | 7.08 s | 2.00 s |
| Return to visible authoring workspace | 3.57 s | 3.23 s |
| Sampled JS heap on return | 463 MiB | 725 MiB |

Navigation timings end when the workspace is visible. Completion of print pagination and sustained memory use on physical hardware require separate measurements.

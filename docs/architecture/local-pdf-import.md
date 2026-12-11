# LCC-04 — Local PDF import and semantic reconstruction

The PDF import panel defaults to **This workstation (local)**. This first LCC-04
increment uses the downloadable, paired workstation processor introduced in
#1390; it is not an in-browser PDF parser and does not yet require the native
app to bundle qpdf or Poppler. Install both tools on the workstation, start
`workstation.mjs` as described in the [workstation guide](../../local-typesetter/workstation.md),
and pair using its session code. This is a separate capability from browser
print preview.

## Local pipeline

1. Check the input signature and 100 MiB limit in the client.
2. Require an authenticated loopback workstation session. Even an earlier
   shared-server preference does not authorize an upload. A server selection
   in the pairing dialog is rejected before the PDF is transmitted.
3. POST the exact PDF bytes directly to the workstation's `/import/pdf`
   endpoint. The original filename is bounded and is never used as a path.
4. The workstation validates the binary signature, checks the physical page
   count with qpdf (1–2000), runs bounded Poppler bbox extraction, and passes
   the generated layout to the same reconstruction function as hosted import.
   The 128 MiB extracted-layout and 32 MiB JSON response limits are checked
   before accepting results. The workstation uses private temporary files,
   the filtered subprocess environment and existing single-job admission;
   temporary files are cleaned on completion or failure.
5. The client bounds and validates the returned structure, applies its
   existing page-furniture and footnote normalization, and displays the
   existing source/attribution review before creating an OMI manuscript.

The original PDF is never sent to the Studio API, and local failure does not
retry on the server. Users who explicitly choose **Studio server (upload)**
in the import panel retain the existing authenticated upload/poll/result
workflow. Normal publishing and collaboration traffic remains separate.

## Fidelity and resource boundaries

Reconstruction is heuristic: headings, paragraphs, reading order, running
headers and probable footnotes are inferred from the layout. OCR, exact
figure/table reconstruction and original page geometry are not supported;
warn explicitly about non-text pages and review the imported content.
No extracted document should be marked as a faithful facsimile.

The client can cancel waiting and discard any later result; the workstation's
current synchronous operation may continue until its bounded subprocesses
finish. Hosted cancellation similarly stops the client poll, not the already
admitted remote job. The workstation runs under the user's OS identity and
does not inherit the production systemd sandbox. Do not run it as an elevated
user. OS-level resource containment, physical device coverage, browser-only
and native adapters, multilingual/image-rich acceptance and complete OCR
remain follow-up work.

## Acceptance

- CI exercises real qpdf and Poppler with a two-page reference PDF including
  a blank page, and the shared reconstruction with mismatched page-count and
  textless inputs.
- Browser regressions exercise local-only pairing, exact PDF transfer, source
  review, and refusal to upload when the server is chosen instead of the
  workstation; hosted attribution tests explicitly select hosted import.
- No ISO or complete layout/semantic-fidelity claim is made by these tests.
  Track remaining LCC-04 acceptance under #1391.

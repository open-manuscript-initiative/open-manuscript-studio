# Studio PDF processing on a workstation

The workspace print preview runs inside the browser. Open **Workspace → Print preview** to read the first page, navigate, prepare all pages and use the system print dialog to print or save a PDF. No processing module or account on a render server is needed for this path.

For automatic PDF downloads, OJS/OMP transfers with reviewed physical page ranges, or a PDF/X press package, download **workstation.mjs** from Studio's **PDF processing** dialog. Run it on the computer that opens Studio. Use Node.js 24 and the tools for the operations you need.

| Operation | Local tools |
| --- | --- |
| Render a PDF for download or transfer | Vivliostyle CLI 11.0.4 and Chromium |
| Inspect and extract issue pages | qpdf and Poppler (pdftotext) |
| Produce PDF/X and press proofs | The Studio press toolchain, including Ghostscript 10, Python with pypdf 5 or newer, and the configured ICC output profile |

Install the pinned CLI in a local directory, then run the downloaded module from that directory. With npm:

```sh
npm install --prefix . @vivliostyle/cli@11.0.4
node workstation.mjs https://studio.openmanuscript.org
```

Use the origin shown in the Studio dialog for your installation. Set `VIVLIOSTYLE_EXECUTABLE_BROWSER` to an installed supported Chromium executable if the CLI has no browser. The processor also accepts the existing Vivliostyle, ICC and press validation environment settings. See [press configuration](https://github.com/open-manuscript-initiative/open-manuscript-studio/blob/main/docs/server/pdf-worker-environment.md).

Enter the session pairing code printed in the terminal. The processor binds to 127.0.0.1:43871, accepts only the configured Studio origin and processes one job at a time. If the browser requests local network access, allow it for your Studio origin. Closing the terminal ends the session. A connection or rendering failure never retries against the Studio server. The server is available as an explicit choice for installations that provide it.

The review and transfer steps still use Studio's existing publication workflow. Page ranges and PDF hashes refer to the finished PDF. Only final publication artifacts go through the existing transfer process. PDF/X validation status and optional press functionality depend on the workstation's tools, profile and validation settings.

## Magyarul

A **Munkaterület → Nyomtatási előnézet** a böngészőben tördel. Az összes oldal előkészítése után a nyomtatási párbeszédablakban PDF-ként is menthető a lapszám.

A közvetlen PDF-letöltéshez, az OJS/OMP-átadáshoz és a nyomdai csomaghoz töltsd le a **workstation.mjs** fájlt a **PDF-feldolgozás** ablakból. Az asztali gépen indítsd el Node.js 24-gyel, a fenti paranccsal és a saját Studio-példányod címével. A terminálban kapott munkamenetkódot másold be a Stúdióba. A lapszám oldalainak kivágásához a helyi gépen qpdf és Poppler szükséges. A nyomdai PDF/X-hez a helyi gép ICC-profilját és nyomdai eszközeit kell beállítani. A böngészős előnézethez ezek telepítése elhagyható.

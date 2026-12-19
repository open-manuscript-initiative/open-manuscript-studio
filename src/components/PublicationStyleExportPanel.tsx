import { beforePublication } from './code/beforePublication';
import { InstitutionalPdfSimulation } from './InstitutionalPdfSimulation';
import { NativePdfInspection } from './NativePdfInspection';
import { publicationProvenanceBudget } from '../services/publicationProvenanceBudget';
import { publicationErrorMessage } from '../i18n/publicationVerification';
import { PrivatePdfExports } from './InstitutionalPdfExport';
import { LocalPublicationPages } from './LocalPublicationPages';
import { PrintProductionPreviewDialog } from './PrintProductionPreviewDialog';
import { printProductionCopy } from '../i18n/printProduction';
import { PublicationProcessorSettings, LocalWorkstationQueueControls } from './PublicationProcessorDialog';
import { PrintProductionPanel } from './PrintProductionPanel';
import { preparePublicationHandoff, type PublicationHandoff } from '../services/publicationHandoff';
import { stageAppliedPublicationStyle } from '../app/publicationTemplateActions';
import { ensureManuscriptRevisionStateDigests } from '../model/revisionIntegrity';
import { saveExportBlob } from '../services/exportFileDelivery';
import { Download, FileCode2, FileText, Printer } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';

import { externalizeActiveManuscriptAssets } from '../app/assetActions';
import { useStudioStore } from '../app/useStudioStore';
import { useTranslation, tCatalog } from '../i18n';
import { getExportFormatCopy } from '../i18n/exportFormats';
import { createPublisherExportStylesheet } from '../model/publisherExportStyle';
import { resolvePublicationProfile } from '../model/publicationProfile';
import {
  buildPublisherHtmlPackage,
  OMI_PUBLISHER_HTML_PACKAGE_VERSION,
} from '../services/exportPublisherHtmlPackage';
import {
  buildSelectedPdfSource,
  pdfFileName,
  type PdfContentMode,
  type PdfExportMode,
} from '../services/exportPdf';
import {
  buildPublicationStyleCss,
  loadPublicationStyle,
} from '../services/publicationStyleExport';
import {
  preparePublicationArtifactWithBuildSidecar,
  savePublicationArtifactWithBuildSidecar,
  type PublicationArtifactSidecarInput,
} from '../services/publicationBuildSidecar';
import { isNativeStudio } from '../services/nativeManuscriptFile';
import { WebPublicationDownloads, type WebPublicationDownload } from './WebPublicationDownloads';
import { renderPdfArtifact } from '../services/vivliostylePdfApi';
import { capturePublicationProcessor, subscribeRenderReuseInvalidation } from '../services/publicationProcessor';
import { bindLocalPdfRenderReuseLifecycle, LocalPdfRenderReuse } from '../services/localPdfRenderReuse';
import { useAuthStore } from '../store/authStore';
import {
  buildStandaloneHtmlExport,
  OMI_STANDALONE_HTML_VERSION,
  type HtmlExportPackaging,
} from '../services/exportStandaloneHtml';

const reuseLabels = {
  en: { enable: 'Reuse the last unchanged local PDF', clear: 'Discard reusable PDF',
    hint: 'Optional: this panel can retain one successful local PDF in memory for up to two minutes. It must match the exact generated HTML, file name, open manuscript and processor pairing. Installed fonts or tools may have changed; turn this off for a fresh render. Never stored on the server or disk.',
    reused: 'Previously rendered local PDF reused; no new rendering request was sent.',
    changed: 'The manuscript or account changed during PDF preparation. Prepare it again.' },
  hu: { enable: 'Az utolsó változatlan helyi PDF újrafelhasználása', clear: 'Újrafelhasználható PDF elvetése',
    hint: 'Választható: ezen a panelen egy sikeres helyi PDF legfeljebb két percig maradhat memóriában. A generált HTML-nek, a fájlnévnek, a megnyitott kéziratnak és a feldolgozó párosításának pontosan egyeznie kell. A telepített betűtípusok vagy eszközök változhattak; friss rendereléshez kapcsold ki. Nem kerül lemezre vagy szerveres gyorsítótárba.',
    reused: 'A korábban elkészült helyi PDF került felhasználásra; nem indult új renderelési kérés.',
    changed: 'A kézirat vagy a fiók megváltozott a PDF előkészítése közben. Készítsd elő újra.' },
  de: { enable: 'Letztes unverändertes lokales PDF wiederverwenden', clear: 'Wiederverwendbares PDF verwerfen',
    hint: 'Optional: Dieses Panel kann ein erfolgreiches lokales PDF bis zu zwei Minuten im Speicher halten. Erzeugtes HTML, Dateiname, geöffnetes Manuskript und Prozessorkopplung müssen exakt übereinstimmen. Installierte Schriften oder Werkzeuge können sich geändert haben; für neues Rendern deaktivieren. Keine Speicherung auf Datenträger oder Server.',
    reused: 'Zuvor gerendertes lokales PDF wiederverwendet; kein neuer Rendering-Auftrag.',
    changed: 'Manuskript oder Konto wurde während der PDF-Vorbereitung geändert. Erneut vorbereiten.' },
};

export function PublicationStyleExportPanel() {
  const { locale } = useTranslation();
  const copy = copyFor(locale);
  const htmlCopy = getExportFormatCopy(locale);
  const manuscriptId = useStudioStore((state) => state.manuscript.id);
  const checkpoint = useStudioStore((state) => state.checkpoint);
  const [busy, setBusy] = useState<'pdf' | 'html' | 'press' | 'handoff' | null>(null);
  const [handoff, setHandoff] = useState<PublicationHandoff | null>(null);
  const handoffCopy = handoffLabels[locale] ?? handoffLabels.en!;
  const currentHandoff = handoff?.manuscriptId === manuscriptId ? handoff : null;
  const [previewHtml, setPreviewHtml] = useState<string | null>(null);
  const [pdfReuse] = useState(() => new LocalPdfRenderReuse());
  const [allowPdfReuse, setAllowPdfReuse] = useState(false);
  const [reusedPdf, setReusedPdf] = useState(false);
  const reuseCopy = reuseLabels[locale as keyof typeof reuseLabels] ?? reuseLabels.en;
  const mounted = useRef(false);
  const pdfInFlight = useRef(false);
  const openGeneration = useRef(0);
  const sourceGeneration = useRef(0);
  useEffect(() => {
    mounted.current = true;
    const invalidateOpen = () => { openGeneration.current++; };
    const stopProcessor = subscribeRenderReuseInvalidation(pdfReuse.clear);
    const stopDocument = useStudioStore.subscribe((state, previous) => {
      if (state.hasOpenDocument !== previous.hasOpenDocument || state.manuscript.id !== previous.manuscript.id) {
        invalidateOpen();
      }
      if (!state.hasOpenDocument || state.manuscript !== previous.manuscript) {
        sourceGeneration.current++;
        pdfReuse.clear();
      }
    });
    const stopAccount = useAuthStore.subscribe((state, previous) => {
      if (state.session?.userId !== previous.session?.userId ||
          state.session?.createdAt !== previous.session?.createdAt) {
        invalidateOpen();
        pdfReuse.clear();
      }
    });
    const stopLifecycle = bindLocalPdfRenderReuseLifecycle(pdfReuse);
    return () => {
      mounted.current = false;
      invalidateOpen();
      stopProcessor(); stopDocument(); stopAccount();
      stopLifecycle();
    };
  }, [pdfReuse]);
  const [pdfContentMode, setPdfContentMode] = useState<PdfContentMode>('publication');
  const [pdfMode, setPdfMode] = useState<PdfExportMode>('print');
  const [htmlPackaging, setHtmlPackaging] = useState<HtmlExportPackaging>('standalone');
  const [message, setMessage] = useState('');
  const [webDownload, setWebDownload] = useState<WebPublicationDownload | null>(null);
  const selectedContentDescription = pdfContentMode === 'publication'
    ? copy.pdfPublicationDescription
    : copy.pdfEditorialDescription;
  const selectedModeDescription = pdfMode === 'print'
    ? copy.pdfPrintDescription
    : copy.pdfInteractiveDescription;


  async function deliverPublication(
    input: PublicationArtifactSidecarInput,
    successMessage: string,
    options?: { assertCurrent(): void; onReady(): void },
  ): Promise<void> {
    const assertCurrent = options?.assertCurrent;
    if (!isNativeStudio()) {
      const prepared = await preparePublicationArtifactWithBuildSidecar(input, assertCurrent);
      assertCurrent?.();
      setWebDownload({
        artifact: input.artifact,
        fileName: input.fileName,
        sidecarText: prepared.sidecarText,
        sidecarFileName: prepared.sidecarFileName,
      });
      options?.onReady();
      return;
    }
    const saved = await savePublicationArtifactWithBuildSidecar(input, assertCurrent);
    // The native save commits at its first write and finishes the matching
    // sidecar. A later context change must not label that saved snapshot as
    // failed or publish its success into a different document/account.
    try { assertCurrent?.(); } catch { return; }
    setMessage(
      saved.delivery.saved && saved.delivery.sidecarSaved
        ? successMessage
        : copy.saveCancelled,
    );
    if (saved.delivery.saved && saved.delivery.sidecarSaved) options?.onReady();
  }

  async function prepareHandoff(): Promise<void> {
    if (busy) return;
    if (!await beforePublication(locale)) return;
    setBusy('handoff'); setMessage(''); setHandoff(null); setWebDownload(null);
    try {
      const source = useStudioStore.getState().manuscript;
      await externalizeActiveManuscriptAssets();
      if (useStudioStore.getState().manuscript.id !== source.id) throw new Error(handoffCopy[10]);
      // Persist the effective publication format in its existing portable extension.
      stageAppliedPublicationStyle(loadPublicationStyle(useStudioStore.getState().manuscript));
      checkpoint('export');
      const committed = useStudioStore.getState().manuscript;
      const enriched = ensureManuscriptRevisionStateDigests(committed);
      if (enriched !== committed) useStudioStore.setState({ manuscript: enriched });
      const prepared = await preparePublicationHandoff(enriched);
      if (useStudioStore.getState().manuscript !== enriched) throw new Error(handoffCopy[10]);
      setHandoff(prepared);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : copy.exportError);
    } finally { setBusy(null); }
  }

  async function deliverHandoff(): Promise<void> {
    if (busy || !currentHandoff) return;
    setBusy('handoff');
    try {
      const saved = await saveExportBlob(currentHandoff.blob, currentHandoff.fileName);
      setMessage(saved.saved ? handoffCopy[9]! : copy.saveCancelled);
    } catch (error) { setMessage(error instanceof Error ? error.message : copy.exportError); }
    finally { setBusy(null); }
  }

  async function exportHtml(): Promise<void> {
    if (busy) return;
    if (!await beforePublication(locale)) return;
    setBusy('html');
    setMessage('');
    setWebDownload(null);
    try {
      publicationProvenanceBudget.assertAvailable();
      await externalizeActiveManuscriptAssets();
      checkpoint('export');
      const committed = useStudioStore.getState().manuscript;
      const profile = resolvePublicationProfile(committed);
      const style = loadPublicationStyle(committed);
      const htmlCss = buildPublicationStyleCss(style, 'html');
      const head = committed.revisionHistory.revisions.find(
        (revision) => revision.id === committed.headRevisionId,
      );
      const styledProfile = {
        ...profile,
        exportStylesheet: createPublisherExportStylesheet(
          `${style.id}-html.css`,
          htmlCss,
          head?.createdAt ?? committed.updatedAt,
        ),
      };
      const standalone = htmlPackaging === 'standalone';
      const result = standalone
        ? await buildStandaloneHtmlExport(committed, styledProfile)
        : await buildPublisherHtmlPackage(committed, styledProfile);
      if ('validForExport' in result && !result.validForExport) {
        setMessage(copy.exportError);
        return;
      }
      const fileName = standalone ? result.fileName.replace(/\.html$/i, '.styled.html') : result.fileName.replace(
        /\.html\.zip$/i,
        '.styled-html.zip',
      );
      await deliverPublication({
        manuscript: committed,
        profile: styledProfile,
        artifact: result.blob,
        fileName,
        format: 'html',
        mediaType: standalone ? 'text/html;charset=utf-8' : 'application/zip',
        renderer: standalone ? 'open-manuscript-studio-standalone-html' : 'open-manuscript-studio-publisher-html-package',
        rendererVersion: standalone ? OMI_STANDALONE_HTML_VERSION : OMI_PUBLISHER_HTML_PACKAGE_VERSION,
      }, copy.htmlReady);
    } catch (error) {
      setMessage(publicationErrorMessage(locale, error, copy.exportError));
    } finally {
      setBusy(null);
    }
  }

  async function exportPdf(preview = false): Promise<void> {
    if (busy || pdfInFlight.current) return;
    if (!await beforePublication(locale)) return;
    pdfInFlight.current = true;
    setBusy('pdf');
    setMessage('');
    setWebDownload(null);
    setReusedPdf(false);
    const account = useAuthStore.getState().session;
    const expectedOpenGeneration = openGeneration.current;
    const assertOpen = () => {
      const current = useAuthStore.getState().session;
      const state = useStudioStore.getState();
      if (!mounted.current || openGeneration.current !== expectedOpenGeneration ||
          !state.hasOpenDocument || state.manuscript.id !== manuscriptId ||
          current?.userId !== account?.userId || current?.createdAt !== account?.createdAt) {
        throw new Error(reuseCopy.changed);
      }
    };
    try {
      assertOpen();
      if (!preview) publicationProvenanceBudget.assertAvailable();
      await externalizeActiveManuscriptAssets();
      assertOpen();
      checkpoint('export');
      const committed = useStudioStore.getState().manuscript;
      const expectedSourceGeneration = sourceGeneration.current;
      const assertCurrent = () => {
        assertOpen();
        // Returning to a previous tab can restore the same manuscript object.
        // It must not reactivate an export invalidated while the tab was away.
        if (sourceGeneration.current !== expectedSourceGeneration ||
            useStudioStore.getState().manuscript !== committed) throw new Error(reuseCopy.changed);
      };
      const profile = resolvePublicationProfile(committed);
      const html = await buildSelectedPdfSource(committed, profile, pdfMode, pdfContentMode);
      assertCurrent();
      if (preview) { setPreviewHtml(html); return; }
      const fileName = pdfFileName(committed, pdfMode);
      const processor = await capturePublicationProcessor();
      assertCurrent();
      const { artifact, reused } = await pdfReuse.render({
        enabled: allowPdfReuse, source: committed, html, fileName, processor, assertCurrent,
      }, () => renderPdfArtifact(html, fileName, undefined, processor));
      assertCurrent();
      processor.assertCurrent();
      const assertDeliveryCurrent = () => {
        assertCurrent();
        processor.assertCurrent();
      };
      await deliverPublication({
        manuscript: committed,
        profile,
        artifact: artifact.blob,
        fileName,
        format: pdfMode === 'interactive' ? 'pdf-interactive' : 'pdf-print',
        mediaType: 'application/pdf',
        renderer: artifact.renderer,
        rendererVersion: artifact.rendererVersion,
        rendererInput: {
          value: html,
          mediaType: 'text/html;charset=utf-8',
        },
      }, copy.pdfReady, { assertCurrent: assertDeliveryCurrent, onReady: () => setReusedPdf(reused) });
    } catch (error) {
      setWebDownload(null);
      setReusedPdf(false);
      setMessage(publicationErrorMessage(locale, error, copy.exportError));
    } finally {
      pdfInFlight.current = false;
      setBusy(null);
    }
  }

  return (
    <section className="publication-style-export-panel" aria-labelledby="publication-style-export-title">
      <div className="publication-profile-section-heading">
        <div>
          <h4 id="publication-style-export-title">{copy.title}</h4>
          <p>{copy.description}</p>
        </div>
        <PublicationProcessorSettings />
        <Printer size={20} aria-hidden="true" />
      </div>

      <LocalWorkstationQueueControls />
      <div className="publication-style-export-options">
        <article className="publication-style-export-option">
          <FileText size={22} aria-hidden="true" />
          <div>
            <strong>{tCatalog("/uncataloguedUi/components-publicationstyleexportpanel/pdf-e0012bd")} {copy.print}</strong>
            <p>{copy.pdfDescription}</p>
            <div className="studio-manuscript-fields">
              <label>
                <span>{copy.pdfContent}</span>
                <select value={pdfContentMode} disabled={busy !== null} onChange={(event) => { pdfReuse.clear(); setReusedPdf(false); setPdfContentMode(event.target.value as PdfContentMode); }}>
                  <option value="publication">{copy.pdfPublication}</option>
                  <option value="editorial">{copy.pdfEditorial}</option>
                </select>
              </label>
              <label>
                <span>{copy.pdfMode}</span>
                <select value={pdfMode} disabled={busy !== null} onChange={(event) => { pdfReuse.clear(); setReusedPdf(false); setPdfMode(event.target.value as PdfExportMode); }}>
                  <option value="print">{copy.pdfPrint}</option>
                  <option value="interactive">{copy.pdfInteractive}</option>
                </select>
              </label>
            </div>
            <p className="studio-settings-hint" data-pdf-content={pdfContentMode}>{selectedContentDescription}</p>
            <p className="studio-settings-hint" data-pdf-mode={pdfMode}>{selectedModeDescription}</p>
            <label>
              <input type="checkbox" checked={allowPdfReuse} disabled={busy !== null} onChange={(event) => {
                pdfReuse.clear(); setReusedPdf(false); setAllowPdfReuse(event.target.checked);
              }} /> {reuseCopy.enable}
            </label>
            <p className="studio-settings-hint">{reuseCopy.hint}</p>
            {allowPdfReuse && <button type="button" disabled={busy !== null} onClick={() => {
              pdfReuse.clear(); setReusedPdf(false);
            }}>{reuseCopy.clear}</button>}
            {reusedPdf && <p role="status">{reuseCopy.reused}</p>}
          </div>
          <button type="button" disabled={busy !== null} onClick={() => void exportPdf(true)}><Printer size={16} aria-hidden="true" />{copy.print}</button>
          {previewHtml && <PrintProductionPreviewDialog title={copy.print} closeLabel={printProductionCopy(locale).closePreview} onClose={() => setPreviewHtml(null)}>
            <LocalPublicationPages title={copy.print} html={previewHtml} locale={locale} copy={printProductionCopy(locale)} preparePrint />
          </PrintProductionPreviewDialog>}
          <button type="button" className="studio-menu-primary-action" disabled={busy !== null} onClick={() => void exportPdf()}>
            <Download size={16} aria-hidden="true" />
            {busy === 'pdf' ? copy.preparing : copy.exportPdf}
          </button>
        </article>

        <article className="publication-style-export-option">
          <FileCode2 size={22} aria-hidden="true" />
          <div>
            <strong>{copy.htmlLabel}</strong>
            <p>{copy.htmlDescription}</p>
            <div className="studio-manuscript-fields">
              <label>
                <span>{htmlCopy.htmlPackaging}</span>
                <select value={htmlPackaging} disabled={busy !== null} onChange={(event) => { setHtmlPackaging(event.target.value as HtmlExportPackaging); setWebDownload(null); }}>
                  <option value="standalone">{htmlCopy.htmlStandalone}</option>
                  <option value="package">{htmlCopy.htmlPackage}</option>
                </select>
              </label>
            </div>
            <p className="studio-settings-hint">{htmlPackaging === 'standalone' ? htmlCopy.htmlStandaloneDescription : htmlCopy.htmlDescription}</p>
          </div>
          <button type="button" className="studio-menu-primary-action" disabled={busy !== null} onClick={() => void exportHtml()}>
            <Download size={16} aria-hidden="true" />
            {busy === 'html' ? copy.preparing : copy.exportHtml}
          </button>
        </article>
      </div>

      {isNativeStudio() ? <NativePdfInspection locale={locale} disabled={busy !== null} /> : null}
      {isNativeStudio() && <InstitutionalPdfSimulation locale={locale} disabled={busy !== null} />}
      <PrivatePdfExports native={isNativeStudio()}
        key={JSON.stringify([manuscriptId, pdfMode, pdfContentMode])}
        locale={locale} mode={pdfMode} content={pdfContentMode} disabled={busy !== null}
        selection={(pdfContentMode === 'publication' ? copy.pdfPublication : copy.pdfEditorial) +
          ' · ' + (pdfMode === 'interactive' ? copy.pdfInteractive : copy.pdfPrint)}
      />

      <section className="publication-handoff-panel" aria-label={handoffCopy[0]}>
        <h4>{handoffCopy[0]}</h4>
        <p>{handoffCopy[1]}</p>
        <button type="button" className="studio-menu-secondary-action" disabled={busy !== null} onClick={() => void prepareHandoff()}>{busy === 'handoff' ? copy.preparing : handoffCopy[2]}</button>
        {currentHandoff ? <div className="publication-handoff-review">
          <strong>{handoffCopy[3]}</strong>
          <dl>
            <dt>{handoffCopy[4]}</dt><dd>{currentHandoff.summary.assetCount}</dd>
            <dt>{handoffCopy[5]}</dt><dd>{currentHandoff.summary.revisionCount}</dd>
            <dt>{handoffCopy[6]}</dt><dd>{currentHandoff.summary.verifiedChecksums}/{currentHandoff.summary.declaredChecksums}</dd>
            <dt>{handoffCopy[7]}</dt><dd>{currentHandoff.fontFamilies.join(', ') || '—'}</dd>
            <dt>{handoffCopy[11]}</dt><dd>{(currentHandoff.blob.size / 1048576).toLocaleString(locale, { maximumFractionDigits: 2 })} MiB</dd>
            <dt>{handoffCopy[12]}</dt><dd>{currentHandoff.headRevisionId}</dd>
          </dl>
          {currentHandoff.warnings.length ? <ul>{currentHandoff.warnings.map((warning, index) => <li key={index}>{warning.message}</li>)}</ul> : null}
          <button type="button" className="studio-menu-primary-action" disabled={busy !== null} onClick={() => void deliverHandoff()}><Download size={16} aria-hidden="true" />{handoffCopy[8]}</button>
          <button type="button" className="studio-menu-secondary-action" disabled={busy !== null} onClick={() => setHandoff(null)}>{handoffCopy[13]}</button>
        </div> : null}
      </section>
      <PrintProductionPanel key={manuscriptId} disabled={busy !== null} busy={busy === 'press'} onBusy={(active) => { setBusy(active ? 'press' : null); if (active) { setMessage(''); setWebDownload(null); } }} deliver={deliverPublication} />
      {message ? <p className="publication-style-export-message" role="status">{message}</p> : null}
      {webDownload ? <WebPublicationDownloads download={webDownload} /> : null}
      <p className="publication-style-export-note">{copy.note}</p>
    </section>
  );
}

function copyFor(locale: string) {
  if (locale === 'hu') return {
    title: 'Nyomtatás és vizuális export',
    description: 'Nyomtatás előtt kiválasztható a semleges szerkesztői kéziratnézet vagy a Kiadványszerkesztőben kialakított tördelt kiadvány.',
    print: 'nyomtatás',
    pdfDescription: 'A választott nézetből a Studio Vivliostyle segítségével tényleges, lapozott PDF-fájlt készít.',
    pdfContent: 'Nyomtatási nézet',
    pdfPublication: 'Tördelt kiadvány',
    pdfEditorial: 'Nyers / szerkesztői',
    pdfPublicationDescription: 'A Stílus szerkesztőben látható WYSIWYG tördelést, oldalméretet, margókat, élőfejet, jegyzeteket és tördelési korrektúrákat használja.',
    pdfEditorialDescription: 'Semleges kéziratnyomat: a tartalmi szerkezet, jegyzetek és hivatkozások megmaradnak, a kiadói tipográfia és végleges oldaltördelés nem.',
    pdfMode: 'PDF változat',
    pdfPrint: 'Nyomtatott',
    pdfInteractive: 'Interaktív',
    pdfPrintDescription: 'A fizikai nyomtatásra és archiválásra szánt változat nem tartalmaz aktív hiperhivatkozásokat.',
    pdfInteractiveDescription: 'A belső és külső hivatkozások kattinthatók maradnak a PDF-ben.',
    htmlLabel: 'Stílusozott HTML webnézet',
    htmlDescription: 'Folyamatos webes nézet ugyanazzal a tipográfiával, de élőfej, oldalszám, lapméret és oldaltörés nélkül.',
    exportPdf: 'PDF készítése', exportHtml: 'HTML webnézet exportálása', preparing: 'Előkészítés…', preparingPdf: 'PDF előkészítése…',
    pdfReady: 'A PDF-fájl elkészült.', saveCancelled: 'A PDF mentése megszakítva.', htmlReady: 'A stílusozott HTML-export elkészült.',
    exportError: 'A nyomtatási/export nézet nem készíthető el.',
    note: 'A tördelt változat a mentett kiadványstílus nyomdai geometriáját használja. A nyers/szerkesztői változat csak a dokumentum szemantikai szerkezetét és tartalmát formázza olvasható nyomattá.'
  };
  if (locale === 'de') return {
    title: 'Drucken und visueller Export', description: 'Vor dem Drucken kann zwischen einer neutralen redaktionellen Manuskriptansicht und der im Publikationseditor gesetzten Publikation gewählt werden.',
    print: 'Drucken',
    pdfDescription: 'Studio erzeugt aus der gewählten Ansicht mit Vivliostyle eine echte paginierte PDF-Datei.',
    pdfContent: 'Druckansicht', pdfPublication: 'Gesetzte Publikation', pdfEditorial: 'Redaktionell / Manuskript',
    pdfPublicationDescription: 'Verwendet den im Stil-Editor sichtbaren WYSIWYG-Satz einschließlich Seitengröße, Rändern, Kolumnentiteln, Fußnoten und Satzkorrekturen.',
    pdfEditorialDescription: 'Neutraler Manuskriptausdruck: Struktur, Anmerkungen und Verweise bleiben erhalten, Verlagstypografie und endgültiger Satz werden nicht angewendet.',
    pdfMode: 'PDF-Variante', pdfPrint: 'Druck', pdfInteractive: 'Interaktiv',
    pdfPrintDescription: 'Die für physischen Druck und Archivierung bestimmte Variante enthält keine aktiven Hyperlinks.',
    pdfInteractiveDescription: 'Interne und externe Verweise bleiben im PDF anklickbar.',
    htmlLabel: 'Formatierte HTML-Webansicht',
    htmlDescription: 'Fortlaufende Webansicht mit derselben Typografie, jedoch ohne Kolumnentitel, Seitenzahlen, Seitengröße oder Seitenumbrüche.',
    exportPdf: 'PDF erstellen', exportHtml: 'HTML-Webansicht exportieren', preparing: 'Wird vorbereitet…', preparingPdf: 'PDF wird vorbereitet…',
    pdfReady: 'Die PDF-Datei wurde erstellt.', saveCancelled: 'Das Speichern der PDF-Datei wurde abgebrochen.', htmlReady: 'Der formatierte HTML-Export wurde erstellt.',
    exportError: 'Die PDF-/Exportausgabe konnte nicht erstellt werden.',
    note: 'Die gesetzte Variante verwendet die gespeicherte Druckgeometrie des Publikationsstils. Die redaktionelle Variante formatiert nur die semantische Struktur und den Inhalt als lesbaren Ausdruck.'
  };
  return {
    title: 'Print and visual export', description: 'Before printing, choose either a neutral editorial manuscript view or the typeset publication created in the Publication Editor.',
    print: 'print',
    pdfDescription: 'Studio uses Vivliostyle to produce a real paginated PDF artifact from the selected view.',
    pdfContent: 'Print view', pdfPublication: 'Typeset publication', pdfEditorial: 'Editorial / manuscript',
    pdfPublicationDescription: 'Uses the WYSIWYG layout shown in the Style editor, including page size, margins, running headers, notes and typesetting corrections.',
    pdfEditorialDescription: 'Neutral manuscript print: structure, notes and references remain, while publisher typography and final pagination are not applied.',
    pdfMode: 'PDF variant', pdfPrint: 'Print', pdfInteractive: 'Interactive',
    pdfPrintDescription: 'The physical-print and archive variant contains no active hyperlinks.',
    pdfInteractiveDescription: 'Internal and external references remain clickable in the PDF.',
    htmlLabel: 'Styled HTML web view',
    htmlDescription: 'Continuous web view with the same typography, but no running header, page numbers, page size or page breaks.',
    exportPdf: 'Create PDF', exportHtml: 'Export HTML web view', preparing: 'Preparing…', preparingPdf: 'Preparing PDF…',
    pdfReady: 'The PDF file is ready.', saveCancelled: 'PDF file save cancelled.', htmlReady: 'The styled HTML export is ready.',
    exportError: 'The PDF/export output could not be created.',
    note: 'The typeset variant uses the saved publication-style print geometry. The editorial variant formats only the document semantic structure and content as a readable printout.'
  };
}


const handoffLabels: Record<string, readonly string[]> = {
 en: ['Verified OMI handoff', 'Includes the manuscript, revision history (including unpublished content), saved publication settings and stored assets. Font names are listed, not font files. Share only with authorized recipients. Preparation saves the current style and checkpoints the manuscript.', 'Prepare and verify package', 'Archive round-trip checks passed', 'Assets', 'Revisions', 'Verified SHA-256 checksums', 'Declared style font families (partial)', 'Save reviewed OMI snapshot', 'The OMI snapshot was saved or download started.', 'The manuscript changed during preparation. Try again.', 'Archive size', 'Packaged head revision', 'Discard reviewed snapshot'],
 hu: ['Ellenőrzött OMI-átadási csomag', 'Tartalmazza a kéziratot, a verziótörténetet (a nem publikált tartalmakat is), a mentett kiadványbeállításokat és a tárolt erőforrásokat. A betűtípusok neveit listázza, nem a betűtípusfájlokat. Csak jogosult címzettnek add át. Az előkészítés menti az aktuális stílust és verziópontot hoz létre.', 'Csomag előkészítése és ellenőrzése', 'A csomag visszaolvasási ellenőrzése sikeres', 'Erőforrások', 'Verziók', 'Ellenőrzött SHA-256 összegek', 'Deklarált stílusbetűtípusok (részleges)', 'Ellenőrzött OMI-pillanatkép mentése', 'Az OMI-pillanatkép mentése vagy letöltése elindult.', 'A kézirat megváltozott az előkészítés közben. Próbáld újra.', 'Csomagméret', 'Csomagolt vezető verzió', 'Ellenőrzött pillanatkép elvetése'],
 de: ['Geprüftes OMI-Übergabepaket', 'Enthält Manuskript, Versionsverlauf (auch unveröffentlichte Inhalte), gespeicherte Publikationseinstellungen und Ressourcen. Schriftfamilien werden aufgelistet, Schriftdateien nicht. Nur an berechtigte Empfänger weitergeben. Die Vorbereitung speichert den Stil und erstellt einen Versionspunkt.', 'Paket vorbereiten und prüfen', 'Archiv-Rückleseprüfung bestanden', 'Ressourcen', 'Revisionen', 'Geprüfte SHA-256-Prüfsummen', 'Deklarierte Stil-Schriftfamilien (teilweise)', 'Geprüften OMI-Stand speichern', 'OMI-Stand gespeichert oder Download gestartet.', 'Das Manuskript wurde während der Vorbereitung geändert. Erneut versuchen.', 'Archivgröße', 'Verpackte Hauptrevision', 'Geprüften Stand verwerfen'],
};

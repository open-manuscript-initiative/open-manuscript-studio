import { beforePublication } from './code/beforePublication';
import { WorkspacePrintPreview } from './WorkspacePrintPreview';
import { getCatalogSurface } from '../i18n/catalogSurface';
import { useEffect, useRef, useState } from 'react';
import { useStudioStore } from '../app/useStudioStore';
import { useTranslation } from '../i18n';
import { getExportFormatCopy } from '../i18n/exportFormats';
import { publicationErrorMessage } from '../i18n/publicationVerification';
import { subscribeNativeServerSelection } from '../platform/nativeServerSelection';
import { isNativeStudio } from '../services/nativeManuscriptFile';
import { preparePublicationArtifactWithBuildSidecar, savePublicationArtifactWithBuildSidecar } from '../services/publicationBuildSidecar';
import { capturePublicationProcessor, subscribeRenderReuseInvalidation } from '../services/publicationProcessor';
import { publicationProvenanceBudget } from '../services/publicationProvenanceBudget';
import { getStudioApiBaseUrl } from '../services/studioServer';
import { useAuthStore } from '../store/authStore';
import type { OmiManuscript } from '../types/omi';
import { WebPublicationDownloads, type WebPublicationDownload } from './WebPublicationDownloads';
import './MobilePublicationPresentation.css';

const labels = {
  en: ['Publication editor', 'Read-only publication preview. Edit layout on a desktop computer.', 'Refresh preview', 'Save print PDF', 'Preparing preview…', 'The manuscript has changed. Refresh the preview.', 'Preparing PDF on the configured Studio server…', 'Save the PDF to view the exact printed pages in your PDF reader.', 'No preview is available.', 'Publication preview'],
  hu: ['Kiadványszerkesztő', 'Csak olvasható kiadványbemutató. A tördelés asztali gépen szerkeszthető.', 'Bemutató frissítése', 'Nyomtatási PDF mentése', 'Bemutató előkészítése…', 'A kézirat megváltozott. Frissítsd a bemutatót.', 'PDF előállítása a beállított Studio szerveren…', 'A pontos nyomtatott oldalak megtekintéséhez mentsd a PDF-et, és nyisd meg a PDF-olvasóban.', 'A bemutató nem érhető el.', 'Kiadványbemutató'],
  de: ['Publikationseditor', 'Schreibgeschützte Publikationsvorschau. Layout am Desktop bearbeiten.', 'Vorschau aktualisieren', 'Druck-PDF speichern', 'Vorschau wird erstellt…', 'Das Manuskript wurde geändert. Vorschau aktualisieren.', 'PDF wird auf dem konfigurierten Studio-Server erstellt…', 'PDF speichern und im PDF-Reader öffnen, um die exakten Druckseiten anzusehen.', 'Keine Vorschau verfügbar.', 'Publikationsvorschau'],
  fr: ['Éditeur de publication', 'Aperçu en lecture seule. Modifier la mise en page sur un ordinateur.', 'Actualiser l’aperçu', 'Enregistrer le PDF imprimable', 'Préparation de l’aperçu…', 'Le manuscrit a changé. Actualisez l’aperçu.', 'Création du PDF sur le serveur Studio configuré…', 'Enregistrez le PDF et ouvrez-le pour voir les pages imprimées exactes.', 'Aucun aperçu disponible.', 'Aperçu de publication'],
  it: ['Editor della pubblicazione', 'Anteprima in sola lettura. Modificare l’impaginazione sul computer.', 'Aggiorna anteprima', 'Salva PDF di stampa', 'Preparazione anteprima…', 'Il manoscritto è cambiato. Aggiorna l’anteprima.', 'Creazione del PDF sul server Studio configurato…', 'Salva e apri il PDF per visualizzare le pagine esatte.', 'Anteprima non disponibile.', 'Anteprima della pubblicazione'],
  es: ['Editor de publicaciones', 'Vista previa de solo lectura. Edita la maquetación en un ordenador.', 'Actualizar vista previa', 'Guardar PDF de impresión', 'Preparando vista previa…', 'El manuscrito ha cambiado. Actualiza la vista previa.', 'Generando PDF en el servidor Studio configurado…', 'Guarda y abre el PDF para ver las páginas impresas exactas.', 'Vista previa no disponible.', 'Vista previa de publicación'],
  nl: ['Publicatie-editor', 'Alleen-lezen voorbeeld. Bewerk de opmaak op een desktopcomputer.', 'Voorbeeld vernieuwen', 'Afdruk-PDF opslaan', 'Voorbeeld voorbereiden…', 'Het manuscript is gewijzigd. Vernieuw het voorbeeld.', 'PDF maken op de ingestelde Studio-server…', 'Sla de PDF op en open deze om de exacte afdrukpagina’s te bekijken.', 'Geen voorbeeld beschikbaar.', 'Publicatievoorbeeld'],
  pl: ['Edytor publikacji', 'Podgląd tylko do odczytu. Edytuj układ na komputerze.', 'Odśwież podgląd', 'Zapisz PDF do druku', 'Przygotowywanie podglądu…', 'Rękopis się zmienił. Odśwież podgląd.', 'Tworzenie PDF na skonfigurowanym serwerze Studio…', 'Zapisz i otwórz PDF, aby zobaczyć dokładne strony do druku.', 'Podgląd niedostępny.', 'Podgląd publikacji'],
} as const;
const imageWarnings = {
  en: 'Some images are unavailable in the lightweight preview. Use the print PDF for full fidelity.',
  hu: 'Egyes képek nem érhetők el a könnyített bemutatóban. A teljes megjelenítéshez használd a nyomtatási PDF-et.',
  de: 'Einige Bilder fehlen in der kompakten Vorschau. Für die vollständige Darstellung das Druck-PDF verwenden.',
  fr: 'Certaines images sont indisponibles dans cet aperçu léger. Utilisez le PDF imprimable.',
  it: 'Alcune immagini non sono disponibili nell’anteprima leggera. Usa il PDF di stampa.',
  es: 'Algunas imágenes no están disponibles en la vista ligera. Usa el PDF de impresión.',
  nl: 'Sommige afbeeldingen ontbreken in het lichte voorbeeld. Gebruik de afdruk-PDF.',
  pl: 'Niektóre obrazy są niedostępne w lekkim podglądzie. Użyj PDF do druku.',
} as const;
const exportChanged = {
  en: 'The manuscript, account or PDF processor changed. Prepare the PDF again.',
  hu: 'A kézirat, a fiók vagy a PDF-feldolgozó megváltozott. Készítsd elő újra a PDF-et.',
  de: 'Manuskript, Konto oder PDF-Verarbeitung wurde geändert. Das PDF erneut vorbereiten.',
} as const;

/** A separate, scriptless reader. No publication canvas, editor, pagination
 * observer, style mutation, or publication-transfer workspace. Only an explicit
 * PDF export checkpoints its source; opening and refreshing remain read-only. */
export function MobilePublicationPresentation({ onEditLayout }: { onEditLayout?: () => void } = {}) {
  const { locale } = useTranslation();
  const copy = getCatalogSurface(locale, 'interface', 'mobilePublicationPresentationLabels') ?? labels[locale.split(/[-_]/)[0] as keyof typeof labels] ?? labels.en;
  const exportCopy = getExportFormatCopy(locale);
  const changedMessage = exportChanged[locale.split(/[-_]/)[0] as keyof typeof exportChanged] ?? copy[5];
  const current = useStudioStore(state => state.manuscript);
  const [source, setSource] = useState<OmiManuscript>(() => current);
  const [refresh, setRefresh] = useState(0);
  const [printOpen, setPrintOpen] = useState(false);
  const [html, setHtml] = useState('');
  const [previewBusy, setPreviewBusy] = useState(true);
  const [pdfBusy, setPdfBusy] = useState(false);
  const [previewError, setPreviewError] = useState('');
  const [exportError, setExportError] = useState('');
  const [notice, setNotice] = useState('');
  const [readyPdf, setReadyPdf] = useState<{ download: WebPublicationDownload; assertCurrent(): void } | null>(null);
  const [imageWarning, setImageWarning] = useState(false);
  const mounted = useRef(false);
  const pdfLock = useRef(false);
  const sourceGeneration = useRef(0);
  const processorGeneration = useRef(0);
  const activePdf = useRef<{ controller: AbortController; processorBound: boolean } | null>(null);
  const busy = previewBusy || pdfBusy;
  const stale = current !== source;
  useEffect(() => {
    mounted.current = true;
    const clearDelivery = () => {
      if (mounted.current) { setReadyPdf(null); setNotice(''); }
    };
    const invalidateSource = () => {
      sourceGeneration.current++;
      activePdf.current?.controller.abort();
      clearDelivery();
    };
    const stopDocument = useStudioStore.subscribe((state, previous) => {
      if (state.manuscript !== previous.manuscript || state.hasOpenDocument !== previous.hasOpenDocument) invalidateSource();
    });
    const stopAccount = useAuthStore.subscribe((state, previous) => {
      if (state.session?.userId !== previous.session?.userId || state.session?.createdAt !== previous.session?.createdAt) invalidateSource();
    });
    const stopProcessor = subscribeRenderReuseInvalidation(() => {
      processorGeneration.current++;
      // Initial local lease capture can initialize its reuse scope. Bind only
      // after that capture; later selection changes invalidate the export.
      if (activePdf.current?.processorBound) activePdf.current.controller.abort();
      clearDelivery();
    });
    const stopServer = subscribeNativeServerSelection(invalidateSource);
    window.addEventListener('pagehide', invalidateSource);
    return () => {
      mounted.current = false;
      invalidateSource();
      stopDocument(); stopAccount(); stopProcessor(); stopServer();
      window.removeEventListener('pagehide', invalidateSource);
    };
  }, []);
  useEffect(() => {
    setHtml(''); setPreviewError(''); setImageWarning(false);
    if (stale) {
      setPreviewBusy(false);
      return;
    }
    const controller = new AbortController();
    const { signal } = controller;
    setPreviewBusy(true);
    void (async () => {
      try {
        const [{ renderMobileReaderHtml }, { resolvePublicationProfile }, { prepareMobilePublicationPreview }] = await Promise.all([
          import('../services/publicationStyleExport'), import('../model/publicationProfile'), import('../services/mobilePublicationPreview'),
        ]);
        signal.throwIfAborted();
        const markup = await renderMobileReaderHtml(source, resolvePublicationProfile(source));
        const preview = await prepareMobilePublicationPreview(markup, source, signal);
        if (!signal.aborted) {
          setImageWarning(preview.imageWarning);
          setHtml(preview.html);
        }
      } catch (cause) {
        if (!signal.aborted) setPreviewError(cause instanceof Error ? cause.message : String(cause));
      } finally {
        if (!signal.aborted) setPreviewBusy(false);
      }
    })();
    return () => controller.abort();
  }, [source, refresh, stale]);
  async function savePrint() {
    if (busy || stale || pdfLock.current) return;
    if (!await beforePublication(locale)) return;
    pdfLock.current = true; setPdfBusy(true); setExportError(''); setNotice(''); setReadyPdf(null);
    const account = useAuthStore.getState().session;
    const server = getStudioApiBaseUrl();
    const assertOpen = () => {
      const state = useStudioStore.getState(), session = useAuthStore.getState().session;
      if (!mounted.current || !state.hasOpenDocument || state.manuscript.id !== source.id ||
          session?.userId !== account?.userId || session?.createdAt !== account?.createdAt ||
          getStudioApiBaseUrl() !== server) throw new Error(changedMessage);
    };
    try {
      assertOpen();
      publicationProvenanceBudget.assertAvailable();
      useStudioStore.getState().checkpoint('export');
      assertOpen();
      const committed = useStudioStore.getState().manuscript;
      setSource(committed);
      const generation = sourceGeneration.current;
      const operation = { controller: new AbortController(), processorBound: false };
      activePdf.current = operation;
      const assertSourceCurrent = () => {
        assertOpen();
        if (operation.controller.signal.aborted || sourceGeneration.current !== generation ||
            useStudioStore.getState().manuscript !== committed) throw new Error(changedMessage);
      };
      const processor = await capturePublicationProcessor(operation.controller.signal);
      assertSourceCurrent();
      operation.processorBound = true;
      const processorEpoch = processorGeneration.current;
      const assertCurrent = () => {
        assertSourceCurrent();
        if (processorGeneration.current !== processorEpoch) throw new Error(changedMessage);
        processor.assertCurrent();
      };
      const [{ renderStyleBasedHtml }, { resolvePublicationProfile }, { applyPdfInteractionMode, pdfFileName }, { renderPdfArtifact }] = await Promise.all([
        import('../services/publicationStyleExport'), import('../model/publicationProfile'), import('../services/exportPdf'),
        import('../services/vivliostylePdfApi'),
      ]);
      assertCurrent();
      const profile = resolvePublicationProfile(committed);
      const html = applyPdfInteractionMode(await renderStyleBasedHtml(committed, profile, 'print'), 'print', 'publication');
      assertCurrent();
      const fileName = pdfFileName(committed, 'print');
      const artifact = await renderPdfArtifact(html, fileName, operation.controller.signal, processor);
      assertCurrent();
      const input = { manuscript: committed, profile, artifact: artifact.blob, fileName,
        format: 'pdf-print' as const, mediaType: 'application/pdf', renderer: artifact.renderer,
        rendererVersion: artifact.rendererVersion, rendererInput: { value: html, mediaType: 'text/html;charset=utf-8' } };
      if (!isNativeStudio()) {
        const prepared = await preparePublicationArtifactWithBuildSidecar(input, assertCurrent);
        assertCurrent();
        setReadyPdf({ download: { artifact: artifact.blob, fileName,
          sidecarText: prepared.sidecarText, sidecarFileName: prepared.sidecarFileName }, assertCurrent });
      } else {
        const saved = await savePublicationArtifactWithBuildSidecar(input, assertCurrent);
        // The native helper finishes the matching sidecar after its first
        // artifact write. A later context change must not interrupt that pair.
        try { assertCurrent(); } catch { return; }
        setNotice(saved.delivery.saved && saved.delivery.sidecarSaved ? exportCopy.saved : exportCopy.cancelled);
      }
    } catch (cause) {
      if (mounted.current) {
        setReadyPdf(null);
        setExportError(activePdf.current?.controller.signal.aborted
          ? changedMessage : publicationErrorMessage(locale, cause, exportCopy.failed));
      }
    } finally {
      activePdf.current = null;
      pdfLock.current = false;
      if (mounted.current) setPdfBusy(false);
    }
  }
  return <section className="publication-style-editor publication-style-editor--preview mobile-publication-presentation" aria-labelledby="mobile-publication-title">
    <header><h4 id="mobile-publication-title">{copy[0]}</h4>{!onEditLayout && <p className="publication-mobile-preview-note">{copy[1]}</p>}</header>
    <div className="mobile-publication-presentation-actions">
      {onEditLayout && <button type="button" onClick={onEditLayout}>{copy[0]}</button>}
      <button type="button" disabled={!!busy} onClick={() => { setSource(current); setRefresh(value => value + 1); }}>{copy[2]}</button>
      <button type="button" disabled={!!busy || stale} onClick={() => setPrintOpen(true)}>{copy[9]}</button>
      <button type="button" disabled={!!busy || stale} onClick={() => void savePrint()}>{copy[3]}</button>
    </div>
    {printOpen && !stale && <WorkspacePrintPreview title={copy[9]} onClose={() => setPrintOpen(false)} />}
    {stale ? <p role="status">{copy[5]}</p> : null}
    {busy ? <p role="status">{pdfBusy ? exportCopy.preparing : copy[4]}</p> : null}
    {imageWarning ? <p role="status">{getCatalogSurface(locale, 'interface', 'mobilePublicationPresentationImageWarnings') ?? imageWarnings[locale.split(/[-_]/)[0] as keyof typeof imageWarnings] ?? imageWarnings.en}</p> : null}
    {previewError ? <p role="alert">{previewError}</p> : null}
    {exportError ? <p role="alert">{exportError}</p> : null}
    {notice ? <p role="status">{notice}</p> : null}
    {readyPdf ? <div onClickCapture={event => {
      try { readyPdf.assertCurrent(); }
      catch (cause) {
        event.preventDefault(); event.stopPropagation(); setReadyPdf(null);
        setExportError(publicationErrorMessage(locale, cause, exportCopy.failed));
      }
    }}><WebPublicationDownloads download={readyPdf.download} /></div> : null}
    {html && !stale ? <iframe title={copy[9]} sandbox="" referrerPolicy="no-referrer" srcDoc={html} /> : null}
  </section>;
}

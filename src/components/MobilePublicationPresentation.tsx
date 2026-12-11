import { WorkspacePrintPreview } from './WorkspacePrintPreview';
import { getCatalogSurface } from '../i18n/catalogSurface';
import { useEffect, useRef, useState } from 'react';
import { useStudioStore } from '../app/useStudioStore';
import { useTranslation } from '../i18n';
import { getStudioApiBaseUrl } from '../services/studioServer';
import type { OmiManuscript } from '../types/omi';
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

/** A separate, scriptless reader. No publication canvas, editor, pagination
 * observer, style mutation, checkpoint, or publication-transfer workspace. */
export function MobilePublicationPresentation({ onEditLayout }: { onEditLayout?: () => void } = {}) {
  const { locale } = useTranslation();
  const copy = getCatalogSurface(locale, 'interface', 'mobilePublicationPresentationLabels') ?? labels[locale.split(/[-_]/)[0] as keyof typeof labels] ?? labels.en;
  const current = useStudioStore(state => state.manuscript);
  const [source, setSource] = useState<OmiManuscript>(() => current);
  const [refresh, setRefresh] = useState(0);
  const [printOpen, setPrintOpen] = useState(false);
  const [html, setHtml] = useState('');
  const [busy, setBusy] = useState<'html' | 'pdf' | null>('html');
  const [error, setError] = useState('');
  const [imageWarning, setImageWarning] = useState(false);
  const mounted = useRef(true);
  const pdfLock = useRef(false);
  const stale = current !== source;
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  useEffect(() => {
    let cancelled = false;
    setHtml(''); setBusy('html'); setError(''); setImageWarning(false);
    void (async () => {
      try {
        const [{ renderStyleBasedHtml }, { resolvePublicationProfile }, { inlinePublicationArtifactImages }] = await Promise.all([
          import('../services/publicationStyleExport'), import('../model/publicationProfile'), import('../services/publicationHtmlArtifact'),
        ]);
        const markup = await renderStyleBasedHtml(source, resolvePublicationProfile(source), 'html');
        let preview = markup;
        try {
          preview = await inlinePublicationArtifactImages(markup, source, 8 * 1024 * 1024, true);
        } catch {
          // Missing/oversized resources must not make the text unreadable.
          if (!cancelled) setImageWarning(true);
        }
        if (!cancelled) setHtml(isolatePreview(preview));
      } catch (cause) {
        if (!cancelled) setError(cause instanceof Error ? cause.message : String(cause));
      } finally {
        if (!cancelled) setBusy(null);
      }
    })();
    return () => { cancelled = true; };
  }, [source, refresh]);
  async function savePrint() {
    if (busy || stale || pdfLock.current) return;
    pdfLock.current = true; setBusy('pdf'); setError('');
    const server = getStudioApiBaseUrl();
    const stillCurrent = () => mounted.current && useStudioStore.getState().manuscript === source && getStudioApiBaseUrl() === server;
    try {
      const [{ renderStyleBasedHtml }, { resolvePublicationProfile }, { applyPdfInteractionMode, pdfFileName }, { renderPdfArtifact }, { saveExportBlob }] = await Promise.all([
        import('../services/publicationStyleExport'), import('../model/publicationProfile'), import('../services/exportPdf'),
        import('../services/vivliostylePdfApi'), import('../services/exportFileDelivery'),
      ]);
      const input = applyPdfInteractionMode(await renderStyleBasedHtml(source, resolvePublicationProfile(source), 'print'), 'print', 'publication');
      if (!stillCurrent()) return;
      const filename = pdfFileName(source, 'print');
      const artifact = await renderPdfArtifact(input, filename);
      if (!stillCurrent()) return;
      if (await artifact.blob.slice(0, 5).text() !== '%PDF-') throw new Error(copy[8]);
      if (stillCurrent()) await saveExportBlob(artifact.blob, filename);
    } catch (cause) {
      if (mounted.current) setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      pdfLock.current = false;
      if (mounted.current) setBusy(null);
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
    {busy ? <p role="status">{copy[4]}</p> : null}
    {imageWarning ? <p role="status">{getCatalogSurface(locale, 'interface', 'mobilePublicationPresentationImageWarnings') ?? imageWarnings[locale.split(/[-_]/)[0] as keyof typeof imageWarnings] ?? imageWarnings.en}</p> : null}
    {error ? <p role="alert">{error}</p> : null}
    {html && !stale ? <iframe title={copy[9]} sandbox="" referrerPolicy="no-referrer" srcDoc={html} /> : null}
  </section>;
}

/** Prevent network loads and external navigation inside the reader. The
 * publication renderer supplies escaped scholarly HTML; sandbox remains the
 * independent security boundary, including when a source contains bad markup. */
function isolatePreview(html: string): string {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const policy = doc.createElement('meta');
  policy.httpEquiv = 'Content-Security-Policy';
  policy.content = "default-src 'none'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; base-uri 'none'; form-action 'none'";
  doc.head.prepend(policy);
  doc.querySelectorAll('script, iframe, object, embed, base, form, meta[http-equiv="refresh"]').forEach(node => node.remove());
  doc.querySelectorAll('img').forEach(node => {
    node.removeAttribute('srcset');
    if (!/^data:image\/(?:png|jpeg|gif|webp|svg\+xml);base64,/i.test(node.getAttribute('src') ?? '')) node.removeAttribute('src');
  });
  doc.querySelectorAll('a[href]').forEach(node => {
    const href = node.getAttribute('href') ?? '';
    if (!href.startsWith('#')) node.removeAttribute('href');
    node.removeAttribute('target');
  });
  return '<!DOCTYPE html>' + doc.documentElement.outerHTML;
}

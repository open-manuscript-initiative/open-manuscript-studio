import { beforePublication, publicationSnapshotGuard, showLatexFindings } from './code/beforePublication';
import { publicationProvenanceBudget } from '../services/publicationProvenanceBudget';
import { publicationErrorMessage } from '../i18n/publicationVerification';
import { getCatalogSurface } from '../i18n/catalogSurface';
import { useRef, useState } from 'react';

import { externalizeActiveManuscriptAssets } from '../app/assetActions';
import { useStudioStore } from '../app/useStudioStore';
import { useTranslation } from '../i18n';
import { getExportFormatCopy } from '../i18n/exportFormats';
import { getStudioPlatform } from '../mobile/platform/platform';
import { resolvePublicationProfile } from '../model/publicationProfile';
import { ensureManuscriptRevisionStateDigests } from '../model/revisionIntegrity';
import { saveExportBlob, type ExportDeliveryResult } from '../services/exportFileDelivery';
import { downloadBlobInBrowser } from '../services/browserBlobDownload';
import { isNativeStudio } from '../services/nativeManuscriptFile';
import {
  buildHtmlPackage,
  OMI_HTML_PACKAGE_VERSION,
} from '../services/exportHtmlPackage';
import {
  buildStandaloneHtmlExport,
  OMI_STANDALONE_HTML_VERSION,
  type HtmlExportPackaging,
} from '../services/exportStandaloneHtml';
import {
  jatsFileName,
  OMI_JATS_RENDERER_VERSION,
  renderJatsArticle,
} from '../services/exportJats';
import { validateJats4rProfile } from '../services/jats4rProfileValidator';
import {
  evaluateJatsPublicationRelease,
  jatsPublicationReleaseFailureMessage,
} from '../services/jatsReleaseGate';
import { validateJatsSchema } from '../services/jatsValidationApi';
import { validateEpubLocally } from '../services/epubValidationApi';
import {
  buildPdfArtifactDocument,
  pdfFileName,
  type PdfContentMode,
  type PdfExportMode,
} from '../services/exportPdf';
import { renderPdfArtifact } from '../services/vivliostylePdfApi';
import { buildOmiContainer } from '../services/omiContainer';
import {
  preparePublicationArtifactWithBuildSidecar,
  savePublicationArtifactWithBuildSidecar,
  type PublicationArtifactSidecarInput,
} from '../services/publicationBuildSidecar';
import { WebPublicationDownloads, type WebPublicationDownload } from './WebPublicationDownloads';
import { CustomExportPanel } from './CustomExportPanel';
import { LongTaskStatus } from './LongTaskStatus';
import { ExchangeReportView } from './ExchangeReportView';
import { ExportExchangeSession } from '../services/exchangeSession';
import type { ExchangeFormat, ExchangeReport } from '../model/exchange';
import { isDirectExportFormat, isStudioExportAvailable } from '../model/exchangeAdapterRegistry';
import { buildRegisteredExport } from '../services/exchangeAdapters';

type ExportId = ExchangeFormat | 'custom';
type ExportGroupId = 'portable' | 'publication';

interface ExportFormatOption {
  id: ExportId;
  group: ExportGroupId;
  label: string;
  description: string;
  extension: string;
}



export function ExportFormatsPanel() {
  const { locale } = useTranslation();
  const copy = getExportFormatCopy(locale);
  const checkpoint = useStudioStore((state) => state.checkpoint);
  const platform = getStudioPlatform();
  const mobile = platform === 'android' || platform === 'ios';
  const [selectedId, setSelectedId] = useState<ExportId | ''>('');
  const [pdfContentMode, setPdfContentMode] = useState<PdfContentMode>('publication');
  const [pdfMode, setPdfMode] = useState<PdfExportMode>('print');
  const [htmlPackaging, setHtmlPackaging] = useState<HtmlExportPackaging>('standalone');
  const cellReview = useStudioStore(s => s.manuscript.annotations.some(a => a.wordCellPath && (a.type === 'comment' || a.wordCellChange)));
  const cellObjects = useStudioStore(s => s.manuscript.annotations.some(a => !!a.wordCellAttachment));
  const [cellCopy, setCellCopy] = useState<{ id?: string; includeCellReview?: boolean; includeCellObjects?: boolean }>({});
  const manuscriptId = useStudioStore(s => s.manuscript.id);
  const cellCopyText = locale.startsWith('hu')
    ? ['Szerkesztői Word-példány', 'A táblázatcellák megjegyzései és változáskövetése, a törölt szöveggel együtt',
      'Eredeti beágyazott Excel- és OLE-fájlok a cellákban', 'Ezek bizalmas adatokat tartalmazhatnak. Beágyazott fájlt csak megbízható forrásból nyiss meg.']
    : locale.startsWith('de')
      ? ['Word-Redaktionskopie', 'Kommentare und Änderungen in Tabellenzellen einschließlich gelöschter Texte',
        'Eingebettete Excel- und OLE-Dateien aus Tabellenzellen', 'Diese Inhalte können vertraulich sein. Öffnen Sie eingebettete Dateien nur aus vertrauenswürdigen Quellen.']
      : ['Editorial Word copy', 'Cell comments and tracked changes including deleted text',
        'Original Excel and OLE attachments in cells', 'These may contain private data. Only open embedded files from trusted sources.'];
  const [validateEpub, setValidateEpub] = useState(false);
  const epubCheckCopy = locale.split('-')[0] === 'hu'
    ? { label: 'Helyi EPUBCheck-ellenőrzés exportálás előtt', passed: 'Helyi EPUBCheck 5.3.0: sikeres.', failed: 'A helyi EPUBCheck hibát vagy figyelmeztetést talált.', hint: 'Párosított munkaállomást, Java és EPUBCheck 5.3.0 telepítését igényli. Nem helyettesíti a publikálás független ellenőrzését.' }
    : locale.split('-')[0] === 'de'
      ? { label: 'Lokale EPUBCheck-Prüfung vor dem Export', passed: 'Lokaler EPUBCheck 5.3.0: bestanden.', failed: 'Lokaler EPUBCheck meldet Fehler oder Warnungen.', hint: 'Erfordert einen gekoppelten Arbeitsplatz, Java und EPUBCheck 5.3.0. Ersetzt nicht die unabhängige Publikationsprüfung.' }
      : { label: 'Validate with local EPUBCheck before export', passed: 'Local EPUBCheck 5.3.0: passed.', failed: 'Local EPUBCheck reported errors or warnings.', hint: 'Requires a paired workstation, Java and EPUBCheck 5.3.0. Does not replace independent publication validation.' };
  const [busy, setBusy] = useState<ExportId | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [exchangeReport, setExchangeReport] = useState<ExchangeReport | null>(null);
  const [webDownload, setWebDownload] = useState<WebPublicationDownload | null>(null);
  const exportGeneration = useRef(0);
  const customCopy = getCatalogSurface(locale, 'interface', 'exportFormatsPanelCustomCopy') ?? (locale === 'hu'
    ? { label: 'Sablonalapú export', description: 'Egyéni blokksorrenddel, tipográfiával és saját fej-/lábléccel készített DOCX, PDF vagy HTML. Nem azonos a teljes kézirat DOCX-szel, a szemantikus HTML5-csomaggal vagy az alap PDF-exporttal.' }
    : locale === 'de'
      ? { label: 'Vorlagenbasierter Export', description: 'DOCX, PDF oder HTML mit eigener Blockreihenfolge, Typografie sowie Kopf- und Fußzeilen. Getrennt vom vollständigen DOCX, semantischen HTML5-Paket und Standard-PDF.' }
      : { label: 'Template-based export', description: 'DOCX, PDF or HTML with a custom block order, typography, headers and footers. Distinct from the full-manuscript DOCX, semantic HTML5 package and standard PDF.' });
  const formats: ExportFormatOption[] = [
    { id: 'omi', group: 'portable', label: copy.omi, description: copy.omiDescription, extension: '.omi' },
    { id: 'omi-json', group: 'portable', label: copy.omiJson, description: copy.omiJsonDescription, extension: '.omi.json' },
    { id: 'jats', group: 'publication', label: copy.jats, description: copy.jatsDescription, extension: '.xml' },
    { id: 'html', group: 'publication', label: copy.html, description: htmlPackaging === 'standalone' ? copy.htmlStandaloneDescription : copy.htmlDescription, extension: htmlPackaging === 'standalone' ? '.html' : '.html.zip' },
    { id: 'docx', group: 'publication', label: copy.docx, description: copy.docxDescription, extension: '.docx' },
    { id: 'odt', group: 'publication', label: copy.odt, description: copy.odtDescription, extension: '.odt' },
    { id: 'custom', group: 'publication', label: customCopy.label, description: customCopy.description, extension: 'DOCX / PDF / HTML' },
    { id: 'idml', group: 'publication', label: copy.idml, description: copy.idmlDescription, extension: '.idml' },
    { id: 'xtg', group: 'publication', label: copy.xtg, description: copy.xtgDescription, extension: '.xtg' },
    { id: 'mif', group: 'publication', label: copy.mif, description: copy.mifDescription, extension: '.mif' },
    { id: 'sla', group: 'publication', label: copy.sla, description: copy.slaDescription, extension: '.sla' },
    { id: 'latex', group: 'publication', label: copy.latex, description: copy.latexDescription, extension: '.tex' },
    { id: 'epub', group: 'publication', label: copy.epub, description: copy.epubDescription, extension: '.epub' },
    { id: 'pdf', group: 'publication', label: copy.pdf, description: copy.pdfDescription, extension: '.pdf' },
  ];
  const visibleFormats = formats.filter((format) => format.id === 'custom' || isStudioExportAvailable(format.id, mobile));
  const selectedFormat = selectedId ? visibleFormats.find((format) => format.id === selectedId) ?? null : null;
  const busyFormat = busy ? visibleFormats.find((format) => format.id === busy) ?? null : null;
  const pdfContentLabel = pdfContentMode === 'editorial' ? copy.pdfEditorial : copy.pdfPublication;
  const pdfContentDescription = pdfContentMode === 'editorial'
    ? copy.pdfEditorialDescription
    : copy.pdfPublicationDescription;
  const pdfModeLabel = pdfMode === 'interactive' ? copy.pdfInteractive : copy.pdfPrint;
  const pdfModeDescription = pdfMode === 'interactive'
    ? copy.pdfInteractiveDescription
    : copy.pdfPrintDescription;

  const run = async (id: Exclude<ExportId, 'custom'>): Promise<void> => {
    if (!isStudioExportAvailable(id, mobile)) return;
    if (id !== 'omi' && !await beforePublication(locale, false, id, true)) return;
    if (id === 'docx') setCellCopy({});
    const generation = ++exportGeneration.current;
    setError('');
    setNotice('');
    setBusy(id);
    setExchangeReport(null);
    setWebDownload(null);
    let job: ExportExchangeSession | null = null;
    const recordAdapterDiagnostics = (result: unknown) => {
      job?.recordAdapterDiagnostics(result);
    };
    const reportDelivery = ({ delivery, report }: { delivery: ExportDeliveryResult; report: ExchangeReport }): void => {
      setExchangeReport(report);
      setNotice(!delivery.saved ? copy.cancelled : delivery.path ? `${copy.saved} ${delivery.path}` : copy.saved);
    };
    const deliverBlob = async (blob: Blob, fileName: string) => {
      if (!job) throw new Error('MAPPING_UNAVAILABLE');
      await job.inspectArtifact(blob);
      return job.deliverArtifact((candidate) => saveExportBlob(candidate, fileName));
    };
    const deliverPublication = async (input: PublicationArtifactSidecarInput): Promise<void> => {
      if (!job) throw new Error('MAPPING_UNAVAILABLE');
      const session = job;
      const candidate = await session.inspectArtifact(input.artifact);
      if (!isNativeStudio()) {
        const prepared = await preparePublicationArtifactWithBuildSidecar({ ...input, artifact: candidate });
        let started = false;
        const download: WebPublicationDownload = {
          artifact: candidate,
          fileName: input.fileName,
          sidecarText: prepared.sidecarText,
          sidecarFileName: prepared.sidecarFileName,
          onArtifactDownload: () => {
            if (started || exportGeneration.current !== generation) return;
            started = true;
            setWebDownload((current) => current === download ? { ...current, artifactDisabled: true } : current);
            // The delivery callback is invoked before the first await: retain
            // the actual click's browser activation, even on mobile.
            void session.deliverArtifact((inspected) => {
              downloadBlobInBrowser(inspected, input.fileName);
              return { saved: true };
            }).then(({ report }) => {
              if (exportGeneration.current === generation) setExchangeReport(report);
            }).catch((cause: unknown) => {
              if (exportGeneration.current !== generation) return;
              setExchangeReport(session.fail());
              setError(cause instanceof Error && cause.message ? cause.message : copy.failed);
            });
          },
        };
        setWebDownload(download);
        return;
      }
      reportDelivery(await session.deliverArtifact(async (inspected) => (
        await savePublicationArtifactWithBuildSidecar({ ...input, artifact: inspected })
      ).delivery));
    };
    await new Promise<void>((resolve) => {
      window.setTimeout(resolve, 0);
    });
    try {
      if (id === 'pdf' || id === 'html' || id === 'jats') publicationProvenanceBudget.assertAvailable();
      checkpoint('export');
      const manuscript = useStudioStore.getState().manuscript;
      const current = publicationSnapshotGuard(manuscript);
      job = await ExportExchangeSession.begin(id, JSON.stringify(manuscript));
      if (['pdf', 'html', 'jats', 'docx'].includes(id) && !await job.reviewLatexPreflight(manuscript, findings => showLatexFindings(findings, locale), current)) {
        setExchangeReport(job.cancel());
        setNotice(copy.cancelled);
        return;
      }
      if (isDirectExportFormat(id)) {
        const result = id === 'docx' && cellCopy.id === manuscript.id
          ? await buildRegisteredExport(id, manuscript, { includeCellReview: cellReview && cellCopy.includeCellReview,
              includeCellObjects: cellObjects && cellCopy.includeCellObjects })
          : await buildRegisteredExport(id, manuscript);
        recordAdapterDiagnostics(result);
        if (id === 'epub' && validateEpub) {
          const receipt = await validateEpubLocally(result.blob);
          if (!receipt.valid) throw new Error(epubCheckCopy.failed + ' ' + receipt.codes.join(', '));
        }
        reportDelivery(await deliverBlob(result.blob, result.fileName));
        if (id === 'epub' && validateEpub) setNotice(current => (current + ' ' + epubCheckCopy.passed).trim());
        if (id === 'odt' && result.warnings?.length) setNotice((current) => `${current} ${result.warnings!.join(' ')}`.trim());
        return;
      }
      switch (id) {
        case 'omi': {
          await externalizeActiveManuscriptAssets();
          checkpoint('export');
          const current = useStudioStore.getState().manuscript;
          const enriched = ensureManuscriptRevisionStateDigests(current);
          if (enriched !== current) useStudioStore.setState({ manuscript: enriched });
          const result = await buildOmiContainer(enriched);
          if (!result.validForExport) throw new Error(result.diagnostics.filter((item) => item.severity === 'error').map((item) => item.message).join('\n'));
          job = await ExportExchangeSession.begin(id, JSON.stringify(enriched));
          reportDelivery(await deliverBlob(result.blob, result.fileName));
          break;
        }
        case 'jats': {
          const profile = resolvePublicationProfile(manuscript);
          const result = renderJatsArticle(manuscript, profile);
          recordAdapterDiagnostics(result);
          if (!result.validForExport) throw new Error(result.diagnostics.filter((item) => item.severity === 'error').map((item) => item.message).join('\n'));
          const validation = await validateJatsSchema(result.xml);
          const jats4r = validateJats4rProfile(result.xml);
          const release = evaluateJatsPublicationRelease(
            result,
            validation,
            jats4r,
          );
          if (!release.releasable) {
            throw new Error(jatsPublicationReleaseFailureMessage(release));
          }
          const fileName = jatsFileName(manuscript);
          await deliverPublication({
            manuscript,
            profile,
            artifact: new Blob([result.xml], {
              type: 'application/xml;charset=utf-8',
            }),
            fileName,
            format: 'jats',
            mediaType: 'application/xml',
            renderer: 'open-manuscript-studio-jats',
            rendererVersion: OMI_JATS_RENDERER_VERSION,
          });
          break;
        }
        case 'html': {
          const profile = resolvePublicationProfile(manuscript);
          const standalone = htmlPackaging === 'standalone';
          const result = standalone
            ? await buildStandaloneHtmlExport(manuscript, profile)
            : await buildHtmlPackage(manuscript, profile);
          recordAdapterDiagnostics(result);
          if ('validForExport' in result && !result.validForExport) throw new Error(result.diagnostics.filter((item) => item.severity === 'error').map((item) => item.message).join('\n'));
          await deliverPublication({
            manuscript,
            profile,
            artifact: result.blob,
            fileName: result.fileName,
            format: 'html',
            mediaType: standalone ? 'text/html;charset=utf-8' : 'application/zip',
            renderer: standalone ? 'open-manuscript-studio-standalone-html' : 'open-manuscript-studio-html-package',
            rendererVersion: standalone ? OMI_STANDALONE_HTML_VERSION : OMI_HTML_PACKAGE_VERSION,
          });
          break;
        }
        case 'pdf': {
          const profile = resolvePublicationProfile(manuscript);
          const fileName = pdfFileName(manuscript, pdfMode);
          const html = await buildPdfArtifactDocument(
            manuscript,
            profile,
            pdfMode,
            pdfContentMode,
          );
          const artifact = await renderPdfArtifact(html, fileName);
          await deliverPublication({
            manuscript,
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
          });
          break;
        }
      }
    } catch (cause) {
      if (job) setExchangeReport(job.fail());
      setError(publicationErrorMessage(locale, cause, copy.failed));
    } finally {
      setBusy(null);
    }
  };

  return (
    <section className="studio-export-formats" aria-labelledby="studio-export-formats-title" aria-busy={busy !== null}>
      <div className="studio-settings-card-header"><div><h4 id="studio-export-formats-title">{copy.title}</h4><p>{copy.description}</p></div></div>
      <div className="studio-manuscript-fields">
        <label><span>{copy.format}</span><select value={selectedId} disabled={busy !== null} onChange={(event) => { ++exportGeneration.current; setCellCopy({}); setSelectedId(event.target.value as ExportId | ''); setError(''); setNotice(''); setWebDownload(null); }}>
          <option value="">{copy.chooseFormat}</option>
          <optgroup label={copy.portable}>{visibleFormats.filter((format) => format.group === 'portable').map((format) => <option value={format.id} key={format.id}>{format.label} ({format.extension})</option>)}</optgroup>
          <optgroup label={copy.publication}>{visibleFormats.filter((format) => format.group === 'publication').map((format) => <option value={format.id} key={format.id}>{format.label} ({format.extension})</option>)}</optgroup>
        </select></label>
        {selectedId === 'pdf' ? <label><span>{copy.pdfContent}</span><select value={pdfContentMode} disabled={busy !== null} onChange={(event) => { ++exportGeneration.current; setPdfContentMode(event.target.value as PdfContentMode); setWebDownload(null); }}><option value="publication">{copy.pdfPublication}</option><option value="editorial">{copy.pdfEditorial}</option></select></label> : null}
        {selectedId === 'pdf' ? <label><span>{copy.pdfMode}</span><select value={pdfMode} disabled={busy !== null} onChange={(event) => { ++exportGeneration.current; setPdfMode(event.target.value as PdfExportMode); setWebDownload(null); }}><option value="print">{copy.pdfPrint}</option><option value="interactive">{copy.pdfInteractive}</option></select></label> : null}
        {selectedId === 'html' ? <label><span>{copy.htmlPackaging}</span><select value={htmlPackaging} disabled={busy !== null} onChange={(event) => { ++exportGeneration.current; setHtmlPackaging(event.target.value as HtmlExportPackaging); setWebDownload(null); }}><option value="standalone">{copy.htmlStandalone}</option><option value="package">{copy.htmlPackage}</option></select></label> : null}
      </div>
      {selectedFormat ? <div className="studio-settings-hint"><strong>{selectedFormat.label}</strong><p>{selectedFormat.description}</p></div> : null}
      {selectedId === 'docx' && (cellReview || cellObjects) && <fieldset className="studio-settings-hint">
        <legend>{cellCopyText[0]}</legend>
        {cellReview && <label><input type="checkbox" disabled={busy !== null}
          checked={cellCopy.id === manuscriptId && !!cellCopy.includeCellReview}
          onChange={event => setCellCopy({ ...(cellCopy.id === manuscriptId ? cellCopy : {}), id: manuscriptId, includeCellReview: event.target.checked })} />
          {cellCopyText[1]}</label>}
        {cellObjects && <label><input type="checkbox" disabled={busy !== null}
          checked={cellCopy.id === manuscriptId && !!cellCopy.includeCellObjects}
          onChange={event => setCellCopy({ ...(cellCopy.id === manuscriptId ? cellCopy : {}), id: manuscriptId, includeCellObjects: event.target.checked })} />
          {cellCopyText[2]}</label>}
        <p>{cellCopyText[3]}</p>
      </fieldset>}
      {selectedId === 'epub' && <div className="studio-settings-hint">
        <label><input type="checkbox" checked={validateEpub} disabled={busy !== null}
          onChange={event => { ++exportGeneration.current; setValidateEpub(event.target.checked); setWebDownload(null); }} />
          {epubCheckCopy.label}</label>
        <p>{epubCheckCopy.hint}</p>
      </div>}
      {selectedId === 'pdf' ? <div className="studio-settings-hint" data-pdf-content={pdfContentMode}><strong>{pdfContentLabel}</strong><p>{pdfContentDescription}</p></div> : null}
      {selectedId === 'pdf' ? <div className="studio-settings-hint" data-pdf-mode={pdfMode}><strong>{pdfModeLabel}</strong><p>{pdfModeDescription} {copy.pdfHint}</p></div> : null}
      {selectedId === 'custom' ? <CustomExportPanel /> : (
        <div className="studio-tool-actions"><button type="button" className="studio-menu-primary-action" disabled={!selectedId || busy !== null} onClick={() => { if (selectedId) void run(selectedId); }}>{busy ? copy.preparing : copy.export}</button></div>
      )}
      {busy ? <LongTaskStatus message={busyFormat ? `${busyFormat.label} — ${copy.preparing}` : copy.preparing} /> : null}
      {notice ? <p className="studio-settings-hint" role="status">{notice}</p> : null}
      {error ? <div className="studio-export-error" role="alert">{error}</div> : null}
      {webDownload ? <WebPublicationDownloads download={webDownload} /> : null}
      {exchangeReport ? <ExchangeReportView report={exchangeReport} /> : null}
    </section>
  );
}

import { useRef, useState } from 'react';

import { externalizeActiveManuscriptAssets } from '../app/assetActions';
import { useStudioStore } from '../app/useStudioStore';
import { useTranslation } from '../i18n';
import { getExportFormatCopy } from '../i18n/exportFormats';
import { getStudioPlatform } from '../mobile/platform/platform';
import { resolvePublicationProfile } from '../model/publicationProfile';
import { ensureManuscriptRevisionStateDigests } from '../model/revisionIntegrity';
import { buildDocxExport } from '../services/exportDocx';
import { buildOdtExport } from '../services/exportOdt';
import { buildEpubExport } from '../services/exportEpub';
import { saveExportBlob, type ExportDeliveryResult } from '../services/exportFileDelivery';
import { downloadBlobInBrowser } from '../services/browserBlobDownload';
import { isNativeStudio } from '../services/nativeManuscriptFile';
import {
  buildHtmlPackage,
  OMI_HTML_PACKAGE_VERSION,
} from '../services/exportHtmlPackage';
import { buildIdmlExport } from '../services/exportIdml';
import {
  buildStandaloneHtmlExport,
  OMI_STANDALONE_HTML_VERSION,
  type HtmlExportPackaging,
} from '../services/exportStandaloneHtml';
import { loadPublicationStyle } from '../services/publicationStyleExport';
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
import { buildLatexExport } from '../services/exportLatex';
import { buildMifExport } from '../services/exportMif';
import { omiJsonFileName, serializeOmiJson } from '../services/exportOmi';
import {
  buildPdfArtifactDocument,
  pdfFileName,
  type PdfContentMode,
  type PdfExportMode,
} from '../services/exportPdf';
import { renderPdfArtifact } from '../services/vivliostylePdfApi';
import { buildSlaExport } from '../services/exportSla';
import { buildXtgExport } from '../services/exportXtg';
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
import type { ExchangeReport } from '../model/exchange';

type ExportId = 'omi' | 'omi-json' | 'jats' | 'html' | 'docx' | 'odt' | 'custom' | 'idml' | 'xtg' | 'mif' | 'sla' | 'latex' | 'epub' | 'pdf';
type ExportGroupId = 'portable' | 'publication';

interface ExportFormatOption {
  id: ExportId;
  group: ExportGroupId;
  label: string;
  description: string;
  extension: string;
}

const MOBILE_EXPORT_IDS: ReadonlySet<ExportId> = new Set([
  'omi', 'omi-json', 'jats', 'html', 'docx', 'odt', 'custom', 'latex', 'epub', 'pdf',
]);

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
  const [busy, setBusy] = useState<ExportId | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [exchangeReport, setExchangeReport] = useState<ExchangeReport | null>(null);
  const [webDownload, setWebDownload] = useState<WebPublicationDownload | null>(null);
  const exportGeneration = useRef(0);
  const customCopy = locale === 'hu'
    ? { label: 'Sablonalapú export', description: 'Egyéni blokksorrenddel, tipográfiával és saját fej-/lábléccel készített DOCX, PDF vagy HTML. Nem azonos a teljes kézirat DOCX-szel, a szemantikus HTML5-csomaggal vagy az alap PDF-exporttal.' }
    : locale === 'de'
      ? { label: 'Vorlagenbasierter Export', description: 'DOCX, PDF oder HTML mit eigener Blockreihenfolge, Typografie sowie Kopf- und Fußzeilen. Getrennt vom vollständigen DOCX, semantischen HTML5-Paket und Standard-PDF.' }
      : { label: 'Template-based export', description: 'DOCX, PDF or HTML with a custom block order, typography, headers and footers. Distinct from the full-manuscript DOCX, semantic HTML5 package and standard PDF.' };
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
  const visibleFormats = mobile ? formats.filter((format) => MOBILE_EXPORT_IDS.has(format.id)) : formats;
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
    if (mobile && !MOBILE_EXPORT_IDS.has(id)) return;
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
    const deliverText = async (value: string, fileName: string, mediaType: string) => deliverBlob(new Blob([value], { type: mediaType }), fileName);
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
      checkpoint('export');
      const manuscript = useStudioStore.getState().manuscript;
      job = await ExportExchangeSession.begin(id, JSON.stringify(manuscript));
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
        case 'omi-json':
          reportDelivery(await deliverText(serializeOmiJson(manuscript), omiJsonFileName(manuscript), 'application/vnd.openmanuscript+json;charset=utf-8'));
          break;
        case 'jats': {
          const profile = resolvePublicationProfile(manuscript);
          const result = renderJatsArticle(manuscript, profile);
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
        case 'docx': {
          const result = buildDocxExport(manuscript);
          recordAdapterDiagnostics(result);
          reportDelivery(await deliverBlob(result.blob, result.fileName));
          break;
        }
        case 'odt': {
          const result = buildOdtExport(manuscript);
          recordAdapterDiagnostics(result);
          reportDelivery(await deliverBlob(result.blob, result.fileName));
          if (result.warnings.length) setNotice((current) => `${current} ${result.warnings.join(' ')}`.trim());
          break;
        }
        case 'idml': {
          const result = buildIdmlExport(manuscript, loadPublicationStyle(manuscript));
          recordAdapterDiagnostics(result);
          reportDelivery(await deliverBlob(result.blob, result.fileName));
          break;
        }
        case 'xtg': {
          const result = buildXtgExport(manuscript);
          recordAdapterDiagnostics(result);
          reportDelivery(await deliverBlob(result.blob, result.fileName));
          break;
        }
        case 'mif': {
          const result = buildMifExport(manuscript);
          recordAdapterDiagnostics(result);
          reportDelivery(await deliverBlob(result.blob, result.fileName));
          break;
        }
        case 'sla': {
          const result = buildSlaExport(manuscript);
          recordAdapterDiagnostics(result);
          reportDelivery(await deliverBlob(result.blob, result.fileName));
          break;
        }
        case 'latex': {
          const result = buildLatexExport(manuscript);
          recordAdapterDiagnostics(result);
          reportDelivery(await deliverBlob(result.blob, result.fileName));
          break;
        }
        case 'epub': {
          const result = buildEpubExport(manuscript);
          recordAdapterDiagnostics(result);
          reportDelivery(await deliverBlob(result.blob, result.fileName));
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
      setError(cause instanceof Error && cause.message ? cause.message : copy.failed);
    } finally {
      setBusy(null);
    }
  };

  return (
    <section className="studio-export-formats" aria-labelledby="studio-export-formats-title" aria-busy={busy !== null}>
      <div className="studio-settings-card-header"><div><h4 id="studio-export-formats-title">{copy.title}</h4><p>{copy.description}</p></div></div>
      <div className="studio-manuscript-fields">
        <label><span>{copy.format}</span><select value={selectedId} disabled={busy !== null} onChange={(event) => { ++exportGeneration.current; setSelectedId(event.target.value as ExportId | ''); setError(''); setNotice(''); setWebDownload(null); }}>
          <option value="">{copy.chooseFormat}</option>
          <optgroup label={copy.portable}>{visibleFormats.filter((format) => format.group === 'portable').map((format) => <option value={format.id} key={format.id}>{format.label} ({format.extension})</option>)}</optgroup>
          <optgroup label={copy.publication}>{visibleFormats.filter((format) => format.group === 'publication').map((format) => <option value={format.id} key={format.id}>{format.label} ({format.extension})</option>)}</optgroup>
        </select></label>
        {selectedId === 'pdf' ? <label><span>{copy.pdfContent}</span><select value={pdfContentMode} disabled={busy !== null} onChange={(event) => { ++exportGeneration.current; setPdfContentMode(event.target.value as PdfContentMode); setWebDownload(null); }}><option value="publication">{copy.pdfPublication}</option><option value="editorial">{copy.pdfEditorial}</option></select></label> : null}
        {selectedId === 'pdf' ? <label><span>{copy.pdfMode}</span><select value={pdfMode} disabled={busy !== null} onChange={(event) => { ++exportGeneration.current; setPdfMode(event.target.value as PdfExportMode); setWebDownload(null); }}><option value="print">{copy.pdfPrint}</option><option value="interactive">{copy.pdfInteractive}</option></select></label> : null}
        {selectedId === 'html' ? <label><span>{copy.htmlPackaging}</span><select value={htmlPackaging} disabled={busy !== null} onChange={(event) => { ++exportGeneration.current; setHtmlPackaging(event.target.value as HtmlExportPackaging); setWebDownload(null); }}><option value="standalone">{copy.htmlStandalone}</option><option value="package">{copy.htmlPackage}</option></select></label> : null}
      </div>
      {selectedFormat ? <div className="studio-settings-hint"><strong>{selectedFormat.label}</strong><p>{selectedFormat.description}</p></div> : null}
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

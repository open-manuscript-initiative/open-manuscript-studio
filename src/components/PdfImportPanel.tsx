import { defaultDocumentImportMode, documentImportSourcePolicy, type DocumentImportMode } from '../model/documentImportMode';
import type { WorkflowRole } from '../model/workflowRole';
import { AlertTriangle, FileText, LoaderCircle } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';

import { clearDocumentClosedState } from '../app/documentCloseState';
import { ExternalDocumentSourceReview } from './ExternalDocumentSourceReview';
import { applyPdfImportResult } from '../app/pdfImportActions';
import { useTranslation } from '../i18n';
import { ServerComputePolicyStatus, useServerComputePolicy } from './ServerComputePolicyStatus';
import {
  importPdfForStudio,
  type PdfImportDestination,
  type PdfImportProgress,
  type PdfImportResult,
} from '../services/pdfImport';

interface PdfImportPanelProps {
  onImported?: () => void;
  workflowRole?: WorkflowRole;
}

export function PdfImportPanel({ onImported, workflowRole = 'general' }: PdfImportPanelProps) {
  const { locale } = useTranslation();
  const copy = getPdfImportCopy(locale);
  const inputRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [destination, setDestination] = useState<PdfImportDestination>('workstation');
  const serverPolicy = useServerComputePolicy(destination === 'server');
  const serverImportAllowed = serverPolicy.state.status === 'ready' && serverPolicy.state.policy.operations.importPdf;
  const operation = useRef<AbortController | null>(null);
  useEffect(() => () => {
    operation.current?.abort();
    operation.current = null;
  }, []);
  const [progress, setProgress] = useState<PdfImportProgress | null>(null);
  const [summary, setSummary] = useState<PdfImportResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pendingResult, setPendingResult] = useState<PdfImportResult | null>(null);
  const [source, setSource] = useState('');
  const [importMode, setImportMode] = useState<DocumentImportMode>(() => defaultDocumentImportMode(workflowRole));
  const [includeSource, setIncludeSource] = useState(false);

  async function handleFile(file: File | undefined): Promise<void> {
    if (!file || operation.current || (destination === 'server' && !serverImportAllowed)) return;
    const controller = new AbortController();
    operation.current = controller;
    setBusy(true);
    setProgress({ status: 'queued', pagesProcessed: 0, pagesTotal: 0 });
    setSummary(null);
    setPendingResult(null);
    setImportMode(defaultDocumentImportMode(workflowRole)); setIncludeSource(false);
    setError(null);
    try {
      const result = await importPdfForStudio(file, next => {
        if (operation.current === controller && !controller.signal.aborted) setProgress(next);
      }, { destination, signal: controller.signal });
      if (operation.current !== controller || controller.signal.aborted) return;
      setPendingResult(result);
      setSource(result.metadata?.dois?.length === 1
        ? `DOI: ${result.metadata?.dois?.[0]} · ${result.source.fileName}`
        : result.source.fileName);
    } catch (cause) {
      if (operation.current === controller && !controller.signal.aborted) {
        setError(cause instanceof Error ? cause.message : String(cause));
      }
    } finally {
      if (operation.current === controller) {
        operation.current = null;
        setBusy(false);
        if (inputRef.current) inputRef.current.value = '';
      }
    }
  }

  function cancelProcessing(): void {
    operation.current?.abort();
    operation.current = null;
    setBusy(false);
    setProgress(null);
    if (inputRef.current) inputRef.current.value = '';
  }

  function confirmImport(): void {
    if (!pendingResult || (documentImportSourcePolicy({ importMode, includeSource }).includeSource && !source.trim())) return;
    try {
      applyPdfImportResult(pendingResult, source, { importMode, includeSource });
      setSummary(pendingResult);
      setPendingResult(null);
      clearDocumentClosedState();
      onImported?.();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    }
  }

  const progressText = progress && progress.pagesTotal > 0
    ? copy.progress(progress.pagesProcessed, progress.pagesTotal)
    : copy.processing;

  return (
    <section className="docx-import-card" aria-labelledby="pdf-import-title">
      <div className="docx-import-card-header">
        <div>
          <h4 id="pdf-import-title">{copy.title}</h4>
          <p>{copy.description}</p>
        </div>
        <FileText size={22} aria-hidden="true" />
      </div>

      <label>{copy.destination}
        <select value={destination} disabled={busy} onChange={event => {
          setDestination(event.target.value === 'server' ? 'server' : 'workstation');
          setPendingResult(null);
          setSource('');
          setError(null);
        }}>
          <option value="workstation">{copy.workstation}</option>
          <option value="server">{copy.server}</option>
        </select>
      </label>
      <p className="docx-import-hint">{destination === 'workstation' ? copy.localHelp : copy.serverHelp}</p>
      {destination === 'server' && <ServerComputePolicyStatus locale={locale} {...serverPolicy} operation="importPdf" />}

      <input
        ref={inputRef}
        className="docx-import-file-input"
        type="file"
        accept=".pdf,application/pdf"
        disabled={busy || (destination === 'server' && !serverImportAllowed)}
        onChange={(event) => void handleFile(event.target.files?.[0])}
      />

      <button
        type="button"
        className="studio-menu-secondary-action"
        disabled={busy || (destination === 'server' && !serverImportAllowed)}
        onClick={() => inputRef.current?.click()}
      >
        {busy ? (
          <LoaderCircle className="docx-import-spinner" size={16} aria-hidden="true" />
        ) : (
          <FileText size={16} aria-hidden="true" />
        )}
        {busy ? copy.processing : copy.chooseFile}
      </button>

      {busy ? (
        <div>
          <p className="docx-import-hint" role="status" aria-live="polite">{progressText}</p>
          <button type="button" onClick={cancelProcessing}>{copy.cancelProcessing}</button>
        </div>
      ) : null}

      {pendingResult && <ExternalDocumentSourceReview
        key={pendingResult.source.fileName}
        locale={locale}
        summary={pendingResult.title}
        source={source}
        importMode={importMode} includeSource={includeSource}
        onImportModeChange={setImportMode} onIncludeSourceChange={setIncludeSource}
        onSourceChange={setSource}
        onConfirm={confirmImport}
        onCancel={() => { setPendingResult(null); setSource(''); }}
      />}

      {summary ? (
        <p className="docx-import-hint" role="status" aria-live="polite">
          {copy.summary(summary)}
        </p>
      ) : null}

      {summary?.warnings.length ? (
        <div className="docx-import-error" role="status">
          <AlertTriangle size={16} aria-hidden="true" />
          <span>{copy.reviewWarnings(summary.warnings.length)}</span>
        </div>
      ) : null}

      {error ? (
        <div className="docx-import-error" role="alert">
          <AlertTriangle size={16} aria-hidden="true" />
          <span>{error}</span>
        </div>
      ) : null}
    </section>
  );
}

function getPdfImportCopy(locale: string) {
  const language = locale.toLowerCase().split('-')[0];
  if (language === 'hu') {
    return {
      title: 'PDF importálása',
      description: 'Szöveges PDF megnyitása szerkeszthető OMI-kéziratként. A Studio rekonstruálja az olvasási sorrendet, bekezdéseket, címsorokat, futófejeket és valószínű lábjegyzeteket.',
      destination: 'PDF-import feldolgozási helye',
      workstation: 'Saját munkaállomás (helyi)',
      server: 'Stúdió szervere (feltöltés)',
      localHelp: 'A PDF nem kerül a Stúdió szerverére. Indítsd el a párosítható munkaállomás-feldolgozót qpdf és Poppler eszközökkel.',
      serverHelp: 'A PDF kiválasztásával engedélyezed a dokumentum feltöltését a Stúdió kiválasztott szerverére.',
      cancelProcessing: 'Várakozás megszakítása',
      chooseFile: 'PDF kiválasztása',
      processing: 'PDF feldolgozása…',
      progress: (done: number, total: number) => `PDF feldolgozása: ${done}/${total} oldal`,
      summary: (result: PdfImportResult) => `${result.source.pageCount} oldal · ${result.stats.headings} címsor · ${result.stats.paragraphs} bekezdés · ${result.stats.footnotes} lehetséges lábjegyzet`,
      reviewWarnings: (count: number) => `${count} bizonytalan importelem ellenőrzése javasolt.`,
    };
  }
  if (language === 'de') {
    return {
      title: 'PDF importieren',
      description: 'Ein textbasiertes PDF als bearbeitbares OMI-Manuskript öffnen. Studio rekonstruiert Lesereihenfolge, Absätze, Überschriften, Kolumnentitel und wahrscheinliche Fußnoten.',
      destination: 'Verarbeitungsort für PDF-Import',
      workstation: 'Eigener Arbeitsplatz (lokal)',
      server: 'Studio-Server (Upload)',
      localHelp: 'Die PDF-Datei wird nicht an den Studio-Server übertragen. Starte den koppelbaren Arbeitsplatz-Prozessor mit qpdf und Poppler.',
      serverHelp: 'Mit der Dateiauswahl erlaubst du den Upload auf den ausgewählten Studio-Server.',
      cancelProcessing: 'Warten abbrechen',
      chooseFile: 'PDF auswählen',
      processing: 'PDF wird verarbeitet…',
      progress: (done: number, total: number) => `PDF wird verarbeitet: ${done}/${total} Seiten`,
      summary: (result: PdfImportResult) => `${result.source.pageCount} Seiten · ${result.stats.headings} Überschriften · ${result.stats.paragraphs} Absätze · ${result.stats.footnotes} mögliche Fußnoten`,
      reviewWarnings: (count: number) => `${count} unsichere Importelemente sollten geprüft werden.`,
    };
  }
  return {
    title: 'Import PDF',
    description: 'Open a text-based PDF as an editable OMI manuscript. Studio reconstructs reading order, paragraphs, headings, running headers and probable footnotes.',
    destination: 'PDF import processing location',
    workstation: 'This workstation (local)',
    server: 'Studio server (upload)',
    localHelp: 'The PDF is not sent to the Studio server. Start the paired workstation processor with qpdf and Poppler installed.',
    serverHelp: 'Selecting a PDF authorizes uploading the document to the selected Studio server.',
    cancelProcessing: 'Cancel waiting',
    chooseFile: 'Choose PDF',
    processing: 'Processing PDF…',
    progress: (done: number, total: number) => `Processing PDF: ${done}/${total} pages`,
    summary: (result: PdfImportResult) => `${result.source.pageCount} pages · ${result.stats.headings} headings · ${result.stats.paragraphs} paragraphs · ${result.stats.footnotes} probable footnotes`,
    reviewWarnings: (count: number) => `${count} uncertain import items should be reviewed.`,
  };
}

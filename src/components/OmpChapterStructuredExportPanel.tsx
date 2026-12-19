import { beforePublication } from './code/beforePublication';
import { getCatalogSurface } from '../i18n/catalogSurface';
import { useRef, useState } from 'react';
import { useStudioStore } from '../app/useStudioStore';
import { externalizeActiveManuscriptAssets } from '../app/assetActions';
import { requireCompleteOmpChapterMapping } from '../model/ompChapterTransferTargets';
import { prepareIssueStudyPublication } from '../services/issueStudyPublication';
import { saveExportBlobWithSidecar } from '../services/exportFileDelivery';
import { serializePublicationBuildManifest, publicationBuildManifestFileName } from '../services/publicationBuildManifest';
import { getStudioApiBaseUrl } from '../services/studioServer';
import { useTranslation } from '../i18n';
import type { OmiManuscript } from '../types/omi';
import type { PreparedPublicationArtifact } from '../services/publicationArtifact';

const labels = {
  hu: ['Fejezetenkénti HTML- és XML-export', 'Önálló HTML és JATS Authoring XML, nem BITS könyv-XML. A kimenetek külön jóváhagyással adhatók át az OMP-nek.', 'Fejezet', 'Válassz…', 'Előállítás és validálás', 'Letöltés eredetigazolással', 'A kötet vagy a szerver megváltozott. Készíts új exportot.', 'Feldolgozás…', 'JATS XML csak önálló, csomagfüggőség nélküli állományként készülhet.'],
  en: ['Chapter HTML and XML export', 'Independent HTML and JATS Authoring XML, not BITS book XML. Outputs may be transferred to OMP with separate confirmation.', 'Chapter', 'Choose…', 'Build and validate', 'Download with provenance', 'Volume or server changed. Build again.', 'Processing…', 'JATS XML requires a standalone file without package-local dependencies.'],
  de: ['Kapitelweiser HTML- und XML-Export', 'Eigenständiges HTML und JATS Authoring XML, kein BITS-Buch-XML. Übertragung an OMP nur nach gesonderter Bestätigung.', 'Kapitel', 'Auswählen…', 'Erstellen und validieren', 'Mit Herkunftsnachweis herunterladen', 'Band oder Server geändert. Neu erstellen.', 'Verarbeitung…', 'JATS XML benötigt eine eigenständige Datei ohne paketlokale Abhängigkeiten.'],
} as const;
export interface PreparedOmpChapterStructuredSet { source: OmiManuscript; server: string; rootSectionId: string; artifacts: PreparedPublicationArtifact[] }
export function OmpChapterStructuredExportPanel({ disabled, onBusy, onPrepared }: { disabled: boolean; onBusy: (busy: boolean) => void; onPrepared?: (set: PreparedOmpChapterStructuredSet | undefined) => void }) {
  const { locale } = useTranslation();
  const copy = getCatalogSurface(locale, 'interface', 'ompChapterStructuredExportPanelLabels') ?? labels[locale.split(/[-_]/)[0] as keyof typeof labels] ?? labels.en;
  const source = useStudioStore(state => state.manuscript);
  const [chapter, setChapter] = useState('');
  const [html, setHtml] = useState(true), [xml, setXml] = useState(false);
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  const [output, setOutput] = useState<PreparedOmpChapterStructuredSet>();
  const lock = useRef(false);
  let targets: ReturnType<typeof requireCompleteOmpChapterMapping> = [];
  let mappingError = '';
  try { targets = requireCompleteOmpChapterMapping(source); }
  catch (cause) { mappingError = cause instanceof Error ? cause.message : String(cause); }
  const current = output?.source === source && output.server === getStudioApiBaseUrl();
  const fail = (cause: unknown) => setError(cause instanceof Error ? cause.message : String(cause));
  const clear = () => { setOutput(undefined); onPrepared?.(undefined); setError(''); };
  async function prepare() {
    if (lock.current || disabled || !chapter || (!html && !xml)) return;
    if (!await beforePublication(locale)) return;
    lock.current = true; setBusy(true); onBusy(true); clear();
    try {
      await externalizeActiveManuscriptAssets();
      if (useStudioStore.getState().manuscript.id !== source.id) throw new Error(copy[6]);
      useStudioStore.getState().checkpoint('export');
      const snapshot = useStudioStore.getState().manuscript, server = getStudioApiBaseUrl();
      const formats: ('html' | 'jats')[] = [...(html ? ['html' as const] : []), ...(xml ? ['jats' as const] : [])];
      const result = await prepareIssueStudyPublication(snapshot, chapter, formats, { scope: 'omp-chapter' });
      if (useStudioStore.getState().manuscript !== snapshot || server !== getStudioApiBaseUrl()) throw new Error(copy[6]);
      const prepared = { source: snapshot, server, rootSectionId: chapter, artifacts: result.artifacts };
      setOutput(prepared); onPrepared?.(prepared);
    } catch (cause) { fail(cause); }
    finally { lock.current = false; setBusy(false); onBusy(false); }
  }
  async function save(artifact: PreparedPublicationArtifact) {
    if (lock.current || disabled || !output || useStudioStore.getState().manuscript !== output.source || output.server !== getStudioApiBaseUrl()) return;
    try { await saveExportBlobWithSidecar(new Blob([new Uint8Array(artifact.bytes)], { type: artifact.mediaType }), artifact.fileName,
      serializePublicationBuildManifest(artifact.build), publicationBuildManifestFileName(artifact.fileName)); }
    catch (cause) { fail(cause); }
  }
  return <section className="ojs-issue-workspace" aria-label={copy[0]}>
    <h4>{copy[0]}</h4><p>{copy[1]}</p><p>{copy[8]}</p>
    <fieldset disabled={disabled || busy || !!mappingError}>
      <label>{copy[2]}<select value={chapter} onChange={e => { setChapter(e.target.value); clear(); }}>
        <option value="">{copy[3]}</option>{targets.map(t => <option key={t.rootSectionId} value={t.rootSectionId}>{t.title} · #{t.chapterId}</option>)}
      </select></label>
      <label><input type="checkbox" checked={html} onChange={e => { setHtml(e.target.checked); clear(); }} />HTML</label>
      <label><input type="checkbox" checked={xml} onChange={e => { setXml(e.target.checked); clear(); }} />JATS XML</label>
      <button type="button" disabled={!targets.some(t => t.rootSectionId === chapter) || (!html && !xml)} onClick={() => void prepare()}>{copy[4]}</button>
      {output && !current ? <p role="alert">{copy[6]}</p> : null}
      {current ? output.artifacts.map(a => <div key={a.format}><p>{a.fileName} · SHA-256: <code>{a.build.output.digest.value}</code></p>
        <button type="button" onClick={() => void save(a)}>{copy[5]}</button></div>) : null}
    </fieldset>
    {busy ? <p role="status">{copy[7]}</p> : null}
    {mappingError || error ? <p role="alert">{mappingError || error}</p> : null}
  </section>;
}

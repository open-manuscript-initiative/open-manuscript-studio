import { beforePublication } from './code/beforePublication';
import { getCatalogSurface } from '../i18n/catalogSurface';
import { useRef, useState } from 'react';
import { useStudioStore } from '../app/useStudioStore';
import { useTranslation } from '../i18n';
import { requireCompleteOmpChapterMapping } from '../model/ompChapterTransferTargets';
import { assertOmpPublicationTarget } from '../model/ompPublicationTarget';
import { prepareOmpChapterProof } from '../app/ompChapterProofActions';
import { publicationLayoutKey } from '../services/styledPublicationArtifact';
import { loadPublicationStyle, loadPublicationPublisherIdentity } from '../services/publicationStyleExport';
import { requestPublicationArtifact, type IntegrationConnection } from '../services/integrationApi';
import { getStudioApiBaseUrl } from '../services/studioServer';
import type { PreparedPublicationArtifact, PublicationArtifactTarget, PublicationArtifactReceipt } from '../services/publicationArtifact';
import { prepareIssueStudyPublication } from '../services/issueStudyPublication';
import { issueStudyExportManuscriptId } from '../model/issueStudyExport';
import type { ApprovedIssuePdfSet } from './IssuePdfRangeReviewPanel';
import type { PreparedOmpChapterStructuredSet } from './OmpChapterStructuredExportPanel';

const labels = {
  hu: ['Fejezetfájl átadása az OMP-be', 'Az ellenőrzött fájlt a már létező, jóvá nem hagyott digitális OMP-formátumba rendeli. Nem publikál és nem ír felül fájlt.', 'Válassz…', 'Fejezetfájl', 'OMP-kapcsolat', 'Cél ellenőrzése', 'Natív digitális formátum', 'Nyelv', 'Fájltípus', 'Fájl validálása', 'A célfejezetet és fájlt ellenőriztem; jóváhagyom az átadást.', 'Átadás', 'A dokumentum, tördelés, fájl vagy kapcsolat megváltozott. Ellenőrizd újra.', 'Az átadás eredménye bizonytalan. Ellenőrizd az OMP-ben, mielőtt újrapróbálod.', 'Ellenőriztem az OMP-ben', 'Igazolt átadás', 'Először készíts fejezet-PDF-et, HTML-t vagy XML-t.', 'Feldolgozás…', 'Nincs választható digitális formátum. Hozz létre egyet az OMP-ben.'],
  en: ['Transfer chapter proof to OMP', 'Attach the reviewed file to an existing unapproved digital OMP format. No publication or file overwrite.', 'Choose…', 'Chapter file', 'OMP connection', 'Inspect destination', 'Native digital format', 'Language', 'File genre', 'Validate file', 'I checked the chapter destination and file and confirm transfer.', 'Transfer', 'Document, layout, file or connection changed. Inspect again.', 'Transfer outcome uncertain. Inspect OMP before retrying.', 'I checked in OMP', 'Confirmed transfer', 'First prepare a chapter PDF, HTML or XML.', 'Processing…', 'No eligible digital format. Create one in OMP.'],
  de: ['Kapiteldatei an OMP übertragen', 'Geprüfte Datei einem vorhandenen nicht genehmigten digitalen OMP-Format zuordnen. Keine Veröffentlichung oder Überschreibung.', 'Auswählen…', 'Kapiteldatei', 'OMP-Verbindung', 'Ziel prüfen', 'Natives digitales Format', 'Sprache', 'Dateityp', 'Datei validieren', 'Kapitelziel und Datei geprüft; Übertragung bestätigen.', 'Übertragen', 'Dokument, Layout, Datei oder Verbindung geändert. Erneut prüfen.', 'Übertragung ungewiss. Vor erneutem Versuch in OMP prüfen.', 'In OMP geprüft', 'Bestätigte Übertragung', 'Zuerst ein Kapitel-PDF, HTML oder XML erstellen.', 'Verarbeitung…', 'Kein geeignetes digitales Format. In OMP anlegen.'],
} as const;

export function OmpChapterProofPanel({ pdfSet, structuredSet, connections, disabled, onBusy }: {
  pdfSet: ApprovedIssuePdfSet | null; structuredSet?: PreparedOmpChapterStructuredSet;
  connections: readonly IntegrationConnection[]; disabled: boolean; onBusy: (busy: boolean) => void;
}) {
  const source = useStudioStore(state => state.manuscript);
  const { locale } = useTranslation();
  const copy = getCatalogSurface(locale, 'interface', 'ompChapterProofPanelLabels') ?? labels[locale.split(/[-_]/)[0] as keyof typeof labels] ?? labels.en;
  const layoutKey = () => publicationLayoutKey({ style: loadPublicationStyle(useStudioStore.getState().manuscript), identity: loadPublicationPublisherIdentity() });
  const server = getStudioApiBaseUrl();
  const [selected, setSelected] = useState(''), [connection, setConnection] = useState('');
  const [target, setTarget] = useState<PublicationArtifactTarget>(), [formatId, setFormatId] = useState('');
  const [language, setLanguage] = useState(''), [genre, setGenre] = useState('');
  const [prepared, setPrepared] = useState<Awaited<ReturnType<typeof prepareOmpChapterProof>>>();
  const [confirmed, setConfirmed] = useState(false), [receipt, setReceipt] = useState<PublicationArtifactReceipt>();
  const [error, setError] = useState(''), [uncertain, setUncertain] = useState(false), [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const latest = useRef({ pdfSet, structuredSet, selected, connection, connections });
  latest.current = { pdfSet, structuredSet, selected, connection, connections };
  let chapters: ReturnType<typeof requireCompleteOmpChapterMapping> = [];
  try { chapters = requireCompleteOmpChapterMapping(source); } catch { /* Export panels explain missing mapping. */ }
  const pdfCurrent = pdfSet?.plan.source === source && pdfSet.origin === server && pdfSet.plan.layoutKey === layoutKey();
  const structuredCurrent = structuredSet?.source === source && structuredSet.server === server;
  const options: { key: string; root: string; title: string; manuscriptId: string; format: 'pdf-print' | 'html' | 'jats';
    get: (target: PublicationArtifactTarget) => Promise<PreparedPublicationArtifact> }[] = [
    ...(pdfCurrent ? pdfSet.outputs.map(a => ({ key: 'pdf:' + a.rootSectionId + ':' + a.build.id, root: a.rootSectionId, title: a.fileName,
      format: 'pdf-print' as const, manuscriptId: a.build.manuscript.id,
      get: async (): Promise<PreparedPublicationArtifact> => ({ format: 'pdf-print', fileName: a.fileName, mediaType: 'application/pdf', build: a.build,
        bytes: new Uint8Array(await a.pdf.arrayBuffer()), artifactBase64: '' }) })) : []),
    ...(structuredCurrent ? structuredSet.artifacts.filter(a => a.format === 'html').map(a => ({ key: 'structured:' + structuredSet.rootSectionId + ':' + a.build.id,
      format: 'html' as const, manuscriptId: a.build.manuscript.id, root: structuredSet.rootSectionId, title: a.fileName, get: async () => a })) : []),
    ...chapters.map(c => ({ key: 'jats:' + c.rootSectionId, root: c.rootSectionId, title: 'JATS XML', format: 'jats' as const,
      manuscriptId: issueStudyExportManuscriptId(source.id, c.rootSectionId, 'omp-chapter'),
      get: async (remote: PublicationArtifactTarget) => (await prepareIssueStudyPublication(source, c.rootSectionId, ['jats'], {
        scope: 'omp-chapter', jatsImageUrlTemplate: remote.jatsImages?.imageUrlTemplate,
        jatsImageTransfer: remote.jatsImages?.imageTransfer,
      })).artifacts[0]! })),
  ];
  const option = options.find(a => a.key === selected), chapter = chapters.find(c => c.rootSectionId === option?.root);
  const clearPrepared = () => { setPrepared(undefined); setConfirmed(false); setReceipt(undefined); setError(''); };
  const clearTarget = () => { clearPrepared(); setTarget(undefined); setFormatId(''); setLanguage(''); setGenre(''); };
  const fail = (e: unknown) => setError(e instanceof Error ? e.message : String(e));
  const start = () => { lock.current = true; setBusy(true); onBusy(true); };
  const finish = () => { lock.current = false; setBusy(false); onBusy(false); };
  function guard() {
    if (!option || !chapter || useStudioStore.getState().manuscript !== source || getStudioApiBaseUrl() !== server ||
        latest.current.selected !== selected || latest.current.connection !== connection ||
        !latest.current.connections.some(c => c.id === connection && c.enabled && c.providerId === 'omp') ||
        (selected.startsWith('pdf:') ? latest.current.pdfSet !== pdfSet || !pdfSet || pdfSet.plan.layoutKey !== layoutKey() :
          selected.startsWith('structured:') && latest.current.structuredSet !== structuredSet)) throw new Error(copy[12]);
  }
  async function inspect() {
    if (lock.current || disabled || uncertain || !chapter || !connection) return;
    start(); clearTarget();
    try {
      guard();
      const remote = await requestPublicationArtifact(connection, { action: 'inspect', manuscriptId: source.id,
        submissionId: chapter.submissionId, publicationId: chapter.publicationId,
        expectedInstallationId: chapter.installationId, expectedContextId: chapter.contextId });
      guard();
      if (!remote.target) throw new Error(copy[12]);
      assertOmpPublicationTarget(chapter, remote.target);
      setTarget(remote.target);
      setLanguage(remote.target.locales.includes(source.locale) ? source.locale : remote.target.locales[0] ?? '');
      setGenre(String(remote.target.genres[0]?.id ?? ''));
    } catch (e) { fail(e); } finally { finish(); }
  }
  async function validate() {
    if (lock.current || disabled || uncertain || !option || !chapter || !target || !formatId) return;
    if (!await beforePublication(locale, true)) return;
    start(); clearPrepared();
    try {
      guard();
      if (!target.chapterProofFormats?.some(f => f.id === Number(formatId))) throw new Error(copy[18]);
      const next = await prepareOmpChapterProof({ chapter, formatId: Number(formatId), manuscriptId: option.manuscriptId,
        format: option.format, prepare: option.get, locale: language, genreId: Number(genre),
        assertCurrent: guard, send: request => requestPublicationArtifact(connection, request) });
      guard(); setPrepared(next);
    } catch (e) { fail(e); } finally { finish(); }
  }
  async function transfer() {
    if (lock.current || disabled || uncertain || !prepared || !confirmed) return;
    start(); setPrepared(undefined); setConfirmed(false); setError('');
    try { guard(); setReceipt(await prepared.execute(true)); }
    catch (e) { fail(e); setUncertain(true); } finally { finish(); }
  }
  return <section className="ojs-issue-workspace" aria-label={copy[0]}>
    <h4>{copy[0]}</h4><p>{copy[1]}</p>
    {!options.length ? <p>{copy[16]}</p> : null}
    <fieldset disabled={disabled || busy || uncertain || !options.length}>
      <label>{copy[3]}<select value={selected} onChange={e => { setSelected(e.target.value); clearTarget(); }}>
        <option value="">{copy[2]}</option>{options.map(a => <option key={a.key} value={a.key}>{chapters.find(c => c.rootSectionId === a.root)?.title} · {a.title}</option>)}
      </select></label>
      <label>{copy[4]}<select value={connection} onChange={e => { setConnection(e.target.value); clearTarget(); }}>
        <option value="">{copy[2]}</option>{connections.filter(c => c.enabled && c.providerId === 'omp').map(c => <option key={c.id} value={c.id}>{c.displayName ?? c.connectionKey}</option>)}
      </select></label>
      <button type="button" disabled={!chapter || !connection} onClick={() => void inspect()}>{copy[5]}</button>
      {target && option ? <>
        <p>{target.title} · OMP #{chapter?.chapterId}</p>
        {!target.chapterProofFormats?.length ? <p>{copy[18]}</p> : null}
        <label>{copy[6]}<select value={formatId} onChange={e => { setFormatId(e.target.value); clearPrepared(); }}>
          <option value="">{copy[2]}</option>{target.chapterProofFormats?.map(f => <option key={f.id} value={f.id}>{f.label} · #{f.id}</option>)}
        </select></label>
        <label>{copy[7]}<select value={language} onChange={e => { setLanguage(e.target.value); clearPrepared(); }}>{target.locales.map(l => <option key={l}>{l}</option>)}</select></label>
        <label>{copy[8]}<select value={genre} onChange={e => { setGenre(e.target.value); clearPrepared(); }}>{target.genres.map(g => <option key={g.id} value={g.id}>{g.label}</option>)}</select></label>
        <button type="button" disabled={!formatId || !language || !genre} onClick={() => void validate()}>{copy[9]}</button>
      </> : null}
      {prepared && option ? <>
        <p>{prepared.artifact.fileName} · SHA-256: <code>{prepared.artifact.build.output.digest.value}</code></p>
        {prepared.artifact.warnings?.map(warning => <p role="status" key={warning}>{warning}</p>)}
        {prepared.artifact.previewText ? <details><summary>{prepared.artifact.format === 'jats' ? 'JATS XML' : 'HTML'}</summary>
          <textarea readOnly rows={12} value={prepared.artifact.previewText} aria-label={prepared.artifact.format === 'jats' ? 'JATS XML' : 'HTML'} /></details> : null}
        <label><input type="checkbox" checked={confirmed} onChange={e => setConfirmed(e.target.checked)} />{copy[10]}</label>
        <button type="button" disabled={!confirmed} onClick={() => void transfer()}>{copy[11]}</button>
      </> : null}
    </fieldset>
    {busy ? <p role="status">{copy[17]}</p> : null}
    {receipt ? <p role="status">{copy[15]}: OMP #{receipt.chapterId} / {receipt.publicationFormatId} / {receipt.submissionFileId} · {receipt.artifactFileName}</p> : null}
    {uncertain ? <p role="alert">{copy[13]} <button type="button" onClick={() => { setUncertain(false); clearTarget(); }}>{copy[14]}</button></p> : null}
    {error ? <p role="alert">{error}</p> : null}
  </section>;
}

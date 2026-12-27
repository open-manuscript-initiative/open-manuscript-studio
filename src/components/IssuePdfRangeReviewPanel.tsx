import { beforePublication } from './code/beforePublication';
import { publicationProvenanceBudget } from '../services/publicationProvenanceBudget';
import { publicationErrorMessage } from '../i18n/publicationVerification';
import { translateCatalog } from '../i18n/translate';
import { getCatalogSurface } from '../i18n/catalogSurface';
import { useRef, useState } from 'react';
import { externalizeActiveManuscriptAssets } from '../app/assetActions';
import { useStudioStore } from '../app/useStudioStore';
import { useTranslation } from '../i18n';
import { createIssuePdfReviewRows, editIssuePdfReviewRow, reviewedIssuePdfRanges, type IssuePdfReviewRow } from '../model/issuePdfReview';
import { prepareIssuePdfRangePlan, extractReviewedIssuePdfRanges, type IssuePdfRangePlan, type ReviewedIssuePdfArtifact } from '../services/issuePdfRangePlanning';
import { loadPublicationPublisherIdentity, loadPublicationStyle, type PublicationStyle } from '../services/publicationStyleExport';
import { publicationLayoutKey } from '../services/styledPublicationArtifact';
import { saveExportBlob } from '../services/exportFileDelivery';
import { serializePublicationBuildManifest, publicationBuildManifestFileName } from '../services/publicationBuildManifest';
import { getStudioApiBaseUrl } from '../services/studioServer';
import './IssuePdfRangeReviewPanel.css';

import { IssuePdfReviewFields, issuePdfReviewLabels as labels } from './IssuePdfReviewFields';

export interface ApprovedIssuePdfSet {
  plan: IssuePdfRangePlan;
  origin: string;
  outputs: readonly ReviewedIssuePdfArtifact[];
}
export function IssuePdfRangeReviewPanel({ style, active, scope, onApproved, onBusyChange }: {
  style?: PublicationStyle; active: boolean; scope?: 'omp-chapters'; onApproved?: (set: ApprovedIssuePdfSet | null) => void; onBusyChange?: (busy: boolean) => void;
}) {
  const { locale } = useTranslation();
  const base = labels[locale as keyof typeof labels] ?? labels.en;
  const chapterCopy = {
    hu: { title: 'Önálló OMP-fejezetek PDF-exportja', help: 'A kötet végleges PDF-jében ellenőrizze minden fejezet teljes fizikai oldaltartományát, a jegyzetekkel és hivatkozásokkal együtt. Ne jelöljön olyan oldalt, amely más fejezet szövegét is tartalmazza. Közös oldal esetén módosítsa a tördelést és renderelje újra. A nyomtatott oldalszámok nem változnak. Ez csak helyi export, nem OMP-visszatöltés.', prepare: 'Kötet renderelése és vizsgálata', review: 'A teljes fejezetet ellenőriztem; az oldalak nem tartalmaznak más fejezetet', extract: 'Jóváhagyott fejezet-PDF-ek elkészítése', invalid: 'Minden fejezet tartománya legyen jóváhagyott, sorrendben és átfedésmentesen.', ready: 'Az önálló fejezet-PDF-ek elkészültek.' },
    en: { title: 'Independent OMP chapter PDFs', help: 'Check each complete chapter physical page range in the final volume PDF, including notes and references. Do not select pages containing another chapter. If chapters share a page, change the layout and render again. Printed page labels remain unchanged. This is local export, not OMP upload.', prepare: 'Render and inspect volume', review: 'I checked the entire chapter and verified that no other chapter shares these pages', extract: 'Build approved chapter PDFs', invalid: 'Approve every chapter range in order without overlaps.', ready: 'Independent chapter PDFs are ready.' },
    de: { title: 'Eigenständige OMP-Kapitel-PDFs', help: 'Prüfen Sie im endgültigen Band-PDF den vollständigen physischen Seitenbereich jedes Kapitels einschließlich Anmerkungen und Literatur. Wählen Sie keine Seiten mit anderen Kapiteln. Bei gemeinsamen Seiten Layout ändern und erneut rendern. Gedruckte Seitenzahlen bleiben unverändert. Nur lokaler Export, keine OMP-Übertragung.', prepare: 'Band rendern und prüfen', review: 'Gesamtes Kapitel geprüft; keine anderen Kapitel auf diesen Seiten', extract: 'Bestätigte Kapitel-PDFs erstellen', invalid: 'Alle Kapitelbereiche geordnet und überschneidungsfrei bestätigen.', ready: 'Eigenständige Kapitel-PDFs sind bereit.' },
  };
  const copy = scope === 'omp-chapters' ? { ...base, ...(getCatalogSurface(locale, 'interface', 'issuePdfRangeReviewPanelChapterCopy') ?? chapterCopy[locale as keyof typeof chapterCopy] ?? chapterCopy.en) } : base;
  const manuscript = useStudioStore(state => state.manuscript);
  const latest = useRef({ style, active });
  latest.current = { style, active };
  const context = () => ({ style: latest.current.style ?? loadPublicationStyle(useStudioStore.getState().manuscript), identity: loadPublicationPublisherIdentity() });
  const [plan, setPlan] = useState<IssuePdfRangePlan>();
  const [origin, setOrigin] = useState('');
  const [rows, setRows] = useState<IssuePdfReviewRow[]>([]);
  const [outputs, setOutputs] = useState<ReviewedIssuePdfArtifact[]>([]);
  const [busy, setBusy] = useState<'prepare' | 'extract' | null>(null);
  const lock = useRef(false);
  const [error, setError] = useState('');
  const current = !!plan && plan.scope === scope && plan.source === manuscript && plan.layoutKey === publicationLayoutKey(context()) &&
    origin === getStudioApiBaseUrl();
  const assertCurrent = (candidate: IssuePdfRangePlan, server: string) => {
    if (!latest.current.active || candidate.scope !== scope || candidate.source !== useStudioStore.getState().manuscript ||
        candidate.layoutKey !== publicationLayoutKey(context()) || server !== getStudioApiBaseUrl()) throw new Error(copy.stale);
  };
  let valid = false;
  if (plan && current) {
    try { reviewedIssuePdfRanges(plan.pageCount, plan.proposals.map(item => item.rootSectionId), rows); valid = true; }
    catch { /* Unreviewed or invalid input. */ }
  }
  function canStartVerification() {
    try { publicationProvenanceBudget.assertAvailable(); return true; }
    catch (cause) { setError(publicationErrorMessage(locale, cause, String(cause))); return false; }
  }
  async function prepare() {
    if (lock.current || !latest.current.active || !canStartVerification()) return;
    if (!await beforePublication(locale, false, 'pdf')) return;
    lock.current = true; onBusyChange?.(true);
    setBusy('prepare'); setError(''); setPlan(undefined); setRows([]); setOutputs([]); onApproved?.(null);
    try {
      await externalizeActiveManuscriptAssets();
      useStudioStore.getState().checkpoint('export');
      const source = useStudioStore.getState().manuscript;
      if (source.id !== manuscript.id) throw new Error(copy.stale);
      const server = getStudioApiBaseUrl();
      const result = await prepareIssuePdfRangePlan(source, context(), scope);
      assertCurrent(result, server);
      setOrigin(server);
      setPlan(result); setRows(createIssuePdfReviewRows(result.proposals));
    } catch (cause) { setError(publicationErrorMessage(locale, cause, String(cause))); }
    finally { lock.current = false; setBusy(null); onBusyChange?.(false); }
  }
  async function extract() {
    if (lock.current || !plan || !valid || !canStartVerification()) return;
    lock.current = true; onBusyChange?.(true);
    setBusy('extract'); setError(''); setOutputs([]); onApproved?.(null);
    try {
      assertCurrent(plan, origin);
      const ranges = reviewedIssuePdfRanges(plan.pageCount, plan.proposals.map(item => item.rootSectionId), rows);
      const result = await extractReviewedIssuePdfRanges(plan, ranges, {
        confirmed: true,
        currentSource: () => { assertCurrent(plan, origin); return useStudioStore.getState().manuscript; },
        currentLayoutKey: () => publicationLayoutKey(context()),
      });
      assertCurrent(plan, origin);
      setOutputs(result);
      onApproved?.({ plan, origin, outputs: result });
    } catch (cause) { setError(publicationErrorMessage(locale, cause, String(cause))); }
    finally { lock.current = false; setBusy(null); onBusyChange?.(false); }
  }
  function save(blob: Blob, fileName: string) {
    if (!plan || lock.current) return;
    try {
      assertCurrent(plan, origin);
      void saveExportBlob(blob, fileName).catch(cause => setError(cause instanceof Error ? cause.message : String(cause)));
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); }
  }
  function saveJson(value: string, name: string) {
    save(new Blob([value], { type: 'application/json' }), name);
  }
  const auditLabel = translateCatalog(locale, "/interface/uiLabels/issuePdfRangeReviewPanel.build-provenance-c8b118c");
  const derivationLabel = translateCatalog(locale, "/interface/uiLabels/issuePdfRangeReviewPanel.page-extraction-evidence-f451c62");
  const edit = (id: string, field: 'first' | 'last', value: string) => {
    setRows(previous => editIssuePdfReviewRow(previous, id, field, value)); setOutputs([]); onApproved?.(null);
  };
  const confirm = (id: string, value: boolean) => {
    setRows(previous => previous.map(row => row.rootSectionId === id ? { ...row, reviewed: value } : row)); setOutputs([]); onApproved?.(null);
  };
  return <section hidden={!active} className="issue-pdf-review" aria-label={copy.title}>
    <h4>{copy.title}</h4>
    <p>{copy.help}</p>
    <button type="button" disabled={busy !== null} onClick={() => void prepare()}>{busy === 'prepare' ? copy.preparing : copy.prepare}</button>
    {plan && !current ? <p role="alert">{copy.stale}</p> : null}
    {plan && current ? <>
      <p>{copy.pages}: {plan.pageCount}</p>
      <button type="button" disabled={busy !== null} onClick={() => save(plan.pdf, plan.parentBuild.output.fileName)}>{copy.download}</button>
      <button type="button" disabled={busy !== null} onClick={() => saveJson(serializePublicationBuildManifest(plan.parentBuild), publicationBuildManifestFileName(plan.parentBuild.output.fileName))}>{auditLabel}: {plan.parentBuild.output.fileName}</button>
      <IssuePdfReviewFields mode="live" copy={copy} pageCount={plan.pageCount} proposals={plan.proposals} rows={rows} disabled={busy !== null} edit={edit} confirm={confirm}/>
      {!valid ? <p>{copy.invalid}</p> : null}
      <button type="button" disabled={!valid || busy !== null} onClick={() => void extract()}>{busy === 'extract' ? copy.extracting : copy.extract}</button>
      {outputs.length ? <div role="status"><p>{copy.ready}</p>{outputs.map((output, index) =>
        <div key={output.rootSectionId}>
          <button type="button" disabled={busy !== null} onClick={() => save(output.pdf, output.fileName)}>{copy.save}: {plan.proposals[index]?.title}</button>
          <button type="button" disabled={busy !== null} onClick={() => saveJson(serializePublicationBuildManifest(output.build), publicationBuildManifestFileName(output.fileName))}>{auditLabel}: {output.fileName}</button>
          <button type="button" disabled={busy !== null} onClick={() => saveJson(output.derivationText, output.fileName + '.omi-derivation.json')}>{derivationLabel}: {output.fileName}</button>
        </div>
      )}</div> : null}
    </> : null}
    {error ? <p role="alert">{error}</p> : null}
  </section>;
}

import { beforePublication } from './code/beforePublication';
import { getCatalogSurface } from '../i18n/catalogSurface';
import { useEffect, useRef, useState } from 'react';
import { useStudioStore } from '../app/useStudioStore';
import { externalizeActiveManuscriptAssets } from '../app/assetActions';
import { prepareOmpVolumeBatch, type OmpBatchFormat, type PreparedOmpBatch, type OmpBatchResult } from '../app/ompVolumeBatchActions';
import { ompVolumeMetadataTarget } from '../model/ompVolumeMetadataTarget';
import { assertOmpPublicationTarget } from '../model/ompPublicationTarget';
import { preparePublicationArtifact, type PublicationArtifactTarget } from '../services/publicationArtifact';
import { requestPublicationArtifact, type IntegrationConnection } from '../services/integrationApi';
import { saveExportBlob } from '../services/exportFileDelivery';
import { getStudioApiBaseUrl } from '../services/studioServer';
import { useTranslation } from '../i18n';

const formats: readonly OmpBatchFormat[] = ['pdf-print', 'pdf-interactive', 'epub'];
const labels = {
  hu: ['Kötet publikációs csomagja', 'OMP-kapcsolat', 'Válassz…', 'Cél ellenőrzése', 'Nyelv', 'Fájltípus', 'Nyomtatási PDF', 'Interaktív PDF', 'EPUB 3', 'Kimenetek előállítása és validálása', 'Az összes fájlt ellenőriztem; jóváhagyom az átadást.', 'Kötegelt átadás', 'A kötet vagy kapcsolat megváltozott. Ellenőrizd újra.', 'Bizonytalan átadás. Ellenőrizd a fájlokat az OMP-ben, mielőtt új csomagot készítesz.', 'Ellenőriztem az OMP-ben', 'Feldolgozás…', 'Igazolt fájlok', 'Az átadás nem hagyja jóvá és nem publikálja a kötetet.', 'Nem küldött fájl', 'Nem igazolt átadás'],
  en: ['Volume publication batch', 'OMP connection', 'Choose…', 'Inspect destination', 'Language', 'File genre', 'Print PDF', 'Interactive PDF', 'EPUB 3', 'Build and validate outputs', 'I checked all files and confirm the transfer.', 'Transfer batch', 'Volume or connection changed. Inspect again.', 'Transfer outcome uncertain. Inspect files in OMP before preparing another batch.', 'I checked in OMP', 'Processing…', 'Confirmed files', 'Transfer does not approve or publish the volume.', 'Not sent', 'Unconfirmed transfer'],
  de: ['Publikationspaket des Bandes', 'OMP-Verbindung', 'Auswählen…', 'Ziel prüfen', 'Sprache', 'Dateityp', 'Druck-PDF', 'Interaktives PDF', 'EPUB 3', 'Ausgaben erstellen und validieren', 'Alle Dateien geprüft; Übertragung bestätigen.', 'Paket übertragen', 'Band oder Verbindung geändert. Erneut prüfen.', 'Übertragung ungewiss. Dateien in OMP prüfen, bevor ein neues Paket erstellt wird.', 'In OMP geprüft', 'Verarbeitung…', 'Bestätigte Dateien', 'Die Übertragung genehmigt oder veröffentlicht den Band nicht.', 'Nicht gesendet', 'Unbestätigte Übertragung'],
} as const;

export function OmpVolumeBatchPanel({ connections, disabled, onBusy }: { connections: readonly IntegrationConnection[]; disabled: boolean; onBusy: (busy: boolean) => void }) {
  const { locale: uiLocale } = useTranslation();
  const copy = getCatalogSurface(uiLocale, 'interface', 'ompVolumeBatchPanelLabels') ?? labels[uiLocale.split(/[-_]/)[0] as keyof typeof labels] ?? labels.en;
  const source = useStudioStore(state => state.manuscript);
  const [connection, setConnection] = useState('');
  const [target, setTarget] = useState<PublicationArtifactTarget>();
  const [language, setLanguage] = useState('');
  const [genre, setGenre] = useState('');
  const [selected, setSelected] = useState<OmpBatchFormat[]>([]);
  const [batch, setBatch] = useState<PreparedOmpBatch>();
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [uncertain, setUncertain] = useState(false);
  const [result, setResult] = useState<OmpBatchResult>();
  const [error, setError] = useState('');
  const lock = useRef(false);
  const mounted = useRef(true);
  const latest = useRef({ connection, connections, disabled });
  latest.current = { connection, connections, disabled };
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const identity = ompVolumeMetadataTarget(source);
  const fail = (cause: unknown) => setError(cause instanceof Error ? cause.message : String(cause));
  const clear = () => { setBatch(undefined); setConfirmed(false); setResult(undefined); setError(''); };
  const start = () => { lock.current = true; setBusy(true); onBusy(true); };
  const finish = () => { lock.current = false; setBusy(false); onBusy(false); };
  function guard(snapshot: typeof source, chosen: string, server: string) {
    if (!mounted.current || useStudioStore.getState().manuscript !== snapshot ||
        latest.current.connection !== chosen || getStudioApiBaseUrl() !== server ||
        !latest.current.connections.some(c => c.id === chosen && c.enabled && c.providerId === 'omp')) throw new Error(copy[12]);
  }
  async function inspect() {
    if (lock.current || disabled || uncertain || !identity || !connection) return;
    start(); clear(); setTarget(undefined); setSelected([]);
    try {
      const server = getStudioApiBaseUrl();
      guard(source, connection, server);
      const remote = await requestPublicationArtifact(connection, { action: 'inspect', manuscriptId: source.id, submissionId: identity.submissionId,
        publicationId: identity.publicationId, expectedInstallationId: identity.installationId, expectedContextId: identity.contextId });
      guard(source, connection, server);
      if (!remote.target) throw new Error(copy[12]);
      assertOmpPublicationTarget(identity, remote.target);
      setTarget(remote.target);
      setLanguage(remote.target.locales.includes(source.locale) ? source.locale : remote.target.locales[0] ?? '');
      setGenre(String(remote.target.genres[0]?.id ?? ''));
      setSelected(formats.filter(f => f === 'pdf-print' && remote.target!.formats.some(c => c.id === f && c.available)));
    } catch (cause) { fail(cause); } finally { finish(); }
  }
  async function prepare() {
    if (lock.current || disabled || uncertain || !target || !selected.length) return;
    if (!await beforePublication(uiLocale)) return;
    start(); clear();
    try {
      await externalizeActiveManuscriptAssets();
      if (useStudioStore.getState().manuscript.id !== source.id) throw new Error(copy[12]);
      useStudioStore.getState().checkpoint('export');
      const snapshot = useStudioStore.getState().manuscript;
      const server = getStudioApiBaseUrl();
      const assertCurrent = () => guard(snapshot, connection, server);
      const next = await prepareOmpVolumeBatch({ source: snapshot, target, locale: language, genreId: Number(genre), formats: selected, assertCurrent,
        prepare: format => preparePublicationArtifact(snapshot, format),
        send: request => requestPublicationArtifact(connection, request) });
      assertCurrent(); setBatch(next);
    } catch (cause) { fail(cause); } finally { finish(); }
  }
  async function transfer() {
    if (lock.current || disabled || uncertain || !batch || !confirmed) return;
    start(); setConfirmed(false); setBatch(undefined); setError('');
    try {
      const next = await batch.execute(true);
      setResult(next);
      if (next.failed?.outcome === 'unconfirmed') setUncertain(true);
    } catch (cause) { fail(cause); } finally { finish(); }
  }
  return <section aria-label={copy[0]}>
    <h4>{copy[0]}</h4><p>{copy[17]}</p>
    <fieldset disabled={disabled || busy || uncertain}>
      <label>{copy[1]}<select value={connection} onChange={e => { setConnection(e.target.value); setTarget(undefined); clear(); }}>
        <option value="">{copy[2]}</option>{connections.filter(c => c.providerId === 'omp' && c.enabled).map(c => <option key={c.id} value={c.id}>{c.displayName ?? c.connectionKey}</option>)}
      </select></label>
      <button type="button" disabled={!connection || !identity} onClick={() => void inspect()}>{copy[3]}</button>
      {target ? <>
        <p>{target.title} · #{target.submissionId} / {target.publicationId}</p>
        <label>{copy[4]}<select value={language} onChange={e => { setLanguage(e.target.value); clear(); }}>{target.locales.map(l => <option key={l} value={l}>{l}</option>)}</select></label>
        <label>{copy[5]}<select value={genre} onChange={e => { setGenre(e.target.value); clear(); }}>{target.genres.map(g => <option key={g.id} value={g.id}>{g.label}</option>)}</select></label>
        {formats.map((f, i) => <label key={f}><input type="checkbox" checked={selected.includes(f)} disabled={!target.formats.some(c => c.id === f && c.available)}
          onChange={e => { setSelected(old => e.target.checked ? [...old, f] : old.filter(x => x !== f)); clear(); }} />{copy[6 + i]}</label>)}
        <button type="button" disabled={!selected.length || !language || !genre} onClick={() => void prepare()}>{copy[9]}</button>
      </> : null}
      {batch ? <>
        <ul>{batch.files.map(f => <li key={f.format}>{f.fileName} · {f.byteLength} B · SHA-256: <code>{f.sha256}</code> <button type="button" onClick={() => { const file = batch.preview(f.format); void saveExportBlob(file.blob, file.fileName).catch(fail); }}>{uiLocale === 'hu' ? 'Letöltés' : uiLocale === 'de' ? 'Herunterladen' : 'Download'}</button></li>)}</ul>
        <label><input type="checkbox" checked={confirmed} onChange={e => setConfirmed(e.target.checked)} />{copy[10]}</label>
        <button type="button" disabled={!confirmed} onClick={() => void transfer()}>{copy[11]}</button>
      </> : null}
    </fieldset>
    {busy ? <p role="status">{copy[15]}</p> : null}
    {result ? <div role="status"><p>{copy[16]}: {result.receipts.length}</p><ul>{result.receipts.map(r => <li key={r.format}>{r.artifactFileName} · OMP #{r.publicationFormatId} / {r.submissionFileId}</li>)}</ul>
      {result.failed ? <p>{result.failed.outcome === 'not-sent' ? copy[18] : copy[19]}: {result.failed.file.fileName} · {result.failed.message}</p> : null}</div> : null}
    {uncertain ? <div role="alert"><p>{copy[13]}</p><button type="button" onClick={() => { setUncertain(false); setTarget(undefined); clear(); }}>{copy[14]}</button></div> : null}
    {error ? <p role="alert">{error}</p> : null}
  </section>;
}

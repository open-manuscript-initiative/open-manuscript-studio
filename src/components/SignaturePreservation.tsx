import { useEffect, useState } from 'react';
import { useTranslation } from '../i18n';
import { preservationCopy } from '../i18n/signaturePreservation';
import type { OmiPublicationSignature as Signature } from '../services/authorSignatureApi';
import { saveExportBlob } from '../services/exportFileDelivery';
import { decodeBase64Url } from '../services/publicationSignatureVerification';
import {
  ArchiveCadesMismatch, ArchiveFileError, exportArchiveUpdate, previewArchiveUpdate,
  signingReceipt, updateEvidence, verifyArchive, verifyQualified, renewalSchedule, type RenewalStatus,
  type PreservationOptions, type PreservationAction, type ArchiveReport, type Qualification,
} from '../services/signaturePreservation';

interface Props {
  signature: Signature;
  options?: PreservationOptions;
  owner: boolean;
  canCancel?: boolean;
  assertCurrent?: () => void;
  onUpdate: (previous: Signature, next: Signature) => void;
}

export function SignaturePreservation({ signature, options, owner, canCancel, assertCurrent, onUpdate }: Props) {
  const { locale } = useTranslation();
  const t = preservationCopy(locale);
  const [open, setOpen] = useState(false);
  const [schedule, setSchedule] = useState<RenewalStatus>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<'error' | 'wrongFile' | 'wrongCades' | 'archiveError'>();
  const [preview, setPreview] = useState<Awaited<ReturnType<typeof previewArchiveUpdate>>>();
  const [report, setReport] = useState<ArchiveReport>();
  const [signer, setSigner] = useState<Qualification>();
  const count = signature.archive?.length ?? 0;
  const cms = signature.qualifiedCades;
  const name = 'omi-' + signature.payload.stateDigest.value.slice(0, 16);

  useEffect(() => {
    setSchedule(undefined);
    if (!open || (!owner && !canCancel)) return;
    let current = true;
    void renewalSchedule(signature).then(value => {
      if (current) setSchedule(value);
    }).catch(() => { if (current) setError('error'); });
    return () => { current = false; };
  }, [open, owner, canCancel, signature]);

  const date = (value: string) => new Date(value).toLocaleString(locale);
  async function run(task: () => Promise<unknown>, failure: 'error' | 'archiveError' = 'error') {
    if (busy) return;
    setBusy(true);
    setError(undefined);
    setPreview(undefined);
    try { await task(); }
    catch (cause) {
      setError(cause instanceof ArchiveFileError ? 'wrongFile' :
        cause instanceof ArchiveCadesMismatch ? 'wrongCades' : failure);
    }
    finally { setBusy(false); }
  }
  function change(action: PreservationAction, file?: File) {
    if (file && !window.confirm(t.consent)) return;
    void run(async () => onUpdate(signature, await updateEvidence(signature, action, file)));
  }

  return <details onToggle={event => setOpen(event.currentTarget.open)}>
    <summary>{t.title} · {t.stamps} {count}{cms ? ' · CAdES' : ''}</summary>
    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'start', gap: '0.5rem', paddingBlock: '0.5rem' }}>
      {count > 0 && <>
        <small>{report ? t.checked + ' · ' + new Date(report.times[count - 1]).toLocaleString(locale) : t.unverified}</small>
        {report?.signerExpiresAt && <small>{t.expires} · {date(report.signerExpiresAt)}</small>}
        {report && cms && <small>{report.coversCades ? t.covered : t.uncovered}</small>}
        <button type="button" disabled={busy} onClick={() => void run(async () => {
          setReport(undefined);
          setReport(await verifyArchive(signature));
        })}>{t.check}</button>
      </>}
      {schedule && (owner || canCancel) && <>
        {schedule.newer && <strong role="status">{t.newer}</strong>}
        {schedule.lastRenewedAt && <small>{t.last} · {date(schedule.lastRenewedAt)}</small>}
        {schedule.enabled && <>
          <strong>{t.automatic}</strong>
          {!schedule.available && <small>{t.paused}</small>}
          {schedule.issue && <small role="alert">{t[schedule.issue]}</small>}
          {schedule.available && schedule.nextAt && <small>{t.next} · {date(schedule.nextAt)}</small>}
          {schedule.expiresAt && !report && <small>{t.expires} · {date(schedule.expiresAt)}</small>}
          <button type="button" disabled={busy} onClick={() => void run(async () =>
            setSchedule(await renewalSchedule(signature, 'disable')))}>{t.disable}</button>
        </>}
        {owner && schedule.available && !schedule.enabled && !schedule.newer && count < 24 &&
          <button type="button" disabled={busy} onClick={() => {
            if (window.confirm(t.optIn)) void run(async () => setSchedule(await renewalSchedule(signature, 'enable')));
          }}>{t.enable}</button>}
        {(schedule.enabled || schedule.available) &&
          <button type="button" disabled={busy} onClick={() => void run(async () =>
            setSchedule(await renewalSchedule(signature)))}>{t.refresh}</button>}
      </>}
      {owner && options?.renewal && <button type="button" disabled={busy || count >= 24 || schedule?.newer}
        onClick={() => change('renew')}>{t.renew}</button>}
      {owner && <button type="button" disabled={busy} onClick={() => change('load')}>{t.load}</button>}
      <fieldset style={{ display: 'grid', minWidth: 0, maxWidth: '100%', gap: '0.5rem', boxSizing: 'border-box' }}>
        <legend>{t.transfer}</legend>
        <small>{t.transferHint}</small>
        {count > 0 && <button type="button" disabled={busy} onClick={() => void run(async () => {
          setReport(undefined);
          const update = await exportArchiveUpdate(signature);
          setReport(update.report);
          await saveExportBlob(update.blob, update.name, assertCurrent);
        }, 'archiveError')}>{t.share}</button>}
        {count < 24 && <label style={{ maxWidth: '100%' }}>{t.receive}
          <input style={{ display: 'block', maxWidth: '100%' }} type="file" accept=".json,application/json" disabled={busy}
            onChange={event => {
              const file = event.target.files?.[0];
              event.target.value = '';
              if (file) void run(async () => setPreview(await previewArchiveUpdate(signature, file)), 'archiveError');
            }} />
        </label>}
        {preview?.previous === signature && <div>
          <p role="status"><strong>{t.preview}</strong><br />
            {t.stamps} {count} → {preview.report.times.length}<br />
            {t.checked} · {date(preview.report.times.at(-1)!)}<br />
            {cms && (preview.report.coversCades ? t.covered : t.uncovered)}
          </p>
          <p><small>{t.sender}</small></p>
          <button type="button" disabled={busy} onClick={() => void run(async () =>
            onUpdate(preview.previous, preview.next))}>{t.apply}</button>
          <button type="button" disabled={busy} onClick={() => setPreview(undefined)}>{t.cancel}</button>
        </div>}
      </fieldset>
      <small>{t.hint}</small>
      <button type="button" disabled={busy} onClick={() => void run(async () =>
        saveExportBlob(new Blob([await signingReceipt(signature)], { type: 'text/plain' }), name + '.txt'))}>{t.prepare}</button>
      {owner && options?.portal && !cms &&
        <a target="_blank" rel="noopener noreferrer" href={options.portal}>{t.portal} · {new URL(options.portal).hostname}</a>}
      {cms && <>
        {signer ? <small style={{ overflowWrap: 'anywhere' }}>{t.qualification} · <bdi>{signer.signedBy}</bdi>
          <br />SHA-256 · {signer.certificate}</small> : <small>{t.external}</small>}
        <button type="button" disabled={busy} onClick={() => void run(() =>
          saveExportBlob(new Blob([new Uint8Array(decodeBase64Url(cms))], { type: 'application/pkcs7-signature' }), name + '.p7s'))}>{t.export}</button>
        {options?.validation && <button type="button" disabled={busy} onClick={() => {
          if (!window.confirm(t.consent)) return;
          void run(async () => { setSigner(undefined); setSigner(await verifyQualified(signature)); });
        }}>{t.validate}</button>}
      </>}
      {owner && options?.validation && !cms &&
        <label>{t.upload}<input type="file" accept=".p7s,application/pkcs7-signature" disabled={busy || schedule?.newer}
          onChange={event => {
            const file = event.target.files?.[0];
            event.target.value = '';
            if (file) change('attach', file);
          }} /></label>}
      {!options?.validation && <small>{t.unavailable}</small>}
      {busy && <small role="status">{t.pending}</small>}
      {error && <small role="alert">{t[error]}</small>}
    </div>
  </details>;
}

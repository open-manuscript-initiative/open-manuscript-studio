import { useEffect, useId, useRef, useState } from 'react';
import { pressValidationCopy } from '../i18n/pressValidation';
import { subscribeNativeServerSelection } from '../platform/nativeServerSelection';
import { configureProcessor, subscribeRenderReuseInvalidation } from '../services/publicationProcessor';
import { requestPressValidationConnection, type PressValidationConnectionResult,
  type PressValidationConnectionStatus, type PressValidationStandard } from '../services/pressValidationConnection';
import { useAuthStore } from '../store/authStore';
import './PressValidationSettings.css';

const setupUrl = 'https://github.com/open-manuscript-initiative/open-manuscript-studio/blob/main/docs/print-production.md#ubuntu-2404-tools-only-installation-and-licensed-callas-bridge';
const standardName = (standard: PressValidationStandard) => standard === 'pdfx-4' ? 'PDF/X-4' : 'PDF/X-1a:2001';

export function PressValidationSettings({ locale, disabled = false, onState }: {
  locale: string;
  disabled?: boolean;
  onState?: (status: PressValidationConnectionStatus | undefined) => void;
}) {
  const c = pressValidationCopy(locale);
  const titleId = useId();
  const [result, setResult] = useState<PressValidationConnectionResult | null>(null);
  const [selectedStandard, setSelectedStandard] = useState<PressValidationStandard>('pdfx-4');
  const [busy, setBusy] = useState<'inspect' | 'test' | null>(null);
  const [message, setMessage] = useState<'' | 'failed' | 'changed' | 'cancelled'>('');
  const active = useRef<{ controller: AbortController; bound: boolean } | null>(null);
  const mounted = useRef(false);
  const stateListener = useRef(onState);
  stateListener.current = onState;

  useEffect(() => {
    mounted.current = true;
    const clear = (announce = true) => {
      active.current?.controller.abort();
      stateListener.current?.(undefined);
      if (mounted.current) {
        setResult(null);
        if (announce) setMessage('changed');
      }
    };
    const stopAccount = useAuthStore.subscribe((next, previous) => {
      if (next.session?.userId !== previous.session?.userId || next.session?.createdAt !== previous.session?.createdAt) clear();
    });
    const stopProcessor = subscribeRenderReuseInvalidation(() => {
      // Initial capture may initialize the workstation reuse scope or complete
      // explicit pairing. Only later changes invalidate an already bound check.
      if (active.current && !active.current.bound) {
        setResult(null); stateListener.current?.(undefined); return;
      }
      clear();
    });
    const stopServer = subscribeNativeServerSelection(clear);
    const pageHidden = () => clear();
    window.addEventListener('pagehide', pageHidden);
    return () => {
      mounted.current = false;
      clear(false);
      stopAccount(); stopProcessor(); stopServer();
      window.removeEventListener('pagehide', pageHidden);
    };
  }, []);
  useEffect(() => {
    if (disabled) active.current?.controller.abort();
  }, [disabled]);

  async function check(action: 'inspect' | 'test') {
    if (disabled || active.current) return;
    try { result?.processor.assertCurrent(); }
    catch { setResult(null); stateListener.current?.(undefined); setMessage('changed'); return; }
    if (action === 'test' && !result?.report.profiles.some(profile => profile.standard === selectedStandard && profile.sampleConfigured)) return;
    const operation = { controller: new AbortController(), bound: false };
    active.current = operation;
    setBusy(action); setMessage(''); setResult(null); stateListener.current?.(undefined);
    try {
      const request = action === 'inspect' ? { action } as const : { action, standard: selectedStandard } as const;
      const next = await requestPressValidationConnection(request, operation.controller.signal, () => { operation.bound = true; });
      operation.controller.signal.throwIfAborted();
      next.processor.assertCurrent();
      if (!mounted.current || active.current !== operation) return;
      setResult(next);
      setSelectedStandard(current => next.report.profiles.some(profile => profile.standard === current)
        ? current : next.report.profiles[0]?.standard ?? 'pdfx-4');
      stateListener.current?.(next.report.status);
    } catch {
      if (mounted.current && active.current === operation) {
        setResult(null); stateListener.current?.(undefined);
        setMessage(current => current === 'changed' || current === 'cancelled' ? current : operation.controller.signal.aborted ? 'cancelled' : 'failed');
      }
    } finally {
      if (active.current === operation) active.current = null;
      if (mounted.current) setBusy(null);
    }
  }
  const report = result?.report;
  const selectedProfile = report?.profiles.find(profile => profile.standard === selectedStandard);
  // Preserve the actual receipt, but never display another profile's specimen
  // result as the selected profile's result.
  const displayedStatus = report?.action === 'test' && report.standard !== selectedStandard
    ? 'available' : report?.status;
  const displayedSample = report?.sample?.standard === selectedStandard ? report.sample : undefined;
  const policies = { optional: c.policyOptional, required: c.policyRequired, invalid: c.policyInvalid };
  return <section className="press-validation-settings" data-testid="press-validation-settings" aria-labelledby={titleId} aria-busy={!!busy}>
    <h5 id={titleId}>{c.connectionTitle}</h5>
    <p>{c.setup}</p>
    <div className="press-validation-actions">
      <button type="button" className="studio-menu-secondary-action" disabled={disabled || !!busy}
        onClick={() => { setResult(null); setMessage(''); stateListener.current?.(undefined); configureProcessor(); }}>{c.chooseLocation}</button>
      <button type="button" className="studio-menu-primary-action" disabled={disabled || !!busy} onClick={() => void check('inspect')}>{c.inspect}</button>
      {busy && <button type="button" className="studio-menu-secondary-action" onClick={() => {
        setMessage('cancelled'); active.current?.controller.abort();
      }}>{c.cancel}</button>}
    </div>
    <p className="studio-settings-hint">{c.inspectScope}</p>
    <p role="status" aria-live="polite">{busy ? busy === 'inspect' ? c.inspecting : c.testing : displayedStatus ? c.statuses[displayedStatus] : c.notChecked}</p>
    {message && <p role={message === 'failed' ? 'alert' : 'status'}>{c[message]}</p>}
    {result && report && <dl className="press-validation-summary">
      <div><dt>{c.location}</dt><dd>{result.processor.kind === 'workstation' ? c.local : c.server}</dd></div>
      {report.engine && <div><dt>{c.engine}</dt><dd>{report.engine.name} · {report.engine.version}</dd></div>}
      <div><dt>{c.policy}</dt><dd>{policies[report.policy]}</dd></div>
      <div><dt>{c.checkedAt}</dt><dd><time dateTime={report.checkedAt}>{new Date(report.checkedAt).toLocaleString(locale)}</time></dd></div>
    </dl>}
    {report && !report.profiles.length && <p>{c.noProfiles}</p>}
    {!!report?.profiles.length && <>
      <label className="press-validation-profile"><span>{c.profile}</span>
        <select value={selectedStandard} disabled={disabled || !!busy} onChange={event => {
          const next = event.currentTarget.value as PressValidationStandard;
          setSelectedStandard(next);
          stateListener.current?.(report.action === 'test' && report.standard !== next ? 'available' : report.status);
        }}>
          {report.profiles.map(profile => <option key={profile.standard} value={profile.standard}>{standardName(profile.standard)}</option>)}
        </select>
      </label>
      <button type="button" className="studio-menu-secondary-action" disabled={disabled || !!busy || !selectedProfile?.sampleConfigured}
        onClick={() => void check('test')}>{c.test}</button>
      {!selectedProfile?.sampleConfigured && <p>{c.noSample}</p>}
      <p className="studio-settings-hint">{c.testScope}</p>
      <details className="press-validation-digests"><summary>{c.profileHash}</summary><code>{selectedProfile?.sha256}</code></details>
    </>}
    {displayedSample && <details className="press-validation-digests"><summary>{c.sampleHash}</summary><span>{standardName(displayedSample.standard)}</span><code>{displayedSample.sha256}</code></details>}
    <p>{c.publicationHelp}</p>
    <a href={setupUrl} target="_blank" rel="noopener noreferrer">{c.documentation}</a>
  </section>;
}

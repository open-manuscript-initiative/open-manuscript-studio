import { useEffect, useState } from 'react';
import { create } from 'zustand';
import { createPortal } from 'react-dom';
import { useStudioStore } from '../app/useStudioStore';
import { useTranslation } from '../i18n';
import { signatureSecurity } from '../i18n/signatureSecurity';
import { manuscriptSignatures } from '../services/signatureStorage';
import { requestJson, type OmiPublicationSignature } from '../services/authorSignatureApi';
import { inspectPublicationSignature, timestampDigest, type SignatureDirectory } from '../services/publicationSignatureVerification';
import type { OmiManuscript } from '../types/omi';

type Verdict = Awaited<ReturnType<typeof inspectPublicationSignature>>;
export const useSignatureReview = create<{
  generation: number; history?: OmiManuscript['revisionHistory']; evidence?: unknown[]; results: Map<string, Verdict>;
}>(() => ({ generation: 0, results: new Map() }));
export function refreshSignatures() {
  useSignatureReview.setState(s => ({ generation: s.generation + 1, results: new Map() }));
}

// Verify when an actual working document is installed, never when inspecting
// an archive preview. Imported issuers cannot choose the trust endpoint.
export function SignatureMonitor() {
  const open = useStudioStore(s => s.hasOpenDocument);
  const history = useStudioStore(s => s.manuscript.revisionHistory);
  const evidence = useStudioStore(s => s.manuscript.publicationSignatures);
  const review = useSignatureReview();
  const { generation } = review;
  const t = signatureSecurity(useTranslation().locale);
  const [dismissed, dismiss] = useState<Map<string, Verdict>>();
  useEffect(() => {
    const doc = useStudioStore.getState().manuscript;
    const signatures = manuscriptSignatures(doc);
    let stale = false;
    const controller = new AbortController();
    useSignatureReview.setState({ history, evidence, results: new Map() });
    async function run() {
      const directory = await requestJson<SignatureDirectory>('/api/v1/signatures/trust', {
        cache: 'no-store', signal: AbortSignal.any([controller.signal, AbortSignal.timeout(6000)]),
      }).catch(() => undefined);
      const results = new Map<string, Verdict>();
      for (const signature of signatures) {
        if (stale) return;
        const verdict = await inspectPublicationSignature(doc, signature, directory).catch(() => 'unsupported' as const);
        results.set(signature.signatureId, verdict);
        if (signatures.length > 1) await new Promise(resolve => { setTimeout(resolve, 0); });
      }
      if (!stale) useSignatureReview.setState({ results });
    }
    if (open && signatures.length) void run();
    return () => {
      stale = true;
      controller.abort();
      useSignatureReview.setState({ history: undefined, evidence: undefined, results: new Map() });
    };
  }, [open, history, evidence, generation]);
  if (!open || review.history !== history || review.evidence !== evidence || review.results === dismissed) return null;
  const warnings = new Set([...review.results.values()].filter(result => result !== 'trusted'));
  if (!warnings.size) return null;
  return createPortal(
    <aside role="status" style={{ position: 'fixed', insetInlineEnd: '1rem', bottom: '1rem', zIndex: 1100,
      maxWidth: 'min(28rem, calc(100vw - 2rem))', background: 'Canvas', color: 'CanvasText',
      border: '2px solid #b47700', borderRadius: '0.5rem', padding: '0.75rem' }}>
      <strong>{t.notice}</strong>
      {[...warnings].map(warning => <div key={warning}>{t[warning]}</div>)}
      <button type="button" onClick={() => dismiss(review.results)}>{t.dismiss}</button>
    </aside>, document.body);
}

export function TimestampCheck({ signature }: { signature: OmiPublicationSignature }) {
  const t = signatureSecurity(useTranslation().locale);
  const [message, show] = useState('');
  const [busy, wait] = useState(false);
  if (!signature.timestamp) return <small>{t.missing}</small>;
  async function check() {
    wait(true);
    try {
      const data = await requestJson<{ valid: boolean; time: string }>('/api/v1/signatures/timestamp/verify', {
        method: 'POST', body: JSON.stringify({ response: signature.timestamp?.response, digest: await timestampDigest(signature) }),
      });
      show(data.valid ? t.timeOk + ' · ' + new Date(data.time).toISOString() : t.timeError);
    } catch { show(t.timeError); }
    finally { wait(false); }
  }
  return <small>{message || t.stamped} <button type="button" disabled={busy} onClick={() => void check()}>{t.check}</button></small>;
}

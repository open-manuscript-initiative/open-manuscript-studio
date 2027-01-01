import { SignaturePreservation } from './SignaturePreservation';
import { preservationOptions, type PreservationOptions } from '../services/signaturePreservation';
import { refreshSignatures, TimestampCheck, useSignatureReview } from './SignatureMonitor';
import { manuscriptSignatures, readSignatures, recoverLegacySignatures } from '../services/signatureStorage';
import { captureDocumentScope } from '../services/documentScope';
import { calculateManuscriptStateDigestValue } from '../model/stateDigest';
import type { SignatureDirectory } from '../services/publicationSignatureVerification';
import { signatureSecurity } from '../i18n/signatureSecurity';
import { getCatalogSurface } from '../i18n/catalogSurface';
import { BadgeCheck, CheckCircle2, Fingerprint, KeyRound, ShieldCheck, TriangleAlert } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';

import { useStudioStore } from '../app/useStudioStore';
import { useTranslation } from '../i18n';
import {
  getAuthorSignatureStatus,
  requestJson,
  revokeSigningCredential,
  registerAuthorSigningCredential,
  signCurrentManuscriptRevision,
  type AuthorSignatureStatus,
  type OmiPublicationSignature,
} from '../services/authorSignatureApi';
import { startOrcidIdentityLink } from '../services/orcidLinkApi';

export function AuthorSignaturePanel() {
  const { locale } = useTranslation();
  const manuscript = useStudioStore((state) => state.manuscript);
  const [status, setStatus] = useState<AuthorSignatureStatus | null>(null);
  const t = signatureSecurity(locale);
  const pending = useStudioStore(s => !!s.pendingChangeSet);
  const review = useSignatureReview();
  const signatures = useMemo(() => manuscriptSignatures(manuscript), [manuscript]);
  const [password, setPassword] = useState('');
  const [choice, choose] = useState('');
  const selected = status?.credentials.find(c => c.credentialId === choice) ?? status?.credentials[0];
  const ready = !!status && password.length >= 14;
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [options, setOptions] = useState<PreservationOptions>();
  useEffect(() => {
    let current = true;
    void preservationOptions().then(result => { if (current) setOptions(result); }).catch(() => undefined);
    return () => { current = false; };
  }, []);

  const checkPanelScope = captureDocumentScope();
  function assertCurrent() {
    checkPanelScope();
    const { hasOpenDocument, manuscript: current } = useStudioStore.getState();
    if (!hasOpenDocument || current.id !== manuscript.id || current.revisionHistory !== manuscript.revisionHistory ||
        current.publicationSignatures !== manuscript.publicationSignatures)
      throw Error('Document changed.');
    return current;
  }

  function applyEvidence(previous: OmiPublicationSignature, next: OmiPublicationSignature) {
    const current = assertCurrent();
    if (!signatures.includes(previous)) throw Error('Signature changed.');
    const updated = signatures.map(s => s === previous ? next : s);
    useStudioStore.setState({ manuscript: { ...current, publicationSignatures: readSignatures(updated, current.id) } });
    setMessage(t.save);
  }

  const copy = getCatalogSurface(locale, 'interface', 'authorSignaturePanelCopy') ?? (locale === 'hu'
    ? {
        title: 'Szerzői kriptográfiai aláírás',
        description: 'A kézirat aktuális, változtathatatlan revízióját WebAuthn/passkey kulccsal írhatja alá. Az identitást a Studio ORCID-on keresztül ellenőrzi.',
        identity: 'Hitelesített identitás',
        noIdentity: 'Nincs hitelesített ORCID-identitás ehhez a munkamenethez.',
        verifyOrcid: 'Hitelesítés ORCID-dal',
        verifyHint: 'Először kapcsolja és hitelesítse ORCID iD-jét. A hitelesítés után ezen a képernyőn folytathatja az aláírókulcs regisztrálását.',
        credential: 'Aláírókulcs regisztrálása',
        sign: 'Aktuális revízió aláírása',
        noCredential: 'Az aláírás előtt regisztráljon egy eszközhöz/passkeyhez kötött aláírókulcsot.',
        signed: 'A revízió kriptográfiai aláírása elkészült.',
        registered: 'Az aláírókulcs regisztrálva.',
        current: 'aktuális revízió',
        historical: 'korábbi revízió',
        signatures: 'Aláírások',
        none: 'Ehhez a kézirathoz még nincs tárolt aláírás.',
      }
    : locale === 'de'
      ? {
          title: 'Kryptografische Autorensignatur',
          description: 'Signieren Sie die aktuelle unveränderliche Manuskriptrevision mit einem WebAuthn-/Passkey-Schlüssel. Studio verifiziert die Identität über ORCID.',
          identity: 'Verifizierte Identität',
          noIdentity: 'Für diese Sitzung ist keine verifizierte ORCID-Identität verfügbar.',
          verifyOrcid: 'Mit ORCID verifizieren',
          verifyHint: 'Verknüpfen und verifizieren Sie zuerst Ihre ORCID iD. Danach können Sie auf diesem Bildschirm mit der Registrierung des Signaturschlüssels fortfahren.',
          credential: 'Signaturschlüssel registrieren',
          sign: 'Aktuelle Revision signieren',
          noCredential: 'Registrieren Sie vor dem Signieren einen geräte-/passkeygebundenen Signaturschlüssel.',
          signed: 'Die Revision wurde kryptografisch signiert.',
          registered: 'Der Signaturschlüssel wurde registriert.',
          current: 'aktuelle Revision',
          historical: 'frühere Revision',
          signatures: 'Signaturen',
          none: 'Für dieses Manuskript ist noch keine Signatur gespeichert.',
        }
      : {
          title: 'Cryptographic author signature',
          description: 'Sign the current immutable manuscript revision with a WebAuthn/passkey key. Studio verifies the signer identity through ORCID.',
          identity: 'Verified identity',
          noIdentity: 'No verified ORCID identity is available for this session.',
          verifyOrcid: 'Verify with ORCID',
          verifyHint: 'Link and verify your ORCID iD first. After verification you can continue registering a signing key on this screen.',
          credential: 'Register signing key',
          sign: 'Sign current revision',
          noCredential: 'Register a device/passkey-bound signing key before signing.',
          signed: 'The revision was cryptographically signed.',
          registered: 'The signing key was registered.',
          current: 'current revision',
          historical: 'older revision',
          signatures: 'Signatures',
          none: 'No signature is stored for this manuscript yet.',
        });

  useEffect(() => {
    setPassword('');
    void refreshStatus();
  }, [manuscript.id]);

  useEffect(() => {
    const refreshWhenActive = () => {
      if (document.visibilityState === 'visible') {
        window.setTimeout(() => void refreshStatus(), 500);
      }
    };
    window.addEventListener('focus', refreshWhenActive);
    document.addEventListener('visibilitychange', refreshWhenActive);
    return () => {
      window.removeEventListener('focus', refreshWhenActive);
      document.removeEventListener('visibilitychange', refreshWhenActive);
    };
  }, []);

  const currentSignatures = useMemo(
    () => signatures.filter((signature) => signature.payload.revisionId === manuscript.headRevisionId),
    [signatures, manuscript.headRevisionId],
  );

  async function refreshStatus(): Promise<void> {
    try {
      setStatus(await getAuthorSignatureStatus());
    } catch {
      setStatus(null);
    }
  }

  async function verifyWithOrcid(): Promise<void> {
    setBusy(true);
    setMessage('');
    try {
      await startOrcidIdentityLink();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : String(error));
    } finally {
      setPassword('');
      setBusy(false);
    }
  }

  async function revoke() {
    if (!selected || !window.confirm(t.confirm)) return;
    setBusy(true);
    try {
      await revokeSigningCredential(selected.credentialId);
      choose('');
      setMessage(t.revoked);
      await refreshStatus();
      refreshSignatures();
    } catch (error) { setMessage(String(error)); }
    finally { setPassword(''); setBusy(false); }
  }

  async function registerCredential(replace = false): Promise<void> {
    if (replace && (!selected || !window.confirm(t.replace))) return;
    setBusy(true);
    setMessage('');
    try {
      choose(await registerAuthorSigningCredential(password, replace ? selected?.credentialId : undefined));
      await refreshStatus();
      setMessage(copy.registered);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : String(error));
    } finally {
      setPassword('');
      setBusy(false);
    }
  }

  async function recover() {
    if (!status || !window.confirm(t.recoverConfirm)) return;
    const checkAccount = captureDocumentScope();
    setBusy(true);
    setMessage('');
    try {
      const identity = (await getAuthorSignatureStatus()).identity;
      const directory = await requestJson<SignatureDirectory>('/api/v1/signatures/trust', { cache: 'no-store' });
      checkAccount();
      assertCurrent();
      const recovered = await recoverLegacySignatures(manuscript, identity, directory);
      checkAccount();
      const current = assertCurrent();
      if (!recovered.length) { setMessage(t.recoverNone); return; }
      useStudioStore.setState({ manuscript: { ...current,
        publicationSignatures: readSignatures([...manuscriptSignatures(current), ...recovered], current.id) } });
      setMessage(t.save);
    } catch { setMessage(t.recoverFailed); }
    finally { setBusy(false); }
  }

  async function sign(): Promise<void> {
    if (!status || !selected || pending) return;
    const checkAccount = captureDocumentScope();
    setBusy(true);
    setMessage('');
    try {
      const signature = await signCurrentManuscriptRevision(manuscript, status, selected.credentialId, password);
      checkAccount();
      const { hasOpenDocument, manuscript: current } = useStudioStore.getState();
      const revision = current.revisionHistory.revisions.find(r => r.id === signature.payload.revisionId);
      if (!hasOpenDocument || current.id !== manuscript.id || !revision ||
          calculateManuscriptStateDigestValue(revision.snapshot.state) !== signature.payload.stateDigest.value)
        throw Error('Document changed.');
      const merged = new Map([...manuscriptSignatures(current), signature].map(s => [s.signatureId, s]));
      useStudioStore.setState({ manuscript: { ...current, publicationSignatures: readSignatures([...merged.values()], current.id) } });
      setMessage(copy.signed + ' ' + t.save);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : String(error));
    } finally {
      setPassword('');
      setBusy(false);
    }
  }

  return (
    <section className="publication-profile-selector" aria-labelledby="author-signatures-title">
      <div className="publication-profile-section-heading">
        <div>
          <h4 id="author-signatures-title">{copy.title}</h4>
          <p>{copy.description}</p>
        </div>
        <ShieldCheck size={22} aria-hidden="true" />
      </div>

      <div className="studio-tool-card">
        <div>
          <strong>{copy.identity}</strong>
          {status ? (
            <p><CheckCircle2 size={15} aria-hidden="true" /> {status.identity.displayName} · ORCID {status.identity.orcid}</p>
          ) : (
            <>
              <p><TriangleAlert size={15} aria-hidden="true" /> {copy.noIdentity}</p>
              <small>{copy.verifyHint}</small>
            </>
          )}
          {status && <>
            <label>{t.password} <input type="password" autoComplete="off" maxLength={512} value={password}
              onChange={event => setPassword(event.target.value)} disabled={busy} /></label>
            <p><small>{t.hint}</small></p>
            {selected && <label>{t.select} <select disabled={busy} value={selected.credentialId}
              onChange={event => choose(event.target.value)}>
              {status.credentials.map(c => <option key={c.credentialId} value={c.credentialId}>
                {c.hybrid ? t.hybrid : t.legacy} · {c.credentialId.slice(0, 12)} {c.retired ? t.retired : ''}
              </option>)}
            </select></label>}
            {pending && <p>{t.unavailable}</p>}
            {!status.timestampRequired && <p>{t.missing}</p>}
          </>}
          {status && status.credentials.length === 0 ? <small>{copy.noCredential}</small> : null}
        </div>
        <div className="studio-tool-actions">
          {!status ? (
            <button type="button" className="studio-menu-secondary-action" disabled={busy} onClick={() => void verifyWithOrcid()}>
              <BadgeCheck size={16} aria-hidden="true" />{copy.verifyOrcid}
            </button>
          ) : null}
          <button type="button" className="studio-menu-secondary-action" disabled={busy || !ready} onClick={() => void registerCredential()}>
            <KeyRound size={16} aria-hidden="true" />{copy.credential}
          </button>
          {selected && <>
            <button type="button" className="studio-menu-secondary-action" disabled={busy || !ready || selected.retired}
              onClick={() => void registerCredential(true)}>{t.rotate}</button>
            <button type="button" className="studio-menu-secondary-action" disabled={busy} onClick={() => void revoke()}>{t.revoke}</button>
          </>}
          <button type="button" className="studio-menu-primary-action" disabled={busy || !ready || !selected?.hybrid || selected.retired || pending} onClick={() => void sign()}>
            <Fingerprint size={16} aria-hidden="true" />{copy.sign}
          </button>
        </div>
      </div>

      {message ? <div className="publication-profile-status" role="status">{message}</div> : null}

      <div className="publication-profile-section-heading">
        <div><h5>{copy.signatures}</h5><p>{currentSignatures.length} / {signatures.length} · {copy.current}</p></div>
      </div>
      {status && <button type="button" disabled={busy} onClick={() => void recover()}>{t.recover}</button>}
      {signatures.length > 0 && <button type="button" onClick={refreshSignatures}>{t.refresh}</button>}
      {signatures.length === 0 ? <p className="publication-profile-no-issues">{copy.none}</p> : (
        <ul className="publication-profile-issue-list">
          {[...signatures].reverse().map((signature) => {
            const verdict = review.history === manuscript.revisionHistory && review.evidence === manuscript.publicationSignatures
              ? review.results.get(signature.signatureId) : undefined;
            const key = signature.credential?.issuerAttestation?.issuerKey;
            const current = signature.payload.revisionId === manuscript.headRevisionId;
            return (
              <li className="publication-profile-issue publication-profile-issue--info" key={signature.signatureId}>
                {verdict === 'trusted' ? <ShieldCheck size={15} aria-hidden="true" /> : <TriangleAlert size={15} aria-hidden="true" />}
                <div style={{ minWidth: 0 }}>
                  <strong>{signature.payload.signer.displayName}</strong> · ORCID {signature.payload.signer.orcid} · {new Date(signature.payload.signedAt).toLocaleString(locale)} · {current ? copy.current : copy.historical}
                  <br /><strong role="status">{t[verdict ?? 'checking']}</strong> · {signature.version === '0.3.0' ? t.hybrid : t.legacy}
                  <br /><code>{signature.payload.revisionId}</code>
                  {typeof key?.issuer === 'string' && typeof key?.fingerprint === 'string' &&
                    <small style={{ display: 'block', overflowWrap: 'anywhere' }}>{key.issuer} · {key.fingerprint}</small>}
                  {verdict && ['trusted', 'unknown', 'revoked'].includes(verdict) &&
                    <TimestampCheck key={signature.signatureId + signature.evidence.challenge + signature.timestamp?.response + review.generation} signature={signature} />}
                  {signature.version === '0.3.0' && verdict && ['trusted', 'unknown', 'revoked'].includes(verdict) &&
                    <SignaturePreservation signature={signature} options={options} onUpdate={applyEvidence} assertCurrent={assertCurrent}
                      canCancel={verdict === 'revoked' && status?.identity.issuer === signature.payload.signer.issuer &&
                        status?.identity.subject === signature.payload.signer.subject}
                      owner={verdict === 'trusted' && status?.identity.issuer === signature.payload.signer.issuer &&
                        status?.identity.subject === signature.payload.signer.subject} />}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

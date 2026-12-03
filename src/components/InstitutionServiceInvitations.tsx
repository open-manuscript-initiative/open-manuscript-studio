import { useEffect, useState, type FormEvent } from 'react';
import { createServiceInvitation, getCentralServiceInvitations, getOwnServiceInvitations, respondToServiceInvitation, revokeServiceInvitation, type CentralInstitution, type CentralServiceInvitation, type OwnServiceInvitation } from '../services/centralAdminApi';
import { getInstitutionInvitationCopy } from '../i18n/institutionInvitationTranslations';

export function CentralServiceInvitations({ institution, locale }: { institution: CentralInstitution; locale: string }) {
  const copy = getInstitutionInvitationCopy(locale);
  const [email, setEmail] = useState('');
  const [items, setItems] = useState<CentralServiceInvitation[] | null>(null);
  const [after, setAfter] = useState<string | undefined>();
  const [next, setNext] = useState<string | null>(null);
  const [revision, setRevision] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const [saved, setSaved] = useState(false);
  useEffect(() => {
    let current = true;
    void getCentralServiceInvitations(institution.id, after).then(data => {
      if (current) { setItems(data.invitations); setNext(data.nextCursor); }
    }).catch(() => { if (current) { setError(true); setItems([]); } });
    return () => { current = false; };
  }, [institution.id, after, revision]);
  function reload(cursor?: string) { setItems(null); setNext(null); setAfter(cursor); setRevision(value => value + 1); }
  async function send(event: FormEvent) {
    event.preventDefault();
    if (busy || institution.status !== 'ACTIVE' || !window.confirm(copy.confirmInvite + '\n' + institution.name + '\n' + email.trim())) return;
    setBusy(true); setError(false); setSaved(false);
    try { await createServiceInvitation(institution.id, email.trim()); setEmail(''); setSaved(true); }
    catch { setError(true); } finally { reload(); setBusy(false); }
  }
  async function revoke(item: CentralServiceInvitation) {
    if (busy || !window.confirm(copy.confirmRevoke + '\n' + institution.name + '\n' + item.email)) return;
    setBusy(true); setError(false); setSaved(false);
    try { await revokeServiceInvitation(institution.id, item.id); setSaved(true); }
    catch { setError(true); } finally { reload(after); setBusy(false); }
  }
  return <section aria-label={copy.adminTitle}>
    <h4>{copy.adminTitle}</h4><p>{copy.adminHint}</p>
    <form className="account-institution-form" onSubmit={event => void send(event)}>
      <label>{copy.email}<input type="email" required maxLength={320} disabled={busy} value={email} onChange={event => setEmail(event.target.value)} /></label>
      <button type="submit" className="account-primary" disabled={busy || institution.status !== 'ACTIVE' || !email.trim()}>{copy.invite}</button>
    </form>
    <button type="button" className="account-identity-action" disabled={busy} onClick={() => { setError(false); setSaved(false); reload(); }}>{copy.refresh}</button>
    {!items ? <p role="status">{copy.loading}</p> : items.length === 0 && !error ? <p>{copy.empty}</p> : items.map(item => <article className="account-institution-card" key={item.id}>
      <div className="account-institution-copy"><strong>{item.fullName}</strong><small>{item.email}</small><small>{copy.expires}: {new Date(item.expiresAt).toLocaleString(locale)}</small></div>
      <button type="button" className="account-identity-action" disabled={busy} onClick={() => void revoke(item)}>{copy.revoke}</button>
    </article>)}
    {after ? <button type="button" className="account-identity-action" disabled={busy} onClick={() => reload()}>{copy.first}</button> : null}
    {next ? <button type="button" className="account-identity-action" disabled={busy} onClick={() => reload(next)}>{copy.next}</button> : null}
    {error ? <p role="alert">{copy.error}</p> : null}{saved ? <p role="status">{copy.saved}</p> : null}
  </section>;
}

export function OwnServiceInvitations({ locale, onAccepted }: { locale: string; onAccepted: () => void }) {
  const copy = getInstitutionInvitationCopy(locale);
  const [items, setItems] = useState<OwnServiceInvitation[] | null>(null);
  const [after, setAfter] = useState<string | undefined>();
  const [next, setNext] = useState<string | null>(null);
  const [revision, setRevision] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const [saved, setSaved] = useState(false);
  useEffect(() => {
    let current = true;
    void getOwnServiceInvitations(after).then(data => {
      if (current) { setItems(data.invitations); setNext(data.nextCursor); }
    }).catch(() => { if (current) { setError(true); setItems([]); } });
    return () => { current = false; };
  }, [after, revision]);
  function reload(cursor?: string) { setItems(null); setNext(null); setAfter(cursor); setRevision(value => value + 1); }
  async function respond(item: OwnServiceInvitation, decision: 'accept' | 'decline') {
    if (busy || !window.confirm((decision === 'accept' ? copy.confirmAccept : copy.confirmDecline) + '\n' + item.institutionName)) return;
    setBusy(true); setError(false); setSaved(false);
    try { await respondToServiceInvitation(item.id, decision); setSaved(true); if (decision === 'accept') onAccepted(); }
    catch { setError(true); } finally { reload(); setBusy(false); }
  }
  return <section aria-label={copy.ownTitle}>
    <h3>{copy.ownTitle}</h3><p>{copy.ownHint}</p>
    <button type="button" className="account-identity-action" disabled={busy} onClick={() => { setError(false); setSaved(false); reload(); }}>{copy.refresh}</button>
    {!items ? <p role="status">{copy.loading}</p> : items.length === 0 && !error ? <p>{copy.empty}</p> : items.map(item => <article className="account-institution-card" key={item.id}>
      <div className="account-institution-copy"><strong>{item.institutionName}</strong><small>{copy.expires}: {new Date(item.expiresAt).toLocaleString(locale)}</small></div>
      <button type="button" className="account-identity-action" disabled={busy} onClick={() => void respond(item, 'accept')}>{copy.accept}</button>
      <button type="button" className="account-identity-action" disabled={busy} onClick={() => void respond(item, 'decline')}>{copy.decline}</button>
    </article>)}
    {after ? <button type="button" className="account-identity-action" disabled={busy} onClick={() => reload()}>{copy.first}</button> : null}
    {next ? <button type="button" className="account-identity-action" disabled={busy} onClick={() => reload(next)}>{copy.next}</button> : null}
    {error ? <p role="alert">{copy.error}</p> : null}{saved ? <p role="status">{copy.saved}</p> : null}
  </section>;
}

import { useEffect, useState, type FormEvent } from 'react';
import { getInstitutionSubscription, getInstitutionServiceMembers, saveInstitutionSubscription, setInstitutionServiceGrant, subscriptionPlans, subscriptionStates, type CentralInstitution, type ServiceMember, type SubscriptionInput, type SubscriptionPlan, type SubscriptionState, type InstitutionTrialInfo, startInstitutionTrial } from '../services/centralAdminApi';
import { getCentralSubscriptionCopy } from '../i18n/centralSubscriptionTranslations';
import { CentralServiceInvitations } from './InstitutionServiceInvitations';
import { CentralInstitutionUsage } from './CentralInstitutionUsage';
import { CentralInstitutionBilling } from './CentralInstitutionBilling';
import { CentralRenewalPanel } from './InstitutionRenewalPanel';

const blank = (): SubscriptionInput => ({ planCode: 'journal', status: 'active', startsAt: '', endsAt: '' });
function dateInput(value: string) { return value ? new Date(value).toISOString().slice(0, 23).replace(/\.000$/, '') : ''; }
function toIso(value: string) { return new Date(value + 'Z').toISOString(); }

export function CentralSubscriptionSettings({ institution, locale }: { institution: CentralInstitution; locale: string }) {
  const copy = getCentralSubscriptionCopy(locale);
  const [form, setForm] = useState<SubscriptionInput>(blank);
  const [loaded, setLoaded] = useState(false);
  const [stored, setStored] = useState<SubscriptionInput | null>(null);
  const [trial, setTrial] = useState<InstitutionTrialInfo | null>(null);
  const [queryInput, setQueryInput] = useState('');
  const [query, setQuery] = useState('');
  const [cursor, setCursor] = useState<string | undefined>();
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [members, setMembers] = useState<ServiceMember[]>([]);
  const [membersLoaded, setMembersLoaded] = useState(false);
  const [membersRevision, setMembersRevision] = useState(0);
  const [planRevision, setPlanRevision] = useState(0);
  const [busy, setBusy] = useState(false);
  const [planError, setPlanError] = useState(false);
  const [memberError, setMemberError] = useState(false);
  const [actionError, setActionError] = useState(false);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    let current = true;
    void getInstitutionSubscription(institution.id).then(result => {
      if (!current) return;
      const value = result.subscription;
      setTrial(result.trial ?? null);
      setStored(value);
      setForm(value ? { planCode: value.planCode, status: value.status, startsAt: dateInput(value.startsAt), endsAt: dateInput(value.endsAt) } : blank());
      setLoaded(true);
    }).catch(() => { if (current) setPlanError(true); });
    return () => { current = false; };
  }, [institution.id, planRevision]);

  useEffect(() => {
    let current = true;
    void getInstitutionServiceMembers(institution.id, query, cursor).then(value => {
      if (current) { setMembers(value.members); setNextCursor(value.nextCursor); setMembersLoaded(true); }
    }).catch(() => { if (current) setMemberError(true); });
    return () => { current = false; };
  }, [institution.id, query, cursor, membersRevision]);

  function reloadMembers() {
    setMembersLoaded(false); setMemberError(false); setMembers([]); setNextCursor(null);
    setMembersRevision(value => value + 1);
  }
  function search(event: FormEvent) {
    event.preventDefault();
    setCursor(undefined); setQuery(queryInput.trim()); reloadMembers();
  }
  function reloadPlan() {
    setLoaded(false); setPlanError(false); setPlanRevision(value => value + 1); setSaved(false);
  }
  async function save(event: FormEvent) {
    event.preventDefault();
    if (!loaded || busy || form.status === 'trial') return;
    setActionError(false); setSaved(false);
    let input: SubscriptionInput;
    try {
      input = { ...form, startsAt: toIso(form.startsAt), endsAt: toIso(form.endsAt) };
      if (Date.parse(input.startsAt) >= Date.parse(input.endsAt)) throw new Error('invalid range');
    } catch { setActionError(true); return; }
    if (!window.confirm(copy.confirmPlan + '\n' + institution.name + '\n' + copy.plans[input.planCode] + ' · ' + copy.states[input.status] + '\n' + input.startsAt + ' — ' + input.endsAt)) return;
    setBusy(true);
    try {
      const result = await saveInstitutionSubscription(institution.id, input);
      setStored(result); setTrial(previous => previous ? { ...previous, available: false } : null); setForm({ planCode: result.planCode, status: result.status, startsAt: dateInput(result.startsAt), endsAt: dateInput(result.endsAt) }); setSaved(true); reloadMembers();
    } catch { setActionError(true); } finally { setBusy(false); }
  }
  async function startTrial() {
    if (busy || !loaded || !trial?.available || institution.status !== 'ACTIVE') return;
    if (!window.confirm(copy.confirmTrial + '\n' + institution.name + '\n' + copy.plans[form.planCode] + ' · ' + trial.durationDays + ' ' + copy.days)) return;
    setBusy(true); setActionError(false); setSaved(false);
    try { await startInstitutionTrial(institution.id, form.planCode); reloadPlan(); reloadMembers(); setSaved(true); }
    catch { setActionError(true); reloadPlan(); } finally { setBusy(false); }
  }
  async function changeGrant(member: ServiceMember) {
    if (busy || !membersLoaded) return;
    const enabled = !member.enabled;
    if (enabled && (!member.accountActive || institution.status !== 'ACTIVE')) return;
    if (!window.confirm((enabled ? copy.confirmGrant : copy.confirmRevoke) + '\n' + institution.name + '\n' + member.fullName + ' · ' + member.email)) return;
    setBusy(true); setActionError(false); setSaved(false);
    try {
      await setInstitutionServiceGrant(institution.id, member.membershipId, enabled);
      setSaved(true);
    } catch { setActionError(true); } finally { reloadMembers(); setBusy(false); }
  }
  const validRange = Boolean(form.startsAt && form.endsAt && Date.parse(form.startsAt + 'Z') < Date.parse(form.endsAt + 'Z'));
  return <section aria-label={copy.title} className="account-institutional-settings">
    <h4>{copy.title}</h4>
    <p>{copy.pilot}</p>
    <p>{copy.free}</p>
    {planError ? <p role="alert">{copy.loadError}</p> : !loaded ? <p role="status">{copy.loading}</p> : <>
      <p>{stored ? copy.states[stored.status] + ' · ' + copy.plans[stored.planCode] : copy.noSubscription}</p>
      {stored ? <p><small>{stored.startsAt} — {stored.endsAt}</small></p> : null}
      <form className="account-institution-form" onSubmit={event => void save(event)}>
        <label>{copy.plan}<select aria-label={copy.plan} disabled={busy} value={form.planCode} onChange={event => setForm({ ...form, planCode: event.target.value as SubscriptionPlan })}>{subscriptionPlans.map(plan => <option key={plan} value={plan}>{copy.plans[plan]}</option>)}</select></label>
        <label>{copy.status}<select aria-label={copy.status} disabled={busy} value={form.status} onChange={event => setForm({ ...form, status: event.target.value as SubscriptionState })}>{subscriptionStates.filter(status => status !== 'trial' || form.status === 'trial').map(status => <option key={status} value={status} disabled={status === 'trial'}>{copy.states[status]}</option>)}</select></label>
        <label>{copy.start}<input required type="datetime-local" step="0.001" disabled={busy} value={form.startsAt} onChange={event => setForm({ ...form, startsAt: event.target.value })} /></label>
        <label>{copy.end}<input required type="datetime-local" step="0.001" disabled={busy} value={form.endsAt} onChange={event => setForm({ ...form, endsAt: event.target.value })} /></label>
        <small>{copy.dateHint}</small>
        <button className="account-primary" type="submit" disabled={busy || !validRange || form.status === 'trial'}>{copy.save}</button>
      </form>
      {trial ? <section aria-label={copy.trialTitle}>
        <h4>{copy.trialTitle}</h4><p>{copy.trialHint} ({trial.durationDays} {copy.days})</p>
        {trial.startedAt ? <p>{copy.trialUsed}: {trial.startedAt} — {trial.endsAt}</p> : null}
        <button type="button" className="account-identity-action" disabled={busy || !trial.available || institution.status !== 'ACTIVE'} onClick={() => void startTrial()}>{copy.startTrial}</button>
      </section> : null}
    </>}
    <button className="account-identity-action" type="button" disabled={busy} onClick={reloadPlan}>{copy.refreshPlan}</button>
    <CentralRenewalPanel institution={institution} locale={locale} />
    <CentralInstitutionBilling institution={institution} locale={locale} />
    <CentralInstitutionUsage institution={institution} locale={locale} />
    <CentralServiceInvitations institution={institution} locale={locale} />
    <h4>{copy.members}</h4>
    <p>{copy.verify}</p>
    <form className="account-institution-form" onSubmit={search}>
      <label>{copy.search}<input maxLength={200} disabled={busy} value={queryInput} onChange={event => setQueryInput(event.target.value)} /></label>
      <button className="account-identity-action" type="submit" disabled={busy}>{copy.find}</button>
      <button className="account-identity-action" type="button" disabled={busy} onClick={reloadMembers}>{copy.refreshMembers}</button>
    </form>
    {memberError ? <p role="alert">{copy.loadError}</p> : !membersLoaded ? <p role="status">{copy.loading}</p> : members.length === 0 ? <p>{copy.empty}</p> : <div className="account-institution-list">
      {members.map(member => <article className="account-institution-card" key={member.membershipId}>
        <div className="account-institution-copy"><strong>{member.fullName}</strong><small>{member.email}</small><small>{member.enabled ? copy.granted : copy.notGranted} · {member.eligible ? copy.eligible : copy.notEligible}</small>{!member.accountActive ? <small>{copy.inactiveAccount}</small> : null}</div>
        <button type="button" className="account-identity-action" disabled={busy || (!member.enabled && (!member.accountActive || institution.status !== 'ACTIVE'))} onClick={() => void changeGrant(member)}>{member.enabled ? copy.revoke : copy.grant}</button>
      </article>)}
    </div>}
    <div>
      {cursor ? <button className="account-identity-action" disabled={busy} type="button" onClick={() => { setCursor(undefined); reloadMembers(); }}>{copy.first}</button> : null}
      {nextCursor ? <button className="account-identity-action" disabled={busy} type="button" onClick={() => { setCursor(nextCursor); reloadMembers(); }}>{copy.next}</button> : null}
    </div>
    {actionError ? <p role="alert">{copy.writeError}</p> : null}
    {saved ? <p role="status">{copy.saved}</p> : null}
  </section>;
}

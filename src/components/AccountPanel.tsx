import { TranslationLanguagePairsField } from './TranslationLanguagePairsField';
import type { TranslationLanguagePair } from '../model/user';
import { AccountPrivacySection } from './AccountPrivacySection';
import { FormEvent, useEffect, useMemo, useState } from 'react';
import {
  BadgeCheck,
  Building2,
  Save,
  ShieldCheck,
  UserRound,
} from 'lucide-react';

import { getSystemTimeZone, getTimeZoneOptions } from '../account/timeZones';
import { getCountryOptions } from '../model/countryCodes';
import { useTranslation } from '../i18n';
import { getAccountPanelCopy } from '../i18n/accountPanelTranslations';
import { getWorkflowRoleCopy } from '../i18n/workflowRoleTranslations';
import { normalizeWorkflowRole, workflowRoles, type WorkflowRole } from '../model/workflowRole';
import { getCentralAdminContext, type CentralAdminRole } from '../services/centralAdminApi';
import { getCurrentUser, useAuthStore } from '../store/authStore';
import { AccountDeletionSection } from './AccountDeletionSection';
import { CentralAdministrationSettings } from './CentralAdministrationSettings';
import { InstitutionalProfilesSettings } from './InstitutionalProfilesSettings';
import { SubscriptionAccessPanel } from './SubscriptionAccessPanel';
import { LinkedIdentitiesSettings } from './LinkedIdentitiesSettings';
import { PersonalEmailsSettings } from './PersonalEmailsSettings';
import { PersonalPublishingCredentialsSettings } from './PersonalPublishingCredentialsSettings';
import { PasskeysSettings } from './PasskeysSettings';
import { ServerEndpointSettings } from './ServerEndpointSettings';
import { WebPublishingSettings } from './WebPublishingSettings';
import '../styles/account.css';

type AccountFormState = {
  translationLanguagePairs: TranslationLanguagePair[];
  workflowRole: WorkflowRole;
  fullName: string;
  orcid: string;
  bio: string;
  country: string;
  website: string;
  timeZone: string;
};

type ProfileView = 'personal' | 'institutional' | 'central';

export function AccountPanel() {
  const { locale } = useTranslation();
  const labels = getAccountPanelCopy(locale);
  const roleCopy = getWorkflowRoleCopy(locale);
  const user = useAuthStore(getCurrentUser);
  const update = useAuthStore((state) => state.updateCurrentUser);
  const loading = useAuthStore((state) => state.isLoading);
  const error = useAuthStore((state) => state.error);
  const [profileView, setProfileView] = useState<ProfileView>('personal');
  const [centralRole, setCentralRole] = useState<CentralAdminRole | null>(null);
  const [commercialAdminEnabled, setCommercialAdminEnabled] = useState(false);
  const [saved, setSaved] = useState(false);
  const [emailRevision, setEmailRevision] = useState(0);
  const [form, setForm] = useState<AccountFormState>({
    translationLanguagePairs: [],
    workflowRole: 'general',
    fullName: '',
    orcid: '',
    bio: '',
    country: '',
    website: '',
    timeZone: getSystemTimeZone(),
  });
  const timeZoneOptions = useMemo(
    () => getTimeZoneOptions(form.timeZone),
    [form.timeZone],
  );
  const countryOptions = useMemo(() => getCountryOptions(locale), [locale]);

  useEffect(() => {
    if (!user) return;
    setForm({
      translationLanguagePairs: user.preferences.translationLanguagePairs ?? [],
      workflowRole: normalizeWorkflowRole(user.preferences.workflowRole),
      fullName: user.profile.fullName ?? '',
      orcid: user.profile.orcid ?? '',
      bio: user.profile.bio ?? '',
      country: user.profile.country ?? '',
      website: user.profile.website ?? '',
      timeZone: user.preferences.timeZone || getSystemTimeZone(),
    });
    let current = true;
    setCommercialAdminEnabled(false);
    setCentralRole(null);
    void getCentralAdminContext()
      .then((context) => { if (current) { setCentralRole(context.centralAdmin ? context.role : null); setCommercialAdminEnabled(context.centralAdmin && context.role === 'OWNER' && context.commercialAdminEnabled === true); } })
      .catch(() => { if (current) { setCentralRole(null); setCommercialAdminEnabled(false); } });
    return () => { current = false; };
  }, [user]);

  if (!user) return null;

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setSaved(false);
    await update({
      workflowRole: form.workflowRole,
      translationLanguagePairs: form.translationLanguagePairs,
      fullName: form.fullName,
      orcid: form.orcid || undefined,
      bio: form.bio || undefined,
      country: form.country,
      website: form.website,
      timeZone: form.timeZone || undefined,
    });
    setSaved(true);
  };

  return (
    <section className="account-page">
      <header className="account-heading">
        <div className="account-avatar">
          <UserRound size={30} aria-hidden="true" />
        </div>
        <div>
          <h1>{labels.title}</h1>
          <p>{labels.subtitle}</p>
        </div>
      </header>

      <div className="account-profile-switch" role="tablist" aria-label={labels.title}>
        <button
          type="button"
          role="tab"
          aria-selected={profileView === 'personal'}
          className={profileView === 'personal' ? 'account-profile-tab account-profile-tab--active' : 'account-profile-tab'}
          onClick={() => setProfileView('personal')}
        >
          <UserRound size={17} aria-hidden="true" />
          {labels.personal}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={profileView === 'institutional'}
          className={profileView === 'institutional' ? 'account-profile-tab account-profile-tab--active' : 'account-profile-tab'}
          onClick={() => setProfileView('institutional')}
        >
          <Building2 size={17} aria-hidden="true" />
          {labels.institutional}
        </button>
        {centralRole ? (
          <button
            type="button"
            role="tab"
            aria-selected={profileView === 'central'}
            className={profileView === 'central' ? 'account-profile-tab account-profile-tab--active' : 'account-profile-tab'}
            onClick={() => setProfileView('central')}
          >
            <ShieldCheck size={17} aria-hidden="true" />
            {labels.central}
          </button>
        ) : null}
      </div>

      <div className="account-grid">
        <div className="account-profile-column">
          {profileView === 'personal' ? (
            <form
              className="account-card account-form"
              onSubmit={(event) => void submit(event)}
            >
              <div className="account-section-heading account-section-heading--form">
                <div>
                  <h2>{labels.personal}</h2>
                  <p>{labels.personalDescription}</p>
                </div>
              </div>

              <label>
                {labels.name}
                <input
                  value={form.fullName}
                  onChange={(event) => setForm({ ...form, fullName: event.target.value })}
                  required
                />
              </label>

              <label>
                {labels.orcid}
                <input
                  value={form.orcid}
                  onChange={(event) => setForm({ ...form, orcid: event.target.value })}
                  placeholder="0000-0000-0000-0000"
                />
              </label>

              <label>
                {labels.country}
                <select
                  value={form.country}
                  onChange={(event) => setForm({ ...form, country: event.target.value })}
                >
                  <option value="">{labels.notSpecified}</option>
                  {countryOptions.map((option) => (
                    <option value={option.code} key={option.code}>{option.label}</option>
                  ))}
                </select>
              </label>

              <label>
                {labels.website}
                <input
                  type="url"
                  dir="ltr"
                  value={form.website}
                  onChange={(event) => setForm({ ...form, website: event.target.value })}
                  placeholder="https://"
                />
              </label>

              <label>
                {labels.bio}
                <textarea
                  rows={4}
                  value={form.bio}
                  onChange={(event) => setForm({ ...form, bio: event.target.value })}
                />
              </label>

              <h2>{labels.preferences}</h2>
              <TranslationLanguagePairsField pairs={form.translationLanguagePairs} onChange={translationLanguagePairs => setForm({ ...form, translationLanguagePairs })} locale={locale} disabled={loading} />
              <label>
                {roleCopy.preference}
                <select
                  value={form.workflowRole}
                  onChange={(event) => setForm({ ...form, workflowRole: normalizeWorkflowRole(event.target.value) })}
                >
                  {workflowRoles.map((role) => <option key={role} value={role}>{roleCopy.roles[role]}</option>)}
                </select>
                <small className="account-field-hint">{roleCopy.hint}</small>
              </label>
              <label>
                {labels.timezone}
                <select
                  value={form.timeZone}
                  onChange={(event) => setForm({ ...form, timeZone: event.target.value })}
                >
                  {timeZoneOptions.map((option) => (
                    <option value={option.id} key={option.id}>{option.label}</option>
                  ))}
                </select>
                <small className="account-field-hint">{labels.timezoneHint}</small>
              </label>

              {error ? <div className="account-error" role="alert">{error}</div> : null}
              {saved ? <div className="account-success" role="status">{labels.saved}</div> : null}

              <button className="account-primary" type="submit" disabled={loading}>
                <Save size={17} aria-hidden="true" />
                {labels.save}
              </button>
              <PersonalEmailsSettings
                locale={locale}
                onChanged={() => setEmailRevision((value) => value + 1)}
              />
              <PersonalPublishingCredentialsSettings
                locale={locale}
                emailRevision={emailRevision}
              />
              <WebPublishingSettings providerId="wordpress" />
              <WebPublishingSettings providerId="web-publishing" />
            </form>
          ) : profileView === 'institutional' ? (
            <div className="account-card">
              <InstitutionalProfilesSettings locale={locale} />
              <SubscriptionAccessPanel locale={locale} />
            </div>
          ) : centralRole ? (
            <div className="account-card account-card--central-admin">
              <CentralAdministrationSettings locale={locale} role={centralRole} commercialAdminEnabled={commercialAdminEnabled} />
            </div>
          ) : null}
        </div>

        <aside className="account-card account-identity">
          <ServerEndpointSettings />
          <h2>{labels.identity}</h2>
          <div className="account-email">
            <strong>{user.email}</strong>
            <span>
              {user.emailVerified ? (
                <BadgeCheck size={17} aria-hidden="true" />
              ) : (
                <ShieldCheck size={17} aria-hidden="true" />
              )}
              {user.emailVerified ? labels.verified : labels.unverified}
            </span>
          </div>

          <LinkedIdentitiesSettings locale={locale} email={user.email} />

          <PasskeysSettings />

          <AccountPrivacySection />
          <AccountDeletionSection email={user.email} />
        </aside>
      </div>
    </section>
  );
}

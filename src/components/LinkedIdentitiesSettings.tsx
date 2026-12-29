import { BadgeCheck, KeyRound, Link2, RefreshCw, Unlink } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';

import {
  getLinkedIdentitiesCopy,
  type LinkedIdentitiesCopy,
} from '../i18n/linkedIdentitiesTranslations';
import { localizeStudioName } from '../i18n/translate';
import {
  getAuthErrorCodeFromLocation,
  getAuthProviders,
  getOrcidLinkUrl,
  requestPasswordReset,
  startPersonalAuthentication,
  personalProviderKeys,
  isPersonalProvider,
  type PersonalProviderKey,
  startOidcLink,
  type AuthProviders,
  type OidcProviderKey,
} from '../services/authApi';
import {
  getLinkedIdentitySettings,
  unlinkLinkedIdentity,
  type LinkedIdentityRecord,
  type LinkedIdentitySettings,
} from '../services/linkedIdentityApi';
import { getStudioPlatform } from '../mobile/platform/platform';

interface LinkedIdentitiesSettingsProps {
  locale: string;
  email: string;
}

export function LinkedIdentitiesSettings({
  locale,
  email,
}: LinkedIdentitiesSettingsProps) {
  const labels = localizeCopy(locale, getLinkedIdentitiesCopy(locale));
  const [settings, setSettings] = useState<LinkedIdentitySettings | null>(null);
  const [providers, setProviders] = useState<AuthProviders | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  const refresh = useCallback(async () => {
    setError('');
    try {
      const [nextSettings, nextProviders] = await Promise.all([
        getLinkedIdentitySettings(),
        getAuthProviders(),
      ]);
      setSettings(nextSettings);
      setProviders(nextProviders);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : labels.error);
    }
  }, [labels.error]);

  useEffect(() => {
    void refresh();
    const code = getAuthErrorCodeFromLocation();
    if (code === 'social_already_linked') {
      setError(locale.startsWith('hu') ? 'Ez a fiók vagy szolgáltató már kapcsolódik egy profilhoz.'
        : locale.startsWith('de') ? 'Dieses Konto oder dieser Anbieter ist bereits verknüpft.'
          : 'This account or provider is already connected to a profile.');
    } else if (code === 'github_already_linked') {
      setError(locale.startsWith('hu')
        ? 'A GitHub-fiók már kapcsolódik egy másik profilhoz, vagy ehhez a profilhoz már tartozik GitHub-fiók.'
        : locale.startsWith('de')
          ? 'Das GitHub-Konto oder dieses Studio-Profil ist bereits verknüpft.'
          : 'This GitHub account or Studio profile already has a connection.');
    }
    const linked = () => { void refresh(); };
    const failed = () => setError(labels.providerError);
    window.addEventListener('omi-personal-linked', linked);
    window.addEventListener('omi-personal-link-failed', failed);
    return () => {
      window.removeEventListener('omi-personal-linked', linked);
      window.removeEventListener('omi-personal-link-failed', failed);
    };
  }, [refresh, labels.providerError, locale]);

  const linkedKeys = useMemo(
    () => new Set(settings?.identities.map((identity) => identity.providerKey) ?? []),
    [settings?.identities],
  );

  const oidcKeys = ['omi', 'google', 'microsoft', 'oidc'] as const;
  const keys = ['orcid', ...personalProviderKeys, ...oidcKeys] as const;
  const enabled = keys.flatMap(key => {
    const provider = providers?.[key];
    return provider?.enabled ? [{ key, label: provider.label, issuer: provider.issuer }] : [];
  });
  const availableProviders = enabled.filter(provider => !linkedKeys.has(provider.key));
  const inactive = keys.flatMap(key => {
    const provider = providers?.[key];
    return provider && !provider.enabled && !linkedKeys.has(key) && key !== 'oidc' && key !== 'omi' ? [provider.label] : [];
  });
  const copy = providerStatusCopy(locale);

  async function connectProvider(key: 'orcid' | PersonalProviderKey | OidcProviderKey): Promise<void> {
    setBusy(`connect:${key}`);
    setError('');
    try {
      if (isPersonalProvider(key)) {
        await startPersonalAuthentication(key, 'link', locale);
        setBusy(null);
      } else if (key === 'orcid') {
        await openAuthUrl(getOrcidLinkUrl());
      } else {
        await startOidcLink(key, locale);
      }
    } catch {
      setError(labels.providerError);
      setBusy(null);
    }
  }

  async function disconnect(identity: LinkedIdentityRecord): Promise<void> {
    if (!identity.canUnlink || !window.confirm(labels.confirmDisconnect)) return;
    setBusy(`unlink:${identity.id}`);
    setError('');
    setMessage('');
    try {
      await unlinkLinkedIdentity(identity.id);
      await refresh();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : labels.error);
    } finally {
      setBusy(null);
    }
  }

  async function setupPassword(): Promise<void> {
    setBusy('password');
    setError('');
    setMessage('');
    try {
      await requestPasswordReset(email);
      setMessage(labels.passwordSent);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : labels.error);
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="account-linked-identities">
      <div className="account-linked-heading">
        <div>
          <h3>{labels.title}</h3>
          <p>{labels.description}</p>
        </div>
        <button
          type="button"
          className="account-identity-action"
          disabled={busy !== null}
          onClick={() => void refresh()}
        >
          <RefreshCw size={14} aria-hidden="true" /> {labels.refresh}
        </button>
      </div>

      {!settings && !error ? <p className="account-identity-muted">{labels.loading}</p> : null}

      {settings ? (
        <>
          <div className="account-signin-method">
            <div className="account-signin-icon"><KeyRound size={18} aria-hidden="true" /></div>
            <div className="account-signin-copy">
              <strong>{labels.local}</strong>
              <span>{settings.localCredential.email}</span>
              <small>{settings.localCredential.enabled ? labels.available : labels.notSet}</small>
            </div>
            <button
              type="button"
              className="account-identity-action"
              disabled={busy !== null}
              onClick={() => void setupPassword()}
            >
              {labels.passwordAction}
            </button>
          </div>

          {settings.identities.map((identity) => (
            <div className="account-signin-method" key={identity.id}>
              <div className="account-signin-icon"><BadgeCheck size={18} aria-hidden="true" /></div>
              <div className="account-signin-copy">
                <strong>{identity.label}</strong>
                <span>{identity.displayName || identity.email || identity.subject}</span>
                <small>{labels.connectedAt}: {formatDate(identity.connectedAt, locale)}</small>
                {identity.lastUsedAt ? <small>{labels.lastUsed}: {formatDate(identity.lastUsedAt, locale)}</small> : null}
                {identity.providerKey === 'omi' || identity.providerKey === 'oidc' || identity.providerKey === 'saml'
                  ? <small>{labels.issuer}: {identity.issuer}</small>
                  : null}
                {!identity.canUnlink ? <small className="account-identity-warning">{labels.cannotDisconnect}</small> : null}
              </div>
              <button
                type="button"
                className="account-identity-action account-identity-action--danger"
                disabled={busy !== null || !identity.canUnlink}
                onClick={() => void disconnect(identity)}
              >
                <Unlink size={14} aria-hidden="true" />
                {busy === `unlink:${identity.id}` ? '…' : labels.disconnect}
              </button>
            </div>
          ))}

          <div className="account-provider-section">
            <h4>{labels.providers}</h4>
            {availableProviders.length ? (
              <div className="account-provider-list">
                {availableProviders.map((provider) => (
                  <div className="account-provider-row" key={provider.key}>
                    <div>
                      <strong>{provider.label}</strong>
                      {provider.issuer ? <small>{provider.issuer}</small> : null}
                    </div>
                    <button
                      type="button"
                      className="account-provider-connect"
                      disabled={busy !== null}
                      onClick={() => void connectProvider(provider.key)}
                    >
                      <Link2 size={15} aria-hidden="true" />
                      {busy === `connect:${provider.key}` ? '…' : labels.connect}
                    </button>
                  </div>
                ))}
              </div>
            ) : <p className="account-identity-muted">{enabled.length ? copy.allLinked : copy.noneEnabled}</p>}
            {inactive.length > 0 && (
              <details className="account-identity-muted">
                <summary>{copy.inactive}</summary>
                <p>{inactive.join(', ')}</p>
              </details>
            )}
          </div>
        </>
      ) : null}

      {message ? <div className="account-success" role="status">{message}</div> : null}
      {error ? <div className="account-error" role="alert">{error || labels.error}</div> : null}
    </div>
  );
}

function localizeCopy(locale: string, copy: LinkedIdentitiesCopy): LinkedIdentitiesCopy {
  if (locale.trim().toLowerCase().split('-')[0] !== 'hu') return copy;

  return Object.fromEntries(
    Object.entries(copy).map(([key, value]) => [key, localizeStudioName('hu', value)]),
  ) as unknown as LinkedIdentitiesCopy;
}

async function openAuthUrl(url: string): Promise<void> {
  const platform = getStudioPlatform();
  if (platform === 'android' || platform === 'ios') {
    const { openUrl } = await import('@tauri-apps/plugin-opener');
    try {
      await openUrl(url, 'inAppBrowser');
    } catch {
      await openUrl(url);
    }
    return;
  }
  globalThis.location?.assign(url);
}

function formatDate(value: string, locale: string): string {
  try {
    return new Intl.DateTimeFormat(locale, {
      dateStyle: 'medium',
      timeStyle: 'short',
    }).format(new Date(value));
  } catch {
    return value;
  }
}

function providerStatusCopy(locale: string) {
  if (locale.startsWith('hu')) return {
    noneEnabled: 'A szerveren nincs engedélyezve külső bejelentkezés.',
    allLinked: 'Minden elérhető szolgáltató kapcsolódik a fiókjához.',
    inactive: 'A szerveren még nem engedélyezett szolgáltatók',
  };
  if (locale.startsWith('de')) return {
    noneEnabled: 'Auf diesem Server ist keine externe Anmeldung aktiviert.',
    allLinked: 'Alle verfügbaren Anbieter sind bereits verknüpft.',
    inactive: 'Auf diesem Server nicht aktivierte Anbieter',
  };
  return {
    noneEnabled: 'No external sign-in providers are enabled on this server.',
    allLinked: 'All available providers are already connected.',
    inactive: 'Providers not enabled on this server',
  };
}

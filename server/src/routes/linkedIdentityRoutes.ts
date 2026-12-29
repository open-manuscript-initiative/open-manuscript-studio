import { githubConfig, githubIssuer } from '../integrations/githubOAuth.js';
import { getOidcProviderConfig } from '../integrations/oidcProvider.js';
import { isSocialKey, services, socialConfig, type SocialKey } from '../integrations/socialOAuth.js';
import { readOmiSessionCookie } from '../middleware/sessionCookie.js';
import { Router, type Request } from 'express';

import { env } from '../config/env.js';
import { ensureStudioPrincipal } from '../identity/studioPrincipalBridge.js';
import { identityPrisma } from '../lib/identityPrisma.js';
import { getUserIdForSession } from '../services/authService.js';

export const linkedIdentityRouter = Router();


const ORCID_ISSUER = new URL(env.ORCID_BASE_URL).origin;

type IdentityProfile = Record<string, unknown>;

linkedIdentityRouter.get('/identities', async (request, response) => {
  const userId = await currentUserId(request);
  if (!userId) {
    response.status(401).json({
      error: { code: 'AUTHENTICATION_REQUIRED', message: 'Sign in to manage linked identities.' },
    });
    return;
  }

  const user = await identityPrisma.user.findUnique({
    where: { id: userId },
    include: {
      identities: {
        orderBy: { createdAt: 'asc' },
      },
    },
  });
  if (!user) {
    response.status(401).json({
      error: { code: 'AUTHENTICATION_REQUIRED', message: 'The Identity account could not be resolved.' },
    });
    return;
  }

  const passwordEnabled = hasUsablePassword(user.passwordHash);
  const usable = user.identities.filter(isEnabledIdentity);

  response.status(200).json({
    localCredential: {
      type: 'password',
      email: user.email,
      enabled: passwordEnabled,
    },
    identities: user.identities.map((identity) => {
      const profile = asProfile(identity.profile);
      const providerKey = readProviderKey(identity.provider, profile);
      return {
        id: identity.id,
        provider: identity.provider,
        providerKey,
        label: readIdentityLabel(identity.provider, profile),
        issuer: identity.issuer,
        subject: identity.subject,
        displayName: identity.displayName,
        email: readOptionalString(profile?.email),
        connectedAt: identity.createdAt.toISOString(),
        lastUsedAt: identity.lastUsedAt?.toISOString() ?? null,
        canUnlink: passwordEnabled || usable.some(other => other.id !== identity.id),
      };
    }),
  });
});

linkedIdentityRouter.delete('/identities/:identityId', async (request, response) => {
  const userId = await currentUserId(request);
  if (!userId) {
    response.status(401).json({
      error: { code: 'AUTHENTICATION_REQUIRED', message: 'Sign in to manage linked identities.' },
    });
    return;
  }

  const identityId = typeof request.params.identityId === 'string'
    ? request.params.identityId.trim()
    : '';
  if (!identityId) {
    response.status(400).json({
      error: { code: 'INVALID_IDENTITY', message: 'The linked identity is invalid.' },
    });
    return;
  }

  // Check the remaining usable credentials and remove the selected one
  // together. Two concurrent disconnects must not leave the account stranded.
  const result = await identityPrisma.$transaction(async tx => {
    const user = await tx.user.findUnique({ where: { id: userId }, include: { identities: true } });
    if (!user) return 'unauthorized' as const;
    const identity = user.identities.find(row => row.id === identityId);
    if (!identity) return 'missing' as const;
    if (!hasUsablePassword(user.passwordHash) &&
        !user.identities.some(other => other.id !== identityId && isEnabledIdentity(other))) return 'last' as const;
    await tx.userIdentity.delete({ where: { id: identity.id } });
    return { user, identity };
  }, { isolationLevel: 'Serializable' });

  if (result === 'unauthorized') {
    response.status(401).json({
      error: { code: 'AUTHENTICATION_REQUIRED', message: 'The Identity account could not be resolved.' },
    });
    return;
  }
  if (result === 'missing') {
    response.status(404).json({
      error: { code: 'IDENTITY_NOT_FOUND', message: 'The linked identity was not found.' },
    });
    return;
  }

  if (result === 'last') {
    response.status(409).json({
      error: {
        code: 'LAST_SIGNIN_METHOD',
        message: 'Add another sign-in method or set a password before disconnecting this identity.',
      },
    });
    return;
  }

  const { user, identity } = result;

  const profile = asProfile(identity.profile);
  if (
    identity.provider === 'OIDC'
    && profile?.providerKey === 'omi'
    && user.omiUserId === identity.subject
  ) {
    await identityPrisma.user.update({
      where: { id: userId },
      data: { omiUserId: null },
    });
  }

  if (
    identity.provider === 'ORCID'
    && identity.issuer === ORCID_ISSUER
    && user.orcid === identity.subject
  ) {
    const replacement = await identityPrisma.userIdentity.findFirst({
      where: { userId, provider: 'ORCID', issuer: ORCID_ISSUER },
      orderBy: { lastUsedAt: 'desc' },
      select: { subject: true },
    });
    const updated = await identityPrisma.user.update({
      where: { id: userId },
      data: { orcid: replacement?.subject ?? null },
    });
    await ensureStudioPrincipal({
      id: updated.id,
      email: updated.email,
      fullName: updated.fullName,
      affiliation: updated.affiliation,
      affiliationRorId: updated.affiliationRorId,
      orcid: updated.orcid,
      interfaceLanguage: updated.interfaceLanguage,
      status: updated.status,
      lastLoginAt: updated.lastLoginAt,
    });
  }

  response.status(204).end();
});

function isEnabledIdentity(identity: { provider: string; issuer: string; profile: unknown }): boolean {
  const key = asProfile(identity.profile)?.providerKey;
  if (identity.provider === 'SOCIAL') {
    return isSocialKey(key) && identity.issuer === services[key].issuer && !!socialConfig(key);
  }
  if (identity.provider === 'GITHUB') return identity.issuer === githubIssuer && !!githubConfig();
  if (identity.provider === 'ORCID') return identity.issuer === ORCID_ISSUER && !!env.ORCID_CLIENT_ID && !!env.ORCID_CLIENT_SECRET;
  if (identity.provider !== 'OIDC' || typeof key !== 'string') return false;
  const provider = getOidcProviderConfig(key);
  if (!provider) return false;
  if (provider.issuer === identity.issuer) return true;
  return provider.key === 'microsoft' && /^https:\/\/login\.microsoftonline\.com\/(common|organizations|consumers)\/v2\.0$/.test(provider.issuer)
    && /^https:\/\/login\.microsoftonline\.com\/[a-f0-9-]{36}\/v2\.0$/i.test(identity.issuer);
}

function hasUsablePassword(passwordHash: string): boolean {
  return passwordHash.startsWith('scrypt:');
}

function asProfile(value: unknown): IdentityProfile | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value as IdentityProfile
    : null;
}

function readProviderKey(
  provider: 'ORCID' | 'OIDC' | 'SAML' | 'GITHUB' | 'SOCIAL',
  profile: IdentityProfile | null,
): 'orcid' | 'omi' | 'google' | 'microsoft' | 'oidc' | 'saml' | 'github' | SocialKey {
  if (provider === 'SOCIAL' && isSocialKey(profile?.providerKey)) return profile.providerKey;
  if (provider === 'GITHUB') return 'github';
  if (provider === 'ORCID') return 'orcid';
  if (provider === 'SAML') return 'saml';
  const key = profile?.providerKey;
  if (key === 'omi' || key === 'google' || key === 'microsoft' || key === 'oidc') return key;
  return 'oidc';
}

function readIdentityLabel(
  provider: 'ORCID' | 'OIDC' | 'SAML' | 'GITHUB' | 'SOCIAL',
  profile: IdentityProfile | null,
): string {
  if (provider === 'GITHUB') return 'GitHub';
  if (provider === 'ORCID') return 'ORCID';
  if (provider === 'SAML') return 'SAML';
  return readOptionalString(profile?.label) ?? 'Institutional sign-in';
}

function readOptionalString(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

async function currentUserId(request: Request): Promise<string | undefined> {
  const token = readSessionToken(request);
  if (!token) return undefined;
  return (await getUserIdForSession(token)) ?? undefined;
}

function readSessionToken(request: Request): string | undefined {
  const authorization = request.headers.authorization?.trim();
  if (authorization?.toLowerCase().startsWith('bearer ')) {
    return authorization.slice(7).trim() || undefined;
  }
  const cookieHeader = request.headers.cookie;
  if (!cookieHeader) return undefined;
  return readOmiSessionCookie(cookieHeader);
}

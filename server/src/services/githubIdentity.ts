import { randomBytes } from 'node:crypto';
import { identityPrisma } from '../lib/identityPrisma.js';
import { getStudioPrincipalByEmail } from '../identity/studioPrincipalBridge.js';
import { githubIssuer, type GithubProfile } from '../integrations/githubOAuth.js';

export class GithubIdentityError extends Error {
  constructor(readonly code: 'oidc_account_exists' | 'github_email_required' | 'github_already_linked') {
    super(code);
  }
}

export async function resolveGithubIdentity(profile: GithubProfile, linkUserId: string | null, locale: string) {
  const key = { provider: 'GITHUB' as const, issuer: githubIssuer, subject: profile.subject };
  const fields = {
    displayName: '@' + profile.login,
    profile: { providerKey: 'github', label: 'GitHub', email: profile.email, emailVerified: !!profile.email },
    lastUsedAt: new Date(),
  };
  return identityPrisma.$transaction(async tx => {
    const identity = await tx.userIdentity.findUnique({ where: { provider_issuer_subject: key } });
    if (linkUserId && identity && identity.userId !== linkUserId) throw new GithubIdentityError('github_already_linked');
    const userId = linkUserId ?? identity?.userId;
    if (userId) {
      const account = await tx.user.findUnique({ where: { id: userId }, select: { status: true } });
      if (account?.status !== 'ACTIVE') throw Error('Inactive account');
      if (identity) {
        await tx.userIdentity.update({ where: { id: identity.id }, data: fields });
      } else {
        const linked = await tx.userIdentity.findFirst({ where: { userId, provider: 'GITHUB' } });
        if (linked) throw new GithubIdentityError('github_already_linked');
        await tx.userIdentity.create({ data: { userId, ...key, ...fields } });
      }
      return userId;
    }
    const email = profile.email;
    if (!email) throw new GithubIdentityError('github_email_required');
    if (await tx.user.findUnique({ where: { email } }) || await getStudioPrincipalByEmail(email))
      throw new GithubIdentityError('oidc_account_exists');
    const created = await tx.user.create({ data: {
      email, passwordHash: 'github-only:' + randomBytes(32).toString('hex'),
      fullName: profile.login, status: 'ACTIVE', interfaceLanguage: locale,
      identities: { create: { ...key, ...fields } },
    } });
    return created.id;
  }, { isolationLevel: 'Serializable' });
}

import { randomBytes } from 'node:crypto';
import { identityPrisma } from '../lib/identityPrisma.js';
import { getStudioPrincipalByEmail } from '../identity/studioPrincipalBridge.js';
import { githubIssuer } from '../integrations/githubOAuth.js';
import { services, type SocialKey } from '../integrations/socialOAuth.js';

export class PersonalIdentityError extends Error {
  constructor(readonly code: 'oidc_account_exists' | 'github_email_required' | 'github_already_linked' | 'social_email_required' | 'social_already_linked') {
    super(code);
  }
}

export async function resolvePersonalIdentity(providerKey: SocialKey | 'github',
  profile: { subject: string; name: string; email: string | null }, linkUserId: string | null, locale: string) {
  const github = providerKey === 'github';
  const provider = github ? 'GITHUB' as const : 'SOCIAL' as const;
  const { issuer, label } = github ? { issuer: githubIssuer, label: 'GitHub' } : services[providerKey];
  const conflict = github ? 'github_already_linked' : 'social_already_linked';
  const key = { provider, issuer, subject: profile.subject };
  const fields = {
    displayName: github ? '@' + profile.name : profile.name,
    profile: { providerKey, label, email: profile.email, emailVerified: !!profile.email },
    lastUsedAt: new Date(),
  };
  return identityPrisma.$transaction(async tx => {
    const identity = await tx.userIdentity.findUnique({ where: { provider_issuer_subject: key } });
    if (linkUserId && identity && identity.userId !== linkUserId) throw new PersonalIdentityError(conflict);
    const userId = linkUserId ?? identity?.userId;
    if (userId) {
      const account = await tx.user.findUnique({ where: { id: userId }, select: { status: true } });
      if (account?.status !== 'ACTIVE') throw Error('Inactive account');
      if (identity) {
        await tx.userIdentity.update({ where: { id: identity.id }, data: fields });
      } else {
        const linked = await tx.userIdentity.findFirst({ where: { userId, provider, issuer } });
        if (linked) throw new PersonalIdentityError(conflict);
        await tx.userIdentity.create({ data: { userId, ...key, ...fields } });
      }
      return userId;
    }
    const email = profile.email;
    if (!email) throw new PersonalIdentityError(github ? 'github_email_required' : 'social_email_required');
    if (await tx.user.findUnique({ where: { email } }) || await getStudioPrincipalByEmail(email))
      throw new PersonalIdentityError('oidc_account_exists');
    const created = await tx.user.create({ data: {
      email, passwordHash: providerKey + '-only:' + randomBytes(32).toString('hex'),
      fullName: profile.name, status: 'ACTIVE', interfaceLanguage: locale,
      identities: { create: { ...key, ...fields } },
    } });
    return created.id;
  }, { isolationLevel: 'Serializable' });
}

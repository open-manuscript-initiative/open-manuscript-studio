import { createHash, randomBytes } from 'node:crypto';
import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { env } from '../config/env.js';
import { exchangeGithub, githubAuthorize, githubConfig, githubProfile } from '../integrations/githubOAuth.js';
import { buildNativeAuthReturnUrl, normalizeNativeReturnOrigin } from '../integrations/nativeAuthHandoff.js';
import { identityPrisma } from '../lib/identityPrisma.js';
import { readOmiSessionCookie } from '../middleware/sessionCookie.js';
import { getUserForSession, getUserIdForSession, loginVerifiedUser } from '../services/authService.js';
import { GithubIdentityError, resolveGithubIdentity } from '../services/githubIdentity.js';

export const githubAuthRouter = Router();
const secure = env.NODE_ENV === 'production';
const bindingCookie = secure ? '__Host-omi_github' : 'omi_github';
const cookie = { httpOnly: true, secure, sameSite: 'lax', path: '/' } as const;
const random = () => randomBytes(32).toString('base64url');
const hash = (value: string) => createHash('sha256').update(value).digest('hex');
const digest = z.string().regex(/^[a-f0-9]{64}$/);
const startSchema = z.object({
  mode: z.enum(['login', 'link']), locale: z.string().max(32).optional(),
  returnOrigin: z.string().optional(), proof: digest.optional(),
}).strict();
const binding = z.object({
  locale: z.string(), proofHash: digest, sessionHash: digest.nullable(),
  native: z.string().refine(origin => normalizeNativeReturnOrigin(origin) === origin).optional(),
});
const authorization = binding.extend({ verifier: z.string().regex(/^[\w-]{43}$/) });
const handoff = binding.extend({ profile: githubProfile });
const nativeToken = (req: Request) => /^Bearer (\S+)$/i.exec(req.headers.authorization ?? '')?.[1];

githubAuthRouter.use((_req, res, next) => {
  res.set({ 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' });
  next();
});

githubAuthRouter.post('/start', async (req, res) => {
  const config = githubConfig();
  if (!config) return res.sendStatus(404);
  const input = startSchema.safeParse(req.body);
  if (!req.is('application/json') || !input.success) return res.sendStatus(400);
  const { mode, returnOrigin, proof, locale } = input.data;
  const native = req.get('x-omi-native-client') === '1';
  if (native ? (!proof || !normalizeNativeReturnOrigin(returnOrigin)) : (proof || returnOrigin !== undefined))
    return res.sendStatus(400);
  const token = native ? nativeToken(req) : readOmiSessionCookie(req.headers.cookie);
  const userId = mode === 'link' && token ? await getUserIdForSession(token) : null;
  if (mode === 'link' && !userId) return res.sendStatus(401);
  const state = random(), verifier = random();
  // Only a one-way, per-flow tag crosses the browser cookie boundary.
  // Discard the random seed immediately and never send native proofs to a browser.
  const browserTag = native ? undefined : createHash('sha256')
    .update(randomBytes(32)).update(state).digest('base64url');
  const bindingValue = browserTag ?? proof;
  if (!bindingValue) return res.sendStatus(400);
  const metadata = {
    locale: locale && /^[a-z]{2}(-[a-z]{2})?$/i.test(locale) ? locale.toLowerCase() : 'en',
    proofHash: hash(bindingValue), sessionHash: userId && token ? hash(token) : null,
    native: normalizeNativeReturnOrigin(returnOrigin), verifier,
  };
  await identityPrisma.oAuthLoginState.create({ data: {
    provider: 'GITHUB', stateHash: hash(state), mode, userId,
    returnPath: JSON.stringify(metadata), expiresAt: new Date(Date.now() + 600000),
  } });
  if (browserTag) res.cookie(bindingCookie, browserTag, { ...cookie, maxAge: 600000 });
  return res.json({ authorizeUrl: githubAuthorize(config, state, verifier) });
});

async function pending(secret: string, isHandoff: boolean) {
  const record = await identityPrisma.oAuthLoginState.findUnique({ where: { stateHash: hash(secret) } });
  if (!record || record.provider !== 'GITHUB' || record.expiresAt <= new Date() ||
      record.mode !== (isHandoff ? 'github_handoff' : record.userId ? 'link' : 'login')) return null;
  return record;
}

async function consume(id: string) {
  const result = await identityPrisma.oAuthLoginState.deleteMany({
    where: { id, provider: 'GITHUB', expiresAt: { gt: new Date() } },
  });
  if (result.count !== 1) throw Error('Expired or consumed state');
}

async function verifyLink(userId: string | null, sessionHash: string | null, token?: string) {
  if (userId && (!token || hash(token) !== sessionHash || await getUserIdForSession(token) !== userId))
    throw Error('Linking session changed');
}

function failure(res: Response, code: string, native?: string) {
  if (native) return res.redirect(302, buildNativeAuthReturnUrl(native, { errorCode: code }));
  const target = new URL(env.FRONTEND_ORIGIN);
  target.searchParams.set('authError', code);
  return res.redirect(302, target.href);
}

githubAuthRouter.get('/callback', async (req, res) => {
  const config = githubConfig();
  const { state, code } = req.query;
  if (!config || typeof state !== 'string' || !/^[\w-]{43}$/.test(state))
    return failure(res, 'oidc_callback_invalid');
  let native: string | undefined;
  try {
    const record = await pending(state, false);
    if (!record?.returnPath) return failure(res, 'oidc_state_expired');
    const meta = authorization.parse(JSON.parse(record.returnPath));
    native = meta.native;
    if (!native) {
      const browserTag = req.headers.cookie?.split(';').map(s => s.trim())
        .find(s => s.startsWith(bindingCookie + '='))?.slice(bindingCookie.length + 1);
      if (!browserTag || hash(browserTag) !== meta.proofHash) return failure(res, 'oidc_state_expired');
      res.clearCookie(bindingCookie, cookie);
    }
    await consume(record.id);
    if (typeof code !== 'string' || !code || code.length > 512 || req.query.error)
      return failure(res, 'oidc_callback_invalid', native);
    const profile = await exchangeGithub(config, code, meta.verifier);
    if (native) {
      // The external browser cannot authenticate the native Studio session.
      // Delay all account changes until the initiating app redeems the ticket.
      const ticket = 'gh.' + random();
      await identityPrisma.oAuthLoginState.create({ data: {
        provider: 'GITHUB', mode: 'github_handoff', stateHash: hash(ticket), userId: record.userId,
        returnPath: JSON.stringify({ ...binding.parse(meta), profile }), expiresAt: new Date(Date.now() + 120000),
      } });
      return res.redirect(302, buildNativeAuthReturnUrl(native, { handoffCode: ticket }));
    }
    await verifyLink(record.userId, meta.sessionHash, readOmiSessionCookie(req.headers.cookie));
    const userId = await resolveGithubIdentity(profile, record.userId, meta.locale);
    if (!record.userId) {
      const session = await loginVerifiedUser(userId);
      res.cookie('omi_session', session.token, { ...cookie, expires: session.expiresAt });
    }
    return res.redirect(302, env.FRONTEND_ORIGIN);
  } catch (error) {
    return failure(res, error instanceof GithubIdentityError ? error.code : 'oidc_signin_failed', native);
  }
});

githubAuthRouter.post('/native/exchange', async (req, res) => {
  if (!githubConfig() || req.get('x-omi-native-client') !== '1') return res.sendStatus(403);
  const { code, proof } = req.body ?? {};
  if (typeof code !== 'string' || !/^gh\.[\w-]{43}$/.test(code) || !digest.safeParse(proof).success) return res.sendStatus(400);
  try {
    const record = await pending(code, true);
    if (!record?.returnPath) return res.sendStatus(401);
    const meta = handoff.parse(JSON.parse(record.returnPath));
    if (!meta.native || hash(proof) !== meta.proofHash) return res.sendStatus(401);
    const token = nativeToken(req);
    await verifyLink(record.userId, meta.sessionHash, token);
    await consume(record.id);
    const userId = await resolveGithubIdentity(meta.profile, record.userId, meta.locale);
    if (record.userId && token) return res.json({ user: await getUserForSession(token), linked: true });
    const session = await loginVerifiedUser(userId);
    return res.json(session);
  } catch (error) {
    const code = error instanceof GithubIdentityError ? error.code : 'oidc_signin_failed';
    return res.status(401).json({ error: { code, message: 'GitHub sign-in failed.' } });
  }
});

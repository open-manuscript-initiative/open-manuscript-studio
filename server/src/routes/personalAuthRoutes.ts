import { createHash, randomBytes } from 'node:crypto';
import { Router, urlencoded, type Request, type Response } from 'express';
import { z } from 'zod';
import { env } from '../config/env.js';
import { exchangeGithub, githubAuthorize, githubConfig, githubProfile } from '../integrations/githubOAuth.js';
import { exchangeSocial, personalProfile, services, socialAuthorize, socialConfig, type SocialKey } from '../integrations/socialOAuth.js';
import { buildNativeAuthReturnUrl, normalizeNativeReturnOrigin } from '../integrations/nativeAuthHandoff.js';
import { identityPrisma } from '../lib/identityPrisma.js';
import { readOmiSessionCookie } from '../middleware/sessionCookie.js';
import { getUserForSession, getUserIdForSession, loginVerifiedUser } from '../services/authService.js';
import { PersonalIdentityError, resolvePersonalIdentity } from '../services/personalIdentity.js';

const secure = env.NODE_ENV === 'production';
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

const nativeToken = (req: Request) => /^Bearer (\S+)$/i.exec(req.headers.authorization ?? '')?.[1];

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


function adapter(key: SocialKey | 'github') {
  if (key === 'github') {
    const config = githubConfig();
    if (!config) return;
    return {
      authorize: (state: string, verifier: string) => githubAuthorize(config, state, verifier),
      exchange: async (code: string, verifier: string) => {
        const { subject, email, login } = await exchangeGithub(config, code, verifier);
        return { subject, email, name: login };
      },
    };
  }
  const config = socialConfig(key);
  if (!config) return;
  return {
    authorize: (state: string, verifier: string) => socialAuthorize(config, state, verifier),
    exchange: (code: string, verifier: string) => exchangeSocial(config, code, verifier),
  };
}

function readCookie(req: Request, name: string) {
  return req.headers.cookie?.split(';').map(s => s.trim())
    .find(s => s.startsWith(name + '='))?.slice(name.length + 1);
}

// Apple sends a cross-site form POST when email is requested. Relay it through
// a same-site GET so the normal Lax browser and Studio session bindings apply.
// This step neither reads the Studio session nor changes an account.
const appleReturn = '__Host-omi_apple_return';
function relayApple(req: Request, res: Response) {
  if (req.get('origin') !== services.apple.issuer || !socialConfig('apple')) return res.sendStatus(403);
  const { state, code, error } = req.body ?? {};
  if (typeof state !== 'string' || !/^[\w-]{43}$/.test(state)) return res.sendStatus(400);
  const value = typeof code === 'string' && !error && code.length <= 2048 ? code : '';
  const envelope = Buffer.from(JSON.stringify({ state, code: value })).toString('base64url');
  res.cookie(appleReturn, envelope, { ...cookie, secure: true, maxAge: 120000 });
  return res.redirect(303, '/api/v1/auth/social/apple/callback?state=' + state);
}

export function personalAuthRouter(key: SocialKey | 'github') {
  const router = Router();
  const github = key === 'github';
  const provider = github ? 'GITHUB' : 'SOCIAL';
  const prefix = github ? 'gh.' : key + '.';
  const bindingCookie = (secure ? '__Host-' : '') + 'omi_' + key;
  const modeName = (mode: string) => github ? mode : key + '_' + mode;
  const ticketMode = key + '_handoff';
  // Accept outstanding GitHub handoffs issued before this upgrade.
  const legacy = githubProfile.transform(({ subject, email, login }) => ({ subject, email, name: login }));
  const handoff = binding.extend({ profile: github ? z.union([personalProfile, legacy]) : personalProfile });

  router.use((_req, res, next) => {
    res.set({ 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' });
    next();
  });

  router.post('/start', async (req, res) => {
    const config = adapter(key);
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
      provider, stateHash: hash(state), mode: modeName(mode), userId,
      returnPath: JSON.stringify(metadata), expiresAt: new Date(Date.now() + 600000),
    } });
    if (browserTag) res.cookie(bindingCookie, browserTag, { ...cookie, maxAge: 600000 });
    return res.json({ authorizeUrl: config.authorize(state, verifier) });
  });

  async function pending(secret: string, isHandoff: boolean) {
    const record = await identityPrisma.oAuthLoginState.findUnique({ where: { stateHash: hash(secret) } });
    if (!record || record.provider !== provider || record.expiresAt <= new Date() ||
        record.mode !== (isHandoff ? ticketMode : modeName(record.userId ? 'link' : 'login'))) return null;
    return record;
  }

  async function consume(id: string) {
    const result = await identityPrisma.oAuthLoginState.deleteMany({
      where: { id, provider, expiresAt: { gt: new Date() } },
    });
    if (result.count !== 1) throw Error('Expired or consumed state');
  }

  if (key === 'apple') router.post('/callback', urlencoded({ extended: false, limit: '8kb', parameterLimit: 10 }), relayApple);

  router.get('/callback', async (req, res) => {
    const config = adapter(key);
    const { state } = req.query;
    let code: unknown = req.query.code;
    if (!config || typeof state !== 'string' || !/^[\w-]{43}$/.test(state))
      return failure(res, 'oidc_callback_invalid');
    let native: string | undefined;
    try {
      const record = await pending(state, false);
      if (!record?.returnPath) return failure(res, 'oidc_state_expired');
      const meta = authorization.parse(JSON.parse(record.returnPath));
      native = meta.native;
      if (!native) {
        const browserTag = readCookie(req, bindingCookie);
        if (!browserTag || hash(browserTag) !== meta.proofHash) return failure(res, 'oidc_state_expired');
        res.clearCookie(bindingCookie, cookie);
      }
      if (key === 'apple') {
        const relay = readCookie(req, appleReturn);
        if (!relay) return failure(res, 'oidc_callback_invalid', native);
        res.clearCookie(appleReturn, { ...cookie, secure: true });
        const reply = JSON.parse(Buffer.from(relay, 'base64url').toString('utf8'));
        if (reply.state !== state) return failure(res, 'oidc_state_expired', native);
        code = reply.code;
      }
      await consume(record.id);
      if (typeof code !== 'string' || !code || code.length > (github ? 512 : 4096) || req.query.error)
        return failure(res, 'oidc_callback_invalid', native);
      const profile = await config.exchange(code, meta.verifier);
      if (native) {
        // The external browser cannot authenticate the native Studio session.
        // Delay all account changes until the initiating app redeems the ticket.
        const ticket = prefix + random();
        await identityPrisma.oAuthLoginState.create({ data: {
          provider, mode: ticketMode, stateHash: hash(ticket), userId: record.userId,
          returnPath: JSON.stringify({ ...binding.parse(meta), profile }), expiresAt: new Date(Date.now() + 120000),
        } });
        return res.redirect(302, buildNativeAuthReturnUrl(native, { handoffCode: ticket }));
      }
      await verifyLink(record.userId, meta.sessionHash, readOmiSessionCookie(req.headers.cookie));
      const userId = await resolvePersonalIdentity(key, profile, record.userId, meta.locale);
      if (!record.userId) {
        const session = await loginVerifiedUser(userId);
        res.cookie('omi_session', session.token, { ...cookie, expires: session.expiresAt });
      }
      return res.redirect(302, env.FRONTEND_ORIGIN);
    } catch (error) {
      return failure(res, error instanceof PersonalIdentityError ? error.code : 'oidc_signin_failed', native);
    }
  });

  router.post('/native/exchange', async (req, res) => {
    if (!adapter(key) || req.get('x-omi-native-client') !== '1') return res.sendStatus(403);
    const { code, proof } = req.body ?? {};
    if (typeof code !== 'string' || !code.startsWith(prefix) || !/^[\w-]{43}$/.test(code.slice(prefix.length)) || !digest.safeParse(proof).success) return res.sendStatus(400);
    try {
      const record = await pending(code, true);
      if (!record?.returnPath) return res.sendStatus(401);
      const meta = handoff.parse(JSON.parse(record.returnPath));
      if (!meta.native || hash(proof) !== meta.proofHash) return res.sendStatus(401);
      const token = nativeToken(req);
      await verifyLink(record.userId, meta.sessionHash, token);
      await consume(record.id);
      const userId = await resolvePersonalIdentity(key, meta.profile, record.userId, meta.locale);
      if (record.userId && token) return res.json({ user: await getUserForSession(token), linked: true });
      const session = await loginVerifiedUser(userId);
      return res.json(session);
    } catch (error) {
      const code = error instanceof PersonalIdentityError ? error.code : 'oidc_signin_failed';
      return res.status(401).json({ error: { code, message: 'Personal sign-in failed.' } });
    }
  });
  return router;
}

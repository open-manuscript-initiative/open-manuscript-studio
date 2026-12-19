import { Router } from 'express';
import { z } from 'zod';
import { env } from '../config/env.js';
import { prisma } from '../lib/prisma.js';
import { requireSession, type AuthenticatedRequest } from '../middleware/requireSession.js';
import { integrationRateLimit } from '../middleware/rateLimits.js';
import { encryptSecret, decryptSecret } from '../integrations/secretCrypto.js';
import {
  endpointBinding, fetchReadCubeLibrary, readCubeProfile, ReadCubeDenied,
} from '../integrations/referenceManagers/readCubeEnterprise.js';

export const readCubeRouter = Router();
const profile = readCubeProfile(env.READCUBE_ENTERPRISE_PROFILE);
const input = z.strictObject({ binding: z.string().length(64), key: z.string().regex(/^[\x21-\x7e]{1,8192}$/).optional() });
const identity = (userId: string) => ({ userId, providerId: 'readcube-enterprise', connectionKey: 'personal' });

async function connection(userId: string) {
  return prisma.userIntegration.findUnique({
    where: { userId_providerId_connectionKey: identity(userId) },
    select: { id: true, encryptedSecret: true, enabled: true, config: true, lastCheckedAt: true },
  });
}

function usable(saved: Awaited<ReturnType<typeof connection>>) {
  return !!(profile && saved?.enabled && saved.encryptedSecret && saved.config &&
    typeof saved.config === 'object' && !Array.isArray(saved.config) && saved.config.binding === endpointBinding(profile));
}

readCubeRouter.get('/integrations/readcube/enterprise', requireSession, async (req: AuthenticatedRequest, res) => {
  const saved = await connection(req.authUserId!);
  res.set('Cache-Control', 'no-store').json({
    binding: profile ? endpointBinding(profile) : null,
    host: profile ? new URL(profile.url).host : null,
    connected: usable(saved), connectionId: saved?.id ?? null,
    checkedAt: saved?.lastCheckedAt ?? null,
  });
});

readCubeRouter.post('/integrations/readcube/enterprise/sync', requireSession, integrationRateLimit, async (req: AuthenticatedRequest, res) => {
  res.set('Cache-Control', 'no-store');
  const body = input.safeParse(req.body);
  if (!profile || !body.success) {
    res.status(profile ? 400 : 503).json({ error: { code: 'READCUBE_UNAVAILABLE' } });
    return;
  }
  const userId = req.authUserId!;
  const saved = await connection(userId);
  if (body.data.binding !== endpointBinding(profile) || (!body.data.key && !usable(saved))) {
    res.status(409).json({ error: { code: 'READCUBE_RECONNECT' } });
    return;
  }
  try {
    const key = body.data.key ?? decryptSecret(JSON.parse(saved!.encryptedSecret!));
    const items = await fetchReadCubeLibrary(profile, userId, key);
    const checkedAt = new Date();
    const data = { lastCheckedAt: checkedAt, status: 'CONNECTED' as const, lastError: null };
    let connectionId = saved?.id;
    if (body.data.key) {
      const credentials = {
        ...data, authenticationMode: 'user_api_key', enabled: true,
        encryptedSecret: JSON.stringify(encryptSecret(key)), config: { binding: endpointBinding(profile) },
      };
      const row = await prisma.userIntegration.upsert({
        where: { userId_providerId_connectionKey: identity(userId) },
        create: { ...identity(userId), ...credentials }, update: credentials, select: { id: true },
      });
      connectionId = row.id;
    } else {
      const current = await prisma.userIntegration.updateMany({
        where: { ...identity(userId), enabled: true, id: saved!.id, encryptedSecret: saved!.encryptedSecret }, data,
      });
      if (!current.count) {
        res.status(409).json({ error: { code: 'READCUBE_RECONNECT' } });
        return;
      }
    }
    res.json({ items, connectionId, checkedAt });
  } catch (error) {
    const denied = error instanceof ReadCubeDenied;
    res.status(denied ? 403 : 502).json({ error: { code: denied ? 'READCUBE_DENIED' : 'READCUBE_SYNC_FAILED' } });
  }
});

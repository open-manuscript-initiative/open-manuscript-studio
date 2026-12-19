import { Router } from 'express';
import { createHash, randomUUID } from 'node:crypto';
import { readCubeConnectionResponse, readCubeGrantRequest, readCubeSyncRequest, readCubeSyncResponse } from '../contracts/readCubeContract.js';
import { issueReadCubeGrant, consumeReadCubeGrant } from '../integrations/referenceManagers/readCubeGrants.js';
import { env } from '../config/env.js';
import { prisma } from '../lib/prisma.js';
import { requireSession, type AuthenticatedRequest } from '../middleware/requireSession.js';
import { integrationRateLimit } from '../middleware/rateLimits.js';
import { writeIntegrationAuditEvent } from '../integrations/integrationAudit.js';
import { encryptSecret, decryptSecret } from '../integrations/secretCrypto.js';
import {
  endpointBinding, fetchReadCubeLibrary, readCubeProfile, ReadCubeDenied,
} from '../integrations/referenceManagers/readCubeEnterprise.js';

export const readCubeRouter = Router();
const profile = readCubeProfile(env.READCUBE_ENTERPRISE_PROFILE);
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

function connectionVersion(saved: Awaited<ReturnType<typeof connection>>) {
  return createHash('sha256').update(JSON.stringify(saved && [
    saved.id, saved.enabled, saved.encryptedSecret, saved.config,
  ])).digest('hex');
}

readCubeRouter.use('/integrations/readcube/enterprise', (req, res, next) => {
  res.set('Cache-Control', 'no-store');
  if (req.originalUrl.startsWith('/api/integrations/')) {
    res.set('Deprecation', 'true');
    res.set('Link', '</api/v1/integrations/readcube/enterprise>; rel="successor-version"');
  }
  next();
});

readCubeRouter.get('/integrations/readcube/enterprise', requireSession, async (req: AuthenticatedRequest, res) => {
  const saved = await connection(req.authUserId!);
  res.json(readCubeConnectionResponse.parse({
    binding: profile ? endpointBinding(profile) : null,
    host: profile ? new URL(profile.url).host : null,
    connected: usable(saved), connectionId: saved?.id ?? null,
    checkedAt: saved?.lastCheckedAt?.toISOString() ?? null,
  }));
});

readCubeRouter.post('/integrations/readcube/enterprise/grant', requireSession, integrationRateLimit, async (req: AuthenticatedRequest, res) => {
  const body = readCubeGrantRequest.safeParse(req.body);
  if (!profile || !body.success) {
    res.status(profile ? 400 : 503).json({ error: { code: 'READCUBE_UNAVAILABLE' } });
    return;
  }
  const userId = req.authUserId!;
  const saved = await connection(userId);
  if (body.data.binding !== endpointBinding(profile) || (body.data.mode === 'refresh' && !usable(saved))) {
    res.status(409).json({ error: { code: 'READCUBE_RECONNECT' } });
    return;
  }
  const grant = issueReadCubeGrant({
    userId, binding: body.data.binding, mode: body.data.mode, connectionVersion: connectionVersion(saved),
  });
  if (!grant) {
    res.status(503).json({ error: { code: 'READCUBE_UNAVAILABLE' } });
    return;
  }
  res.json(grant);
});

readCubeRouter.post('/integrations/readcube/enterprise/sync', requireSession, integrationRateLimit, async (req: AuthenticatedRequest, res) => {
  res.set('Cache-Control', 'no-store');
  const body = readCubeSyncRequest.safeParse(req.body);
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
  if (!consumeReadCubeGrant(body.data.grant, {
    userId, binding: body.data.binding, mode: body.data.key ? 'connect' : 'refresh',
    connectionVersion: connectionVersion(saved),
  })) {
    res.status(403).json({ error: { code: 'READCUBE_GRANT_DENIED' } });
    return;
  }
  const auditId = randomUUID();
  const audit = (status: 'SUCCESS' | 'ERROR') => writeIntegrationAuditEvent({
    id: auditId, userId, providerId: 'readcube-enterprise', operation: 'library-pull',
    scope: { kind: 'references', reviewConfidential: false }, permissions: ['references.read'],
    directWrite: false, status,
  });
  let audited = false;
  try {
    const key = body.data.key ?? decryptSecret(JSON.parse(saved!.encryptedSecret!));
    const items = await fetchReadCubeLibrary(profile, userId, key);
    const checkedAt = new Date();
    const validatedItems = readCubeSyncResponse.shape.items.parse(items);
    // Do not store records, request secrets or provider errors in the audit.
    await audit('SUCCESS');
    audited = true;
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
    res.json(readCubeSyncResponse.parse({ items: validatedItems, connectionId, checkedAt: checkedAt.toISOString() }));
  } catch (error) {
    // If the audit or subsequent persistence fails, fail closed. Never echo upstream errors.
    if (!audited) await audit('ERROR').catch(() => undefined);
    const denied = error instanceof ReadCubeDenied;
    res.status(denied ? 403 : 502).json({ error: { code: denied ? 'READCUBE_DENIED' : 'READCUBE_SYNC_FAILED' } });
  }
});

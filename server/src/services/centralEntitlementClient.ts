import { createPrivateKey, sign, type KeyObject } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { isAbsolute } from 'node:path';
import { planFeatures } from './subscriptionPolicy.js';

const allowedFeatures: ReadonlySet<string> = new Set(planFeatures.institutional);
const uuid = (value: unknown): value is string => typeof value === 'string' && value.length === 36 && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(value);
export interface CentralEntitlementConfig { origin: string; deploymentId?: string | undefined; keyPath?: string | undefined }
export interface CentralEntitlementSubject { subjectId: string; institutionId: string }
export interface CentralEntitlementResult { status: 'eligible' | 'not-eligible' | 'unavailable'; features: string[]; complimentaryFeatures?: string[] }
const unavailable = (): CentralEntitlementResult => ({ status: 'unavailable', features: [] });

export function centralEntitlementEndpoint(origin: string): string {
  const url = new URL(origin);
  if (url.protocol !== 'http:' || url.hostname !== '127.0.0.1' || !url.port || url.origin !== origin || url.username || url.password) throw new Error('Invalid loopback origin');
  return url.origin + '/v1/entitlements/me';
}
export function signCentralEntitlementToken(deploymentId: string, subject: CentralEntitlementSubject, key: KeyObject, now: Date): string {
  if (!uuid(deploymentId) || !uuid(subject.subjectId) || !uuid(subject.institutionId) || key.type !== 'private' || key.asymmetricKeyType !== 'ed25519') throw new Error('Invalid entitlement credentials');
  const iat = Math.floor(now.getTime() / 1000);
  if (!Number.isSafeInteger(iat)) throw new Error('Invalid clock');
  const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');
  const input = encode({ alg: 'EdDSA', typ: 'JWT' }) + '.' + encode({ iss: deploymentId, aud: 'omi-central-entitlements-v1', sub: subject.subjectId, institution: subject.institutionId, scope: 'entitlements:read', iat, exp: iat + 60 });
  return input + '.' + sign(null, Buffer.from(input, 'ascii'), key).toString('base64url');
}
export function parseCentralEntitlement(value: unknown): CentralEntitlementResult {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return unavailable();
  const row = value as Record<string, unknown>;
  if (!((row.version === 1 && Object.keys(row).length === 4) || (row.version === 2 && Object.keys(row).length === 5)) || row.mode !== 'advisory' || typeof row.eligible !== 'boolean' || !Array.isArray(row.features)) return unavailable();
  const features: unknown[] = row.features;
  if (features.length > allowedFeatures.size || !features.every((f): f is string => typeof f === 'string' && allowedFeatures.has(f)) || new Set(features).size !== features.length || row.eligible !== (features.length > 0)) return unavailable();
  if (row.version === 2) {
    const free: unknown = row.complimentaryFeatures;
    if (!Array.isArray(free) || free.length > features.length || !free.every((f): f is string => typeof f === 'string' && features.includes(f)) || new Set(free).size !== free.length) return unavailable();
    return { status: row.eligible ? 'eligible' : 'not-eligible', features, complimentaryFeatures: free };
  }
  return { status: row.eligible ? 'eligible' : 'not-eligible', features };
}
async function boundedJson(response: Response): Promise<unknown> {
  const reader = response.body?.getReader();
  if (!reader) throw new Error('Missing body');
  const chunks: Uint8Array[] = [];
  let length = 0;
  try {
    for (;;) {
      const result = await reader.read();
      if (result.done) break;
      length += result.value.byteLength;
      if (length > 4096) throw new Error('Oversized response');
      chunks.push(result.value);
    }
    return JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown;
  } finally { await reader.cancel().catch(() => undefined); reader.releaseLock(); }
}
export async function queryCentralEntitlement(config: CentralEntitlementConfig, subject: CentralEntitlementSubject, dependencies: {
  loadKey?: (path: string) => Promise<KeyObject>;
  request?: typeof fetch;
  now?: () => Date;
} = {}): Promise<CentralEntitlementResult> {
  try {
    if (!uuid(config.deploymentId) || !config.keyPath || !isAbsolute(config.keyPath) || !uuid(subject.subjectId) || !uuid(subject.institutionId)) return unavailable();
    const endpoint = centralEntitlementEndpoint(config.origin);
    const loadKey = dependencies.loadKey ?? (async (path: string) => createPrivateKey(await readFile(path)));
    const key = await loadKey(config.keyPath);
    const token = signCentralEntitlementToken(config.deploymentId, subject, key, dependencies.now?.() ?? new Date());
    const request = dependencies.request ?? fetch;
    const init: RequestInit = { method: 'GET', headers: { Authorization: 'Bearer ' + token, Accept: 'application/json' }, redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(2000) };
    // Same signed read scope, shared total deadline. Downgrade only for an absent version.
    let response = await request(endpoint.replace('/v1/', '/v2/'), init);
    let version = 2;
    if (response.status === 404) {
      await response.body?.cancel().catch(() => undefined);
      version = 1;
      response = await request(endpoint, init);
    }
    if (response.status !== 200 || !response.headers.get('content-type')?.toLowerCase().startsWith('application/json')) {
      await response.body?.cancel().catch(() => undefined);
      return unavailable();
    }
    const payload = await boundedJson(response);
    if (!payload || typeof payload !== 'object' || (payload as Record<string, unknown>).version !== version) return unavailable();
    return parseCentralEntitlement(payload);
  } catch { return unavailable(); }
}

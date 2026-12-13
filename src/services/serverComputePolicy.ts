import { isTauri } from '@tauri-apps/api/core';
import { getStudioApiBaseUrl } from './studioServer';
import { readBoundedJsonBody, readValidationResponse } from './validationResponse';
import { useAuthStore } from '../store/authStore';

export const serverComputeOperations = [
  'renderPdf', 'pressPdf', 'pressProof', 'inspectPdf', 'slicePdf', 'importPdf', 'validateJats',
] as const;
export type ServerComputeOperation = typeof serverComputeOperations[number];

/** Read-only identity of this tab's authenticated session. Activity updates
 * replace the session object, so retain only the account and session creation.
 * This does not observe an HttpOnly cookie change made by another tab. */
export function captureServerComputeIdentity(): () => boolean {
  const session = useAuthStore.getState().session;
  const userId = session?.userId;
  const createdAt = session?.createdAt;
  return () => {
    const current = useAuthStore.getState().session;
    return current?.userId === userId && current?.createdAt === createdAt;
  };
}

/** Permissions only. A permitted operation may still lack tools or capacity. */
export interface ServerComputePolicy {
  readonly protocol: 'omi-server-compute-policy/1';
  readonly mode: 'shared' | 'coordination-only';
  readonly operations: Readonly<Record<ServerComputeOperation, boolean>>;
}

export class ServerComputePolicyError extends Error {
  readonly reason: 'unavailable' | 'disabled' | 'unsupported';
  readonly operation?: ServerComputeOperation;

  constructor(reason: 'unavailable' | 'disabled' | 'unsupported', operation?: ServerComputeOperation) {
    super(reason === 'disabled'
      ? 'The server does not permit this operation. The processing request was not sent.'
      : reason === 'unsupported'
        ? 'This shared processing operation is not supported. The processing request was not sent.'
        : "The server's processing permissions could not be verified. The processing request was not sent. Retry or use local processing.");
    this.name = 'ServerComputePolicyError';
    this.reason = reason;
    this.operation = operation;
  }
}

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

export function parseServerComputePolicy(value: unknown): ServerComputePolicy {
  if (!record(value) || value.protocol !== 'omi-server-compute-policy/1' ||
      (value.mode !== 'shared' && value.mode !== 'coordination-only') || !record(value.operations)) {
    throw new ServerComputePolicyError('unavailable');
  }
  const operations = value.operations;
  if (Object.keys(operations).length !== serverComputeOperations.length ||
      serverComputeOperations.some(operation => !Object.hasOwn(operations, operation) || typeof operations[operation] !== 'boolean') ||
      (value.mode === 'coordination-only' && serverComputeOperations.some(operation => operations[operation])) ||
      (operations.pressPdf && !operations.renderPdf)) {
    throw new ServerComputePolicyError('unavailable');
  }
  return Object.freeze({ protocol: 'omi-server-compute-policy/1', mode: value.mode,
    operations: Object.freeze(Object.fromEntries(serverComputeOperations.map(operation => [operation, operations[operation]])) as Record<ServerComputeOperation, boolean>) });
}

/** Unknown routes never inherit permission from another operation. */
export function serverOperationForPublicationPath(path: string): ServerComputeOperation | undefined {
  switch (path.split('?')[0]) {
    case '/render/pdf': return 'renderPdf';
    case '/render/press': return 'pressPdf';
    case '/validate/press-connection': return 'pressPdf';
    case '/render/press-proof': return 'pressProof';
    case '/inspect/pdf-pages': return 'inspectPdf';
    case '/slice/pdf': return 'slicePdf';
    case '/validate/jats': return 'validateJats';
    default: return undefined;
  }
}

/** Content-free, bounded discovery on the exact selected Studio server. This
 * result is never cached as permission for a later document upload. */
export async function inspectServerComputePolicy(signal?: AbortSignal, api = getStudioApiBaseUrl()): Promise<ServerComputePolicy> {
  signal?.throwIfAborted();
  const bounded = AbortSignal.any([AbortSignal.timeout(5000), ...(signal ? [signal] : [])]);
  try {
    if (api !== getStudioApiBaseUrl()) throw new ServerComputePolicyError('unavailable');
    const identityCurrent = captureServerComputeIdentity();
    const native = isTauri();
    const token = native ? globalThis.localStorage?.getItem('omi_native_session_token') ?? null : null;
    const headers = new Headers({ Accept: 'application/json' });
    if (native) {
      headers.set('X-OMI-Native-Client', '1');
      if (token) headers.set('Authorization', 'Bearer ' + token);
    }
    function assertCurrent() {
      bounded.throwIfAborted();
      if (api !== getStudioApiBaseUrl() || !identityCurrent() || native !== isTauri() ||
          (native && token !== (globalThis.localStorage?.getItem('omi_native_session_token') ?? null))) {
        throw new ServerComputePolicyError('unavailable');
      }
    }
    async function discover(path: string) {
      assertCurrent();
      const response = await fetch(api + path, {
        method: 'GET', headers, credentials: 'include', redirect: 'error', cache: 'no-store',
        referrerPolicy: 'no-referrer', signal: bounded,
      });
      if (response.redirected) {
        await response.body?.cancel().catch(() => {});
        throw new ServerComputePolicyError('unavailable');
      }
      return response;
    }
    let response = await discover('/api/v1/publication/compute-policy');
    // Only Studio's missing-route envelope permits one compatibility GET.
    // Never retry a denial, a gateway error or a processing POST.
    if (response.status === 404) {
      const missing = await readBoundedJsonBody(response, 4096, bounded);
      if (!record(missing) || !record(missing.error) || missing.error.code !== 'NOT_FOUND') {
        throw new ServerComputePolicyError('unavailable');
      }
      response = await discover('/api/publication/compute-policy');
    }
    const policy = parseServerComputePolicy(await readValidationResponse(response, 4096, bounded));
    assertCurrent();
    return policy;
  } catch {
    signal?.throwIfAborted();
    throw new ServerComputePolicyError('unavailable');
  }
}

export async function requireServerComputeOperation(operation: ServerComputeOperation | undefined, api: string, signal?: AbortSignal): Promise<void> {
  if (!operation || !serverComputeOperations.includes(operation)) throw new ServerComputePolicyError('unsupported');
  const policy = await inspectServerComputePolicy(signal, api);
  if (!policy.operations[operation]) throw new ServerComputePolicyError('disabled', operation);
}

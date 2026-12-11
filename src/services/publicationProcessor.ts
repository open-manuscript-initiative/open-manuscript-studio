import { isTauri } from '@tauri-apps/api/core';
import { getStudioApiBaseUrl } from './studioServer';

const endpoint = 'http://127.0.0.1:43871';
const remoteKey = 'omi.publication.processor.server';
type Processor = { kind: 'workstation'; code: string } | { kind: 'server' };
let workstation: Processor | undefined;
const listeners = new Set<() => void>();
const waiting = new Set<(value: Processor | null) => void>();

export function subscribeProcessorChoice(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
export const needsProcessorChoice = () => waiting.size > 0;
const notify = () => listeners.forEach(listener => listener());
function choose(signal?: AbortSignal): Promise<Processor> {
  signal?.throwIfAborted();
  return new Promise((resolve, reject) => {
    const cancel = () => finish(null);
    const finish = (processor: Processor | null) => {
      signal?.removeEventListener('abort', cancel);
      waiting.delete(finish);
      notify();
      if (processor) resolve(processor);
      else reject(new DOMException('PDF processing cancelled.', 'AbortError'));
    };
    waiting.add(finish);
    signal?.addEventListener('abort', cancel, { once: true });
    notify();
  });
}
export function configureProcessor() { void choose().catch(() => {}); }
export function cancelProcessorChoice() { [...waiting].forEach(finish => finish(null)); }
export async function connectWorkstation(code: string, signal: AbortSignal) {
  if (!/^[0-9a-f]{64}$/.test(code)) throw new Error('Invalid code');
  const response = await fetch(endpoint + '/capability', {
    headers: { Authorization: 'Bearer ' + code }, credentials: 'omit', redirect: 'error',
    referrerPolicy: 'no-referrer', cache: 'no-store', signal,
  });
  if (!response.ok || await response.text() !== 'omi-workstation-pdf/1') throw new Error('Connection failed');
  signal.throwIfAborted();
  selectProcessor({ kind: 'workstation', code });
}
export function selectServerProcessor() { selectProcessor({ kind: 'server' }); }
function selectProcessor(processor: Processor) {
  workstation = processor.kind === 'workstation' ? processor : undefined;
  if (processor.kind === 'server') sessionStorage.setItem(remoteKey, getStudioApiBaseUrl());
  else sessionStorage.removeItem(remoteKey);
  [...waiting].forEach(finish => finish(processor));
}

/** Binary publication operations use one explicit destination. Preview never calls this transport. */
export async function postPublicationJob(path: string, contentType: string, accept: string, body: BodyInit, signal?: AbortSignal) {
  const api = getStudioApiBaseUrl();
  const processor = workstation ?? (typeof window === 'undefined' || sessionStorage.getItem(remoteKey) === api
    ? { kind: 'server' } as const : await choose(signal));
  signal?.throwIfAborted();
  if (api !== getStudioApiBaseUrl()) throw new Error('Studio server changed.');
  const headers = new Headers({ Accept: accept, 'Content-Type': contentType });
  if (processor.kind === 'workstation') {
    headers.set('Authorization', 'Bearer ' + processor.code);
    return fetch(endpoint + path, { method: 'POST', credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer',
      cache: 'no-store', headers, body, signal });
  }
  if (isTauri()) {
    headers.set('X-OMI-Native-Client', '1');
    const token = globalThis.localStorage?.getItem('omi_native_session_token');
    if (token) headers.set('Authorization', 'Bearer ' + token);
  }
  return fetch(api + '/api/publication' + path, { method: 'POST', credentials: 'include', cache: 'no-store', headers, body, signal });
}

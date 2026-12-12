import { readBoundedResponseBlob } from '../services/boundedResponseBlob';
import { validationSha256 } from '../services/validationResponse';

declare const __OMI_PRINT_KIT__: { digest: string; size: number };
export const kit = __OMI_PRINT_KIT__;

// Scope-specific namespace. Neither the navigation request nor its response
// is ever passed to CacheStorage. Only the build-pinned static file is stored.
export function printCache(scope: string) {
  const prefix = 'omi-offline-print:' + scope + ':';
  const name = prefix + kit.digest;
  const url = new URL('offline-print.html', scope).href;

  async function checked(response: Response | undefined, signal: AbortSignal) {
    if (!response || response.status !== 200 || response.redirected ||
        response.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'text/html') {
      void response?.body?.cancel().catch(() => {});
      throw new Error('Offline printing unavailable');
    }
    const blob = await readBoundedResponseBlob(response, kit.size, signal);
    const bytes = new Uint8Array(await blob.arrayBuffer());
    if (bytes.length !== kit.size || await validationSha256(bytes) !== kit.digest) {
      throw new Error('Offline print integrity check failed');
    }
    // Never replay cached response headers, redirects, cookies or metadata.
    return new Response(bytes, { headers: {
      'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store',
      'Referrer-Policy': 'no-referrer', 'X-Content-Type-Options': 'nosniff',
    } });
  }
  async function read() {
    return checked(await caches.match(url, { cacheName: name }), AbortSignal.timeout(15_000));
  }
  async function install() {
    const signal = AbortSignal.timeout(60_000);
    const response = await fetch(url, {
      method: 'GET', cache: 'no-store', credentials: 'omit', redirect: 'error',
      mode: 'same-origin', referrerPolicy: 'no-referrer', signal,
    });
    const verified = await checked(response, signal);
    await (await caches.open(name)).put(url, verified);
  }
  async function clear(includeCurrent: boolean) {
    const keys = await caches.keys();
    await Promise.all(keys.filter(key => key.startsWith(prefix) && /^[a-f0-9]{64}$/.test(key.slice(prefix.length))
      && (includeCurrent || key !== name))
      .map(key => caches.delete(key)));
  }
  return { read, install, clear, url };
}

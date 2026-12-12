/* global self, fetch, URL */
import { kit, printCache } from '../src/offlinePrint/cache';

const scope = self.registration.scope;
const program = printCache(scope);

self.addEventListener('install', event => {
  // A failed upgrade leaves the last verified program and active worker intact.
  event.waitUntil(program.install().then(() => self.skipWaiting()));
});
self.addEventListener('activate', event => {
  event.waitUntil(program.clear(false));
});

self.addEventListener('message', event => {
  if (event.data === 'omi-offline-print/version') event.ports[0]?.postMessage(kit.digest);
});

self.addEventListener('fetch', event => {
  const request = event.request;
  if (request.method !== 'GET' || request.mode !== 'navigate' || request.destination !== 'document') return;
  if (request.url === program.url) {
    event.respondWith(program.read());
    return;
  }
  // Exact URLs only. Leave login callbacks, handoff tokens, subresources,
  // integrations and APIs alone. An HTTP error is still a server response.
  if (request.url === scope || request.url === new URL('index.html', scope).href) {
    event.respondWith(fetch(request).catch(() => program.read()));
  }
});

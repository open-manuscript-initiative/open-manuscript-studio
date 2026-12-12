import { kit, printCache } from './cache';

const scope = new URL(import.meta.env.BASE_URL, location.href).href;
const workerUrl = new URL('omi-offline-print.js', scope).href;
export const offlineProgram = printCache(scope);

async function registration() {
  const current = await navigator.serviceWorker.getRegistration(scope);
  if (!current) return;
  if (current.scope !== scope || [current.active, current.installing, current.waiting]
    .some(worker => worker && worker.scriptURL !== workerUrl)) {
    throw new Error('Another service worker controls Studio');
  }
  return current;
}

// An update can fail while a working older registration is still active.
// Check the actual worker as well as the cache of the current application.
function currentVersion(worker: ServiceWorker) {
  return new Promise<boolean>((resolve, reject) => {
    const channel = new MessageChannel();
    const timeout = window.setTimeout(() => {
      channel.port1.close();
      reject(new Error('Offline worker did not answer'));
    }, 5000);
    channel.port1.onmessage = event => {
      window.clearTimeout(timeout);
      channel.port1.close();
      resolve(event.data === kit.digest);
    };
    worker.postMessage('omi-offline-print/version', [channel.port2]);
  });
}

export async function offlinePrintState() {
  const worker = (await registration())?.active;
  if (!worker) return 'off';
  if (!await currentVersion(worker)) return 'outdated';
  return offlineProgram.read().then(() => 'ready' as const, () => 'outdated' as const);
}

function activated(worker: ServiceWorker) {
  return new Promise<void>((resolve, reject) => {
    const timeout = window.setTimeout(() => finish(false), 75_000);
    function finish(ok: boolean) {
      window.clearTimeout(timeout);
      worker.removeEventListener('statechange', check);
      if (ok) resolve();
      else reject(new Error('Offline printing failed to install'));
    }
    function check() {
      if (worker.state === 'activated' || worker.state === 'redundant') finish(worker.state === 'activated');
    }
    worker.addEventListener('statechange', check);
    check();
  });
}

export async function enableOfflinePrinting() {
  await registration(); // Never replace a different application worker.
  const current = await navigator.serviceWorker.register(workerUrl, { scope, updateViaCache: 'none' });
  const worker = current.installing ?? current.waiting ?? current.active;
  if (!worker || worker.scriptURL !== workerUrl) throw new Error('No print worker');
  await activated(worker);
  if (!await currentVersion(worker)) throw new Error('Pending print program update');
  // A browser may evict CacheStorage while retaining the registration.
  await offlineProgram.read().catch(() => offlineProgram.install());
}

export async function removeOfflinePrinting() {
  const current = await registration();
  if (current?.installing || current?.waiting) throw new Error('Installation in progress');
  if (current && !await current.unregister()) throw new Error('Unable to remove print worker');
  await offlineProgram.clear(true);
}

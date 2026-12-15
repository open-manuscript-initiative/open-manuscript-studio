import { randomUUID } from 'node:crypto';
import { isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from '@playwright/test';
import { createServer } from 'vite';
import { runBrowserScenario } from './browser.mjs';
import { validateBrowserResult } from './contract.mjs';
import { createPdfVerifier } from './verify.mjs';
import { validateLoopbackOrigin } from '../lcc-load/contract.mjs';

const repository = fileURLToPath(new URL('../../', import.meta.url));
const ORIGIN = 'http://127.0.0.1:5317';
const send = value => new Promise((resolveSent, reject) => {
  if (!process.connected) { reject(new Error('LCC_BROWSER_PARENT_DISCONNECTED')); return; }
  process.send(value, error => error ? reject(new Error('LCC_BROWSER_PARENT_DISCONNECTED')) : resolveSent());
});

export function validateInstruction(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value) ||
      !/^[a-f0-9]{24}$/.test(value.runId) || !['local', 'shared'].includes(value.mode) ||
      value.type !== 'run' || value.origin !== ORIGIN || !/^[a-f0-9-]{36}$/.test(value.documentId) ||
      !/^[a-f0-9]{40}$/.test(value.sourceCommit) || !isAbsolute(value.browserExecutable ?? '') ||
      !isAbsolute(value.verificationDirectory ?? '') || !Array.isArray(value.accounts) || value.accounts.length !== 2) {
    throw new Error('LCC_BROWSER_INSTRUCTION_INVALID');
  }
  validateLoopbackOrigin(value.apiOrigin);
  const ws = new URL(value.wsUrl);
  if (ws.protocol !== 'ws:' || ws.hostname !== '127.0.0.1' || !ws.port || ws.username || ws.password || ws.search || ws.hash) {
    throw new Error('LCC_BROWSER_WEBSOCKET_INVALID');
  }
  for (const [index, account] of value.accounts.entries()) {
    if (account.role !== ['owner', 'editor'][index] || !/^[a-f0-9-]{36}$/.test(account.userId) ||
        typeof account.email !== 'string' || !/^[a-z0-9-]+@example\.test$/.test(account.email) ||
        typeof account.password !== 'string' || account.password.length < 24 || account.password.length > 128) {
      throw new Error('LCC_BROWSER_ACCOUNT_INVALID');
    }
  }
  if (value.mode === 'local' ? !/^[a-f0-9]{64}$/.test(value.pairingCode) : value.pairingCode !== null) {
    throw new Error('LCC_BROWSER_PAIRING_INVALID');
  }
  return value;
}

async function main() {
  const runId = process.env.LCC_COLLABORATIVE_RUN_ID;
  if (!/^[a-f0-9]{24}$/.test(runId ?? '') || !process.send) throw new Error('LCC_BROWSER_CONFIG_INVALID');
  let browser, frontend, result, failed, membership, accepted = false;
  const cancellation = new AbortController();
  const stop = () => {
    cancellation.abort();
    membership?.reject(new Error('LCC_BROWSER_ABORTED'));
    // Closing the actual browser interrupts an outstanding Playwright wait.
    void browser?.close().catch(() => {});
  };
  process.once('SIGINT', stop); process.once('SIGTERM', stop); process.once('disconnect', stop);
  const timer = setTimeout(stop, 8 * 60 * 1000);
  const cleanup = { browserStopped: true, frontendStopped: true };
  try {
    const instruction = await new Promise((resolveInstruction, reject) => {
      const onMessage = value => {
        if (value?.type === 'editor-added' && membership) {
          if (value.requestId !== membership.id) { membership.reject(new Error('LCC_BROWSER_MEMBERSHIP_INVALID')); return; }
          membership.resolve(); membership = undefined; return;
        }
        if (value?.type !== 'run' || accepted) { reject(new Error('LCC_BROWSER_INSTRUCTION_INVALID')); stop(); return; }
        accepted = true;
        try { resolveInstruction(validateInstruction(value)); }
        catch (error) { reject(error); }
      };
      process.on('message', onMessage);
      cancellation.signal.addEventListener('abort', () => reject(new Error('LCC_BROWSER_ABORTED')), { once: true });
      void send({ type: 'ready', runId, pid: process.pid }).catch(reject);
    });
    if (instruction.runId !== runId) throw new Error('LCC_BROWSER_RUN_MISMATCH');
    cancellation.signal.throwIfAborted();
    // Vite is deliberately started in this isolated child, without inherited
    // database, session, proxy, native server or VITE_* deployment variables.
    process.env.VITE_COMMIT_SHA = instruction.sourceCommit.slice(0, 7);
    process.env.VITE_BUILD_NUMBER = '0';
    frontend = await createServer({ root: repository, logLevel: 'silent',
      cacheDir: join(instruction.verificationDirectory, 'vite-cache'),
      // The evidence run is pinned to one commit. A dev-server refresh while
      // lazy modules load would tear down both live editors and pending POSTs.
      server: { host: '127.0.0.1', port: 5317, strictPort: true, hmr: false, watch: null,
        proxy: { '/api': { target: instruction.apiOrigin, changeOrigin: false },
          '/collaboration/ws': { target: new URL(instruction.wsUrl).origin, ws: true } } } });
    cleanup.frontendStopped = false;
    await frontend.listen();
    browser = await chromium.launch({ executablePath: instruction.browserExecutable, headless: true });
    cleanup.browserStopped = false;
    const addEditor = async (documentId, editorId) => {
      if (documentId !== instruction.documentId || editorId !== instruction.accounts[1].userId || membership) {
        throw new Error('LCC_BROWSER_MEMBERSHIP_INVALID');
      }
      const id = randomUUID();
      const completion = new Promise((resolveAdded, reject) => { membership = { id, resolve: resolveAdded, reject }; });
      await send({ type: 'add-editor', requestId: id, runId });
      await completion;
    };
    result = await runBrowserScenario({ browser, origin: ORIGIN, mode: instruction.mode,
      accounts: instruction.accounts.map(account => ({ id: account.userId, email: account.email, password: account.password })),
      documentId: instruction.documentId, pairingCode: instruction.pairingCode, addEditor,
      verifyPdf: createPdfVerifier(instruction.verificationDirectory, cancellation.signal), signal: cancellation.signal });
    cancellation.signal.throwIfAborted();
    validateBrowserResult(result, instruction.mode);
  } catch (error) {
    failed = /^LCC_[A-Z0-9_]{1,70}$/.test(error?.message ?? '') ? error.message : 'LCC_BROWSER_SCENARIO_FAILED';
  } finally {
    try { if (browser) { await browser.close(); cleanup.browserStopped = true; } }
    catch { failed ??= 'LCC_BROWSER_SHUTDOWN_UNCONFIRMED'; }
    try { if (frontend) { await frontend.close(); cleanup.frontendStopped = true; } }
    catch { failed ??= 'LCC_FRONTEND_SHUTDOWN_UNCONFIRMED'; }
    clearTimeout(timer);
    process.off('SIGINT', stop); process.off('SIGTERM', stop); process.off('disconnect', stop);
  }
  await send({ type: 'result', runId, result: failed ? null : result, failure: failed ?? null, cleanup });
  // A controlled scenario failure is carried in the required result envelope.
  // Normal exit confirms this child's cleanup, not acceptance: the controller
  // rejects result.failure and reports a failed receipt/command exit status.
  process.disconnect();
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  main().catch(() => { process.exitCode = 1; process.disconnect?.(); });
}

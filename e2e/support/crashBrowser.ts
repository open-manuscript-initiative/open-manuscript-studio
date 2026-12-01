import { chromium, expect, type Browser, type Page } from '@playwright/test';
import { spawn, type ChildProcess } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

interface RunningBrowser {
  process: ChildProcess;
  exited: Promise<void>;
  browser?: Browser;
}

/** Own a separate Chromium process and real profile. Do not send further
 * Playwright commands to a crashed browser or reuse its protocol session.
 * The profile survives until the independent replacement process reads it. */
export async function createCrashBrowser() {
  const profile = await mkdtemp(join(tmpdir(), 'omi-recovery-'));
  let running: RunningBrowser | undefined;
  async function terminate(): Promise<void> {
    const current = running;
    if (!current) return;
    if (current.process.pid && current.process.exitCode === null && current.process.signalCode === null) {
      // On POSIX kill the whole independently spawned Chromium process group.
      if (process.platform === 'win32') current.process.kill('SIGKILL');
      else process.kill(-current.process.pid, 'SIGKILL');
    }
    await current.exited;
    // The CDP transport closes with the browser. Do not await browser.close()
    // on a connection whose target has been forcibly terminated.
    running = undefined;
  }
  async function start(): Promise<Page> {
    if (running) throw new Error('Crash browser is already running');
    const portFile = join(profile, 'DevToolsActivePort');
    await rm(portFile, { force: true });
    const child = spawn(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || chromium.executablePath(), [
      '--headless=new', '--no-sandbox', '--disable-dev-shm-usage',
      '--no-first-run', '--no-default-browser-check', '--disable-background-networking',
      '--remote-debugging-address=127.0.0.1', '--remote-debugging-port=0',
      '--user-data-dir=' + profile, 'about:blank',
    ], { detached: process.platform !== 'win32', stdio: 'ignore' });
    let launchError: Error | undefined;
    const exited = new Promise<void>(resolve => {
      child.once('error', error => { launchError = error; resolve(); });
      child.once('exit', () => resolve());
    });
    const current: RunningBrowser = { process: child, exited };
    running = current;
    let endpoint = '';
    try {
      await expect.poll(async () => {
        if (launchError) throw launchError;
        if (child.exitCode !== null || child.signalCode !== null) throw new Error('Chromium exited before CDP was ready');
        const contents = await readFile(portFile, 'utf8').catch(() => '');
        const [port, path] = contents.trim().split(/\r?\n/);
        if (!/^\d+$/.test(port ?? '') || !path?.startsWith('/devtools/browser/')) return false;
        endpoint = 'ws://127.0.0.1:' + port + path;
        return true;
      }, { timeout: 10_000, message: 'Independent Chromium must publish its CDP endpoint' }).toBe(true);
      current.browser = await chromium.connectOverCDP(endpoint, { timeout: 5_000 });
      const context = current.browser.contexts()[0];
      if (!context) throw new Error('Persistent Chromium context missing');
      const page = context.pages()[0] ?? await context.newPage();
      await page.setViewportSize({ width: 1440, height: 900 });
      // This context came from CDP, not the Playwright test baseURL fixture.
      // All application navigations are supplied as absolute URLs.
      return page;
    } catch (error) {
      await terminate();
      throw error;
    }
  }
  return {
    start,
    async crash() {
      if (!running?.process.pid) throw new Error('No Chromium process to terminate');
      const current = running;
      await terminate();
      if (current.process.signalCode !== 'SIGKILL' && process.platform !== 'win32') {
        throw new Error('Expected forced Chromium process termination, got ' + current.process.signalCode);
      }
    },
    async dispose() {
      await terminate();
      await rm(profile, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
    },
  };
}

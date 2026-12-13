import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { lstat, readFile, realpath } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { isAbsolute, join } from 'node:path';
import { promisify } from 'node:util';
import { chromium } from '@playwright/test';
import { isolatedEnvironment } from '../lcc-load/postgres.mjs';

const execute = promisify(execFile);
const require = createRequire(import.meta.url);

export async function fileDigest(path, maximumBytes = 512 * 1024 * 1024) {
  const info = await lstat(path);
  if (!info.isFile() || info.isSymbolicLink() || info.size < 1 || info.size > maximumBytes) {
    throw new Error('LCC_TOOL_FILE_INVALID');
  }
  const hash = createHash('sha256');
  let bytes = 0;
  for await (const chunk of createReadStream(path)) {
    bytes += chunk.length;
    if (bytes > maximumBytes) throw new Error('LCC_TOOL_FILE_INVALID');
    hash.update(chunk);
  }
  if (bytes !== info.size) throw new Error('LCC_TOOL_CHANGED');
  return hash.digest('hex');
}

async function versionCommand(command, args) {
  try {
    const result = await execute(command, args, { env: isolatedEnvironment(),
      timeout: 10000, maxBuffer: 16 * 1024 });
    return (result.stdout || result.stderr).trim();
  } catch { throw new Error('LCC_TOOL_UNAVAILABLE'); }
}

/** Both arms use one installed dependency tree and the lock-selected browser.
 * Paths remain private controller inputs; only identities enter the receipt.
 */
export async function processingTools(repository) {
  const directory = join(repository, 'benchmark-results/lcc-processing-tools');
  const lockPath = join(directory, 'package-lock.json');
  const lock = JSON.parse(await readFile(lockPath, 'utf8'));
  const packagePath = join(directory, 'node_modules/@vivliostyle/cli/package.json');
  const packageInfo = JSON.parse(await readFile(packagePath, 'utf8'));
  if (packageInfo.name !== '@vivliostyle/cli' || packageInfo.version !== '11.0.4' ||
      lock.packages?.['node_modules/@vivliostyle/cli']?.version !== '11.0.4' ||
      lock.packages?.['']?.dependencies?.['@vivliostyle/cli'] !== '11.0.4') {
    throw new Error('LCC_RENDERER_IDENTITY_MISMATCH');
  }
  const cli = await realpath(join(directory, 'node_modules/@vivliostyle/cli/dist/cli.js'));
  const frontendLock = JSON.parse(await readFile(join(repository, 'package-lock.json'), 'utf8'));
  const playwrightVersion = require('playwright/package.json').version;
  if (playwrightVersion !== frontendLock.packages?.['node_modules/playwright']?.version ||
      require('playwright-core/package.json').version !== frontendLock.packages?.['node_modules/playwright-core']?.version) {
    throw new Error('LCC_BROWSER_LOCK_MISMATCH');
  }
  const browser = await realpath(chromium.executablePath());
  const chromiumOutput = await versionCommand(browser, ['--version']);
  const chromiumVersion = chromiumOutput.match(/^(?:Chromium|Google Chrome(?: for Testing)?) ([0-9]+\.[0-9]+\.[0-9]+\.[0-9]+)/)?.[1];
  const browsersPath = join(require.resolve('playwright-core/package.json'), '..', 'browsers.json');
  const expectedBrowser = JSON.parse(await readFile(browsersPath, 'utf8')).browsers.find(entry => entry.name === 'chromium');
  if (!chromiumVersion || expectedBrowser?.browserVersion !== chromiumVersion) throw new Error('LCC_BROWSER_VERSION_MISMATCH');
  const qpdf = await realpath('/usr/bin/qpdf');
  const pdftotext = await realpath('/usr/bin/pdftotext');
  const qpdfVersion = (await versionCommand(qpdf, ['--version'])).split('\n')[0];
  const pdftotextVersion = (await versionCommand(pdftotext, ['-v'])).split('\n')[0];
  if (!/^qpdf version [0-9.]+$/.test(qpdfVersion) || !/^pdftotext version [0-9.]+$/.test(pdftotextVersion)) {
    throw new Error('LCC_VERIFIER_IDENTITY_MISMATCH');
  }
  const fontPath = await versionCommand('/usr/bin/fc-match', ['-f', '%{file}', 'serif']);
  if (!isAbsolute(fontPath) || fontPath.includes('\n')) throw new Error('LCC_FONT_IDENTITY_UNAVAILABLE');
  const identity = {
    rendererVersion: '11.0.4', rendererLockSha256: await fileDigest(lockPath, 32 * 1024 * 1024),
    rendererEntrySha256: await fileDigest(cli, 32 * 1024 * 1024),
    chromiumVersion, chromiumSha256: await fileDigest(browser), playwrightVersion,
    qpdfVersion, qpdfSha256: await fileDigest(qpdf),
    pdftotextVersion, pdftotextSha256: await fileDigest(pdftotext),
    serifFontSha256: await fileDigest(await realpath(fontPath), 64 * 1024 * 1024),
  };
  return { identity, cli, browser };
}

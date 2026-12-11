import { readFile, realpath, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { chromium } from '@playwright/test';

const require = createRequire(import.meta.url);
const output = process.argv[2];
if (!output || process.argv.length !== 3) throw new Error('Expected browser identity output path.');
const lock = JSON.parse(await readFile(new URL('../package-lock.json', import.meta.url), 'utf8'));
const version = require('playwright/package.json').version;
if (version !== lock.packages['node_modules/playwright']?.version ||
    require('playwright-core/package.json').version !== lock.packages['node_modules/playwright-core']?.version) {
  throw new Error('Playwright browser launcher does not match the repository lock.');
}
// Use the lock-selected full Chromium, never a floating runner Chrome.
const executable = await realpath(chromium.executablePath());
const browser = await chromium.launch({ executablePath: executable });
try {
  const identity = { executable, version: browser.version(), playwrightVersion: version };
  await writeFile(output, JSON.stringify(identity, null, 2) + '\n', { flag: 'wx' });
  console.log('Locked Playwright Chromium launches successfully: ' + identity.version);
} finally {
  await browser.close();
}

import { defineConfig } from '@playwright/test';
import base from './playwright.config';

const target = process.env.OMI_RELEASE_BROWSER;
const executablePath = process.env.OMI_RELEASE_BROWSER_PATH;
if (!target || !/^(?:chrome|edge)-(?:current|previous)$|^firefox-current$/.test(target) || !executablePath) {
  throw new Error('Select a vendor browser installed by scripts/install-release-browser.py.');
}
const firefox = target === 'firefox-current';

export default defineConfig({
  ...base,
  reporter: 'list',
  retries: 0,
  workers: 1,
  timeout: 90_000,
  projects: [{
    name: target,
    testMatch: [/reference-manuscript-lifecycle\.spec\.ts$/, /release-recovery\.spec\.ts$/, /import-opening\.spec\.ts$/],
    grep: /opens, edits, saves|exports release-compatible|restored after a browser reload|canonical Word fixture: imported underline/,
    use: {
      browserName: firefox ? 'firefox' : 'chromium',
      channel: firefox ? 'moz-firefox' : target.startsWith('edge') ? 'msedge' : 'chrome',
      launchOptions: {
        executablePath,
        proxy: { server: 'http://127.0.0.1:9', bypass: '127.0.0.1,localhost' },
      },
      viewport: { width: 1440, height: 900 },
      video: 'off',
    },
  }],
});

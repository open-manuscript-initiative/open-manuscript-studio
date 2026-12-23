import { defineConfig, devices } from '@playwright/test';
import base from './playwright.config';

// Linux WebKit emulation covers browser/UI regressions, not Xcode linking,
// WKWebView bridges, Apple signing, real iOS keyboards or provider behavior.
// Keep these cases separate so existing Chromium suites retain their scope.
export default defineConfig({
  ...base,
  testMatch: '**/ios-webkit.smoke.ts',
  projects: [
    { name: 'iphone-webkit', use: { ...devices['iPhone 13'], browserName: 'webkit' } },
    { name: 'ipad-webkit', use: { ...devices['iPad (gen 7)'], browserName: 'webkit' } },
    { name: 'ipad-landscape-webkit', use: { ...devices['iPad (gen 7) landscape'], browserName: 'webkit' } },
  ],
  retries: 0,
});

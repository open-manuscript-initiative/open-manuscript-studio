import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { expect, type Locator, type Page } from '@playwright/test';
import type { OmiPublicationBuild } from '../../src/model/publicationBuild';

const digest = (value: string | Buffer) => createHash('sha256').update(value).digest('hex');

export async function download(page: Page, button: Locator) {
  await expect(button).toBeVisible();
  const [item] = await Promise.all([page.waitForEvent('download'), button.click()]);
  const path = await item.path();
  return { fileName: item.suggestedFilename(), path, bytes: await readFile(path) };
}

type Declaration = {
  sha256: string;
  fonts: { family: string; versions: number[] }[];
  missingFamilies: number;
  icc: { version: string; sha256: string } | null;
  reference: 'none' | 'fonts-and-icc';
};

/** Bind the receipt to the actual three downloads and the intercepted upload.
 * Check the complete record so a credential, raw reference or unrelated
 * provider inventory cannot enter it unnoticed. */
export async function checkPdfDownloads(page: Page, panel: Locator, provider: 'personal' | 'institutional',
    transfer: { input: string; html: string }, view: 'publication' | 'editorial', declaration?: Declaration) {
  const prefix = provider === 'personal' ? 'personal-pdf' : 'inst-pdf';
  const artifact = await download(page, panel.getByRole('button', { name: /^Download document/ }));
  const sidecar = await download(page, panel.getByRole('button', { name: 'Download verification JSON' }));
  const receipt = await download(page, panel.getByTestId(prefix + '-environment-download'));
  expect(sidecar.fileName).toBe(artifact.fileName + '.omi-build.json');
  expect(receipt.fileName).toBe(artifact.fileName + '.omi-environment.json');
  const build = JSON.parse(sidecar.bytes.toString()) as OmiPublicationBuild;
  expect(Object.keys(build).sort()).toEqual([
    'createdAt', 'generator', 'id', 'manuscript', 'model', 'output', 'profile', 'rendererInput', 'version',
  ]);
  expect(build.model).toBe('omi-publication-build');
  expect(build.version).toBe('0.1.0');
  expect(build.output.digest.value).toBe(digest(artifact.bytes));
  expect(build.rendererInput?.digest.value).toBe(digest(transfer.html));
  const decoded = JSON.parse(receipt.bytes.toString());
  expect(receipt.bytes.toString()).toBe(JSON.stringify(decoded, null, 2) + '\n');
  const { receiptSha256, ...fields } = decoded;
  expect(receiptSha256).toBe(digest(JSON.stringify(fields)));
  expect(fields).toEqual({
    protocol: 'omi-pdf-environment-receipt/1', provider, view, buildId: build.id,
    buildSha256: digest(sidecar.bytes), requestSha256: transfer.input,
    rendererInputSha256: digest(transfer.html), pdfSha256: digest(artifact.bytes),
    renderer: 'vivliostyle-cli', rendererVersion: '11.0.4',
    declarationSha256: declaration?.sha256 ?? null, fonts: declaration?.fonts ?? [],
    missingFamilies: declaration?.missingFamilies ?? null, incomplete: false,
    substitutionAccepted: !declaration || declaration.missingFamilies > 0,
    reference: declaration?.reference ?? 'none',
    printPreset: { standard: 'pdfx-4', condition: 'fogra51', icc: declaration?.icc ?? null },
    iccApplied: false,
  });
  const storage = await page.evaluate(() => JSON.stringify([localStorage, sessionStorage]));
  expect(storage).not.toContain(receiptSha256);
  return { artifact, sidecar, receipt, build, storage };
}

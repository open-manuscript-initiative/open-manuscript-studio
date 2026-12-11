import { expect, test, type Page } from '@playwright/test';
import { installMockStudioApi, signInToStudio } from './support/mockStudioApi';

const endpoint = 'http://127.0.0.1:43871';
const code = 'a'.repeat(64);
const specimen = Buffer.from('%PDF-1.7\nSynthetic transport specimen\n%%EOF\n');

async function openImport(page: Page) {
  await installMockStudioApi(page);
  await signInToStudio(page);
  await page.getByRole('button', {name: /^New OMI study/}).click();
  await page.getByRole('button', {name: 'Manuscript menu', exact:true}).click();
  await page.getByRole('dialog', {name: 'Manuscript menu'})
    .getByRole('button', {name:'Document', exact:true}).click();
  const destination = page.getByLabel('PDF import processing location');
  await expect(destination).toHaveValue('workstation');
  return page.locator('input[type="file"][accept^=".pdf"]');
}

test('LCC-04: PDF import defaults to the paired workstation, with source review and no hosted upload', async ({page}) => {
  const input = await openImport(page);
  let remotePosts = 0;
  let localPosts = 0;
  await page.route('**/api/import/pdf**', route => {
    remotePosts++;
    return route.abort();
  });
  const headers = {
    'Access-Control-Allow-Origin': new URL(page.url()).origin,
    'Access-Control-Allow-Headers': 'authorization,content-type',
    'Access-Control-Allow-Methods': 'POST,GET,OPTIONS',
    'Access-Control-Allow-Private-Network': 'true',
  };
  await page.route(endpoint + '/**', async route => {
    const request = route.request();
    if (request.method() === 'OPTIONS') return route.fulfill({status:204, headers});
    expect(request.headers().authorization).toBe('Bearer ' + code);
    expect(request.headers().cookie).toBeUndefined();
    const url = new URL(request.url());
    if (url.pathname === '/capability') return route.fulfill({headers, body:'omi-workstation-pdf/1'});
    localPosts++;
    expect(url.pathname).toBe('/import/pdf');
    expect(url.searchParams.get('fileName')).toBe('Tanulmány.pdf');
    expect(request.postDataBuffer()).toEqual(specimen);
    return route.fulfill({headers, json:{result:{
      source:{fileName:'Tanulmány.pdf', pageCount:1, kind:'text'},
      title:'Local reconstructed manuscript',
      blocks:[{kind:'paragraph', text:'Local scholarly paragraph.', page:1, confidence:0.88}],
      warnings:[{code:'pdf-text-reconstruction-review', message:'Review text reconstruction.'}],
      stats:{headings:0, paragraphs:1, footnotes:0, removedRunningHeaders:0},
    }}});
  });
  await input.setInputFiles({name:'Tanulmány.pdf', mimeType:'application/pdf', buffer:specimen});
  const chooser = page.getByRole('dialog', {name:'PDF processing'});
  await chooser.getByLabel('Pairing code').fill(code);
  await chooser.getByRole('button', {name:'Use this computer'}).click();
  const review = page.getByRole('region', {name:'Review import source', exact:true});
  await expect(review).toBeVisible();
  await expect(page.getByRole('tab', {name:'Local reconstructed manuscript', exact:true})).toHaveCount(0);
  await review.getByRole('combobox', {name:'Import purpose'}).selectOption('own-work');
  await review.getByRole('button', {name:'Create manuscript', exact:true}).click();
  await expect(page.locator('section.editor')).toContainText('Local scholarly paragraph.');
  await expect(page.getByRole('tab', {name:'Local reconstructed manuscript', exact:true})).toBeVisible();
  expect(localPosts).toBe(1);
  expect(remotePosts).toBe(0);
});

test('LCC-04: choosing a server in the pairing dialog cannot upload a local-only import', async ({page}) => {
  const input = await openImport(page);
  let remote = 0;
  await page.route('**/api/import/pdf**', route => {
    remote++;
    return route.abort();
  });
  await input.setInputFiles({name:'local.pdf', mimeType:'application/pdf', buffer:specimen});
  const chooser = page.getByRole('dialog', {name:'PDF processing'});
  await chooser.getByRole('button', {name:'Use Studio server for this tab'}).click();
  await expect(page.getByText('This operation requires the selected local workstation. No file was uploaded.', {exact:true})).toBeVisible();
  await expect(page.getByRole('region', {name:'Review import source', exact:true})).toHaveCount(0);
  expect(remote).toBe(0);
});

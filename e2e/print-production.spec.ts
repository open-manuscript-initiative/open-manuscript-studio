import { test, expect, type Page } from '@playwright/test';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { installMockStudioApi, signInToStudio } from './support/mockStudioApi';

if (process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH)
  test.use({ launchOptions: { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH } });

// Valid one-page transport specimen. Actual ICC conversion remains in the worker tool tests.
function previewPdf() {
  const objects = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 420 595] /Resources << >> /Contents 4 0 R >>',
    '<< /Length 0 >>\nstream\n\nendstream'];
  let pdf = '%PDF-1.3\n'; const offsets = [0];
  objects.forEach((object,i) => { offsets.push(Buffer.byteLength(pdf)); pdf += `${i+1} 0 obj\n${object}\nendobj\n`; });
  const xref = Buffer.byteLength(pdf);
  pdf += `xref\n0 5\n0000000000 65535 f \n${offsets.slice(1).map(n => `${String(n).padStart(10,'0')} 00000 n \n`).join('')}trailer\n<< /Size 5 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(pdf);
}
async function openPanel(page: Page) {
  await installMockStudioApi(page); await signInToStudio(page);
  await page.getByRole('button',{name:/^New OMI study/}).click();
  await page.evaluate(async () => {
    const {useStudioStore}=await import('/src/app/useStudioStore.ts');
    useStudioStore.getState().setTitle('Press specimen'); useStudioStore.getState().checkpoint('manual');
  });
  await page.getByRole('button',{name:'Manuscript menu',exact:true}).first().click();
  const menu=page.getByRole('dialog',{name:'Manuscript menu',exact:true});
  await menu.getByRole('button',{name:'Publication editor',exact:true}).click();
  await menu.locator('button[aria-controls="publication-style-ribbon-panel-export"]').click();
  return {menu, group:menu.getByRole('group',{name:'Press output and inks',exact:true})};
}
async function savedState(page: Page) {
  return page.evaluate(async () => {
    const {useStudioStore}=await import('/src/app/useStudioStore.ts');
    return JSON.stringify(useStudioStore.getState().manuscript);
  });
}
function reply(settings: Record<string, unknown>, badDigest = false) {
  const pdf = previewPdf();
  return {pdf:pdf.toString('base64'),report:{protocol:'omi-press-pdf/1',
    pdfSha256:badDigest ? '0'.repeat(64) : createHash('sha256').update(pdf).digest('hex'),
    iccSha256:'a'.repeat(64),standard:settings.standard,settings:Object.fromEntries(Object.entries(settings).reverse()),
    engine:{version:'10.05.1'},structuralChecks:'passed',independentPdfXValidation:'not-run',
    pages:[{trimMm:[148,210],bleedMm:3}],embeddedFontCount:1,spotPlates:['OMI Red'],
  }};
}
for (const badDigest of [false,true]) {
  test(`press settings stay draft and ${badDigest ? 'a mismatched artifact is rejected' : 'the reviewed PDF is finalized without rendering again'}`, async ({page}) => {
    const {menu,group}=await openPanel(page);
    const original = await savedState(page);
    await group.getByRole('combobox',{name:'Finished page format',exact:true}).selectOption('a5');
    await group.getByRole('button',{name:'Add ink',exact:true}).click();
    await group.getByRole('combobox',{name:'Ink type',exact:true}).selectOption('spot');
    await group.getByLabel('Ink name',{exact:true}).fill('OMI Red');
    await group.getByLabel('Overprint this ink',{exact:true}).check();
    const controls=group.getByRole('group',{name:'Additional printer marks',exact:true});
    await controls.getByLabel('Registration targets',{exact:true}).check();
    await controls.getByLabel('CMYK 100% / 50% and named spot color patches',{exact:true}).check();
    await controls.getByLabel('Gray step wedge (0–100% K)',{exact:true}).check();
    await controls.getByRole('button',{name:'Add fold mark',exact:true}).click();
    await group.getByRole('combobox',{name:'Requested screening',exact:true}).selectOption('hybrid');
    await group.getByLabel('AM screen ruling (lpi)',{exact:true}).fill('175');
    await group.getByLabel('FM / minimum dot size (µm)',{exact:true}).fill('20');
    expect(await savedState(page)).toBe(original);
    let requests=0;
    await page.route('**/api/publication/render/press',async route => {
      requests++;
      const {html,settings}=route.request().postDataJSON();
      expect(html).toContain('148mm 210mm'); expect(html).toContain('bleed: 3mm');
      expect(settings.inks[0].name).toBe('OMI Red');
      expect(settings.marks).toMatchObject({registrationMarks:true,colorBars:true,grayScale:true,foldMarks:[{axis:'vertical',positionMm:74}]});
      expect(settings.screening).toMatchObject({method:'hybrid',frequencyLpi:175,dotSizeUm:20});
      await route.fulfill({json:reply(settings,badDigest)});
    });
    await group.getByRole('button',{name:'Prepare print preview',exact:true}).click();
    if(badDigest) {
      await expect(group.getByRole('alert')).toContainText('Press PDF digest mismatch');
      await expect(group.getByRole('button',{name:'Finalize settings and prepare package',exact:true})).toHaveCount(0);
      expect(await savedState(page)).toBe(original);
    } else {
      const review = group.getByRole('region',{name:'Review press output',exact:true});
      await expect(review).toBeVisible();
      const pdfUrl = await review.locator('iframe').getAttribute('src'); expect(pdfUrl).toMatch(/^blob:/);
      const previewBytes = await page.evaluate(async url => Array.from(new Uint8Array(await (await fetch(url!)).arrayBuffer())),pdfUrl);
      expect(Buffer.from(previewBytes)).toEqual(previewPdf());
      await expect(review).toContainText('Not run'); await expect(review).toContainText('publication.pdf');
      await expect(menu.getByRole('button',{name:/^Download document/})).toHaveCount(0);
      expect(await savedState(page)).toBe(original);
      // Confirm-only flow is also usable in a compact desktop window.
      await page.setViewportSize({width:800,height:900});
      await review.getByRole('button',{name:'Finalize settings and prepare package',exact:true}).click();
      await expect(menu.getByRole('button',{name:/^Download document/})).toBeVisible();
      const saved=await page.evaluate(async () => {
        const {useStudioStore}=await import('/src/app/useStudioStore.ts');
        const {getAppliedPublicationTemplate}=await import('/src/model/publicationTemplates.ts');
        return getAppliedPublicationTemplate(useStudioStore.getState().manuscript)?.style;
      });
      expect(saved?.page.width).toBe(148); expect(saved?.page.height).toBe(210);
      expect(saved?.printProduction?.inks[0]).toMatchObject({name:'OMI Red',kind:'spot',overprint:true});
      expect(saved?.printProduction?.marks?.registrationMarks).toBe(true);
      expect(saved?.printProduction?.screening).toMatchObject({method:'hybrid',frequencyLpi:175,dotSizeUm:20});
      const pending=page.waitForEvent('download');
      await menu.getByRole('button',{name:/^Download document/}).click();
      const download=await pending;
      expect(download.suggestedFilename()).toMatch(/\.pdfx-4\.zip$/);
      const bytes=await readFile((await download.path())!);
      expect(bytes.includes(previewPdf())).toBe(true);
      expect(bytes.includes(Buffer.from('print-report.json'))).toBe(true);
      expect(bytes.includes(Buffer.from('print-job.json'))).toBe(true);
      expect(bytes.includes(Buffer.from('175 lpi'))).toBe(true);
      expect(bytes.includes(Buffer.from('NOT been applied to this PDF'))).toBe(true);
      await expect(menu.getByRole('button',{name:'Download verification JSON',exact:true})).toBeVisible();
    }
    expect(requests).toBe(1);
  });
}

test('editing settings, closing the preview and changing the manuscript invalidate review without saving settings', async ({page}) => {
  const {group}=await openPanel(page); const original=await savedState(page);
  await page.route('**/api/publication/render/press',async route => route.fulfill({json:reply(route.request().postDataJSON().settings)}));
  const preview=group.getByRole('button',{name:'Prepare print preview',exact:true});
  const finalize=group.getByRole('button',{name:'Finalize settings and prepare package',exact:true});
  await preview.click(); await expect(finalize).toBeVisible();
  const oldUrl=await group.locator('iframe').getAttribute('src');
  await group.getByLabel('Bleed (mm)',{exact:true}).fill('4'); await expect(finalize).toHaveCount(0);
  expect(await savedState(page)).toBe(original);
  expect(await page.evaluate(async url => { try { await fetch(url!); return false; } catch { return true; } },oldUrl)).toBe(true);
  await preview.click(); await expect(finalize).toBeVisible();
  await group.getByRole('combobox',{name:'Requested screening',exact:true}).selectOption('fm');
  await expect(finalize).toHaveCount(0); expect(await savedState(page)).toBe(original);
  await expect(group.getByLabel('AM screen ruling (lpi)',{exact:true})).toHaveCount(0);
  await group.getByLabel('Registration targets',{exact:true}).check();
  await preview.click(); await expect(finalize).toBeVisible();
  await group.getByRole('button',{name:'Close preview and continue editing',exact:true}).click();
  await expect(finalize).toHaveCount(0); expect(await savedState(page)).toBe(original);
  await preview.click(); await expect(finalize).toBeVisible();
  await page.evaluate(async () => { const {useStudioStore}=await import('/src/app/useStudioStore.ts'); useStudioStore.getState().setTitle('Changed during review'); });
  await expect(finalize).toHaveCount(0);
});

test('a response for a document changed during rendering cannot enable finalization', async ({page}) => {
  const {group}=await openPanel(page);
  let release!: () => void; const held=new Promise<void>(resolve => { release=resolve; });
  await page.route('**/api/publication/render/press',async route => { await held; await route.fulfill({json:reply(route.request().postDataJSON().settings)}); });
  const request=page.waitForRequest('**/api/publication/render/press');
  await group.getByRole('button',{name:'Prepare print preview',exact:true}).click(); await request;
  await page.evaluate(async () => { const {useStudioStore}=await import('/src/app/useStudioStore.ts'); useStudioStore.getState().setTitle('Changed during render'); });
  release();
  await expect(group.getByRole('button',{name:'Prepare print preview',exact:true})).toBeEnabled();
  await expect(group.getByRole('button',{name:'Finalize settings and prepare package',exact:true})).toHaveCount(0);
});

test('ink previews follow RGB selection, manual CMYK and per-ink reset through press export', async ({page}) => {
  const {group}=await openPanel(page);
  const original=await savedState(page);
  const colors=[
    {rgb:'#ff0000', css:'rgb(255, 0, 0)', cmyk:[0,100,100,0]},
    {rgb:'#00ffff', css:'rgb(0, 255, 255)', cmyk:[100,0,0,0]},
    {rgb:'#0000ff', css:'rgb(0, 0, 255)', cmyk:[100,100,0,0]},
    {rgb:'#00ff00', css:'rgb(0, 255, 0)', cmyk:[100,0,100,0]},
  ];
  const rows=group.locator('.print-production-ink');
  for (const [index,color] of colors.entries()) {
    await group.getByRole('button',{name:'Add ink',exact:true}).click();
    const row=rows.nth(index);
    // Every new ink must already match its own generated source, before selection.
    const source=await row.getByLabel('Source RGB color',{exact:true}).inputValue();
    const initialCss=`rgb(${[1,3,5].map(offset => parseInt(source.slice(offset,offset+2),16)).join(', ')})`;
    await expect(row.locator('span[style]')).toHaveCSS('background-color',initialCss);
    await row.getByLabel('Source RGB color',{exact:true}).fill(color.rgb);
    await expect(row.locator('span[style]')).toHaveCSS('background-color',color.css);
    for (const [j,channel] of ['C','M','Y','K'].entries())
      await expect(row.getByLabel(`${channel} (%)`,{exact:true})).toHaveValue(String(color.cmyk[j]));
  }
  // An intentional output mapping may differ from the RGB source.
  const cyan=rows.nth(1);
  await cyan.getByLabel('C (%)',{exact:true}).fill('25');
  await expect(cyan.locator('span[style]')).toHaveCSS('background-color','rgb(191, 255, 255)');
  await expect(cyan.getByLabel('Source RGB color',{exact:true})).toHaveValue('#00ffff');
  await cyan.getByRole('button',{name:'Reset CMYK from RGB',exact:true}).click();
  await expect(cyan.locator('span[style]')).toHaveCSS('background-color',colors[1].css);
  await expect(rows.nth(0).locator('span[style]')).toHaveCSS('background-color',colors[0].css);
  // Spot alternate colors remain editable; changing type, name or overprint does not reset them.
  const blue=rows.nth(2);
  await blue.getByRole('combobox',{name:'Ink type',exact:true}).selectOption('spot');
  await blue.getByLabel('C (%)',{exact:true}).fill('40.25');
  await blue.getByLabel('Ink name',{exact:true}).fill('Custom Blue');
  await blue.getByLabel('Overprint this ink',{exact:true}).check();
  await expect(blue.getByLabel('C (%)',{exact:true})).toHaveValue('40.25');
  expect(await savedState(page)).toBe(original);
  let requests=0;
  await page.route('**/api/publication/render/press',async route => {
    requests++;
    const {settings}=route.request().postDataJSON();
    expect(settings.inks.map((ink: {cmyk: number[]}) => ink.cmyk)).toEqual([
      colors[0].cmyk,colors[1].cmyk,[40.25,100,0,0],colors[3].cmyk,
    ]);
    expect(settings.inks[2]).toMatchObject({name:'Custom Blue',kind:'spot',overprint:true});
    await route.fulfill({json:reply(settings)});
  });
  await group.getByRole('button',{name:'Prepare print preview',exact:true}).click();
  await expect(group.getByRole('region',{name:'Review press output',exact:true})).toBeVisible();
  expect(requests).toBe(1);
});

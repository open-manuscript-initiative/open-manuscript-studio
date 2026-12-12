import { installMockAndroidRuntime } from './support/mockAndroidRuntime';
import { openPublicationWorkspace, watchPublicationResizeErrors } from './support/publicationWorkspace';
import { test, expect, type Page } from '@playwright/test';
import { createHash } from 'node:crypto';
import { deflateSync } from 'node:zlib';
import { readFile } from 'node:fs/promises';
import { installMockStudioApi, signInToStudio } from './support/mockStudioApi';

if (process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH)
  test.use({ launchOptions: { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH } });

// Valid two-page transport specimen. Actual ICC conversion remains in the worker tool tests.
function previewPdf() {
  const blue = '0 0 1 rg 40 475 120 80 re f';
  const red = '1 0 0 rg 40 475 120 80 re f';
  const objects = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R 5 0 R] /Count 2 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 420 595] /Resources << >> /Contents 4 0 R >>',
    `<< /Length ${blue.length} >>\nstream\n${blue}\nendstream`,
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 420 595] /Resources << >> /Contents 6 0 R >>',
    `<< /Length ${red.length} >>\nstream\n${red}\nendstream`];
  let pdf = '%PDF-1.3\n'; const offsets = [0];
  objects.forEach((object,i) => { offsets.push(Buffer.byteLength(pdf)); pdf += `${i+1} 0 obj\n${object}\nendobj\n`; });
  const xref = Buffer.byteLength(pdf);
  pdf += `xref\n0 7\n0000000000 65535 f \n${offsets.slice(1).map(n => `${String(n).padStart(10,'0')} 00000 n \n`).join('')}trailer\n<< /Size 7 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(pdf);
}
async function openPanel(page: Page, prepare?: (page: Page) => Promise<void>) {
  await installMockStudioApi(page); await signInToStudio(page);
  await page.getByRole('button',{name:/^New OMI study/}).click();
  await page.evaluate(async () => {
    const {useStudioStore}=await import('/src/app/useStudioStore.ts');
    useStudioStore.getState().setTitle('Press specimen'); useStudioStore.getState().checkpoint('manual');
  });
  if (prepare) await prepare(page);
  const menu = await openPublicationWorkspace(page);
  await menu.locator('button[aria-controls="publication-style-ribbon-panel-export"]').click();
  return {menu, group:menu.getByRole('group',{name:'Press output and inks',exact:true})};
}
async function savedState(page: Page) {
  return page.evaluate(async () => {
    const {useStudioStore}=await import('/src/app/useStudioStore.ts');
    return JSON.stringify(useStudioStore.getState().manuscript);
  });
}
function reply(settings: Record<string, unknown>, badDigest = false, pdf = previewPdf(), pageCount = 2) {
  return {pdf:pdf.toString('base64'),report:{protocol:'omi-press-pdf/1',
    pdfSha256:badDigest ? '0'.repeat(64) : createHash('sha256').update(pdf).digest('hex'),
    iccSha256:'a'.repeat(64),standard:settings.standard,settings:Object.fromEntries(Object.entries(settings).reverse()),
    engine:{version:'10.05.1'},structuralChecks:'passed',independentPdfXValidation:'not-run',
    pages:Array.from({length:pageCount}, () => ({trimMm:[148,210],bleedMm:3})),embeddedFontCount:1,spotPlates:['OMI Red'],
  }};
}
for (const badDigest of [false,true]) {
  test(`press settings stay draft and ${badDigest ? 'a mismatched artifact is rejected' : 'the reviewed PDF is finalized without rendering again'}`, async ({page}) => {
    const {menu,group}=await openPanel(page);
    const checkResize = await watchPublicationResizeErrors(page);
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
      await expect(page.getByRole('dialog',{name:'Review press output',exact:true}).getByRole('alert')).toContainText('Press PDF digest mismatch');
      await expect(group.getByRole('button',{name:'Finalize settings and prepare package',exact:true})).toHaveCount(0);
      expect(await savedState(page)).toBe(original);
    } else {
      const review = page.getByRole('dialog',{name:'Review press output',exact:true});
      await expect(review).toBeVisible();
      await expect(review.locator('canvas')).toHaveAttribute('data-rendered','true');
      expect(await review.locator('canvas').evaluate(el => {
        const canvas=el as HTMLCanvasElement, data=canvas.getContext('2d')!.getImageData(0,0,canvas.width,canvas.height).data;
        return data.some((v,i) => i%4 !== 3 && v < 100);
      })).toBe(true);
      await review.screenshot({path:test.info().outputPath('press-preview.png')});
      const pdfUrl = await review.getByRole('link',{name:'Download preview PDF',exact:true}).getAttribute('href'); expect(pdfUrl).toMatch(/^blob:/);
      const previewBytes = await page.evaluate(async url => Array.from(new Uint8Array(await (await fetch(url!)).arrayBuffer())),pdfUrl);
      expect(Buffer.from(previewBytes)).toEqual(previewPdf());
      await expect(review).toContainText('Not run');
      const evidence = review.getByRole('region', { name: 'Press evidence overview' });
      await expect(evidence).toBeVisible();
      await expect(evidence).toContainText('Full independent PDF/X validation');
      await expect(evidence).toContainText('Not run');
      await expect(evidence).toContainText('not printer approval or a certificate');
      await evidence.getByText('Page formats and bleed (1)', { exact: true }).click();
      await expect(evidence).toContainText('PDF pages: 1–2');
      await evidence.getByText('Page formats and bleed (1)', { exact: true }).click();
      await review.locator('.print-production-preview-details > summary').click();
      await expect(review.locator('.print-production-preview-report')).toContainText('publication.pdf');
      await review.locator('.print-production-preview-details > summary').click();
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
      expect(bytes.includes(Buffer.from('print-validation.pdf'))).toBe(true);
      expect(bytes.includes(Buffer.from('printer-checks.json'))).toBe(true);
      expect(bytes.includes(Buffer.from('print-job.json'))).toBe(true);
      expect(bytes.includes(Buffer.from('175 lpi'))).toBe(true);
      expect(bytes.includes(Buffer.from('NOT been applied to this PDF'))).toBe(true);
      await expect(menu.getByRole('button',{name:'Download verification JSON',exact:true})).toBeVisible();
    }
    expect(requests).toBe(1);
    await checkResize();
  });
}

test('closing the preview revokes its PDF URL and allows draft settings to be edited without saving', async ({page}) => {
  const {group}=await openPanel(page); const original=await savedState(page);
  const checkResize = await watchPublicationResizeErrors(page);
  await page.route('**/api/publication/render/press',async route => route.fulfill({json:reply(route.request().postDataJSON().settings)}));
  const preview=group.getByRole('button',{name:'Prepare print preview',exact:true});
  const dialog=page.getByRole('dialog',{name:'Review press output',exact:true});
  await preview.click(); await expect(dialog.locator('canvas')).toHaveAttribute('data-rendered','true');
  const url=await dialog.getByRole('link',{name:'Download preview PDF',exact:true}).getAttribute('href');
  await dialog.getByRole('button',{name:'Close preview',exact:true}).click();
  await expect(dialog).toHaveCount(0);
  expect(await page.evaluate(async url => { try { await fetch(url!); return false; } catch { return true; } },url)).toBe(true);
  await group.getByLabel('Bleed (mm)',{exact:true}).fill('4');
  await group.getByRole('combobox',{name:'Requested screening',exact:true}).selectOption('fm');
  expect(await savedState(page)).toBe(original);
  await preview.click(); await expect(dialog.locator('canvas')).toHaveAttribute('data-rendered','true');
  await page.evaluate(async () => {
    const {useStudioStore}=await import('/src/app/useStudioStore.ts');
    const {stageAppliedPublicationStyle}=await import('/src/app/publicationTemplateActions.ts');
    const {loadPublicationStyle}=await import('/src/services/publicationStyleExport.ts');
    const style=loadPublicationStyle(useStudioStore.getState().manuscript);
    stageAppliedPublicationStyle({...style,page:{...style.page,width:175}});
  });
  await expect(dialog.getByRole('alert')).toContainText('changed');
  await expect(dialog.getByRole('button',{name:'Finalize settings and prepare package',exact:true})).toHaveCount(0);
  await checkResize();
});

test('progress is visible immediately and a changed source shows an error instead of a stale result', async ({page}) => {
  const {group}=await openPanel(page);
  let release!: () => void; const held=new Promise<void>(resolve => { release=resolve; });
  await page.route('**/api/publication/render/press',async route => { await held; await route.fulfill({json:reply(route.request().postDataJSON().settings)}).catch(() => {}); });
  const request=page.waitForRequest('**/api/publication/render/press');
  await group.getByRole('button',{name:'Prepare print preview',exact:true}).click(); await request;
  const dialog=page.getByRole('dialog',{name:'Review press output',exact:true});
  await expect(dialog).toBeVisible(); await expect(dialog.getByRole('status')).toContainText('Creating and checking');
  await page.evaluate(async () => { const {useStudioStore}=await import('/src/app/useStudioStore.ts'); useStudioStore.getState().setTitle('Changed during render'); });
  release();
  await expect(dialog.getByRole('alert')).toContainText('changed');
  await expect(dialog.locator('canvas')).toHaveCount(0);
});

test('a missing press worker is reported prominently and leaves the settings as drafts', async ({page}) => {
  const {group}=await openPanel(page); const original=await savedState(page);
  await page.route('**/api/publication/render/press',route => route.fulfill({status:503,json:{error:{code:'PRESS_OUTPUT_UNAVAILABLE'}}}));
  await group.getByRole('button',{name:'Prepare print preview',exact:true}).click();
  const dialog=page.getByRole('dialog',{name:'Review press output',exact:true});
  await expect(dialog.getByRole('alert')).toContainText('ICC profile');
  await expect(dialog.locator('canvas')).toHaveCount(0); expect(await savedState(page)).toBe(original);
});

test('rehydrating the same manuscript does not erase a completed preview and pages render without PDF plugins', async ({page}) => {
  const {group}=await openPanel(page);
  let release!: () => void; const held=new Promise<void>(resolve => { release=resolve; });
  await page.route('**/api/publication/render/press',async route => { await held; await route.fulfill({json:reply(route.request().postDataJSON().settings)}); });
  const request=page.waitForRequest('**/api/publication/render/press');
  await group.getByRole('button',{name:'Prepare print preview',exact:true}).click(); await request;
  await page.evaluate(async () => {
    Object.defineProperty(navigator,'pdfViewerEnabled',{get:() => false});
    const {useStudioStore}=await import('/src/app/useStudioStore.ts');
    useStudioStore.setState({manuscript:structuredClone(useStudioStore.getState().manuscript)});
  });
  release();
  const dialog=page.getByRole('dialog',{name:'Review press output',exact:true});
  await expect(dialog.locator('canvas')).toHaveAttribute('data-rendered','true');
  await expect(dialog.locator('iframe')).toHaveCount(0);
  const sum=() => dialog.locator('canvas').evaluate(el => {
    const canvas=el as HTMLCanvasElement, bytes=canvas.getContext('2d')!.getImageData(0,0,canvas.width,canvas.height).data;
    let sum=0; for(let i=0;i<bytes.length;i+=4)sum+=bytes[i]; return sum;
  });
  await expect(dialog.locator('canvas')).toHaveAttribute('data-rendered-page','1');
  const first=await sum();
  await dialog.getByRole('button',{name:'Next page',exact:true}).click();
  await expect(dialog.getByRole('spinbutton',{name:'PDF page',exact:true})).toHaveValue('2');
  await expect(dialog.locator('canvas')).toHaveAttribute('data-rendered-page','2');
  await expect(dialog.locator('canvas')).toHaveAttribute('data-rendered','true'); expect(await sum()).not.toBe(first);
  await dialog.getByRole('combobox',{name:'PDF zoom',exact:true}).selectOption('2');
  await expect(dialog.locator('canvas')).toHaveAttribute('data-rendered-zoom','2');
  await expect(dialog.locator('canvas')).toHaveAttribute('data-rendered','true');
  expect(await dialog.locator('canvas').evaluate(el => (el as HTMLCanvasElement).width*(el as HTMLCanvasElement).height)).toBeLessThanOrEqual(8_000_000);
  await page.keyboard.press('Escape'); await expect(dialog).toHaveCount(0);
  await expect(group.getByRole('button',{name:'Prepare print preview',exact:true})).toBeEnabled();
});

test('canceling a pending preview allows another attempt and ignores the late canceled response', async ({page}) => {
  const {group}=await openPanel(page);
  let release!: () => void; const held=new Promise<void>(resolve => { release=resolve; }); let count=0;
  await page.route('**/api/publication/render/press',async route => {
    if(++count===1)await held;
    await route.fulfill({json:reply(route.request().postDataJSON().settings)}).catch(() => {});
  });
  const request=page.waitForRequest('**/api/publication/render/press');
  const preview=group.getByRole('button',{name:'Prepare print preview',exact:true});
  await preview.click(); await request;
  const dialog=page.getByRole('dialog',{name:'Review press output',exact:true});
  await dialog.getByRole('button',{name:'Close preview',exact:true}).click();
  await expect(preview).toBeEnabled();
  await preview.click(); await expect(dialog.locator('canvas')).toHaveAttribute('data-rendered','true');
  release(); await expect(dialog.getByRole('alert')).toHaveCount(0); expect(count).toBe(2);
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
  await expect(page.getByRole('dialog',{name:'Review press output',exact:true}).locator('canvas')).toHaveAttribute('data-rendered','true');
  expect(requests).toBe(1);
});

// Exercise a long proof with one canvas and real PDF.js page navigation; this
// is a client fixture, not an assertion about the Ghostscript render duration.
function longPreviewPdf(count: number) {
  const kids = Array.from({length:count}, (_, i) => (3 + 2*i) + ' 0 R').join(' ');
  const objects = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [' + kids + '] /Count ' + count + ' >>'];
  for (let i=0; i<count; i++) {
    const drawing = (i%2 ? '1 0 0' : '0 0 1') + ' rg 40 475 120 80 re f';
    objects.push('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 420 595] /Resources << >> /Contents ' + (4+2*i) + ' 0 R >>');
    objects.push('<< /Length ' + drawing.length + ' >>\nstream\n' + drawing + '\nendstream');
  }
  let pdf = '%PDF-1.4\n';
  const offsets = [0];
  objects.forEach((object,i) => { offsets.push(Buffer.byteLength(pdf)); pdf += (i+1) + ' 0 obj\n' + object + '\nendobj\n'; });
  const xref = Buffer.byteLength(pdf);
  pdf += 'xref\n0 ' + offsets.length + '\n0000000000 65535 f \n' + offsets.slice(1).map(n => String(n).padStart(10,'0') + ' 00000 n \n').join('') + 'trailer\n<< /Size ' + offsets.length + ' /Root 1 0 R >>\nstartxref\n' + xref + '\n%%EOF\n';
  return Buffer.from(pdf);
}

test('long proof loads viewer during generation and renders the final page in one canvas', async ({page}) => {
  const {group}=await openPanel(page);
  const pdf=longPreviewPdf(150);
  let release!: () => void;
  const held=new Promise<void>(resolve => { release=resolve; });
  await page.route('**/api/publication/render/press',async route => {
    await held;
    await route.fulfill({json:reply(route.request().postDataJSON().settings,false,pdf,150)});
  });
  const moduleRequest=page.waitForRequest(request => /\/PressPdfViewer(?:\.tsx|-[^/]+\.js)(?:\?|$)/.test(request.url()));
  try {
    await group.getByRole('button',{name:'Prepare print preview',exact:true}).click();
    await moduleRequest;
  } finally { release(); }
  const dialog=page.getByRole('dialog',{name:'Review press output',exact:true});
  await expect(dialog.locator('canvas')).toHaveAttribute('data-rendered','true');
  await dialog.getByRole('spinbutton',{name:'PDF page',exact:true}).fill('150');
  await expect(dialog.locator('canvas')).toHaveAttribute('data-rendered','true');
  await expect(dialog.locator('canvas')).toHaveCount(1);
  await expect(dialog.locator('canvas')).toHaveAttribute('aria-label', /150$/);
  await expect(dialog.getByRole('button',{name:'Next page',exact:true})).toBeDisabled();
  await expect(dialog.getByRole('link',{name:'Download preview PDF',exact:true})).toBeVisible();
});

test('viewer module failure preserves the completed proof download and reports a distinct error', async ({page}) => {
  const {group}=await openPanel(page);
  await page.route(/\/PressPdfViewer(?:\.tsx|-[^/]+\.js)(?:\?|$)/, route => route.abort());
  await page.route('**/api/publication/render/press',route => route.fulfill({json:reply(route.request().postDataJSON().settings)}));
  await group.getByRole('button',{name:'Prepare print preview',exact:true}).click();
  const dialog=page.getByRole('dialog',{name:'Review press output',exact:true});
  await expect(dialog.getByRole('alert')).toContainText('PRESS_VIEWER_LOAD_FAILED');
  const url=await dialog.getByRole('link',{name:'Download preview PDF',exact:true}).getAttribute('href');
  const bytes=await page.evaluate(async url => Array.from(new Uint8Array(await (await fetch(url!)).arrayBuffer())),url);
  expect(Buffer.from(bytes)).toEqual(previewPdf());
  await expect(dialog.getByRole('button',{name:'Finalize settings and prepare package',exact:true})).toBeEnabled();
});

test('press preview occupies the entire viewport across desktop, portrait and landscape sizes', async ({page}) => {
  const {group}=await openPanel(page);
  const checkResize = await watchPublicationResizeErrors(page);
  const original=await savedState(page);
  let requests=0;
  await page.route('**/api/publication/render/press', route => {
    requests++;
    return route.fulfill({json:reply(route.request().postDataJSON().settings)});
  });
  await group.getByRole('button',{name:'Prepare print preview',exact:true}).click();
  const dialog=page.getByRole('dialog',{name:'Review press output',exact:true});
  await expect(dialog.locator('canvas')).toHaveAttribute('data-rendered','true');
  const proof=await dialog.getByRole('link',{name:'Download preview PDF',exact:true}).getAttribute('href');
  expect(proof).toMatch(/^blob:/);
  for(const size of [{width:1440,height:900},{width:800,height:900},{width:390,height:844},{width:844,height:390}]) {
    await test.step(`Full-screen preview at ${size.width} × ${size.height}`, async () => {
      await page.setViewportSize(size);
      await expect(dialog, 'Preview must remain mounted and open after resizing').toBeVisible();
      const bounds = async () => dialog.evaluate(el => {
        const box=el.getBoundingClientRect();
        const style=getComputedStyle(el);
        return {
          bounds: [Math.round(box.x),Math.round(box.y),Math.round(box.width),Math.round(box.height)],
          inner: [window.innerWidth,window.innerHeight],
          root: [document.documentElement.clientWidth,document.documentElement.clientHeight],
          css: { width:style.width,height:style.height,position:style.position,
            top:style.top,left:style.left,margin:style.margin,maxWidth:style.maxWidth,
            maxHeight:style.maxHeight,overflow:style.overflow },
        };
      });
      try {
        await expect.poll(async () => (await bounds()).bounds).toEqual([0,0,size.width,size.height]);
      } catch (error) {
        const diagnostic=await bounds().catch(() => null);
        await test.info().attach('press-preview-viewport', {
          body:JSON.stringify({expected:size,actual:diagnostic},null,2),contentType:'application/json',
        });
        throw new Error(`Full-screen geometry mismatch: expected ${JSON.stringify(size)}, actual ${JSON.stringify(diagnostic)}`,{cause:error});
      }
      await expect(dialog.getByRole('button',{name:'Close preview',exact:true})).toBeInViewport();
      await expect(dialog.locator('.press-pdf-scroll')).toBeVisible();
      await expect(dialog.locator('canvas')).toHaveAttribute('data-rendered','true');
      const details=dialog.locator('.print-production-preview-details');
      // Only the outer summary: the report contains three nested details
      // elements with summaries of their own.
      const toggle=details.locator(':scope > summary');
      await expect(toggle).toHaveCount(1);
      await expect(details).toHaveJSProperty('open',false);
      await toggle.click();
      await expect(details).toHaveJSProperty('open',true);
      await expect(dialog.locator('.print-production-preview-report')).toBeVisible();
      await expect(dialog.locator('.print-production-preview-report')).toContainText('Not run');
      await toggle.click();
      await expect(details).toHaveJSProperty('open',false);
      await expect(dialog.getByRole('button',{name:'Finalize settings and prepare package',exact:true})).toBeEnabled();
      const download=dialog.getByRole('link',{name:'Download preview PDF',exact:true});
      await expect(download).toBeVisible();
      await expect(download).toHaveAttribute('href',proof!);
      expect(requests).toBe(1);
    });
  }
  await dialog.getByRole('button',{name:'Next page',exact:true}).click();
  await expect(dialog.locator('canvas')).toHaveAttribute('data-rendered-page','2');
  await page.setViewportSize({width:390,height:844});
  await expect(dialog.locator('canvas')).toHaveAttribute('data-rendered-page','2');
  await dialog.getByRole('button',{name:'Close preview',exact:true}).click();
  await expect(dialog).toHaveCount(0);
  expect(await savedState(page)).toBe(original);
  // A compact viewport can reopen export without enabling desktop editing.
  const compactToggle=page.locator('.publication-compact-export-toggle');
  await expect(compactToggle).toBeVisible();
  await expect(compactToggle).toHaveAttribute('aria-expanded','true');
  await compactToggle.click();
  await expect(compactToggle).toHaveAttribute('aria-expanded','false');
  await compactToggle.click();
  await expect(compactToggle).toHaveAttribute('aria-expanded','true');
  await group.getByRole('button',{name:'Prepare print preview',exact:true}).click();
  await expect(dialog.locator('canvas')).toHaveAttribute('data-rendered','true');
  await expect.poll(async () => {
    const box=await dialog.boundingBox();
    return box && [Math.round(box.x),Math.round(box.y),Math.round(box.width),Math.round(box.height)];
  }).toEqual([0,0,390,844]);
  expect(requests).toBe(2);
  await dialog.getByRole('button',{name:'Close preview',exact:true}).click();
  expect(await savedState(page)).toBe(original);
  await checkResize();
});

test('independent validation evidence is displayed and inconsistent reports cannot be finalized', async ({page}) => {
  const {group}=await openPanel(page);
  const original=await savedState(page);
  let mode:'missing'|'mismatch'|'required-not-run'|'valid'='missing';
  await page.route('**/api/publication/render/press',route => {
    const response=reply(route.request().postDataJSON().settings);
    const report=response.report;
    const evidence={name:'Synthetic test validator',version:'1.2.3',standard:report.standard,sha256:report.pdfSha256};
    return route.fulfill({json:{...response,report:{...report,
      independentPdfXValidationRequired:true,
      independentPdfXValidation:mode==='required-not-run'?'not-run':'passed',
      ...(mode==='valid'?{validator:evidence}:mode==='mismatch'?{validator:{...evidence,sha256:'0'.repeat(64)}}:{}),
    }}});
  });
  const dialog=page.getByRole('dialog',{name:'Review press output',exact:true});
  for (const invalid of ['missing','mismatch','required-not-run'] as const) {
    mode=invalid;
    await group.getByRole('button',{name:'Prepare print preview',exact:true}).click();
    await expect(dialog.getByRole('alert')).toContainText('Invalid independent PDF/X validation evidence');
    await expect(dialog.getByRole('button',{name:'Finalize settings and prepare package',exact:true})).toHaveCount(0);
    await dialog.getByRole('button',{name:'Close preview',exact:true}).click();
    expect(await savedState(page)).toBe(original);
  }
  mode='valid';
  await group.getByRole('button',{name:'Prepare print preview',exact:true}).click();
  await expect(dialog.locator('canvas')).toHaveAttribute('data-rendered','true');
  await dialog.locator('.print-production-preview-details > summary').click();
  const report=dialog.locator('.print-production-preview-report');
  await expect(report).toContainText('Synthetic test validator · 1.2.3');
  await expect(report).toContainText('Required');
  await expect(dialog.getByRole('button',{name:'Finalize settings and prepare package',exact:true})).toBeEnabled();
  await dialog.getByRole('button',{name:'Close preview',exact:true}).click();
  expect(await savedState(page)).toBe(original);
});


function twoPixelPlate(first:number,second:number, rgb=false) {
  function chunk(name:string,data:Buffer) {
    const bytes=Buffer.alloc(12+data.length);
    bytes.writeUInt32BE(data.length); bytes.write(name,4,'ascii'); data.copy(bytes,8);
    let crc=0xffffffff;
    for(const byte of bytes.subarray(4,8+data.length)) {
      crc^=byte;
      for(let i=0;i<8;i++) crc=(crc>>>1)^((crc&1)?0xedb88320:0);
    }
    bytes.writeUInt32BE((crc^0xffffffff)>>>0,8+data.length);
    return bytes;
  }
  const header=Buffer.alloc(13); header.writeUInt32BE(2); header.writeUInt32BE(1,4); header[8]=8; header[9]=rgb?2:0;
  return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk('IHDR',header),
    chunk('IDAT',deflateSync(Buffer.from(rgb?[0,first,first,first,second,second,second]:[0,first,second]))),chunk('IEND',Buffer.alloc(0))]);
}
test('local process inspector toggles plate display without changing measured TAC or exporting again', async ({page})=>{
  const {group}=await openPanel(page);
  let renders=0;
  await page.route('**/api/publication/render/press',async route=>{
    renders++;
    await route.fulfill({json:reply(route.request().postDataJSON().settings)});
  });
  await group.getByRole('button',{name:'Prepare print preview',exact:true}).click();
  const dialog=page.getByRole('dialog',{name:'Review press output',exact:true});
  await expect(dialog.locator('canvas[data-rendered]')).toHaveAttribute('data-rendered','true');
  await dialog.getByText('Color separations and ICC proof',{exact:true}).click();
  const files=[
    {name:'cyan.png',buffer:twoPixelPlate(0,255)},
    ...['magenta.png','yellow.png','black.png'].map(name=>({name,buffer:twoPixelPlate(255,0)})),
    {name:'process-tac.png',buffer:twoPixelPlate(64,191)},
    {name:'process-over-limit.png',buffer:twoPixelPlate(0,255)},
    {name:'spot-01.png',buffer:twoPixelPlate(0,255)},
  ];
  const report={protocol:'omi-press-proof-pilot/2',scope:'advisory-rendered-process-plates',
    pdfSha256:createHash('sha256').update(previewPdf()).digest('hex'),iccSha256:'a'.repeat(64),
    page:1,dpi:96,width:2,height:1,pixelCount:2,reportedDocumentSpotCount:1,additionalSeparationCount:1,spotPlates:[{name:'OMI Red',artifact:'spot-01.png'}],
    rgbProof:'not-run-spot-inks',processTacMaximumPercent:300,processTacThresholdPercent:250,pixelsAboveThreshold:1,
    artifacts:Object.fromEntries(files.map(file=>[file.name,createHash('sha256').update(file.buffer).digest('hex')]))};
  await dialog.getByLabel('Import local proof files',{exact:true}).setInputFiles([
    ...files.map(file=>({...file,mimeType:'image/png'})),
    {name:'proof-report.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(report))},
  ]);
  await dialog.getByLabel('Proof view',{exact:true}).selectOption('spot-01.png');
  await expect(dialog.getByRole('img',{name:'Spot plate: OMI Red',exact:true})).toBeVisible();
  await expect(dialog.getByLabel('Proof view',{exact:true}).locator('option[value="icc-relative.png"]')).toHaveCount(0);
  await dialog.getByLabel('Proof view',{exact:true}).selectOption('process-inspector');
  const inspector=dialog.getByRole('region',{name:'Process plate inspector',exact:true});
  const composite=inspector.locator('canvas');
  const reading=inspector.getByTestId('press-process-reading');
  await expect(composite).toHaveAttribute('data-process-ready','true');
  await expect(reading).toContainText('Total process TAC: 300%');
  const spotReading=inspector.getByTestId('press-spot-reading');
  await expect(spotReading).toContainText('OMI Red: 0%');
  await expect(reading).toContainText('Above threshold');
  await inspector.getByRole('button',{name:'No plates',exact:true}).click();
  await expect(composite).toHaveAttribute('data-process-ready','true');
  expect(await composite.evaluate(el=>Array.from((el as HTMLCanvasElement).getContext('2d')!.getImageData(0,0,2,1).data))).toEqual([255,255,255,255,255,255,255,255]);
  await expect(reading).toContainText('Total process TAC: 300%');
  await inspector.getByLabel('Sample X coordinate',{exact:true}).fill('0');
  await expect(reading).toContainText('Total process TAC: 100%');
  await expect(spotReading).toContainText('OMI Red: 100%');
  await expect(reading).toContainText('At or below threshold');
  await inspector.getByRole('button',{name:'All plates',exact:true}).click();
  await expect(composite).toHaveAttribute('data-process-ready','true');
  expect(await composite.evaluate(el=>Array.from((el as HTMLCanvasElement).getContext('2d')!.getImageData(0,0,2,1).data))).toEqual([0,255,255,255,0,0,0,255]);
  await inspector.getByRole('button',{name:'Rendered ink overlap',exact:true}).click();
  const overlap=inspector.getByRole('region',{name:'Rendered ink overlap',exact:true});
  await expect(overlap.locator('canvas')).toHaveAttribute('data-overlap-ready','true');
  await expect(overlap.getByTestId('press-overlap-counts')).toContainText('Both plates: 0 (0%)');
  await overlap.getByLabel('Second plate',{exact:true}).selectOption('spot-01.png');
  await expect(overlap.locator('canvas')).toHaveAttribute('data-overlap-ready','true');
  await expect(overlap.getByTestId('press-overlap-counts')).toContainText('Both plates: 1 (50%)');
  await expect(overlap.getByTestId('press-overlap-counts')).toContainText('Neither plate: 1 (50%)');
  await expect(spotReading).toContainText('OMI Red: 100%');
  await inspector.getByRole('button',{name:'Rendered ink overlap',exact:true}).click();
  await expect(overlap).toHaveCount(0);
  await expect(composite).toHaveAttribute('data-process-ready','true');
  await dialog.getByRole('combobox',{name:'PDF zoom',exact:true}).selectOption('2');
  await expect(reading).toContainText('Total process TAC: 100%');
  await dialog.getByRole('button',{name:'Next page',exact:true}).click();
  await expect(inspector).toHaveCount(0);
  await expect(dialog.locator('canvas[data-rendered]')).toHaveAttribute('data-rendered-page','2');
  expect(renders).toBe(1);
});


test('local overprint comparison stays bound to its reviewed page and does not change delivery PDF',async({page})=>{
  const {group}=await openPanel(page);
  let renders=0;
  await page.route('**/api/publication/render/press',async route=>{
    renders++;
    const response=reply(route.request().postDataJSON().settings);
    response.report.spotPlates=[];
    await route.fulfill({json:response});
  });
  await group.getByRole('button',{name:'Prepare print preview',exact:true}).click();
  const dialog=page.getByRole('dialog',{name:'Review press output',exact:true});
  await expect(dialog.locator('canvas[data-rendered]')).toHaveAttribute('data-rendered','true');
  await dialog.getByText('Color separations and ICC proof',{exact:true}).click();
  const files=[
    ...['original','disabled'].flatMap(prefix=>['cyan','magenta','yellow','black','icc'].map(channel=>({
      name:prefix+'-'+channel+'.png',buffer:twoPixelPlate(0,255,channel==='icc'),
    }))),
    ...['overprint-difference.png','overprint-changed-mask.png'].map(name=>({name,buffer:twoPixelPlate(255,0)})),
  ];
  const empty={changedPixels:0,maxAbsoluteSampleDelta:0};
  const report={protocol:'omi-overprint-comparison/1',scope:'explicit-extgstate-override-process-only',
    pdfSha256:createHash('sha256').update(previewPdf()).digest('hex'),iccSha256:'a'.repeat(64),alternatePdfSha256:'c'.repeat(64),
    page:1,dpi:96,width:2,height:1,pixelCount:2,modifiedGraphicsStates:1,changedPixels:1,
    channels:{cyan:{changedPixels:1,maxAbsoluteSampleDelta:255},magenta:empty,yellow:empty,black:empty},
    paintTrace:{status:'scanned',instructions:10,applications:1,activePaints:1,inactivePaints:1,untrackedPaints:0,
      records:[{path:[3,2],kind:'path',fill:true,stroke:false,fillOverprint:true,strokeOverprint:false,mode:1,fillHull:[0.1,0.2,0.4,0.5]}]},
    artifacts:Object.fromEntries(files.map(file=>[file.name,createHash('sha256').update(file.buffer).digest('hex')]))};
  await dialog.getByLabel('Import local overprint comparison files',{exact:true}).setInputFiles([
    ...files.map(file=>({...file,mimeType:'image/png'})),
    {name:'comparison-report.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(report))},
  ]);
  const comparison=dialog.getByRole('region',{name:'Overprint comparison',exact:true});
  await expect(comparison).toContainText('Changed raster samples: 1 / 2 (50%)');
  await comparison.getByText('Paint instruction diagnostics',{exact:true}).click();
  await expect(comparison.getByRole('row').filter({hasText:'3.2'})).toContainText('Vector path');
  await expect(comparison).toContainText('Paints with overprint enabled: 1');
  await comparison.getByRole('button',{name:'Locate 3.2',exact:true}).click();
  const hull=comparison.locator('.press-fill-hull-overlay rect');
  await expect(hull).toHaveAttribute('x','0.1');
  await expect(hull).toHaveAttribute('y','0.2');
  await expect(hull).toHaveClass('selected');
  await comparison.getByRole('button',{name:'Locate 3.2',exact:true}).click();
  await expect(hull).toHaveCount(0);
  await comparison.getByRole('checkbox',{name:'Show all available fill hulls',exact:true}).check();
  await expect(hull).toHaveCount(1);
  await comparison.getByLabel('Comparison view',{exact:true}).selectOption('overprint-changed-mask.png');
  await expect(comparison.getByRole('img',{name:'Changed sample mask',exact:true})).toBeVisible();
  let requests=0;
  await page.route('**/api/publication/render/press-proof',async route=>{
    requests++;
    const input=route.request().postDataBuffer()!;
    const size=input.readUInt32BE(0);
    const metadata=JSON.parse(input.toString('utf8',4,4+size));
    expect(metadata).toMatchObject({mode:'overprint-comparison',page:1,spotCount:0,threshold:0,pdfSha256:report.pdfSha256});
    expect(input.subarray(4+size)).toEqual(previewPdf());
    const parts=[Buffer.from(JSON.stringify(report)),...files.slice().sort((a,b)=>a.name<b.name?-1:a.name>b.name?1:0).map(file=>file.buffer)];
    const body=Buffer.concat(parts.flatMap(part=>{const prefix=Buffer.alloc(4);prefix.writeUInt32BE(part.length);return [prefix,part];}));
    await route.fulfill({status:200,contentType:'application/octet-stream',body});
  });
  await dialog.getByRole('button',{name:'Generate overprint comparison for this page',exact:true}).click();
  await expect(comparison).toContainText('Changed raster samples: 1 / 2 (50%)');
  await comparison.getByLabel('Comparison view',{exact:true}).selectOption('overprint-difference.png');
  await expect(comparison.getByRole('img',{name:'Maximum absolute channel difference',exact:true})).toBeVisible();
  expect(requests).toBe(1);
  await dialog.getByRole('button',{name:'Next page',exact:true}).click();
  await expect(comparison).toHaveCount(0);
  await expect(dialog.locator('canvas[data-rendered]')).toHaveAttribute('data-rendered-page','2');
  await dialog.getByRole('button',{name:'Previous page',exact:true}).click();
  await dialog.getByRole('button',{name:'Overprint comparison',exact:true}).click();
  await expect(comparison).toBeVisible();
  const pdfUrl=await dialog.getByRole('link',{name:'Download preview PDF',exact:true}).getAttribute('href');
  expect(Buffer.from(await page.evaluate(async url=>Array.from(new Uint8Array(await (await fetch(url!)).arrayBuffer())),pdfUrl))).toEqual(previewPdf());
  expect(renders).toBe(1);
});


test('source gamut map switches verified raster views without embedding preview bytes in delivery',async({page})=>{
  const {menu,group}=await openPanel(page);
  const original=await savedState(page);
  await group.getByRole('spinbutton',{name:'Source page for gamut map',exact:true}).fill('2');
  expect(await savedState(page)).toBe(original);
  const rgb=Buffer.from([255,0,0,127,127,127,255,255,255]),mask=Buffer.from([128]);
  const hash=(value:Buffer)=>createHash('sha256').update(value).digest('hex');
  const sourcePdfSha256='b'.repeat(64),iccSha256='a'.repeat(64);
  const sourceGamutMap={protocol:'omi-source-gamut-map/1',scope:'preconversion-composite-srgb-raster',
    status:'rendered',sourcePdfSha256,iccSha256,page:2,dpi:36,width:3,height:1,pixelCount:3,alarmPixels:1,
    engineVersion:2160,ghostscript:'10.05.1',rgbSha256:hash(rgb),maskSha256:hash(mask)};
  let renders=0;
  await page.route('**/api/publication/render/press',async route=>{
    renders++;
    const request=route.request().postDataJSON();
    expect(request.sourceGamutPage).toBe(2);
    const response=reply(request.settings);
    await route.fulfill({json:{...response,report:{...response.report,sourcePdfSha256,sourceGamutMap,
      sourceGamutMapPreview:{rgbBase64:rgb.toString('base64'),maskBase64:mask.toString('base64')}}}});
  });
  await group.getByRole('button',{name:'Prepare print preview',exact:true}).click();
  const dialog=page.getByRole('dialog',{name:'Review press output',exact:true});
  await expect(dialog.locator('canvas[data-rendered]')).toHaveAttribute('data-rendered','true');
  await dialog.locator('.print-production-preview-details > summary').click();
  await dialog.getByText('Source page gamut map',{exact:true}).click();
  const map=dialog.getByRole('region',{name:'Source page gamut map',exact:true});
  await expect(map).toContainText('Raster pixels with gamut alarms: 1 / 3 (33.33%)');
  await expect(map).toContainText('Source page: 2');
  const canvas=map.locator('canvas');
  await map.getByRole('combobox',{name:'Gamut map view',exact:true}).selectOption('mask');
  await expect(canvas).toHaveAttribute('aria-label','Binary gamut alarm mask');
  await expect.poll(()=>canvas.evaluate(el=>Array.from((el as HTMLCanvasElement).getContext('2d')!.getImageData(0,0,3,1).data))).toEqual([
    255,255,255,255,0,0,0,255,0,0,0,255,
  ]);
  await map.getByRole('combobox',{name:'Gamut map view',exact:true}).selectOption('original');
  await expect.poll(()=>canvas.evaluate(el=>Array.from((el as HTMLCanvasElement).getContext('2d')!.getImageData(0,0,3,1).data))).toEqual([
    255,0,0,255,127,127,127,255,255,255,255,255,
  ]);
  await dialog.getByRole('button',{name:'Finalize settings and prepare package',exact:true}).click();
  const button=menu.getByRole('button',{name:/^Download document/});
  await expect(button).toBeVisible();
  const pending=page.waitForEvent('download');
  await button.click();
  const download=await pending;
  const bytes=await readFile((await download.path())!);
  expect(bytes.includes(previewPdf())).toBe(true);
  expect(bytes.includes(Buffer.from('"sourceGamutMap"'))).toBe(true);
  expect(bytes.includes(Buffer.from('"sourceGamutMapPreview"'))).toBe(false);
  expect(bytes.includes(Buffer.from('"rgbBase64"'))).toBe(false);
  expect(bytes.includes(Buffer.from('"maskBase64"'))).toBe(false);
  expect(renders).toBe(1);
});


test('monitor proof sends ICC only on explicit generation and preserves offline import on server refusal',async({page})=>{
  const {group}=await openPanel(page);
  const bytes=Buffer.alloc(152);
  bytes.writeUInt32BE(bytes.length,0);bytes.write('mntrRGB ',12,'ascii');bytes.write('XYZ ',20,'ascii');
  bytes.write('acsp',36,'ascii');bytes.writeUInt32BE(1,128);bytes.write('wtpt',132,'ascii');
  bytes.writeUInt32BE(144,136);bytes.writeUInt32BE(8,140);bytes.write('XYZ ',144,'ascii');
  let requests=0;
  await page.route('**/api/publication/render/press',async route=>{
    const result=reply(route.request().postDataJSON().settings);
    await route.fulfill({json:{...result,report:{...result.report,spotPlates:[]}}});
  });
  await page.route('**/api/publication/render/press-proof',async route=>{
    requests++;
    const input=route.request().postDataBuffer()!,n=input.readUInt32BE(0);
    const metadata=JSON.parse(input.toString('utf8',4,4+n));
    expect(metadata).toMatchObject({mode:'monitor-proof',page:1,spotCount:0,threshold:0,
      monitorIccBytes:bytes.length,monitorIccSha256:createHash('sha256').update(bytes).digest('hex')});
    expect(input.subarray(4+n,input.length-bytes.length)).toEqual(previewPdf());
    expect(input.subarray(input.length-bytes.length)).toEqual(bytes);
    await route.fulfill({status:503,json:{error:{code:'PRESS_PROOF_UNAVAILABLE'}}});
  });
  await group.getByRole('button',{name:'Prepare print preview',exact:true}).click();
  const dialog=page.getByRole('dialog',{name:'Review press output',exact:true});
  await expect(dialog.locator('canvas[data-rendered]')).toHaveAttribute('data-rendered','true');
  await dialog.getByText('Monitor ICC proof',{exact:true}).click();
  const panel=dialog.locator('.press-monitor-proof');
  await panel.getByLabel('Import monitor ICC profile',{exact:true}).setInputFiles({name:'display.icc',mimeType:'application/octet-stream',buffer:bytes});
  await expect(panel).toContainText('Profile structure accepted (calibration unverified)');
  expect(requests).toBe(0);
  await panel.getByRole('button',{name:'Generate monitor proof for this page (upload PDF and ICC)',exact:true}).click();
  await expect(panel.getByRole('alert')).toContainText('Automatic proof failed or is unavailable');
  expect(requests).toBe(1);
  await expect(panel.getByLabel('Import monitor proof files',{exact:true})).toBeEnabled();
  await expect(dialog.locator('canvas[data-rendered]')).toHaveAttribute('data-rendered','true');
});


test('monitor preference is opt-in, restored in a new preview and deleted locally',async({page})=>{
  const {group}=await openPanel(page);
  const bytes=Buffer.alloc(152);
  bytes.writeUInt32BE(bytes.length,0);bytes.write('mntrRGB ',12,'ascii');bytes.write('XYZ ',20,'ascii');
  bytes.write('acsp',36,'ascii');bytes.writeUInt32BE(1,128);bytes.write('wtpt',132,'ascii');
  bytes.writeUInt32BE(144,136);bytes.writeUInt32BE(8,140);bytes.write('XYZ ',144,'ascii');
  const digest=createHash('sha256').update(bytes).digest('hex');
  const original=await savedState(page);
  let proofRequests=0;
  await page.route('**/api/publication/render/press',async route=>{
    const result=reply(route.request().postDataJSON().settings);
    await route.fulfill({json:{...result,report:{...result.report,spotPlates:[]}}});
  });
  await page.route('**/api/publication/render/press-proof',async route=>{
    proofRequests++;await route.fulfill({status:503});
  });
  const dialog=page.getByRole('dialog',{name:'Review press output',exact:true});
  async function show(){
    await group.getByRole('button',{name:'Prepare print preview',exact:true}).click();
    await expect(dialog.locator('canvas[data-rendered]')).toHaveAttribute('data-rendered','true');
    await dialog.getByText('Monitor ICC proof',{exact:true}).click();
    const panel=dialog.locator('.press-monitor-proof');
    await expect(panel.getByLabel('Import monitor ICC profile',{exact:true})).toBeEnabled();
    return panel;
  }
  const close=()=>dialog.getByRole('button',{name:'Close preview',exact:true}).click();
  let panel=await show();
  await panel.getByLabel('Import monitor ICC profile',{exact:true}).setInputFiles({name:'display.icc',mimeType:'application/octet-stream',buffer:bytes});
  await expect(panel).toContainText('Profile structure accepted (calibration unverified)');
  await expect(panel.getByText('Profile remembered locally',{exact:false})).toHaveCount(0);
  await close();panel=await show();
  await expect(panel.getByText('Profile structure accepted (calibration unverified)',{exact:false})).toHaveCount(0);
  await panel.getByLabel('Import monitor ICC profile',{exact:true}).setInputFiles({name:'display.icc',mimeType:'application/octet-stream',buffer:bytes});
  await panel.getByRole('button',{name:'Remember monitor profile on this device',exact:true}).click();
  await expect(panel.getByText('Profile remembered locally',{exact:false})).toContainText(digest);
  await close();panel=await show();
  await expect(panel.getByText('Profile remembered locally',{exact:false})).toContainText(digest);
  await expect(panel.getByRole('button',{name:'Remember monitor profile on this device',exact:true})).toBeDisabled();
  await panel.getByRole('button',{name:'Delete saved monitor profile',exact:true}).click();
  await expect(panel.getByText('Profile remembered locally',{exact:false})).toHaveCount(0);
  await close();panel=await show();
  await expect(panel.getByText('Profile structure accepted (calibration unverified)',{exact:false})).toHaveCount(0);
  expect(proofRequests).toBe(0);
  await close();
  expect(await savedState(page)).toBe(original);
});


test('source gamut navigation reuses verified source PDF without another press render',async({page})=>{
  const {menu,group}=await openPanel(page);
  const source=Buffer.concat([previewPdf(),Buffer.from('\n% original source fixture\n')]);
  const hash=(value:Buffer)=>createHash('sha256').update(value).digest('hex');
  const sourcePdfSha256=hash(source),iccSha256='a'.repeat(64);
  const rgb=Buffer.from([255,0,0,127,127,127]),mask=Buffer.from([128]);
  const map=(n:number)=>({report:{protocol:'omi-source-gamut-map/1',scope:'preconversion-composite-srgb-raster',
    status:'rendered',sourcePdfSha256,iccSha256,page:n,dpi:36,width:2,height:1,pixelCount:2,alarmPixels:1,
    engineVersion:2160,ghostscript:'10.05.1',rgbSha256:hash(rgb),maskSha256:hash(mask)},
    preview:{rgbBase64:rgb.toString('base64'),maskBase64:mask.toString('base64')}});
  let renders=0,checks=0;
  await page.route('**/api/publication/render/press',async route=>{
    renders++;
    const request=route.request().postDataJSON();
    expect(request.retainGamutSource).toBe(true);
    const result=reply(request.settings);
    const first=map(1);
    await route.fulfill({json:{...result,gamutSourcePdf:source.toString('base64'),report:{...result.report,sourcePdfSha256,
      sourceGamutMap:first.report,sourceGamutMapPreview:first.preview}}});
  });
  await page.route('**/api/publication/render/press-proof',async route=>{
    checks++;
    const input=route.request().postDataBuffer()!,n=input.readUInt32BE(0);
    expect(JSON.parse(input.toString('utf8',4,4+n))).toMatchObject({mode:'source-gamut-map',page:2,pageCount:2000,
      pdfSha256:sourcePdfSha256,iccSha256,spotCount:0,threshold:0});
    expect(input.subarray(4+n)).toEqual(source);
    await route.fulfill({contentType:'application/octet-stream',body:JSON.stringify(map(2))});
  });
  await group.getByRole('checkbox',{name:'Keep source temporarily for fast gamut page checks',exact:true}).check();
  await group.getByRole('button',{name:'Prepare print preview',exact:true}).click();
  const dialog=page.getByRole('dialog',{name:'Review press output',exact:true});
  await expect(dialog.locator('canvas[data-rendered]')).toHaveAttribute('data-rendered','true');
  await dialog.locator('.print-production-preview-details > summary').click();
  await dialog.getByText('Source page gamut map',{exact:true}).click();
  const panel=dialog.locator('.press-gamut-navigation');
  await expect(panel).toContainText('Source page: 1');
  expect(checks).toBe(0);
  await panel.getByRole('spinbutton',{name:'Source page to inspect',exact:true}).fill('2');
  await panel.getByRole('button',{name:'Inspect source page',exact:true}).click();
  await expect(panel).toContainText('Source page: 2');
  expect(renders).toBe(1);expect(checks).toBe(1);
  await dialog.getByRole('button',{name:'Finalize settings and prepare package',exact:true}).click();
  const button=menu.getByRole('button',{name:/^Download document/});
  await expect(button).toBeVisible();
  const pending=page.waitForEvent('download');await button.click();
  const bytes=await readFile((await (await pending).path())!);
  expect(bytes.includes(previewPdf())).toBe(true);
  expect(bytes.includes(source)).toBe(false);
  expect(bytes.includes(Buffer.from('"gamutSourcePdf"'))).toBe(false);
  expect(bytes.includes(Buffer.from('"sourceGamutMapPreview"'))).toBe(false);
  expect(renders).toBe(1);
});

if (process.env.OMI_LONG_PRESS_DRILL === '1') {
  test('long issue preview, cancellation, retry and exact delivered PDF', async ({page}, testInfo) => {
    test.setTimeout(300_000);
    const {execFileSync} = await import('node:child_process');
    const {writeFile} = await import('node:fs/promises');
    const {executePressPdf} = await import('../server/dist/services/pressPdf.js');
    const studies = 8, notesPerStudy = 16;
    const {menu, group} = await openPanel(page, async page => {
      await page.evaluate(async ({studies, notesPerStudy}) => {
        const {useStudioStore} = await import('/src/app/useStudioStore.ts');
        const manuscript = structuredClone(useStudioStore.getState().manuscript);
        manuscript.annotations = [];
        manuscript.sections = Array.from({length: studies}, (_, study) => ({
          id: 'study-' + study, title: 'Study ' + (study + 1),
          blocks: Array.from({length: notesPerStudy}, (_, note) => {
            const id = 'S' + String(study).padStart(2, '0') + 'N' + String(note).padStart(2, '0');
            manuscript.annotations.push({id, type:'note', noteKind:'footnote', targetBlockId:id,
              body:'Evidence ' + id + ' discussed in the source.', renderingHint:'footnote'});
            return {id, type:'paragraph', content:JSON.stringify({type:'doc', content:[{type:'paragraph', content:[
              {type:'text', text:'Paragraph ' + id + '. ' + 'This printed paragraph contains synthetic editorial material. '.repeat(16)},
              {type:'omiNote', attrs:{noteId:id}},
            ]}]})};
          }),
        }));
        useStudioStore.getState().loadManuscript(manuscript);
      }, {studies, notesPerStudy});
    });
    await group.locator('select').filter({has:page.locator('option[value="printer-cmyk"]')}).selectOption('printer-cmyk');
    let requests = 0;
    let releaseFirst!: () => void;
    const first = new Promise<void>(resolve => { releaseFirst = resolve; });
    const sha = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');
    await page.route('**/api/publication/render/press', async route => {
      if (++requests === 1) {
        await first;
        await route.abort().catch(() => {});
        return;
      }
      const result = await executePressPdf(route.request().postDataBuffer()!);
      await route.fulfill({contentType:'application/json', body:result});
    });
    const prepare = group.getByRole('button',{name:'Prepare print preview',exact:true});
    const pending = page.waitForRequest('**/api/publication/render/press');
    await prepare.click();
    await pending;
    const dialog = page.getByRole('dialog',{name:'Review press output',exact:true});
    await dialog.getByRole('button',{name:'Close preview',exact:true}).click();
    releaseFirst();
    await prepare.click();
    await expect(dialog.locator('canvas').first()).toHaveAttribute('data-rendered','true',{timeout:240_000});
    const previewDownload = page.waitForEvent('download');
    await dialog.getByRole('link',{name:'Download preview PDF',exact:true}).click();
    const preview = await readFile((await (await previewDownload).path())!);
    const text = execFileSync('pdftotext',['-layout','-','-'],{input:preview,encoding:'utf8',maxBuffer:8*1024*1024});
    const pages = text.split('\f').filter(p => p.trim()).length;
    expect(pages).toBeGreaterThanOrEqual(20);
    const notes = [...text.replaceAll('\u00ad','').matchAll(/Evidence\s+(S\d{2}N\d{2})/g)].map(match => match[1]);
    expect(notes).toEqual(Array.from({length:studies * notesPerStudy}, (_, i) =>
      'S' + String(Math.floor(i / notesPerStudy)).padStart(2,'0') + 'N' + String(i % notesPerStudy).padStart(2,'0')));
    await dialog.getByRole('button',{name:'Finalize settings and prepare package',exact:true}).click({timeout:15_000});
    const downloadButton = menu.getByRole('button',{name:/^Download document/});
    await expect(downloadButton).toBeVisible({timeout:15_000});
    const download = page.waitForEvent('download',{timeout:15_000});
    await downloadButton.click();
    const archive = (await (await download).path())!;
    const delivered = execFileSync('unzip',['-p',archive,'publication.pdf'],{maxBuffer:96*1024*1024});
    expect(sha(delivered)).toBe(sha(preview));
    expect(requests).toBe(2);
    const evidence = {studies, notes:notes.length, pages, pdfSha256:sha(delivered), previewSha256:sha(preview)};
    await writeFile(testInfo.outputPath('long-issue.json'), JSON.stringify(evidence) + '\n');
    console.log(JSON.stringify(evidence));
  });
}

for (const runtime of ['web', 'android'] as const) {
  test(`workspace print preview fits the current page after rotation and resize in ${runtime}`, async ({page}) => {
    if (runtime === 'android') {
      await installMockAndroidRuntime(page);
      await page.addInitScript(() => Object.defineProperty(document, 'fullscreenEnabled', { value: false }));
    }
    await page.setViewportSize({width:393, height:830});
    await installMockStudioApi(page);
    await signInToStudio(page);
    await page.getByRole('button', {name:/^New OMI study/}).click();
    await page.evaluate(async () => {
      const {useStudioStore} = await import('/src/app/useStudioStore.ts');
      useStudioStore.getState().setTitle('Fit page specimen');
    });
    if (runtime === 'android') {
      // The IPC mock alone does not set Tauri's native-runtime flag.
      await page.evaluate(() => Object.defineProperty(window, 'isTauri', { value: true }));
    }
    await page.evaluate(async () => {
      const { useStudioStore } = await import('/src/app/useStudioStore.ts');
      const store = useStudioStore.getState();
      store.loadManuscript({ ...store.manuscript, sections: [{ id: 'preview-section', title: 'Preview',
        blocks: Array.from({ length: 60 }, (_, i) => ({ id: 'p' + i, type: 'paragraph', content: 'Typesetting sample. '.repeat(20) })) }] });
    });
    let requests = 0;
    await page.route('**/api/publication/render/**', route => { requests++; return route.abort(); });
    const switcher = page.locator('.focus-workspace-switcher:visible');
    const trigger = switcher.getByRole('button', {name:/^Workspace:/});
    await trigger.click();
    await switcher.getByRole('menuitem', {name:'Print preview', exact:true}).click();
    const dialog = page.getByRole('dialog', {name:'Print preview'});
    const frame = dialog.frameLocator('iframe');
    const paper = frame.locator('[data-vivliostyle-page-container]:visible').first();
    async function checkFit() {
      await expect(paper).toBeVisible();
      await expect.poll(() => paper.evaluate(el => {
        const rect = el.getBoundingClientRect();
        return rect.width > 40 && rect.height > 40 && rect.left >= -1 && rect.top >= -1 &&
          rect.right <= innerWidth + 2 && rect.bottom <= innerHeight + 2 &&
          (rect.width >= innerWidth - 25 || rect.height >= innerHeight - 25);
      })).toBe(true);
    }
    await checkFit();
    if (runtime === 'android') {
      await expect(dialog.locator('iframe')).toHaveAttribute('src', '/local-typesetter/index.html');
    }
    if (await page.evaluate(() => document.fullscreenEnabled))
      await expect.poll(() => page.evaluate(() => document.fullscreenElement === document.documentElement)).toBe(true);
    await dialog.getByRole('button', {name:'Next page'}).click();
    await expect(paper).toHaveAttribute('data-vivliostyle-page-index','1');
    // Emulate device rotation without trying to resize the native fullscreen window.
    const device = await page.context().newCDPSession(page);
    for (const [width, height] of [[830, 393], [1440, 900]]) {
      await device.send('Emulation.setDeviceMetricsOverride', {width, height, deviceScaleFactor: 2, mobile: false});
      await expect.poll(() => page.evaluate(() => innerWidth)).toBe(width);
      await checkFit();
    }
    await device.detach();
    expect(requests).toBe(0);
    await dialog.getByRole('button', {name:'Close preview'}).click();
    await expect(dialog).toHaveCount(0);
    await expect.poll(() => page.evaluate(() => document.fullscreenElement === null)).toBe(true);
    await expect(trigger).toBeFocused();
    await expect(switcher).toHaveAttribute('data-workspace-switcher-mode','manuscript');
  });
}

test('the preview paints above the editor when fullscreen is granted or denied', async ({page}) => {
  await installMockStudioApi(page);
  await signInToStudio(page);
  await page.getByRole('button', {name:/^New OMI study/}).click();
  await page.evaluate(async () => {
    const {useStudioStore} = await import('/src/app/useStudioStore.ts');
    useStudioStore.getState().setTitle('Fullscreen paint specimen');
  });
  const switcher = page.locator('.focus-workspace-switcher:visible');
  const dialog = page.getByRole('dialog', {name:'Print preview'});
  for (const denied of [false, true]) {
    if (denied) await page.evaluate(() => {
      document.documentElement.requestFullscreen = async () => { throw new TypeError('Denied'); };
    });
    await switcher.getByRole('button', {name:/^Workspace:/}).click();
    await switcher.getByRole('menuitem', {name:'Print preview', exact:true}).click();
    await expect(dialog.getByRole('button', {name:'Prepare all pages for printing'})).toBeEnabled();
    if (await page.evaluate(() => document.fullscreenEnabled))
      expect(await page.evaluate(() => !!document.fullscreenElement)).toBe(!denied);
    // A modal behind the fullscreen root still passes visibility and hit tests.
    // Sample its painted header, independent of fonts, translations or theme.
    await dialog.locator('header').evaluate(el => { el.style.background = 'rgb(25, 115, 215)'; });
    const pixel = await page.screenshot({clip:{x:4, y:4, width:1, height:1}, scale:'css'});
    expect(await page.evaluate(async bytes => {
      const bitmap = await createImageBitmap(new Blob([new Uint8Array(bytes)]));
      const ctx = document.createElement('canvas').getContext('2d')!;
      ctx.drawImage(bitmap, 0, 0);
      bitmap.close();
      return [...ctx.getImageData(0, 0, 1, 1).data];
    }, [...pixel])).toEqual([25, 115, 215, 255]);
    await dialog.getByRole('button', {name:'Close preview'}).click();
    await expect(dialog).toHaveCount(0);
    await expect.poll(() => page.evaluate(() => document.fullscreenElement === null)).toBe(true);
  }
});

test('closing the workspace print preview cancels a pending render and keeps the selected workspace', async ({page}) => {
  await installMockStudioApi(page);
  await signInToStudio(page);
  await page.getByRole('button', {name:/^New OMI study/}).click();
  await page.evaluate(async () => {
    const {useStudioStore} = await import('/src/app/useStudioStore.ts');
    useStudioStore.getState().setTitle('Pending print preview');
  });
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  let started = false;
  await page.route('**/local-typesetter/viewer-*.html', async route => {
    started = true;
    await gate;
    await route.abort().catch(() => {});
  });
  const switcher = page.locator('.focus-workspace-switcher:visible');
  const trigger = switcher.getByRole('button', {name:/^Workspace:/});
  await trigger.click();
  await switcher.getByRole('menuitemradio', {name:'Proofreading'}).click();
  await trigger.click();
  await switcher.getByRole('menuitem', {name:'Print preview'}).click();
  await expect.poll(() => started).toBe(true);
  await page.getByRole('button', {name:'Close preview'}).click();
  release();
  await expect(page.locator('iframe.local-publication-pages')).toHaveCount(0);
  await expect(switcher).toHaveAttribute('data-workspace-switcher-mode','proofreading');
  await expect(trigger).toBeFocused();
});

test('local preview isolates pagination attempts, cancels and retries without remote processing', async ({page}) => {
  await installMockStudioApi(page);
  await signInToStudio(page);
  await page.getByRole('button', {name: /^New OMI study/}).click();
  // The actual preview source validator requires a title before opening the viewer.
  await page.evaluate(async () => {
    const {useStudioStore} = await import('/src/app/useStudioStore.ts');
    useStudioStore.getState().setTitle('Local pagination lifecycle specimen');
    // Simulate a host policy which only allows external scripts. The viewer
    // must use the static sandbox before the first manuscript handoff.
    const policy = document.createElement('meta');
    policy.httpEquiv = 'Content-Security-Policy';
    policy.content = "script-src 'self'";
    document.head.append(policy);
  });
  let requests = 0;
  let loads = 0;
  await page.route('**/api/publication/render/**', route => { requests++; return route.abort(); });
  // Exercise the real sandbox/MessageChannel lifecycle with a controlled viewer.
  // Existing real-Vivliostyle tests below cover pagination fidelity.
  await page.route('**/local-typesetter/viewer.js', route => {
    const attempt = ++loads;
    const script = `
      window.addEventListener('message', event => {
        if (event.source !== parent || event.data !== 'omi-typesetter/1') return;
        const port = event.ports[0];
        port.onmessage = ({data}) => {
          if (data.type !== 'open') return;
          const state = {type:'state', current:1, ready:true, last:false, printable:false, total:null};
          if (!data.preparePrint) port.postMessage(state);
          else if (${attempt} === 2) port.postMessage(state);
          else if (${attempt} === 4) {
            port.postMessage({type:'error'});
            // A late completion must not revive the failed attempt.
            port.postMessage({...state, printable:true, total:3});
          } else port.postMessage({...state, printable:true, total:3});
        };
        port.postMessage({type:'connected'});
      }, {once:true});
    `;
    return route.fulfill({ contentType:'text/javascript', body:script });
  });
  const switcher = page.locator('.focus-workspace-switcher:visible');
  await switcher.getByRole('button', {name:/^Workspace:/}).click();
  await switcher.getByRole('menuitem', {name:'Print preview', exact:true}).click();
  const dialog = page.getByRole('dialog', {name:'Print preview'});
  const prepare = dialog.getByRole('button', {name:'Prepare all pages for printing'});
  const print = dialog.getByRole('button', {name:'Print / Save as PDF'});
  const cancel = dialog.getByRole('button', {name:'Cancel full pagination'});
  await expect(prepare).toBeEnabled();
  await prepare.click();
  await expect.poll(() => loads).toBe(2);
  await expect(cancel).toBeVisible();
  await expect(prepare).toBeDisabled();
  await expect(print).toHaveCount(0);
  await cancel.click();
  await expect(prepare).toBeEnabled();
  await expect.poll(() => loads).toBe(3);
  await prepare.click();
  await expect(dialog.getByRole('alert')).toBeVisible();
  await expect(print).toHaveCount(0);
  await expect(dialog.locator('iframe.local-publication-pages')).toHaveCount(0);
  await dialog.getByRole('button', {name:'Retry local preview'}).click();
  await expect(print).toBeEnabled();
  await expect(dialog.getByLabel('PDF page')).toHaveText('1 / 3');
  await expect.poll(() => loads).toBe(5);
  expect(requests).toBe(0);
  await dialog.getByRole('button', {name:'Close preview'}).click();
  await expect(dialog).toHaveCount(0);
});

test('web print preview prepares a fresh isolated print session after going offline', async ({page, context}) => {
  await installMockStudioApi(page);
  await signInToStudio(page);
  await page.getByRole('button', {name: /^New OMI study/}).click();
  const setTitle = (title: string) => page.evaluate(async title => {
    const {useStudioStore} = await import('/src/app/useStudioStore.ts');
    useStudioStore.getState().setTitle(title);
  }, title);
  const switcher = page.locator('.focus-workspace-switcher:visible');
  const dialog = page.getByRole('dialog', {name:'Print preview'});
  const viewer = dialog.frameLocator('iframe.local-publication-pages');
  const paper = viewer.locator('[data-vivliostyle-page-container]').first();
  const open = async () => {
    await switcher.getByRole('button', {name:/^Workspace:/}).click();
    await switcher.getByRole('menuitem', {name:'Print preview', exact:true}).click();
    await expect(paper).toBeVisible();
  };
  const programs: string[] = [];
  page.on('request', request => {
    if (request.url().includes('/local-typesetter/')) programs.push(request.url());
  });
  await setTitle('Before disconnect');
  // Keep the actual asynchronous fixture task reachable in the browser until
  // it settles. Chromium CDP can collect an unretained evaluation promise.
  // Poll the outcome, not the setup operation: never retry a partial write.
  const fixture = await page.evaluateHandle(() => {
    const state = { complete: false, stage: 'module imports', error: '' };
    const work = (async () => {
      const {useStudioStore} = await import('/src/app/useStudioStore.ts');
      const {createAssetMetadata} = await import('/src/model/assets.ts');
      const {createImageBlock} = await import('/src/model/visualBlocks.ts');
      const {createTextBox} = await import('/src/model/textBoxes.ts');
      const {putAssetPayload} = await import('/src/services/assetRepository.ts');
      const {manuscript, loadManuscript} = useStudioStore.getState();
      const canvas = document.createElement('canvas');
      const context = canvas.getContext('2d')!;
      context.fillStyle = '#008080';
      context.fillRect(0, 0, canvas.width, canvas.height);
      const bytes = Uint8Array.from(atob(canvas.toDataURL().split(',')[1]!), c => c.charCodeAt(0));
      state.stage = 'asset checksum';
      const asset = await createAssetMetadata(bytes, { id: 'preview-plate', mediaType: 'image/png' });
      state.stage = 'asset repository';
      await putAssetPayload(manuscript.id, asset.id, bytes);
      state.stage = 'load manuscript';
      const figure = createImageBlock({ assetId: asset.id, src: '', mediaType: asset.mediaType,
        alt: 'Plate', width: canvas.width, height: canvas.height, textBoxes: [createTextBox('Map legend')] });
      loadManuscript({ ...manuscript, assets: [asset], sections: [{id: 'chapter', title: 'Chapter', blocks: [figure]}] });
    })();
    void work.then(() => {
      state.complete = true;
    }, error => {
      state.error = error instanceof Error ? (error.stack ?? error.message) : String(error);
      state.complete = true;
    });
    return { state, work };
  });
  try {
    await expect.poll(() => fixture.evaluate(({state}) => state), {
      timeout: 20000,
      message: 'The offline print image fixture must finish preparing',
    }).toMatchObject({ complete: true });
    expect(await fixture.evaluate(({state}) => state)).toEqual({
      complete: true, stage: 'load manuscript', error: '',
    });
  } finally {
    await fixture.dispose();
  }
  await open();
  expect(programs).toHaveLength(1);
  expect(programs[0]).toMatch(/\/local-typesetter\/viewer-[a-f0-9]{64}\.html$/);
  expect(await paper.evaluate(() => window.origin)).toBe('null');
  expect(await dialog.locator('iframe').evaluate((frame: HTMLIFrameElement) =>
    frame.srcdoc.includes("script-src 'sha256-") && !frame.srcdoc.includes('Before disconnect'))).toBe(true);
  await expect(paper).toContainText('Before disconnect');
  const unexpected: string[] = [];
  page.on('request', request => {
    if (/\/local-typesetter\/|\/media\/images\/|\/api\/publication\/|127\.0\.0\.1:43871/.test(request.url())) unexpected.push(request.url());
  });
  await context.setOffline(true);
  await dialog.getByRole('button', {name:'Prepare all pages for printing'}).click();
  await expect(dialog.getByRole('button', {name:'Print / Save as PDF'})).toBeEnabled();
  await expect(paper).toContainText('Before disconnect');
  await expect(paper).toContainText('Map legend');
  expect(await paper.locator('svg image').evaluate(image =>
    (image.getAttribute('href') ?? image.getAttribute('xlink:href'))?.startsWith('data:image/png;base64,'))).toBe(true);
  await paper.evaluate(() => { window.print = () => document.body.setAttribute('data-print-called', 'yes'); });
  await dialog.getByRole('button', {name:'Print / Save as PDF'}).click();
  await expect(viewer.locator('body')).toHaveAttribute('data-print-called', 'yes');
  await dialog.getByRole('button', {name:'Close preview'}).click();
  await setTitle('After disconnect');
  await page.evaluate(async () => {
    const { loadPublicationStyle, PUBLICATION_STYLE_STORAGE_KEY } = await import('/src/services/publicationStyleExport.ts');
    const style = loadPublicationStyle();
    style.fonts.body.family = 'Courier New';
    style.styles.articleTitlePrimary.fontSize = 21;
    localStorage.setItem(PUBLICATION_STYLE_STORAGE_KEY, JSON.stringify(style));
  });
  await open();
  await expect(paper).toContainText('After disconnect');
  const heading = paper.locator('h1').first();
  expect(await heading.evaluate(el => parseFloat(getComputedStyle(el).fontSize))).toBeCloseTo(28, 1);
  await expect(heading).toHaveCSS('font-family', /Courier New/);
  await expect(paper).not.toContainText('Before disconnect');
  expect(unexpected).toEqual([]);
});

test('a missing, damaged or oversized viewer never receives a manuscript and explicit retry restores the preview', async ({page}) => {
  await installMockStudioApi(page);
  await signInToStudio(page);
  await page.getByRole('button', {name: /^New OMI study/}).click();
  await page.evaluate(async () => {
    const {useStudioStore} = await import('/src/app/useStudioStore.ts');
    useStudioStore.getState().setTitle('Viewer integrity specimen');
  });
  let attempts = 0;
  const unexpected: string[] = [];
  page.on('request', request => {
    if (/\/local-typesetter\/(?:index\.html|viewer\.js)|\/api\/publication\/|127\.0\.0\.1:43871/.test(request.url())) unexpected.push(request.url());
  });
  await page.route('**/local-typesetter/viewer-*.html', async route => {
    const request = route.request();
    expect(request.method()).toBe('GET');
    expect(request.postData()).toBeNull();
    expect(request.headers().authorization).toBeUndefined();
    expect(request.headers().referer).toBeUndefined();
    attempts++;
    if (attempts === 1) return route.abort('internetdisconnected');
    const response = await route.fetch();
    const body = await response.body();
    expect(request.url()).toContain(createHash('sha256').update(body).digest('hex'));
    if (attempts === 2) body[0] ^= 1;
    return route.fulfill({ contentType: 'text/html', body: attempts === 3 ? Buffer.concat([body, Buffer.from(' ')]) : body });
  });
  const switcher = page.locator('.focus-workspace-switcher:visible');
  await switcher.getByRole('button', {name:/^Workspace:/}).click();
  await switcher.getByRole('menuitem', {name:'Print preview', exact:true}).click();
  const dialog = page.getByRole('dialog', {name:'Print preview'});
  for (const attempt of [1, 2, 3]) {
    await expect(dialog.getByRole('alert')).toBeVisible();
    expect(attempts).toBe(attempt);
    await expect(dialog.locator('iframe')).toHaveCount(0);
    await expect(dialog.getByRole('button', {name:'Prepare all pages for printing'})).toBeDisabled();
    await dialog.getByRole('button', {name:'Retry local preview'}).click();
  }
  await expect(dialog.frameLocator('iframe').locator('[data-vivliostyle-page-container]').first()).toContainText('Viewer integrity specimen');
  expect(attempts).toBe(4);
  expect(unexpected).toEqual([]);
});

test('the whole issue paginates locally and keeps each opening DOI on its own physical page after going offline', async ({page}) => {
  test.setTimeout(120_000);
  const { createLongRunningIssueFixture } = await import('../tests/fixtures/ojsIssueHandoff');
  await installMockStudioApi(page);
  await signInToStudio(page);
  await page.getByRole('button', {name: /^New OMI study/}).click();
  await page.evaluate(async handoff => {
    const {useStudioStore} = await import('/src/app/useStudioStore.ts');
    const {createJournalIssueFromOjsHandoff} = await import('/src/integrations/ojs/importOjsIssue.ts');
    const {clonePublicationStyleTemplate} = await import('/src/services/publicationStyleExport.ts');
    const {PUBLICATION_TEMPLATE_EXTENSION} = await import('/src/model/publicationTemplates.ts');
    const issue = createJournalIssueFromOjsHandoff(handoff, 'hu');
    const style = clonePublicationStyleTemplate();
    style.articleOpeningFooter = { enabled: true, fields: { left: 'DOI: [omi:article-doi]', right: '' } };
    issue.extensions = { ...issue.extensions, [PUBLICATION_TEMPLATE_EXTENSION]:
      { version: 1, source: 'document-style', id: 'preview-issue', name: style.name, association: style.name, style } };
    useStudioStore.getState().loadManuscript(issue);
  }, createLongRunningIssueFixture());
  let requests = 0;
  await page.route('**/api/publication/render/**', route => { requests++; return route.abort(); });
  const switcher = page.locator('.focus-workspace-switcher:visible');
  await switcher.getByRole('button', {name: /^Workspace:/}).click();
  await switcher.getByRole('menuitem', {name: 'Print preview', exact:true}).click();
  const dialog = page.getByRole('dialog', {name: 'Print preview'});
  const pages = dialog.frameLocator('iframe').locator('[data-vivliostyle-page-container]');
  await expect(pages.first()).toBeVisible();
  expect(await pages.count()).toBeLessThan(8);
  await page.context().setOffline(true);
  await dialog.getByRole('button', {name: 'Prepare all pages for printing'}).click();
  await expect(dialog.getByRole('button', {name: 'Print / Save as PDF'})).toBeEnabled({timeout:90_000});
  const evidence = await pages.evaluateAll(nodes => nodes.map((el, i) => ({
    notes: (el.textContent?.replaceAll('\u00ad', '').match(/Forrásmegjelölés/g) ?? []).length,
    page: i+1, heading: el.querySelector('h2 .section-title')?.textContent,
    links: [...el.querySelectorAll('[data-vivliostyle-page-margin-box] a')].map(a => a.getAttribute('href')),
  })));
  expect(evidence.length).toBeGreaterThan(32);
  const notes = evidence.reduce((total, page) => total + page.notes, 0);
  console.log('Offline issue pages', evidence.length, 'footnotes', notes);
  expect(notes).toBe(152);
  await expect(dialog.getByLabel('PDF page')).toHaveText('1 / ' + evidence.length);
  await dialog.getByRole('button', {name:'Next page', exact:true}).click();
  await expect(dialog.getByLabel('PDF page')).toHaveText('2 / ' + evidence.length);
  await dialog.getByRole('button', {name:'Previous page', exact:true}).click();
  await expect(dialog.getByLabel('PDF page')).toHaveText('1 / ' + evidence.length);
  const openings = evidence.filter(row => row.links.length);
  expect(openings).toHaveLength(8);
  openings.forEach((row, i) => {
    expect(row.heading).toBe('Tesztcikk ' + (i+1));
    expect(row.links).toEqual(['https://doi.org/10.1234/test' + (i+1)]);
  });
  expect(requests).toBe(0);
});

test('binary PDF work pairs to the workstation and a local failure never retries on the Studio server', async ({page}) => {
  await installMockStudioApi(page);
  await signInToStudio(page);
  const local = 'http://127.0.0.1:43871';
  const code = 'a'.repeat(64);
  const headers = { 'Access-Control-Allow-Origin': new URL(page.url()).origin,
    'Access-Control-Allow-Headers': 'authorization,content-type', 'Access-Control-Allow-Methods': 'POST,GET,OPTIONS',
    'Access-Control-Allow-Private-Network': 'true' };
  let localPosts = 0, remotePosts = 0;
  await page.route(local + '/**', async route => {
    if (route.request().method() === 'OPTIONS') return route.fulfill({status:204, headers});
    expect(route.request().headers().authorization).toBe('Bearer ' + code);
    expect(route.request().headers().cookie).toBeUndefined();
    if (route.request().url().endsWith('/capability')) return route.fulfill({headers, body:'omi-workstation-pdf/1'});
    localPosts++;
    return route.fulfill({status:503, headers, body:'Unavailable'});
  });
  await page.route('**/api/publication/render/pdf', route => { remotePosts++; return route.abort(); });
  await page.evaluate(() => sessionStorage.removeItem('omi.publication.processor.server'));
  const job = page.evaluate(async () => {
    const {renderPdfArtifact} = await import('/src/services/vivliostylePdfApi.ts');
    try { await renderPdfArtifact('<p>Local job</p>', 'local.pdf'); return false; } catch { return true; }
  });
  const choice = page.getByRole('dialog', {name:'PDF processing'});
  await expect(choice).toBeVisible();
  expect(localPosts).toBe(0);
  await choice.getByLabel('Pairing code').fill(code);
  await choice.getByRole('button', { name:'Use this computer' }).click();
  expect(await job).toBe(true);
  await expect(choice).toHaveCount(0);
  expect(localPosts).toBe(1);
  expect(remotePosts).toBe(0);
});

test('offline print installation is opt-in, detects corruption, repairs and removes only its own program', async ({ page }) => {
  test.setTimeout(90_000);
  const { checkOfflineInstallation } = await import('./support/offlinePrint');
  await checkOfflineInstallation(page);
});

test('offline printing survives a full browser restart without a Studio server or stored manuscript', async ({ request }) => {
  test.setTimeout(90_000);
  const { checkOfflineRestart } = await import('./support/offlinePrint');
  await checkOfflineRestart(request);
});

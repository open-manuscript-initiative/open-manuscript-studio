import { test, expect } from '@playwright/test';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { installMockStudioApi, signInToStudio } from './support/mockStudioApi';

for (const badDigest of [false,true]) {
  test(`press settings persist and ${badDigest ? 'a mismatched artifact is rejected' : 'the delivery is downloaded explicitly'}`, async ({page}) => {
    await installMockStudioApi(page); await signInToStudio(page);
    await page.getByRole('button',{name:/^New OMI study/}).click();
    await page.evaluate(async () => { const {useStudioStore}=await import('/src/app/useStudioStore.ts'); useStudioStore.getState().setTitle('Press specimen'); });
    await page.getByRole('button',{name:'Manuscript menu',exact:true}).first().click();
    const menu=page.getByRole('dialog',{name:'Manuscript menu',exact:true});
    await menu.getByRole('button',{name:'Publication editor',exact:true}).click();
    await menu.locator('button[aria-controls="publication-style-ribbon-panel-export"]').click();
    const group=menu.getByRole('group',{name:'Press output and inks',exact:true});
    await group.getByRole('combobox',{name:'Finished page format',exact:true}).selectOption('a5');
    await group.getByRole('button',{name:'Add ink',exact:true}).click();
    await group.getByRole('combobox',{name:'Ink type',exact:true}).selectOption('spot');
    await group.getByLabel('Ink name',{exact:true}).fill('OMI Red');
    await group.getByLabel('Overprint this ink',{exact:true}).check();
    const saved=await page.evaluate(async () => {
      const {useStudioStore}=await import('/src/app/useStudioStore.ts');
      const {getAppliedPublicationTemplate}=await import('/src/model/publicationTemplates.ts');
      return getAppliedPublicationTemplate(useStudioStore.getState().manuscript)?.style;
    });
    expect(saved?.page.width).toBe(148); expect(saved?.page.height).toBe(210);
    expect(saved?.printProduction?.inks[0]).toMatchObject({name:'OMI Red',kind:'spot',overprint:true});
    let requests=0;
    await page.route('**/api/publication/render/press',async route => {
      requests++;
      const {html,settings}=route.request().postDataJSON();
      expect(html).toContain('148mm 210mm'); expect(html).toContain('bleed: 3mm');
      expect(settings.inks[0].name).toBe('OMI Red');
      // Client transport fixture only. Real PDF/X conversion is covered by the worker's tool tests.
      const pdf=Buffer.from('%PDF-1.3\n%%EOF\n');
      await route.fulfill({json:{pdf:pdf.toString('base64'),report:{protocol:'omi-press-pdf/1',
        pdfSha256:badDigest ? '0'.repeat(64) : createHash('sha256').update(pdf).digest('hex'),
        iccSha256:'a'.repeat(64),standard:settings.standard,settings:Object.fromEntries(Object.entries(settings).reverse()),
        engine:{version:'10.05.1'},structuralChecks:'passed',independentPdfXValidation:'not-run',
      }}});
    });
    await group.getByRole('button',{name:'Create press package',exact:true}).click();
    if(badDigest) {
      await expect(group.getByRole('alert')).toContainText('Press PDF digest mismatch');
      await expect(menu.getByRole('button',{name:/^Download document/})).toHaveCount(0);
    } else {
      await expect(menu.getByRole('button',{name:/^Download document/})).toBeVisible();
      const pending=page.waitForEvent('download');
      await menu.getByRole('button',{name:/^Download document/}).click();
      const download=await pending;
      expect(download.suggestedFilename()).toMatch(/\.pdfx-4\.zip$/);
      const bytes=await readFile((await download.path())!);
      expect(bytes.subarray(0,4).readUInt32LE()).toBe(0x04034b50);
      expect(bytes.includes(Buffer.from('publication.pdf'))).toBe(true);
      expect(bytes.includes(Buffer.from('print-report.json'))).toBe(true);
      await expect(menu.getByRole('button',{name:'Download verification JSON',exact:true})).toBeVisible();
    }
    expect(requests).toBe(1);
  });
}

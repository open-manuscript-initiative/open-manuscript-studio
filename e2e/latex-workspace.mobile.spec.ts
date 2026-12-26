import { expect, test } from '@playwright/test';
import { installMockStudioApi } from './support/mockStudioApi';

test('Hungarian LaTeX source fills the phone and keeps the last line reachable above the keyboard', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 642 });
  await installMockStudioApi(page, { workflowRole: 'researcher', authenticated: true });
  await page.addInitScript(() => localStorage.setItem('omi-studio-ui-locale', 'hu'));
  await page.goto('/');
  await page.getByRole('button', { name: /^Új OMI[ -]tanulmány/ }).click();
  await page.locator('.omi-continuous-tiptap-editor').first().click();
  await page.keyboard.insertText('Ide tudok írni.');
  await page.getByRole('button', { name: /^Munkaterület/ }).click();
  await page.getByRole('menuitem', { name: 'LaTeX-forrás' }).click();
  const dialog = page.getByRole('dialog', { name: 'LaTeX-forrás' });
  const source = dialog.locator('.cm-content');
  const aside = dialog.locator('aside');
  const guide = dialog.locator('.tex-help');
  await expect(source).toBeVisible();
  await expect(aside).toBeHidden();
  await expect(guide).toContainText('a módosításokat.');
  await expect.poll(() => dialog.evaluate(el => {
    const help = el.querySelector('.tex-help')!;
    const controls = el.querySelector('.tex-controls')!;
    const editor = el.querySelector('.cm-scroller')!.getBoundingClientRect();
    return help.scrollHeight <= help.clientHeight && help.getBoundingClientRect().bottom <= editor.top &&
      controls.scrollHeight <= controls.clientHeight && editor.width === innerWidth && editor.bottom === innerHeight &&
      el.scrollWidth === el.clientWidth && el.scrollHeight === el.clientHeight;
  })).toBe(true);

  await source.press('Control+End');
  const last = source.locator('.cm-line').filter({ hasText: '\\end{document}' });
  await expect(last).toBeInViewport({ ratio: 0.99 });
  // Simulate a keyboard that pans only the visual viewport, as on Android.
  await page.evaluate(() => {
    const viewport = window.visualViewport!;
    Object.defineProperties(viewport, { height: { value: 290, configurable: true }, offsetTop: { value: 32, configurable: true } });
    viewport.dispatchEvent(new Event('resize'));
  });
  await expect.poll(() => dialog.boundingBox()).toEqual({ x: 0, y: 32, width: 360, height: 290 });
  await expect(guide).toBeHidden();
  await expect.poll(() => last.evaluate(el => {
    const line = el.getBoundingClientRect();
    const editor = el.closest('.cm-scroller')!.getBoundingClientRect();
    return line.top >= editor.top && line.bottom <= editor.bottom && editor.bottom === 322;
  })).toBe(true);
  await page.evaluate(() => {
    const viewport = window.visualViewport!;
    Reflect.deleteProperty(viewport, 'height');
    Reflect.deleteProperty(viewport, 'offsetTop');
    viewport.dispatchEvent(new Event('resize'));
  });
  await expect(guide).toBeVisible();
  await dialog.getByRole('button', { name: 'Szerkesztési útmutató' }).click();
  await expect(guide).toBeHidden();
  await dialog.getByRole('button', { name: 'Előnézet', exact: true }).click();
  await expect(source).toBeHidden();
  await expect(aside).toContainText('Ide tudok írni.');
  await aside.getByRole('button', { name: '1', exact: true }).click();
  await expect(source).toBeFocused();
  await page.keyboard.insertText('Most ');
  await dialog.getByRole('button', { name: 'PDF és helyi eszközök' }).click();
  await expect(aside.locator('.code-local')).toBeVisible();
  await page.setViewportSize({ width: 844, height: 390 });
  await dialog.getByRole('button', { name: 'Forrás', exact: true }).click();
  await expect(source).toContainText('Most Ide tudok írni.');
  await expect(aside).toBeHidden();
  await dialog.getByRole('button', { name: 'Fájlok' }).click();
  await expect(dialog.getByRole('button', { name: 'Fájl mentése' })).toBeVisible();
  await dialog.getByRole('button', { name: 'Fájlok' }).click();
  await dialog.getByRole('button', { name: 'Alkalmazás a kéziratra' }).click();
  await expect(page.locator('.omi-continuous-tiptap-editor').first()).toContainText('Most Ide tudok írni.');
});

test('LaTeX phone import opens the review and reveals a linked file and line on demand', async ({ page }) => {
  await installMockStudioApi(page, { workflowRole: 'researcher', authenticated: true });
  await page.goto('/');
  await page.getByRole('button', { name: /^New OMI study/ }).click();
  await page.locator('.omi-continuous-tiptap-editor').first().click();
  await page.getByRole('button', { name: /^Workspace:/ }).click();
  await page.getByRole('menuitem', { name: 'LaTeX source' }).click();
  const dialog = page.getByRole('dialog', { name: 'LaTeX source' });
  await dialog.getByRole('button', { name: 'Files', exact: true }).click();
  const choosing = page.waitForEvent('filechooser');
  await dialog.getByRole('button', { name: 'Open .tex or ZIP' }).click();
  await (await choosing).setFiles([
    { name: 'main.tex', mimeType: 'text/plain', buffer: Buffer.from('\\documentclass{article}\n\\begin{document}\n\\input{chapter}\n\\end{document}') },
    { name: 'chapter.tex', mimeType: 'text/plain', buffer: Buffer.from('Opening paragraph.\n\\input{missing}') },
  ]);
  const aside = dialog.locator('aside');
  await expect(aside).toBeVisible();
  await aside.getByRole('button', { name: 'chapter.tex · Line 2' }).click();
  await expect(aside).toBeHidden();
  await expect(dialog.locator('pre.tex-code mark')).toBeInViewport();
  await expect(dialog.locator('pre.tex-code mark')).toHaveText('\\input{missing}');
  await dialog.getByRole('button', { name: 'Cancel import' }).click();
  await expect(dialog.locator('.cm-content')).toBeVisible();
});

test('LaTeX phone draft follows linked lines, keeps edits across views and cancels without affecting the manuscript', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 642 });
  await installMockStudioApi(page, { workflowRole: 'researcher', authenticated: true });
  await page.addInitScript(() => localStorage.setItem('omi-studio-ui-locale', 'hu'));
  await page.goto('/');
  await page.getByRole('button', { name: /^Új OMI[ -]tanulmány/ }).click();
  const manuscript = page.locator('.omi-continuous-tiptap-editor').first();
  await manuscript.click();
  await page.keyboard.insertText('Kezdet');
  await page.getByRole('button', { name: /^Munkaterület/ }).click();
  await page.getByRole('menuitem', { name: 'LaTeX-forrás' }).click();
  const dialog = page.getByRole('dialog', { name: 'LaTeX-forrás' });
  await dialog.locator('input[type=file]').setInputFiles([
    { name: 'main.tex', mimeType: 'text/plain', buffer: Buffer.from('\\documentclass{article}\n\\begin{document}\n\\input{chapter}\n\\end{document}') },
    { name: 'chapter.tex', mimeType: 'text/plain', buffer: Buffer.from('Bevezetés.\n\n\\input{missing}') },
  ]);
  const aside = dialog.locator('aside');
  await expect(aside).toContainText('Bevezetés.');
  await dialog.getByRole('button', { name: 'Forrás szerkesztése' }).click();
  const cm = dialog.locator('.tex-draft .cm-content');
  await expect(cm).toBeVisible();
  const preview = dialog.getByRole('button', { name: 'Előnézet', exact: true });
  await preview.click();
  await aside.getByRole('button', { name: /chapter\.tex.*3/ }).click();
  await expect(cm).toHaveAttribute('aria-label', 'chapter.tex');
  await expect(cm).toBeFocused();
  await page.keyboard.insertText('Eredmények.');
  await expect(cm).toContainText('Eredmények.');
  await page.setViewportSize({ width: 360, height: 290 });
  await expect.poll(() => cm.evaluate(el => {
    const rect = el.closest('.cm-scroller')!.getBoundingClientRect();
    return rect.height > 70 && rect.bottom <= innerHeight && rect.width === innerWidth;
  })).toBe(true);
  await page.setViewportSize({ width: 360, height: 642 });
  await preview.click();
  await expect(aside).toContainText('Eredmények.');
  await expect(aside).not.toContainText('missing');
  await dialog.getByRole('button', { name: 'Forrás', exact: true }).click();
  await expect(cm).toContainText('Eredmények.');
  page.once('dialog', prompt => prompt.accept());
  await dialog.getByRole('button', { name: 'Beolvasás megszakítása' }).click();
  await expect(dialog.locator('aside')).not.toContainText('Eredmények.');
  await expect(manuscript).toContainText('Kezdet');
});

test('LaTeX phone preview creates two native footnotes in the active paragraph', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 642 });
  await installMockStudioApi(page, { workflowRole: 'researcher', authenticated: true });
  await page.goto('/');
  await page.getByRole('button', { name: /^New OMI study/ }).click();
  const manuscript = page.locator('.omi-continuous-tiptap-editor').first();
  await manuscript.click();
  await page.keyboard.insertText('Original');
  await page.getByRole('button', { name: /^Workspace:/ }).click();
  await page.getByRole('menuitem', { name: 'LaTeX source' }).click();
  const dialog = page.getByRole('dialog', { name: 'LaTeX source' });
  await dialog.locator('.cm-line').filter({ hasText: /^Original$/ }).click();
  await page.keyboard.press('End');
  await page.keyboard.insertText('\\footnote{First} and text\\footnote{Second \\& last}.');
  await dialog.getByRole('button', { name: 'Preview', exact: true }).click();
  await expect(dialog.locator('aside .tex-notes > div')).toHaveText(['1 First', '2 Second & last']);
  await dialog.getByRole('button', { name: 'Apply to manuscript' }).click();
  await expect(manuscript.locator('[data-omi-note]')).toHaveText(['1', '2']);
  await manuscript.locator('[data-omi-note]').last().click();
  await expect(page.locator('.omi-note-rich-editor:visible').first()).toHaveText('Second & last');
});

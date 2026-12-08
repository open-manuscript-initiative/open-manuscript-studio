import { expect, test, type Locator, type Page } from '@playwright/test';

import { installMockStudioApi, signInToStudio } from './support/mockStudioApi';

async function selectText(editor: Locator) {
  await editor.focus();
  await editor.evaluate((element) => {
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
    const nodes: Text[] = [];
    let text = '';
    while (walker.nextNode()) {
      const node = walker.currentNode as Text;
      nodes.push(node);
      text += node.data;
    }
    const start = text.indexOf('Select these words');
    if (start < 0) throw new Error('Fixture text is missing');
    // Proofreading decorations and formatting can split a phrase across nodes.
    const pointAt = (offset: number): [Text, number] => {
      for (const node of nodes) {
        if (offset <= node.length) return [node, offset];
        offset -= node.length;
      }
      throw new Error('Selection offset is outside the fixture');
    };
    const [fromNode, fromOffset] = pointAt(start);
    const [toNode, toOffset] = pointAt(start + 'Select these words'.length);
    const range = document.createRange();
    range.setStart(fromNode, fromOffset);
    range.setEnd(toNode, toOffset);
    const selection = document.getSelection()!;
    selection.removeAllRanges();
    selection.addRange(range);
  });
}

async function openToolbar(page: Page) {
  await installMockStudioApi(page);
  await signInToStudio(page);
  await page.getByRole('button', { name: /^New OMI study/ }).click();
  const editor = page.locator('.omi-continuous-tiptap-editor[contenteditable="true"]').first();
  await editor.click();
  await page.keyboard.insertText('Select these words to format them.');
  await expect(editor).toContainText('Select these words to format them.');
  await selectText(editor);
  const toolbar = page.locator('.omi-rich-text-toolbar');
  await expect(toolbar).toBeVisible();
  return { editor, toolbar };
}

async function expectNoScrollbars(toolbar: Locator) {
  // Selection following and ResizeObserver can reposition the whole panel.
  // Read every rectangle in one browser frame instead of mixing old/new origins.
  await expect.poll(() => toolbar.evaluate((root) => {
    const errors: string[] = [];
    const box = root.getBoundingClientRect();
    if (box.left < 0 || box.top < 0 || box.right > innerWidth || box.bottom > innerHeight) {
      errors.push('Panel outside viewport');
    }
    const panels = [root, ...root.querySelectorAll<HTMLElement>(
      '.omi-rich-text-toolbar-row, .omi-selection-action-toolbar, .omi-rich-text-popover',
    )];
    for (const panel of panels) {
      if (panel.scrollWidth > panel.clientWidth + 1 || panel.scrollHeight > panel.clientHeight + 1) {
        errors.push(`Overflow: ${panel.className}`);
      }
    }
    for (const control of root.querySelectorAll('button, input, select')) {
      const rect = control.getBoundingClientRect();
      if (rect.left < box.left - 1 || rect.top < box.top - 1
        || rect.right > box.right + 1 || rect.bottom > box.bottom + 1) {
        errors.push(`Control outside panel: ${control.getAttribute('aria-label') ?? control.textContent}`);
      }
    }
    return errors;
  })).toEqual([]);
}

test('desktop selection tools wrap without scrolling, including expanded tools', async ({ page }) => {
  const { toolbar } = await openToolbar(page);
  for (const width of [1916, 1440, 900, 761]) {
    await page.setViewportSize({ width, height: 900 });
    await expectNoScrollbars(toolbar);
    await toolbar.getByRole('button', { name: 'More text tools', exact: true }).click();
    await expect(toolbar.locator('.omi-rich-text-more-menu')).toBeVisible();
    await expectNoScrollbars(toolbar);
    const box = (await toolbar.boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.y).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(width);
    expect(box.y + box.height).toBeLessThanOrEqual(900);
    await toolbar.getByRole('button', { name: 'Cancel', exact: true }).click();
  }
});

test('dragging and resizing remember the panel without losing the text selection', async ({ page }) => {
  const { editor, toolbar } = await openToolbar(page);
  const selectionLength = await toolbar.getAttribute('data-selection-length');
  const moveHandle = toolbar.getByRole('button', { name: /^Move toolbar/ });
  const before = (await toolbar.boundingBox())!;
  const handle = (await moveHandle.boundingBox())!;
  const dx = -40 - before.x;
  const dy = 520 - before.y;
  await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2);
  await page.mouse.down();
  await page.mouse.move(handle.x + handle.width / 2 + dx, handle.y + handle.height / 2 + dy, { steps: 8 });
  await page.mouse.up();
  const pin = toolbar.getByRole('button', { name: 'Pin toolbar position', exact: true });
  await expect(pin).toHaveAttribute('aria-pressed', 'false');
  await expect(toolbar).toHaveAttribute('data-selection-length', selectionLength!);
  const moved = (await toolbar.boundingBox())!;
  expect(moved.x).toBe(0);
  expect(moved.y).toBeCloseTo(520, 0);
  await pin.click();
  await expect(toolbar).toHaveAttribute('data-pinned', 'true');
  await expect.poll(() => toolbar.boundingBox()).toEqual(moved);

  const resize = (await toolbar.getByRole('button', { name: /^Resize toolbar/ }).boundingBox())!;
  await page.mouse.move(resize.x + resize.width / 2, resize.y + resize.height / 2);
  await page.mouse.down();
  await page.mouse.move(resize.x + resize.width / 2 - 160, resize.y + resize.height / 2 + 60, { steps: 8 });
  await page.mouse.up();
  const resized = (await toolbar.boundingBox())!;
  expect(resized.x).toBe(0);
  expect(resized.width).toBeCloseTo(moved.width - 160, 0);
  expect(resized.height).toBeGreaterThanOrEqual(moved.height + 59);
  await expectNoScrollbars(toolbar);
  await expect(toolbar).toHaveAttribute('data-selection-length', selectionLength!);
  await toolbar.getByRole('button', { name: 'Bold / strong', exact: true }).click();
  await expect.poll(async () => (await editor.locator('strong').allTextContents()).join(''))
    .toContain('Select these words');

  await editor.press('Escape');
  await expect(toolbar).toHaveCount(0);
  // Escape suppresses the current selection until the user makes a new one.
  await editor.press('ArrowRight');
  await selectText(editor);
  await expect(toolbar).toBeVisible();
  await page.evaluate(() => window.dispatchEvent(new Event('scroll')));
  await expect.poll(() => toolbar.boundingBox()).toEqual(resized);

  await page.reload();
  const restoredText = 'Select these words to format them.';
  const restoredParagraph = editor.locator('p').filter({ hasText: restoredText });
  await restoredParagraph.click();
  await page.keyboard.press('Home');
  await page.keyboard.press('Shift+End');
  await expect(toolbar).toHaveAttribute('data-selection-length', String(restoredText.length));
  await expect(toolbar).toHaveAttribute('data-pinned', 'true');
  await expect.poll(() => toolbar.boundingBox()).toEqual(resized);

  // A smaller window clamps the remembered panel into view.
  await page.setViewportSize({ width: 800, height: 600 });
  await expect.poll(async () => {
    const box = (await toolbar.boundingBox())!;
    return box.x >= 0 && box.y >= 0 && box.x + box.width <= 800 && box.y + box.height <= 600;
  }).toBe(true);

  // Desktop placement does not displace the mobile bottom toolbar.
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(moveHandle).toHaveCount(0);
  await expect(toolbar).toBeVisible();
  const mobile = (await toolbar.boundingBox())!;
  expect(mobile.x).toBeGreaterThanOrEqual(0);
  expect(mobile.x + mobile.width).toBeLessThanOrEqual(390);
  await page.setViewportSize({ width: 1440, height: 900 });
  await expect(toolbar).toHaveAttribute('data-pinned', 'true');
  await expect.poll(() => toolbar.boundingBox()).toEqual(resized);
  await toolbar.getByRole('button', { name: 'Reset toolbar size and position', exact: true }).click();
  await expect(toolbar).toHaveAttribute('data-pinned', 'false');
  expect((await toolbar.boundingBox())!.width).toBe(704);
});

test('panel placement also works with the keyboard and can return to selection following', async ({ page }) => {
  const { toolbar } = await openToolbar(page);
  const pin = toolbar.getByRole('button', { name: 'Pin toolbar position', exact: true });
  await pin.click();
  await expect(pin).toHaveAttribute('aria-pressed', 'true');
  const before = (await toolbar.boundingBox())!;
  await toolbar.getByRole('button', { name: /^Move toolbar/ }).press('Shift+ArrowRight');
  expect((await toolbar.boundingBox())!.x).toBeCloseTo(before.x + 40, 0);
  await expect(pin).toHaveAttribute('aria-pressed', 'false');
  const moved = (await toolbar.boundingBox())!;
  await pin.click();
  await expect(pin).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(() => toolbar.boundingBox()).toEqual(moved);
  await toolbar.getByRole('button', { name: /^Resize toolbar/ }).press('ArrowRight');
  expect((await toolbar.boundingBox())!.width).toBeCloseTo(before.width + 10, 0);
  await pin.click();
  await expect(pin).toHaveAttribute('aria-pressed', 'false');
  await expect(toolbar).toHaveAttribute('data-pinned', 'false');
});


test('authoring font picker loads installed families only on request and keeps common fonts', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, 'queryLocalFonts', {
      configurable: true,
      value: async () => [{ family: 'Local Test Serif', fullName: 'Local Test Serif Regular', postscriptName: 'LocalTestSerif-Regular', style: 'Regular' }],
    });
  });
  const { editor, toolbar } = await openToolbar(page);
  await toolbar.getByRole('button', { name: 'Character formatting', exact: true }).click();
  const panel = toolbar.locator('.omi-direct-formatting');
  const family = panel.getByRole('combobox', { name: 'Font family', exact: true });
  await expect(family.locator('option[value="Local Test Serif"]')).toHaveCount(0);
  await panel.getByRole('button', { name: 'Load system fonts', exact: true }).click();
  await expect(family.locator('option[value="Local Test Serif"]')).toHaveCount(1);
  await expect(family.locator('option[value="Arial"]')).toHaveCount(1);
  await family.selectOption('Local Test Serif');
  await expect(editor.locator('[data-omi-source-font="Local Test Serif"]')).toHaveText('Select these words');
  await expect(panel.getByRole('button', { name: 'Refresh system fonts', exact: true })).toBeEnabled();
});

test('authoring font picker keeps common fonts when local access is denied', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, 'queryLocalFonts', {
      configurable: true,
      value: async () => { throw new DOMException('Permission denied', 'NotAllowedError'); },
    });
  });
  const { editor, toolbar } = await openToolbar(page);
  await toolbar.getByRole('button', { name: 'Character formatting', exact: true }).click();
  const panel = toolbar.locator('.omi-direct-formatting');
  await panel.getByRole('button', { name: 'Load system fonts', exact: true }).click();
  await expect(panel.getByRole('status')).toHaveText('Could not read system fonts');
  await panel.getByRole('combobox', { name: 'Font family', exact: true }).selectOption('Arial');
  await expect(editor.locator('[data-omi-source-font="Arial"]')).toHaveText('Select these words');
});

test('authoring font family picker changes selected text and restores the inherited font', async ({ page }) => {
  const { editor, toolbar } = await openToolbar(page);
  await toolbar.getByRole('button', { name: 'Character formatting', exact: true }).click();
  const panel = toolbar.locator('.omi-direct-formatting');
  const family = panel.getByRole('combobox', { name: 'Font family', exact: true });
  await expect(family.locator('option[value="Arial"]')).toHaveText('Arial');
  await family.selectOption('Arial');
  const formatted = editor.locator('[data-omi-source-font="Arial"]');
  await expect(formatted).toHaveText('Select these words');
  await expect(formatted).toHaveCSS('font-family', /Arial/);
  await expect(family).toHaveValue('Arial');
  await family.selectOption('Times New Roman');
  await expect(editor.locator('[data-omi-source-font="Times New Roman"]')).toHaveText('Select these words');
  await expect(editor.locator('[data-omi-source-font="Arial"]')).toHaveCount(0);
  const custom = panel.getByRole('textbox', { name: 'Font family', exact: true });
  await custom.fill('Publisher Serif');
  await panel.getByRole('button', { name: 'Apply: Font family', exact: true }).click();
  await expect(editor.locator('[data-omi-source-font="Publisher Serif"]')).toHaveText('Select these words');
  await expect(family).toHaveValue('Publisher Serif');
  await panel.getByRole('button', { name: 'Reset: Font family', exact: true }).click();
  await expect(editor.locator('[data-omi-source-font]')).toHaveCount(0);
  await expect(editor).toContainText('Select these words to format them.');
});

test('publication font fallback retains original face for multilingual text', async ({ page }) => {
  await page.goto('/');
  const result = await page.evaluate(async () => {
    const { authorFontStyle } = await import('/src/services/embeddedCss.ts');
    const { clonePublicationStyleTemplate, publicationAuthorFontOverrideCss } = await import('/src/services/publicationStyleExport.ts');
    const style = clonePublicationStyleTemplate();
    style.fonts.body.family = 'Publisher Test Serif';
    style.overrideAuthorFonts = true;
    const host = document.createElement('div');
    host.id = 'font-fallback-test';
    const rule = document.createElement('style');
    rule.textContent = publicationAuthorFontOverrideCss(style, '#font-fallback-test')
      + '#font-fallback-test .note { --omi-publication-primary-font: "Publisher Note Serif"; }';
    const run = document.createElement('span');
    run.dataset.omiSourceFont = 'Original Greek Font';
    run.style.cssText = authorFontStyle('Original Greek Font');
    run.textContent = 'árvíztűrő Ἐν ἀρχῇ שָׁלוֹם العربية';
    host.append(run);
    document.body.append(host, rule);
    const overridden = getComputedStyle(run).fontFamily;
    const text = run.textContent;
    host.className = 'note';
    const note = document.createElement('div');
    note.className = 'note';
    host.append(note);
    note.append(run);
    const noteFont = getComputedStyle(run).fontFamily;
    style.overrideAuthorFonts = false;
    rule.textContent = publicationAuthorFontOverrideCss(style, '#font-fallback-test');
    const restored = getComputedStyle(run).fontFamily;
    const original = run.dataset.omiSourceFont;
    rule.remove();
    host.remove();
    return { overridden, noteFont, restored, original, text };
  });
  expect(result.overridden).toMatch(/^"?Publisher Test Serif"?,\s*"?Original Greek Font"?/);
  expect(result.noteFont).toMatch(/^"?Publisher Note Serif"?,\s*"?Original Greek Font"?/);
  expect(result.restored).toMatch(/^"?Original Greek Font"?/);
  expect(result.overridden).toContain('Noto Sans Hebrew');
  expect(result.overridden).toContain('Noto Naskh Arabic');
  expect(result.original).toBe('Original Greek Font');
  expect(result.text).toBe('árvíztűrő Ἐν ἀρχῇ שָׁלוֹם العربية');
});

test('saved author font survives a reversible publication font override', async ({ page }) => {
  const { editor, toolbar } = await openToolbar(page);
  await toolbar.getByRole('button', { name: 'Character formatting', exact: true }).click();
  await toolbar.getByRole('combobox', { name: 'Font family', exact: true }).selectOption('Arial');
  await expect(editor.locator('[data-omi-source-font="Arial"]')).toHaveText('Select these words');
  const saved = await page.evaluate(async () => {
    const { useStudioStore } = await import('/src/app/useStudioStore.ts');
    const { serializeOmiJson } = await import('/src/services/exportOmi.ts');
    const { parseOmiJson } = await import('/src/services/omiPortableFormat.ts');
    const { loadPublicationStyle, buildPublicationStyleCss } = await import('/src/services/publicationStyleExport.ts');
    const { stageAppliedPublicationStyle } = await import('/src/app/publicationTemplateActions.ts');
    // A blank study has no title until the author supplies one. Portable OMI
    // requires a non-empty title; exercise the real metadata action before saving.
    useStudioStore.getState().setTitle('Author font round-trip');
    useStudioStore.getState().checkpoint('manual');
    const before = parseOmiJson(serializeOmiJson(useStudioStore.getState().manuscript));
    const style = loadPublicationStyle(before);
    stageAppliedPublicationStyle({ ...style, overrideAuthorFonts: true });
    useStudioStore.getState().checkpoint('manual');
    const overridden = parseOmiJson(serializeOmiJson(useStudioStore.getState().manuscript));
    const persisted = loadPublicationStyle(overridden);
    stageAppliedPublicationStyle({ ...persisted, overrideAuthorFonts: false });
    useStudioStore.getState().checkpoint('manual');
    const restored = parseOmiJson(serializeOmiJson(useStudioStore.getState().manuscript));
    return {
      before: JSON.stringify(before.sections),
      overridden: JSON.stringify(overridden.sections),
      restored: JSON.stringify(restored.sections),
      enabled: persisted.overrideAuthorFonts,
      disabled: loadPublicationStyle(restored).overrideAuthorFonts,
      printCss: buildPublicationStyleCss(persisted, 'print'),
      htmlCss: buildPublicationStyleCss(persisted, 'html'),
      restoredCss: buildPublicationStyleCss(loadPublicationStyle(restored), 'html'),
    };
  });
  expect(saved.before).toContain('omiSourceFont');
  expect(saved.before).toContain('Arial');
  expect(saved.overridden).toBe(saved.before);
  expect(saved.restored).toBe(saved.before);
  expect(saved.enabled).toBe(true);
  expect(saved.disabled).toBe(false);
  expect(saved.printCss).toContain('[data-omi-source-font] { font-family: var(--omi-publication-primary-font), var(--omi-author-font-family,');
  expect(saved.htmlCss).toContain('[data-omi-source-font] { font-family: var(--omi-publication-primary-font), var(--omi-author-font-family,');
  expect(saved.restoredCss).not.toContain('[data-omi-source-font] { font-family: var(--omi-publication-primary-font), var(--omi-author-font-family,');
});

test('shared character and paragraph icon panels edit independent properties and restore inherited formatting', async ({ page }) => {
  const { editor, toolbar } = await openToolbar(page);
  const character = toolbar.getByRole('button', { name: 'Character formatting', exact: true });
  await character.click();
  const panel = toolbar.locator('.omi-direct-formatting');
  const size = panel.getByRole('spinbutton', { name: 'Font size (pt)', exact: true });
  const sizeChoices = panel.getByRole('combobox', { name: 'Font size (pt)', exact: true });
  await expect(sizeChoices.locator('option[value="12"]')).toHaveText('12 pt');
  await sizeChoices.selectOption('14');
  await expect(editor.locator('[data-omi-format="omiFontSize"][data-omi-format-value="14"]')).toHaveText('Select these words');
  await size.fill('16');
  await panel.getByRole('button', { name: 'Apply: Font size (pt)', exact: true }).click();
  await expect(editor.locator('[data-omi-format="omiFontSize"][data-omi-format-value="16"]')).toHaveText('Select these words');
  await panel.getByRole('combobox', { name: 'Underline style', exact: true }).selectOption('double');
  await expect(editor.locator('u[data-omi-underline-variant="double"]')).toHaveText('Select these words');
  await panel.getByRole('button', { name: 'Reset: Font size (pt)', exact: true }).click();
  await expect(editor.locator('[data-omi-format="omiFontSize"]')).toHaveCount(0);
  await expect(editor.locator('u[data-omi-underline-variant="double"]')).toHaveText('Select these words');
  await toolbar.getByRole('button', { name: 'Paragraph formatting', exact: true }).click();
  await panel.getByRole('button', { name: 'Align right', exact: true }).click();
  const paragraph = editor.locator('p').filter({ hasText: 'Select these words' });
  await expect(paragraph).toHaveAttribute('data-omialign', 'right');
  await panel.getByRole('spinbutton', { name: 'Left indent (pt)', exact: true }).fill('18');
  await panel.getByRole('button', { name: 'Apply: Left indent (pt)', exact: true }).click();
  await expect(paragraph).toHaveAttribute('data-omileftindent', '18');
  await expect(paragraph).toHaveAttribute('data-omialign', 'right');
  await panel.getByRole('button', { name: 'Reset paragraph formatting', exact: true }).click();
  await expect(paragraph).not.toHaveAttribute('data-omialign', 'right');
  await expect(paragraph).not.toHaveAttribute('data-omileftindent', '18');
  await expect(editor.locator('u[data-omi-underline-variant="double"]')).toHaveText('Select these words');
  await expect(paragraph).toHaveText('Select these words to format them.');
});


test('paragraph decoration icons edit independent background, border and tab definitions', async ({ page }) => {
  const { editor, toolbar } = await openToolbar(page);
  await toolbar.getByRole('button', { name: 'Paragraph formatting', exact: true }).click();
  const panel = toolbar.locator('.omi-direct-formatting');
  const paragraph = editor.locator('p').filter({ hasText: 'Select these words' });
  await panel.getByLabel('Paragraph background', { exact:true }).fill('#e2efda');
  await panel.getByRole('button',{name:'Apply: Paragraph background',exact:true}).click();
  await expect(paragraph).toHaveAttribute('data-omiparagraphbackground','#E2EFDA');
  await panel.getByRole('button',{name:'Borders',exact:true}).click();
  await panel.getByRole('button',{name:'Apply: Borders',exact:true}).click();
  await expect(paragraph).toHaveAttribute('data-omiparagraphborders',JSON.stringify({bottom:{style:'single',width:1,color:'#000000',space:4}}));
  await panel.getByRole('button',{name:'Tab stops',exact:true}).click();
  await panel.getByLabel('Position (pt)',{exact:true}).fill('340.15');
  await panel.getByLabel('Alignment',{exact:true}).selectOption('right');
  await panel.getByLabel('Leader',{exact:true}).selectOption('dot');
  await panel.getByRole('button',{name:'Add: Tab stops',exact:true}).click();
  await expect(paragraph).toHaveAttribute('data-omiparagraphtabs',JSON.stringify([{position:340.15,alignment:'right',leader:'dot'}]));
  await expect(paragraph).toHaveAttribute('data-omiparagraphbackground','#E2EFDA');
  await panel.getByRole('button',{name:'Remove: 340.15 pt',exact:true}).click();
  await expect(paragraph).not.toHaveAttribute('data-omiparagraphtabs',/./);
  await expect(paragraph).toHaveAttribute('data-omiparagraphborders',/bottom/);
  await panel.getByRole('button',{name:'Reset paragraph formatting',exact:true}).click();
  await expect(paragraph).not.toHaveAttribute('data-omiparagraphbackground',/./);
  await expect(paragraph).not.toHaveAttribute('data-omiparagraphborders',/./);
  await expect(paragraph).toHaveText('Select these words to format them.');
});


test('native list numbering controls set Roman format, start, custom label and explicit restart', async ({page}) => {
  const {editor,toolbar} = await openToolbar(page);
  await toolbar.getByRole('button',{name:'Paragraph formatting',exact:true}).click();
  const panel = toolbar.locator('.omi-direct-formatting');
  await panel.getByRole('button',{name:'Numbered list',exact:true}).click();
  const list = editor.locator('ol').filter({hasText:'Select these words'});
  await expect(list).toHaveCount(1);
  await selectText(editor);
  if (!(await panel.isVisible())) await toolbar.getByRole('button',{name:'Paragraph formatting',exact:true}).click();
  await panel.getByRole('button',{name:'List numbering',exact:true}).click();
  await panel.getByLabel('Number format',{exact:true}).selectOption('upperRoman');
  await panel.getByLabel('Start at',{exact:true}).fill('3');
  await panel.getByLabel('Number label (%1–%9)',{exact:true}).fill('Article %1)');
  await panel.getByRole('button',{name:'Apply: List numbering',exact:true}).click();
  await expect(list).toHaveAttribute('data-omilistformat','upperRoman');
  await expect(list).toHaveAttribute('start','3');
  await expect(list).toHaveAttribute('data-omilistlabel','Article %1)');
  const previous = await list.getAttribute('data-omilistid');
  expect(previous).toBeTruthy();
  await panel.getByRole('button',{name:'Restart sequence',exact:true}).click();
  await expect(list).not.toHaveAttribute('data-omilistid',previous!);
  await expect(list).toHaveAttribute('data-omilistoverridestart','3');
  await expect(list.locator('li')).toHaveText('Select these words to format them.');
});


test('ligature controls and hidden text icon preserve independent typography and editable text', async ({page}) => {
  const {editor,toolbar}=await openToolbar(page);
  await toolbar.getByRole('button',{name:'Character formatting',exact:true}).click();
  const panel=toolbar.locator('.omi-direct-formatting');
  await panel.getByRole('combobox',{name:'Ligatures',exact:true}).selectOption('standardContextual');
  const ligatures=editor.locator('[data-omi-format="omiLigatures"][data-omi-format-value="standardContextual"]');
  await expect(ligatures).toHaveText('Select these words');
  const hidden=panel.getByRole('button',{name:'Hidden text',exact:true});
  await hidden.click();
  await expect(hidden).toHaveAttribute('aria-pressed','true');
  const marked=editor.locator('[data-omi-format="omiHiddenText"]');
  await expect(marked).toHaveText('Select these words');
  await expect(ligatures).toHaveText('Select these words');
  await hidden.click();
  await expect(marked).toHaveCount(0);
  await expect(ligatures).toHaveText('Select these words');
  await panel.getByRole('button',{name:'Reset: Ligatures',exact:true}).click();
  await expect(ligatures).toHaveCount(0);
  await expect(editor.locator('p').filter({hasText:'Select these words'})).toHaveText('Select these words to format them.');
});

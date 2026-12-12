import { expect, type Page } from '@playwright/test';

/** Keep the imports reachable while the editor mounts. Chromium can collect
 * the promise returned to DevTools if the same evaluation also loads a
 * manuscript with React node views. Only poll the read-only import status. */
export async function loadVisualFixtureModules(page: Page) {
  await expect(page.locator('section.editor[aria-label="Manuscript editor"]')).toBeVisible();
  const loader = await page.evaluateHandle(() => {
    const pending = Promise.all([
      import('/src/app/useStudioStore.ts'),
      import('/src/model/visualBlocks.ts'),
      import('/src/model/textBoxes.ts'),
      import('/src/model/textBoxContent.ts'),
      import('/src/model/notes.ts'),
    ]);
    const state = { pending, value: undefined as Awaited<typeof pending> | undefined, error: undefined as string | undefined };
    void pending.then(value => { state.value = value; }, error => { state.error = String(error); });
    return state;
  });
  try {
    await expect.poll(() => loader.evaluate(state => {
      if (state.error !== undefined) throw new Error(state.error);
      return Boolean(state.value);
    })).toBe(true);
    return await loader.evaluateHandle(state => {
      const [store, blocks, boxes, content, notes] = state.value!;
      return { store, blocks, boxes, content, notes };
    });
  } finally {
    await loader.dispose();
  }
}

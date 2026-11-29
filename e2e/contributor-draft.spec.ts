import { expect, test } from '@playwright/test';
import { installMockStudioApi, signInToStudio } from './support/mockStudioApi';

if (process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH)
  test.use({launchOptions:{executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH}});

test('all contributor views batch edits until Save / update and retain drafts across navigation', async ({page}) => {
  await installMockStudioApi(page);
  await signInToStudio(page);
  await page.getByRole('button',{name:/^New OMI study/}).click();
  await page.getByRole('button',{name:'Manuscript menu',exact:true}).first().click();
  const menu=page.getByRole('dialog',{name:'Manuscript menu',exact:true});
  await menu.getByRole('button',{name:'Contributors',exact:true}).click();
  const source=await page.evaluate(async () => {
    const {useStudioStore}=await import('/src/app/useStudioStore.ts');
    return JSON.stringify(useStudioStore.getState().manuscript);
  });
  await menu.getByRole('button',{name:'Add contributor',exact:true}).click();
  const card=menu.locator('.contributor-card').last();
  await card.getByRole('textbox',{name:'Given name',exact:true}).fill('Anna Maria');
  await card.getByRole('textbox',{name:'Family name',exact:true}).fill('Author');
  await card.getByRole('textbox',{name:/^Email address/}).fill('editor@example.test');
  await card.getByRole('textbox',{name:/^Personal details \/ biography/}).fill('Complete biography');
  await card.getByRole('combobox',{name:'ORCID',exact:true}).fill('0000-0002-1825-0097');
  await expect(menu.locator('.omi-properties-panel-header').getByRole('status')).toContainText('Unsaved changes');
  expect(await page.evaluate(async () => {
    const {useStudioStore}=await import('/src/app/useStudioStore.ts');
    return JSON.stringify(useStudioStore.getState().manuscript);
  })).toBe(source);
  await menu.getByRole('button',{name:'Manuscript menu',exact:true}).click();
  await menu.getByRole('button',{name:'Manuscript data',exact:true}).click();
  await menu.getByRole('button',{name:'Manuscript menu',exact:true}).click();
  await menu.getByRole('button',{name:'Contributors',exact:true}).click();
  await expect(card.getByRole('textbox',{name:'Given name',exact:true})).toHaveValue('Anna Maria');
  await menu.getByRole('button',{name:'Save / update',exact:true}).click();
  await expect(menu.getByRole('button',{name:'Save / update',exact:true})).toBeDisabled();
  const saved=await page.evaluate(async () => {
    const {useStudioStore}=await import('/src/app/useStudioStore.ts');
    return useStudioStore.getState().manuscript;
  });
  expect(saved.agents.some(agent => agent.email === 'editor@example.test')).toBe(true);
  await card.getByRole('textbox',{name:'Given name',exact:true}).fill('Discarded edit');
  await menu.getByRole('button',{name:'Discard changes',exact:true}).click();
  await expect(card.getByRole('textbox',{name:'Given name',exact:true})).toHaveValue('Anna Maria');
});

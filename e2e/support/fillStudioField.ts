import { expect, type Locator } from '@playwright/test';

/** Firefox BiDi's insertText assigns .value directly, which also updates
 * React's value tracker before the input event. Exercise real keys instead. */
export async function fillStudioField(field: Locator, value: string) {
  if (field.page().context().browser()?.browserType().name() !== 'firefox') {
    await field.fill(value);
    return;
  }
  await expect(field).toBeEditable();
  await field.press('ControlOrMeta+a');
  if (value) await field.pressSequentially(value);
  else await field.press('Backspace');
  await expect(field).toHaveValue(value);
}

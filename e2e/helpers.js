import { expect } from '@playwright/test';

/**
 * Helpers shared by the character specs.
 *
 * The sample comic draws JJ and Mikey in the block-world style and keeps them
 * as its own characters, so the picker can show a ready-made "🧍 JJ" (the
 * blocky starter) right below the comic's own. A spec that wants one of them
 * says which: a blocky figure is either built or taken from Ready-made, never
 * the sample's.
 */

/** Open the character picker the way the Character tool does. */
export const openLibrary = async (page) => {
  await page.locator('#tools button[data-tool="character"]').click();
  const dialog = page.getByRole('dialog', { name: 'Add a character' });
  await expect(dialog).toBeVisible();
  return dialog;
};

/**
 * The pick button of a ready-made character in an open picker: the card that
 * is not one of the comic's own (only those carry a ✏️ Change button).
 * @param {import('@playwright/test').Locator} dialog the open picker
 * @param {string} name
 */
export const readyMadePick = (dialog, name) => dialog.locator(
  `.characters-card:not(:has(.characters-card-edit)) .characters-card-pick[aria-label="🧍 ${name}"]`,
);

/** Add a ready-made (blocky starter) character by name. */
export const addReadyMade = async (page, name) => {
  const dialog = await openLibrary(page);
  await readyMadePick(dialog, name).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByRole('button', { name: '✏️ Change look' })).toBeVisible();
};

/**
 * Build a child's own blocky kid (the builder starts in Blocky) and add it:
 * a spec that needs a blocky figure makes one, because the sample's own JJ
 * and Mikey are drawn in the block-world style.
 * @param {import('@playwright/test').Page} page
 * @param {string} name
 */
export const addBlockyKid = async (page, name) => {
  const dialog = await openLibrary(page);
  await dialog.getByRole('button', { name: '✨ Make a new one' }).click();
  const builder = page.getByRole('dialog', { name: '✨ Make a character' });
  await expect(builder).toBeVisible();
  await builder.getByPlaceholder('Hero name').fill(name);
  await builder.getByRole('button', { name: '✅ Add to page' }).click();
  await expect(builder).toBeHidden();
  await expect(page.getByRole('button', { name: '✏️ Change look' })).toBeVisible();
  await expect(page.locator('#undo')).toHaveAttribute('title', `Undo add ${name}`);
};

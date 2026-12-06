import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { unzipSync, strFromU8 } from 'fflate';
import { test, expect } from '@playwright/test';

/**
 * Change shape, driven the way a child does it (plan v2 section 5): open the
 * checked-in Wide comic, press the real 📐 Change shape button in the page
 * group, pick Tall, look at the picture and the warnings, press Change, then
 * press Ctrl+Z. The app has no debug hook, so every step is a real button.
 *
 * The page size is read from the .comic file the app saves, so the check is the
 * comic itself, not a label: 1240 x 1754 after Change, 1760 x 990 after Undo.
 */
const WIDE_FIXTURE = fileURLToPath(new URL('../test/fixtures/wide-3page.comic', import.meta.url));

/**
 * The page size of the comic the app really saves, read out of the .comic zip.
 * @param {import('@playwright/test').Page} page
 * @returns {Promise<{ width: number, height: number }>}
 */
async function savedPageSize(page) {
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.locator('#save-file').click(),
  ]);
  const path = await download.path();
  const entries = unzipSync(new Uint8Array(readFileSync(path)));
  const comic = JSON.parse(strFromU8(entries['comic.json']));
  return { width: comic.page.width, height: comic.page.height };
}

test('Change shape turns a Wide comic Tall, and Undo puts the pages back', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));

  await page.goto('./');

  // The checked-in Wide fixture, opened the way a child opens a comic.
  const chooser = page.waitForEvent('filechooser');
  await page.locator('#open-file').click();
  await (await chooser).setFiles(WIDE_FIXTURE);
  await expect(page.locator('.page-thumb')).toHaveCount(3);
  expect(await savedPageSize(page)).toEqual({ width: 1760, height: 990 });

  // The real tool button from the page group.
  await page.locator('#tools button', { hasText: 'Change shape' }).click();
  const dialog = page.locator('dialog.shapes-dialog');
  await expect(dialog).toBeVisible();

  // Tall is new for this comic: its card is a choice, and Change is offered.
  const tallCard = dialog.locator('.shape-card[data-shape="tall"]');
  await expect(tallCard).toBeVisible();
  await expect(dialog.locator('.shape-card[data-shape="wide"] .shape-now')).toBeVisible();
  await tallCard.click();

  // The preview is a real picture of the page as Tall, and the warnings area
  // is always there (this fixture has nothing that will not fit).
  await expect(dialog.locator('.shapes-preview-image')).toBeVisible();
  await expect(dialog.locator('.shapes-preview-image')).toHaveAttribute('src', /^data:image\/jpeg/);
  await expect(dialog.locator('.shapes-warnings-area')).toBeVisible();
  await expect(dialog.locator('.shapes-clear')).toBeVisible();

  // Nothing may change until a copy is really kept: this build has no backup
  // service yet (piece 15 hands it in), so the ticked box must stop the change
  // with one plain sentence. Cancel, then look at what was really saved.
  await dialog.locator('.shapes-change').click();
  await expect(dialog.locator('.shapes-message')).toHaveText(
    "I couldn't keep a copy, so nothing was changed.",
  );
  await dialog.locator('.shapes-cancel').click();
  await expect(dialog).toBeHidden();
  expect(await savedPageSize(page)).toEqual({ width: 1760, height: 990 });

  // Same again, with the box unticked: now the pages change, in one step.
  await page.locator('#tools button', { hasText: 'Change shape' }).click();
  await expect(dialog).toBeVisible();
  await dialog.locator('.shape-card[data-shape="tall"]').click();
  await dialog.locator('.shapes-keep-copy').uncheck();
  await dialog.locator('.shapes-change').click();
  await expect(dialog).toBeHidden();
  await expect(page.locator('#status')).toHaveText("Changed to Tall. Press ↩️ Undo if you don't like it.");
  expect(await savedPageSize(page)).toEqual({ width: 1240, height: 1754 });

  // One undo step for the whole conversion.
  await page.keyboard.press('Control+z');
  await expect(page.locator('#undo')).toBeDisabled();
  expect(await savedPageSize(page)).toEqual({ width: 1760, height: 990 });

  expect(errors).toEqual([]);
});

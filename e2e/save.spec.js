import { test, expect } from '@playwright/test';

test('work is saved and offered back after a reload', async ({ page }) => {
  await page.goto('./');
  await page.locator('.page-add').click();
  await page.locator('.page-add').click();
  await expect(page.locator('.page-thumb')).toHaveCount(5);
  await expect(page.locator('#saved')).toHaveText('Saved ✓');

  await page.reload();
  const dialog = page.locator('#recover-dialog');
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: 'Yes, open it' }).click();
  await expect(page.locator('.page-thumb')).toHaveCount(5);

  await page.reload();
  await dialog.getByRole('button', { name: 'Start a new comic' }).click();
  await expect(page.locator('.page-thumb')).toHaveCount(1);
});

test('a comic can be saved to a file and opened again', async ({ page }) => {
  await page.goto('./');
  await page.locator('.page-add').click();
  await expect(page.locator('.page-thumb')).toHaveCount(4);
  const [download] = await Promise.all([page.waitForEvent('download'), page.locator('#save-file').click()]);
  expect(download.suggestedFilename()).toBe('the-amazing-story-of-jj-and-mikey.comic');
  const path = await download.path();

  await page.reload();
  await page.locator('#recover-dialog').getByRole('button', { name: 'Start a new comic' }).click();
  await expect(page.locator('.page-thumb')).toHaveCount(1);
  const chooser = page.waitForEvent('filechooser');
  await page.locator('#open-file').click();
  await (await chooser).setFiles(path);
  await expect(page.locator('.page-thumb')).toHaveCount(4);
});

test('opening a changed copy of a saved comic asks, and a copy is the default', async ({ page }) => {
  await page.goto('./');
  await page.locator('.page-add').click();
  await expect(page.locator('.page-thumb')).toHaveCount(4);
  const [download] = await Promise.all([page.waitForEvent('download'), page.locator('#save-file').click()]);
  const path = await download.path();

  // The comic here moves on: it has one more page than the file on the laptop.
  await page.locator('.page-add').click();
  await expect(page.locator('.page-thumb')).toHaveCount(5);

  const chooser = page.waitForEvent('filechooser');
  await page.locator('#open-file').click();
  await (await chooser).setFiles(path);

  // The file is the same comic, changed: it is a question, not a replacement.
  const dialog = page.locator('#import-conflict-dialog');
  await expect(dialog).toBeVisible();
  await expect(dialog.locator('[data-text]')).toHaveText(
    'You already have this comic. Open this file as a copy, or replace yours?',
  );
  const copyBtn = dialog.getByRole('button', { name: 'Open as a copy' });
  await expect(copyBtn).toHaveClass(/primary/);

  await copyBtn.click();
  await expect(dialog).toBeHidden();
  // The file's four pages are open, as a copy.
  await expect(page.locator('.page-thumb')).toHaveCount(4);
  await expect(page.locator('#status [data-status-text]')).toContainText('copy');

  // Both are still here: the comic that was here, and the copy.
  await page.reload();
  const recover = page.locator('#recover-dialog');
  await expect(recover).toBeVisible();
  await expect(recover.locator('[data-list]')).toBeVisible();
  // The comic open now is the copy, named as one; the original is still listed.
  await expect(recover.locator('[data-title]')).toContainText('copy');
});

test('opening a changed copy can replace the comic here when that is chosen', async ({ page }) => {
  await page.goto('./');
  await page.locator('.page-add').click();
  await expect(page.locator('.page-thumb')).toHaveCount(4);
  const [download] = await Promise.all([page.waitForEvent('download'), page.locator('#save-file').click()]);
  const path = await download.path();
  await page.locator('.page-add').click();
  await expect(page.locator('.page-thumb')).toHaveCount(5);

  const chooser = page.waitForEvent('filechooser');
  await page.locator('#open-file').click();
  await (await chooser).setFiles(path);
  const dialog = page.locator('#import-conflict-dialog');
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: 'Replace mine' }).click();
  await expect(dialog).toBeHidden();
  // The file's four pages are the comic now.
  await expect(page.locator('.page-thumb')).toHaveCount(4);
  await page.reload();
  const recover = page.locator('#recover-dialog');
  await expect(recover).toBeVisible();
  // The five-page comic that was here was newer than the file, so it is kept
  // beside it, named for what it is: nothing newer is thrown away.
  await expect(recover.locator('[data-list]')).toBeVisible();
  await expect(recover.locator('[data-list] button')).toHaveCount(1);
  await expect(recover.locator('[data-list] button')).toContainText('before replace');
  await expect(recover.locator('[data-title]')).not.toContainText('before replace');
});

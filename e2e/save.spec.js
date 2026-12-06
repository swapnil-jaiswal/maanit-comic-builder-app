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

import { test, expect } from '@playwright/test';

test('the editor shell loads without errors', async ({ page, browserName }) => {
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });

  await page.goto('./');
  await expect(page.locator('h1')).toHaveText('Comic Studio');
  await expect(page.locator('#undo')).toBeDisabled();
  await expect(page.locator('#tools')).toBeVisible();
  await expect(page.locator('#stage')).toBeVisible();

  const version = await page.evaluate(() => navigator.userAgent);
  console.log(`${browserName}: ${version}`);
  expect(errors).toEqual([]);
});

test('the service worker registers under the base path', async ({ page }) => {
  await page.goto('./');
  const scope = await page.evaluate(async () => {
    const reg = await navigator.serviceWorker.ready;
    return reg.scope;
  });
  expect(new URL(scope).pathname).toBe(process.env.BASE_PATH || '/');
});

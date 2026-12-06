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

test('the first visit does not reload the page', async ({ page }) => {
  let navigations = 0;
  page.on('framenavigated', (f) => { if (f === page.mainFrame()) navigations += 1; });
  await page.goto('./');
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.waitForTimeout(1000);
  expect(navigations).toBe(1);
});

test('the app opens offline after the first visit', async ({ page, context }) => {
  await page.goto('./');
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.reload(); // now controlled by the worker
  await context.setOffline(true);
  await page.reload();
  await expect(page.locator('h1')).toHaveText('Comic Studio');
  await context.setOffline(false);
});

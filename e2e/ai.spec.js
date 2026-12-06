import { test, expect } from '@playwright/test';
import { createHash } from 'node:crypto';

// A 2 x 2 white JPEG, the smallest picture the panel can place.
const JPEG =
  '/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/wAALCAACAAIBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AKp//2Q==';

test('AI is off until a grown-up turns it on', async ({ page }) => {
  await page.goto('./');
  await page.locator('#tools button[data-tool="ai-art"]').click();
  await expect(page.getByText('AI pictures are off')).toBeVisible();
  await expect(page.getByRole('button', { name: /Grown-up settings \(ask a grown-up\)/ })).toBeVisible();
});

test('a picture is checked by a grown-up before it is placed', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const pinHash = createHash('sha256').update('1234').digest('hex');
  await page.addInitScript((hash) => {
    globalThis.localStorage.setItem('comic-studio:ai', JSON.stringify({ enabled: true, workerUrl: 'https://ai.example.test', pinHash: hash }));
  }, pinHash);
  let sent = null;
  await page.route('https://ai.example.test/image', async (route) => {
    sent = JSON.parse(route.request().postData() || '{}');
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      headers: { 'access-control-allow-origin': '*' },
      body: JSON.stringify({ image: `data:image/jpeg;base64,${JPEG}` }),
    });
  });
  await page.goto('./');
  await page.locator('.page-add').click();
  await page.locator('#tools button[data-tool="ai-art"]').click();
  await page.getByRole('button', { name: /Make picture/ }).click();
  // Before the grown-up check, the real picture is nowhere on the page.
  await expect(page.getByRole('button', { name: /Grown-up check/ })).toBeVisible();
  expect(await page.locator('dialog img[src^="blob:"], dialog img[src^="data:"]').count()).toBe(0);
  await expect(page.getByRole('button', { name: /Use it/ })).toBeHidden();
  await page.getByRole('button', { name: /Grown-up check/ }).click();
  const pin = page.locator('dialog.ai-pin');
  await pin.locator('input').fill('1234');
  await pin.getByRole('button', { name: /OK/ }).click();
  await page.getByRole('button', { name: /Use it/ }).click();
  await expect(page.locator('#undo')).toHaveAttribute('title', /Undo add/);
  // The app sends picker numbers, never a written prompt.
  expect(sent && Number.isInteger(sent.who) && Number.isInteger(sent.place) && Number.isInteger(sent.mood)).toBe(true);
  expect(sent && 'prompt' in sent).toBe(false);
  expect(errors).toEqual([]);
});

test('typed words are shown to a grown-up and need the PIN before they are sent', async ({ page }) => {
  const pinHash = createHash('sha256').update('1234').digest('hex');
  await page.addInitScript((hash) => {
    globalThis.localStorage.setItem('comic-studio:ai', JSON.stringify({ enabled: true, workerUrl: 'https://ai.example.test', pinHash: hash }));
  }, pinHash);
  let calls = 0;
  await page.route('https://ai.example.test/image', async (route) => {
    calls += 1;
    await route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify({ image: `data:image/jpeg;base64,${JPEG}` }) });
  });
  await page.goto('./');
  await page.locator('#tools button[data-tool="ai-art"]').click();
  await page.getByPlaceholder(/big hat/).fill('a red kite');
  await expect(page.getByText(/This will be sent:.*a red kite/)).toBeVisible();
  await page.getByRole('button', { name: /Make picture/ }).click();
  const pin = page.locator('dialog.ai-pin');
  await expect(pin).toBeVisible();
  expect(calls).toBe(0);
  await pin.locator('input').fill('1234');
  await pin.getByRole('button', { name: /OK/ }).click();
  await expect.poll(() => calls).toBe(1);
});

import { test, expect } from '@playwright/test';
import { createHash } from 'node:crypto';

// A 2 x 2 white JPEG, the smallest picture the panel can place.
const JPEG =
  '/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/wAALCAACAAIBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AKp//2Q==';

test('AI is off until a grown-up turns it on', async ({ page }) => {
  await page.goto('./');
  await page.locator('#tools button[data-tool="ai-art"]').click();
  await expect(page.getByText('AI pictures are off')).toBeVisible();
  await expect(page.getByRole('button', { name: /Grown-up settings/ })).toBeVisible();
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
  await page.getByRole('button', { name: /Grown-up check/ }).click();
  const pin = page.locator('dialog.ai-pin');
  await pin.locator('input').fill('1234');
  await pin.getByRole('button', { name: /OK/ }).click();
  await page.getByRole('button', { name: /Use it/ }).click();
  await expect(page.locator('#undo')).toHaveAttribute('title', /Undo add/);
  expect(sent && typeof sent.prompt).toBe('string');
  expect(errors).toEqual([]);
});

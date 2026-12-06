import { test, expect } from '@playwright/test';

/** Dispatch a paste with a w x h PNG (and an optional text marker), as the browser does for Ctrl+V. */
async function pastePicture(page, { w = 400, h = 300, marker = '' } = {}) {
  await page.evaluate(async ({ w, h, marker }) => {
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const g = c.getContext('2d');
    g.fillStyle = '#3366ff';
    g.fillRect(0, 0, w, h);
    const blob = await new Promise((resolve) => c.toBlob(resolve, 'image/png'));
    const dt = new DataTransfer();
    dt.items.add(new File([blob], 'image.png', { type: 'image/png' }));
    if (marker) dt.setData('text/plain', marker);
    document.body.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
  }, { w, h, marker });
}

test.beforeEach(async ({ page }) => {
  await page.route(/^https?:\/\/(?!127\.0\.0\.1)/, (route) => route.abort());
});

test('Ctrl+V puts a clipboard picture on the page in one undo step', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('./');
  await page.locator('.page-add').click();
  await pastePicture(page);
  await expect(page.locator('#undo')).toHaveAttribute('title', /Undo paste picture/);
  await page.locator('#undo').click();
  await expect(page.locator('#undo')).not.toHaveAttribute('title', /paste picture/);
  expect(errors).toEqual([]);
});

test('a copy of the app\'s own objects is not pasted as a picture', async ({ page }) => {
  await page.goto('./');
  await page.locator('.page-add').click();
  const before = await page.locator('#undo').getAttribute('title');
  await pastePicture(page, { marker: 'comic-studio:objects:1' });
  await page.waitForTimeout(300);
  await expect(page.locator('#undo')).not.toHaveAttribute('title', /paste picture/);
  expect(await page.locator('#undo').getAttribute('title')).toBe(before);
});

test('pasting while a dialog is open does nothing', async ({ page }) => {
  await page.goto('./');
  await page.evaluate(() => {
    const d = document.createElement('dialog');
    d.id = 'test-dialog';
    document.body.append(d);
    d.showModal();
  });
  await pastePicture(page);
  await page.waitForTimeout(300);
  await expect(page.locator('#undo')).not.toHaveAttribute('title', /paste picture/);
});

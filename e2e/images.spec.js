import { test, expect } from '@playwright/test';

test('a big picture is added whole, shrunk to fit, and can be undone', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('./');
  await page.locator('.page-add').click();

  // A 2000 x 1000 picture: left half red, right half blue.
  const dataUrl = await page.evaluate(() => {
    const c = globalThis.document.createElement('canvas');
    c.width = 2000;
    c.height = 1000;
    const g = c.getContext('2d');
    g.fillStyle = '#ff0000';
    g.fillRect(0, 0, 1000, 1000);
    g.fillStyle = '#0000ff';
    g.fillRect(1000, 0, 1000, 1000);
    return c.toDataURL('image/png');
  });
  const buffer = Buffer.from(dataUrl.split(',')[1], 'base64');

  await page.locator('#tools button[data-tool="image"]').click();
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: '📁 From file' }).click();
  await (await chooser).setFiles({ name: 'drawing.png', mimeType: 'image/png', buffer });
  await page.getByRole('button', { name: '✅ Add to page' }).click();
  await expect(page.locator('#undo')).toHaveAttribute('title', 'Undo add picture');
  await page.waitForTimeout(300);

  // Both halves are on the page: the picture is scaled, not cropped.
  const colours = await page.evaluate(() => {
    const c = globalThis.document.querySelector('#stage canvas.lower-canvas');
    const data = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
    let red = 0;
    let blue = 0;
    for (let i = 0; i < data.length; i += 4) {
      if (data[i] > 200 && data[i + 1] < 50 && data[i + 2] < 50) red += 1;
      if (data[i] < 50 && data[i + 1] < 50 && data[i + 2] > 200) blue += 1;
    }
    return { red, blue };
  });
  expect(colours.red).toBeGreaterThan(1000);
  expect(colours.blue / colours.red).toBeGreaterThan(0.8);
  expect(colours.blue / colours.red).toBeLessThan(1.25);

  await page.keyboard.press('Control+z');
  await expect(page.locator('#undo')).toHaveAttribute('title', 'Undo add page');
  expect(errors).toEqual([]);
});

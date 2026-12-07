/* global document, DataTransfer, ClipboardEvent */
import { test, expect } from '@playwright/test';

/** The bytes of a whole PNG (header, one IDAT, IEND) that claims 30000 x 30000. */
function hugePng() {
  return Buffer.from([
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
    0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52,
    0, 0, 0x75, 0x30, 0, 0, 0x75, 0x30, // 30000 x 30000
    8, 6, 0, 0, 0,
    0, 0, 0, 0, // IHDR CRC (not read)
    0, 0, 0, 0, 0x49, 0x44, 0x41, 0x54, 0, 0, 0, 0, // IDAT, empty
    0, 0, 0, 0, 0x49, 0x45, 0x4e, 0x44, 0, 0, 0, 0, // IEND
  ]);
}

/** The signature and a bare IHDR: a size, but no picture behind it. */
function pngStub() {
  return hugePng().subarray(0, 33);
}

test('a text file called .png is refused when picked', async ({ page }) => {
  await page.goto('./');
  await page.locator('#tools button[data-tool="image"]').click();
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: '📁 From file' }).click();
  await (await chooser).setFiles({
    name: 'photo.png',
    mimeType: 'image/png',
    buffer: Buffer.from('<html>not a picture</html>'),
  });
  await expect(page.locator('#status')).toHaveText('That picture is not a PNG or JPEG.');
  await expect(page.locator('.images-msg')).toHaveText('That picture is not a PNG or JPEG.');
});

test('a picture whose real size is too big is refused when picked', async ({ page }) => {
  await page.goto('./');
  await page.locator('#tools button[data-tool="image"]').click();
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: '📁 From file' }).click();
  await (await chooser).setFiles({
    name: 'huge.png',
    mimeType: 'image/png',
    buffer: hugePng(),
  });
  await expect(page.locator('#status')).toHaveText(/too many pixels/);
});

test('a PNG that is only a header and a signature is refused', async ({ page }) => {
  await page.goto('./');
  await page.locator('#tools button[data-tool="image"]').click();
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: '📁 From file' }).click();
  await (await chooser).setFiles({
    name: 'stub.png',
    mimeType: 'image/png',
    buffer: pngStub(),
  });
  // The size reads, but there are no pixels (no IDAT) and no end (no IEND).
  await expect(page.locator('#status')).toHaveText('That picture could not be read. Please try another one.');
});

test('a text file pasted as a picture is refused, with the real reason', async ({ page }) => {
  await page.goto('./');
  await page.locator('.page-add').click();
  await page.evaluate(() => {
    const dt = new DataTransfer();
    dt.items.add(new File(['<html>not a picture</html>'], 'photo.png', { type: 'image/png' }));
    document.body.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
  });
  await expect(page.locator('#status')).toHaveText('That picture is not a PNG or JPEG.');
  await expect(page.locator('#undo')).not.toHaveAttribute('title', /paste picture/);
});

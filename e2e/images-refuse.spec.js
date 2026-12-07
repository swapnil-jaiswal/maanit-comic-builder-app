/* global document, DataTransfer, ClipboardEvent */
import { test, expect } from '@playwright/test';

/** The bytes of a PNG header that claims 30000 x 30000 pixels. */
function hugePngHeader() {
  const bytes = Buffer.alloc(33);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(bytes, 0);
  Buffer.from([0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]).copy(bytes, 8);
  Buffer.from([0, 0, 0x75, 0x30, 0, 0, 0x75, 0x30]).copy(bytes, 16);
  return bytes;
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
    buffer: hugePngHeader(),
  });
  await expect(page.locator('#status')).toHaveText(/too many pixels/);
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

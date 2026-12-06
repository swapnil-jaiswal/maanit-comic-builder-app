import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { unzipSync } from 'fflate';

test('the comic is saved as a PDF with one page per comic page', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('./');
  await page.locator('#tools button[data-tool="export-pdf"]').click();
  await page.getByRole('button', { name: 'Letter' }).click();
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: /Make PDF/ }).click(),
  ]);
  expect(download.suggestedFilename()).toMatch(/\.pdf$/);
  const bytes = readFileSync(await download.path());
  const text = bytes.toString('latin1');
  expect(text.startsWith('%PDF-1.4')).toBe(true);
  expect(text.trimEnd().endsWith('%%EOF')).toBe(true);
  const pages = await page.locator('.page-thumb').count();
  expect((text.match(/\/Type \/Page\b/g) || []).length).toBe(pages);
  expect(text).toContain('/MediaBox [0 0 612 792]');
  expect(errors).toEqual([]);
});

test('publishing makes a zip with the reader, pages and no project file', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('./');
  await page.locator('#tools button[data-tool="publish"]').click();
  await expect(page.getByText('Anyone can view this')).toBeVisible();
  await page.getByLabel(/nickname/i).fill('MJ <b>');
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: /Make the zip/ }).click(),
  ]);
  const files = unzipSync(new Uint8Array(readFileSync(await download.path())));
  const names = Object.keys(files).sort();
  const pages = await page.locator('.page-thumb').count();
  // Everything sits in one folder named after the comic, ready to drag onto comics/.
  const slug = names[0].split('/')[0];
  expect(slug).toMatch(/^[a-z0-9-]+$/);
  expect(names).toContain(`${slug}/index.html`);
  expect(names).toContain(`${slug}/cover.jpg`);
  expect(names).toContain(`${slug}/publication.json`);
  expect(names.filter((n) => n.startsWith(`${slug}/pages/`))).toHaveLength(pages);
  const allowed = new RegExp(`^${slug}/(index\\.html|cover\\.jpg|publication\\.json|pages/page-\\d+\\.jpg)$`);
  expect(names.every((n) => allowed.test(n))).toBe(true);
  const html = new TextDecoder().decode(files[`${slug}/index.html`]);
  expect(html).not.toContain('<b>');
  const info = JSON.parse(new TextDecoder().decode(files[`${slug}/publication.json`]));
  expect(info.pages).toBe(pages);
  expect(errors).toEqual([]);
});

test('print puts every page in a print frame', async ({ page }) => {
  test.setTimeout(60000);
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('console', (m) => console.log(`[page ${m.type()}] ${m.text()}`));
  await page.addInitScript(() => {
    globalThis.__messages = [];
    globalThis.document.addEventListener('app-message', (e) => globalThis.__messages.push(e.detail));
  });
  await page.goto('./');
  await page.locator('#tools button[data-tool="print"]').click();
  const frame = page.locator('iframe');
  await expect(frame).toHaveCount(1, { timeout: 20000 });
  const pages = await page.locator('.page-thumb').count();
  try {
    await expect.poll(async () => frame.evaluate((f) => (f.contentDocument ? f.contentDocument.images.length : 0)), { timeout: 30000 }).toBe(pages);
  } finally {
    console.log('app messages:', JSON.stringify(await page.evaluate(() => globalThis.__messages)));
  }
  expect(errors).toEqual([]);
});

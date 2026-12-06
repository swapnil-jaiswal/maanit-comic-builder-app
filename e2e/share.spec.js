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
  // The frame can be gone as soon as printing ends, so count its pictures as
  // they are added instead of looking at it afterwards.
  await page.addInitScript(() => {
    globalThis.__messages = [];
    globalThis.__printImages = 0;
    const doc = globalThis.document;
    doc.addEventListener('app-message', (e) => globalThis.__messages.push(e.detail));
    new globalThis.MutationObserver((changes) => {
      for (const change of changes) {
        for (const node of change.addedNodes) {
          if (node.tagName !== 'IFRAME') continue;
          const watch = () => {
            const inner = node.contentDocument;
            if (!inner) return;
            new globalThis.MutationObserver(() => {
              globalThis.__printImages = Math.max(globalThis.__printImages, inner.images.length);
            }).observe(inner, { childList: true, subtree: true });
          };
          watch();
        }
      }
    }).observe(doc, { childList: true, subtree: true });
  });
  await page.goto('./');
  await page.locator('#tools button[data-tool="print"]').click();
  await expect.poll(() => page.evaluate(() => globalThis.__messages.slice(-1)[0]), { timeout: 30000 })
    .toBe('The printer box should open.');
  const pages = await page.locator('.page-thumb').count();
  expect(await page.evaluate(() => globalThis.__printImages)).toBe(pages);
  expect(errors).toEqual([]);
});

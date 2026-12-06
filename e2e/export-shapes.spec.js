/**
 * A Wide comic prints and saves landscape (piece 9; plan C8 and section 6).
 *
 * Two buttons print: the toolbar's 🖨️ Print (a hidden frame) and Read ->
 * Print (a sheet of pictures). Both take their paper from the page shape now,
 * so this test opens the Wide fixture and checks the @page CSS each one
 * injects, with window.print() stubbed out (no printer box in the headless
 * browser). The PDF is the third way out of the app, and its MediaBox is read
 * from the downloaded bytes.
 */
import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const WIDE_COMIC = fileURLToPath(new URL('../test/fixtures/wide-3page.comic', import.meta.url));

/**
 * Open the Wide fixture through the child's own "📂 Open file" button, then
 * wait until all three pages are in the page strip.
 * @param {import('@playwright/test').Page} page
 */
async function openWideComic(page) {
  await page.goto('./');
  const [chooser] = await Promise.all([
    page.waitForEvent('filechooser'),
    page.locator('#open-file').click(),
  ]);
  await chooser.setFiles(WIDE_COMIC);
  await expect(page.locator('.page-thumb')).toHaveCount(3);
}

test('Save PDF makes a landscape A4 PDF for a Wide comic', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await openWideComic(page);

  await page.locator('#tools button[data-tool="export-pdf"]').click();
  await page.getByRole('button', { name: 'A4 paper' }).click();
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: /Make PDF/ }).click(),
  ]);
  const text = readFileSync(await download.path()).toString('latin1');
  expect(text.startsWith('%PDF-1.4')).toBe(true);
  const boxes = [...text.matchAll(/\/MediaBox \[0 0 ([\d.]+) ([\d.]+)\]/g)]
    .map((match) => ({ w: Number(match[1]), h: Number(match[2]) }));
  expect(boxes).toHaveLength(3);
  for (const box of boxes) {
    expect(box.w).toBe(841.89);
    expect(box.h).toBe(595.28);
    expect(box.w).toBeGreaterThan(box.h);
  }
  expect(errors).toEqual([]);
});

test('both Print buttons ask for landscape paper for a Wide comic', async ({ page }) => {
  test.setTimeout(90000);
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  // Stub window.print everywhere: in this page for Read -> Print, and in the
  // hidden frame the toolbar's Print draws into. Whatever CSS is on the page
  // at the moment print() is called is kept for the assertions below.
  await page.addInitScript(() => {
    globalThis.__print = { frameCalls: 0, frameCss: '', pageCalls: 0, pageCss: '' };
    const cssOf = (doc) => Array.from(doc.querySelectorAll('style'))
      .map((style) => style.textContent || '')
      .filter((css) => css.includes('@page'))
      .join('\n');
    window.print = () => {
      globalThis.__print.pageCalls += 1;
      globalThis.__print.pageCss = cssOf(document);
    };
    // document.body does not exist yet when an init script runs, so the
    // observer watches the document itself.
    new globalThis.MutationObserver((changes) => {
      for (const change of changes) {
        for (const node of change.addedNodes) {
          if (!node || node.tagName !== 'IFRAME') continue;
          const capture = () => {
            globalThis.__print.frameCalls += 1;
            globalThis.__print.frameCss = node.contentDocument ? cssOf(node.contentDocument) : '';
          };
          // An iframe with no src has its first document replaced by
          // about:blank, which throws an override of print() away: install
          // again on every load as well as straight away.
          const install = () => {
            const win = node.contentWindow;
            if (!win) return;
            try {
              Object.defineProperty(win, 'print', { configurable: true, writable: true, value: capture });
            } catch {
              win.print = capture;
            }
          };
          install();
          node.addEventListener('load', install);
        }
      }
    }).observe(document, { childList: true, subtree: true });
  });
  await openWideComic(page);

  // 1. The toolbar's Print (a hidden frame written with DOM methods).
  await page.locator('#tools button[data-tool="print"]').click();
  await expect.poll(() => page.evaluate(() => globalThis.__print.frameCalls), { timeout: 60000 })
    .toBe(1);
  const frameCss = await page.evaluate(() => globalThis.__print.frameCss);
  expect(frameCss).toContain('landscape');
  expect(frameCss).toContain('@page');

  // 2. Read -> Print (the reader's own sheet of pictures).
  await page.locator('#tools button[data-tool="read"]').click();
  const reader = page.locator('.export-reader');
  await expect(reader).toBeVisible();
  await reader.getByRole('button', { name: /Print/ }).click();
  await expect.poll(() => page.evaluate(() => globalThis.__print.pageCalls), { timeout: 60000 })
    .toBe(1);
  const pageCss = await page.evaluate(() => globalThis.__print.pageCss);
  expect(pageCss).toContain('landscape');
  expect(pageCss).toContain('max-height: 194mm');

  expect(errors).toEqual([]);
});

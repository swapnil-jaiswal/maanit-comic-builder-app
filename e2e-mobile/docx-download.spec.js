/**
 * "📝 Save Word" on the laptop: the file leaves the app.
 *
 * The rail has no Word tile of its own: the door is one line under the PDF
 * box's own buttons ("Want a Word file instead?"), so this walks the whole way
 * a child does — 📄 Save PDF, then 📝 Save as Word, then 📝 Save Word — and
 * checks what comes out. On the laptop that is a plain download, and the honest
 * end-to-end check is a real .docx: a zip whose word/document.xml is there and
 * whose pages are in it.
 *
 * The laptop project only: a phone gets a fresh "Share or save" tap instead of
 * a download (src/core/shareFile.js), which mob-files.spec.js already covers
 * for the picture export.
 */
import { readFileSync } from 'node:fs';
import { test, expect } from '@playwright/test';
import { unzipSync, strFromU8 } from 'fflate';
import { openTool } from './joined.js';

test('the Word box makes a .docx the laptop downloads', async ({ page }) => {
  test.skip(test.info().project.name !== 'chromium-laptop-1366x768', 'the laptop has the download; a phone has the share sheet');

  await page.goto('./');
  await expect(page.locator('#stage canvas.lower-canvas')).toBeVisible();

  // No Word tile in the rail: the door is inside the PDF box.
  await expect(page.locator('#tools button[data-tool="export-docx"]')).toHaveCount(0);
  await openTool(page, 'export-pdf');
  const pdf = page.locator('dialog.pdf-dialog');
  await expect(pdf).toBeVisible();
  await expect(pdf.getByText('Want a Word file instead?')).toBeVisible();
  await pdf.getByRole('button', { name: '📝 Save as Word' }).click();

  // The PDF box goes, the Word box takes its place, and only one is ever open.
  const box = page.locator('dialog.pdf-dialog');
  await expect(box.getByRole('heading', { name: '📝 Save as Word' })).toBeVisible();
  await expect(box.getByRole('button', { name: '📄 Make PDF' })).toHaveCount(0);
  // The safe default: picture and script, no boxes over the bubbles.
  await expect(box.locator('.docx-tick-box')).not.toBeChecked();

  const download = page.waitForEvent('download');
  await box.getByRole('button', { name: '📝 Save Word' }).click();
  const file = await download;

  expect(file.suggestedFilename()).toMatch(/\.docx$/);
  await expect(box.locator('.pdf-status')).toContainText('Saved ✓');

  // A real .docx, not just a name: a zip with the document in it, and the
  // comic's own pages as its pictures.
  const path = await file.path();
  const files = unzipSync(new Uint8Array(readFileSync(path)));
  expect(Object.keys(files)).toContain('word/document.xml');
  expect(strFromU8(files['word/document.xml'])).toContain('<w:document');
  const media = Object.keys(files).filter((name) => /^word\/media\/page\d+\.(png|jpg)$/.test(name));
  expect(media.length).toBeGreaterThan(0);
  expect(media).toContain('word/media/page001.jpg');
});

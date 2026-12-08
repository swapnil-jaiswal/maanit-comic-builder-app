/**
 * "📝 Save Word" on the laptop: the file leaves the app.
 *
 * The Word box asks the writer for a .docx one page at a time, then hands the
 * finished file to the browser. On the laptop that is a plain download, so the
 * honest end-to-end check is a download whose name ends in ".docx" and whose
 * words are readable by Word -- the second half belongs to the writer's own
 * tests; here the file only has to reach the child.
 *
 * The laptop project only: a phone gets a fresh "Share or save" tap instead of
 * a download (src/core/shareFile.js), which mob-files.spec.js already covers
 * for the picture export.
 *
 * Skipped for now: the writer is piece docx-a, written in parallel, and this
 * tree has no src/packages/docx/writer.js to make a file with. The tool opens,
 * but "Make the Word file" has nothing to import.
 */
import { test, expect } from '@playwright/test';
import { openTool } from './joined.js';

test('the Word box makes a .docx the laptop downloads', async ({ page }) => {
  test.skip(test.info().project.name !== 'chromium-laptop-1366x768', 'the laptop has the download; a phone has the share sheet');
  // TODO(piece docx-a): un-skip when the .docx writer is joined in. The tool,
  // the box and the download are this piece's; the file itself is docx-a's.
  test.skip(true, 'piece docx-a (the .docx writer) is not in this tree yet');

  await page.goto('./');
  await expect(page.locator('#stage canvas.lower-canvas')).toBeVisible();

  await openTool(page, 'export-docx');
  const box = page.locator('dialog.pdf-dialog');
  await expect(box).toBeVisible();
  // The safe default: picture and script, no boxes over the bubbles.
  await expect(box.locator('.docx-tick-box')).not.toBeChecked();

  const download = page.waitForEvent('download');
  await box.getByRole('button', { name: 'Make the Word file' }).click();
  const file = await download;

  expect(file.suggestedFilename()).toMatch(/\.docx$/);
  await expect(box.locator('.pdf-status')).toContainText('Saved ✓');
});

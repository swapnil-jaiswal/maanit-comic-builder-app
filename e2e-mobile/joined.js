/**
 * The two moves a joined-up app shares with every piece's own spec.
 *
 * The pieces were written one at a time, and each one pressed the tool rail or
 * the page strip where it used to be. On a phone the shell (piece "mob-shell")
 * now keeps both inside their own sheet or tray, so a spec that presses
 * `.page-add` or `#tools button[data-tool]` directly would be pressing
 * something that is not on screen. These helpers press them where a child
 * really does: open the sheet/tray, then press the button inside it. On a
 * laptop they fall through to the same buttons in their old places.
 */
import { expect } from '@playwright/test';

/**
 * Add a page, the way the window in front of us allows.
 * @param {import('@playwright/test').Page} page
 */
export async function addPage(page) {
  await expect(page.locator('#stage canvas.lower-canvas')).toBeVisible({ timeout: 20000 });
  const pages = page.locator('#mob-pages');
  if (await pages.isVisible()) {
    await pages.click();
    await expect(page.locator('#pages')).toHaveAttribute('data-open', 'true');
    await page.locator('#pages').getByRole('button', { name: /New page/ }).click();
    await expect(page.locator('#pages')).toHaveAttribute('data-open', 'false');
    return;
  }
  await page.locator('.page-add').click();
}

/**
 * Press one tool, through the Add grid on a phone or the rail on a laptop.
 * @param {import('@playwright/test').Page} page
 * @param {string} tool
 */
export async function openTool(page, tool) {
  // The shell builds its Add button after the page is drawn: wait for the
  // editor, so a spec that pressed a tool the moment it navigated does not
  // press nothing.
  await expect(page.locator('#stage canvas.lower-canvas')).toBeVisible({ timeout: 20000 });
  const add = page.locator('#mob-add');
  if (await add.isVisible()) {
    await add.click();
    await expect(page.locator('#add-sheet')).toBeVisible();
  }
  await page.locator(`#tools button[data-tool="${tool}"]`).click();
}

/** A ResizeObserver notice the engine reports as an error; it drops a frame's
 * extra resize, changes nothing on screen, and is not the app failing. */
export const RESIZE_NOTICE = /ResizeObserver loop/;

/** Collect the page errors a browser reports, without that notice. */
export function collectErrors(page) {
  const errors = [];
  page.on('pageerror', (e) => {
    if (!RESIZE_NOTICE.test(e.message)) errors.push(e.message);
  });
  return errors;
}

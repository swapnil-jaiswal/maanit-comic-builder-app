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
 *
 * Pressing Pages is a toggle, and only one sheet may be open at a time: the
 * dock announces itself when a selection brings it back, and another piece's
 * sheet can take the screen in the same moment the tray opens. On a loaded
 * machine that turned a press into nothing at all, so the press is made again
 * (up to three times), exactly as a child would, instead of failing the run.
 * @param {import('@playwright/test').Page} page
 */
export async function addPage(page) {
  await expect(page.locator('#stage canvas.lower-canvas')).toBeVisible({ timeout: 20000 });
  const pages = page.locator('#mob-pages');
  if (await pages.isVisible()) {
    // Press Pages until the tray is really open. A press can be lost before the
    // app hears any of it: under load this engine sometimes drops the synthetic
    // tap outright (an instrumented press-and-log run caught presses where no
    // pointerdown and no click ever reached the page, while the tray stayed
    // closed), and waiting longer cannot open a tray whose press never arrived.
    // A child would press again, so this does too.
    //
    // Pressing is a toggle, so the tray is only pressed again while it is still
    // closed: a press that opened it a moment late is left alone instead of
    // being toggled shut again.
    let open = false;
    for (let attempt = 0; attempt < 3 && !open; attempt += 1) {
      await pages.click();
      try {
        await expect(page.locator('#pages')).toHaveAttribute('data-open', 'true', { timeout: 3000 });
        open = true;
      } catch {
        // No press reached the app. Press again.
      }
    }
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

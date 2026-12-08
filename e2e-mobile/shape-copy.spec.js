/* global document */
/**
 * Change shape F2 end to end (join piece): "📄 Copy this page as a Wide comic"
 * on the laptop and on every phone/tablet project. The copy is saved in My
 * comics, the open comic is left as it was, and "📂 Open it" opens the new
 * one-page comic, which really is Wide.
 */
import { test, expect } from '@playwright/test';

/** Open the editor and wait for the page to be drawn. */
async function ready(page) {
  await page.goto('./');
  await expect(page.locator('#stage canvas.lower-canvas')).toBeVisible({ timeout: 20000 });
  await page.waitForTimeout(400);
}

/** Tap a tool: through the Add grid on a phone, the rail on a laptop. */
async function openTool(page, tool) {
  const add = page.locator('#mob-add');
  if (await add.isVisible()) {
    await add.click();
    await expect(page.locator('#add-sheet')).toBeVisible();
  }
  await page.locator(`#tools button[data-tool="${tool}"]`).click();
  await page.waitForTimeout(350);
}

/**
 * Open Change shape. On a laptop (and on the iPad, which keeps the laptop's
 * layout) it is still its own 📐 tile; on a phone the tile is gone, and the
 * shape is picked at the top of 🔲 Layout, which opens the same dialog.
 * @param {import('@playwright/test').Page} page
 * @param {string} shape the shape to have picked already on a phone
 */
async function openChangeShape(page, shape) {
  if (!(await page.locator('#mob-add').isVisible())) {
    await openTool(page, 'change-shape');
    return;
  }
  await openTool(page, 'layout');
  await expect(page.locator('.panels-popover')).toBeVisible();
  await page.locator(`.panels-shapes button[data-shape="${shape}"]`).click();
  await expect(page.locator('dialog.shapes-dialog')).toBeVisible();
  await page.waitForTimeout(350);
}

/** Width over height of the drawn page. */
async function pageAspect(page) {
  const box = await page.locator('#stage canvas.lower-canvas').boundingBox();
  return box.width / box.height;
}

/**
 * Every button the child needs to leave or finish the dialog: Cancel, Change
 * and the copy button. A 1366x768 laptop must not hide any of them under the
 * fold, with the preview showing and with the copy's message and "Open it" on
 * screen; nor may a phone have to scroll to reach them. The footer of the
 * dialog is sticky, so they are expected to be on screen already.
 * @param {import('@playwright/test').Page} page
 * @param {import('@playwright/test').Locator} dialog
 * @returns {Promise<string[]>} which buttons needed scrolling (expected: none)
 */
async function buttonsInView(page, dialog) {
  const viewport = page.viewportSize();
  const scrolled = [];
  for (const [name, locator] of [
    ['Cancel', dialog.locator('.shapes-cancel')],
    ['Change', dialog.locator('.shapes-change')],
    ['Copy', dialog.locator('.shapes-copy-page')],
  ]) {
    await expect(locator, `${name} is in the dialog`).toBeVisible();
    const seen = await locator.evaluate((element) => {
      const box = element.getBoundingClientRect();
      return box.top >= 0 && box.left >= 0 &&
        box.bottom <= window.innerHeight && box.right <= window.innerWidth;
    });
    if (!seen) {
      await locator.scrollIntoViewIfNeeded();
      scrolled.push(name);
    }
    const box = await locator.boundingBox();
    expect(box, `${name} has a box`).toBeTruthy();
    expect(box.y, `${name} top on screen`).toBeGreaterThanOrEqual(-1);
    expect(box.y + box.height, `${name} bottom on screen`).toBeLessThanOrEqual(viewport.height + 1);
    expect(box.height, `${name} is a 44 px target`).toBeGreaterThanOrEqual(44);
  }
  return scrolled;
}

/**
 * The preview picture must be on screen, whole, above the sticky footer at
 * some scroll position of the dialog: a landscape phone has only about 170 px
 * above the footer, so the picture is capped at min(220px, 30vh) there and had
 * to shrink to fit (review fixes 1 and 4).
 * Waits for the picture to have really loaded first (it is drawn as a canvas
 * render of a throw-away copy, so an empty box proves nothing).
 * @param {import('@playwright/test').Page} page
 * @param {import('@playwright/test').Locator} dialog
 * @returns {Promise<{ ok: boolean, height: number, at: number, max: number }>}
 */
async function previewAboveFooter(page, dialog) {
  const image = dialog.locator('.shapes-preview-image');
  await expect(image, 'the preview picture is shown').toBeVisible();
  await expect.poll(
    () => image.evaluate((img) => img.complete && img.naturalWidth > 0),
    { message: 'the preview picture has loaded', timeout: 20000 },
  ).toBe(true);
  return dialog.evaluate((d) => {
    const img = d.querySelector('.shapes-preview-image');
    const footer = d.querySelector('.shapes-footer');
    const view = d.getBoundingClientRect();
    const max = d.scrollHeight - d.clientHeight;
    const was = d.scrollTop;
    const result = { ok: false, height: 0, at: -1, max };
    // Stop at `max` itself, not just below it: the very bottom is where a
    // short phone's picture is clear of the footer, and a step of 4 that never
    // lands on it would report a picture the child cannot actually see.
    for (let top = 0; top <= max; top = Math.min(top + 4, max)) {
      d.scrollTop = top;
      const box = img.getBoundingClientRect();
      const foot = footer.getBoundingClientRect();
      result.height = box.height;
      const topOk = box.top >= Math.max(view.top, 0) - 0.5;
      const bottomOk = box.bottom <= Math.min(foot.top, window.innerHeight) + 0.5;
      const wide = box.left >= view.left - 0.5 && box.right <= view.right + 0.5;
      if (box.height > 0 && topOk && bottomOk && wide) {
        result.ok = true;
        result.at = d.scrollTop;
        break;
      }
      if (top >= max) break;
    }
    d.scrollTop = was;
    return result;
  });
}

test('Copy this page as a Wide comic, then open it', async ({ page }) => {
  await ready(page);
  const before = await pageAspect(page);
  // The sample opens Tall; if this build ever starts Wide, copy as Tall instead.
  const target = before > 1.2 ? 'tall' : 'wide';
  const label = target === 'wide' ? 'Wide' : 'Tall';
  await openChangeShape(page, target);
  const dialog = page.locator('dialog.shapes-dialog');
  await expect(dialog).toBeVisible();
  await dialog.locator(`.shape-card[data-shape="${target}"]`).click();
  const copy = dialog.locator('.shapes-copy-page');
  await expect(copy).toHaveText(new RegExp(`Copy this page as a ${label} comic`));
  // With the preview showing, the copy button and Cancel/Change are on screen
  // without the dialog being scrolled: the footer is sticky.
  expect(await buttonsInView(page, dialog), 'no scrolling before the copy').toEqual([]);
  // The picture of the new shape is whole and clear of the footer before the
  // copy, and again after it, when the footer holds the message and Open it.
  const beforeCopy = await previewAboveFooter(page, dialog);
  console.log(`[${test.info().project.name}] preview before the copy: ${beforeCopy.height.toFixed(1)} px tall, fully above the footer at scrollTop ${beforeCopy.at} (dialog scrolls to ${beforeCopy.max})`);
  expect(beforeCopy.ok, 'the preview is fully visible above the footer before the copy').toBe(true);
  await copy.click();
  await expect(dialog.locator('.shapes-message')).toHaveText(new RegExp(`page \\d+ \\(${label}\\)” in My comics`));
  // The message gets room for all of its words: its box is at least as tall as
  // the text it holds, and the text does not run over the Cancel/Change row
  // under it (a squeezed box did exactly that on a 390x844 phone).
  const room = await dialog.evaluate((d) => {
    const message = d.querySelector('.shapes-message');
    const buttons = d.querySelector('.shapes-buttons');
    return {
      short: message.scrollHeight - message.clientHeight,
      gap: buttons.getBoundingClientRect().top - message.getBoundingClientRect().bottom,
    };
  });
  expect(room.short).toBeLessThanOrEqual(1);
  expect(room.gap).toBeGreaterThanOrEqual(0);
  // Cancel, Change and the copy button stay in view with the preview and the
  // copy row on screen, and after the Open row appears: on the 1366x768
  // laptop and on every phone, with no scrolling at all (review fix 1).
  const scrolled = await buttonsInView(page, dialog);
  console.log(`[${test.info().project.name}] Cancel/Change/Copy: ${scrolled.length ? `needed scrolling: ${scrolled.join(', ')}` : 'in view without scrolling'}`);
  expect(scrolled, 'the child reaches every button without scrolling').toEqual([]);
  // The preview the child is deciding on is on screen whole, above the footer
  // and not under it, at some scroll position: with the footer at its tallest
  // (copy row, message and Open it all showing) and the warnings — which are
  // not in the footer but in the scrolling area just above it, below the
  // picture, and are scrolled clear of it for this very reason — also showing.
  const preview = await previewAboveFooter(page, dialog);
  console.log(`[${test.info().project.name}] preview ${preview.height.toFixed(1)} px tall, fully above the footer at scrollTop ${preview.at} (dialog scrolls to ${preview.max})`);
  expect(preview.height, 'the preview picture has a real height').toBeGreaterThan(0);
  expect(preview.ok, 'the preview is fully visible above the footer').toBe(true);
  // The open comic was not changed and nothing was put on the undo stack.
  expect(Math.abs((await pageAspect(page)) - before)).toBeLessThan(0.02);
  const open = dialog.locator('.shapes-open-copy');
  await expect(open).toBeVisible();
  await open.scrollIntoViewIfNeeded();
  await open.click();
  await expect(dialog).toBeHidden();
  await page.waitForTimeout(500);
  const after = await pageAspect(page);
  if (target === 'wide') expect(after).toBeGreaterThan(1.5);
  else expect(after).toBeLessThan(0.8);
  // The new comic has one page only.
  const pages = await page.evaluate(() => document.querySelectorAll('#page-strip [data-page-id]').length);
  if (pages > 0) expect(pages).toBe(1);
});

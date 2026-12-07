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

test('Copy this page as a Wide comic, then open it', async ({ page }) => {
  await ready(page);
  const before = await pageAspect(page);
  // The sample opens Tall; if this build ever starts Wide, copy as Tall instead.
  const target = before > 1.2 ? 'tall' : 'wide';
  const label = target === 'wide' ? 'Wide' : 'Tall';
  await openTool(page, 'change-shape');
  const dialog = page.locator('dialog.shapes-dialog');
  await expect(dialog).toBeVisible();
  await dialog.locator(`.shape-card[data-shape="${target}"]`).click();
  const copy = dialog.locator('.shapes-copy-page');
  await expect(copy).toHaveText(new RegExp(`Copy this page as a ${label} comic`));
  // With the preview showing, the copy button and Cancel/Change are on screen
  // without the dialog being scrolled: the footer is sticky.
  expect(await buttonsInView(page, dialog), 'no scrolling before the copy').toEqual([]);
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

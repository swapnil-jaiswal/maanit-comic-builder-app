/**
 * A phone that has been here before (piece "phone_boot").
 *
 * The recovery box ("Keep working on ...?") is drawn while the app is still
 * starting: src/main.js awaits its answer before the page is drawn at all. The
 * phone shell is what puts `html[data-phone]` on the page, and every phone rule
 * waits for that attribute. Once the shell was set up after the save code, so a
 * phone with a comic saved in the browser opened in the LAPTOP layout with the
 * box on top of it: the tool rail down one side, a one-row top bar, and a page
 * some 805 px wide in a 412 px screen, which put the box's own buttons off the
 * edge. A first visit has nothing saved, so no box, and it worked.
 *
 * So this file is about the two moments the shell can be set up in: a returning
 * phone, with the box open (it must already be a phone, and the box must fit),
 * and a clean first visit (which must still be a phone, with its buttons
 * working from the first press).
 *
 * It runs on whichever project is running and skips where the window is not a
 * phone: the iPhone upright and on its side, the Pixel, Firefox on Android. The
 * iPad and the 1366x768 laptop keep the layout they always had, and
 * laptop-same.spec.js is where the laptop is checked, pixel for pixel.
 */
/* global document, innerWidth, innerHeight, getComputedStyle */
import { test, expect } from '@playwright/test';

/** True when this window is a phone, as the stylesheets mean it. */
const isPhone = (page) => {
  const size = page.viewportSize();
  return Boolean(size && (size.width <= 700 || size.height <= 500));
};

/** Which way up this phone is, as src/ui/mobileShell.js means it. */
const kindOf = (page) => {
  const size = page.viewportSize();
  return size && size.width > size.height ? 'landscape' : 'portrait';
};

/** Open the editor and wait for the page to be drawn. */
async function ready(page) {
  await page.goto('./');
  await expect(page.locator('#stage canvas.lower-canvas')).toBeVisible({ timeout: 20000 });
}

/**
 * Add a page the way a phone does it - the bar's Pages, then "New page" - so
 * there is something saved in this browser to come back to.
 */
async function addPage(page) {
  await page.locator('#mobile-bar #mob-pages').click();
  await expect(page.locator('#pages')).toHaveAttribute('data-open', 'true');
  await page.locator('#pages').getByRole('button', { name: /New page/ }).click();
  await expect(page.locator('#pages')).toHaveAttribute('data-open', 'false');
}

/**
 * What the screen looks like: which layout it is in, how wide the page really
 * is, whether the laptop's tool rail is on show, and where the box's buttons
 * landed.
 */
function screen(page) {
  return page.evaluate(() => {
    const html = document.documentElement;
    const bar = document.getElementById('mobile-bar');
    const rail = document.getElementById('tools-wrap');
    const visible = (node) => {
      if (!node || node.getClientRects().length === 0) return false;
      const style = getComputedStyle(node);
      return style.visibility !== 'hidden' && style.display !== 'none';
    };
    const box = (node) => {
      const r = node.getBoundingClientRect();
      return { x: r.x, y: r.y, w: r.width, h: r.height, right: r.right, bottom: r.bottom };
    };
    const dialog = document.getElementById('recover-dialog');
    const buttons = dialog
      ? [...dialog.querySelectorAll('.dialog-buttons button')].filter(visible).map((b) => ({
        name: (b.textContent || '').trim(),
        ...box(b),
      }))
      : [];
    return {
      phone: html.dataset.phone || null,
      scrollW: html.scrollWidth,
      clientW: html.clientWidth,
      bodyScrollW: document.body.scrollWidth,
      viewportW: innerWidth,
      viewportH: innerHeight,
      barShown: visible(bar),
      railShown: visible(rail),
      stripShown: visible(document.getElementById('pages')),
      dialog: dialog && visible(dialog) ? box(dialog) : null,
      buttons,
    };
  });
}

/** A button's box, in words, when it is not wholly on the screen. */
function outsideViewport(facts) {
  return facts.buttons
    .filter((b) => b.x < -0.5 || b.y < -0.5 || b.right > facts.viewportW + 0.5 || b.bottom > facts.viewportH + 0.5)
    .map((b) => `${b.name} at ${Math.round(b.x)},${Math.round(b.y)} ${Math.round(b.w)}x${Math.round(b.h)}`);
}

test.describe('a phone that has been here before', () => {
  test.beforeEach(async ({ page }) => {
    test.skip(!isPhone(page), 'the recovery box on a phone is for phones');
  });

  test('is a phone while the box asks what to open, and the box fits', async ({ page }) => {
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));

    // Come back to this browser with a comic in it.
    await ready(page);
    await addPage(page);
    await expect(page.locator('#saved')).toHaveText('Saved ✓', { timeout: 15000 });

    await page.reload();
    const dialog = page.locator('#recover-dialog');
    await expect(dialog).toBeVisible({ timeout: 20000 });

    // While the box is up, the page must already be the phone's own layout.
    const facts = await screen(page);
    expect(facts.phone, 'the phone shell is on the page while the box is open').toBe(kindOf(page));
    expect(facts.scrollW, 'the page is no wider than the screen').toBe(facts.clientW);
    expect(facts.bodyScrollW).toBeLessThanOrEqual(facts.clientW + 1);
    expect(facts.barShown, 'the phone bar is on the screen').toBe(true);
    expect(facts.railShown, 'the laptop tool rail is not on the screen').toBe(false);
    expect(facts.stripShown, 'the laptop page strip is not on the screen').toBe(false);
    expect(outsideViewport(facts), 'both buttons are inside the screen').toEqual([]);
    expect(facts.buttons).toHaveLength(2);

    // The answer is a press on one of them, and then the app carries on.
    await dialog.getByRole('button', { name: 'Yes, open it' }).click();
    await expect(dialog).toBeHidden();
    await expect(page.locator('#stage canvas.lower-canvas')).toBeVisible({ timeout: 20000 });

    // Add still adds: the grid of every tool opens and closes again.
    await page.locator('#mobile-bar #mob-add').click();
    await expect(page.locator('#add-sheet')).toBeVisible();
    expect(await page.locator('#add-sheet #tools button[data-tool]').count()).toBeGreaterThan(15);
    await page.locator('#add-sheet-close').click();
    await expect(page.locator('#add-sheet')).toBeHidden();

    // Pages still pages: the tray opens on the comic the box opened.
    await page.locator('#mobile-bar #mob-pages').click();
    await expect(page.locator('#pages')).toHaveAttribute('data-open', 'true');
    await expect(page.locator('.pages-head')).toBeVisible();
    await expect(page.locator('.pages-count')).toContainText(/Page \d+ of \d+/);
    await page.locator('#pages').getByRole('button', { name: /Done/ }).click();
    await expect(page.locator('#pages')).toHaveAttribute('data-open', 'false');

    expect(errors).toEqual([]);
  });
});

test.describe('a clean first visit', () => {
  test.beforeEach(async ({ page }) => {
    test.skip(!isPhone(page), 'the phone layout is for phones');
  });

  test('is a phone at once, with every button on it working from the first press', async ({ page }) => {
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await ready(page);

    const facts = await screen(page);
    expect(facts.phone).toBe(kindOf(page));
    expect(facts.scrollW).toBe(facts.clientW);
    expect(facts.barShown).toBe(true);
    expect(facts.railShown).toBe(false);
    // Nothing saved yet, so nothing asks: the page is the child's own.
    await expect(page.locator('#recover-dialog')).toBeHidden();

    await page.locator('#mobile-bar #mob-add').click();
    await expect(page.locator('#add-sheet')).toBeVisible();
    await expect(page.locator('#add-sheet #tools button[data-tool]').first()).toBeVisible();
    await page.locator('#add-sheet-close').click();
    await expect(page.locator('#add-sheet')).toBeHidden();

    await page.locator('#mobile-bar #mob-pages').click();
    await expect(page.locator('#pages')).toHaveAttribute('data-open', 'true');
    await expect(page.locator('.pages-head')).toBeVisible();
    await page.locator('#pages').getByRole('button', { name: /Done/ }).click();
    await expect(page.locator('#pages')).toHaveAttribute('data-open', 'false');

    expect(errors).toEqual([]);
  });
});

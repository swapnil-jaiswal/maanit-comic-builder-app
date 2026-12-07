/* global document, window, setTimeout, innerWidth, innerHeight, getComputedStyle */
/**
 * The phone shell (piece "mob-shell"): the bars, the Add grid, the More menu
 * and the page it leaves to the child, at the sizes the plan names.
 *
 * Run by e2e-mobile's own config (piece "mob-gates"); each describe sets the
 * window it needs, so the file also runs inside the laptop project without
 * meaning anything else.
 */
import { test, expect } from '@playwright/test';

const SIZES = [
  { name: 'phone portrait 390x844', width: 390, height: 844, kind: 'portrait' },
  { name: 'phone portrait 412x915', width: 412, height: 915, kind: 'portrait' },
  { name: 'phone landscape 844x390', width: 844, height: 390, kind: 'landscape' },
];

/** Open the editor and wait for the page to be drawn. */
async function ready(page) {
  await page.goto('./');
  await expect(page.locator('#stage canvas.lower-canvas')).toBeVisible({ timeout: 20000 });
  await page.waitForTimeout(400);
}

/** Everything the checks below need to know about the screen, in one trip. */
function screen(page) {
  return page.evaluate(() => {
    const html = document.documentElement;
    const box = (node) => {
      const r = node.getBoundingClientRect();
      return { x: r.x, y: r.y, w: r.width, h: r.height, bottom: r.bottom, right: r.right };
    };
    // On screen means on screen: a closed pages tray is still laid out (it
    // slides back down rather than being rebuilt), and `visibility: hidden`
    // keeps its rects, so the style is asked as well as the box.
    const visible = (node) => {
      if (node.getClientRects().length === 0) return false;
      const style = getComputedStyle(node);
      return style.visibility !== 'hidden' && style.display !== 'none';
    };
    const buttons = [...document.querySelectorAll('button')].filter(visible);
    const small = [];
    const off = [];
    for (const b of buttons) {
      const r = box(b);
      if (r.w < 44 - 0.5 || r.h < 44 - 0.5) small.push(`${b.id || b.dataset.tool || b.textContent.trim().slice(0, 14)} ${Math.round(r.w)}x${Math.round(r.h)}`);
      if (r.x < -0.5 || r.y < -0.5 || r.right > innerWidth + 0.5 || r.bottom > innerHeight + 0.5) {
        off.push(`${b.id || b.dataset.tool || b.textContent.trim().slice(0, 14)}`);
      }
    }
    const bar = document.getElementById('mobile-bar');
    const top = document.querySelector('.topbar');
    const canvas = document.querySelector('#stage canvas.lower-canvas');
    return {
      phone: html.dataset.phone || null,
      touch: html.dataset.touch || null,
      scrollW: html.scrollWidth,
      clientW: html.clientWidth,
      bodyScrollW: document.body.scrollWidth,
      small,
      off,
      buttonCount: buttons.length,
      bar: box(bar),
      barHidden: bar.hidden,
      top: box(top),
      topHidden: !visible(top),
      pagesHidden: !visible(document.getElementById('pages')),
      canvas: box(canvas),
      pageCount: document.getElementById('mob-pages').textContent.trim(),
    };
  });
}

for (const size of SIZES) {
  test.describe(size.name, () => {
    test.use({ viewport: { width: size.width, height: size.height }, hasTouch: true });

    test('says which way up it is, and scrolls neither way', async ({ page }) => {
      await ready(page);
      const facts = await screen(page);
      expect(facts.phone).toBe(size.kind);
      expect(facts.touch).toBe('1');
      expect(facts.scrollW).toBeLessThanOrEqual(facts.clientW + 1);
      expect(facts.bodyScrollW).toBeLessThanOrEqual(size.width + 1);
    });

    test('draws the bars the plan asks for and nothing on top of them', async ({ page }) => {
      await ready(page);
      const facts = await screen(page);
      expect(facts.barHidden).toBe(false);
      expect(facts.pagesHidden).toBe(true);
      if (size.kind === 'portrait') {
        expect(Math.round(facts.top.h)).toBe(48);
        expect(Math.round(facts.bar.h)).toBe(56);
        expect(facts.bar.bottom).toBeLessThanOrEqual(size.height + 0.5);
        expect(facts.canvas.h).toBeLessThanOrEqual(facts.bar.y - facts.top.bottom + 1);
        // A Tall page still has room to be worked on in the hand.
        expect(facts.canvas.w).toBeGreaterThanOrEqual(360);
      } else {
        // No header and no footer: the page has the whole height.
        expect(facts.topHidden).toBe(true);
        expect(Math.round(facts.bar.w)).toBe(56);
        expect(Math.round(facts.bar.x)).toBe(0);
        expect(facts.canvas.h).toBeGreaterThan(size.height * 0.6);
      }
    });

    test('gives every button 44 px and keeps it on the screen', async ({ page }) => {
      await ready(page);
      const facts = await screen(page);
      expect(facts.off).toEqual([]);
      expect(facts.small).toEqual([]);
      expect(facts.buttonCount).toBeGreaterThan(0);
    });

    test('gives the pages arrows that step, and a count that keeps up', async ({ page }) => {
      await ready(page);
      await expect(page.locator('#mobile-bar #mob-pages')).toContainText('/');
      const before = (await screen(page)).pageCount;
      if (size.kind === 'landscape') {
        // One Pages button on the rail: the tray (piece "mob-pages") is asked
        // for, and the bar says how many pages there are.
        await expect(page.locator('#mobile-bar #mob-prev')).toBeHidden();
        const asked = await page.evaluate(() => new Promise((resolve) => {
          window.addEventListener('comic:open-pages', () => resolve(true), { once: true });
          document.getElementById('mob-pages').click();
          setTimeout(() => resolve(false), 1500);
        }));
        expect(asked).toBe(true);
        return;
      }
      await page.locator('#mob-next').click();
      const after = (await screen(page)).pageCount;
      expect(after).not.toBe(before);
      await expect(page.locator('#mob-prev')).toBeEnabled();
      await page.locator('#mob-prev').click();
      expect((await screen(page)).pageCount).toBe(before);
    });

    test('opens Add as a grid of every tool, and closes again on a pick', async ({ page }) => {
      await ready(page);
      const tiles = await page.locator('#tools button[data-tool]').count();
      expect(tiles).toBeGreaterThan(15);
      await page.locator('#mobile-bar #mob-add').click();
      await expect(page.locator('#add-sheet')).toBeVisible();
      await expect(page.locator('#add-sheet #tools button[data-tool]')).toHaveCount(tiles);
      // Three tiles to a row at 390: no sideways strip to hunt through.
      const tops = await page.locator('#add-sheet #tools button[data-tool]').evaluateAll((nodes) => nodes.slice(0, 3).map((n) => Math.round(n.getBoundingClientRect().top)));
      expect(new Set(tops).size).toBe(1);
      await page.locator('#add-sheet #tools button[data-tool="bubble"]').click();
      await expect(page.locator('#add-sheet')).toBeHidden();
    });

    test('keeps the laptop menu in More, still working', async ({ page }) => {
      await ready(page);
      const more = page.locator('#mobile-bar #mob-more');
      if (size.kind === 'portrait') await page.locator('#top-more').click();
      else await more.click();
      await expect(page.locator('#more-sheet')).toBeVisible();
      for (const id of ['my-comics', 'open-file', 'save-file', 'zoom-in']) {
        await expect(page.locator(`#more-sheet #${id}`)).toBeVisible();
      }
      await page.locator('#more-sheet #my-comics').click();
      await expect(page.locator('#comics-dialog')).toBeVisible();
      await page.locator('#comics-dialog').getByRole('button', { name: 'Close' }).click();
      // Escape closes a sheet once no dialog is in front of it.
      await page.keyboard.press('Escape');
      await expect(page.locator('#more-sheet')).toBeHidden();
    });
  });
}

test.describe('tablet portrait 768x1024', () => {
  test.use({ viewport: { width: 768, height: 1024 }, hasTouch: true });

  test('keeps the laptop layout, with nothing sticking out and 44 px targets', async ({ page }) => {
    await ready(page);
    const facts = await screen(page);
    expect(facts.phone).toBe(null);
    expect(facts.touch).toBe('1');
    expect(facts.scrollW).toBeLessThanOrEqual(facts.clientW + 1);
    expect(facts.off).toEqual([]);
    expect(facts.small).toEqual([]);
    await expect(page.locator('#tools')).toBeVisible();
    await expect(page.locator('#mobile-bar')).toBeHidden();
  });
});

test.describe('laptop 1366x768', () => {
  // A mouse laptop, even when this file also runs inside a phone project.
  test.use({ viewport: { width: 1366, height: 768 }, hasTouch: false });

  test('gets no phone at all', async ({ page }) => {
    await ready(page);
    const facts = await screen(page);
    expect(facts.phone).toBe(null);
    expect(facts.touch).toBe(null);
    expect(facts.barHidden).toBe(true);
    expect(facts.pagesHidden).toBe(false);
    await expect(page.locator('#tools')).toBeVisible();
    await expect(page.locator('#top-more')).toHaveCount(0);
    // The plain layout from before: one 59 px row on a mouse laptop. This
    // file also runs inside phone projects, whose engine reports a coarse
    // pointer even at 1366 px; the tablet rule then wraps the top bar into a
    // second row (76 px), which is the tablet's business, not the phone's.
    // The 1366x768 laptop's own exact height is checked pixel for pixel in
    // laptop-same.spec.js, on the laptop project.
    expect(Math.round(facts.top.h)).toBeLessThan(90);
  });
});

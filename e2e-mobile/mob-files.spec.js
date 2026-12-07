/**
 * Phones and files (piece "mob-files").
 *
 * What a phone must be able to do with a finished file, and what the laptop
 * must keep doing exactly as it did:
 *
 * - after a file is made, a phone gets a fresh "Share or save" tap instead of
 *   a download that appears without a word; a refusal from the share sheet
 *   still keeps the file, through the old download;
 * - the picture export offers "This page only" first, and Print is not on a
 *   phone at all;
 * - the picture picker has a second camera input with `capture`, so the phone
 *   opens its camera app;
 * - the backup button calls the file what it is: "Save an editable copy" on a
 *   phone, where the copy is the way a comic moves between the browser and the
 *   home-screen app, and "Save a copy" on a laptop, which has room for the
 *   plain truth.
 *
 * These run with a share sheet the page can pretend to have, because the
 * desktop Chromium used locally has none.
 */
import { test, expect } from '@playwright/test';
import { openTool } from './joined.js';

/** Give the page a phone's share sheet, so the offer can be exercised. */
async function withShareSheet(page) {
  await page.addInitScript(() => {
    globalThis.__shares = [];
    globalThis.__shareRefuse = false;
    Object.defineProperty(globalThis.navigator, 'canShare', {
      configurable: true,
      value: (data) => Boolean(data && data.files && data.files.length > 0),
    });
    Object.defineProperty(globalThis.navigator, 'share', {
      configurable: true,
      value: (data) => {
        const file = data && data.files && data.files[0];
        globalThis.__shares.push({ name: file && file.name, type: file && file.type, size: file && file.size });
        if (globalThis.__shareRefuse) {
          return Promise.reject(Object.assign(new Error('refused'), { name: 'NotAllowedError' }));
        }
        return Promise.resolve();
      },
    });
  });
}

/**
 * Take the first page's picture, through the export tool's own panel.
 *
 * Forced clicks: at 390 px the laptop layout (the phone shell is another
 * piece) makes the document scroll, and Chromium's mobile emulation hit-tests
 * the fixed panel against the scrolled document, so a plain click lands on
 * whatever is under the panel's old place. A real phone uses the shell's
 * layout, which does not scroll sideways.
 */
async function makeOnePagePicture(page) {
  // The rail's tile is in the Add grid on a phone (the shell's join-up).
  await openTool(page, 'export-png');
  await page.locator('.export-popover .export-big').first().click({ force: true });
}

test.describe('a phone, 390 x 844', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test.beforeEach(async ({ page }) => {
    await withShareSheet(page);
    await page.goto('./');
    await expect(page.locator('#stage canvas.lower-canvas')).toBeVisible();
  });

  test('a finished picture waits for a fresh share tap', async ({ page }) => {
    await makeOnePagePicture(page);
    const bar = page.locator('.share-offer');
    await expect(bar).toBeVisible({ timeout: 30000 });
    // The export panel's own words first, and the old download one tap away.
    await expect(bar.getByRole('button', { name: /Share or save/ })).toBeVisible();
    await expect(bar.getByRole('button', { name: /my files/ })).toBeVisible();
    expect(await page.evaluate(() => globalThis.__shares.length)).toBe(0);

    // Forced, for the same emulation reason as makeOnePagePicture: the
    // un-shell'd laptop page scrolls at 390 px, and Chromium places fixed
    // elements against the taller layout viewport.
    await bar.getByRole('button', { name: /Share or save/ }).click({ force: true });
    await expect.poll(() => page.evaluate(() => globalThis.__shares.length)).toBe(1);
    const shared = await page.evaluate(() => globalThis.__shares[0]);
    expect(shared.name).toMatch(/^the-amazing-story-of-jj-and-mikey-page-\d+\.png$/);
    expect(shared.type).toBe('image/png');
    expect(shared.size).toBeGreaterThan(0);
    await expect(bar).toHaveCount(0);
  });

  test('a refused share sheet still keeps the file in the downloads', async ({ page }) => {
    await page.evaluate(() => { globalThis.__shareRefuse = true; });
    await makeOnePagePicture(page);
    const bar = page.locator('.share-offer');
    await expect(bar).toBeVisible({ timeout: 30000 });
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      bar.getByRole('button', { name: /Share or save/ }).click({ force: true }),
    ]);
    expect(download.suggestedFilename()).toMatch(/-page-\d+\.png$/);
    await expect(bar).toHaveCount(0);
  });

  test('This page only comes first, and Print is not on a phone', async ({ page }) => {
    await openTool(page, 'export-png');
    const bigs = page.locator('.export-popover .export-big');
    await expect(bigs.first()).toHaveText('🖼️ This page only');
    await page.keyboard.press('Escape');
    await expect(page.locator('.export-popover')).toHaveCount(0);

    await expect(page.locator('#tools button[data-tool="print"]')).toHaveCount(0);

    // Reading a comic gives no printer either: a phone has no printer set up.
    await openTool(page, 'read');
    await expect(page.locator('.export-reader')).toBeVisible();
    await expect(page.locator('.export-reader').getByRole('button', { name: /Print/ })).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(page.locator('.export-reader')).toHaveCount(0);
  });

  test('the picture picker has a Take a photo input with capture', async ({ page }) => {
    await openTool(page, 'image');
    const take = page.getByRole('button', { name: /Take a photo/ });
    await expect(take).toBeVisible();
    const input = page.locator('input[data-capture-photo]');
    await expect(input).toHaveAttribute('accept', 'image/*');
    await expect(input).toHaveAttribute('capture', 'environment');
  });

  test('the backup button says it saves an editable copy', async ({ page }) => {
    await expect(page.locator('#save-file')).toHaveText('💾 Save an editable copy');
  });
});

// The other phone shapes: a big Android phone upright, and a phone on its
// side. The phone rule is a narrow side OR a short side, so all three get the
// phone's words and none of them gets a printer.
for (const [name, size] of [['412 x 915', { width: 412, height: 915 }], ['844 x 390', { width: 844, height: 390 }]]) {
  test.describe(`a phone, ${name}`, () => {
    test.use({ viewport: size, hasTouch: true, isMobile: true });

    test('is a phone by its shape: the new words, this page first, no printer', async ({ page }) => {
      await withShareSheet(page);
      await page.goto('./');
      await expect(page.locator('#stage canvas.lower-canvas')).toBeVisible();
      await expect(page.locator('#save-file')).toHaveText('💾 Save an editable copy');
      await expect(page.locator('#tools button[data-tool="print"]')).toHaveCount(0);
      await openTool(page, 'export-png');
      await expect(page.locator('.export-popover .export-big').first()).toHaveText('🖼️ This page only');
      await page.keyboard.press('Escape');
      await openTool(page, 'image');
      await expect(page.getByRole('button', { name: /Take a photo/ })).toBeVisible();
    });
  });
}

test.describe('a mouse in a phone-shaped window, 600 x 800', () => {
  // The phone rule is the shape of the screen, not the pointer: a 600 px wide
  // window crosses `(max-width: 700px)` even with a mouse, so it reads the
  // phone's long words. The words are never the user agent's business, and
  // never the finger's either.
  test.use({ viewport: { width: 600, height: 800 }, hasTouch: false, isMobile: false });

  test('gets the phone words by the shape of the screen alone', async ({ page }) => {
    await page.goto('./');
    await expect(page.locator('#stage canvas.lower-canvas')).toBeVisible();
    await expect(page.locator('#save-file')).toHaveText('💾 Save an editable copy');
  });
});

test.describe('the laptop, 1366 x 768, mouse', () => {
  // A mouse, not a finger: `hasTouch: false` keeps (pointer: fine) even when
  // this file also runs inside a phone project's context.
  test.use({ viewport: { width: 1366, height: 768 }, hasTouch: false });

  test('keeps its own words, its printer and no camera input', async ({ page }) => {
    await page.goto('./');
    await expect(page.locator('#stage canvas.lower-canvas')).toBeVisible();
    // The short words are the laptop's: the long sentence is for a phone,
    // where the backup file is how a comic moves to the home-screen app.
    await expect(page.locator('#save-file')).toHaveText('💾 Save a copy');
    // The short "Save a copy" label must still leave the top bar one
    // row at 1366x768, with nothing pushed off the right edge.
    const bar = await page.evaluate(() => {
      const top = globalThis.document.querySelector('.topbar');
      const actions = globalThis.document.querySelector('.topbar-actions');
      return {
        overflow: top.scrollWidth - top.clientWidth,
        right: actions.getBoundingClientRect().right,
        width: globalThis.innerWidth,
        height: top.getBoundingClientRect().height,
      };
    });
    expect(bar.overflow).toBeLessThanOrEqual(1);
    expect(bar.right).toBeLessThanOrEqual(bar.width);
    expect(bar.height).toBeLessThan(80);

    await openTool(page, 'export-png');
    await expect(page.locator('.export-popover .export-big').first()).toHaveText('🖼️ This page');
    await page.keyboard.press('Escape');
    await expect(page.locator('#tools button[data-tool="print"]')).toHaveCount(1);

    await openTool(page, 'image');
    await expect(page.getByRole('button', { name: '📁 From file' })).toBeVisible();
    await expect(page.getByRole('button', { name: /Take a photo/ })).toHaveCount(0);
  });
});

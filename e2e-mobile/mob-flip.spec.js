/**
 * The flipbook studio on a phone (piece "mob-flip"): a stage big enough to
 * draw on, and drawing, changing frame, Cinema Play and Done all working with a
 * thumb, upright and sideways.
 *
 * The laptop's own flipbook specs live in e2e/ and stay untouched; this file
 * runs in e2e-mobile's config, and sets its own window in each describe so it
 * means the same thing in every project.
 */
import { test, expect } from '@playwright/test';

const SIZES = [
  { name: 'phone portrait 390x844', width: 390, height: 844, portrait: true },
  { name: 'phone portrait 412x915', width: 412, height: 915, portrait: true },
  { name: 'phone landscape 844x390', width: 844, height: 390, portrait: false },
];

/** Open the editor and add an empty flipbook, then wait for its studio. */
async function newFlipbook(page) {
  await page.goto('./');
  await expect(page.locator('#stage canvas.lower-canvas')).toBeVisible({ timeout: 20000 });
  // On a phone the tool tiles live in the Add grid, so press them where they
  // are instead of hunting for a visible button.
  await page.evaluate(() => {
    const add = document.querySelector('.page-add');
    if (add) add.click();
  });
  await page.evaluate(() => {
    const tool = document.querySelector('#tools button[data-tool="flipbook"]');
    if (tool) tool.click();
  });
  const studio = page.locator('dialog.flipbook-studio');
  await expect(studio).toBeVisible();
  return studio;
}

/** Draw one short line across the stage, as a finger would. */
async function scribble(page, fx = 0.3, fy = 0.4) {
  const box = await page.locator('dialog.flipbook-studio canvas.flipbook-stage').boundingBox();
  const x = box.x + box.width * fx;
  const y = box.y + box.height * fy;
  await page.mouse.move(x, y);
  await page.mouse.down();
  for (let i = 1; i <= 8; i++) await page.mouse.move(x + i * 8, y + Math.sin(i) * 6);
  await page.mouse.up();
}

/** Is this element inside the window, with a thumb's worth of room? */
async function onScreen(locator) {
  const box = await locator.boundingBox();
  if (!box) return false;
  const size = await locator.evaluate(() => ({ w: innerWidth, h: innerHeight }));
  return box.x >= -0.5 && box.y >= -0.5
    && box.x + box.width <= size.w + 0.5 && box.y + box.height <= size.h + 0.5;
}

for (const size of SIZES) {
  test.describe(size.name, () => {
    // A true 390 px layout viewport with touch, as the note allows. `isMobile`
    // is left off on purpose: the editor's own top bar is wider than a phone
    // until the shell's phone rules take over, and Chromium's mobile emulation
    // then widens the whole layout viewport (a shell matter, not the studio's),
    // which would hide the studio's own phone layout from this check.
    test.use({ viewport: { width: size.width, height: size.height }, hasTouch: true, isMobile: false });

    test('the stage has room, and drawing, frames, play and Done work', async ({ page }) => {
      const errors = [];
      page.on('pageerror', (e) => errors.push(e.message));
      const studio = await newFlipbook(page);

      // The stage is the point of the whole layout: big enough to draw on. The
      // studio lays itself out once more on the frame after it opens, so give
      // that frame a chance before believing the size.
      const canvas = page.locator('dialog.flipbook-studio canvas.flipbook-stage');
      const want = size.portrait ? 340 : 230;
      await expect
        .poll(async () => {
          const b = await canvas.boundingBox();
          return Boolean(b) && b.width >= want && b.x >= -0.5 && b.x + b.width <= size.width + 0.5;
        }, { timeout: 5000 })
        .toBe(true);
      const box = await canvas.boundingBox();
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(size.width + 0.5);

      // The child's four controls are on screen and big enough to press.
      for (const name of ['↩ Undo', '✅ Done', '➕ Next frame', '▶ Play']) {
        const button = studio.getByRole('button', { name });
        expect(await onScreen(button), `${name} is on screen`).toBe(true);
        const b = await button.boundingBox();
        expect(b.height, `${name} is a thumb tall`).toBeGreaterThanOrEqual(44);
      }

      // Nothing spills sideways: no bar wider than the phone.
      const spill = await page.evaluate(() => {
        const dialog = document.querySelector('dialog.flipbook-studio');
        return { scrollW: dialog.scrollWidth, clientW: dialog.clientWidth, htmlW: document.documentElement.scrollWidth, innerW: innerWidth };
      });
      expect(spill.htmlW).toBeLessThanOrEqual(spill.innerW + 1);
      expect(spill.scrollW).toBeLessThanOrEqual(spill.clientW + 1);

      // Draw on frame one.
      await scribble(page, 0.2, 0.3);
      const count = studio.locator('.flipbook-count');
      await studio.getByRole('button', { name: '➕ Next frame' }).click();
      await expect(count).toHaveText('Frame 2 of 2');
      await scribble(page, 0.3, 0.4);

      // Cinema Play with a thumb: the play bar, the cartoon and Stop.
      await studio.getByRole('button', { name: '▶ Play' }).click();
      const stop = studio.getByRole('button', { name: '⏹ Stop' });
      await expect(stop).toBeVisible();
      expect(await onScreen(stop), 'Stop is on screen while it plays').toBe(true);
      await page.waitForTimeout(500);
      await stop.click();
      await expect(studio.getByRole('button', { name: '▶ Play' })).toBeVisible();

      // Done closes the studio and the flipbook is on the page.
      await studio.getByRole('button', { name: '✅ Done' }).click();
      await expect(studio).toBeHidden();
      expect(errors).toEqual([]);
    });
  });
}

test.describe('phone landscape rail', () => {
  test.use({ viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: false });

  test('turning the phone keeps the studio open and usable', async ({ page }) => {
    const studio = await newFlipbook(page);
    await scribble(page, 0.4, 0.4);
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(studio.locator('.flipbook-count')).toBeVisible();
    const canvas = page.locator('dialog.flipbook-studio canvas.flipbook-stage');
    await expect.poll(async () => (await canvas.boundingBox()).width, { timeout: 5000 }).toBeGreaterThanOrEqual(340);
    await page.setViewportSize({ width: 844, height: 390 });
    await expect(studio.getByRole('button', { name: '✅ Done' })).toBeVisible();
  });
});
/**
 * The colour bar's heading, and its swatches, on the sizes the gate names
 * (polish piece "turnpad", decision 5/7/14: "Sticker colour gets a paint icon
 * (🎨), not a person; its swatch rows stay reachable (scroll) in the tools
 * panel on laptop and phone").
 *
 * A recolourable sticker's colours live in the shared dock, under the section
 * heading the child reads. The heading is a paint job, not another character
 * tool, so it carries 🎨 and not 🧍; and every one of the eight swatches has to
 * be reachable — on a short phone sheet by scrolling the dock, on the laptop
 * all at once — and has to still recolour the sticker when pressed.
 */
import { test, expect } from '@playwright/test';

const PANEL = '.stickers-pop';
const DOCK = '#contextual-dock';

const SIZES = [
  { name: 'phone portrait 390x844', width: 390, height: 844, touch: true },
  { name: 'phone portrait 412x915', width: 412, height: 915, touch: true },
  { name: 'phone landscape 844x390', width: 844, height: 390, touch: true },
  { name: 'laptop 1366x768', width: 1366, height: 768, touch: false },
];

/**
 * A recolourable sticker ("⭐" star, from the art style's own pack) placed on
 * the page, with its colour bar up in the dock.
 * @param {import('@playwright/test').Page} page
 */
async function placeRecolourable(page) {
  const add = page.locator('#mob-add');
  if (await add.isVisible()) {
    await add.click();
    await expect(page.locator('#add-sheet')).toBeVisible();
  }
  await page.locator('#tools button[data-tool="sticker"]').click();
  const panel = page.locator(PANEL);
  await expect(panel).toBeVisible();
  const star = panel.locator('.stickers-grid:not([hidden]) button[aria-label="star"]').first();
  await expect(star).toBeVisible();
  await star.click();
  await expect(panel).toBeHidden();
  // Placing one selects it, so its own colour bar is up.
  await expect(page.getByLabel('Sticker colour', { exact: true })).toBeVisible();
}

for (const size of SIZES) {
  test.describe(size.name, () => {
    test.use({ viewport: { width: size.width, height: size.height }, hasTouch: size.touch, isMobile: false });

    test('the colour bar is headed 🎨 and every swatch can be reached and pressed', async ({ page }) => {
      await page.goto('./');
      await expect(page.locator('#stage canvas.lower-canvas')).toBeVisible({ timeout: 20000 });
      await placeRecolourable(page);

      // The heading a child reads, in the dock's own section.
      const head = page.locator(`${DOCK} .dock-section[data-section="character"] .dock-section-head`);
      await expect(head).toBeVisible();
      await expect(head).toContainText('🎨 Sticker colour');
      await expect(head).not.toContainText('🧍');

      const swatches = page.locator('.characters-pop .characters-tint');
      await expect(swatches).toHaveCount(8);

      // Every swatch is a 44 px finger target inside the dock's scrolling body.
      for (const swatch of await swatches.all()) {
        const box = await swatch.boundingBox();
        expect(box.width).toBeGreaterThanOrEqual(44);
        expect(box.height).toBeGreaterThanOrEqual(44);
      }

      // The last one may sit below the fold of a short sheet: a child scrolls
      // the dock to it, and then it is wholly on screen.
      const last = swatches.last();
      await last.scrollIntoViewIfNeeded();
      await expect(last).toBeInViewport();
      const lastBox = await last.boundingBox();
      const dockAfter = await page.locator(DOCK).boundingBox();
      expect(lastBox.y + lastBox.height).toBeLessThanOrEqual(dockAfter.y + dockAfter.height + 0.5);

      // And it works: pressing it recolours the sticker, as the swatch and the
      // Undo label both say.
      await last.click();
      await expect(last).toHaveAttribute('aria-pressed', 'true');
      await expect(page.locator('#undo')).toHaveAttribute('title', 'Undo colour');
    });
  });
}

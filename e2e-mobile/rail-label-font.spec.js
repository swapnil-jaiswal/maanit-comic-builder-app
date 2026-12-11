/**
 * The laptop tool rail: every tile's label is drawn in the same font.
 *
 * "📋 Storyboard" was reported as drawn smaller and squeezed next to its
 * neighbours. The label's computed font (family, size, weight, style,
 * letter-spacing, stretch) must equal another tile's, and a long word must wrap
 * or break inside its tile the way "Change shape" and "Block stickers" do,
 * never shrink to fit. Measured on the page, so a rule that shrinks one tile
 * from any stylesheet or script is caught.
 *
 * A laptop-only spec (the phone shell restyles the rail in a sheet).
 */
import { test, expect } from '@playwright/test';

test.skip(
  ({ viewport }) => !viewport || viewport.width !== 1366 || viewport.height !== 768,
  'the laptop rail is the 1366x768 one; a phone has its own tool sheet',
);

/** The computed font of every rail label, with its tile and label boxes. */
function railFonts(page) {
  return page.locator('#tools button[data-tool]').evaluateAll((tiles) => tiles.map((tile) => {
    const label = tile.querySelector('.tool-label');
    const style = getComputedStyle(label);
    const tileBox = tile.getBoundingClientRect();
    const labelBox = label.getBoundingClientRect();
    return {
      tool: tile.dataset.tool,
      text: label.textContent,
      font: [style.fontFamily, style.fontSize, style.fontWeight, style.fontStyle,
        style.letterSpacing, style.fontStretch, style.fontSizeAdjust, style.transform].join(' | '),
      inside: labelBox.left >= tileBox.left - 0.5 && labelBox.right <= tileBox.right + 0.5,
    };
  }));
}

test('the Storyboard label is drawn in the same font as the other rail labels', async ({ page }) => {
  await page.goto('./');
  await expect(page.locator('#tools button[data-tool="storyboard"]')).toBeVisible();
  await expect(page.locator('#stage canvas.lower-canvas')).toBeVisible();
  await page.evaluate(() => document.fonts.ready);

  const tiles = await railFonts(page);
  const story = tiles.find((t) => t.tool === 'storyboard');
  const draw = tiles.find((t) => t.tool === 'draw');
  expect(story, 'the rail has a Storyboard tile').toBeTruthy();
  expect(story.text).toBe('Storyboard');
  expect(story.font, 'Storyboard is drawn like Draw').toBe(draw.font);

  // Every tile, so no second tile can quietly drift away.
  for (const tile of tiles) expect(tile.font, `${tile.tool} (${tile.text}) matches Draw`).toBe(draw.font);
  // The word stays inside its tile (it wraps or breaks there if it must).
  for (const tile of tiles) expect(tile.inside, `${tile.text} is inside its tile`).toBe(true);
});

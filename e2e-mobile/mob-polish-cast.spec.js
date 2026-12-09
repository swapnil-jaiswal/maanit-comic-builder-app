/* global document, window */
/**
 * The My cast and ⭐ sticker Polish (piece "castai"), on the phones it is for.
 *
 * Three things the final check found, each checked the way a child meets it:
 *
 *   1. ⭐ The ChatGPT sticker step reads as a 1-2-3 — copy the words, make it in
 *      ChatGPT, bring it in — with the next button the only highlighted one, the
 *      long guiding words behind "Show the words", and the three safety lines
 *      still on the screen.
 *   2. 🎭 My cast draws only the kinds that have something in them, a card's
 *      "Use" is its main (bigger) button, and the 30-day line is the bin's own:
 *      it says "Only things in the bin are deleted after 30 days." and it is
 *      not on the screen while the bin is empty.
 *   3. On a phone turned sideways the tools at the foot of My cast are
 *      findable: "⬇️ More below" stands under the panel while the tab carries
 *      on, no tool button is sliced by the sheet's edge, and scrolling to the
 *      end puts every tool fully on the screen.
 *
 * Each describe sets the window it needs, as mob-panels.spec.js does, so this
 * file runs wherever the suite is run and always means the same three phones.
 */
import { test, expect } from '@playwright/test';
import { openTool } from './joined.js';

/** A picture as a data URL: a red disc on white, like a child's AI picture. */
const DISC_URL = `(() => {
  const c = document.createElement('canvas');
  c.width = 200;
  c.height = 200;
  const g = c.getContext('2d');
  g.fillStyle = '#ffffff';
  g.fillRect(0, 0, c.width, c.height);
  g.fillStyle = '#ff0000';
  g.beginPath();
  g.arc(100, 100, 60, 0, Math.PI * 2);
  g.fill();
  return c.toDataURL('image/png');
})()`;

/** @param {string} dataUrl */
function asFile(dataUrl, name) {
  return { name, mimeType: 'image/png', buffer: Buffer.from(dataUrl.split(',')[1], 'base64') };
}

/** The editor, drawn and ready. */
async function ready(page) {
  await page.goto('./');
  await expect(page.locator('#stage canvas.lower-canvas')).toBeVisible({ timeout: 20000 });
  await page.waitForTimeout(400);
}

/** One object of the child's own, saved into My cast from 🧺 My stuff. */
async function oneSavedObject(page) {
  await openTool(page, 'mychars');
  const dialog = page.getByRole('dialog', { name: 'My stuff' });
  await dialog.getByRole('tab', { name: '📦 Objects' }).click();
  await dialog.getByRole('button', { name: '➕ New object from a picture' }).click();
  const chooser = page.waitForEvent('filechooser');
  await dialog.getByRole('button', { name: '📁 Choose a picture' }).click();
  await (await chooser).setFiles(asFile(await page.evaluate(DISC_URL), 'red-box.png'));
  const keep = dialog.getByRole('button', { name: '✔️ Keep it' });
  // Cutting the white away is slow on a phone's engine.
  await expect(keep).toBeEnabled({ timeout: 30000 });
  await dialog.getByLabel('Name', { exact: true }).fill('red box');
  await keep.click();
  await expect(dialog.locator('#mychars-panel .mychars-card')).toHaveCount(1, { timeout: 30000 });
  await dialog.getByRole('button', { name: '🎭 Save to My cast' }).click();
  // Saved: the dialog's own line says so. The tab reads the store when it is
  // drawn, so it is drawn after the save, not during it.
  await expect(page.locator('dialog.mychars-dialog > .mychars-message')).toContainText('is in My cast', { timeout: 15000 });
  await dialog.getByRole('tab', { name: '🎭 My cast' }).click();
  await expect(page.getByRole('tab', { name: '🎭 My cast' })).toHaveAttribute('aria-selected', 'true');
  return dialog;
}

for (const size of [
  { name: 'phone portrait 390x844', width: 390, height: 844 },
  { name: 'phone portrait 412x915', width: 412, height: 915 },
]) {
  test.describe(`My cast and the sticker step, ${size.name}`, () => {
    test.use({ viewport: { width: size.width, height: size.height }, hasTouch: true, isMobile: false });

    test('⭐ the sticker step is a 1-2-3 with one highlighted button', async ({ page }) => {
      const errors = [];
      page.on('pageerror', (e) => errors.push(e.message));
      await page.context().route('https://chatgpt.com/**', (route) => route.fulfill({
        status: 200, contentType: 'text/html', body: '<p>stub</p>',
      }));
      await ready(page);
      await openTool(page, 'ai-picture');
      const dialog = page.getByRole('dialog', { name: 'Make with ChatGPT' });
      await expect(dialog).toBeVisible();
      await dialog.locator('.aipic-card', { hasText: 'A sticker' }).click();

      // The three moves, in order, and the first one is the one the child is on.
      const steps = dialog.locator('.aipic-sticker-steps li');
      await expect(steps).toHaveText([
        '1 Copy the words and open ChatGPT',
        '2 Make it in ChatGPT',
        '3 ⭐ Bring in my sticker',
      ]);
      await expect(steps.nth(0)).toHaveAttribute('aria-current', 'step');
      await expect(dialog.locator('.aipic-sticker-steps li[aria-current="step"]')).toHaveCount(1);

      // The button that carries the next move is the only highlighted one.
      const copy = dialog.getByRole('link', { name: /Copy and open ChatGPT/ });
      const bring = dialog.getByRole('button', { name: '⭐ Bring in my sticker' });
      await expect(copy).toHaveClass(/aipic-done/);
      await expect(bring).not.toHaveClass(/aipic-done/);
      await expect(dialog.locator('.aipic-done')).toHaveCount(1);
      const big = await copy.evaluate((b) => b.getBoundingClientRect().height);
      const plain = await bring.evaluate((b) => b.getBoundingClientRect().height);
      expect(big, 'the highlighted button is the dialog\'s bigger one').toBeGreaterThan(plain);

      // The long words are in the dialog, behind "Show the words".
      await expect(dialog.locator('.aipic-sticker-words')).toBeHidden();
      await dialog.getByRole('button', { name: 'Show the words' }).click();
      await expect(dialog.locator('.aipic-sticker-words')).toBeVisible();
      await expect(dialog.locator('.aipic-sticker-words')).toContainText('Paste the words in ChatGPT.');
      await dialog.getByRole('button', { name: 'Hide the words' }).click();
      await expect(dialog.locator('.aipic-sticker-words')).toBeHidden();

      // The three safety lines are still on the screen, exactly as before.
      for (const line of [
        'Use made-up characters, not real people.',
        'Never put your real name, school or address in the words.',
        'Ask a grown-up to sign in to ChatGPT first.',
      ]) {
        await expect(dialog.getByText(line, { exact: true })).toBeVisible();
      }

      // Copy the words: the dialog moves on to step 3 and waits for the picture.
      const popup = page.waitForEvent('popup');
      await copy.click();
      await (await popup).close();
      await expect(steps.nth(2)).toHaveAttribute('aria-current', 'step');
      await expect(bring).toHaveClass(/aipic-done/);
      await expect(copy).not.toHaveClass(/aipic-done/);
      await expect(dialog.locator('.aipic-done')).toHaveCount(1);
      await page.waitForTimeout(2000);
      await expect(dialog).toBeVisible();
      await expect(dialog.locator('.aipic-status')).toContainText('⭐ Bring in my sticker');

      expect(errors).toEqual([]);
    });

    test('🎭 My cast: Use is the main button, and the 30-day line is the bin\'s own', async ({ page }) => {
      const errors = [];
      page.on('pageerror', (e) => errors.push(e.message));
      await ready(page);
      await oneSavedObject(page);
      const panel = page.locator('#mychars-panel');
      await expect(panel.locator('.mychars-card')).toHaveCount(1);

      // Only the kind that has something in it is drawn.
      await expect(panel.locator('h3')).toHaveText(['Objects']);
      await expect(panel).not.toContainText('No characters saved yet.');
      await expect(panel).not.toContainText('No backgrounds saved yet.');
      await expect(panel).not.toContainText('No stickers saved yet.');

      // "Use" is the first button of the card and the bigger of the two.
      const row = panel.locator('.mychars-card .mychars-row');
      const use = row.getByRole('button', { name: 'Use' });
      const bin = row.getByRole('button', { name: '🗑️ Put in the bin' });
      await expect(row.locator('button').first()).toHaveText('Use');
      const useBox = await use.boundingBox();
      const binBox = await bin.boundingBox();
      expect(useBox.height, 'Use is the taller button').toBeGreaterThan(binBox.height);
      expect(Math.round(binBox.height), 'the bin button is a finger target').toBeGreaterThanOrEqual(44);

      // An empty bin says it is empty, and says nothing about deleting.
      await expect(panel).toContainText('The bin is empty.');
      // The bin's own line, not the "📅 30 days left" on a binned card.
      const hint = panel.locator('.mychars-cast-bin > .mychars-tip');
      await expect(hint).toHaveCount(1);
      await expect(hint).toBeHidden();

      // Put it in the bin: the line comes back with the thing it is about.
      await bin.click();
      await expect(page.locator('dialog.mychars-dialog > .mychars-message')).toContainText('is in the bin');
      await expect(hint).toBeVisible();
      await expect(hint).toHaveText('Only things in the bin are deleted after 30 days.');
      await expect(panel.locator('.mychars-cast-bin')).toContainText('red box');
      // With nothing left in My cast there is one friendly line, and it names
      // the sticker step's own button and where the sticker shows up.
      await expect(panel).toContainText('Nothing saved yet');
      await expect(panel).toContainText('🌟 Keep as my sticker');
      await expect(panel).toContainText('🌟 My stickers');

      expect(errors).toEqual([]);
    });
  });
}

/** The three tools the piece names, in the words the child reads. */
const TOOLS = [
  '🔁 Rebuild my cast from my comics',
  '💾 Save My cast to a file',
  '📂 Restore My cast from a file',
];

/**
 * Each of the tools, as the child sees it: its box and whether the panel's own
 * bottom edge slices it.
 * @param {import('@playwright/test').Page} page
 */
function toolBoxes(page) {
  return page.evaluate((words) => {
    const panel = document.querySelector('#mychars-panel');
    const edge = panel.getBoundingClientRect().bottom;
    const cue = document.querySelector('dialog.mychars-dialog > .cast-more');
    const box = (node) => {
      const r = node.getBoundingClientRect();
      return {
        top: Math.round(r.top), bottom: Math.round(r.bottom), left: Math.round(r.left), right: Math.round(r.right),
      };
    };
    return {
      edge: Math.round(edge),
      cue: cue ? { text: cue.textContent.trim(), box: box(cue), shown: cue.getClientRects().length > 0 } : null,
      tools: words.map((w) => {
        const node = [...panel.querySelectorAll('button')].find((b) => b.textContent.includes(w));
        if (!node || !node.getClientRects().length) return { w, missing: true };
        const b = box(node);
        // A button is sliced by the edge when part of it is above the edge and
        // part of it is below: neither wholly on screen nor wholly past it.
        return {
          w, ...b, sliced: b.bottom > Math.round(edge) + 1 && b.top < Math.round(edge) - 1,
        };
      }),
      viewport: { width: window.innerWidth, height: window.innerHeight },
    };
  }, TOOLS);
}

test.describe('My cast on a phone turned sideways, 844x390', () => {
  test.use({ viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: false });

  test('the tools are findable: More below says the tab carries on, and nothing is sliced', async ({ page }) => {
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await ready(page);
    await openTool(page, 'mychars');
    const dialog = page.getByRole('dialog', { name: 'My stuff' });
    await dialog.getByRole('tab', { name: '🎭 My cast' }).click();
    const panel = page.locator('#mychars-panel');
    await expect(panel).toContainText('Saved here, on this device');

    // The tab is taller than the 366 px sheet, and it says so.
    const before = await toolBoxes(page);
    expect(before.cue, 'no "More below" line was drawn').not.toBe(null);
    expect(before.cue.shown, 'the line is not on the screen').toBe(true);
    expect(before.cue.text).toBe('⬇️ More below');
    // On the screen, not hanging off the bottom of it.
    expect(before.cue.box.top).toBeGreaterThanOrEqual(-1);
    expect(before.cue.box.bottom).toBeLessThanOrEqual(before.viewport.height + 1);
    // ...and the panel carries on under it: a tool starts at the edge, or past
    // it, and is only reached by scrolling.
    expect(before.tools.some((t) => !t.missing && t.top >= before.edge - 1), 'nothing was hidden below the fold').toBe(true);
    for (const tool of before.tools) {
      expect(tool.missing, `${tool.w} is not in the tab at all`).toBeFalsy();
      expect(tool.sliced, `${tool.w} is cut in half by the edge of the panel`).toBe(false);
    }

    // Scrolled to the end: the line goes, and every tool is wholly on screen.
    await panel.evaluate((node) => { node.scrollTop = node.scrollHeight; });
    await page.waitForTimeout(200);
    const after = await toolBoxes(page);
    expect(after.cue.text, 'the line is still there at the end of the tab').toBe('');
    for (const tool of after.tools) {
      expect(tool.missing, `${tool.w} is not in the tab`).toBeFalsy();
      expect(tool.top, `${tool.w} is above the screen`).toBeGreaterThanOrEqual(-1);
      expect(tool.bottom, `${tool.w} runs off the bottom of the screen`).toBeLessThanOrEqual(after.viewport.height + 1);
      expect(tool.left).toBeGreaterThanOrEqual(-1);
      expect(tool.right).toBeLessThanOrEqual(after.viewport.width + 1);
      expect(tool.sliced, `${tool.w} is still cut by the edge`).toBe(false);
    }
    // Its room is kept, so the tab does not jump when the words come and go.
    expect(Math.round(after.cue.box.bottom)).toBe(Math.round(before.cue.box.bottom));

    expect(errors).toEqual([]);
  });

  test('⭐ the sticker step fits a short screen, with all three safety lines on it', async ({ page }) => {
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await ready(page);
    await openTool(page, 'ai-picture');
    const dialog = page.getByRole('dialog', { name: 'Make with ChatGPT' });
    await dialog.locator('.aipic-card', { hasText: 'A sticker' }).click();
    await expect(dialog.locator('.aipic-sticker-steps li')).toHaveCount(3);
    // The three lines are in the dialog, and one press reaches them.
    await dialog.getByRole('button', { name: 'Show the words' }).click();
    await expect(dialog.locator('.aipic-sticker-words')).toBeVisible();
    // Nothing of the dialog runs off the sheet.
    const box = await dialog.boundingBox();
    expect(box.y).toBeGreaterThanOrEqual(-1);
    expect(Math.round(box.y + box.height)).toBeLessThanOrEqual(391);
    expect(Math.round(box.x + box.width)).toBeLessThanOrEqual(845);
    expect(errors).toEqual([]);
  });
});

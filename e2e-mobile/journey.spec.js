/**
 * The whole journey, on a phone, with a thumb (join-up note, proof section).
 *
 * Every piece has its own spec; this one walks the road a child actually walks,
 * in one go and in order, with the pieces joined together: open the app, add a
 * caption, change its words, add a character, move it with a finger, pinch the
 * page, undo, add a page, draw a line, open the flipbook, draw a frame, play,
 * press Done, save an editable copy (a download here: a headless browser has
 * no share sheet), and open that file again.
 *
 * It runs at 390x844 and 844x390 - upright and on its side - on WebKit and
 * Firefox as well as Chromium. `isMobile` is set as a real phone has it;
 * Firefox does not implement it and uses the page's own viewport meta instead,
 * which gives the same 390 px the phones have.
 *
 * A pinch needs two real fingers at once, which only Chromium's own touch
 * protocol can send; on the other engines that one step is skipped and said
 * so in the test's title (e2e-mobile/mob-gestures.spec.js covers it on
 * Chromium, and the laptop's zoom buttons never changed).
 */
import { readFileSync } from 'node:fs';
import { unzipSync } from 'fflate';
import { test, expect } from '@playwright/test';
import { collectErrors } from './joined.js';

/** The two shapes a phone is held in. */
const VIEWS = [
  { name: 'upright 390x844', width: 390, height: 844 },
  { name: 'on its side 844x390', width: 844, height: 390 },
];

/** The open app, with the sample comic drawn. */
async function openApp(page) {
  const errors = collectErrors(page);
  await page.goto('./');
  await expect(page.locator('#stage canvas.lower-canvas')).toBeVisible({ timeout: 20000 });
  // On a phone the strip is a hidden tray, so its buttons are counted, not seen.
  await expect(page.locator('.page-thumb')).toHaveCount(3, { timeout: 20000 });
  return errors;
}

/** Open the Add sheet and press one tool in it, as a thumb would. */
async function addTool(page, tool) {
  await page.locator('#mob-add').click();
  await expect(page.locator('#add-sheet')).toBeVisible();
  await page.locator(`#add-sheet .tools button[data-tool="${tool}"]`).click();
}

/**
 * Press, drag and lift on the page. Chromium sends real touches (one finger);
 * the other engines get the same press through their pointer events.
 */
async function dragFinger(page, browserName, from, to) {
  if (browserName === 'chromium') {
    const cdp = await page.context().newCDPSession(page);
    const send = (type, x, y) => cdp.send('Input.dispatchTouchEvent', {
      type,
      touchPoints: type === 'touchEnd' ? [] : [{ x: Math.round(x), y: Math.round(y), id: 1 }],
    });
    await send('touchStart', from.x, from.y);
    for (let step = 1; step <= 10; step += 1) {
      await send('touchMove', from.x + ((to.x - from.x) * step) / 10, from.y + ((to.y - from.y) * step) / 10);
    }
    await send('touchEnd', 0, 0);
    return;
  }
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: 10 });
  await page.mouse.up();
}

/** The Undo button the child can actually press: the top bar upright, the
 * rail on its side. Both end up in the laptop's own #undo. */
function undoButton(page) {
  return page.locator('#undo:visible, #mob-undo:visible').first();
}

/** Where the middle of the page is, in window pixels. */
async function pageCentre(page) {
  const box = await page.locator('#stage canvas.upper-canvas').boundingBox();
  return { x: box.x + box.width / 2, y: box.y + box.height / 2, box };
}

for (const view of VIEWS) {
  test.describe(`a phone ${view.name}`, () => {
    test.use({ viewport: { width: view.width, height: view.height }, hasTouch: true, isMobile: true });

    test('a whole comic is made, saved and opened again', async ({ page, browserName }) => {
      test.skip(!test.info().project.use.hasTouch, 'the journey is for touch screens');
      test.setTimeout(180000);
      const errors = await openApp(page);

      // 1. Add a caption, through the Add grid.
      await addTool(page, 'caption');
      await expect(page.locator('#add-sheet')).toBeHidden();
      await expect(page.locator('#mob-edit')).toBeVisible();

      // 2. Change its words: the shell's ✏️ Edit is the #edit-words button.
      await page.locator('#mob-edit').click();
      const words = page.locator('#words-dialog');
      await expect(words).toBeVisible();
      await words.locator('textarea').fill('My rocket is ready');
      await words.getByRole('button', { name: 'Save' }).click();
      await expect(words).toBeHidden();

      // 3. Add a character from the ready-made shelf.
      await addTool(page, 'character');
      const pop = page.locator('.characters-pop');
      await expect(pop).toBeVisible();
      await pop.getByRole('button', { name: '🧍 JJ', exact: true }).first().click();
      await expect(page.getByRole('button', { name: '✏️ Change look' })).toBeVisible({ timeout: 15000 });

      // 4. Move it with one finger, from the middle of the page.
      const centre = await pageCentre(page);
      await dragFinger(page, browserName, centre, { x: centre.x + 40, y: centre.y + 30 });
      await expect(page.locator('#undo')).toHaveAttribute('title', /move/i, { timeout: 15000 });

      // 5. A pinch moves the page and never the comic. Only Chromium can send
      //    two real fingers; the other engines skip this step.
      if (browserName === 'chromium') {
        const undoBeforePinch = await page.locator('#undo').getAttribute('title');
        const cdp = await page.context().newCDPSession(page);
        const gap = 30;
        const touch = (type, points) => cdp.send('Input.dispatchTouchEvent', {
          type,
          touchPoints: points.map(([x, y, id]) => ({ x: Math.round(x), y: Math.round(y), id })),
        });
        await touch('touchStart', [[centre.x - gap, centre.y, 1], [centre.x + gap, centre.y, 2]]);
        for (let step = 1; step <= 5; step += 1) {
          const spread = gap + step * 8;
          await touch('touchMove', [[centre.x - spread, centre.y, 1], [centre.x + spread, centre.y, 2]]);
        }
        await touch('touchEnd', []);
        await page.waitForTimeout(300);
        expect(await page.locator('#undo').getAttribute('title')).toBe(undoBeforePinch);
      }

      // 6. Undo the move with the Undo the child can reach (the shell mirrors it).
      await undoButton(page).click();
      await expect(page.locator('#undo')).not.toHaveAttribute('title', /move/i);

      // 7. Add a page through the Pages tray, which then gets out of the way.
      const thumbs = page.locator('.page-thumb');
      const pagesBefore = await thumbs.count();
      await page.locator('#mob-pages').click();
      await expect(page.locator('#pages')).toHaveAttribute('data-open', 'true');
      await page.locator('#pages').getByRole('button', { name: /New page/ }).click();
      await expect(thumbs).toHaveCount(pagesBefore + 1);
      await expect(page.locator('#pages')).toHaveAttribute('data-open', 'false');
      await expect(page.locator('#mob-pages')).toContainText('Pages');

      // 8. Draw a line on the page, then press Done. The shell's bottom bar
      //    stands down while drawing so the page keeps that room.
      await page.locator('#mob-draw').click();
      const drawBar = page.locator('.draw-bar');
      await expect(drawBar).toBeVisible();
      if (view.width < view.height) {
        await expect(page.locator('#mobile-bar')).toBeHidden();
      }
      const pen = await pageCentre(page);
      await dragFinger(page, browserName, { x: pen.x - 40, y: pen.y - 20 }, { x: pen.x + 40, y: pen.y + 20 });
      await drawBar.getByRole('button', { name: '✅ Done' }).click();
      await expect(drawBar).toBeHidden();
      await expect(page.locator('#undo')).toHaveAttribute('title', /draw/i, { timeout: 15000 });
      if (view.width < view.height) await expect(page.locator('#mobile-bar')).toBeVisible();

      // 9. Open the flipbook, draw a frame, add another, play and press Done.
      await addTool(page, 'flipbook');
      const studio = page.locator('dialog.flipbook-studio');
      await expect(studio).toBeVisible();
      const stageBox = await studio.locator('canvas.flipbook-stage').boundingBox();
      const scribble = async (fx, fy) => {
        await page.mouse.move(stageBox.x + stageBox.width * fx, stageBox.y + stageBox.height * fy);
        await page.mouse.down();
        for (let i = 1; i <= 8; i += 1) {
          await page.mouse.move(
            stageBox.x + stageBox.width * fx + i * 8,
            stageBox.y + stageBox.height * fy + Math.sin(i) * 6,
          );
        }
        await page.mouse.up();
      };
      await scribble(0.25, 0.35);
      await studio.getByRole('button', { name: '➕ Next frame' }).click();
      await expect(studio.locator('.flipbook-count')).toHaveText('Frame 2 of 2');
      await scribble(0.35, 0.45);
      await studio.getByRole('button', { name: '▶ Play' }).click();
      await expect(studio.getByRole('button', { name: '⏹ Stop' })).toBeVisible();
      await page.waitForTimeout(400);
      await studio.getByRole('button', { name: '⏹ Stop' }).click();
      await studio.getByRole('button', { name: '✅ Done' }).click();
      await expect(studio).toBeHidden();

      // 10. Save an editable copy. A headless browser has no share sheet, so
      //     the file comes down as a download - which is the refusal fallback.
      // More lives in the top bar upright and in the rail on its side; both
      // press the same menu.
      await page.locator('#top-more, #mob-more').filter({ visible: true }).first().click();
      await expect(page.locator('#more-sheet')).toBeVisible();
      const downloaded = page.waitForEvent('download', { timeout: 30000 }).catch(() => null);
      await page.locator('#save-file').click();
      let download = await downloaded;
      if (!download) {
        // Some engines do have a share sheet: take the offer's own save tap.
        const bar = page.locator('.share-offer');
        if (await bar.count()) {
          const again = page.waitForEvent('download', { timeout: 30000 });
          await bar.getByRole('button', { name: /Share or save/ }).click();
          download = await again;
        }
      }
      expect(download, 'the editable copy reached the downloads').not.toBeNull();
      const file = await download.path();
      expect(download.suggestedFilename()).toMatch(/\.comic$/);

      // What was saved is the comic that was made: two pages, the caption's
      // words, the character and the drawing.
      const zip = unzipSync(new Uint8Array(readFileSync(file)));
      const comic = JSON.parse(new TextDecoder().decode(zip['comic.json']));
      expect(comic.pages.length).toBe(pagesBefore + 1);
      const objects = comic.pages.flatMap((p) => p.objects);
      expect(objects.some((o) => o.type === 'caption' && o.text === 'My rocket is ready')).toBe(true);
      expect(comic.characters.some((c) => c.name === 'JJ')).toBe(true);
      expect(objects.some((o) => o.type === 'drawing')).toBe(true);

      // 11. Open it again: the same number of pages, a fresh undo stack.
      await page.locator('input[accept*=".comic"]').setInputFiles(file);
      await expect(page.locator('.page-thumb')).toHaveCount(pagesBefore + 1, { timeout: 20000 });
      await expect(page.locator('#undo')).toBeDisabled();

      expect(errors).toEqual([]);
    });
  });
}

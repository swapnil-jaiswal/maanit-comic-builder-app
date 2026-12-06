/**
 * Bubble styles, joins and bent tails (plan 2.1, piece 21 = bubbles_ui).
 *
 * Everything here is driven through the real buttons a child sees: add a
 * bubble, tap one of the seven style buttons, tap Join, drag the bend dot,
 * tap the Style popover and a ready-made preset. What the app really saved is
 * read back from the .comic file the app writes with "💾 Save file" (the same
 * way e2e/change-shape.spec.js reads it), so the checks are on the comic, not
 * on a label.
 *
 * The app has no debug hook, so the two shape checks are pixels: a whisper's
 * outline is drawn with gaps (fewer dark pixels than the same bubble's solid
 * outline), and the bend dot is dragged at the place the model says it is.
 */
import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { unzipSync, strFromU8 } from 'fflate';
import { updateObject } from '../src/core/edits.js';
import { comicBytes, recount } from '../src/core/sizeBudget.js';

/** The comic the app writes, parsed. */
async function savedComic(page) {
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.locator('#save-file').click(),
  ]);
  const entries = unzipSync(new Uint8Array(readFileSync(await download.path())));
  return JSON.parse(strFromU8(entries['comic.json']));
}

/** The bubbles of the page the test works on (page 2 is the blank one added). */
function bubblesOf(comic) {
  return comic.pages[1].objects.filter((o) => o.type === 'bubble');
}

/** Page units to viewport pixels, through the drawn page's own box. */
async function mapper(page, comic) {
  const box = await page.locator('#stage canvas.lower-canvas').boundingBox();
  const scale = box.width / comic.page.width;
  return (p) => ({ x: box.x + p.x * scale, y: box.y + p.y * scale });
}

/**
 * How many dark pixels the page draws inside a rectangle given in page units.
 * Used to see a dashed outline next to a solid one.
 */
function darkPixels(page, rect) {
  return page.evaluate((r) => {
    const c = document.querySelector('#stage canvas.lower-canvas');
    const scale = c.width / r.pageWidth;
    const x = Math.round(r.x * scale);
    const y = Math.round(r.y * scale);
    const w = Math.max(1, Math.round(r.w * scale));
    const h = Math.max(1, Math.round(r.h * scale));
    const data = c.getContext('2d').getImageData(x, y, w, h).data;
    let dark = 0;
    for (let i = 0; i < data.length; i += 4) {
      if (data[i] + data[i + 1] + data[i + 2] < 300) dark += 1;
    }
    return dark;
  }, rect);
}

/** A fresh blank page with one bubble on it, selected. */
async function oneBubble(page) {
  await page.goto('./');
  await page.locator('.page-add').click();
  await expect(page.locator('.page-thumb')).toHaveCount(4);
  await page.keyboard.press('b');
  await expect(page.locator('.bubbles-pop')).toBeVisible();
  const comic = await savedComic(page);
  const [bubble] = bubblesOf(comic);
  return { comic, bubble };
}

/** Let Fabric draw the change (it renders on the next animation frames). */
async function drawn(page) {
  await page.evaluate(() => new Promise((done) => {
    requestAnimationFrame(() => requestAnimationFrame(done));
  }));
}

test('every style button saves its own style, and Whisper is drawn dashed', async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const { comic, bubble } = await oneBubble(page);

  // The solid outline of the starting speech bubble, for the dash comparison.
  const box = {
    pageWidth: comic.page.width,
    x: bubble.x - 8, y: bubble.y - 8, w: bubble.w + 16, h: bubble.h + 16,
  };
  const solid = await darkPixels(page, box);

  const styles = [
    ['whisper', 'Whisper'],
    ['thought', 'Think'],
    ['shout', 'Shout'],
    ['scream', 'Scream'],
    ['robot', 'Robot'],
    ['narrator', 'Story box'],
    ['speech', 'Talk'],
  ];
  for (const [style, label] of styles) {
    const button = page.locator(`.bubbles-pop button[data-style="${style}"]`);
    await expect(button).toContainText(label);
    await button.click();
    await expect(button).toHaveAttribute('aria-pressed', 'true');
    const again = await savedComic(page);
    expect(bubblesOf(again)[0].style).toBe(style);
  }

  // Back to Whisper, and its outline is drawn with gaps: the dashed pen
  // (bubbleStroke) paints clearly fewer dark pixels than the solid one.
  await page.locator('.bubbles-pop button[data-style="whisper"]').click();
  const dashed = await darkPixels(page, box);
  expect(dashed).toBeLessThan(solid * 0.92);
  expect(await savedComic(page)).toBeTruthy();

  expect(errors).toEqual([]);
});

test('Join links the nearest bubble, and one Undo clears both', async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('./');
  await page.locator('.page-add').click();
  await expect(page.locator('.page-thumb')).toHaveCount(4);

  // First bubble, dragged up and left so the second one is not on top of it.
  await page.keyboard.press('b');
  const stage = await page.locator('#stage canvas.upper-canvas').boundingBox();
  const cx = stage.x + stage.width / 2;
  const cy = stage.y + stage.height / 2;
  await page.mouse.move(cx, cy);
  await page.mouse.down();
  await page.mouse.move(cx - 140, cy - 140, { steps: 8 });
  await page.mouse.up();
  await expect(page.locator('#undo')).toHaveAttribute('title', 'Undo move');

  // Second bubble: it is selected, and 🔗 Join picks the nearest other bubble.
  await page.keyboard.press('b');
  await page.locator('.bubbles-pop .bubbles-join').click();
  await expect(page.locator('#undo')).toHaveAttribute('title', /Undo join/);

  const joined = bubblesOf(await savedComic(page));
  expect(joined).toHaveLength(2);
  expect(joined[0].joinId).toBeTruthy();
  expect(joined[0].joinId).toBe(joined[1].joinId);

  // One Undo takes the join off both bubbles.
  await page.keyboard.press('Control+z');
  const apart = bubblesOf(await savedComic(page));
  expect(apart).toHaveLength(2);
  expect(apart[0].joinId).toBeUndefined();
  expect(apart[1].joinId).toBeUndefined();
  expect(errors).toEqual([]);
});

test('dragging the bend dot curves the tail and is one Undo step', async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const { comic, bubble } = await oneBubble(page);
  const toScreen = await mapper(page, comic);

  // The bend dot sits beside the tail tip, on the perpendicular of the tail.
  const dx = bubble.tail.x - bubble.w / 2;
  const dy = bubble.tail.y - bubble.h / 2;
  const len = Math.hypot(dx, dy);
  const perp = { x: -dy / len, y: dx / len };
  // BEND_PAD in src/packages/bubbles/index.js: where the bend dot rests.
  const pad = 90;
  const dot = toScreen({
    x: bubble.x + bubble.tail.x + perp.x * pad,
    y: bubble.y + bubble.tail.y + perp.y * pad,
  });
  const furthest = toScreen({
    x: bubble.x + bubble.tail.x + perp.x * (pad + 20),
    y: bubble.y + bubble.tail.y + perp.y * (pad + 20),
  });

  await page.mouse.move(dot.x, dot.y);
  await page.mouse.down();
  await page.mouse.move(furthest.x, furthest.y, { steps: 8 });
  await page.mouse.up();

  const bent = bubblesOf(await savedComic(page))[0];
  expect(typeof bent.tailBend).toBe('number');
  expect(bent.tailBend).not.toBe(0);
  expect(bent.tailBend).toBeGreaterThan(-1.01);
  expect(bent.tailBend).toBeLessThan(1.01);

  await page.keyboard.press('Control+z');
  expect(bubblesOf(await savedComic(page))[0].tailBend).toBeUndefined();
  expect(errors).toEqual([]);
});

test('the Style popover writes a ready-made preset: Loud makes the words bold', async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await oneBubble(page);

  await page.locator('.bubbles-pop .bubbles-look').click();
  const preset = page.locator('.bubbles-pop .bubbles-look-pop button[data-preset="loud"]');
  await expect(preset).toContainText('Loud');
  await preset.click();
  await expect(page.locator('#undo')).toHaveAttribute('title', /Undo preset/);

  const saved = bubblesOf(await savedComic(page))[0];
  expect(saved.bold).toBe(true);

  await page.keyboard.press('Control+z');
  expect(bubblesOf(await savedComic(page))[0].bold).toBeUndefined();
  expect(errors).toEqual([]);
});

test('Normal after a ready-made look puts the bubble back exactly as it was', async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await oneBubble(page);

  // The child's own words, so there are words for a reset to keep.
  await page.locator('#edit-words').click();
  const dialog = page.locator('#words-dialog');
  await expect(dialog).toBeVisible();
  await dialog.locator('textarea').fill('Look out!');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog).toBeHidden();
  await drawn(page);

  // The plain bubble as the child drew it: the look every reset must return to.
  const before = bubblesOf(await savedComic(page))[0];
  /** Remember the page's pixels, so the look can be compared exactly later. */
  const rememberPage = () => page.evaluate(() => {
    const canvas = document.querySelector('#stage canvas.lower-canvas');
    window.__plainPage = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data;
  });
  /** How many of the page's pixels changed since rememberPage(): 0 is identical. */
  const changedPixels = () => page.evaluate(() => {
    const canvas = document.querySelector('#stage canvas.lower-canvas');
    const now = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data;
    const was = window.__plainPage;
    let count = 0;
    for (let i = 0; i < now.length; i += 1) if (now[i] !== was[i]) count += 1;
    return count;
  });
  await rememberPage();

  // 🎨 Style → Robot: a new font, a dark paper and three colours, in one tap.
  await page.locator('.bubbles-pop .bubbles-look').click();
  await page.locator('.bubbles-look-pop button[data-preset="robot"]').click();
  await expect(page.locator('#undo')).toHaveAttribute('title', /Undo preset Robot/);
  await drawn(page);
  const robot = bubblesOf(await savedComic(page))[0];
  expect(robot.font).toBe('core/blocky');
  expect(robot.fill).toBe('#1d2b1d');
  expect(robot.color).toBe('#7dff8a');
  expect(robot.borderWidth).toBe(4);
  expect(await changedPixels()).toBeGreaterThan(0);

  // Normal is the way back. The popover must ask applyPreset(), which builds a
  // real reset patch: the font, the paper, the pen and the box go back to the
  // plain bubble, and the words the child typed stay.
  await page.locator('.bubbles-look-pop button[data-preset="normal"]').click();
  await expect(page.locator('#undo'), 'Normal must write a reset patch through applyPreset() (wave-fix-look2)')
    .toHaveAttribute('title', /Undo preset Normal/);
  await drawn(page);

  const plain = bubblesOf(await savedComic(page))[0];
  expect(plain).toEqual(before);
  expect(plain.text).toBe('Look out!');
  expect(plain.font).toBe('core/comic-body');
  expect(plain.fill).toBe('#ffffff');
  expect(plain.color).toBe('#000000');
  expect(plain.style).toBe('speech');
  // Nothing a fancy preset wrote is left behind as a field of its own.
  for (const field of ['bold', 'italic', 'outlineColor', 'outlineWidth', 'borderWidth', 'box']) {
    expect({ field, written: Object.prototype.hasOwnProperty.call(plain, field) })
      .toEqual({ field, written: false });
  }
  // ...and the page is drawn exactly as it was before the ready-made look.
  expect(await changedPixels()).toBe(0);
  expect(errors).toEqual([]);
});

test('a Story box has no tail handle, while a Talk bubble does', async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const { comic, bubble } = await oneBubble(page);
  const toScreen = await mapper(page, comic);
  const tailAt = toScreen({ x: bubble.x + bubble.tail.x, y: bubble.y + bubble.tail.y });
  const away = { x: tailAt.x + 60, y: tailAt.y + 40 };

  // A Talk bubble: dragging at the tail point moves the tail.
  await page.mouse.move(tailAt.x, tailAt.y);
  await page.mouse.down();
  await page.mouse.move(away.x, away.y, { steps: 8 });
  await page.mouse.up();
  const speech = bubblesOf(await savedComic(page))[0];
  expect(speech.tail.x).not.toBe(bubble.tail.x);

  // A Story box: the very same drag at the very same point leaves the tail be.
  await page.locator('.bubbles-pop button[data-style="narrator"]').click();
  const narrator = bubblesOf(await savedComic(page))[0];
  const again = await mapper(page, comic);
  const at = again({ x: narrator.x + narrator.tail.x, y: narrator.y + narrator.tail.y });
  await page.mouse.move(at.x, at.y);
  await page.mouse.down();
  await page.mouse.move(at.x + 60, at.y + 40, { steps: 8 });
  await page.mouse.up();
  const after = bubblesOf(await savedComic(page))[0];
  expect(after.style).toBe('narrator');
  expect(after.tail).toEqual(narrator.tail);
  expect(errors).toEqual([]);
});

test('every bubble button is 44 px tall, and the byte ledger stays exact', async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await oneBubble(page);
  await page.locator('.bubbles-pop .bubbles-look').click();

  const buttons = page.locator('.bubbles-pop button');
  const count = await buttons.count();
  expect(count).toBeGreaterThanOrEqual(11); // 7 styles + join + unjoin + style + presets
  for (let i = 0; i < count; i++) {
    const box = await buttons.nth(i).boundingBox();
    expect(box.height).toBeGreaterThanOrEqual(44);
  }

  // The byte total the editor keeps current for this comic must equal a fresh
  // count: the same patches one undo step at a time, through edits.js.
  const comic = await savedComic(page);
  const bubbles = bubblesOf(comic);
  const pageId = comic.pages[1].id;
  const id = bubbles[0].id;
  recount(comic);
  const steps = [
    { style: 'whisper' },
    { joinId: 'join_a1b2c3' },
    { tailBend: 0.4 },
    { bold: true, stroke: '#e01b2b', borderWidth: 6 },
  ];
  const done = steps.map((patch) => {
    const command = updateObject(comic, pageId, id, patch, 'test');
    command.do();
    return command;
  });
  expect(comicBytes(comic)).toBe(recount(comic));
  for (const command of done.reverse()) {
    command.undo();
    expect(comicBytes(comic)).toBe(recount(comic));
  }
  // Nothing of it was written to the real comic: the saved bubble is untouched.
  const clean = bubblesOf(await savedComic(page))[0];
  expect(clean.style).toBe('speech');
  expect(clean.tailBend).toBeUndefined();
  expect(errors).toEqual([]);
});

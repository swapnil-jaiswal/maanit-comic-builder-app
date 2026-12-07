import { test, expect } from '@playwright/test';
import { addReadyMade } from './helpers.js';
import { readFileSync } from 'node:fs';
import { unzipSync, strFromU8 } from 'fflate';

// The laptop the app is for: 1366x768. The rail must fit here.
test.use({ viewport: { width: 1366, height: 768 } });

/**
 * Save the open comic through 💾 Save file and read its comic.json back, so a
 * movement can be measured in page units rather than guessed from pixels.
 * @param {import('@playwright/test').Page} page
 * @returns {Promise<object>}
 */
async function comicDoc(page) {
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.locator('#save-file').click(),
  ]);
  const path = await download.path();
  if (!path) throw new Error('the comic was not written to a file');
  const files = unzipSync(new Uint8Array(readFileSync(path)));
  return JSON.parse(strFromU8(files['comic.json']));
}

/** The last object of one type on a page: a tool adds its object at the end. */
function lastOfType(doc, type, pageIndex = 0) {
  const objects = doc.pages[pageIndex].objects;
  for (let i = objects.length - 1; i >= 0; i--) if (objects[i].type === type) return objects[i];
  throw new Error(`no ${type} on page ${pageIndex + 1}`);
}

/** Add a bubble to the current page; it is selected when it lands. */
async function addBubble(page) {
  await page.locator('.page-add').click();
  await expect(page.locator('.page-thumb')).toHaveCount(4);
  await page.keyboard.press('b');
  await expect(page.locator('#edit-words')).toBeVisible();
}

test('every tool fits the rail at 1366x768, two tiles to a row', async ({ page }) => {
  await page.goto('./');
  await expect(page.locator('#stage canvas.lower-canvas')).toBeVisible();

  // 22 tools: the 21 of the shell wave plus 🎨 Panel colour (panels piece).
  await expect(page.locator('#tools button[data-tool]')).toHaveCount(22);
  // Nothing is left below the rail, and the "there is more" arrow stays away.
  const rail = await page.locator('#tools').evaluate((nav) => ({
    overflow: nav.scrollHeight - nav.clientHeight,
    bottom: nav.getBoundingClientRect().bottom,
    lastBottom: [...nav.querySelectorAll('button[data-tool]')].at(-1).getBoundingClientRect().bottom,
  }));
  expect(rail.overflow).toBeLessThanOrEqual(1);
  expect(rail.lastBottom).toBeLessThanOrEqual(rail.bottom);
  await expect(page.locator('#tools-more')).toBeHidden();

  // Two columns: the first two tiles share a row, the third starts the next.
  const cols = await page.locator('#tools button[data-tool]').evaluateAll((buttons) => buttons.slice(0, 3).map((b) => {
    const r = b.getBoundingClientRect();
    return { x: Math.round(r.x), y: Math.round(r.y) };
  }));
  expect(cols[0].y).toBe(cols[1].y);
  expect(cols[1].x).toBeGreaterThan(cols[0].x);
  expect(cols[2].y).toBeGreaterThan(cols[0].y);
  expect(cols[2].x).toBe(cols[0].x);

  // The icon sits above the words, and the button still reads "✨ Make with ChatGPT".
  const chatgpt = page.locator('#tools button[data-tool="ai-picture"]');
  await expect(chatgpt).toHaveText('✨ Make with ChatGPT');
  const stack = await chatgpt.evaluate((b) => ({
    icon: b.querySelector('.tool-icon').getBoundingClientRect(),
    label: b.querySelector('.tool-label').getBoundingClientRect(),
  }));
  expect(stack.label.top).toBeGreaterThanOrEqual(stack.icon.bottom - 1);
});

test('an empty page shows the three next steps, and they open their tools', async ({ page }) => {
  await page.goto('./');
  await expect(page.locator('#stage canvas.lower-canvas')).toBeVisible();
  // The sample comic has things on it, so the buttons are away.
  await expect(page.locator('[data-shell-empty]')).toBeHidden();

  await page.locator('.page-add').click();
  // The three buttons live in [data-shell-empty] inside the overlay box.
  const empty = page.locator('[data-shell-empty]');
  await expect(empty).toBeVisible();
  await expect(empty.getByRole('button', { name: '🔲 Pick panels' })).toBeVisible();
  await expect(empty.getByRole('button', { name: '🧍 Add a character' })).toBeVisible();
  await expect(empty.getByRole('button', { name: '💬 Add a bubble' })).toBeVisible();

  // A click on the page itself goes through the overlay: away from the buttons
  // nothing is swallowed, and the buttons stay put.
  const box = await page.locator('#stage canvas.upper-canvas').boundingBox();
  await page.mouse.click(box.x + 40, box.y + 40);
  await expect(empty).toBeVisible();

  // Picking a bubble from the overlay is the same as clicking the rail: a
  // bubble lands and the buttons go away.
  await empty.getByRole('button', { name: '💬 Add a bubble' }).click();
  await expect(page.locator('#edit-words')).toBeVisible();
  await expect(empty).toBeHidden();
});

test('the buttons wait while the pen is down and while a dialog is open', async ({ page }) => {
  await page.goto('./');
  await expect(page.locator('#stage canvas.lower-canvas')).toBeVisible();
  await page.locator('.page-add').click();
  const empty = page.locator('[data-shell-empty]');
  await expect(empty).toBeVisible();

  await page.locator('#tools button[data-tool="draw"]').click();
  await expect(empty).toBeHidden();
  // The rail keeps room for the bar above it, so its tiles keep their full
  // height and it scrolls (the arrow shows) instead of squashing its labels.
  const squashed = await page.locator('#tools button[data-tool]').evaluateAll((buttons) => buttons
    .filter((b) => b.querySelector('.tool-label').getBoundingClientRect().bottom
      > b.getBoundingClientRect().bottom + 1)
    .map((b) => b.dataset.tool));
  expect(squashed).toEqual([]);
  await expect(page.locator('#tools-more')).toBeVisible();
  await page.getByRole('button', { name: /Done/ }).click();
  await expect(empty).toBeVisible();
  // Back to a rail that fits: every tile inside it, no arrow.
  await expect(page.locator('#tools-more')).toBeHidden();

  await page.locator('#my-comics').click();
  await expect(page.locator('#comics-dialog')).toBeVisible();
  await expect(empty).toBeHidden();
  await page.locator('#comics-dialog').getByRole('button', { name: 'Close' }).click();
  await expect(empty).toBeVisible();
});

test('the sample note lets clicks through to the page, except its ✖', async ({ page }) => {
  await page.goto('./');
  await expect(page.locator('#stage canvas.lower-canvas')).toBeVisible();
  const note = page.locator('[data-shell-note]');
  await expect(note).toBeVisible();
  // Its words cover the page's top-left corner: a tap there must reach the
  // page, or a child's own drawing under the note could not be touched.
  const words = await note.locator('p').boundingBox();
  const under = await page.evaluate(([x, y]) => {
    const el = document.elementFromPoint(x, y);
    return el ? el.classList.contains('shell-note') || el.closest('[data-shell-note]') !== null : true;
  }, [words.x + 6, words.y + 6]);
  expect(under).toBe(false);
  // The ✖ still takes its own click.
  const close = await note.getByRole('button', { name: 'Hide this note' }).boundingBox();
  const onClose = await page.evaluate(([x, y]) => {
    const el = document.elementFromPoint(x, y);
    return Boolean(el && el.closest('[data-shell-note-close]'));
  }, [close.x + close.width / 2, close.y + close.height / 2]);
  expect(onClose).toBe(true);
});

test('the sample note is shown once and put away for good', async ({ page }) => {
  await page.goto('./');
  await expect(page.locator('#stage canvas.lower-canvas')).toBeVisible();
  const note = page.locator('[data-shell-note]');
  await expect(note).toBeVisible();
  await expect(note).toContainText('This is a sample comic. Change anything, or start your own.');

  await note.getByRole('button', { name: 'Hide this note' }).click();
  await expect(note).toBeHidden();
  expect(await page.evaluate(() => localStorage.getItem('comic-studio.sample-note-seen'))).toBe('1');

  // A reload remembers the answer (the comic it re-opens may be the saved one).
  await page.reload();
  await expect(page.locator('#stage canvas.lower-canvas')).toBeVisible();
  if (await page.locator('#recover-dialog').isVisible()) {
    await page.locator('#recover-dialog').getByRole('button', { name: 'Yes, open it' }).click();
  }
  await expect(page.locator('[data-shell-note]')).toBeHidden();
});

test('arrow keys move by one page unit, Shift by ten, and one undo takes the step back', async ({ page }) => {
  await page.goto('./');
  await expect(page.locator('#stage canvas.lower-canvas')).toBeVisible();
  await addBubble(page);

  const pageIndex = 1; // ➕ Page inserts the new page after the first one
  const x0 = lastOfType(await comicDoc(page), 'bubble', pageIndex).x;
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  await expect(page.locator('#undo')).toHaveAttribute('title', 'Undo nudge');
  expect(lastOfType(await comicDoc(page), 'bubble', pageIndex).x).toBe(x0 + 3);
  // Presses within the merge window are one gesture: one undo takes all three back.
  await page.keyboard.press('Control+z');
  expect(lastOfType(await comicDoc(page), 'bubble', pageIndex).x).toBe(x0);

  await page.keyboard.press('Shift+ArrowRight');
  expect(lastOfType(await comicDoc(page), 'bubble', pageIndex).x).toBe(x0 + 10);
  await page.keyboard.press('ArrowDown');
  const moved = lastOfType(await comicDoc(page), 'bubble', pageIndex);
  expect(moved.x).toBe(x0 + 10);
  await expect(page.locator('#undo')).toHaveAttribute('title', 'Undo nudge');

  // The stage must not scroll while an arrow key nudges.
  expect(await page.locator('#stage').evaluate((el) => el.scrollTop)).toBe(0);
});

test('an arrow key leaves a locked object, and any object, alone mid-dialog', async ({ page }) => {
  await page.goto('./');
  await expect(page.locator('#stage canvas.lower-canvas')).toBeVisible();
  await addBubble(page);

  await page.locator('.objects-bar').getByRole('button', { name: '🔒 Lock' }).click();
  const before = await page.locator('#undo').getAttribute('title');
  await page.keyboard.press('ArrowRight');
  await expect(page.locator('#undo')).toHaveAttribute('title', before);
  await expect(page.locator('#undo')).not.toHaveAttribute('title', 'Undo nudge');

  // Keys belong to an open dialog.
  await page.locator('#my-comics').click();
  await expect(page.locator('#comics-dialog')).toBeVisible();
  await page.keyboard.press('ArrowRight');
  await page.locator('#comics-dialog').getByRole('button', { name: 'Close' }).click();
  await expect(page.locator('#undo')).not.toHaveAttribute('title', 'Undo nudge');
});

test('a normal message hides after a while; a sticky one waits for the ✖', async ({ page }) => {
  await page.goto('./');
  await expect(page.locator('#stage canvas.lower-canvas')).toBeVisible();
  const status = page.locator('#status');
  const closer = status.getByRole('button', { name: 'Hide this message' });

  await page.evaluate(() => document.dispatchEvent(new CustomEvent('app-message', {
    detail: 'New comic started. Add more pages at the bottom.',
  })));
  await expect(status).toHaveText('New comic started. Add more pages at the bottom.');
  await expect(closer).toBeHidden();

  // A click on the page must not eat the message.
  const box = await page.locator('#stage canvas.upper-canvas').boundingBox();
  await page.mouse.click(box.x + 20, box.y + 20);
  await expect(status).toBeVisible();
  await page.waitForTimeout(6400);
  await expect(status).toBeHidden();

  await page.evaluate(() => document.dispatchEvent(new CustomEvent('app-message', {
    detail: { message: 'Your comic could not be saved in this browser.', sticky: true },
  })));
  await expect(status).toHaveText('Your comic could not be saved in this browser.');
  await expect(closer).toBeVisible();
  await page.waitForTimeout(6400);
  await expect(status).toBeVisible();
  await closer.click();
  await expect(status).toBeHidden();
});

test('a sticky message is not pushed away by a routine line', async ({ page }) => {
  await page.goto('./');
  await expect(page.locator('#stage canvas.lower-canvas')).toBeVisible();
  const status = page.locator('#status');
  const closer = status.getByRole('button', { name: 'Hide this message' });

  await page.evaluate(() => document.dispatchEvent(new CustomEvent('app-message', {
    detail: { message: 'Your comic could not be saved in this browser.', sticky: true },
  })));
  await expect(status).toHaveText('Your comic could not be saved in this browser.');

  // A routine line must not replace the error, or the error goes unseen.
  await page.evaluate(() => document.dispatchEvent(new CustomEvent('app-message', {
    detail: 'New comic started. Add more pages at the bottom.',
  })));
  await expect(status).toHaveText('Your comic could not be saved in this browser.');
  // Another sticky message does replace it.
  await page.evaluate(() => document.dispatchEvent(new CustomEvent('app-message', {
    detail: { message: 'Some tools could not start: Flipbook.', sticky: true },
  })));
  await expect(status).toHaveText('Some tools could not start: Flipbook.');
  // And it still waits after the six seconds a normal line would take.
  await page.waitForTimeout(6400);
  await expect(status).toBeVisible();

  // ✖ takes it away, and a routine line shows again afterwards.
  await closer.click();
  await expect(status).toBeHidden();
  await page.evaluate(() => document.dispatchEvent(new CustomEvent('app-message', { detail: 'Saved!' })));
  await expect(status).toHaveText('Saved!');
});

test('a chosen expression button looks chosen, and a package keeps its own press look', async ({ page }) => {
  await page.goto('./');
  await expect(page.locator('#stage canvas.lower-canvas')).toBeVisible();
  // A character with expressions on the page: the ready-made blocky JJ.
  await addReadyMade(page, 'JJ');

  const sad = page.getByRole('button', { name: '😢 Sad' });
  await expect(sad).toBeVisible();
  await sad.click();
  await expect(sad).toHaveAttribute('aria-pressed', 'true');

  // Happy and Sad must not look the same: the chosen one takes the selected
  // background and dark words.
  const look = await page.evaluate(() => {
    const of = (name) => {
      const button = [...document.querySelectorAll('.characters-pop button')]
        .find((b) => b.textContent.trim() === name);
      const style = getComputedStyle(button);
      return { background: style.backgroundColor, colour: style.color };
    };
    return { happy: of('😀 Happy'), sad: of('😢 Sad') };
  });
  expect(look.sad.background).not.toBe(look.happy.background);
  expect(look.sad.background).toBe('rgb(255, 233, 168)');
  expect(look.sad.colour).toBe('rgb(29, 29, 29)');

  // A package with its own pressed look keeps it: the shape cards stay pale
  // blue, not the app's yellow.
  await page.keyboard.press('Escape');
  await page.locator('#tools button[data-tool="change-shape"]').click();
  const cards = page.locator('.shape-card');
  await expect(cards.first()).toBeVisible();
  await cards.nth(1).click();
  await expect(cards.nth(1)).toHaveAttribute('aria-pressed', 'true');
  const cardBackground = await cards.nth(1).evaluate((card) => getComputedStyle(card).backgroundColor);
  expect(cardBackground).toBe('rgb(234, 241, 255)');

  // The caption style buttons keep theirs too: the pale panel and its own line.
  await page.keyboard.press('Escape');
  await page.locator('#tools button[data-tool="caption"]').click();
  const style = page.locator('.captions-style');
  await expect(style).toBeVisible();
  const styleButton = style.locator('.captions-style-btn[aria-pressed="true"]').first();
  await expect(styleButton).toBeVisible();
  const styleLook = await styleButton.evaluate((b) => {
    const computed = getComputedStyle(b);
    return { background: computed.backgroundColor, shadow: computed.boxShadow };
  });
  expect(styleLook.background).toBe('rgb(255, 233, 168)');
  expect(styleLook.shadow).toContain('inset');
});

test('starting another tool puts the Panel colour popover away', async ({ page }) => {
  await page.goto('./');
  await expect(page.locator('#stage canvas.lower-canvas')).toBeVisible();
  const popover = page.locator('.panels-colour-popover');

  await page.locator('#tools button[data-tool="panel-colour"]').click();
  await expect(popover).toBeVisible();
  await page.locator('#tools button[data-tool="draw"]').click();
  await expect(popover).toHaveCount(0);
  await expect(page.getByRole('button', { name: /Done/ })).toBeVisible();
  await page.getByRole('button', { name: /Done/ }).click();

  // And a popover does not stay behind for the next one either.
  await page.locator('#tools button[data-tool="panel-colour"]').click();
  await expect(popover).toBeVisible();
  await page.locator('#tools button[data-tool="layout"]').click();
  await expect(popover).toHaveCount(0);
  await expect(page.locator('.panels-popover')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('.panels-popover')).toHaveCount(0);
});

test('an arrow key under an open popover moves nothing', async ({ page }) => {
  await page.goto('./');
  await expect(page.locator('#stage canvas.lower-canvas')).toBeVisible();
  await addBubble(page);
  const x0 = lastOfType(await comicDoc(page), 'bubble', 1).x;

  // The Panel colour popover is open: the keys belong to it.
  await page.locator('#tools button[data-tool="panel-colour"]').click();
  await expect(page.locator('.panels-colour-popover')).toBeVisible();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Shift+ArrowDown');
  expect(lastOfType(await comicDoc(page), 'bubble', 1).x).toBe(x0);
  await expect(page.locator('#undo')).not.toHaveAttribute('title', 'Undo nudge');
});

test('a locked object leaves the arrow keys to the stage', async ({ page }) => {
  await page.goto('./');
  await expect(page.locator('#stage canvas.lower-canvas')).toBeVisible();
  await addBubble(page);
  await page.locator('.objects-bar').getByRole('button', { name: '🔒 Lock' }).click();

  // Zoom in so the stage has room to scroll, then point the keys at the page.
  for (let i = 0; i < 3; i++) await page.locator('#zoom-in').click();
  const canvas = await page.locator('#stage canvas.upper-canvas').boundingBox();
  await page.mouse.click(canvas.x + canvas.width / 2, canvas.y + canvas.height / 2);
  await page.locator('#stage').evaluate((el) => { el.scrollTop = 0; });

  await page.keyboard.press('ArrowDown');
  await expect.poll(() => page.locator('#stage').evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
  await expect(page.locator('#undo')).not.toHaveAttribute('title', 'Undo nudge');
});

test('two objects nudge together and one undo takes the whole gesture back', async ({ page }) => {
  await page.goto('./');
  await expect(page.locator('#stage canvas.lower-canvas')).toBeVisible();
  await addBubble(page);
  // A second bubble on the same page.
  await page.keyboard.press('Escape');
  await page.locator('#tools button[data-tool="bubble"]').click();
  await expect(page.locator('#edit-words')).toBeVisible();
  await page.keyboard.press('Escape');
  await page.locator('#tools button[data-tool="arrange"]').click();

  const pageIndex = 1;
  const bubbleXs = (doc) => doc.pages[pageIndex].objects.filter((o) => o.type === 'bubble').map((o) => o.x);
  await expect.poll(async () => bubbleXs(await comicDoc(page)).length).toBe(2);
  const before = bubbleXs(await comicDoc(page));

  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  const moved = bubbleXs(await comicDoc(page));
  expect(moved).toEqual(before.map((x) => x + 2));
  // One Ctrl+Z, and both are back: the presses are one gesture, as with one object.
  await page.keyboard.press('Control+z');
  expect(bubbleXs(await comicDoc(page))).toEqual(before);
});

test('an object-bar button keeps the arrow keys, and every other shortcut still works', async ({ page }) => {
  await page.goto('./');
  await expect(page.locator('#stage canvas.lower-canvas')).toBeVisible();
  await addBubble(page);

  const pageIndex = 1;
  const x0 = lastOfType(await comicDoc(page), 'bubble', pageIndex).x;
  await page.keyboard.press('ArrowRight');
  expect(lastOfType(await comicDoc(page), 'bubble', pageIndex).x).toBe(x0 + 1);

  // The focus is on a button of the object bar, which is a toolbar: a child who
  // has just clicked Lock never left the page, so the shortcuts must still work.
  const lock = page.locator('.objects-bar').getByRole('button', { name: '🔒 Lock' });
  await lock.focus();
  await expect(lock).toBeFocused();

  // The arrow keys still belong to the bar: nothing nudges.
  await page.keyboard.press('ArrowRight');
  expect(lastOfType(await comicDoc(page), 'bubble', pageIndex).x).toBe(x0 + 1);
  await expect(page.locator('#undo')).toHaveAttribute('title', 'Undo nudge');

  // Ctrl+Z reaches the page again, and so does Ctrl+Y.
  await page.keyboard.press('Control+z');
  expect(lastOfType(await comicDoc(page), 'bubble', pageIndex).x).toBe(x0);
  await page.keyboard.press('Control+y');
  expect(lastOfType(await comicDoc(page), 'bubble', pageIndex).x).toBe(x0 + 1);
});

test('the first-step buttons move off the page once it has a panel colour', async ({ page }) => {
  await page.goto('./');
  await expect(page.locator('#stage canvas.lower-canvas')).toBeVisible();
  await page.locator('.page-add').click();
  const empty = page.locator('[data-shell-empty]');
  await expect(empty).toBeVisible();

  // Two panels, so the page holds a panel colour like a child's own page.
  await page.locator('#tools button[data-tool="layout"]').click();
  await page.locator('.panels-choice', { hasText: '2' }).first().click();
  await page.keyboard.press('Escape');

  // A truly blank page keeps the buttons in the middle.
  const centred = await empty.boundingBox();
  const stage = await page.locator('#stage').boundingBox();
  expect(Math.abs((centred.y + centred.height / 2) - (stage.y + stage.height / 2))).toBeLessThan(60);

  await page.locator('#tools button[data-tool="panel-colour"]').click();
  await page.locator('.panels-colour-popover').getByRole('button', { name: 'Red', exact: true }).click();
  await page.keyboard.press('Escape');
  await expect(empty).toBeVisible();

  // The buttons are docked at the bottom-left of the stage, clear of the page.
  const docked = await empty.locator('button').evaluateAll((buttons) => buttons
    .map((b) => b.getBoundingClientRect())
    .map((r) => ({ left: r.left, top: r.top, right: r.right, bottom: r.bottom })));
  const page0 = await page.locator('#stage canvas.upper-canvas').boundingBox();
  for (const box of docked) {
    const covers = box.left < page0.x + page0.width && page0.x < box.right
      && box.top < page0.y + page0.height && page0.y < box.bottom;
    expect(covers).toBe(false);
  }
});

test('a sticky message sits clear of the page at 1366x768, and its ✖ is 44 px', async ({ page }) => {
  await page.goto('./');
  await expect(page.locator('#stage canvas.lower-canvas')).toBeVisible();
  const status = page.locator('#status');
  const closer = status.getByRole('button', { name: 'Hide this message' });
  await page.evaluate(() => document.dispatchEvent(new CustomEvent('app-message', {
    detail: { message: 'Your comic could not be saved in this browser. Please use "Save file" now.', sticky: true },
  })));
  await expect(status).toBeVisible();

  // The message used to sit 8rem up the window, over the lower panel row.
  const box = await status.boundingBox();
  const canvas = await page.locator('#stage canvas.upper-canvas').boundingBox();
  const covers = box.x < canvas.x + canvas.width && canvas.x < box.x + box.width
    && box.y < canvas.y + canvas.height && canvas.y < box.y + box.height;
  expect(covers).toBe(false);
  // Down in the page-strip row, still on screen.
  expect(box.y + box.height).toBeLessThanOrEqual(768);
  expect(box.y).toBeGreaterThanOrEqual(canvas.y + canvas.height);
  // The ✖ is still a 44 px tap target.
  const close = await closer.boundingBox();
  expect(close.width).toBeGreaterThanOrEqual(44);
  expect(close.height).toBeGreaterThanOrEqual(44);
});

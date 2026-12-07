/**
 * Words and dialogs on a phone (piece "mob-words").
 *
 * The keyboard is the one thing a test cannot summon: a real phone slides its
 * own keyboard over the page, and a desktop Chromium never will. So the page is
 * loaded with a visual viewport that the test can shrink by 300 px, exactly as
 * iOS and Chrome on Android report it (the layout viewport stays whole, the
 * visual viewport gets shorter). Everything else is real: the built app, the
 * real words dialog, the real stylesheet, the real Save button.
 *
 * The questions asked are the ones the child would ask:
 *   - is the dialog still on the screen while the keys are up?
 *   - is Save still above the keys, and does pressing it work?
 *   - are the letters big enough that iOS does not zoom the page?
 */
/* global window, document, getComputedStyle */
import { test, expect } from '@playwright/test';

// Touch, so (pointer: coarse) is true in the emulated browser too.
// hasTouch makes (pointer: coarse) true, which is what the phone stylesheet
// asks for. "isMobile" is deliberately left off: it lets Chromium zoom a page
// that is too wide to fit, and this branch has no phone layout yet (another
// piece owns that), so the whole test would measure the zoom, not the dialog.
test.use({ hasTouch: true, deviceScaleFactor: 2 });

/** The sizes the piece's acceptance names. */
const SIZES = [
  { name: 'phone portrait', width: 390, height: 844 },
  { name: 'large phone portrait', width: 412, height: 915 },
  { name: 'phone landscape', width: 844, height: 390 },
];

/**
 * Give the page a visual viewport the test can shrink.
 *
 * The real one is read-only and matches the window; this one answers the same
 * questions and fires "resize" like a keyboard appearing. It has to be in place
 * before the app's own code runs, which is what addInitScript is for.
 */
async function shrinkableKeyboard(page) {
  await page.addInitScript(() => {
    /** @type {Set<(event: object) => void>} */
    const listeners = new Set();
    const fake = {
      get height() { return window.__keyboardHeight || window.innerHeight; },
      get width() { return window.innerWidth; },
      offsetTop: 0,
      offsetLeft: 0,
      pageTop: 0,
      pageLeft: 0,
      scale: 1,
      addEventListener(type, fn) { if (type === 'resize' || type === 'scroll') listeners.add(fn); },
      removeEventListener(type, fn) { listeners.delete(fn); },
    };
    Object.defineProperty(window, 'visualViewport', { configurable: true, get: () => fake });
    /**
     * Show a keyboard "kb" pixels tall, or put it away with 0.
     * @param {number} kb
     */
    window.__pressKeyboard = (kb) => {
      window.__keyboardHeight = kb > 0 ? window.innerHeight - kb : window.innerHeight;
      for (const fn of listeners) fn({ type: 'resize', target: fake });
    };
  });
}

/** Add a caption with the sample's "Meanwhile" style and open its words. */
async function openWords(page) {
  await page.locator('#tools button[data-tool="caption"]').click();
  await page.getByRole('button', { name: 'Meanwhile' }).click();
  // The phone shell (another piece) is what re-lays out the top bar; until it
  // lands, a 390 px window puts those buttons over each other, so the words
  // button is pressed the way the canvas does it - a click on the element
  // itself, without asking where its middle happens to be on screen.
  await page.locator('#edit-words').dispatchEvent('click');
  const dialog = page.locator('#words-dialog');
  await expect(dialog).toBeVisible();
  await expect(dialog.locator('textarea')).toHaveValue('Meanwhile...');
  return dialog;
}

/** The box of an element, as a plain object for arithmetic in the test. */
async function boxOf(locator) {
  const box = await locator.boundingBox();
  expect(box, 'the element must be on the page').not.toBeNull();
  return box;
}

for (const size of SIZES) {
  test(`the words editor and its Save button stay above a 300 px keyboard (${size.name})`, async ({ page }) => {
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.setViewportSize({ width: size.width, height: size.height });
    await shrinkableKeyboard(page);
    await page.goto('./');

    const dialog = await openWords(page);
    const save = dialog.getByRole('button', { name: 'Save' });

    // The letters are big enough that iOS will not zoom the page.
    const fontSize = await dialog.locator('textarea').evaluate((el) => Number.parseFloat(getComputedStyle(el).fontSize));
    expect(fontSize).toBeGreaterThanOrEqual(16);

    // Nothing happens to the page when no keyboard is up: the dialog is simply
    // on screen, Save reachable. (Sideways scroll is the phone shell's piece;
    // this branch still has the laptop's wide top bar at 390 px.)
    const quiet = await boxOf(dialog);
    expect(quiet.y).toBeGreaterThanOrEqual(0);
    expect(quiet.y + quiet.height).toBeLessThanOrEqual(size.height);

    // Now the keyboard arrives.
    await page.evaluate(() => window.__pressKeyboard(300));
    await expect(page.locator('html')).toHaveAttribute('data-keyboard', '1');

    const strip = size.height - 300;
    const fitted = await boxOf(dialog);
    const saveBox = await boxOf(save);

    // The whole dialog, and Save at its bottom edge, are inside the strip the
    // child can actually see.
    expect(fitted.y).toBeGreaterThanOrEqual(0);
    expect(fitted.y + fitted.height).toBeLessThanOrEqual(strip + 1);
    expect(saveBox.y + saveBox.height).toBeLessThanOrEqual(strip + 1);
    await expect(save).toBeInViewport();

    // Save still works with the keys up: the words change and one Undo covers it.
    await dialog.locator('textarea').fill('My rocket is ready');
    await save.click();
    await expect(dialog).toBeHidden();
    await expect(page.locator('#undo')).toHaveAttribute('title', 'Undo edit words');
    await expect(page.locator('#undo')).toBeEnabled();
    // The dialog left no fitted styles behind for its next opening.
    expect(await dialog.evaluate((el) => el.style.maxHeight)).toBe('');

    expect(errors, errors.join(' | ')).toEqual([]);
  });
}

test.describe('a mouse laptop', () => {
  // No touch and a 1366x768 window: the machine the app was built for. Nothing
  // in this piece may reach it - no inline styles, no marks on the page, and
  // the dialog keeps its own padding and scrolling.
  test.use({ hasTouch: false, viewport: { width: 1366, height: 768 } });

  test('keeps its words dialog exactly as it was', async ({ page }) => {
    await page.goto('./');
    await page.locator('#tools button[data-tool="caption"]').click();
    await page.getByRole('button', { name: 'Meanwhile' }).click();
    await page.locator('#edit-words').click();
    const dialog = page.locator('#words-dialog');
    await expect(dialog).toBeVisible();

    expect(await page.evaluate(() => document.documentElement.getAttribute('style'))).toBeNull();
    expect(await page.evaluate(() => document.documentElement.getAttribute('data-keyboard'))).toBeNull();
    expect(await dialog.evaluate((el) => el.getAttribute('style'))).toBeNull();

    const look = await dialog.evaluate((el) => {
      const cs = getComputedStyle(el);
      return { padding: cs.padding, textarea: getComputedStyle(el.querySelector('textarea')).fontSize };
    });
    // app.css's own look: 1rem of padding. The phone stylesheet would have
    // made it 12px, so this is proof that none of its rules are in play.
    expect(look.padding).toBe('16px');
    expect(Number.parseFloat(look.textarea)).toBeGreaterThanOrEqual(16);

    await dialog.getByRole('button', { name: 'Cancel' }).click();
    await expect(dialog).toBeHidden();
    expect(await dialog.evaluate((el) => el.getAttribute('style'))).toBeNull();
  });
});

test('a dialog with more words than room scrolls, and Save stays in the strip (390x844)', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await shrinkableKeyboard(page);
  await page.goto('./');
  await expect(page.locator('#edit-words')).toBeHidden();

  // Open the words dialog directly, with far more words than the strip holds:
  // the dialog scrolls inside itself instead of growing behind the keyboard.
  await page.evaluate(() => {
    const dialog = document.getElementById('words-dialog');
    dialog.querySelector('textarea').value = Array.from({ length: 60 }, (_, i) => `Line ${i + 1}`).join('\n');
    dialog.showModal();
  });
  const dialog = page.locator('#words-dialog');
  await expect(dialog).toBeVisible();

  await page.evaluate(() => window.__pressKeyboard(300));
  await expect(page.locator('html')).toHaveAttribute('data-keyboard', '1');

  const strip = 844 - 300;
  const fitted = await boxOf(dialog);
  expect(fitted.y).toBeGreaterThanOrEqual(0);
  expect(fitted.y + fitted.height).toBeLessThanOrEqual(strip + 1);

  const save = dialog.getByRole('button', { name: 'Save' });
  const saveBox = await boxOf(save);
  expect(saveBox.y + saveBox.height).toBeLessThanOrEqual(strip + 1);
  // The words scroll inside the box rather than the box growing behind the keys.
  const scrolls = await dialog.locator('textarea').evaluate((el) => el.scrollHeight > el.clientHeight + 1);
  expect(scrolls).toBe(true);
  await expect(save).toBeInViewport();
});

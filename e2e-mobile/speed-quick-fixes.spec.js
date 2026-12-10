/* global document, DataTransfer, ClipboardEvent */
/**
 * The quick fixes inside 🧺 My stuff, in a browser: a name is already there, a
 * saved character offers to be kept for other comics, and a picture on the page
 * can become a character where it stands.
 *
 * Everything is read off the app itself — the dialog, the status line and the
 * undo titles — rather than out of the store, so the spec says what a child
 * sees. Laptop window (1366x768) only: the phone projects already carry their
 * own My stuff specs.
 */
import { test, expect } from '@playwright/test';

/**
 * Draw a stick figure in the page and hand it to the app as a paste, exactly as
 * Ctrl+V of a picture does. The picture is drawn inside the page: the app's own
 * rules block fetching anything, a data URL included.
 * @param {import('@playwright/test').Page} page
 */
async function pasteStick(page) {
  await page.evaluate(async () => {
    const c = document.createElement('canvas');
    c.width = 400;
    c.height = 400;
    const g = c.getContext('2d');
    g.fillStyle = '#ffffff';
    g.fillRect(0, 0, c.width, c.height);
    g.fillStyle = '#222222';
    g.fillRect(160, 40, 80, 80);
    g.fillRect(180, 130, 40, 150);
    g.fillRect(140, 150, 120, 30);
    g.fillRect(150, 280, 30, 90);
    g.fillRect(220, 280, 30, 90);
    const blob = await new Promise((resolve) => c.toBlob(resolve, 'image/png'));
    const dt = new DataTransfer();
    dt.items.add(new File([blob], 'figure.png', { type: 'image/png' }));
    const dialog = document.querySelector('dialog.mychars-dialog');
    (dialog || document.body).dispatchEvent(new ClipboardEvent('paste', {
      clipboardData: dt, bubbles: true, cancelable: true,
    }));
  });
}

/** The app open and drawn. */
async function ready(page) {
  await page.goto('./');
  await expect(page.locator('#stage canvas.lower-canvas')).toBeVisible({ timeout: 20000 });
  await page.waitForTimeout(400);
}

/** Tap a tool the way a child does: the Add grid on a phone, the rail on a laptop. */
async function openTool(page, tool) {
  const add = page.locator('#mob-add');
  if (await add.isVisible()) {
    await add.click();
    await expect(page.locator('#add-sheet')).toBeVisible();
  }
  await page.locator(`#tools button[data-tool="${tool}"]`).click();
  await page.waitForTimeout(350);
}

test('a character saved with the name already there, then kept for other comics', async ({ page }) => {
  // A laptop-only feature: the phone projects carry their own My stuff specs,
  // and the pose bar the saved line lives in is a laptop bar.
  test.skip(test.info().project.name !== 'chromium-laptop-1366x768', 'the saved line sits in the laptop pose bar');
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error' && !/interactive-widget/.test(m.text())) errors.push(m.text()); });
  page.setViewportSize({ width: 1366, height: 768 });
  await ready(page);
  // A page of its own, so the sample comic's pictures do not stand in the way.
  await page.locator('.page-add').click();

  await openTool(page, 'mychars');
  const dialog = page.getByRole('dialog', { name: 'My stuff' });
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: '➕ New character from a picture' }).click();

  await pasteStick(page);
  const save = dialog.getByRole('button', { name: '✅ Save character' });
  await expect(save).toBeEnabled({ timeout: 30000 });

  // The name is already filled in: the child can press Save without typing.
  const name = dialog.getByLabel('Name', { exact: true });
  await expect(name).toHaveValue('Hero');

  await save.click();
  await expect(dialog).toHaveCount(0);

  // One line, and the one thing left to do — inside the character's own pose
  // bar, not a third bar of its own in the same spot.
  const bar = page.getByRole('toolbar', { name: 'Hero poses' });
  await expect(bar).toBeVisible();
  await expect(bar).toContainText('✅ Saved in this comic.');
  await expect(bar.getByRole('button', { name: '🎭 Keep for other comics' })).toBeVisible();
  await expect(page.locator('.mychars-bar')).toHaveCount(1);

  // The character is in the comic, as a picture character: the pose bar only
  // ever appears for one, and it is named for the character it is showing.
  await expect(page.locator('#undo')).toHaveAttribute('title', 'Undo add Hero');

  // 🎭 Keep for other comics keeps it in My cast.
  await bar.getByRole('button', { name: '🎭 Keep for other comics' }).click();
  await expect(bar).toContainText('Hero is in My cast.', { timeout: 20000 });
  await expect(bar.getByRole('button', { name: '🎭 Keep for other comics' })).toBeHidden();

  // The saved line is about this page of this comic: a page of its own drops
  // it, so Keep can never go looking in the wrong comic.
  await page.locator('.page-add').click();
  await expect(page.getByText('✅ Saved in this comic.')).toHaveCount(0);

  expect(errors).toEqual([]);
});

test('a picture on the page is made into a character where it stands, in one undo step', async ({ page }) => {
  // Made with the mouse in the laptop layout, as the saved line above is.
  test.skip(test.info().project.name !== 'chromium-laptop-1366x768', 'the pose bar the spec reads is the laptop one');
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error' && !/interactive-widget/.test(m.text())) errors.push(m.text()); });
  page.setViewportSize({ width: 1366, height: 768 });
  await ready(page);
  await page.locator('.page-add').click();

  // A picture on the page the way My stuff puts one there: kept from the
  // Objects tab, then ➕ Put on page. A kept picture is selected when it lands.
  await openTool(page, 'mychars');
  let dialog = page.getByRole('dialog', { name: 'My stuff' });
  await expect(dialog).toBeVisible();
  await dialog.getByRole('tab', { name: '📦 Objects' }).click();
  await dialog.getByRole('button', { name: '➕ New object from a picture' }).click();
  await pasteStick(page);
  const keep = dialog.getByRole('button', { name: '✔️ Keep it' });
  await expect(keep).toBeEnabled({ timeout: 30000 });
  await keep.click();
  await expect(dialog.locator('#mychars-panel .mychars-card')).toHaveCount(1, { timeout: 30000 });
  await dialog.getByRole('button', { name: '➕ Put on page' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.locator('#undo')).toHaveAttribute('title', 'Undo put picture');

  // My stuff, on the tab where a selected picture offers the two things it can do.
  await openTool(page, 'mychars');
  dialog = page.getByRole('dialog', { name: 'My stuff' });
  await expect(dialog).toBeVisible();
  await dialog.getByRole('tab', { name: '📦 Objects' }).click();
  const make = dialog.getByRole('button', { name: '🧑 Make it a character' });
  await expect(make).toBeVisible();
  await expect(dialog.getByRole('button', { name: '📌 Keep the selected picture' })).toBeVisible();
  await make.click();
  await expect(dialog).toHaveCount(0);

  // One undo step, and it says what it was. The picture is a picture
  // character now: the pose bar appears for it, with its own name on it.
  await expect(page.locator('#undo')).toHaveAttribute('title', 'Undo make character');
  await expect(page.getByRole('toolbar', { name: 'Hero poses' })).toBeVisible();

  // And one Undo brings the picture back as it was.
  await page.locator('#undo').click();
  await expect(page.locator('#undo')).toHaveAttribute('title', 'Undo put picture');
  await expect(page.getByRole('toolbar', { name: 'Hero poses' })).toHaveCount(0);

  expect(errors).toEqual([]);
});

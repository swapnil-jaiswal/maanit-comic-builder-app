/* global getComputedStyle */
import { test, expect } from '@playwright/test';

// The laptop the app is built for: 1366 x 768, nothing else fits.
test.use({ viewport: { width: 1366, height: 768 } });

const VIEWPORT = { width: 1366, height: 768 };

async function openTool(page) {
  await page.goto('./');
  await page.locator('#tools button[data-tool="ai-picture"]').click();
  await expect(page.locator('dialog.aipic-dialog')).toBeVisible();
}

/** A control the child must press is fully inside the window, no scrolling. */
async function expectOnScreen(locator, label) {
  await expect(locator, label).toBeVisible();
  const box = await locator.boundingBox();
  expect(box, label).toBeTruthy();
  expect(Math.round(box.y), `${label} top`).toBeGreaterThanOrEqual(0);
  expect(Math.round(box.y + box.height), `${label} bottom`).toBeLessThanOrEqual(VIEWPORT.height);
}

test('every step keeps its buttons in a pinned footer, on screen at 1366x768', async ({ page }) => {
  await openTool(page);
  const dialog = page.locator('dialog.aipic-dialog');
  const foot = dialog.locator('.aipic-foot');

  // Step 1, the picker.
  await expect(foot).toBeVisible();
  await expectOnScreen(foot.getByRole('button', { name: '💡 Ideas' }), 'Ideas');
  await expectOnScreen(foot.getByRole('button', { name: /My past requests/ }), 'My past requests');

  // Step 2, the request: the tall one that used to hide its own buttons.
  await dialog.getByRole('button', { name: 'A scene' }).click();
  await dialog.getByRole('button', { name: '🏞️ A place' }).click();
  await expectOnScreen(foot.getByRole('link', { name: /Copy and open ChatGPT/ }), 'Copy and open ChatGPT');
  await expectOnScreen(foot.getByRole('button', { name: /⬅️ Back/ }), 'Back');
  // One action row, and it is not in the scrolling body.
  await expect(foot.locator('.aipic-actions')).toHaveCount(1);
  await expect(dialog.locator('.aipic-body .aipic-actions')).toHaveCount(0);

  // Step 3, the past requests.
  await foot.getByRole('button', { name: /My past requests/ }).click();
  await expect(foot.getByRole('button', { name: /⬅️ Back/ })).toBeVisible();
  await expectOnScreen(foot.getByRole('button', { name: /⬅️ Back/ }), 'Back on the request list');
});

test('only the body scrolls, and the body says when there is more below', async ({ page }) => {
  await openTool(page);
  const dialog = page.locator('dialog.aipic-dialog');
  await dialog.getByRole('button', { name: 'A scene' }).click();
  await dialog.getByRole('button', { name: '🏞️ A place' }).click();
  const body = dialog.locator('.aipic-body');
  const foot = dialog.locator('.aipic-foot');

  // The questions are taller than the space left for them, so the body scrolls.
  const sizes = await body.evaluate((b) => ({ scroll: b.scrollHeight, client: b.clientHeight }));
  expect(sizes.scroll, 'the request form is taller than its box').toBeGreaterThan(sizes.client);
  expect(await body.evaluate((b) => getComputedStyle(b).overflowY)).toBe('auto');

  // ...and it shows that: a real scrollbar, or a fade at the bottom.
  const hint = await body.evaluate((b) => {
    const bar = b.offsetWidth - b.clientWidth;
    const wrap = b.closest('.aipic-bodywrap');
    const fade = wrap ? Number(getComputedStyle(wrap, '::after').opacity) : 0;
    return { bar, fade };
  });
  expect(hint.bar >= 8 || hint.fade > 0.1, JSON.stringify(hint)).toBe(true);

  // The footer does not move while the body scrolls under it.
  const before = await foot.boundingBox();
  await body.evaluate((b) => { b.scrollTop = b.scrollHeight; });
  await page.waitForTimeout(150);
  const after = await foot.boundingBox();
  expect(Math.round(after.y)).toBe(Math.round(before.y));
  expect(await body.evaluate((b) => b.scrollTop)).toBeGreaterThan(0);

  // The words box is one of the things that scrolls, the buttons are not.
  const words = page.getByRole('textbox', { name: 'The words to give ChatGPT' });
  const wordsBox = await words.boundingBox();
  expect(Math.round(wordsBox.y + wordsBox.height), 'the words may end up under the fold').toBeGreaterThan(0);
});

test('Enter in a field still only types, and the footer comes last for Tab', async ({ page }) => {
  await openTool(page);
  const dialog = page.locator('dialog.aipic-dialog');
  await dialog.getByRole('button', { name: 'A scene' }).click();
  await dialog.getByRole('button', { name: '🏞️ A place' }).click();
  const what = dialog.getByPlaceholder(/castle on a hill/);
  await what.fill('a blue rocket');
  await what.press('Enter');
  // No form around the fields: Enter must not close the dialog or jump a step.
  await expect(dialog).toBeVisible();
  await expect(page.getByRole('textbox', { name: 'The words to give ChatGPT' })).toHaveValue(/a blue rocket/);
  await expect(what).toBeFocused();

  // Keyboard order stays: everything in the body first, the footer buttons last.
  const order = await dialog.evaluate((d) => {
    const pick = [...d.querySelectorAll('button, a[href], input, select, textarea')]
      .filter((node) => node.offsetParent !== null);
    const lastBody = Math.max(...pick.map((node, i) => (node.closest('.aipic-body') ? i : -1)));
    const firstFoot = Math.min(...pick.map((node, i) => (node.closest('.aipic-foot') ? i : Infinity)));
    return { lastBody, firstFoot };
  });
  expect(order.firstFoot).toBeGreaterThan(order.lastBody);
});

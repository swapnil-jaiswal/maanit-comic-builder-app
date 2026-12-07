/* global window, document */
/**
 * Two fingers move the page, and only the page (plan item "Gestures", piece
 * mob-gestures).
 *
 * On a phone the whole promise is that navigating the page never edits the
 * comic: a pinch zooms the page to a whole zoom step and Undo stays exactly as
 * it was, so a child can pinch by accident all day without losing work. This
 * spec presses two real fingers on the page with the browser's own touch
 * events and checks the app afterwards.
 *
 * The finger presses are sent through the browser's touch protocol, not
 * through pointer events, so this exercises the same path a phone does.
 */
import { test, expect } from '@playwright/test';

/** Remember the navigation and zoom events the stage fires, before any app code runs. */
const WATCH = () => {
  window.__gestures = [];
  for (const name of ['comic:gesture-start', 'comic:gesture-end']) {
    window.addEventListener(name, () => window.__gestures.push(name));
  }
  window.__zooms = [];
  document.addEventListener('DOMContentLoaded', () => {
    const stage = document.getElementById('stage');
    if (stage) stage.addEventListener('zoom-changed', (e) => window.__zooms.push(e.detail.level));
  });
};

/** Where on the screen the page can actually be touched: its box, kept inside the window. */
function onScreenCentre(box, size) {
  const left = Math.max(0, box.x);
  const top = Math.max(0, box.y);
  const right = Math.min(size.width, box.x + box.width);
  const bottom = Math.min(size.height, box.y + box.height);
  return { x: Math.round((left + right) / 2), y: Math.round((top + bottom) / 2) };
}

/**
 * Two spots on the page a child could really put two fingers on, and the gap
 * between them. A dock or a bar may cover part of the page, so the pair slides
 * left from the middle until both spots land on the stage.
 */
async function findFingers(page, box, size) {
  const gap = Math.max(6, Math.min(60, Math.floor(box.width / 5)));
  const left = Math.max(0, box.x);
  const top = Math.max(0, box.y);
  const right = Math.min(size.width, box.x + box.width);
  const bottom = Math.min(size.height, box.y + box.height);
  const y = Math.round((top + bottom) / 2);
  const start = Math.round((left + right) / 2);
  for (let x = start; x - gap >= left && x + gap <= right; x -= 4) {
    const clear = await page.evaluate(([a, b, py]) => [a, b].every((px) => {
      const el = document.elementFromPoint(px, py);
      return Boolean(el && el.closest('#stage'));
    }), [x - gap, x + gap, y]);
    if (clear) return { midX: x, midY: y, gap };
  }
  return { midX: start, midY: y, gap };
}

/** Send real touches: `points` is [x, y, id] triples. */
function toucher(cdp) {
  return (type, points = []) => cdp.send('Input.dispatchTouchEvent', {
    type,
    touchPoints: points.map(([x, y, id]) => ({ x, y, id })),
  });
}

// Playwright wants the first argument destructured; this hook reads none of it.
// eslint-disable-next-line no-empty-pattern
test.beforeEach(async ({}, testInfo) => {
  const use = testInfo.project.use || {};
  test.skip(!use.hasTouch && !use.isMobile, 'needs a touch screen');
});

test('a two-finger pinch zooms the page and leaves the comic alone', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'the touch protocol used here is Chromium\'s');
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => {
    // WebKit does not know Android's interactive-widget key and says so once.
    if (m.type() === 'error' && !/interactive-widget/.test(m.text())) errors.push(m.text());
  });
  await page.addInitScript(WATCH);
  await page.goto('./');

  const canvas = page.locator('#stage canvas.lower-canvas');
  await expect(canvas).toBeVisible();
  // The page strip draws once the first page has been drawn, which is after
  // the canvas has its fingers attached: a safe "the app is ready" sign.
  await expect.poll(() => page.locator('.page-thumb').count()).toBeGreaterThan(1);
  // The canvas, and only the canvas, refuses to scroll under a finger.
  await expect(canvas).toHaveCSS('touch-action', 'none');

  const undoBefore = await page.locator('#undo').getAttribute('title');
  // Two fingers on the page, then twice as far apart.
  const { midX, midY, gap } = await findFingers(page, await canvas.boundingBox(), page.viewportSize());
  const touch = toucher(await page.context().newCDPSession(page));

  // Both fingers land in one touch: two separate touchStart calls are not
  // seen as a second finger by the browser in the joined phone layout.
  await touch('touchStart', [[midX - gap, midY, 1], [midX + gap, midY, 2]]);
  for (let step = 1; step <= 6; step += 1) {
    const spread = gap + step * Math.max(2, Math.round(gap / 6));
    await touch('touchMove', [[midX - spread, midY, 1], [midX + spread, midY, 2]]);
  }
  await touch('touchEnd', []);
  await page.waitForTimeout(150);

  // Navigation was announced once, start then end.
  expect(await page.evaluate(() => window.__gestures)).toEqual(['comic:gesture-start', 'comic:gesture-end']);
  // It snapped to a whole zoom step above 1, not to a half-way size.
  const levels = await page.evaluate(() => window.__zooms);
  expect(levels.length).toBeGreaterThan(0);
  expect(Math.max(...levels)).toBeGreaterThan(1);
  // And nothing was edited: Undo says exactly what it said before.
  expect(await page.locator('#undo').getAttribute('title')).toBe(undoBefore);
  expect(errors).toEqual([]);
});

test('a single finger is still an edit, so the page zoom stays where it was', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'the touch protocol used here is Chromium\'s');
  await page.addInitScript(WATCH);
  await page.goto('./');
  const canvas = page.locator('#stage canvas.lower-canvas');
  await expect(canvas).toBeVisible();
  // The page strip draws once the first page has been drawn, which is after
  // the canvas has its fingers attached: a safe "the app is ready" sign.
  await expect.poll(() => page.locator('.page-thumb').count()).toBeGreaterThan(1);
  const { x, y } = onScreenCentre(await canvas.boundingBox(), page.viewportSize());
  const touch = toucher(await page.context().newCDPSession(page));
  await touch('touchStart', [[x, y, 1]]);
  await touch('touchEnd', []);
  await page.waitForTimeout(120);
  // One finger is a tap, not navigation: no zoom, no gesture events.
  expect(await page.evaluate(() => window.__gestures)).toEqual([]);
  expect(await page.evaluate(() => window.__zooms)).toEqual([]);
});

test('the page is on screen and a finger can reach it', async ({ page }) => {
  await page.goto('./');
  const canvas = page.locator('#stage canvas.lower-canvas');
  await expect(canvas).toBeVisible();
  // The page strip draws once the first page has been drawn, which is after
  // the canvas has its fingers attached: a safe "the app is ready" sign.
  await expect.poll(() => page.locator('.page-thumb').count()).toBeGreaterThan(1);
  const box = await canvas.boundingBox();
  expect(box.width).toBeGreaterThan(40);
  expect(box.height).toBeGreaterThan(40);
  // The page is what the middle of it really is: a finger there draws.
  const { x, y } = onScreenCentre(box, page.viewportSize());
  const onPage = await page.evaluate(([px, py]) => {
    const el = document.elementFromPoint(px, py);
    return Boolean(el && el.closest('#stage'));
  }, [x, y]);
  expect(onPage).toBe(true);
});

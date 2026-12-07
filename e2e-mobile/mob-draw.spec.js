/* global window, document */
/**
 * Drawing on a phone (plan piece "mob-draw").
 *
 * Three promises are checked on a real phone-shaped window: the draw bar is
 * never taller than 120 px and still holds every tool, a stroke the phone
 * throws away (a cancelled touch, or a second finger arriving to pinch) leaves
 * no line and no Undo step, and one finger's stroke is one saved path.
 *
 * The fingers go through Chromium's own touch protocol, exactly as in
 * e2e-mobile/mob-gestures.spec.js, so the app sees a finger and not a made-up
 * event: Fabric is driven by touch events on a phone, so a synthetic pointer
 * event would prove nothing. The stroke tests therefore run in Chromium only;
 * they belong to the cross-engine job, which runs Chromium at Pixel size.
 * Run by e2e-mobile's own config (piece "mob-gates").
 */
import { test, expect } from '@playwright/test';

const SIZES = [
  { name: 'phone portrait 390x844', width: 390, height: 844 },
  { name: 'phone portrait 412x915', width: 412, height: 915 },
  { name: 'phone landscape 844x390', width: 844, height: 390 },
];

/** The tallest the bar may be, in CSS px. */
const BAR_LIMIT = 120;

/**
 * Can this project's browser take a finger at all?
 *
 * Two separate facts are needed, and the app cannot supply either of them:
 *
 * - the CDP touch protocol used below is Chromium's, so WebKit and Firefox
 *   cannot be driven this way (they are checked by hand, and by the panels'
 *   specs, which use taps of their own);
 * - the browser process must have been LAUNCHED with touch support, which
 *   Playwright decides from the project's own `use.hasTouch`. A file's
 *   `test.use({ hasTouch: true })` only tells the page that a finger may
 *   arrive: on the 1366x768 laptop project the browser itself has no touch
 *   support, so Chromium silently drops every touch event handed to it - the
 *   cancelled-stroke test would then pass by never drawing anything at all,
 *   which is worse than not running.
 */
function fingerBrowser() {
  const project = test.info().project;
  return project.name.startsWith('chromium') && Boolean(project.use.hasTouch);
}
const WHY_NO_FINGER = 'a finger needs Chromium launched for touch, which only the phone projects are';


/** Open the app and wait for the page to be drawn. */
async function ready(page) {
  await page.goto('./');
  await expect(page.locator('#stage canvas.lower-canvas')).toBeVisible({ timeout: 20000 });
  await page.waitForTimeout(400);
}

/** Enter drawing mode through the bar's own Draw button. */
async function startDrawing(page) {
  await page.locator('#mobile-bar #mob-draw').click();
  await expect(page.locator('.draw-bar')).toBeVisible();
}

/** A finger sender: `touch(type, [x, y, id])` triples, through the browser. */
function toucher(cdp) {
  return (type, points = []) => cdp.send('Input.dispatchTouchEvent', {
    type,
    touchPoints: points.map(([x, y, id]) => ({ x, y, id })),
  });
}

/** The box of the page's touchable canvas. */
function stageBox(page) {
  return page.locator('#stage canvas.upper-canvas').boundingBox();
}

/**
 * Where a finger may land: a share of the canvas, rounded to whole pixels.
 * A bar or a dock may cover the very bottom, so the shares stay above it.
 */
async function spot(page, share) {
  const box = await stageBox(page);
  return [
    Math.round(box.x + box.width * share[0]),
    Math.round(box.y + box.height * share[1]),
  ];
}

/** One finger: down at `from`, `steps` moves towards `to`, then up or cancelled. */
async function finger(page, { from, to, steps = 12, end = 'up' }) {
  const cdp = await page.context().newCDPSession(page);
  const touch = toucher(cdp);
  const [x0, y0] = await spot(page, from);
  const [x1, y1] = await spot(page, to);
  await touch('touchStart', [[x0, y0, 1]]);
  for (let i = 1; i <= steps; i += 1) {
    await touch('touchMove', [[Math.round(x0 + ((x1 - x0) * i) / steps), Math.round(y0 + ((y1 - y0) * i) / steps), 1]]);
  }
  if (end === 'cancel') await touch('touchCancel', []);
  else await touch('touchEnd', []);
  await cdp.detach();
  await page.waitForTimeout(80);
}

/** Every stroke the page is holding, as the comic saves them. */
function strokes(page) {
  return page.evaluate(() => globalThis.csDrawingDebug.strokes());
}

/**
 * The Undo button's title, which says what the next Undo would take back. The
 * top bar is put away sideways on a phone, so the title is read rather than
 * the button.
 */
function undoTitle(page) {
  return page.evaluate(() => document.getElementById('undo').title);
}

for (const size of SIZES) {
  test.describe(size.name, () => {
    // A plain window of this size with a finger on it. `isMobile` is turned
    // off on purpose: a phone's own layout viewport is the browser's business,
    // and what is being checked here is the app's answer to a 390 px window.
    test.use({
      viewport: { width: size.width, height: size.height },
      screen: { width: size.width, height: size.height },
      hasTouch: true,
      isMobile: false,
    });

    test('the bar stays under 120 px and keeps every tool one scroll away', async ({ page }) => {
      const errors = [];
      page.on('pageerror', (e) => errors.push(e.message));
      await ready(page);
      await startDrawing(page);

      const facts = await page.evaluate(() => {
        const bar = document.querySelector('.draw-bar');
        const box = bar.getBoundingClientRect();
        const groups = [...bar.querySelectorAll('.draw-row')];
        const buttons = [...bar.querySelectorAll('button')].filter((b) => b.getClientRects().length > 0);
        return {
          height: Math.round(box.height),
          bottom: Math.round(box.bottom),
          windowHeight: window.innerHeight,
          tools: bar.querySelectorAll('[data-drawing-tool]').length,
          shapes: bar.querySelectorAll('.draw-shapes [data-drawing-tool]').length,
          colours: bar.querySelectorAll('.draw-colours [data-colour]').length,
          short: buttons
            .filter((b) => b.getBoundingClientRect().height < 44 - 0.5)
            .map((b) => b.textContent.trim()),
          scrolls: groups.map((g) => g.scrollWidth > g.clientWidth + 1),
        };
      });

      // The bar is a bar: 120 px at most, along the bottom edge of the window.
      expect(facts.height).toBeLessThanOrEqual(BAR_LIMIT);
      expect(facts.bottom).toBeGreaterThanOrEqual(facts.windowHeight - 4);
      // Every tool there is, still in the bar: 8 tools and 6 shapes.
      expect(facts.tools).toBe(14);
      expect(facts.shapes).toBe(6);
      expect(facts.colours).toBe(24);
      // Nothing a finger must hit is smaller than 44 px.
      expect(facts.short).toEqual([]);
      // The groups are the sideways-scrolling lines the plan asks for.
      expect(facts.scrolls).toContain(true);

      // The shapes open inside the same bar, which must not grow past the cap.
      await page.getByRole('button', { name: '🔷 Shapes ▾' }).click();
      await expect(page.locator('.draw-shapes')).toBeVisible();
      const opened = await page.locator('.draw-bar').evaluate((bar) => Math.round(bar.getBoundingClientRect().height));
      expect(opened).toBeLessThanOrEqual(BAR_LIMIT);
      // A shape is still one tap away: the bar brings it into view itself.
      await page.getByRole('button', { name: '⭐ Star' }).click();
      expect(await page.locator('.draw-shapes [data-drawing-tool="star"]').getAttribute('aria-pressed')).toBe('true');
      expect(errors).toEqual([]);
    });

    test('a cancelled finger stroke leaves no line, and the next one still draws', async ({ page }) => {
      test.skip(!fingerBrowser(), WHY_NO_FINGER);
      const errors = [];
      page.on('pageerror', (e) => errors.push(e.message));
      await ready(page);
      await startDrawing(page);
      const before = await undoTitle(page);

      await finger(page, { from: [0.3, 0.3], to: [0.6, 0.5], end: 'cancel' });
      expect(await strokes(page)).toEqual([]);
      expect(await undoTitle(page)).toBe(before);

      // The very next stroke is a stroke, not the tail of the cancelled one.
      await finger(page, { from: [0.3, 0.6], to: [0.65, 0.7] });
      expect((await strokes(page)).length).toBe(1);
      expect(await undoTitle(page)).toBe('Undo add drawing');
      expect(errors).toEqual([]);
    });

    test('a second finger throws the unfinished stroke away, then drawing works again', async ({ page }) => {
      test.skip(!fingerBrowser(), WHY_NO_FINGER);
      const errors = [];
      page.on('pageerror', (e) => errors.push(e.message));
      await ready(page);
      await startDrawing(page);
      const before = await undoTitle(page);

      // One finger starts a line; a second one lands before it is finished.
      const touch = toucher(await page.context().newCDPSession(page));
      const [x, y] = await spot(page, [0.3, 0.35]);
      await touch('touchStart', [[x, y, 1]]);
      await touch('touchMove', [[x + 40, y + 30, 1]]);
      await touch('touchStart', [[x + 40, y + 30, 1], [x + 70, y + 40, 2]]);
      await touch('touchMove', [[x + 20, y + 20, 1], [x + 90, y + 60, 2]]);
      await touch('touchEnd', []);
      await page.waitForTimeout(200);

      expect(await strokes(page)).toEqual([]);
      expect(await undoTitle(page)).toBe(before);

      await finger(page, { from: [0.3, 0.6], to: [0.65, 0.7] });
      expect((await strokes(page)).length).toBe(1);
      expect(errors).toEqual([]);
    });

    test('one finger stroke is one saved path, however long it is', async ({ page }) => {
      test.skip(!fingerBrowser(), WHY_NO_FINGER);
      const errors = [];
      page.on('pageerror', (e) => errors.push(e.message));
      await ready(page);
      await startDrawing(page);

      await finger(page, { from: [0.15, 0.2], to: [0.85, 0.8], steps: 40 });
      const saved = await strokes(page);
      expect(saved.length).toBe(1);
      expect(saved[0].points.length).toBeGreaterThanOrEqual(4);
      expect(await undoTitle(page)).toBe('Undo add drawing');

      // A second stroke joins the same drawing, as one more path.
      await finger(page, { from: [0.2, 0.8], to: [0.8, 0.2], steps: 40 });
      expect((await strokes(page)).length).toBe(2);
      expect(errors).toEqual([]);
    });
  });
}

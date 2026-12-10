/**
 * The two moves a joined-up app shares with every piece's own spec.
 *
 * The pieces were written one at a time, and each one pressed the tool rail or
 * the page strip where it used to be. On a phone the shell (piece "mob-shell")
 * now keeps both inside their own sheet or tray, so a spec that presses
 * `.page-add` or `#tools button[data-tool]` directly would be pressing
 * something that is not on screen. These helpers press them where a child
 * really does: open the sheet/tray, then press the button inside it. On a
 * laptop they fall through to the same buttons in their old places.
 */
import { expect, test } from '@playwright/test';

/**
 * Count the presses the page itself hears on the Pages button.
 *
 * A press that never arrived is invisible to the app -- no click at all -- and
 * no amount of waiting opens a tray whose press was never delivered. A press
 * that *did* arrive and left the tray shut is a fault in the tray, and pressing
 * again would only toggle it shut a moment later. The two are told apart by
 * counting the clicks at capture, on the document, once.
 *
 * Only `click` counts. The tray opens on click, so a pointerdown that never
 * became a click is exactly the lost tap this retry exists for: counting the
 * pointerdown too would report that lost tap as "the press arrived" and fail a
 * run the child would have got through by pressing again. And the listener is
 * on the document, filtered to the button, so a shell that rebuilds the bottom
 * bar (and with it the button) cannot take the counter away with the old node.
 * @param {import('@playwright/test').Page} page
 */
async function countPagePresses(page) {
  await page.evaluate(() => {
    if (window.mobPagePressesWatched) return;
    window.mobPagePressesWatched = true;
    window.mobPagePresses = 0;
    document.addEventListener('click', (event) => {
      const target = event.target;
      const pressed = target && typeof target.closest === 'function' ? target.closest('#mob-pages') : null;
      if (pressed) window.mobPagePresses = (window.mobPagePresses || 0) + 1;
    }, true);
  });
}

/** How many presses the page has heard on its Pages button so far. */
function pagePresses(page) {
  return page.evaluate(() => window.mobPagePresses || 0);
}

/**
 * Add a page, the way the window in front of us allows.
 *
 * Pressing Pages is a toggle, and only one sheet may be open at a time: the
 * dock announces itself when a selection brings it back, and another piece's
 * sheet can take the screen in the same moment the tray opens. On a loaded
 * machine that turned a press into nothing at all, so on WebKit the press is
 * made again (up to three times), exactly as a child would. Every other engine
 * presses once: the lost tap is WebKit's own, and a second press elsewhere
 * would hide a real fault behind a retry.
 *
 * A press is only repeated while the tray is still shut *and the press never
 * reached the page*. A press that arrived and left the tray closed is a fault,
 * and a press that opened the tray a moment late is left alone: either way,
 * pressing again would toggle the tray shut, which is worse than failing.
 * @param {import('@playwright/test').Page} page
 */
export async function addPage(page) {
  await expect(page.locator('#stage canvas.lower-canvas')).toBeVisible({ timeout: 20000 });
  const pages = page.locator('#mob-pages');
  if (await pages.isVisible()) {
    const tray = page.locator('#pages');
    const trayOpen = () => tray.evaluate((el) => el.dataset.open === 'true');
    await countPagePresses(page);
    const presses = test.info().project.name.startsWith('webkit') ? 3 : 1;
    let open = false;
    for (let attempt = 0; attempt < presses && !open; attempt += 1) {
      const heard = await pagePresses(page);
      await pages.click();
      try {
        await expect(tray).toHaveAttribute('data-open', 'true', { timeout: 3000 });
        open = true;
      } catch {
        // Opened a moment late? Then it is open, and pressing it again would
        // close it.
        if (await trayOpen()) open = true;
        else if ((await pagePresses(page)) > heard) {
          throw new Error(`the Pages button received the press (it counted ${await pagePresses(page)} clicks, up from ${heard}) and the tray stayed shut. Pressing again would only toggle it, so this is the tray failing to open, not a lost tap: ${await tray.getAttribute('data-open')}`);
        }
      }
    }
    await expect(tray).toHaveAttribute('data-open', 'true');
    await tray.getByRole('button', { name: /New page/ }).click();
    await expect(tray).toHaveAttribute('data-open', 'false');
    return;
  }
  await page.locator('.page-add').click();
}

/**
 * Press one tool, through the Add grid on a phone or the rail on a laptop.
 * @param {import('@playwright/test').Page} page
 * @param {string} tool
 */
export async function openTool(page, tool) {
  // The shell builds its Add button after the page is drawn: wait for the
  // editor, so a spec that pressed a tool the moment it navigated does not
  // press nothing.
  await expect(page.locator('#stage canvas.lower-canvas')).toBeVisible({ timeout: 20000 });
  const add = page.locator('#mob-add');
  if (await add.isVisible()) {
    await add.click();
    await expect(page.locator('#add-sheet')).toBeVisible();
  }
  await page.locator(`#tools button[data-tool="${tool}"]`).click();
}

/**
 * Count the presses the page hears, one listener per event kind, installed once.
 *
 * A tap the engine never sends is invisible to the app -- no pointerdown, no
 * click -- and waiting longer cannot help. A tap that *did* arrive and left the
 * tray open is a fault in the page or in the spot that was tapped, and a second
 * tap at the same spot would only tell us the same thing twice (or land on the
 * tray that just slid under the finger). The two are told apart here, at
 * capture on the window: a capture listener sees the event on its way DOWN,
 * from the window inwards, before it reaches the target and before any bubbling
 * listener, so this runs before anything on the page can stop it -- an app
 * handler that calls stopPropagation() on its own pointerdown cannot hide the
 * event from the window's capture pass. And a shell that rebuilds its own nodes
 * (the document included) cannot take the counting away with the old one -- the
 * window outlives them all.
 * @param {import('@playwright/test').Page} page
 */
async function countTaps(page) {
  await page.evaluate(() => {
    if (window.mobTapWatched) return;
    window.mobTapWatched = true;
    window.mobTaps = { pointerdown: 0, pointerup: 0, click: 0 };
    for (const type of ['pointerdown', 'pointerup', 'click']) {
      window.addEventListener(type, () => { window.mobTaps[type] += 1; }, true);
    }
  });
}

/** How many of each tap event the page has heard so far. */
function tapsHeard(page) {
  return page.evaluate(() => window.mobTaps || { pointerdown: 0, pointerup: 0, click: 0 });
}

/**
 * Tap a point on the page and let the Pages tray put itself away.
 *
 * The tray closes on the first `pointerdown` that lands outside it
 * (src/canvas/pageStrip.js), so a tap here is a real finger tap, sent the way a
 * thumb sends it. WebKit occasionally loses such a tap entirely -- the page
 * hears nothing at all -- and that is the engine's own fault, not the app's, so
 * on a webkit project the tap is sent again (up to three times) while the page
 * keeps hearing nothing. Every other engine taps once: a retry elsewhere would
 * hide a real fault behind a second press.
 *
 * A tap that did arrive is never repeated. If the page heard it and the tray
 * stayed open, the point being tapped is wrong (it is under the tray, or under
 * something that is not the page) or the tray is not closing itself -- either
 * way, pressing again would only confuse the report, so it fails with what the
 * page heard and where the finger landed.
 * @param {import('@playwright/test').Page} page
 * @param {{ x: number, y: number }} spot a point on the page, clear of the tray
 * @param {import('@playwright/test').Locator} [tray] the tray that must close
 */
export async function tapToClose(page, spot, tray = page.locator('#pages')) {
  await countTaps(page);
  const trayOpen = () => tray.evaluate((el) => el.dataset.open === 'true');
  const attempts = test.info().project.name.startsWith('webkit') ? 3 : 1;
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    const heard = await tapsHeard(page);
    await page.touchscreen.tap(spot.x, spot.y);
    try {
      await expect(tray).toHaveAttribute('data-open', 'false', { timeout: 5000 });
      return;
    } catch {
      // Closed a moment late? Then it is closed.
      if (!(await trayOpen())) return;
      const now = await tapsHeard(page);
      const arrived = now.pointerdown > heard.pointerdown || now.pointerup > heard.pointerup || now.click > heard.click;
      if (arrived) {
        const under = await page.evaluate(({ x, y }) => {
          const el = document.elementFromPoint(x, y);
          if (!el) return 'nothing';
          const named = el.closest('#pages') ? 'the Pages tray' : el.closest('#stage') ? 'the page' : 'something else';
          return `${named} (${el.tagName.toLowerCase()}${el.id ? `#${el.id}` : ''})`;
        }, spot);
        throw new Error(`the tap arrived at (${spot.x}, ${spot.y}) and the tray stayed open. The page heard ${JSON.stringify(now)} (up from ${JSON.stringify(heard)}), and the point is over ${under} once the tap lands, so the spot is wrong rather than the tap being lost: the tray closes only on a pointerdown outside itself. Do not retry this: fix the spot, or the tray.`);
      }
      // Nothing arrived at all: WebKit lost the tap, and a child would tap again.
      if (attempt === attempts - 1) {
        throw new Error(`the tap at (${spot.x}, ${spot.y}) never reached the page (it heard nothing, still ${JSON.stringify(now)}) on ${test.info().project.name} after ${attempts} taps, and the tray is open. This is the engine dropping taps, not the tray: ${await tray.getAttribute('data-open')}`);
      }
    }
  }
}

/** A ResizeObserver notice the engine reports as an error; it drops a frame's
 * extra resize, changes nothing on screen, and is not the app failing. */
export const RESIZE_NOTICE = /ResizeObserver loop/;

/** Collect the page errors a browser reports, without that notice. */
export function collectErrors(page) {
  const errors = [];
  page.on('pageerror', (e) => {
    if (!RESIZE_NOTICE.test(e.message)) errors.push(e.message);
  });
  return errors;
}

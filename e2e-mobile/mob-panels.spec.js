/* global document, window, requestAnimationFrame */
/**
 * The tool panels on a phone (piece "mob-panels"): Characters, captions,
 * stickers, panels, colour, storyboard, change shape, sounds, My stuff and
 * Make with ChatGPT.
 *
 * A child on a 6-inch phone must be able to open each of them and reach its
 * very last button: the panel has to sit inside the screen, must not run off
 * sideways, must keep every button a 44 px finger target, and its content must
 * be scrollable to the end.
 *
 * Run by e2e-mobile's own config (piece "mob-gates"); each describe sets the
 * window it needs, so this file also runs inside the laptop project without
 * meaning anything else.
 */
import { test, expect } from '@playwright/test';

const SIZES = [
  { name: 'phone portrait 390x844', width: 390, height: 844, kind: 'portrait' },
  { name: 'phone portrait 412x915', width: 412, height: 915, kind: 'portrait' },
  { name: 'phone landscape 844x390', width: 844, height: 390, kind: 'landscape' },
];

/** The ten panels the plan names: how a child opens each, and what appears. */
const PANELS = [
  { name: 'Characters', tool: 'character', panel: '.characters-pop' },
  { name: 'Captions', tool: 'caption', panel: '.captions-style' },
  { name: 'Stickers', tool: 'block-stickers', panel: '.stickers-pop' },
  { name: 'Panels', tool: 'layout', panel: '.panels-popover' },
  { name: 'Panel colour', tool: 'panel-colour', panel: '.panels-colour-popover' },
  { name: 'Storyboard', tool: 'storyboard', panel: '.storyboard-dialog' },
  // Change shape is not a tile on a phone any more: the page's shape is chosen
  // at the top of 🔲 Layout, which opens this same dialog (see openShape).
  { name: 'Change shape', tool: 'change-shape', panel: '.shapes-dialog', open: openShape },
  { name: 'Sounds', tool: 'sfx', panel: '.sounds-bar' },
  { name: 'My stuff', tool: 'mychars', panel: '.mychars-dialog' },
  { name: 'Make with ChatGPT', tool: 'ai-picture', panel: '.aipic-dialog' },
];

/** Open the editor and wait for the page to be drawn. */
async function ready(page) {
  await page.goto('./');
  await expect(page.locator('#stage canvas.lower-canvas')).toBeVisible({ timeout: 20000 });
  await page.waitForTimeout(400);
}

/**
 * Tap a tool the way a child does: the Add grid on a phone, the rail on a
 * laptop. The Add sheet moves the rail's own tiles inside itself, so the same
 * `#tools button[data-tool]` click works either way.
 * @param {import('@playwright/test').Page} page
 * @param {string} tool
 */
async function openTool(page, tool) {
  const add = page.locator('#mob-add');
  if (await add.isVisible()) {
    await add.click();
    await expect(page.locator('#add-sheet')).toBeVisible();
  }
  await page.locator(`#tools button[data-tool="${tool}"]`).click();
  // The tile closes the Add sheet and the tool builds its panel.
  await page.waitForTimeout(350);
}

/**
 * Open Change shape the way a phone can: its tile has moved into 🔲 Layout, so
 * the child opens the pop-up and taps a shape, which shows the same dialog with
 * that shape picked.
 * @param {import('@playwright/test').Page} page
 */
async function openShape(page) {
  await openTool(page, 'layout');
  await expect(page.locator('.panels-popover')).toBeVisible();
  await page.locator('.panels-shapes button[data-shape="wide"]').click();
  await expect(page.locator('dialog.shapes-dialog')).toBeVisible();
  await page.waitForTimeout(350);
}

/**
 * What the panel's box and its controls look like, measured off the page, and
 * then again after every scrollable box around it has been scrolled to its
 * end. A panel the child cannot reach the end of fails the second reading.
 * @param {import('@playwright/test').Page} page
 * @param {string} selector
 */
function measure(page, selector) {
  return page.evaluate(async (query) => {
    const panel = document.querySelector(query);
    if (!panel) return { missing: true };
    const box = (node) => {
      const r = node.getBoundingClientRect();
      return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height };
    };
    const shown = (node) => {
      if (!node.getClientRects().length || node.closest('[hidden]')) return false;
      const style = window.getComputedStyle(node);
      // A package's "pick any colour" input is 1 px and see-through on purpose:
      // it is not something a finger is meant to hit.
      return style.opacity !== '0' && style.visibility !== 'hidden';
    };
    const controls = [...panel.querySelectorAll('button, input, textarea, select, a[href]')].filter(shown);
    const small = [];
    for (const control of controls) {
      const r = box(control);
      if (r.width < 43.5 || r.height < 43.5) {
        const label = (control.getAttribute('aria-label') || control.textContent || control.tagName).trim().slice(0, 24);
        small.push(`${label} ${Math.round(r.width)}x${Math.round(r.height)}`);
      }
    }
    const sideways = panel.scrollWidth > panel.clientWidth + 1;
    // Where the panel stands before any scrolling: a panel that opens off the
    // screen is no use, however far it can be scrolled.
    const opening = box(panel);
    // What of it the child can see: the panel's box cut down to every box
    // around it that scrolls its contents (the dock, say, or the screen).
    const clip = { ...opening };
    for (let node = panel.parentElement; node && node !== document.body; node = node.parentElement) {
      const style = window.getComputedStyle(node);
      if (style.overflowX === 'visible' && style.overflowY === 'visible') continue;
      const r = node.getBoundingClientRect();
      clip.left = Math.max(clip.left, r.left);
      clip.top = Math.max(clip.top, r.top);
      clip.right = Math.min(clip.right, r.right);
      clip.bottom = Math.min(clip.bottom, r.bottom);
    }
    clip.left = Math.max(clip.left, 0);
    clip.top = Math.max(clip.top, 0);
    clip.right = Math.min(clip.right, window.innerWidth);
    clip.bottom = Math.min(clip.bottom, window.innerHeight);
    // The box around it that scrolls it (the dock's body, when the panel is
    // docked): a sheet that itself runs off the screen makes everything inside
    // it unreachable, however well it scrolls.
    let container = null;
    for (let node = panel.parentElement; node && node !== document.body; node = node.parentElement) {
      const style = window.getComputedStyle(node);
      if (style.overflowX !== 'visible' || style.overflowY !== 'visible') {
        container = box(node);
        break;
      }
    }
    // Scroll every box around the panel (its own, then its parents') to the
    // end, the way a thumb would, and give the browser a frame to settle.
    const scrolled = [];
    for (let node = panel; node && node !== document.body; node = node.parentElement) {
      if (node.scrollHeight > node.clientHeight + 1) {
        scrolled.push(`${node.id || node.className || node.tagName}`);
        node.scrollTop = node.scrollHeight;
      }
      if (node.scrollWidth > node.clientWidth + 1) node.scrollLeft = node.scrollWidth;
    }
    await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
    const last = controls[controls.length - 1];
    // The "last item" the plan means: the last control of the panel, brought
    // into view the way a thumb scrolls to it. With no scroller to move, an
    // item cut off by the panel stays cut off, and the check below fails.
    if (last && typeof last.scrollIntoView === 'function') {
      last.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
    }
    const lastBox = last ? box(last) : null;
    return {
      phone: document.documentElement.dataset.phone || null,
      box: opening,
      clip,
      container,
      viewport: { width: window.innerWidth, height: window.innerHeight },
      small,
      sideways,
      scrolled,
      last: lastBox && {
        label: (last.getAttribute('aria-label') || last.textContent || last.tagName).trim().slice(0, 24),
        box: lastBox,
      },
      docked: panel.classList.contains('dock-panel'),
    };
  }, selector);
}

for (const size of SIZES) {
  test.describe(size.name, () => {
    // A plain window of this size with a finger: the phone layout is the plan's
    // CSS test, never the user agent. `isMobile` is turned off on purpose - a
    // Pixel's device emulation reports 2x the width (775 px for a 390 px
    // window), which is not the phone these checks are about.
    test.use({ viewport: { width: size.width, height: size.height }, hasTouch: true, isMobile: false });

    for (const { name, tool, panel, open = (target) => openTool(target, tool) } of PANELS) {
      test(`${name} fits the screen and reaches its last button`, async ({ page }) => {
        const errors = [];
        page.on('pageerror', (e) => errors.push(e.message));
        await ready(page);
        await open(page);
        const found = await measure(page, panel);
        expect(found.missing, `${panel} never appeared`).toBeFalsy();
        // The shell has said which way up this phone is: without it none of
        // the phone styles below could apply, and every panel would be asked
        // of the laptop layout.
        expect(found.phone, 'the phone shell never marked the page a phone').toBe(size.kind);

        // Inside the screen, with nothing of it cut off. A panel may be taller
        // than its own sheet (the dock scrolls it); what must be on screen is
        // the part of it the child can see.
        expect(found.box.left).toBeGreaterThanOrEqual(-1);
        expect(found.box.right).toBeLessThanOrEqual(found.viewport.width + 1);
        expect(found.clip.width, `${panel} is not on screen at all`).toBeGreaterThan(16);
        expect(found.clip.height, `${panel} is not on screen at all`).toBeGreaterThan(16);
        expect(found.clip.top).toBeGreaterThanOrEqual(-1);
        expect(found.clip.bottom).toBeLessThanOrEqual(found.viewport.height + 1);
        // The sheet that holds a docked panel is on the screen, not hanging
        // off the bottom of it.
        if (found.container) {
          expect(found.container.top).toBeGreaterThanOrEqual(-1);
          expect(found.container.bottom).toBeLessThanOrEqual(found.viewport.height + 1);
        }

        // Nothing to scroll sideways: a phone has no room for a sideways scroll.
        expect(found.sideways, `${panel} is wider than the screen`).toBe(false);

        // Every control is a finger target.
        expect(found.small).toEqual([]);

        // The last control is on screen once the child scrolls down.
        expect(found.last, `${panel} has no controls`).toBeTruthy();
        expect(found.last.label).toBeTruthy();
        expect(found.last.box.top).toBeGreaterThanOrEqual(-1);
        expect(found.last.box.bottom).toBeLessThanOrEqual(found.viewport.height + 1);
        expect(found.last.box.left).toBeGreaterThanOrEqual(-1);
        expect(found.last.box.right).toBeLessThanOrEqual(found.viewport.width + 1);

        expect(errors).toEqual([]);
      });
    }
  });
}

/**
 * 🧺 My stuff's tabs on a phone (piece "mob-panels", My cast wave 2): 🎭 My
 * cast is the first tab, and the four of them fit across the phone — or the
 * strip scrolls — without covering the head above it or the panel below.
 */
const MY_STUFF_SIZES = [
  { name: 'phone portrait 390x844', width: 390, height: 844 },
  { name: 'phone portrait 412x915', width: 412, height: 915 },
];

for (const size of MY_STUFF_SIZES) {
  test.describe(`My stuff tabs, ${size.name}`, () => {
    test.use({ viewport: { width: size.width, height: size.height }, hasTouch: true, isMobile: false });

    test('the four tabs fit or scroll, and My cast is first', async ({ page }) => {
      const errors = [];
      page.on('pageerror', (e) => errors.push(e.message));
      await ready(page);
      await openTool(page, 'mychars');
      await expect(page.locator('dialog.mychars-dialog')).toBeVisible();

      const found = await page.evaluate(() => {
        const dialog = document.querySelector('dialog.mychars-dialog');
        const tablist = dialog.querySelector('.mychars-tabs');
        const head = dialog.querySelector('.mychars-head');
        const body = dialog.querySelector('#mychars-panel');
        const box = (node) => {
          const r = node.getBoundingClientRect();
          return {
            left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height,
          };
        };
        const tabs = [...tablist.querySelectorAll('[role="tab"]')];
        const strip = window.getComputedStyle(tablist);
        // A strip that overflows must be one the thumb can push: no scrollbar
        // is drawn, but `overflow-x` other than visible is what makes it move.
        const scrolls = strip.overflowX !== 'visible' || strip.overflowY !== 'visible';
        // Push it to its end, the way a thumb would, and see the last tab.
        if (tablist.scrollWidth > tablist.clientWidth + 1) tablist.scrollLeft = tablist.scrollWidth;
        return {
          order: tabs.map((b) => (b.textContent || '').trim().split(/[\s]+/u).slice(-1)[0]),
          labels: tabs.map((b) => (b.textContent || '').trim()),
          roles: tabs.map((b) => b.getAttribute('role')),
          selected: tabs.filter((b) => b.getAttribute('aria-selected') === 'true').map((b) => b.id),
          boxes: tabs.map(box),
          tablist: box(tablist),
          head: box(head),
          body: box(body),
          scrollWidth: tablist.scrollWidth,
          clientWidth: tablist.clientWidth,
          scrolls,
          viewport: { width: window.innerWidth, height: window.innerHeight },
        };
      });

      // My cast is the first tab, and all four are tabs in one tablist.
      expect(found.roles).toEqual(['tab', 'tab', 'tab', 'tab']);
      expect(found.labels[0]).toContain('🎭 My cast');
      expect(found.labels[1]).toContain('Characters');
      expect(found.selected).toEqual(['mychars-tab-characters']);

      // The strip is on the screen, not hanging off it sideways.
      expect(found.tablist.left).toBeGreaterThanOrEqual(-1);
      expect(found.tablist.right).toBeLessThanOrEqual(found.viewport.width + 1);
      // Either the four fit, or the strip scrolls: one of the two, never
      // four tabs running off the edge of a strip that cannot move.
      if (found.scrollWidth > found.clientWidth + 1) expect(found.scrolls).toBe(true);

      for (const [i, b] of found.boxes.entries()) {
        // Every tab is a finger target.
        expect(b.height, `tab ${i} is not a finger target`).toBeGreaterThanOrEqual(43.5);
        // And it is inside the strip's own screen: a tab scrolled past the end
        // is unreachable.
        expect(b.right).toBeGreaterThanOrEqual(-1);
        expect(b.right).toBeLessThanOrEqual(found.viewport.width + 1);
      }
      // Nothing covers anything: head, then the strip, then the panel.
      expect(found.head.bottom).toBeLessThanOrEqual(found.tablist.top + 1);
      expect(found.tablist.bottom).toBeLessThanOrEqual(found.body.top + 1);

      // Choosing My cast shows the cast panel, as a tab does.
      await page.getByRole('tab', { name: '🎭 My cast' }).click();
      const cast = page.locator('#mychars-panel');
      await expect(page.getByRole('tab', { name: '🎭 My cast' })).toHaveAttribute('aria-selected', 'true');
      await expect(page.getByRole('tab', { name: '🧑‍🎨 Characters' })).toHaveAttribute('aria-selected', 'false');
      await expect(cast).toHaveAttribute('aria-labelledby', 'mychars-tab-cast');
      await expect(cast).toContainText('Saved here, on this device');

      expect(errors).toEqual([]);
    });
  });
}

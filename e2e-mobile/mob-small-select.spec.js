/**
 * A small sticker's handles stand off it on a phone (decision.md 1, piece
 * "handles").
 *
 * The blue grab dots of a selected object are drawn at 24 px with a 44 px
 * touch area, which is right for a fingertip but hides a small sticker on a
 * phone: four dots on a 45 px block sticker cover most of it, and the child
 * cannot see what they are about to turn (see fable/shots/08-phone-turn.png).
 * So on a touch screen an object whose narrower side is under three fingertips
 * across (132 px) now has its handles moved clear of its box, twelve pixels of
 * handle plus a four-pixel gap on every side, and a big object keeps the six
 * pixels it always had. Nothing about the dotted handle itself changed: same
 * colour, same 24 px drawn size, same 44 px finger target, same separate
 * rotate handle above the box.
 *
 * This check places a block sticker, selects it, and then asks the live Fabric
 * object where its handles and its own box are — not a screenshot, and not a
 * copy of the rule. Most of the sticker's centre area must be left uncovered,
 * and no drawn dot may reach into the sticker at all. The laptop keeps the
 * handles it has always had (laptop-same.spec.js), and a run with no finger
 * skips this: there is nothing to see.
 */
import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { addPage } from './joined.js';

const H = fileURLToPath(new URL('..', import.meta.url));
const PACK = JSON.parse(readFileSync(`${H}public/packs/blockworld-stickers/pack.json`, 'utf8'));

/** The two phones the item names, each with its own window. */
const SIZES = [
  { name: 'phone portrait 390x844', width: 390, height: 844 },
  { name: 'phone portrait 412x915', width: 412, height: 915 },
];

/** Three fingertips across: under this, the handles stand off the box. */
const SMALL_ON_SCREEN = 3 * 44;

/**
 * Open the editor and keep a way to reach the canvas it draws with.
 *
 * The check needs the live Fabric object itself (its `oCoords`, `cornerSize`,
 * `touchCornerSize`, `padding`), and the app publishes neither the canvas nor
 * the object. page.js used to keep a `__comicObjectsProbe` map for this file,
 * which put a test-only branch in shipped code; Fabric hands its own canvas
 * over instead. It binds every one of its event handlers to the canvas while it
 * builds it (`this[handler] = this[handler].bind(this)`) and gives the bound
 * copies to `addEventListener`, so noting which object a `bind` call is bound
 * to leaves this file holding the very canvas the page drew with, and nothing
 * in src/ knows a test is running.
 *
 * Only a canvas inside #stage will do, and the newest one wins. Fabric builds
 * other interactive canvases of its own -- every picture the app renders (the
 * shape dialog's preview, an export) gets one, off the document -- so the first
 * one caught is not necessarily the child's page. A canvas mounted in #stage is
 * the page, and a later one replaces an earlier one: the canvas is rebuilt when
 * a comic is opened, and the stale one would answer for a page nobody is
 * looking at any more. The patch therefore stays in place for the run (its
 * check is a property test, and only a Fabric canvas passes it) so a rebuilt
 * page canvas is caught too, and `measure` refuses a canvas that is not the one
 * in #stage any more.
 */
async function ready(page) {
  await page.addInitScript(() => {
    const nativeBind = Function.prototype.bind;
    /** The element of a Fabric canvas, whichever shape `elements.lower` has. */
    const lowerEl = (owner) => owner.elements.lower.el || owner.elements.lower;
    Function.prototype.bind = function patchedBind(...args) {
      const bound = nativeBind.apply(this, args);
      const owner = args[0];
      // An interactive Fabric canvas holds both of its elements; the page's own
      // is the one mounted in #stage.
      if (owner && owner.elements && owner.elements.lower && owner.elements.upper) {
        const stage = document.getElementById('stage');
        // Newest wins: a rebuilt canvas is the one on screen now.
        if (stage && stage.contains(lowerEl(owner))) globalThis.__fabricCanvas = owner;
      }
      return bound;
    };
  });
  await page.goto('./');
  await expect(page.locator('#stage canvas.lower-canvas')).toBeVisible({ timeout: 20000 });
  await addPage(page);
  await page.waitForTimeout(300);
}

/**
 * Select the first Blocks sticker, exactly as a child does: the picker places
 * it and selects what it placed, so the object bar is up for it.
 * @returns {Promise<string>} its assetRef, so exactly it can be found again
 */
async function placeSticker(page) {
  const add = page.locator('#mob-add');
  if (await add.isVisible()) {
    await add.click();
    await expect(page.locator('#add-sheet')).toBeVisible();
  }
  await page.locator('#tools button[data-tool="block-stickers"]').click();
  const dialog = page.getByRole('dialog', { name: '🧊 Block stickers' });
  await expect(dialog).toBeVisible();
  await dialog.locator('button[role="tab"][data-tag="blocks"]').click();
  const first = dialog.locator('.stickers-grid:not([hidden]) button[data-item]').first();
  await expect(first).toBeVisible();
  const ref = `${PACK.id}/${await first.getAttribute('data-item')}`;
  await first.click();
  await expect(dialog).toBeHidden();
  await expect(page.locator('.objects-bar')).toBeVisible();
  return ref;
}

/**
 * Where the selected sticker's handles are, and where the sticker itself is,
 * in canvas pixels. The handle centres come from the Fabric object's own
 * `oCoords`, which is what draws them and what a finger hits; the sticker's
 * box is its drawn size around the same centre. The middle 60% of that box is
 * the "centre area" the child needs to see, sampled on a grid so the answer is
 * an area and not a guess.
 *
 * @param {string} ref
 */
async function measure(page, ref) {
  return page.evaluate((wanted) => {
    const canvas = globalThis.__fabricCanvas;
    if (!canvas) throw new Error('The page never showed its Fabric canvas, so the handles cannot be read.');
    // The canvas this file holds has to be the one in #stage: a picture render
    // builds a canvas of its own off the document, and a rebuilt page would
    // leave an older one behind.
    const stage = document.getElementById('stage');
    const lower = canvas.elements.lower.el || canvas.elements.lower;
    if (!stage || !stage.contains(lower)) throw new Error('The Fabric canvas this file caught is not the one in #stage.');
    // The picker selects what it placed, so the selection is the sticker just
    // added: exactly one object, and the one drawn from `wanted`. Reading it off
    // the live canvas is what draws it.
    const active = canvas.getActiveObjects();
    const fo = active[0];
    if (!fo) throw new Error(`Nothing is selected on the canvas, so there is no sticker for ${wanted}.`);
    /** The pack item a live sticker was drawn from (its own `stickerKey`). */
    const refOf = (obj) => (typeof obj.stickerKey === 'string' ? obj.stickerKey.split('|')[2] : '');
    const placed = canvas.getObjects().filter((obj) => refOf(obj) === wanted);
    fo.setCoords();
    const zoom = fo.canvas.getZoom();
    const width = Math.abs(fo.width * fo.scaleX) * zoom;
    const height = Math.abs(fo.height * fo.scaleY) * zoom;
    const corners = fo.oCoords;
    // The sticker's box, in canvas pixels: its corners' midpoint either way.
    const box = {
      left: (corners.tl.x + corners.br.x) / 2 - width / 2,
      top: (corners.tl.y + corners.br.y) / 2 - height / 2,
      width,
      height,
    };
    const radius = fo.cornerSize / 2;
    const keys = Object.keys(corners).filter((k) => fo.isControlVisible(k));
    const handles = keys.map((k) => {
      const c = corners[k];
      const square = Math.hypot(c.touchCorner.tr.x - c.touchCorner.tl.x, c.touchCorner.tr.y - c.touchCorner.tl.y);
      return { key: k, x: c.x, y: c.y, touch: square };
    });
    const inside = (x, y) => handles.some((h) => Math.hypot(h.x - x, h.y - y) < radius);
    // Is any drawn dot over the sticker at all?
    const onArtwork = handles.filter((h) => {
      const nearX = Math.max(box.left, Math.min(h.x, box.left + box.width));
      const nearY = Math.max(box.top, Math.min(h.y, box.top + box.height));
      return Math.hypot(h.x - nearX, h.y - nearY) < radius;
    });
    // How much of the middle 60% of the box a dot covers, point by point.
    const centre = {
      left: box.left + width * 0.2,
      top: box.top + height * 0.2,
      width: width * 0.6,
      height: height * 0.6,
    };
    const steps = 40;
    let covered = 0;
    for (let i = 0; i < steps; i += 1) {
      for (let j = 0; j < steps; j += 1) {
        const x = centre.left + (centre.width * (i + 0.5)) / steps;
        const y = centre.top + (centre.height * (j + 0.5)) / steps;
        if (inside(x, y)) covered += 1;
      }
    }
    return {
      coarse: matchMedia('(pointer: coarse)').matches,
      zoom,
      screenWidth: width,
      screenHeight: height,
      padding: fo.padding,
      cornerSize: fo.cornerSize,
      touchCornerSize: fo.touchCornerSize,
      box,
      handles,
      coveredShare: covered / (steps * steps),
      onArtwork: onArtwork.map((h) => h.key),
      // What is selected, so the numbers above are known to be about the
      // sticker this file just placed and not about something else on the page.
      selection: {
        count: active.length,
        id: fo.comicId,
        ref: refOf(fo),
        isPlaced: placed.length === 1 && placed[0] === fo,
        placedCount: placed.length,
        placedIds: placed.map((obj) => obj.comicId),
      },
    };
  }, ref);
}

for (const size of SIZES) {
  test.describe(`a small sticker on ${size.name}`, () => {
    test.use({ viewport: { width: size.width, height: size.height }, hasTouch: true });

    test('keeps most of it visible: the handles stand off its box', async ({ page }) => {
      await ready(page);
      const ref = await placeSticker(page);
      const seen = await measure(page, ref);

      // Only a touch screen has this problem, and only a small object needs
      // the handles moved: the laptop runs this project too, and skips.
      test.skip(!seen.coarse, 'the handles only stand off an object on a touch screen');

      // What is selected is the sticker this test placed: one active object,
      // drawn from the ref the picker gave it, and its id is that sticker's.
      expect(seen.selection.count, 'a finger on a phone selects one object').toBe(1);
      expect(seen.selection.ref, 'the selection is not the sticker that was just placed').toBe(ref);
      expect(seen.selection.placedCount, 'the page does not hold exactly one of that sticker').toBe(1);
      expect(seen.selection.isPlaced, 'the selection is not the sticker that was just placed').toBe(true);
      expect(typeof seen.selection.id, 'the selected object has no comic id').toBe('string');
      expect(seen.selection.placedIds, 'the selection is not the sticker that was just placed')
        .toEqual([seen.selection.id]);

      // The premise: this sticker really is small on this phone, and the
      // handle is still the phone's own size with a fingertip's target.
      expect(seen.screenWidth).toBeLessThan(SMALL_ON_SCREEN);
      expect(seen.screenHeight).toBeLessThan(SMALL_ON_SCREEN);
      expect(seen.cornerSize).toBe(24);
      expect(seen.touchCornerSize).toBe(44);
      // Twelve pixels of handle plus a four-pixel gap: outside the box.
      expect(seen.padding).toBe(16);

      // Most of the sticker's centre area is not covered by a handle.
      expect(seen.coveredShare).toBeLessThan(0.2);
      // And no drawn dot reaches into the sticker at all.
      expect(seen.onArtwork).toEqual([]);

      // The separate rotate handle is still there, above the box, and every
      // handle still carries the full 44 px touch target.
      const rotate = seen.handles.find((h) => h.key === 'mtr');
      expect(rotate).toBeTruthy();
      expect(rotate.y).toBeLessThan(seen.box.top);
      expect(seen.handles.length).toBe(9);
      for (const handle of seen.handles) expect(handle.touch).toBeCloseTo(44, 1);
    });
  });
}

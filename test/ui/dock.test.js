// @vitest-environment jsdom
/**
 * The one contextual dock (src/ui/dock.js, round 2 / Fable #6).
 *
 * The object bar and the style popovers used to float over the page and cover
 * the thing being styled. The dock puts them beside the page when the stage
 * has room, and above or below the selected object when it does not, so the
 * three things this file checks are:
 *
 * - choosePlacement(): the pure geometry. A Tall page at 1366x768 leaves about
 *   400 px on the right, so the dock goes there; a Wide page leaves about 86,
 *   so it floats above or below the selected object, inside the stage, and it
 *   never covers that object, nor a panel floating beside it (the Story text
 *   panel), nor more of a page-sized object than it must.
 * - setupDock(): a package's own panel element is moved into a section (its
 *   class names and buttons untouched), object actions come first, the dock
 *   hides when nothing is selected, while the child is drawing and while an
 *   object is being dragged.
 */
import { describe, it, expect, afterEach } from 'vitest';
import { choosePlacement, setupDock, currentDock, SIDE_MIN, MIN_WIDTH, SQUEEZE_MIN } from '../../src/ui/dock.js';

/** A box in the shape getBoundingClientRect() returns the useful part of. */
function box(left, top, right, bottom) {
  return { left, top, right, bottom, width: right - left, height: bottom - top };
}

/** A stage and a page for a 1366x768 window with a Tall page on it. */
const STAGE = box(170, 52, 1366, 652);
const TALL_PAGE = box(568, 60, 977, 646);
/** The same stage, with a Wide page on it: 86 px each side. */
const WIDE_PAGE = box(255, 60, 1280, 646);

/** True when two boxes overlap by more than a pixel in both directions. */
function overlaps(a, b) {
  return Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1
    && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1;
}

/** The placement as a box, the way the dock sets it. */
function placed(spot) {
  return box(spot.left, spot.top, spot.left + spot.width, spot.top + spot.maxHeight);
}

describe('choosePlacement: room beside the page', () => {
  it('puts the dock in the 394 px beside a Tall page at 1366x768', () => {
    const spot = choosePlacement({ stage: STAGE, page: TALL_PAGE });
    expect(spot.mode).toBe('side');
    // Beside the page, never over it, and inside the stage.
    expect(spot.left).toBeGreaterThanOrEqual(TALL_PAGE.right);
    expect(spot.left + spot.width).toBeLessThanOrEqual(STAGE.right - 8);
    expect(spot.top).toBe(STAGE.top + 8);
    expect(spot.maxHeight).toBe(STAGE.bottom - STAGE.top - 16);
    expect(spot.width).toBeGreaterThanOrEqual(300);
  });

  it('takes the roomier side when the page is not centred', () => {
    const page = box(700, 60, 1300, 646);
    const spot = choosePlacement({ stage: STAGE, page });
    expect(spot.mode).toBe('side');
    // The page sits near the right edge, so the dock takes the left gap.
    expect(spot.left + spot.width).toBeLessThanOrEqual(page.left);
  });

  it('needs enough room: a page with 86 px each side does not dock', () => {
    expect(STAGE.right - WIDE_PAGE.right).toBeLessThan(SIDE_MIN);
    const spot = choosePlacement({ stage: STAGE, page: WIDE_PAGE });
    expect(spot.mode).toBe('float');
  });
});

describe('choosePlacement: no room beside the page', () => {
  const bubble = box(620, 260, 830, 430);

  it('floats below the selected object when there is room below', () => {
    const spot = choosePlacement({ stage: STAGE, page: WIDE_PAGE, anchor: bubble });
    expect(spot.mode).toBe('float');
    expect(spot.top).toBeGreaterThanOrEqual(bubble.bottom);
    expect(overlaps(placed(spot), bubble)).toBe(false);
  });

  it('floats above it when it sits near the bottom of the stage', () => {
    const low = box(620, 520, 830, 650);
    const spot = choosePlacement({ stage: STAGE, page: WIDE_PAGE, anchor: low });
    expect(spot.mode).toBe('float');
    expect(spot.top + spot.maxHeight).toBeLessThanOrEqual(low.top);
    expect(overlaps(placed(spot), low)).toBe(false);
  });

  it('stays inside the stage, clear of the page strip and the top bar', () => {
    for (const anchor of [bubble, box(620, 80, 830, 250), box(100, 100, 1250, 640)]) {
      const spot = choosePlacement({ stage: STAGE, page: WIDE_PAGE, anchor });
      expect(spot.left).toBeGreaterThanOrEqual(STAGE.left + 8);
      expect(spot.left + spot.width).toBeLessThanOrEqual(STAGE.right - 8);
      expect(spot.top).toBeGreaterThanOrEqual(STAGE.top + 8);
      expect(spot.top + spot.maxHeight).toBeLessThanOrEqual(STAGE.bottom - 8);
    }
  });

  it('goes beside a very tall object rather than over it', () => {
    const tower = box(500, 40, 700, 660);
    const spot = choosePlacement({ stage: STAGE, page: WIDE_PAGE, anchor: tower });
    expect(overlaps(placed(spot), tower)).toBe(false);
  });

  it('works in a narrow window too', () => {
    const narrow = box(170, 52, 900, 652);
    const spot = choosePlacement({ stage: narrow, page: box(300, 60, 760, 646), anchor: box(400, 300, 600, 420) });
    expect(spot.mode).toBe('float');
    expect(spot.left).toBeGreaterThanOrEqual(narrow.left + 8);
    expect(spot.left + spot.width).toBeLessThanOrEqual(narrow.right - 8);
  });

  it('clears a turned caption even when the top bar has taken its share of the stage (S12)', () => {
    // A window whose top bar has wrapped to two rows -- a narrow window, or a
    // phone-shaped one showing the long "Save an editable copy" words -- starts
    // the stage 17 px lower than the 1366x768 laptop does. A caption turned 30
    // degrees reaches well past the box it is placed by, and leaves 110 px above
    // it: less than a roomy dock, more than nothing.
    const stage = box(168, 75.6, 1366, 656);
    const page = box(257.5, 70.9, 1276.5, 643.9);
    const turned = box(373, 221, 782, 524);
    const spot = choosePlacement({ stage, page, anchor: turned });
    expect(spot.mode).toBe('float');
    // Above or below it, never beside it: a dock beside a Wide page's caption
    // stands level with the corner the child is turning.
    expect(spot.top >= turned.bottom || spot.top + spot.maxHeight <= turned.top,
      'the dock is above or below the turned caption').toBe(true);
    expect(overlaps(placed(spot), turned), 'the dock covers the turned caption').toBe(false);
  });
});

/** The Story text panel at 1366x768: 360 px of fields on the right. */
const STORY_PANEL = box(994, 72, 1354, 632);

describe('choosePlacement: panels floating over the stage', () => {
  it('cuts the stage at the panel and takes the free left side of a Tall page', () => {
    const spot = choosePlacement({ stage: STAGE, page: TALL_PAGE, obstacles: [STORY_PANEL] });
    expect(spot.mode).toBe('side');
    // The right-hand strip is the panel's: the dock takes the other side, so
    // the page, the dock and the panel are all on screen at once.
    expect(spot.left + spot.width).toBeLessThanOrEqual(TALL_PAGE.left);
    expect(overlaps(placed(spot), STORY_PANEL)).toBe(false);
    expect(overlaps(placed(spot), TALL_PAGE)).toBe(false);
    expect(spot.width).toBeGreaterThanOrEqual(SIDE_MIN);
  });

  it('floats clear of the panel when the page has no room beside it', () => {
    const caption = box(420, 120, 760, 220);
    const spot = choosePlacement({
      stage: STAGE, page: WIDE_PAGE, anchor: caption, obstacles: [STORY_PANEL],
    });
    expect(overlaps(placed(spot), caption), 'the dock covers the caption').toBe(false);
    expect(overlaps(placed(spot), STORY_PANEL), 'the dock covers the Story text panel').toBe(false);
    expect(spot.left + spot.width).toBeLessThanOrEqual(STORY_PANEL.left);
  });

  it('stands the dock down only when a panel leaves no room at all', () => {
    const everywhere = box(STAGE.left, STAGE.top, STAGE.right, STAGE.bottom);
    expect(choosePlacement({
      stage: STAGE, page: WIDE_PAGE, anchor: box(600, 300, 700, 400), obstacles: [everywhere],
    })).toBeNull();
  });
});

describe('choosePlacement: an object with nowhere clean to sit beside', () => {
  /** A caption dragged out to nearly the page on a Wide page. */
  const nearlyPage = box(292, 105, 1120, 635);

  it('squeezes into the strip beside it rather than covering it', () => {
    const spot = choosePlacement({ stage: STAGE, page: WIDE_PAGE, anchor: nearlyPage });
    expect(overlaps(placed(spot), nearlyPage), 'the dock covers the caption').toBe(false);
    // The strip is narrower than a normal dock, and worth using all the same.
    expect(spot.width).toBeLessThan(MIN_WIDTH);
    expect(spot.width).toBeGreaterThanOrEqual(SQUEEZE_MIN);
    expect(spot.left).toBeGreaterThanOrEqual(nearlyPage.right);
  });

  it('takes the stage edge farthest from the object when it fills the stage', () => {
    const huge = box(180, 70, 1350, 640);
    const spot = choosePlacement({ stage: STAGE, page: WIDE_PAGE, anchor: huge });
    expect(spot).not.toBeNull();
    // Still inside the stage, and on the far side of the object's centre: the
    // object's near handles stay where the child can reach them.
    expect(spot.left).toBeGreaterThanOrEqual(STAGE.left + 8);
    expect(spot.left + spot.width).toBeLessThanOrEqual(STAGE.right - 8);
    expect(spot.top + spot.maxHeight).toBeLessThanOrEqual(STAGE.bottom - 8);
    expect(spot.left + spot.width / 2).toBeGreaterThan((huge.left + huge.right) / 2);
  });

  it('prefers a short dock in the gap left over to one on top of the object', () => {
    // 100 px under the object, and no strip beside it: less than a roomy dock,
    // more than nothing, and still clear of the object.
    const tall = box(300, 100, 1200, 520);
    const spot = choosePlacement({ stage: STAGE, page: WIDE_PAGE, anchor: tall });
    expect(overlaps(placed(spot), tall), 'the dock covers the object').toBe(false);
    expect(spot.top).toBeGreaterThanOrEqual(tall.bottom);
  });
});

/** A stage, a page element and an editor stub the dock can measure. */
function harness({ page = TALL_PAGE, drawing = false, canvasEvents = false } = {}) {
  document.body.innerHTML = '';
  document.body.classList.toggle('drawing-on', drawing);

  const stage = document.createElement('div');
  stage.id = 'stage';
  stage.getBoundingClientRect = () => box(STAGE.left, STAGE.top, STAGE.right, STAGE.bottom);
  const canvasEl = document.createElement('canvas');
  canvasEl.getBoundingClientRect = () => page;
  stage.append(canvasEl);
  document.body.append(stage);

  const listeners = new Map();
  const objects = [{ id: 'object-1', type: 'bubble', x: 100, y: 100, w: 300, h: 200 }];
  /** Fabric's event surface, for the drag tests. */
  const handlers = new Map();
  const fabricCanvas = {
    upperCanvasEl: canvasEl,
    on(name, fn) {
      if (!handlers.has(name)) handlers.set(name, new Set());
      handlers.get(name).add(fn);
    },
    off(name, fn) {
      handlers.get(name)?.delete(fn);
    },
  };
  const editor = {
    selection: [],
    currentPage: { id: 'page-1', objects },
    currentPageId: 'page-1',
    comic: { page: { width: 1240, height: 1754 } },
    view: {
      canvas: canvasEvents ? fabricCanvas : { upperCanvasEl: canvasEl },
      pageToScreen: ({ x, y }) => ({
        x: page.left + (x / 1240) * page.width,
        y: page.top + (y / 1754) * page.height,
      }),
    },
    on(name, fn) {
      if (!listeners.has(name)) listeners.set(name, new Set());
      listeners.get(name).add(fn);
      return () => listeners.get(name).delete(fn);
    },
    emit(name) {
      for (const fn of listeners.get(name) || []) fn();
    },
  };
  /** Fire a Fabric event, the way a drag in the canvas does. */
  editor.fabric = (name) => {
    for (const fn of handlers.get(name) || []) fn();
  };
  return { stage, canvasEl, editor, objects, handlers };
}

/**
 * Let the dock do its own next placement pass.
 *
 * The dock never lays itself out straight from an event: it queues the pass on
 * the next animation frame (nextFrame() in dock.js), and a frame is later than
 * a zero-second timeout (jsdom ticks a frame at ~16 ms), so waiting on a
 * timeout alone read the dock wherever the drag had left it. Waiting for the
 * frame the dock put its pass in, then a task so its MutationObserver has run,
 * is the dock's own order, and it does not assume how long either takes.
 */
async function settle() {
  await new Promise((done) => {
    if (typeof requestAnimationFrame === 'function') requestAnimationFrame(() => setTimeout(done, 0));
    else setTimeout(done, 0);
  });
}

describe('the dock itself', () => {
  /** @type {(() => void)[]} */
  const stops = [];

  afterEach(() => {
    while (stops.length) stops.pop()();
    document.body.innerHTML = '';
    document.body.classList.remove('drawing-on');
  });

  it('adopts a package panel without touching its class names or buttons', async () => {
    const { editor } = harness();
    const dock = setupDock(editor);
    stops.push(dock.destroy);

    const panel = document.createElement('div');
    panel.className = 'objects-bar';
    panel.hidden = true;
    panel.style.left = '400px';
    panel.style.top = '300px';
    const button = document.createElement('button');
    button.className = 'objects-button';
    button.textContent = '🔒 Lock';
    panel.append(button);
    document.body.append(panel);

    dock.add({ id: 'objects', title: '🧰 This thing', order: 10, element: panel });
    expect(currentDock()).toBe(dock);
    // Moved in, still the same element with the same class and button.
    expect(panel.parentElement.closest('.dock-section')).not.toBeNull();
    expect(panel.className).toContain('objects-bar');
    expect(panel.querySelector('.objects-button')).toBe(button);
    // Its old floating position is cleared.
    expect(panel.style.left).toBe('');
    expect(panel.style.top).toBe('');

    // Nothing is selected, so no section shows and the dock stays away.
    expect(dock.element.hidden).toBe(true);

    panel.hidden = false;
    editor.selection = ['object-1'];
    editor.emit('selection');
    await settle();
    dock.refresh();

    expect(dock.element.hidden).toBe(false);
    expect(dock.element.classList.contains('dock-side')).toBe(true);
    const section = dock.element.querySelector('.dock-section[data-section="objects"]');
    expect(section.hidden).toBe(false);
    expect(section.querySelector('.dock-section-head').textContent).toContain('This thing');
  });

  it('puts the object actions above the style controls', async () => {
    const { editor } = harness();
    const dock = setupDock(editor);
    stops.push(dock.destroy);
    editor.selection = ['object-1'];

    const style = document.createElement('div');
    style.className = 'captions-style';
    style.hidden = false;
    document.body.append(style);
    const actions = document.createElement('div');
    actions.className = 'objects-bar';
    actions.hidden = false;
    document.body.append(actions);

    // A package may add its panel before or after the other one.
    dock.add({ id: 'caption', title: '📝 Caption style', order: 25, element: style });
    dock.add({ id: 'objects', title: '🧰 This thing', order: 10, element: actions });
    dock.refresh();

    const order = [...dock.element.querySelectorAll('.dock-section')]
      .filter((s) => !s.hidden)
      .map((s) => s.dataset.section);
    expect(order).toEqual(['objects', 'caption']);
  });

  it('folds a section away, and opens it again when its panel comes back', async () => {
    const { editor } = harness();
    const dock = setupDock(editor);
    stops.push(dock.destroy);
    editor.selection = ['object-1'];

    const panel = document.createElement('div');
    panel.className = 'bubbles-pop';
    panel.hidden = false;
    document.body.append(panel);
    dock.add({ id: 'bubble', title: '💬 Bubble', order: 20, element: panel });
    dock.refresh();

    const head = dock.element.querySelector('.dock-section[data-section="bubble"] .dock-section-head');
    expect(head.getAttribute('aria-expanded')).toBe('true');
    head.click();
    expect(head.getAttribute('aria-expanded')).toBe('false');
    expect(panel.closest('.dock-section').classList.contains('is-closed')).toBe(true);

    // The panel goes away and comes back: its section opens for it again.
    panel.hidden = true;
    await settle();
    panel.hidden = false;
    await settle();
    expect(head.getAttribute('aria-expanded')).toBe('true');
  });

  it('hides while the child is drawing', async () => {
    const { editor } = harness();
    const dock = setupDock(editor);
    stops.push(dock.destroy);
    editor.selection = ['object-1'];
    const panel = document.createElement('div');
    panel.hidden = false;
    document.body.append(panel);
    dock.add({ id: 'objects', title: '🧰 This thing', order: 10, element: panel });
    dock.refresh();
    expect(dock.element.hidden).toBe(false);

    document.body.classList.add('drawing-on');
    dock.refresh();
    expect(dock.element.hidden).toBe(true);

    document.body.classList.remove('drawing-on');
    dock.refresh();
    expect(dock.element.hidden).toBe(false);
  });

  it('floats above or below the selected object when the page is Wide', async () => {
    const { editor } = harness({ page: WIDE_PAGE });
    editor.selection = ['object-1'];
    const dock = setupDock(editor);
    stops.push(dock.destroy);

    const panel = document.createElement('div');
    panel.hidden = false;
    document.body.append(panel);
    dock.add({ id: 'objects', title: '🧰 This thing', order: 10, element: panel });
    dock.refresh();

    expect(dock.element.classList.contains('dock-float')).toBe(true);
    const sheet = box(WIDE_PAGE.left, WIDE_PAGE.top, WIDE_PAGE.right, WIDE_PAGE.bottom);
    const selected = {
      left: WIDE_PAGE.left + (100 / 1240) * sheet.width,
      top: WIDE_PAGE.top + (100 / 1754) * sheet.height,
    };
    selected.right = selected.left + (300 / 1240) * sheet.width;
    selected.bottom = selected.top + (200 / 1754) * sheet.height;

    // jsdom has no layout, so read the box the dock set on the element.
    const at = (prop) => Number.parseFloat(dock.element.style[prop]);
    expect(at('left')).toBeGreaterThanOrEqual(STAGE.left + 8);
    expect(at('left') + at('width')).toBeLessThanOrEqual(1366 - 8);
    expect(at('top')).toBeGreaterThanOrEqual(STAGE.top + 8);
    expect(at('top') + at('maxHeight')).toBeLessThanOrEqual(STAGE.bottom - 8);
    const dockBox = box(at('left'), at('top'), at('left') + at('width'), at('top') + at('maxHeight'));
    expect(overlaps(dockBox, selected)).toBe(false);
  });

  /** The dock's box, from the styles it set (jsdom has no layout). */
  function dockBoxOf(dock) {
    const at = (prop) => Number.parseFloat(dock.element.style[prop]);
    return box(at('left'), at('top'), at('left') + at('width'), at('top') + at('maxHeight'));
  }

  it('measures a turned object by its turned box, not its upright one', async () => {
    const { editor, objects } = harness({ page: WIDE_PAGE });
    // A caption turned 45 degrees: its corners reach well past its page box.
    Object.assign(objects[0], { x: 200, y: 100, w: 400, h: 100, rotation: 45 });
    editor.selection = ['object-1'];
    const dock = setupDock(editor);
    stops.push(dock.destroy);

    const panel = document.createElement('div');
    panel.hidden = false;
    document.body.append(panel);
    dock.add({ id: 'objects', title: '🧰 This thing', order: 10, element: panel });
    dock.refresh();

    // The turned corners in page units, mapped the same way the app maps them.
    const cx = 200 + 400 / 2;
    const cy = 100 + 100 / 2;
    const turn = Math.PI / 4;
    const corners = [[200, 100], [600, 100], [600, 200], [200, 200]].map(([x, y]) => editor.view.pageToScreen({
      x: cx + (x - cx) * Math.cos(turn) - (y - cy) * Math.sin(turn),
      y: cy + (x - cx) * Math.sin(turn) + (y - cy) * Math.cos(turn),
    }));
    const turned = {
      left: Math.min(...corners.map((at) => at.x)),
      right: Math.max(...corners.map((at) => at.x)),
      top: Math.min(...corners.map((at) => at.y)),
      bottom: Math.max(...corners.map((at) => at.y)),
    };
    turned.width = turned.right - turned.left;
    turned.height = turned.bottom - turned.top;
    // The turned box is taller than the upright one, which is the point.
    expect(turned.bottom).toBeGreaterThan(WIDE_PAGE.top + (200 / 1754) * WIDE_PAGE.height + 20);
    expect(overlaps(dockBoxOf(dock), turned), 'the dock covers the turned caption').toBe(false);
  });

  it('measures a bubble by its tail, which reaches past its box', async () => {
    const { editor, objects } = harness({ page: WIDE_PAGE });
    Object.assign(objects[0], { x: 600, y: 200, w: 300, h: 120, tail: { x: 750, y: 440 } });
    editor.selection = ['object-1'];
    const dock = setupDock(editor);
    stops.push(dock.destroy);

    const panel = document.createElement('div');
    panel.hidden = false;
    document.body.append(panel);
    dock.add({ id: 'objects', title: '🧰 This thing', order: 10, element: panel });
    dock.refresh();

    const tip = editor.view.pageToScreen({ x: 750, y: 440 });
    const dockBox = dockBoxOf(dock);
    expect(dockBox.top, 'the dock starts below the tail').toBeGreaterThanOrEqual(tip.y);
  });

  it('steps away while an object is dragged and comes back when it is dropped', async () => {
    const { editor } = harness({ page: TALL_PAGE, canvasEvents: true });
    editor.selection = ['object-1'];
    const dock = setupDock(editor);
    stops.push(dock.destroy);

    const panel = document.createElement('div');
    panel.hidden = false;
    document.body.append(panel);
    dock.add({ id: 'objects', title: '🧰 This thing', order: 10, element: panel });
    dock.refresh();
    expect(dock.element.hidden).toBe(false);

    // A child drags the bubble: the dock gets out of the way of the pointer.
    editor.fabric('object:moving');
    expect(dock.element.hidden).toBe(true);
    dock.refresh();
    expect(dock.element.hidden, 'the dock stays away for the whole drag').toBe(true);

    editor.fabric('object:modified');
    await settle();
    expect(dock.element.hidden).toBe(false);
  });

  it('moves aside for the Story text panel instead of hiding behind it', async () => {
    const { editor } = harness({ page: TALL_PAGE });
    editor.selection = ['object-1'];
    const dock = setupDock(editor);
    stops.push(dock.destroy);

    const panel = document.createElement('div');
    panel.hidden = false;
    document.body.append(panel);
    dock.add({ id: 'objects', title: '🧰 This thing', order: 10, element: panel });

    // The Story text panel, drawn on the stage's right-hand strip.
    const story = document.createElement('div');
    story.className = 'captions-panel';
    story.getBoundingClientRect = () => STORY_PANEL;
    document.body.append(story);
    dock.refresh();

    expect(dock.element.hidden).toBe(false);
    const placed = dockBoxOf(dock);
    // The page stays uncovered on the right: the dock took the free left side.
    expect(placed.right).toBeLessThanOrEqual(TALL_PAGE.left);
    expect(overlaps(placed, STORY_PANEL), 'the dock covers the Story text panel').toBe(false);
  });
});

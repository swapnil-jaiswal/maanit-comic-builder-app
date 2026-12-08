// @vitest-environment jsdom
/**
 * The dock on a phone (src/ui/dock.js, phone piece "mob-dock").
 *
 * On a phone-sized screen the dock stops floating over the stage: in portrait
 * it is a bottom sheet at most 45% of the window tall, in landscape a right
 * drawer 280 px wide, and either way it takes its room *from the stage*, so the
 * page (and the selected thing on it) is refitted into what is left and can
 * never be under the sheet. These tests pin the geometry of that room
 * (phoneRoom), that the dock opens as a sheet with a one-row grab to tuck it,
 * that it says "comic:sheet-open" and stands aside for another sheet, and that
 * a laptop-sized screen keeps exactly the placement it had.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  phoneRoom, phoneTurn, setupDock, currentDock, PHONE_QUERY, PORTRAIT_QUERY,
  SHEET_SHARE, DRAWER_WIDTH, MIN_SHEET_H,
} from '../../src/ui/dock.js';

/** A box in the shape getBoundingClientRect() returns the useful part of. */
function box(left, top, right, bottom) {
  return { left, top, right, bottom, width: right - left, height: bottom - top };
}

/** Make the window look like a phone of this size, the way a browser reports it. */
function lookLikePhone({ width = 390, height = 844 } = {}) {
  Object.defineProperty(window, 'innerWidth', { value: width, configurable: true, writable: true });
  Object.defineProperty(window, 'innerHeight', { value: height, configurable: true, writable: true });
  const portrait = height >= width;
  window.matchMedia = (query) => ({
    media: query,
    matches: query === PHONE_QUERY || query.startsWith(PHONE_QUERY)
      ? true
      : (query === PORTRAIT_QUERY ? portrait : false),
    onchange: null,
    addEventListener() {},
    removeEventListener() {},
    addListener() {},
    removeListener() {},
    dispatchEvent() { return false; },
  });
}

/** Make the window look like the laptop: no phone query matches. */
function lookLikeLaptop() {
  Object.defineProperty(window, 'innerWidth', { value: 1366, configurable: true, writable: true });
  Object.defineProperty(window, 'innerHeight', { value: 768, configurable: true, writable: true });
  window.matchMedia = (query) => ({
    media: query,
    matches: false,
    onchange: null,
    addEventListener() {},
    removeEventListener() {},
    addListener() {},
    removeListener() {},
    dispatchEvent() { return false; },
  });
}

describe('phoneRoom: the room the sheet takes from the stage', () => {
  /** A 390x844 phone: the stage between the top bar and the bottom. */
  const PHONE_STAGE = box(0, 52, 390, 680);

  it('puts a portrait sheet at the bottom, at most 45% of the window tall', () => {
    const room = phoneRoom({ viewport: { width: 390, height: 844 }, stage: PHONE_STAGE });
    expect(room.mode).toBe('sheet');
    expect(room.left).toBe(0);
    expect(room.width).toBe(390);
    // The window height less the stage's own bottom: nothing is put over the
    // page strip or the shell's bottom bar.
    expect(room.bottom).toBe(844 - 680);
    expect(room.maxHeight).toBe(Math.round(844 * SHEET_SHARE));
    // It takes exactly its own height from the stage, so the page refits above
    // it: the sheet's top is the stage's new bottom.
    expect(room.marginBottom).toBe(room.height);
    expect(PHONE_STAGE.bottom - room.height).toBe(300);
  });

  it('takes only the room its own content needs', () => {
    const room = phoneRoom({ viewport: { width: 390, height: 844 }, stage: PHONE_STAGE, wantedHeight: 200 });
    expect(room.height).toBe(200);
    expect(room.marginBottom).toBe(200);
  });

  it('keeps a row of page above it, even on a very short window', () => {
    const stage = box(0, 40, 412, 500);
    const room = phoneRoom({ viewport: { width: 412, height: 500 }, stage });
    expect(room.maxHeight).toBeLessThanOrEqual(500 - 40 - 100);
    expect(room.marginBottom).toBeGreaterThanOrEqual(MIN_SHEET_H);
  });

  it('puts a landscape drawer on the right, 280 px wide', () => {
    const stage = box(56, 0, 844, 390);
    const room = phoneRoom({ viewport: { width: 844, height: 390 }, stage, kind: 'drawer' });
    expect(room.mode).toBe('drawer');
    expect(room.width).toBe(DRAWER_WIDTH);
    expect(room.left).toBe(844 - DRAWER_WIDTH);
    expect(room.top).toBe(0);
    expect(room.bottom).toBe(0);
    // It takes its own width from the stage, so the page moves left of it.
    expect(room.marginRight).toBe(DRAWER_WIDTH);
    expect(room.left + room.width).toBe(stage.right);
  });

  it('never covers the stage it made room for', () => {
    for (const [width, height] of [[390, 844], [412, 915], [360, 640]]) {
      const stage = box(0, 52, width, height - 164);
      const room = phoneRoom({ viewport: { width, height }, stage });
      const sheetTop = stage.bottom - room.height;
      // The stage may end at or above the sheet's top, never below it.
      expect(sheetTop).toBeGreaterThanOrEqual(stage.top);
      expect(room.marginBottom).toBe(stage.bottom - sheetTop);
    }
  });
});

describe('phoneTurn', () => {
  it('says which way up a phone is, and nothing on a laptop', () => {
    lookLikePhone({ width: 390, height: 844 });
    expect(phoneTurn()).toBe('portrait');
    lookLikePhone({ width: 844, height: 390 });
    expect(phoneTurn()).toBe('landscape');
    lookLikeLaptop();
    expect(phoneTurn()).toBe(null);
  });
});

/** A stage, a page element and an editor stub the dock can measure. */
function harness({ stage = box(0, 52, 390, 680), page = box(40, 80, 350, 670) } = {}) {
  document.body.innerHTML = '';
  const theStage = document.createElement('div');
  theStage.id = 'stage';
  theStage.getBoundingClientRect = () => {
    // The dock's own margin is real layout: report the stage as the browser
    // would, shorter by the room the sheet took.
    const bottom = Number.parseFloat(theStage.style.marginBottom) || 0;
    const right = Number.parseFloat(theStage.style.marginRight) || 0;
    return box(stage.left, stage.top, stage.right - right, stage.bottom - bottom);
  };
  const canvasEl = document.createElement('canvas');
  canvasEl.getBoundingClientRect = () => page;
  theStage.append(canvasEl);
  document.body.append(theStage);

  const listeners = new Map();
  const objects = [{ id: 'object-1', type: 'bubble', x: 100, y: 100, w: 300, h: 200 }];
  // The real editor has no setter either: every change goes through select(),
  // which says "selection". The stub does the same, so the dock sees a change
  // at the moment it happens and not only when its next pass runs.
  let picked = [];
  const editor = {
    get selection() { return [...picked]; },
    set selection(next) {
      picked = [...next];
      this.emit('selection');
    },
    currentPage: { id: 'page-1', objects },
    currentPageId: 'page-1',
    comic: { page: { width: 1240, height: 1754 } },
    view: {
      canvas: { upperCanvasEl: canvasEl, on() {}, off() {} },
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
  return { stage: theStage, canvasEl, editor, objects };
}

/** Let the dock do its own next placement pass (a frame, then a task). */
async function settle() {
  await new Promise((done) => {
    if (typeof requestAnimationFrame === 'function') requestAnimationFrame(() => setTimeout(done, 0));
    else setTimeout(done, 0);
  });
}

/** A panel for the dock to adopt, shown the way a package shows its own. */
function panelFor(className = 'objects-bar') {
  const panel = document.createElement('div');
  panel.className = className;
  panel.hidden = false;
  document.body.append(panel);
  return panel;
}

describe('the dock as a phone sheet', () => {
  /** @type {(() => void)[]} */
  const stops = [];

  beforeEach(() => {
    // The clock is faked: a press lasts a quarter of a second, and no test
    // should have to sit through that. `performance` goes with it, because the
    // press is judged on the moment a selection changes, and that is read with
    // performance.now() -- a reading that must not jump when the wall clock is
    // corrected, which jsdom's Date is.
    vi.useFakeTimers({ toFake: ['Date', 'performance'] });
  });

  afterEach(() => {
    vi.useRealTimers();
    while (stops.length) stops.pop()();
    document.body.innerHTML = '';
    document.body.classList.remove('drawing-on');
    lookLikeLaptop();
  });

  it('opens as a bottom sheet and gives the stage its height', async () => {
    lookLikePhone();
    const { editor, stage } = harness();
    const dock = setupDock(editor);
    stops.push(dock.destroy);

    editor.selection = ['object-1'];
    dock.add({ id: 'objects', title: '🧰 This thing', order: 10, element: panelFor() });
    dock.refresh();

    expect(dock.element.hidden).toBe(false);
    expect(dock.element.classList.contains('dock-sheet')).toBe(true);
    expect(dock.element.classList.contains('dock-side')).toBe(false);
    expect(dock.element.classList.contains('dock-float')).toBe(false);
    // The sheet spans the stage and sits at its bottom.
    expect(dock.element.style.left).toBe('0px');
    expect(dock.element.style.width).toBe('390px');
    expect(Number.parseFloat(dock.element.style.bottom)).toBe(844 - 680);
    // And the stage gave up exactly the sheet's height, so it refits above it.
    const gave = Number.parseFloat(stage.style.marginBottom);
    expect(gave).toBeGreaterThan(0);
    expect(Number.parseFloat(dock.element.style.maxHeight)).toBe(gave);
    expect(stage.style.marginRight).toBe('');
  });

  it('gives the stage its room back when nothing is selected', async () => {
    lookLikePhone();
    const { editor, stage } = harness();
    const dock = setupDock(editor);
    stops.push(dock.destroy);
    const panel = panelFor();
    editor.selection = ['object-1'];
    dock.add({ id: 'objects', title: '🧰 This thing', order: 10, element: panel });
    dock.refresh();
    expect(Number.parseFloat(stage.style.marginBottom)).toBeGreaterThan(0);

    panel.hidden = true;
    editor.selection = [];
    dock.refresh();
    expect(dock.element.hidden).toBe(true);
    expect(stage.style.marginBottom).toBe('');
  });

  it('tucks to one row from its grab, and opens again', async () => {
    lookLikePhone();
    const { editor } = harness();
    const dock = setupDock(editor);
    stops.push(dock.destroy);
    editor.selection = ['object-1'];
    dock.add({ id: 'objects', title: '🧰 This thing', order: 10, element: panelFor() });
    dock.refresh();

    const grab = dock.element.querySelector('.dock-grab');
    expect(grab, 'the sheet has a grab to tuck it').not.toBeNull();
    expect(grab.getAttribute('aria-expanded')).toBe('true');
    expect(dock.element.classList.contains('dock-tucked')).toBe(false);

    grab.click();
    await settle();
    expect(dock.element.classList.contains('dock-tucked')).toBe(true);
    expect(grab.getAttribute('aria-expanded')).toBe('false');
    expect(dock.element.hidden).toBe(false);

    grab.click();
    await settle();
    expect(dock.element.classList.contains('dock-tucked')).toBe(false);
    expect(grab.getAttribute('aria-expanded')).toBe('true');
  });

  it('is a drawer on the right when the phone is on its side', async () => {
    lookLikePhone({ width: 844, height: 390 });
    const { editor, stage } = harness({ stage: box(56, 0, 844, 390) });
    const dock = setupDock(editor);
    stops.push(dock.destroy);
    editor.selection = ['object-1'];
    dock.add({ id: 'objects', title: '🧰 This thing', order: 10, element: panelFor() });
    dock.refresh();

    expect(dock.element.classList.contains('dock-drawer')).toBe(true);
    expect(dock.element.classList.contains('dock-sheet')).toBe(false);
    expect(Number.parseFloat(dock.element.style.width)).toBe(DRAWER_WIDTH);
    expect(Number.parseFloat(dock.element.style.left)).toBe(844 - DRAWER_WIDTH);
    // The stage gave up the drawer's width, never its height.
    expect(Number.parseFloat(stage.style.marginRight)).toBe(DRAWER_WIDTH);
    expect(stage.style.marginBottom).toBe('');
  });

  it('says "comic:sheet-open" once, and stands aside for another sheet', async () => {
    lookLikePhone();
    const { editor } = harness();
    const dock = setupDock(editor);
    stops.push(dock.destroy);
    const heard = [];
    const listen = (event) => heard.push(`${event.type}:${event.detail && event.detail.id}`);
    window.addEventListener('comic:sheet-open', listen);
    window.addEventListener('comic:sheet-close', listen);
    stops.push(() => {
      window.removeEventListener('comic:sheet-open', listen);
      window.removeEventListener('comic:sheet-close', listen);
    });

    editor.selection = ['object-1'];
    dock.add({ id: 'objects', title: '🧰 This thing', order: 10, element: panelFor() });
    dock.refresh();
    await settle();
    dock.refresh();
    // One announcement, however often the dock lays itself out again.
    expect(heard.filter((line) => line.endsWith(':dock'))).toHaveLength(1);

    // The pages tray opens: only one sheet at a time, so the dock goes.
    document.dispatchEvent(new CustomEvent('comic:sheet-open', { detail: { id: 'pages' } }));
    dock.refresh();
    expect(dock.element.hidden).toBe(true);
    expect(heard.some((line) => line.includes(':dock'))).toBe(true);

    // A new selection brings it back -- once the press that opened the sheet is
    // over, which is a quarter of a second, not one pass.
    vi.advanceTimersByTime(300);
    editor.selection = ['object-2'];
    dock.refresh();
    expect(dock.element.hidden).toBe(false);
  });

  it('says a sheet press is running while it is, and stops saying it when the sheet closes', async () => {
    // The word is the page's clock for the press's quarter second: a check that
    // tapped early would be tapping inside the moment the other sheet owns.
    // The dock wears it from the announce to the close, and no longer.
    lookLikePhone();
    const { editor } = harness();
    const dock = setupDock(editor);
    stops.push(dock.destroy);

    editor.selection = ['object-1'];
    dock.add({ id: 'objects', title: '🧰 This thing', order: 10, element: panelFor() });
    dock.refresh();
    await settle();
    expect(dock.element.dataset.sheetPress).toBeUndefined();

    document.dispatchEvent(new CustomEvent('comic:sheet-open', { detail: { id: 'pages' } }));
    dock.refresh();
    expect(dock.element.hidden).toBe(true);
    expect(dock.element.dataset.sheetPress, 'the dock says the press is still running').toBe('1');

    document.dispatchEvent(new CustomEvent('comic:sheet-close', { detail: { id: 'pages' } }));
    await settle();
    expect(dock.element.dataset.sheetPress, 'and takes the word off when the sheet goes').toBeUndefined();
    expect(dock.element.hidden).toBe(false);
  });

  it('does not leap back over a sheet for a selection made before it opened', async () => {
    // The child picks a thing in the same moment she presses Pages. If the
    // dock's pass has not caught up yet, that older selection must not count as
    // "a new selection": reading it as one took the screen back from the tray a
    // frame after it opened, which is a press that appears to do nothing.
    lookLikePhone();
    const { editor } = harness();
    const dock = setupDock(editor);
    stops.push(dock.destroy);
    const heard = [];
    const listen = (event) => heard.push(`${event.type}:${event.detail && event.detail.id}`);
    window.addEventListener('comic:sheet-open', listen);
    stops.push(() => window.removeEventListener('comic:sheet-open', listen));

    dock.add({ id: 'objects', title: '🧰 This thing', order: 10, element: panelFor() });
    editor.selection = ['object-1'];
    // Pages opens before the dock has laid that selection out once.
    document.dispatchEvent(new CustomEvent('comic:sheet-open', { detail: { id: 'pages' } }));
    dock.refresh();
    expect(dock.element.hidden).toBe(true);
    expect(heard.filter((line) => line.endsWith(':dock'))).toHaveLength(0);
  });

  it('keeps the screen for a sheet whose own press moves the selection', async () => {
    // A sheet can change the selection itself in the very press that opened
    // it: the tray clears what the page being left had selected, and a
    // captions sheet selects the caption it just added. That selection is the
    // sheet's doing, not the child picking something new, so it must not take
    // the screen back from the sheet a frame after it opened -- the press
    // would look like it did nothing.
    lookLikePhone();
    const { editor } = harness();
    const dock = setupDock(editor);
    stops.push(dock.destroy);
    const heard = [];
    const listen = (event) => heard.push(`${event.type}:${event.detail && event.detail.id}`);
    window.addEventListener('comic:sheet-open', listen);
    window.addEventListener('comic:sheet-close', listen);
    stops.push(() => {
      window.removeEventListener('comic:sheet-open', listen);
      window.removeEventListener('comic:sheet-close', listen);
    });

    editor.selection = ['object-1'];
    dock.add({ id: 'objects', title: '🧰 This thing', order: 10, element: panelFor() });
    dock.refresh();
    await settle();
    dock.refresh();
    expect(dock.element.hidden).toBe(false);

    // Pages opens, and its own handler moves the selection in that same press,
    // after the dock has already laid itself out once. One pass was as long as
    // the old guard lasted, so that pass spent it and this pick -- the sheet's
    // own, not the child's -- took the screen straight back.
    document.dispatchEvent(new CustomEvent('comic:sheet-open', { detail: { id: 'pages' } }));
    await dock.refresh();
    editor.selection = ['object-2'];
    await dock.refresh();
    expect(dock.element.hidden).toBe(true);
    // Nor does a second slow pass inside the same press: the selection is still
    // the sheet's doing until the press itself is over.
    editor.selection = [];
    await dock.refresh();
    expect(dock.element.hidden).toBe(true);
    expect(heard.filter((line) => line.startsWith('comic:sheet-open:dock'))).toHaveLength(1);

    // A press of the child's own, after that quarter of a second, still brings
    // the dock back: the sheet has had its turn.
    vi.advanceTimersByTime(300);
    editor.selection = ['object-3'];
    await dock.refresh();
    expect(dock.element.hidden).toBe(false);
  });

  it('keeps the sheet\'s own pick even when the dock first looks at it late', async () => {
    // The window after a sheet announces itself is a moment, not a number of
    // passes. On a busy machine the dock's next layout can run 300 ms after the
    // sheet opened: by then the window is over, but the selection was made
    // inside it, in the same press. Judged when the dock finally looks, that
    // pick looked like the child's own and the dock reopened over the sheet.
    lookLikePhone();
    const { editor } = harness();
    const dock = setupDock(editor);
    stops.push(dock.destroy);

    editor.selection = ['object-1'];
    dock.add({ id: 'objects', title: '🧰 This thing', order: 10, element: panelFor() });
    dock.refresh();
    expect(dock.element.hidden).toBe(false);

    // Pages opens, and its own handler moves the selection in the same press...
    document.dispatchEvent(new CustomEvent('comic:sheet-open', { detail: { id: 'pages' } }));
    editor.selection = ['object-2'];
    // ...but the dock does not get to look until a third of a second later.
    vi.advanceTimersByTime(300);
    await dock.refresh();
    expect(dock.element.hidden).toBe(true);
  });

  it('brings the dock back for the child\'s own pick once the press is over', async () => {
    lookLikePhone();
    const { editor } = harness();
    const dock = setupDock(editor);
    stops.push(dock.destroy);

    editor.selection = ['object-1'];
    dock.add({ id: 'objects', title: '🧰 This thing', order: 10, element: panelFor() });
    dock.refresh();
    document.dispatchEvent(new CustomEvent('comic:sheet-open', { detail: { id: 'pages' } }));
    await dock.refresh();
    expect(dock.element.hidden).toBe(true);

    // The press is over, so the next pick is the child's, and hers to see.
    vi.advanceTimersByTime(300);
    editor.selection = ['object-2'];
    await dock.refresh();
    expect(dock.element.hidden).toBe(false);
  });
});

describe('the dock on a laptop screen', () => {
  /** @type {(() => void)[]} */
  const stops = [];

  afterEach(() => {
    while (stops.length) stops.pop()();
    document.body.innerHTML = '';
    lookLikeLaptop();
  });

  it('keeps today\'s placement, with no grab and no room taken from the stage', () => {
    lookLikeLaptop();
    const { editor, stage } = harness({ stage: box(170, 52, 1366, 652), page: box(568, 60, 977, 646) });
    const dock = setupDock(editor);
    stops.push(dock.destroy);
    expect(currentDock()).toBe(dock);

    editor.selection = ['object-1'];
    dock.add({ id: 'objects', title: '🧰 This thing', order: 10, element: panelFor() });
    dock.refresh();

    expect(dock.element.hidden).toBe(false);
    expect(dock.element.classList.contains('dock-side')).toBe(true);
    expect(dock.element.querySelector('.dock-grab')).toBeNull();
    expect(stage.style.marginBottom).toBe('');
    expect(stage.style.marginRight).toBe('');
  });

  it('never says a sheet press is running: the laptop gets no new word', () => {
    // `data-sheet-press` is a phone thing: it tells a phone check when the
    // quarter-second a sheet owns is over. The laptop has no sheets, and a new
    // attribute on its dock is a change the laptop must not have.
    lookLikeLaptop();
    const { editor } = harness();
    const dock = setupDock(editor);
    stops.push(dock.destroy);
    editor.selection = ['object-1'];
    dock.add({ id: 'objects', title: '🧰 This thing', order: 10, element: panelFor() });
    dock.refresh();

    document.dispatchEvent(new CustomEvent('comic:sheet-open', { detail: { id: 'pages' } }));
    expect(dock.element.dataset.sheetPress).toBeUndefined();
  });
});

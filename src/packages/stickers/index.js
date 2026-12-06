/**
 * Block stickers picker (piece 15, plan "block-world sticker pack").
 *
 * One toolbar button opens a popover with six tabs — blocks, gems, tools,
 * critters, food and effects. Each tab is a grid of 72 px thumbnails filled the
 * first time the tab is opened, so the picker never fetches 48 pictures up
 * front. Tapping a thumbnail adds one sticker object whose `assetRef` points
 * into the block pack, through addObject(), so the whole tap is one undo step.
 *
 * Ids, labels, file names and counts all come from the pack index
 * (public/packs/<pack>/pack.json), because the art is redrawn and renamed by
 * other agents. Nothing here hard-codes a sticker.
 *
 * The app loads every package under src/packages/ by itself (src/core/packages.js),
 * so this file is the whole registration log for the tool.
 */
import { registry } from '../../core/registry.js';
import { createObject } from '../../format/comic.js';
import { addObject } from '../../core/edits.js';
import { loadPack } from '../../assets/packs.js';
import { effectivePanels } from '../panels/effective.js';
import './stickers.css';

/** The pack this picker shows. Its index is read at open time. */
const PACK_ID = 'blockworld-stickers';

/** The longest side of a sticker, in page units. */
const LONG_SIDE = 200;

/**
 * The six tabs, in the order a child sees them. `tag` is the pack tag whose
 * stickers the tab shows; `icon` is the one emoji on its button.
 */
const TABS = Object.freeze([
  Object.freeze({ tag: 'blocks', label: 'Blocks', icon: '🧱' }),
  Object.freeze({ tag: 'ores', label: 'Gems', icon: '💎' }),
  Object.freeze({ tag: 'tools', label: 'Tools', icon: '⛏️' }),
  Object.freeze({ tag: 'critters', label: 'Critters', icon: '🐾' }),
  Object.freeze({ tag: 'food', label: 'Food', icon: '🍎' }),
  Object.freeze({ tag: 'effects', label: 'Effects', icon: '✨' }),
]);

/** @type {null | { open: () => void, close: () => void, toggle: () => void, destroy: () => void }} */
let ui = null;

/**
 * The stickers of one tab, in pack order.
 * @param {object} pack a validated pack index
 * @param {string} tag
 * @returns {object[]}
 */
function itemsOf(pack, tag) {
  return pack.items.filter((item) => item.kind === 'sticker' && Array.isArray(item.tags) && item.tags.includes(tag));
}

/**
 * The frame a new sticker should land in: the panel of the selected object, or
 * the panel the selected object sits in, or the first panel of the page, or the
 * whole page when it has no frames at all.
 * @param {import('../../core/editor.js').Editor} editor
 * @returns {{ id: string | null, x: number, y: number, w: number, h: number }}
 */
function targetFrame(editor) {
  const page = editor.currentPage;
  const pageSize = editor.comic.page;
  const frames = effectivePanels(editor.comic, page);
  if (!frames.length) return { id: null, x: 0, y: 0, w: pageSize.width, h: pageSize.height };
  const chosen = new Set(editor.selection);
  const inside = (frame, x, y) => x >= frame.x && x <= frame.x + frame.w && y >= frame.y && y <= frame.y + frame.h;
  for (const object of page.objects) {
    if (!chosen.has(object.id)) continue;
    if (object.panelId) {
      const own = frames.find((f) => f.id === object.panelId);
      if (own) return own;
    }
    const cx = object.x + object.w / 2;
    const cy = object.y + object.h / 2;
    const hit = frames.find((f) => inside(f, cx, cy));
    if (hit) return hit;
  }
  return frames[0];
}

/** How far a sticker steps aside when the last one landed on the same spot. */
const STEP = 16;

/**
 * Drop one sticker into the middle of the target frame, as one undo step.
 *
 * Repeated taps used to put every sticker in exactly the same place, so a
 * child tapping six stickers saw nothing happen. `last` is where the previous
 * sticker of this picker went: when the middle of the frame is still that
 * spot, the new one steps STEP right and down, and the next tap steps again.
 *
 * @param {import('../../core/editor.js').Editor} editor
 * @param {object} item a pack item
 * @param {{ panelId: string | null, x: number, y: number } | null} [last]
 * @returns {{ panelId: string | null, x: number, y: number }} where it landed
 */
function addSticker(editor, item, last = null) {
  const frame = targetFrame(editor);
  const side = Math.max(Number(item.width) || LONG_SIDE, Number(item.height) || LONG_SIDE);
  const scale = LONG_SIDE / side;
  const w = Math.round((Number(item.width) || LONG_SIDE) * scale);
  const h = Math.round((Number(item.height) || LONG_SIDE) * scale);
  let x = Math.round(frame.x + (frame.w - w) / 2);
  let y = Math.round(frame.y + (frame.h - h) / 2);
  if (last && last.panelId === frame.id && x <= last.x && y <= last.y) {
    const stepX = last.x + STEP;
    const stepY = last.y + STEP;
    // Keep stepping while there is room, so taps three, four and five fan out
    // instead of bouncing back to the middle; once the step would leave the
    // frame, start again from the middle.
    if (stepX >= frame.x && stepY >= frame.y && stepX + w <= frame.x + frame.w && stepY + h <= frame.y + frame.h) {
      x = stepX;
      y = stepY;
    }
  }
  const object = createObject('sticker', {
    assetRef: `${PACK_ID}/${item.id}`,
    x,
    y,
    w,
    h,
    panelId: frame.id,
  });
  editor.stack.execute(addObject(editor.comic, editor.currentPageId, object));
  editor.select([object.id]);
  // Say what the tap did, with the page's real object count, so a test (or a
  // grown-up's log) can see the sticker is on the page and not just in a menu.
  document.dispatchEvent(new CustomEvent('block-sticker-added', {
    detail: {
      id: object.id,
      assetRef: object.assetRef,
      x: object.x,
      y: object.y,
      count: editor.currentPage.objects.length,
    },
  }));
  return { panelId: frame.id, x: object.x, y: object.y };
}

/** @param {string} label @param {string} className */
function makeButton(label, className) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = className;
  button.textContent = label;
  return button;
}

/**
 * Build the picker once for this editor.
 * @param {import('../../core/editor.js').Editor} editor
 * @returns {{ open: () => void, close: () => void, toggle: () => void, destroy: () => void }}
 */
function createPicker(editor) {
  const pop = document.createElement('div');
  pop.className = 'stickers-pop';
  pop.hidden = true;
  pop.setAttribute('role', 'dialog');
  pop.setAttribute('aria-label', '🧊 Block stickers');

  const head = document.createElement('div');
  head.className = 'stickers-head';
  const title = document.createElement('strong');
  title.textContent = '🧊 Block stickers';
  const close = makeButton('✖', 'stickers-close');
  close.setAttribute('aria-label', 'Close');
  head.append(title, close);

  const tabRow = document.createElement('div');
  tabRow.className = 'stickers-tabs';
  tabRow.setAttribute('role', 'tablist');
  tabRow.setAttribute('aria-label', 'Sticker groups');

  const body = document.createElement('div');
  body.className = 'stickers-body';

  pop.append(head, tabRow, body);
  document.body.append(pop);

  /** @type {object | null} */
  let pack = null;
  /** Tab panels built so far, by tag. @type {Map<string, HTMLElement>} */
  const grids = new Map();
  /** @type {Map<string, HTMLButtonElement>} */
  const tabButtons = new Map();
  /** Where the last sticker of this picker went, so the next one steps aside. */
  /** @type {{ panelId: string | null, x: number, y: number } | null} */
  let lastDrop = null;

  /** @param {string} message */
  function showMessage(message) {
    body.textContent = message;
  }

  /** Fill one tab's grid the first time it is shown. */
  function fillGrid(tag) {
    if (grids.has(tag)) return grids.get(tag);
    const grid = document.createElement('div');
    grid.className = 'stickers-grid';
    const tab = TABS.find((t) => t.tag === tag);
    grid.setAttribute('role', 'group');
    grid.setAttribute('aria-label', `${tab ? tab.label : tag} stickers`);
    for (const item of itemsOf(/** @type {object} */ (pack), tag)) {
      const button = makeButton('', 'stickers-thumb');
      button.dataset.item = item.id;
      const img = document.createElement('img');
      img.src = `${import.meta.env.BASE_URL}packs/${PACK_ID}/${item.file}`;
      img.alt = '';
      img.width = 72;
      img.height = 72;
      img.loading = 'lazy';
      button.setAttribute('aria-label', item.label || item.id);
      button.title = item.label || item.id;
      button.append(img);
      button.addEventListener('click', () => {
        // Close first, so the child sees the sticker they just added instead
        // of the picker sitting on top of the middle of the page.
        lastDrop = addSticker(editor, item, lastDrop);
        close_();
      });
      grid.append(button);
    }
    grids.set(tag, grid);
    body.append(grid);
    return grid;
  }

  /** @param {string} tag */
  function showTab(tag) {
    for (const [t, grid] of grids) grid.hidden = t !== tag;
    for (const [t, button] of tabButtons) button.setAttribute('aria-selected', String(t === tag));
    body.textContent = '';
    body.append(fillGrid(tag));
  }

  function buildTabs() {
    for (const tab of TABS) {
      const count = itemsOf(/** @type {object} */ (pack), tab.tag).length;
      const button = makeButton(`${tab.icon} ${tab.label} ${count}`, 'stickers-tab');
      button.setAttribute('role', 'tab');
      button.dataset.tag = tab.tag;
      button.setAttribute('aria-selected', 'false');
      button.addEventListener('click', () => showTab(tab.tag));
      tabButtons.set(tab.tag, button);
      tabRow.append(button);
    }
  }

  function onKey(e) {
    if (e.key === 'Escape' && !pop.hidden) {
      e.stopPropagation();
      close_();
    }
  }

  function close_() {
    if (pop.hidden) return;
    pop.hidden = true;
    document.removeEventListener('keydown', onKey, true);
  }

  async function open_() {
    if (!pop.hidden) return;
    pop.hidden = false;
    document.addEventListener('keydown', onKey, true);
    if (pack) return;
    showMessage('Loading stickers…');
    try {
      pack = await loadPack(PACK_ID);
      body.textContent = '';
      buildTabs();
      const first = TABS.find((t) => itemsOf(pack, t.tag).length) || TABS[0];
      showTab(first.tag);
    } catch (error) {
      console.warn('Block stickers could not be loaded:', error);
      showMessage('The block stickers are not here right now.');
    }
  }

  close.addEventListener('click', close_);

  return {
    open: () => { open_().catch((e) => console.warn(e)); },
    close: close_,
    toggle: () => { if (pop.hidden) open_().catch((e) => console.warn(e)); else close_(); },
    destroy: () => {
      document.removeEventListener('keydown', onKey, true);
      pop.remove();
    },
  };
}

registry.register({
  id: 'block-stickers',
  label: 'Block stickers',
  icon: '🧊',
  group: 'add',
  order: 60,
  oneShot: true,
  activate() {
    if (ui) ui.toggle();
  },
});

/**
 * Build the picker once the editor exists.
 * @param {import('../../core/editor.js').Editor} editor
 * @returns {() => void}
 */
export function setup(editor) {
  ui = createPicker(editor);
  return () => {
    if (ui) {
      ui.destroy();
      ui = null;
    }
  };
}

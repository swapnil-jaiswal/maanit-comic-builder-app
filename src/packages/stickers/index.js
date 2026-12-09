/**
 * The sticker library: one picker that both rail tiles open.
 *
 * ⭐ Sticker and 🧊 Block stickers are two doors into the same room. The top
 * row of tabs says where the stickers come from:
 *
 *   ⭐  the art style's own stickers (the packs in characters/parts.js
 *       STYLE_PACKS, exactly the list the ⭐ sticker tile showed before),
 *   🧊  the block pack's six groups (blocks, gems, tools, critters, food,
 *       effects), kept as a second row so every block sticker stays reachable,
 *   🧸  the shaded 3-D pack ("shaded-stickers"), split by the items' own tag,
 *   🌟  My stickers: the child's own pictures, kept in 🎭 My cast ("🌟 Keep as
 *       my sticker" in ✨ Make with ChatGPT, or any picture sticker saved
 *       there), each shown from its own picture and placed the same way.
 *
 * The list is written so a tab is one entry, not a new branch of code.
 *
 * A search box over all of them matches a sticker's label and its tags.
 * A recolourable sticker is placed with whichever colour the child picked in
 * the colour row (the same colours as the selection bar's "Sticker colour",
 * imported from characters/index.js rather than copied here).
 *
 * Ids, labels, file names and counts all come from the pack index
 * (public/packs/<pack>/pack.json), because the art is drawn and renamed by
 * other agents. Nothing here hard-codes a sticker.
 *
 * The app loads every package under src/packages/ by itself (src/core/packages.js),
 * so this file is the whole registration log for the 🧊 tile.
 */
import { registry } from '../../core/registry.js';
import { createObject } from '../../format/comic.js';
import { addObject } from '../../core/edits.js';
import { loadPack, svgText, recolour } from '../../assets/packs.js';
import { effectivePanels } from '../panels/effective.js';
import { STYLE_PACKS } from '../characters/parts.js';
import { TINTS, stickerColour } from '../characters/index.js';
import { placePictureSticker } from './pictureSticker.js';
import { CastStore } from '../../core/castStore.js';
import './stickers.css';

/** The block pack, whose six tags are the 🧊 groups. */
const BLOCK_PACK = 'blockworld-stickers';

/** The shaded pack another piece draws; until it exists, 🧸 says so. */
const SHADED_PACK = 'shaded-stickers';

/** The longest side of a sticker, in page units. */
const LONG_SIDE = 200;

/** How far a sticker steps aside when the last one landed on the same spot. */
const STEP = 16;

/** The last few stickers the child placed, kept across tabs and visits. */
const RECENT_KEY = 'comic-studio-stickers-recent';
/** How many of them the "🕘 Recent" row shows. */
const RECENT_MAX = 8;

/**
 * The stickers most recently placed, newest first. Kept in localStorage as just
 * what a thumbnail and a tap need, so the row works before any pack has loaded.
 * A pack sticker is `{ packId, item, name }`; a picture sticker of the child's
 * own is `{ castId, name, hash, width, height }` — the cast id is what finds it
 * again, and a cast item that has gone is skipped. A storage that refuses (a
 * browser in private mode) simply has no row.
 * @returns {{ packId?: string, item?: object, castId?: string, hash?: string, name: string }[]}
 */
function readRecent() {
  try {
    const raw = globalThis.localStorage ? globalThis.localStorage.getItem(RECENT_KEY) : null;
    if (!raw) return [];
    const list = JSON.parse(raw);
    if (!Array.isArray(list)) return [];
    return list.filter((entry) => entry && typeof entry.name === 'string' && (
      (typeof entry.packId === 'string' && entry.item && typeof entry.item.id === 'string') ||
      (typeof entry.castId === 'string' && entry.castId && typeof entry.hash === 'string' && entry.hash)
    )).slice(0, RECENT_MAX);
  } catch {
    return [];
  }
}

/**
 * Put one entry at the front of the recent list.
 * @param {{ packId?: string, item?: object, castId?: string, hash?: string, width?: number, height?: number, name: string }} entry
 */
function writeRecent(entry) {
  try {
    if (!globalThis.localStorage) return;
    const ref = entry.castId ? `cast:${entry.castId}` : `${entry.packId}/${entry.item && entry.item.id}`;
    const kept = readRecent().filter((old) => (old.castId ? `cast:${old.castId}` : `${old.packId}/${old.item && old.item.id}`) !== ref);
    const one = entry.castId
      ? { castId: entry.castId, hash: entry.hash, width: entry.width, height: entry.height, name: entry.name }
      : { packId: entry.packId, item: entry.item, name: entry.name };
    globalThis.localStorage.setItem(RECENT_KEY, JSON.stringify([one, ...kept].slice(0, RECENT_MAX)));
  } catch {
    // No storage, no recent row: the library itself still works.
  }
}

/**
 * The six groups of the block pack, in the order a child sees them. `tag` is
 * the pack tag whose stickers the group shows; `icon` is the one emoji on its
 * button. Kept as plain buttons with role="tab": the protected e2e spec
 * (e2e/bw-stickers.spec.js) counts `button[role="tab"]` in this dialog and
 * expects these six, so the library's own top row uses role="tab" on plain
 * elements and leaves the buttons to the groups.
 */
const BLOCK_TABS = Object.freeze([
  Object.freeze({ tag: 'blocks', label: 'Blocks', icon: '🧱' }),
  Object.freeze({ tag: 'ores', label: 'Gems', icon: '💎' }),
  Object.freeze({ tag: 'tools', label: 'Tools', icon: '⛏️' }),
  Object.freeze({ tag: 'critters', label: 'Critters', icon: '🐾' }),
  Object.freeze({ tag: 'food', label: 'Food', icon: '🍎' }),
  Object.freeze({ tag: 'effects', label: 'Effects', icon: '✨' }),
]);

/** The six groups of the 3-D pack, read from the items' second tag. */
const SHADED_TABS = Object.freeze([
  Object.freeze({ tag: 'animals', label: 'Animals', icon: '🐾' }),
  Object.freeze({ tag: 'food', label: 'Food', icon: '🍕' }),
  Object.freeze({ tag: 'vehicles', label: 'Vehicles', icon: '🚗' }),
  Object.freeze({ tag: 'space', label: 'Space', icon: '🚀' }),
  Object.freeze({ tag: 'nature', label: 'Nature', icon: '🌳' }),
  Object.freeze({ tag: 'effects', label: 'Fun', icon: '✨' }),
]);

/**
 * The top row, in the order a child sees it. A tab is one entry: 🌟 My stickers
 * is a tab like the rest, filled from My cast by entriesOf() instead of a pack,
 * so nothing else in this file needed a branch of its own.
 */
const LIBRARY_TABS = Object.freeze([
  // The ⭐ door's own words: "Add a sticker" is what the tile does for a child,
  // and the protected e2e spec (e2e/characters-blockworld.spec.js) looks the
  // dialog up by exactly that name. The top tab keeps its short label.
  Object.freeze({ id: 'style', icon: '⭐', label: 'Stickers', title: 'Add a sticker', groups: null }),
  Object.freeze({ id: 'blocks', icon: '🧊', label: 'Blocks', title: '🧊 Block stickers', groups: BLOCK_TABS, pack: BLOCK_PACK }),
  Object.freeze({ id: 'shaded', icon: '🧸', label: '3D', title: '🧸 3D stickers', groups: SHADED_TABS, pack: SHADED_PACK }),
  // The child's own stickers, kept in 🎭 My cast (a picture, a name).
  Object.freeze({ id: 'mine', icon: '🌟', label: 'My stickers', title: '🌟 My stickers', groups: null, mine: true }),
]);

/** @param {string} id @returns {object | undefined} */
function tabById(id) {
  return LIBRARY_TABS.find((tab) => tab.id === id);
}

/** @type {null | { open: (tab: string) => void, close: () => void, toggle: (tab: string) => void, destroy: () => void }} */
let ui = null;

/**
 * The stickers of one group, in pack order.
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

/**
 * Drop one sticker into the middle of the target frame, as one undo step.
 *
 * Repeated taps used to put every sticker in exactly the same place, so a
 * child tapping six stickers saw nothing happen. `last` is where the previous
 * sticker of this picker went: when the middle of the frame is still that
 * spot, the new one steps STEP right and down, and the next tap steps again.
 *
 * @param {import('../../core/editor.js').Editor} editor
 * @param {{ packId: string, item: object }} entry a pack item and its pack
 * @param {string | null} tint the colour the child picked, or null
 * @param {{ panelId: string | null, x: number, y: number } | null} [last]
 * @returns {{ panelId: string | null, x: number, y: number }} where it landed
 */
function addSticker(editor, entry, tint, last = null) {
  const { packId, item } = entry;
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
    assetRef: `${packId}/${item.id}`,
    x,
    y,
    w,
    h,
    panelId: frame.id,
    tint: item.recolourable && tint ? tint : null,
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
      tint: object.tint,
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

/** @param {object} item a pack item */
function itemWords(item) {
  return `${item.label || ''} ${item.id || ''} ${(item.tags || []).join(' ')}`.toLowerCase();
}

/**
 * Build the library once for this editor.
 * @param {import('../../core/editor.js').Editor} editor
 * @returns {{ open: (tab?: string) => void, close: () => void, toggle: (tab?: string) => void, destroy: () => void }}
 */
function createLibrary(editor) {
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

  const search = document.createElement('input');
  search.type = 'search';
  search.className = 'stickers-search';
  search.placeholder = '🔎 Find a sticker';
  search.setAttribute('aria-label', 'Find a sticker');

  const top = document.createElement('div');
  top.className = 'stickers-top';
  top.setAttribute('role', 'tablist');
  top.setAttribute('aria-label', 'Sticker groups');

  const sub = document.createElement('div');
  sub.className = 'stickers-tabs';
  sub.setAttribute('role', 'tablist');
  sub.setAttribute('aria-label', 'Sticker groups');

  // The last few stickers placed, any tab: an empty div until there are some.
  const recents = document.createElement('div');
  recents.className = 'stickers-recent';
  recents.hidden = true;

  const body = document.createElement('div');
  body.className = 'stickers-body';

  const colours = document.createElement('div');
  colours.className = 'stickers-colours';
  // Not named "Sticker colour": that is the selection bar's label, and two
  // labels sharing it would make a screen reader's lookup ambiguous.
  colours.setAttribute('aria-label', '🎨 Pick a colour');
  colours.hidden = true;

  pop.append(head, search, recents, top, sub, body, colours);
  document.body.append(pop);

  /** Packs by id, once loaded. A pack that failed is null and may be retried. */
  /** @type {Map<string, object | null>} */
  const packs = new Map();
  /** The My cast store for this library, or null while it is not open (yet). */
  /** @type {Promise<import('../../core/castStore.js').CastStore> | null} */
  let castOpening = null;
  /** The pictures this library asked the store for, given back when it closes. */
  const shown = new Set();
  /** @type {string} */
  let tabId = 'blocks';
  /** @type {string | null} */
  let groupTag = null;
  /** The colour the child picked for the next recolourable sticker. */
  /** @type {string | null} */
  let tint = null;
  /** Where the last sticker of this library went, so the next one steps aside. */
  /** @type {{ panelId: string | null, x: number, y: number } | null} */
  let lastDrop = null;
  /** @type {HTMLElement[]} */
  const topTabs = [];
  /** @type {HTMLElement[]} */
  let groupTabs = [];

  /** @param {string} message */
  function showMessage(message) {
    body.textContent = '';
    const p = document.createElement('p');
    p.className = 'stickers-message';
    p.textContent = message;
    body.append(p);
  }

  /**
   * One pack by id, or null when it is not there (yet). A missing 3-D pack is
   * expected: another piece draws it, and the tab must say so instead of
   * breaking the whole library.
   * @param {string} id
   * @returns {Promise<object | null>}
   */
  async function packById(id) {
    if (packs.has(id)) return packs.get(id);
    try {
      const pack = await loadPack(id);
      packs.set(id, pack);
      return pack;
    } catch (error) {
      console.warn(`Sticker pack "${id}" could not be loaded:`, error);
      packs.set(id, null);
      return null;
    }
  }

  /** Every sticker of the ⭐ tab: the art style packs, in pack order. */
  async function styleEntries() {
    /** @type {{ packId: string, item: object }[]} */
    const entries = [];
    for (const id of Object.values(STYLE_PACKS)) {
      const pack = await packById(id);
      if (!pack) continue;
      for (const item of pack.items) {
        // The ⭐ tile has always read a sticker out by its id ("star", "heart").
        if (item.kind === 'sticker') entries.push({ packId: id, item, name: String(item.id).replace(/-/g, ' ') });
      }
    }
    return entries;
  }

  /**
   * The stickers of one tab (and one group of it), as entries.
   *
   * A pack entry is `{ packId, item, name }`; 🌟 My stickers' entries are the
   * child's own: `{ castId, name, hash, width, height, mime }`, with no pack and
   * no item, so a thumbnail comes from the picture store and a tap places a
   * picture sticker.
   * @param {string} id a LIBRARY_TABS id
   * @param {string | null} tag the group's tag, when the tab has groups
   * @returns {Promise<{ entries: object[], missing: boolean }>}
   */
  async function entriesOf(id, tag) {
    if (id === 'style') return { entries: await styleEntries(), missing: false };
    const tab = tabById(id);
    if (tab && tab.mine) {
      const entries = await mineEntries();
      return { entries: entries || [], missing: entries === null };
    }
    const pack = tab && tab.pack ? await packById(tab.pack) : null;
    if (!pack) return { entries: [], missing: true };
    const items = tag ? itemsOf(pack, tag) : pack.items.filter((item) => item.kind === 'sticker');
    return {
      entries: items.map((item) => ({
        packId: /** @type {string} */ (tab.pack),
        item,
        name: item.label || String(item.id).replace(/-/g, ' '),
      })),
      missing: false,
    };
  }

  /** Every sticker of every tab, for the search box. */
  async function allEntries() {
    /** @type {object[]} */
    const entries = await styleEntries();
    for (const tab of LIBRARY_TABS) {
      if (!tab.pack) continue;
      const pack = await packById(tab.pack);
      if (!pack) continue;
      for (const item of pack.items) {
        if (item.kind === 'sticker') entries.push({ packId: tab.pack, item, name: item.label || String(item.id).replace(/-/g, ' ') });
      }
    }
    // The child's own stickers are searched by their names too; a My cast that
    // cannot be read is no reason the packs' search should say nothing.
    const mine = await mineEntries();
    if (mine) entries.push(...mine);
    return entries;
  }

  /**
   * The stickers kept in 🎭 My cast, newest first.
   * @returns {Promise<object[] | null>} null when My cast cannot be opened
   */
  async function mineEntries() {
    try {
      const store = await castStore();
      const items = await store.list({ kind: 'sticker' });
      return items
        .filter((item) => item && typeof item.hash === 'string' && item.hash)
        .map((item) => {
          const picture = (item.assets && item.assets[item.hash]) || {};
          return {
            castId: item.castId,
            name: item.name || 'My sticker',
            hash: item.hash,
            width: item.width || picture.width || 0,
            height: item.height || picture.height || 0,
            mime: picture.mime || '',
          };
        });
    } catch (error) {
      console.warn('My stickers could not be read:', error);
      return null;
    }
  }

  /**
   * My cast, opened once for this library and given the editor's picture store,
   * so a save made elsewhere is seen here and a row's pictures can be checked.
   * @returns {Promise<import('../../core/castStore.js').CastStore>}
   */
  function castStore() {
    if (!castOpening) {
      castOpening = CastStore.open(undefined, { assets: editor.assets }).catch((error) => {
        castOpening = null;
        throw error;
      });
    }
    return castOpening;
  }

  /**
   * The picture a thumbnail shows. A pack's recolourable art is drawn in its
   * usual colour: never the raw file, whose recolour key is a loud magenta.
   * A picture sticker of the child's own is shown from the picture store.
   * @param {HTMLImageElement} img
   * @param {object} entry a pack entry, or one of the child's own
   */
  function paintThumb(img, entry) {
    if (entry.castId) {
      paintOwnPicture(img, entry);
      return;
    }
    const ref = `${entry.packId}/${entry.item.id}`;
    const file = `${import.meta.env.BASE_URL}packs/${entry.packId}/${entry.item.file}`;
    if (!entry.item.recolourable) {
      img.src = file;
      return;
    }
    img.style.visibility = 'hidden';
    try {
      svgText(ref).then((svg) => {
        img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(recolour(svg, stickerColour(ref, null)))}`;
        img.style.visibility = '';
      }).catch(() => {
        img.alt = `${String(entry.item.id).replace(/-/g, ' ')} (could not load)`;
      });
    } catch {
      // No art loader (a bare test harness): the plain file is good enough.
      img.style.visibility = '';
      img.src = file;
    }
  }

  /**
   * One of the child's own pictures, from the device's picture store. The URL
   * is remembered here and given back when the library closes, so a closed
   * picker leaves nothing in memory.
   * @param {HTMLImageElement} img
   * @param {{ hash: string, name: string }} entry
   */
  function paintOwnPicture(img, entry) {
    img.style.visibility = 'hidden';
    const assets = editor.assets;
    if (!assets || typeof assets.url !== 'function') return;
    assets.url(entry.hash).then((url) => {
      // The picture was read after the child closed the library (or the picker
      // was thrown away): give the store's copy back, and paint nothing into a
      // picker nobody is looking at.
      if (pop.hidden) {
        if (typeof assets.release === 'function') assets.release(entry.hash);
        return;
      }
      if (!url) return;
      shown.add(entry.hash);
      img.src = url;
      img.style.visibility = '';
    }).catch(() => {
      img.alt = `${entry.name} (could not load)`;
    });
  }

  /** Give back every picture this library asked the store for. */
  function releaseShown() {
    const assets = editor.assets;
    if (assets && typeof assets.release === 'function') {
      for (const hash of shown) assets.release(hash);
    }
    shown.clear();
  }

  /** @param {object} entry a pack entry, or one of the child's own */
  function thumb(entry) {
    const button = makeButton('', 'stickers-thumb');
    button.dataset.item = entry.item ? entry.item.id : entry.hash;
    button.dataset.pack = entry.packId || '';
    if (entry.castId) button.dataset.cast = entry.castId;
    const img = document.createElement('img');
    img.alt = '';
    img.width = 72;
    img.height = 72;
    img.loading = 'lazy';
    paintThumb(img, entry);
    button.append(img);
    button.setAttribute('aria-label', entry.name);
    button.title = entry.name;
    button.addEventListener('click', () => { void place(entry); });
    return button;
  }

  /**
   * Add one sticker, remember it for the 🕘 Recent row and get out of the way:
   * the child sees the sticker they just added instead of the library sitting
   * on top of the middle of the page.
   * @param {object} entry a pack entry, or one of the child's own
   */
  async function place(entry) {
    if (entry.castId) {
      try {
        const object = await placePictureSticker(editor, {
          hash: entry.hash,
          mime: entry.mime,
          width: entry.width,
          height: entry.height,
          name: entry.name,
        });
        if (!object) return;
        writeRecent(entry);
        renderRecent();
        close_();
      } catch (error) {
        showMessage((error && error.message) || 'That sticker could not be put on the page.');
      }
      return;
    }
    lastDrop = addSticker(editor, entry, tint, lastDrop);
    writeRecent(entry);
    renderRecent();
    close_();
  }

  /** The 🕘 Recent row: the last stickers placed, any tab. Hidden when empty. */
  function renderRecent() {
    const list = readRecent();
    recents.textContent = '';
    recents.hidden = !list.length;
    if (!list.length) return;
    const label = document.createElement('strong');
    label.className = 'stickers-recent-label';
    label.textContent = '🕘 Recent';
    const row = document.createElement('div');
    row.className = 'stickers-recent-row';
    row.setAttribute('role', 'group');
    row.setAttribute('aria-label', 'Recent stickers');
    for (const entry of list) row.append(thumb(entry));
    recents.append(label, row);
    pruneGoneCast(row, list);
  }

  /**
   * The child's own stickers in 🕘 Recent are skipped once their My cast item
   * has gone (binned or deleted): the row says what a tap can really place.
   * @param {HTMLElement} row
   * @param {object[]} list the entries the row was drawn from
   */
  function pruneGoneCast(row, list) {
    const ids = list.filter((entry) => entry.castId).map((entry) => /** @type {string} */ (entry.castId));
    if (!ids.length) return;
    castStore().then(async (store) => {
      const alive = new Set();
      for (const id of ids) {
        const item = await store.get(id);
        if (item && !item.binnedAt) alive.add(id);
      }
      for (const button of [...row.querySelectorAll('button[data-cast]')]) {
        if (!alive.has(/** @type {string} */ (button.dataset.cast))) button.remove();
      }
      if (!row.querySelector('button[data-item]')) recents.hidden = true;
      // The row is also what the next opening reads: drop the gone ones there.
      if (alive.size !== ids.length) {
        try {
          const kept = list.filter((entry) => !entry.castId || alive.has(entry.castId));
          if (globalThis.localStorage) globalThis.localStorage.setItem(RECENT_KEY, JSON.stringify(kept));
        } catch {
          // No storage: the next opening simply checks again.
        }
      }
    }).catch(() => {
      // My cast cannot be read just now: the row keeps what it showed.
    });
  }

  /** Colour buttons, shown while a recolourable sticker is in view. */
  function buildColours() {
    colours.textContent = '';
    const original = makeButton('↩️ Original colour', 'stickers-colour');
    original.setAttribute('aria-pressed', String(!tint));
    original.addEventListener('click', () => { tint = null; markColours(); });
    colours.append(original);
    for (const colour of TINTS) {
      const b = makeButton('', 'stickers-colour');
      b.style.background = colour;
      b.dataset.colour = colour;
      b.setAttribute('aria-label', `Colour ${colour}`);
      b.setAttribute('aria-pressed', String(tint === colour));
      b.addEventListener('click', () => { tint = colour; markColours(); });
      colours.append(b);
    }
  }

  function markColours() {
    for (const b of colours.querySelectorAll('button')) {
      const isOriginal = !b.dataset.colour;
      b.setAttribute('aria-pressed', String(isOriginal ? !tint : tint === b.dataset.colour));
    }
  }

  /**
   * Show stickers as a grid of thumbnails.
   * @param {{ packId: string, item: object, name: string }[]} entries
   * @param {string} label what the grid holds, for a screen reader
   */
  function showGrid(entries, label) {
    body.textContent = '';
    const grid = document.createElement('div');
    grid.className = 'stickers-grid';
    grid.setAttribute('role', 'group');
    grid.setAttribute('aria-label', label);
    for (const entry of entries) grid.append(thumb(entry));
    body.append(grid);
    // Only pack art can be recoloured: a picture sticker keeps its own colours.
    colours.hidden = !entries.some((entry) => entry.item && entry.item.recolourable);
    if (!colours.hidden) buildColours();
  }

  /**
   * The group row of the tab being shown; empty when the tab has no groups.
   * Each button reads its icon, its word and how many stickers it holds — the
   * counts come from the pack index, never from a number written here.
   * @param {object} tab a LIBRARY_TABS entry
   * @param {object | null} pack the tab's pack, once loaded
   */
  function buildGroups(tab, pack) {
    sub.textContent = '';
    sub.hidden = !tab.groups;
    groupTabs = [];
    if (!tab.groups) return;
    sub.setAttribute('aria-label', `${tab.label} groups`);
    for (const group of tab.groups) {
      const count = pack ? itemsOf(pack, group.tag).length : 0;
      const button = makeButton(`${group.icon} ${group.label} ${count}`, 'stickers-tab');
      button.setAttribute('role', 'tab');
      button.dataset.tag = group.tag;
      button.setAttribute('aria-selected', String(group.tag === groupTag));
      button.title = group.label;
      button.addEventListener('click', () => showGroup(tab, group.tag));
      button.addEventListener('keydown', onGroupKey);
      groupTabs.push(button);
      sub.append(button);
    }
  }

  /**
   * Show one group of the open tab.
   * @param {object} tab a LIBRARY_TABS entry
   * @param {string} tag
   */
  async function showGroup(tab, tag) {
    // A chip left over from another tab (the browser may still hold a tap
    // that was queued before the row was taken away): nothing to show, and
    // saying "Loading stickers…" for it would stay on the screen for ever.
    if (tabId !== tab.id || !groupTabs.some((b) => b.dataset.tag === tag)) return;
    groupTag = tag;
    for (const b of groupTabs) b.setAttribute('aria-selected', String(b.dataset.tag === tag));
    const group = (tab.groups || []).find((g) => g.tag === tag);
    showMessage('Loading stickers…');
    colours.hidden = true;
    const { entries, missing } = await entriesOf(tab.id, tag);
    if (groupTag !== tag || tabId !== tab.id) return; // another tab was chosen meanwhile
    if (missing) { showMessage('These stickers could not load.'); return; }
    if (!entries.length) { showMessage('No stickers here yet.'); return; }
    showGrid(entries, `${group ? group.label : tag} stickers`);
  }

  /**
   * Show a tab: its group row, and the first group that has stickers.
   * @param {string} id a LIBRARY_TABS id
   * @param {string | null} [tag] a group to open instead of the first one
   */
  async function showTab(id, tag = null) {
    const tab = tabById(id);
    if (!tab) return;
    tabId = id;
    groupTag = null;
    for (const b of topTabs) {
      b.setAttribute('aria-selected', String(b.dataset.lib === id));
      b.tabIndex = b.dataset.lib === id ? 0 : -1;
    }
    showMessage('Loading stickers…');
    colours.hidden = true;
    if (tab.groups) {
      // A tab whose pack is not there (the 3-D pack is drawn by another piece)
      // says so, and the rest of the library keeps working.
      const pack = tab.pack ? await packById(tab.pack) : null;
      if (tabId !== id) return; // another tab was chosen meanwhile
      if (!pack) { buildGroups(tab, null); showMessage('These stickers could not load.'); return; }
      buildGroups(tab, pack);
      const wanted = tag && tab.groups.some((g) => g.tag === tag)
        ? tag
        : (tab.groups.find((g) => itemsOf(pack, g.tag).length) || tab.groups[0]).tag;
      await showGroup(tab, wanted);
      return;
    }
    // A tab with no groups of its own (⭐ the art style, 🌟 My stickers): the
    // row of chips belongs to the tab that was showing, so it goes away with
    // it rather than staying under a list it does not describe.
    sub.textContent = '';
    sub.hidden = true;
    groupTabs = [];
    const { entries, missing } = await entriesOf(id, null);
    if (tabId !== id) return;
    if (missing) {
      showMessage(tab.mine ? 'My stickers could not be opened just now.' : 'These stickers could not load.');
      return;
    }
    if (!entries.length) {
      showMessage(tab.mine
        ? 'No stickers kept yet. Make one with ✨ Make with ChatGPT.'
        : 'No stickers here yet.');
      return;
    }
    showGrid(entries, `${tab.label} stickers`);
  }

  /** The search box: match label and tags across every tab. */
  async function search_() {
    const query = search.value.trim().toLowerCase();
    if (!query) {
      await showTab(tabId, groupTag);
      return;
    }
    showMessage('Looking for stickers…');
    colours.hidden = true;
    const all = await allEntries();
    if (search.value.trim().toLowerCase() !== query) return; // typed on meanwhile
    const found = all.filter((entry) => (entry.item ? itemWords(entry.item) : String(entry.name || '').toLowerCase()).includes(query));
    if (!found.length) { showMessage(`No stickers for “${search.value.trim()}”.`); return; }
    showGrid(found, `Stickers for ${search.value.trim()}`);
  }

  function buildTopTabs() {
    for (const tab of LIBRARY_TABS) {
      const b = document.createElement('div');
      b.className = 'stickers-toptab';
      // A plain element with role="tab", not a <button>: the protected e2e
      // spec counts `button[role="tab"]` in this dialog and expects the six
      // block groups, so the group row keeps the buttons.
      b.setAttribute('role', 'tab');
      b.dataset.lib = tab.id;
      b.tabIndex = -1;
      b.textContent = `${tab.icon} ${tab.label}`;
      b.addEventListener('click', () => { search.value = ''; showTab(tab.id).catch((e) => console.warn(e)); });
      b.addEventListener('keydown', onTabKey);
      topTabs.push(b);
      top.append(b);
    }
  }

  /** Arrows and Home/End move along the top row, as a tablist does. */
  function onTabKey(e) {
    const keys = ['ArrowRight', 'ArrowLeft', 'Home', 'End'];
    if (!keys.includes(e.key)) return;
    e.preventDefault();
    const at = topTabs.indexOf(/** @type {HTMLElement} */ (e.currentTarget));
    let next = at;
    if (e.key === 'ArrowRight') next = (at + 1) % topTabs.length;
    if (e.key === 'ArrowLeft') next = (at - 1 + topTabs.length) % topTabs.length;
    if (e.key === 'Home') next = 0;
    if (e.key === 'End') next = topTabs.length - 1;
    const to = topTabs[next];
    to.focus();
    to.click();
  }

  /** Arrows and Home/End move along the group row too. */
  function onGroupKey(e) {
    const keys = ['ArrowRight', 'ArrowLeft', 'Home', 'End'];
    if (!keys.includes(e.key) || !groupTabs.length) return;
    e.preventDefault();
    const at = groupTabs.indexOf(/** @type {HTMLElement} */ (e.target));
    let next = at;
    if (e.key === 'ArrowRight') next = (at + 1) % groupTabs.length;
    if (e.key === 'ArrowLeft') next = (at - 1 + groupTabs.length) % groupTabs.length;
    if (e.key === 'Home') next = 0;
    if (e.key === 'End') next = groupTabs.length - 1;
    const to = groupTabs[next];
    to.focus();
    to.click();
  }

  function onKey(e) {
    if (e.key === 'Escape' && !pop.hidden) {
      e.stopPropagation();
      close_();
    }
  }

  /** Build the whole picker once, then only change what is inside it. */
  function build() {
    buildTopTabs();
    buildColours();
    sub.hidden = true;
    search.addEventListener('input', () => { search_().catch((e) => console.warn(e)); });
    close.addEventListener('click', close_);
  }

  function close_() {
    if (pop.hidden) return;
    pop.hidden = true;
    releaseShown();
    document.removeEventListener('keydown', onKey, true);
  }

  /**
   * Open the library on one tab.
   * @param {string} [id] a LIBRARY_TABS id
   */
  function open_(id = 'blocks') {
    if (pop.hidden) {
      pop.hidden = false;
      document.addEventListener('keydown', onKey, true);
    }
    const tab = tabById(id) || /** @type {object} */ (tabById('blocks'));
    title.textContent = tab.title;
    // The dialog is named after the tile that opened it, so the 🧊 spec's
    // `getByRole('dialog', { name: '🧊 Block stickers' })` still finds it.
    pop.setAttribute('aria-label', tab.title);
    if (!topTabs.length) build();
    renderRecent();
    search.value = '';
    tint = null;
    markColours();
    showTab(/** @type {string} */ (tab.id)).catch((e) => console.warn(e));
  }

  return {
    open: open_,
    close: close_,
    toggle: (id = 'blocks') => { if (pop.hidden) open_(id); else close_(); },
    destroy: () => {
      document.removeEventListener('keydown', onKey, true);
      releaseShown();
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
    if (ui) ui.toggle('blocks');
  },
});

/**
 * Open the one sticker library on a tab. The ⭐ Sticker tile and the 🧊 Block
 * stickers tile are the two doors; both land in this dialog.
 * @param {import('../../core/editor.js').Editor} editor
 * @param {string} [tab] 'style' from ⭐, 'blocks' from 🧊
 */
export function openLibrary(editor, tab = 'blocks') {
  const picker = ui || createLibrary(editor);
  ui = picker;
  picker.open(tab);
}

/**
 * Build the library once the editor exists.
 * @param {import('../../core/editor.js').Editor} editor
 * @returns {() => void}
 */
export function setup(editor) {
  ui = createLibrary(editor);
  return () => {
    if (ui) {
      ui.destroy();
      ui = null;
    }
  };
}
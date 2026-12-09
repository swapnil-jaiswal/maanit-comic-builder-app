/**
 * The 🎭 My cast tab of 🧺 My stuff — the first of its tabs, drawn by
 * src/packages/mychars/index.js: the characters, objects and backgrounds a
 * child saved, kept on this device and reused in every comic.
 *
 * Three sections (Characters, Objects, Backgrounds) of cards, newest first. A
 * card is a picture, the item's name, "Use" and "🗑️ Put in the bin"; the note
 * at the bottom says where My cast lives, and under it are the tab's tools: the
 * 🗑️ bin (./castBin.js), "🔁 Rebuild my cast from my comics"
 * (src/core/castRebuild.js), the PIN-gated backup buttons (src/save/
 * castBackupUi.js) and "☁️ Sync My cast" (src/save/drive/castSyncUi.js), which
 * shows itself only while Drive is connected.
 *
 * Every tool reads the same two stores as the cards (My cast, and the saved
 * comics read off the same database), so pressing one is followed by a redraw of
 * the list above it.
 *
 * The panel scrolls inside the dialog's body, which is capped at 68vh, so it
 * never makes the dialog taller than a phone can show. It owns the picture URLs it
 * shows: they are made with editor.assets.url() and given back on every redraw
 * and when the tab is closed, so a closed dialog leaves nothing in memory.
 *
 * Every class used here already exists in the dialog's own stylesheet
 * (./index.js): no colour, border or shadow is invented in this file.
 */

import { rebuildCastFromComics } from '../../core/castRebuild.js';
import { renderCastBackupButtons } from '../../save/castBackupUi.js';
import { castDriveApi, renderCastSyncButton } from '../../save/drive/castSyncUi.js';
import { renderCastBin } from './castBin.js';

/**
 * The four kinds of saved item, in the order the tab shows them.
 */
export const CAST_SECTIONS = Object.freeze([
  Object.freeze({ kind: 'character', title: 'Characters', empty: 'No characters saved yet.' }),
  Object.freeze({ kind: 'object', title: 'Objects', empty: 'No objects saved yet.' }),
  Object.freeze({ kind: 'background', title: 'Backgrounds', empty: 'No backgrounds saved yet.' }),
  Object.freeze({ kind: 'sticker', title: '🌟 Stickers', empty: 'No stickers saved yet.' }),
]);

/** The words a child reads when there is nothing in My cast at all. */
const EMPTY_CAST = 'Nothing saved yet. Press 🎭 Save to My cast on a character, an object, a background or a sticker.';
/** Shown when the device will not give My cast back. */
const UNREADABLE = 'My cast could not be read just now. Please try again in a moment.';

/** "🔁 Rebuild my cast from my comics": the same words as castRebuild.js. */
const REBUILD_LABEL = '🔁 Rebuild my cast from my comics';
/** What a rebuild says when it added nothing new. */
const REBUILD_NOTHING = 'My cast already has everything from your comics.';
/** What a rebuild says when My cast is full. */
const REBUILD_FULL = 'My cast is full. Put something in the bin to make room, then try again.';
/** What a rebuild says when My comics cannot be read at all. */
const REBUILD_NO_COMICS = 'Your comics cannot be read just now. Please try again in a moment.';
/** The line a restore starts with (src/save/castBackupUi.js's restoreWords). */
const RESTORED = /^My cast: /;

/**
 * What a rebuild did, in words a child reads.
 * @param {{ added: number, skipped: number, full: boolean }} result
 * @returns {string}
 */
export function rebuildWords({ added = 0, full = false } = {}) {
  if (full) return REBUILD_FULL;
  if (!added) return REBUILD_NOTHING;
  return added === 1 ? '🔁 1 new thing came from your comics.' : `🔁 ${added} new things came from your comics.`;
}

/** A button of the kind the dialog already draws. */
function button(label, onClick) {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'mychars-btn';
  b.textContent = label;
  b.addEventListener('click', onClick);
  return b;
}

/**
 * The picture a card shows: a character's first pose, or the item's one picture.
 * @param {object} item
 * @returns {string}
 */
function pictureHash(item) {
  if (item && item.kind === 'character') {
    const pose = Array.isArray(item.poses) ? item.poses[0] : null;
    return pose && typeof pose.hash === 'string' ? pose.hash : '';
  }
  return item && typeof item.hash === 'string' ? item.hash : '';
}

/**
 * Fill the tab's tools slot: the 🗑️ bin, "🔁 Rebuild my cast from my comics",
 * the two PIN-gated backup buttons, and "☁️ Sync My cast".
 *
 * They are made once per tab and kept, so a redraw of the cards above never
 * throws away a file picker or a sync that is running. Each is handed the
 * stores and the open comic it needs; the picture store and the comic are
 * handed over as they are now, because a tool that runs later (a backup, a sync)
 * is about the comic the child has open.
 * @param {HTMLElement} tools the empty slot the tab made
 * @param {object} options
 * @param {import('../../core/editor.js').Editor} options.editor
 * @param {object} options.castStore
 * @param {object | null} options.comicStore
 * @param {(text: string) => void} options.report the dialog's message line
 * @param {() => Promise<void>} options.redraw draw the tab's cards again
 * @returns {{ bin: object | null, sync: object | null }}
 */
function mountTools(tools, { editor, castStore, comicStore, report, redraw }) {
  const assets = editor && editor.assets ? editor.assets : null;
  /** @returns {object | null} the comic that is open, read when it is asked for */
  const openComic = () => (editor ? editor.comic : null);

  // The 🗑️ bin: one card per binned item with ↩️ Put back, and 🗑️ Empty the bin.
  const binBox = document.createElement('div');
  binBox.setAttribute('data-cast-tool', 'bin');
  tools.append(binBox);
  const bin = renderCastBin(binBox, {
    castStore,
    assets,
    comicStore,
    // Handed the getter rather than a comic: the bin must never act on a comic
    // that has been switched away from since the tab was drawn.
    getOpenComic: openComic,
    onChange: () => { redraw(); },
    say: report,
  });

  // 🔁 Rebuild my cast from my comics.
  const rebuildBox = document.createElement('div');
  rebuildBox.className = 'mychars-row';
  rebuildBox.setAttribute('data-cast-tool', 'rebuild');
  tools.append(rebuildBox);
  const rebuildButton = button(REBUILD_LABEL, () => rebuild(rebuildButton));
  rebuildBox.append(rebuildButton);

  /**
   * Fill My cast from the saved comics, say what came of it, draw the tab again.
   *
   * The comic that is open is handed over as a getter, like the bin's: the
   * rebuild's own sweep asks for it in its own turn, so a picture the open
   * comic draws is never taken back as an item's leftover.
   * @param {HTMLButtonElement} pressed
   */
  async function rebuild(pressed) {
    if (!comicStore) { report(REBUILD_NO_COMICS); return; }
    pressed.disabled = true;
    try {
      report(rebuildWords(await rebuildCastFromComics({ comicStore, castStore, assets, getOpenComic: openComic })));
    } catch (e) {
      console.warn('Could not rebuild My cast from the comics:', e);
      report(REBUILD_NO_COMICS);
    } finally {
      pressed.disabled = false;
    }
    await redraw();
  }

  // 💾📂 The two backup buttons, behind the grown-up PIN.
  const backupBox = document.createElement('div');
  backupBox.setAttribute('data-cast-tool', 'backup');
  tools.append(backupBox);
  renderCastBackupButtons(backupBox, {
    castStore,
    assets,
    comicsStore: comicStore,
    comic: openComic(),
    say: (text) => {
      report(text);
      // A restore that put something back changes the list above the tools.
      if (RESTORED.test(String(text || ''))) redraw().catch(() => false);
    },
  });

  // ☁️ Sync My cast: it shows itself only while Drive is connected.
  const syncBox = document.createElement('div');
  syncBox.setAttribute('data-cast-tool', 'sync');
  tools.append(syncBox);
  const sync = renderCastSyncButton(syncBox, {
    getApi: () => castDriveApi(),
    castStore,
    assets,
    comicsStore: comicStore,
    comic: openComic(),
    rebuild: comicStore
      // The same getter the button above hands over: the comic that is open
      // when the rebuild runs, not the one that was open when the tab was drawn.
      ? () => rebuildCastFromComics({ comicStore, castStore, assets, getOpenComic: openComic })
      : undefined,
    say: (text) => {
      report(text);
      if (text) redraw().catch(() => false);
    },
  });

  return { bin, sync };
}

/**
 * Draw the 🎭 My cast tab.
 * @param {HTMLElement} container the tab's body (the dialog's panel)
 * @param {object} deps
 * @param {import('../../core/editor.js').Editor} deps.editor
 * @param {import('../../core/castStore.js').CastStore} deps.castStore
 * @param {import('../../save/projects.js').ComicStore | null} [deps.comicStore]
 *   My comics, for the bin's sweep, a rebuild, a backup and a sync
 * @param {(castId: string) => Promise<void>} deps.onUse put the item in the comic
 * @param {(text: string) => void} [deps.say] show a line of words in the dialog
 * @returns {{ refresh: () => Promise<void>, destroy: () => void }}
 */
export function renderCastTab(container, { editor, castStore, comicStore = null, onUse, say } = {}) {
  let destroyed = false;
  /** Bumped by every redraw, so a slow picture of an old drawing is ignored. */
  let renderId = 0;
  /** The nodes this tab put in the container, so a redraw can take them away. */
  let made = [];
  /** The picture hashes whose object URLs this tab is showing. */
  const shown = new Set();

  const note = document.createElement('p');
  note.className = 'mychars-note';
  note.textContent = 'Saved here, on this device';

  const tools = document.createElement('div');
  tools.setAttribute('data-cast-slot', 'tools');

  container.textContent = '';
  container.append(note, tools);
  const mounted = mountTools(tools, {
    editor, castStore, comicStore, report, redraw: () => refresh(),
  });

  /** Words for the child, when the dialog gave us a line to put them in. */
  function report(text) {
    if (typeof say === 'function') say(text);
    else console.warn(text);
  }

  /**
   * Give back every picture URL this tab does not need any more. The bytes stay
   * in the store; only the URL the browser made for showing them goes.
   * @param {Set<string>} wanted
   */
  function keepOnly(wanted) {
    for (const hash of [...shown]) {
      if (wanted.has(hash)) continue;
      if (editor && editor.assets) editor.assets.release(hash);
      shown.delete(hash);
    }
    for (const hash of wanted) shown.add(hash);
  }

  /**
   * One card: its picture, its name and its two buttons.
   * @param {object} item
   * @param {number} id the redraw this card belongs to
   * @returns {HTMLElement}
   */
  function card(item, id) {
    const node = document.createElement('div');
    node.className = 'mychars-card';
    const img = document.createElement('img');
    img.className = 'mychars-thumb';
    img.alt = '';
    const name = document.createElement('span');
    name.className = 'mychars-name';
    name.textContent = item.name;
    const row = document.createElement('div');
    row.className = 'mychars-row';
    row.append(button('Use', () => useItem(item)), button('🗑️ Put in the bin', () => putInBin(item)));
    node.append(img, name, row);
    const hash = pictureHash(item);
    if (hash && editor && editor.assets) {
      editor.assets.url(hash).then((url) => {
        if (!url || destroyed || id !== renderId) return;
        img.src = url;
      }).catch((e) => console.warn('Could not show a My cast picture:', e));
    }
    return node;
  }

  /** "Use": put the item in the comic (the dialog closes when it lands). */
  async function useItem(item) {
    if (destroyed) return;
    try {
      await onUse(item.castId);
    } catch (e) {
      report((e && e.message) || 'That could not be put in your comic.');
      return;
    }
    if (!destroyed) await refresh();
  }

  /** "🗑️ Put in the bin": it leaves the list and waits 30 days there. */
  async function putInBin(item) {
    if (destroyed) return;
    try {
      await castStore.bin(item.castId);
    } catch (e) {
      report((e && e.message) || 'That could not be put in the bin.');
      return;
    }
    report(`${item.name} is in the bin. You can take it back for 30 days.`);
    await refresh();
  }

  /**
   * Draw the whole tab again from the store. Safe to call at any time: a redraw
   * that is overtaken by a newer one drops its own cards.
   * @returns {Promise<void>}
   */
  async function refresh() {
    if (destroyed) return;
    const id = ++renderId;
    let items;
    try {
      items = await castStore.list();
    } catch (e) {
      console.warn('Could not read My cast:', e);
      items = null;
    }
    if (destroyed || id !== renderId) return;

    for (const node of made) node.remove();
    made = [];

    const nodes = [];
    const wanted = new Set();
    if (items === null) {
      const failed = document.createElement('p');
      failed.className = 'mychars-empty';
      failed.textContent = UNREADABLE;
      nodes.push(failed);
    } else if (!items.length) {
      const empty = document.createElement('p');
      empty.className = 'mychars-empty';
      empty.textContent = EMPTY_CAST;
      nodes.push(empty);
    } else {
      for (const section of CAST_SECTIONS) {
        // A plain heading, so the dialog's own font carries it: no style is
        // invented here and the dialog's title stays the only .mychars-title.
        const title = document.createElement('h3');
        title.textContent = section.title;
        nodes.push(title);
        const cards = items.filter((item) => item && item.kind === section.kind);
        if (!cards.length) {
          const none = document.createElement('p');
          none.className = 'mychars-empty';
          none.textContent = section.empty;
          nodes.push(none);
          continue;
        }
        const grid = document.createElement('div');
        grid.className = 'mychars-grid';
        for (const item of cards) {
          const hash = pictureHash(item);
          if (hash) wanted.add(hash);
          grid.append(card(item, id));
        }
        nodes.push(grid);
      }
    }
    // Pictures that left the list (binned, or used in another comic) go.
    keepOnly(wanted);

    for (const node of nodes) {
      container.insertBefore(node, note);
      made.push(node);
    }
    // The tools at the foot read the same stores: ask them to catch up, so a
    // rebuilt list, a bin that was emptied or a sync is what the child sees.
    for (const tool of [mounted.bin, mounted.sync]) {
      if (!tool || typeof tool.refresh !== 'function') continue;
      tool.refresh().catch((e) => console.warn('Could not update a tool of My cast:', e));
    }
  }

  /** Take the tab away: every node and every picture URL it made. */
  function destroy() {
    if (destroyed) return;
    destroyed = true;
    // A sync still waiting on its first-upload question is answered "no", so
    // it finishes here instead of waiting for a button that no longer exists.
    if (mounted.sync && typeof mounted.sync.destroy === 'function') mounted.sync.destroy();
    keepOnly(new Set());
    for (const node of made) node.remove();
    made = [];
    container.textContent = '';
  }

  refresh().catch((e) => console.warn('Could not show My cast:', e));
  return { refresh, destroy };
}

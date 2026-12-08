/**
 * The 🎭 My cast panel of 🧺 My stuff (reached from the button in the dialog's
 * head, src/packages/mychars/index.js): the characters, objects and backgrounds
 * a child saved, kept on this device and reused in every comic.
 *
 * Three sections (Characters, Objects, Backgrounds) of cards, newest first. A
 * card is a picture, the item's name, "Use" and "🗑️ Put in the bin"; the note
 * at the bottom says where My cast lives, and the element after it is a slot the
 * next wave fills with its own tools (the bin, rebuild, backup and Drive).
 *
 * The panel scrolls inside the dialog's body, which is capped at 68vh, so it
 * never makes the dialog taller than a phone can show. It owns the picture URLs it
 * shows: they are made with editor.assets.url() and given back on every redraw
 * and when the tab is closed, so a closed dialog leaves nothing in memory.
 *
 * Every class used here already exists in the dialog's own stylesheet
 * (./index.js): no colour, border or shadow is invented in this file.
 */

/** The three kinds of saved item, in the order the tab shows them. */
export const CAST_SECTIONS = Object.freeze([
  Object.freeze({ kind: 'character', title: 'Characters', empty: 'No characters saved yet.' }),
  Object.freeze({ kind: 'object', title: 'Objects', empty: 'No objects saved yet.' }),
  Object.freeze({ kind: 'background', title: 'Backgrounds', empty: 'No backgrounds saved yet.' }),
]);

/** The words a child reads when there is nothing in My cast at all. */
const EMPTY_CAST = 'Nothing saved yet. Press 🎭 Save to My cast on a character, an object or a background.';
/** Shown when the device will not give My cast back. */
const UNREADABLE = 'My cast could not be read just now. Please try again in a moment.';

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
 * Draw the 🎭 My cast tab.
 * @param {HTMLElement} container the tab's body (the dialog's panel)
 * @param {object} deps
 * @param {import('../../core/editor.js').Editor} deps.editor
 * @param {import('../../core/castStore.js').CastStore} deps.castStore
 * @param {(castId: string) => Promise<void>} deps.onUse put the item in the comic
 * @param {(text: string) => void} [deps.say] show a line of words in the dialog
 * @returns {{ refresh: () => Promise<void>, destroy: () => void }}
 */
export function renderCastTab(container, { editor, castStore, onUse, say } = {}) {
  let destroyed = false;
  /** Bumped by every redraw, so a slow picture of an old drawing is ignored. */
  let renderId = 0;
  /** The nodes this tab put in the container, so a redraw can take them away. */
  let made = [];
  /** The picture hashes whose object URLs this tab is showing. */
  const shown = new Set();

  const note = document.createElement('p');
  note.className = 'mychars-note';
  note.textContent = 'Saved in this browser';

  const tools = document.createElement('div');
  tools.setAttribute('data-cast-slot', 'tools');

  container.textContent = '';
  container.append(note, tools);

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
  }

  /** Take the tab away: every node and every picture URL it made. */
  function destroy() {
    if (destroyed) return;
    destroyed = true;
    keepOnly(new Set());
    for (const node of made) node.remove();
    made = [];
    container.textContent = '';
  }

  refresh().catch((e) => console.warn('Could not show My cast:', e));
  return { refresh, destroy };
}

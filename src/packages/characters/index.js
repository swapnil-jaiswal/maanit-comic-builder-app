/**
 * Characters and stickers (plan A6 and B1): renderers for "character" and
 * "sticker" objects, the character library and builder, and tools to place
 * them. Each character style has its own art pack (parts.js STYLE_PACKS).
 */
import { registry } from '../../core/registry.js';
import { renderers } from '../../core/renderers.js';
import { addObject, updateObject, putCharacter } from '../../core/edits.js';
import { createObject, newId } from '../../format/comic.js';
import { loadPack, svgText, recolour } from '../../assets/packs.js';
import {
  partBoxes, partRef, starterCharacters, blankCharacter, packFor, EXPRESSIONS, SLOT_COLOURS, STYLE_PACKS,
} from './parts.js';
import { openBuilder } from './builder.js';
const EXPRESSION_LABELS = { happy: '😀 Happy', sad: '😢 Sad', angry: '😠 Angry', surprised: '😮 Surprised' };

/** A Fabric object for an SVG, scaled to fill box (page units, relative to the group's top-left). */
async function svgInBox(fabric, svg, box) {
  const { objects, options } = await fabric.loadSVGFromString(svg);
  const parts = objects.filter(Boolean);
  if (!parts.length) return null;
  const obj = fabric.util.groupSVGElements(parts, options);
  const vbW = options.viewBoxWidth || options.width || obj.width;
  const vbH = options.viewBoxHeight || options.height || obj.height;
  const sx = box.w / vbW;
  const sy = box.h / vbH;
  // The drawing keeps its place inside the viewBox: scale that place too.
  obj.set({
    left: box.x + (obj.left - (options.minX || 0)) * sx,
    top: box.y + (obj.top - (options.minY || 0)) * sy,
    scaleX: (obj.scaleX || 1) * sx,
    scaleY: (obj.scaleY || 1) * sy,
  });
  return obj;
}

async function buildCharacter(object, ctx) {
  const { fabric, comic } = ctx;
  const character = comic.characters.find((c) => c.id === object.characterId);
  if (!character) throw new Error(`No character ${object.characterId}`);
  let pack;
  try {
    pack = await loadPack(packFor(character.style));
  } catch (e) {
    console.warn(e); // a missing style pack falls back to blocky art
    pack = await loadPack(packFor('blocky'));
  }
  const boxes = partBoxes(object.w, object.h);
  const children = [];
  const skin = character.colors.skin || '#f2c9a0';
  for (const arm of [boxes.armLeft, boxes.armRight]) {
    children.push(new fabric.Rect({
      left: arm.x, top: arm.y, width: arm.w, height: arm.h, fill: skin, stroke: '#1d1d1d', strokeWidth: 4, strokeUniform: true,
      // Cartoon arms are rounded; blocky ones stay square.
      rx: character.style === 'cartoon' ? arm.w / 2 : 0,
      ry: character.style === 'cartoon' ? arm.w / 2 : 0,
    }));
  }
  for (const slot of ['legs', 'body', 'head', 'eyes', 'mouth', 'accessory']) {
    const ref = partRef(pack, character, slot, object.expression);
    if (!ref) continue;
    const svg = recolour(await svgText(ref), character.colors[SLOT_COLOURS[slot]] || null);
    const part = await svgInBox(fabric, svg, boxes[slot]);
    if (part) children.push(part);
  }
  return children;
}

async function buildSticker(object, ctx) {
  const svg = recolour(await svgText(object.assetRef), object.tint);
  const part = await svgInBox(ctx.fabric, svg, { x: 0, y: 0, w: object.w, h: object.h });
  return part ? [part] : [];
}

renderers.register({
  type: 'character',
  async create(object, ctx) {
    return ctx.fixedGroup(await buildCharacter(object, ctx), object.w, object.h, { objectCaching: true });
  },
});

renderers.register({
  type: 'sticker',
  async create(object, ctx) {
    return ctx.fixedGroup(await buildSticker(object, ctx), object.w, object.h, { objectCaching: true });
  },
});

/** Make sure the comic has this character, inside the current transaction. */
function ensureCharacter(editor, character) {
  if (editor.comic.characters.some((c) => c.id === character.id)) return;
  editor.stack.execute(putCharacter(editor.comic, character, 'add character'));
}

/** Put a character on the current page, adding it to the comic if needed. */
function addCharacterToPage(editor, character) {
  editor.stack.sealLast();
  editor.stack.transaction(`add ${character.name}`, () => {
    ensureCharacter(editor, character);
    placeOnPage(editor, createObject('character', { characterId: character.id, w: 300, h: 600, expression: 'happy' }));
  });
  editor.stack.sealLast();
}

/** Make a new character with the builder, then put it on the page. */
async function makeNewCharacter(editor) {
  const start = blankCharacter(newId('char'));
  start.name = `Hero ${editor.comic.characters.length + 1}`;
  const made = await openBuilder(start, { title: '✨ Make a character', saveLabel: '✅ Add to page' });
  if (made) addCharacterToPage(editor, made);
}

/** Change a character's look; every panel that shows it changes too. */
export async function changeCharacter(editor, characterId) {
  const character = editor.comic.characters.find((c) => c.id === characterId);
  if (!character) return;
  const changed = await openBuilder(character, { title: `✏️ Change ${character.name}`, saveLabel: '✅ Save' });
  if (!changed) return;
  editor.stack.sealLast();
  editor.stack.execute(putCharacter(editor.comic, changed, `change ${changed.name}`));
  editor.stack.sealLast();
}

function placeOnPage(editor, object) {
  const { width, height } = editor.comic.page;
  object.x = Math.round((width - object.w) / 2 + (Math.random() - 0.5) * 120);
  object.y = Math.round((height - object.h) / 2 + (Math.random() - 0.5) * 120);
  editor.stack.execute(addObject(editor.comic, editor.currentPageId, object));
  editor.select([object.id]);
}

// ---- Popovers ----

let popover = null;
function openPopover(title, build) {
  closePopover();
  injectStyle();
  popover = document.createElement('div');
  popover.className = 'characters-pop';
  popover.setAttribute('role', 'dialog');
  popover.setAttribute('aria-label', title);
  const head = document.createElement('div');
  head.className = 'characters-head';
  head.textContent = title;
  const close = document.createElement('button');
  close.type = 'button';
  close.textContent = '✖';
  close.setAttribute('aria-label', 'Close');
  close.addEventListener('click', closePopover);
  head.append(close);
  popover.append(head);
  build(popover);
  document.body.append(popover);
  popover.addEventListener('keydown', (e) => { if (e.key === 'Escape') closePopover(); });
  // A click anywhere else closes it too (after this click has finished).
  setTimeout(() => document.addEventListener('pointerdown', outsideClick, true), 0);
}
function outsideClick(e) {
  if (popover && !popover.contains(/** @type {Node} */ (e.target))) closePopover();
}
function closePopover() {
  document.removeEventListener('pointerdown', outsideClick, true);
  if (popover) popover.remove();
  popover = null;
}
function button(label, onClick) {
  const b = document.createElement('button');
  b.type = 'button';
  b.textContent = label;
  b.addEventListener('click', onClick);
  return b;
}

let styled = false;
function injectStyle() {
  if (styled) return;
  styled = true;
  const s = document.createElement('style');
  s.textContent = `
.characters-pop { position: fixed; left: 10rem; top: 4.5rem; z-index: 50; background: #fff; border: 3px solid #1d1d1d;
  border-radius: 14px; padding: 0.6rem; display: flex; flex-wrap: wrap; gap: 0.5rem; max-width: 26rem;
  box-shadow: 0 6px 20px rgba(0,0,0,.25); }
.characters-head { width: 100%; display: flex; justify-content: space-between; align-items: center; font-weight: bold; }
.characters-grid img { width: 64px; height: 64px; display: block; }
.characters-library-row { display: flex; gap: 0.3rem; }`;
  document.head.append(s);
}

registry.register({
  id: 'character',
  label: 'Character',
  icon: '🧍',
  group: 'add',
  order: 40,
  shortcut: 'h',
  oneShot: true,
  activate(editor) {
    openPopover('Add a character', (el) => {
      el.append(button('✨ Make a new one', () => {
        closePopover();
        makeNewCharacter(editor).catch((e) => console.error(e));
      }));
      // The comic's own characters first, then starters it does not have yet.
      const own = editor.comic.characters;
      const starters = starterCharacters().filter((s) => !own.some((c) => c.id === s.id));
      for (const character of [...own, ...starters]) {
        const row = document.createElement('div');
        row.className = 'characters-library-row';
        row.append(button(`🧍 ${character.name}`, () => {
          addCharacterToPage(editor, character);
          closePopover();
        }));
        if (own.includes(character)) {
          const edit = button('✏️', () => {
            closePopover();
            changeCharacter(editor, character.id).catch((e) => console.error(e));
          });
          edit.setAttribute('aria-label', `Change ${character.name}`);
          edit.title = `Change ${character.name}`;
          row.append(edit);
        }
        el.append(row);
      }
    });
  },
});

registry.register({
  id: 'sticker',
  label: 'Sticker',
  icon: '⭐',
  group: 'add',
  order: 50,
  shortcut: 'k',
  oneShot: true,
  async activate(editor) {
    const packs = [];
    for (const id of Object.values(STYLE_PACKS)) {
      try {
        packs.push(await loadPack(id));
      } catch (e) {
        console.warn(e);
      }
    }
    openPopover('Add a sticker', (el) => {
      el.classList.add('characters-grid');
      for (const pack of packs) for (const item of pack.items.filter((i) => i.kind === 'sticker')) {
        const b = button('', () => {
          placeOnPage(editor, createObject('sticker', { assetRef: `${pack.id}/${item.id}`, w: 220, h: 220 }));
          closePopover();
        });
        const img = document.createElement('img');
        img.src = `${import.meta.env.BASE_URL}packs/${pack.id}/${item.file}`;
        img.alt = item.id.replace(/-/g, ' ');
        b.append(img);
        b.setAttribute('aria-label', img.alt);
        el.append(b);
      }
    });
  },
});

/** While one character is selected, offer its expressions. */
export function setup(editor) {
  let bar = null;
  const refresh = () => {
    const ids = editor.selection;
    const object = ids.length === 1 ? editor.currentPage.objects.find((o) => o.id === ids[0]) : null;
    if (!object || object.type !== 'character') {
      if (bar) bar.remove();
      bar = null;
      return;
    }
    if (!bar) {
      injectStyle();
      bar = document.createElement('div');
      bar.className = 'characters-pop';
      // Bottom right, beside the page rather than over the comic.
      Object.assign(bar.style, { top: 'auto', left: 'auto', right: '1rem', bottom: '8.5rem', maxWidth: '15rem' });
      bar.setAttribute('aria-label', 'Expression');
      document.body.append(bar);
    }
    bar.textContent = '';
    for (const e of EXPRESSIONS) {
      const b = button(EXPRESSION_LABELS[e], () => {
        editor.stack.execute(updateObject(editor.comic, editor.currentPageId, object.id, { expression: e }, 'expression'));
        editor.stack.sealLast();
      });
      b.setAttribute('aria-pressed', String(object.expression === e));
      bar.append(b);
    }
    bar.append(button('✏️ Change look', () => {
      changeCharacter(editor, object.characterId).catch((err) => console.error(err));
    }));
  };
  const offs = [editor.on('selection', refresh), editor.on('change', refresh), editor.on('page', refresh)];
  return () => {
    for (const off of offs) if (typeof off === 'function') off();
    if (bar) bar.remove();
  };
}

/**
 * Blocky characters and stickers (plan A6): renderers for "character" and
 * "sticker" objects, and tools to place them.
 */
import { registry } from '../../core/registry.js';
import { renderers } from '../../core/renderers.js';
import { addObject, updateObject } from '../../core/edits.js';
import { createObject } from '../../format/comic.js';
import { loadPack, svgText, recolour } from '../../assets/packs.js';
import { partBoxes, partRef, starterCharacters, EXPRESSIONS, SLOT_COLOURS } from './parts.js';

const PACK = 'blocky-basic';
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
  const pack = await loadPack(PACK);
  const boxes = partBoxes(object.w, object.h);
  const children = [];
  const skin = character.colors.skin || '#f2c9a0';
  for (const arm of [boxes.armLeft, boxes.armRight]) {
    children.push(new fabric.Rect({
      left: arm.x, top: arm.y, width: arm.w, height: arm.h, fill: skin, stroke: '#1d1d1d', strokeWidth: 4, strokeUniform: true,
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

/** Make sure the comic has the starter characters, inside the current transaction. */
function ensureCharacter(editor, character) {
  if (editor.comic.characters.some((c) => c.id === character.id)) return;
  const comic = editor.comic;
  editor.stack.execute({
    label: 'add character',
    do() { comic.characters.push(JSON.parse(JSON.stringify(character))); },
    undo() {
      const i = comic.characters.findIndex((c) => c.id === character.id);
      if (i >= 0) comic.characters.splice(i, 1); // never remove the wrong one
    },
  });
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
}
function closePopover() {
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
.characters-pop { position: fixed; left: 10rem; top: 4.5rem; z-index: 20; background: #fff; border: 3px solid #1d1d1d;
  border-radius: 14px; padding: 0.6rem; display: flex; flex-wrap: wrap; gap: 0.5rem; max-width: 26rem;
  box-shadow: 0 6px 20px rgba(0,0,0,.25); }
.characters-head { width: 100%; display: flex; justify-content: space-between; align-items: center; font-weight: bold; }
.characters-grid img { width: 64px; height: 64px; display: block; }`;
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
      for (const character of starterCharacters()) {
        el.append(button(`🧍 ${character.name}`, () => {
          editor.stack.transaction(`add ${character.name}`, () => {
            ensureCharacter(editor, character);
            placeOnPage(editor, createObject('character', { characterId: character.id, w: 300, h: 600, expression: 'happy' }));
          });
          closePopover();
        }));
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
    const pack = await loadPack(PACK);
    openPopover('Add a sticker', (el) => {
      el.classList.add('characters-grid');
      for (const item of pack.items.filter((i) => i.kind === 'sticker')) {
        const b = button('', () => {
          placeOnPage(editor, createObject('sticker', { assetRef: `${PACK}/${item.id}`, w: 220, h: 220 }));
          closePopover();
        });
        const img = document.createElement('img');
        img.src = `${import.meta.env.BASE_URL}packs/${PACK}/${item.file}`;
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
      bar.style.top = 'auto';
      bar.style.bottom = '8.5rem';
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
  };
  editor.on('selection', refresh);
  editor.on('change', refresh);
  editor.on('page', refresh);
}

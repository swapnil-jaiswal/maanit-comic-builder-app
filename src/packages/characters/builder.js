/**
 * The character builder (plan B1): pick a style, the parts and the colours,
 * see the character change as you go, then save it to the comic.
 * The preview is plain HTML images laid out like the canvas drawing, so it
 * needs no extra Fabric canvas (plan B7: one live canvas).
 */
import { loadPack, svgText, recolour } from '../../assets/packs.js';
import {
  partBoxes, partRef, packFor, chooseStyle, cleanName, BUILDER_SLOTS, SWATCHES, SLOT_COLOURS, MAX_NAME,
} from './parts.js';
import {
  BLOCKWORLD_STYLE, BLOCKWORLD_PACK, BLOCKWORLD_SWATCHES, blockworldLayers, blockworldColours, blockworldBox,
  BLOCKWORLD_INK_HEIGHT, BLOCKWORLD_INK_BOTTOM, recolourBlock,
} from './blockworld.js';
import {
  MODERN_STYLE, MODERN_FRAME, MODERN_INK_HEIGHT, MODERN_SWATCHES, modernLayers, modernColours, modernBox, isEmptyLayer, recolourModern,
} from './modern.js';
import { makeLayerCache } from './layerCache.js';
import { PICTURE_STYLE } from '../mychars/poses.js';
import {
  MODERN_GROUPS, MODERN_COLOUR_KEYS, MODERN_COLOUR_LABELS, applyModernOption, modernOptionValue,
} from './modernOptions.js';
import {
  BLOCKWORLD_GROUPS, BLOCKWORLD_COLOUR_KEYS, BLOCKWORLD_COLOUR_LABELS,
  applyBlockworldOption, blockworldOptionValue, canEditBlockworld,
} from './blockworldOptions.js';

const SLOT_LABELS = { head: '🙂 Head', body: '👕 Body', legs: '👖 Legs', accessory: '🧢 Extra' };
const COLOUR_LABELS = { skin: 'Skin', shirt: 'Top', pants: 'Bottom', hat: 'Hat' };
const STYLE_LABELS = {
  blocky: '🧱 Blocky', cartoon: '🙂 Cartoon', [MODERN_STYLE]: '🧑 Modern', [BLOCKWORLD_STYLE]: '🧊 Block world',
};
/** Names a child understands for the modern swatches, in swatch order. */
const SKIN_NAMES = ['Lightest', 'Light', 'Light tan', 'Tan', 'Brown', 'Dark brown', 'Deep'];
const HAIR_NAMES = ['Black', 'Dark brown', 'Brown', 'Blonde', 'Red', 'Grey'];
/** The one word each modern colour swatch says, for aria-label and title. */
const MODERN_SWATCH_NAMES = { skin: SKIN_NAMES, hair: HAIR_NAMES };
/**
 * The block-world swatches named for the colour they actually paint, in
 * swatch order: these lists are not the modern ones (a beige swatch is not
 * "Hair Red" here), and every key a block-world character has is named.
 */
const BLOCKWORLD_SWATCH_NAMES = {
  skin: ['Lightest', 'Light', 'Light tan', 'Tan', 'Brown', 'Dark brown', 'Deep'],
  hair: ['Black', 'Dark brown', 'Brown', 'Auburn', 'Sand', 'Mauve'],
  shirt: ['Coral', 'Teal', 'Lilac', 'Sunshine', 'Fern', 'Sky', 'White', 'Black'],
  pants: ['Moss', 'Mauve', 'Teal', 'Slate', 'Navy', 'Rust', 'Black'],
  shoes: ['Charcoal', 'Cherry', 'Sky', 'Sunshine', 'White', 'Black'],
  hat: ['Cream', 'Coral', 'Mauve', 'Sunshine', 'Fern', 'Black'],
};
/**
 * The names of one style's swatches for one colour key.
 * @param {string} style
 * @param {string} key
 * @returns {readonly string[]}
 */
function swatchNames(style, key) {
  const names = style === BLOCKWORLD_STYLE ? BLOCKWORLD_SWATCH_NAMES : MODERN_SWATCH_NAMES;
  return names[key] || [];
}
/** Names a child understands, by item id (both styles share the ids). */
const PART_NAMES = {
  'head-square': 'Plain head', 'head-hair': 'Hair', 'head-helmet': 'Helmet',
  'body-shirt': 'T-shirt', 'body-hoodie': 'Hoodie', 'body-armour': 'Armour',
  'legs-pants': 'Trousers', 'legs-shorts': 'Shorts',
  'acc-none': 'No extra', 'acc-cap': 'Cap', 'acc-headphones': 'Headphones',
};
const PREVIEW_W = 150;
const PREVIEW_H = 300;

/** A data URL for an SVG pack item in a colour. */
async function partUrl(ref, colour) {
  const svg = recolour(await svgText(ref), colour || null);
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

/**
 * A data URL for one modern layer: its own colour plus the skin colour that
 * shows inside it (for example a shirt neckline). A layer that will not load
 * is skipped rather than failing the whole preview.
 * @param {{ ref: string, colour: string | null }} layer
 * @param {string} skin
 * @returns {Promise<string | null>}
 */
async function modernLayerUrl(layer, skin) {
  try {
    const svg = recolourModern(await svgText(layer.ref), layer.colour, skin);
    // An empty layer (glasses-none, an empty hair-back) is not an image.
    if (isEmptyLayer(svg)) return null;
    return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  } catch (e) {
    console.warn(`Could not draw ${layer.ref}:`, e);
    return null;
  }
}

/**
 * A data URL for one block-world layer: its own colour (three shades) plus the
 * skin colour that shows inside it (a neck, or hands through a sleeve).
 * @param {{ ref: string, colour: string | null }} layer
 * @param {string} skin
 * @returns {Promise<string | null>}
 */
async function blockworldLayerUrl(layer, skin) {
  try {
    const svg = recolourBlock(await svgText(layer.ref), layer.colour, skin);
    // An empty layer (hat-none, or any other "none" part) is not an image.
    if (isEmptyLayer(svg)) return null;
    return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  } catch (e) {
    console.warn(`Could not draw ${layer.ref}:`, e);
    return null;
  }
}

/** The art pack of a style (the block-world style names its pack itself). */
function packIdFor(style) {
  return style === BLOCKWORLD_STYLE ? BLOCKWORLD_PACK : packFor(style);
}

// ---------------------------------------------------------- thumbnails ---

/** How many character thumbnails are kept (one 64 px card each). */
export const THUMB_CACHE_LIMIT = 60;

/** The card thumbnails, by character id and look, so opening the picker is fast. */
const thumbCache = makeLayerCache(THUMB_CACHE_LIMIT);

/**
 * What a character's thumbnail depends on: its style, every part, every colour
 * and (for a picture character) its poses. A change makes a new key, and
 * forgetCharacterArt() also drops the old one.
 * @param {object} character
 * @returns {string}
 */
export function characterArtKey(character) {
  const poses = (character.poses || []).map((pose) => pose.hash).join(',');
  return `${character.style}|${JSON.stringify(character.parts || {})}|${JSON.stringify(character.colors || {})}|${poses}`;
}

/** One layer as an <image> filling a box of the composed SVG. */
function artImage(url, box) {
  return `<image href="${url}" x="${box.x}" y="${box.y}" width="${box.w}" height="${box.h}"/>`;
}

/** The composed illustration of one character, as an SVG string, or null. */
async function characterArtSvg(character) {
  const style = character.style;
  const pack = await loadPack(packIdFor(style));
  if (style === MODERN_STYLE) {
    const box = modernBox(MODERN_FRAME.w, MODERN_FRAME.h);
    const skin = modernColours(character).skin;
    const urls = await Promise.all(modernLayers(pack, character, 'happy')
      .map((layer) => modernLayerUrl(layer, skin)));
    const art = urls.filter(Boolean).map((url) => artImage(url, box)).join('');
    // Cropped to the ink: the frame has empty space above and below the kid.
    const top = MODERN_FRAME.h - MODERN_INK_HEIGHT;
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${MODERN_FRAME.w}" height="${MODERN_INK_HEIGHT}" viewBox="0 ${top} ${MODERN_FRAME.w} ${MODERN_INK_HEIGHT}">${art}</svg>`;
  }
  if (style === BLOCKWORLD_STYLE) {
    const box = blockworldBox(MODERN_FRAME.w, MODERN_FRAME.h);
    const skin = blockworldColours(character).skin;
    const urls = await Promise.all(blockworldLayers(pack, character, 'happy')
      .map((layer) => blockworldLayerUrl(layer, skin)));
    const art = urls.filter(Boolean).map((url) => artImage(url, box)).join('');
    // The block-world frame is anchored on the feet: crop to the figure's ink.
    const s = box.h / MODERN_FRAME.h;
    const top = box.y + (BLOCKWORLD_INK_BOTTOM - BLOCKWORLD_INK_HEIGHT) * s;
    const height = BLOCKWORLD_INK_HEIGHT * s;
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${MODERN_FRAME.w}" height="${Math.round(height)}" viewBox="0 ${Math.round(top)} ${MODERN_FRAME.w} ${Math.round(height)}">${art}</svg>`;
  }
  // Blocky and cartoon: the same boxes the canvas uses, with the arms drawn.
  const boxes = partBoxes(300, 600);
  const skin = character.colors.skin || '#f2c9a0';
  const strokes = [boxes.armLeft, boxes.armRight].map((arm) => `<rect x="${arm.x}" y="${arm.y}" width="${arm.w}" height="${arm.h}"`
    + ` fill="${skin}" stroke="#1d1d1d" stroke-width="4" rx="${style === 'cartoon' ? arm.w / 2 : 0}"/>`).join('');
  const parts = [];
  for (const slot of ['legs', 'body', 'head', 'eyes', 'mouth', 'accessory']) {
    const ref = partRef(pack, character, slot, 'happy');
    if (!ref) continue;
    parts.push(artImage(await partUrl(ref, character.colors[SLOT_COLOURS[slot]]), boxes[slot]));
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" width="300" height="600" viewBox="0 0 300 600">${strokes}${parts.join('')}</svg>`;
}

/**
 * A 64 px card thumbnail's data URL for a character, from the art it is drawn
 * with on the page. Cached: the same look is composed once.
 * @param {object} character
 * @returns {Promise<string | null>} null when its art cannot be drawn
 */
export async function characterArtUrl(character) {
  // A picture character has no pack art: the picker shows its own picture.
  if (!character || character.style === PICTURE_STYLE) return null;
  const key = `${character.id}|${characterArtKey(character)}`;
  return thumbCache.get(key, async () => {
    try {
      const svg = await characterArtSvg(character);
      return svg ? `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}` : null;
    } catch (e) {
      console.warn('Could not draw a character thumbnail:', e);
      return null;
    }
  });
}

/**
 * Forget a character's cached thumbnails, after the builder changed its look.
 * @param {string} shapeId the character's id
 */
export function forgetCharacterArt(shapeId) {
  for (const key of thumbCache.keys()) if (key.startsWith(`${shapeId}|`)) thumbCache.remove(key);
}

/** Packs that load; a missing style pack just hides that style. */
async function availableStyles() {
  const out = [];
  for (const style of Object.keys(STYLE_LABELS)) {
    try {
      await loadPack(packIdFor(style));
      out.push(style);
    } catch (e) {
      console.warn(e);
    }
  }
  return out;
}

let styled = false;
function injectStyle() {
  if (styled) return;
  styled = true;
  const s = document.createElement('style');
  s.textContent = `
.characters-builder { border: 3px solid #1d1d1d; border-radius: 16px; padding: 0.8rem; max-width: min(46rem, 96vw);
  max-height: 94vh; overflow: hidden; }
.characters-builder::backdrop { background: rgba(0,0,0,.35); }
.characters-builder-form { display: flex; flex-direction: column; gap: 0.4rem; min-height: 0; max-height: calc(94vh - 1.6rem - 6px); }
.characters-builder-body { display: flex; gap: 1rem; align-items: flex-start; flex-wrap: nowrap; flex: 1 1 auto; min-height: 0; }
.characters-preview { position: sticky; top: 0; width: ${PREVIEW_W}px; height: ${PREVIEW_H}px; flex: none;
  background: #f4f7ff; border-radius: 12px; }
.characters-preview > * { position: absolute; }
.characters-choices { flex: 1; min-width: 16rem; min-height: 0; align-self: stretch; max-height: 100%; overflow-y: auto; display: flex; flex-direction: column; gap: 0.5rem; padding-right: 0.3rem; }
.characters-builder-buttons { position: sticky; bottom: 0; display: flex; gap: 0.5rem; justify-content: flex-end;
  background: #fff; padding: 0.5rem 0 0.1rem; border-top: 2px solid #e6e6e6; }
.characters-row { display: flex; flex-wrap: wrap; gap: 0.35rem; align-items: center; }
.characters-row-label { width: 100%; font-weight: bold; }
.characters-option { padding: 2px; min-width: 52px; min-height: 52px; }
.characters-option-text { font-size: 18px; padding: 0.4rem 0.7rem; min-width: 44px; }
.characters-option img { width: 44px; height: 44px; display: block; }
.characters-swatch { width: 44px; height: 44px; min-width: 44px; padding: 0; border: 3px solid #fff;
  box-shadow: 0 0 0 2px #888; }
.characters-swatch[aria-pressed='true'] { box-shadow: 0 0 0 4px #1d1d1d; }
.characters-option[aria-pressed='true'] { outline: 4px solid #2f6fdf; background: #e6f0ff; color: #1d1d1d; }
.characters-name { font-size: 1.1em; padding: 0.4rem; width: 12rem; }
.characters-note { font-size: 18px; font-weight: bold; margin: 0.5rem 0; }
`;
  document.head.append(s);
}

/**
 * Open the builder.
 * @param {object} start the character to start from (a copy is edited)
 * @param {{ title: string, saveLabel: string }} text
 * @returns {Promise<object | null>} the finished character, or null if cancelled
 */
export async function openBuilder(start, { title, saveLabel }) {
  injectStyle();
  let styles = [];
  let draft = JSON.parse(JSON.stringify(start));
  // After the deep copy: a character saved without every colour gets the
  // style's defaults for the keys it is missing (so no key colour is drawn).
  if (draft.style === MODERN_STYLE) draft.colors = modernColours(draft);
  if (draft.style === BLOCKWORLD_STYLE) draft.colors = blockworldColours(draft);
  // What the child chose in each style, so switching back restores it.
  let styleMemory = {};

  const dialog = document.createElement('dialog');
  dialog.className = 'characters-builder';
  dialog.setAttribute('aria-label', title);
  const form = document.createElement('form');
  form.method = 'dialog';
  form.className = 'characters-builder-form';
  const heading = document.createElement('h2');
  heading.textContent = title;
  heading.style.margin = '0 0 0.5rem';

  const nameLabel = document.createElement('label');
  nameLabel.textContent = 'Name ';
  const name = document.createElement('input');
  name.className = 'characters-name';
  name.maxLength = MAX_NAME;
  name.value = draft.name;
  name.placeholder = 'Hero name';
  name.autocomplete = 'off';
  nameLabel.append(name);

  const body = document.createElement('div');
  body.className = 'characters-builder-body';
  const preview = document.createElement('div');
  preview.className = 'characters-preview';
  preview.setAttribute('aria-hidden', 'true');
  const choices = document.createElement('div');
  choices.className = 'characters-choices';
  body.append(preview, choices);

  const buttons = document.createElement('div');
  buttons.className = 'dialog-buttons characters-builder-buttons';
  // Cancel is not a submit button, so Enter in the name box saves.
  const cancel = document.createElement('button');
  cancel.type = 'button';
  cancel.textContent = 'Cancel';
  cancel.addEventListener('click', () => dialog.close('cancel'));
  const save = document.createElement('button');
  save.value = 'save';
  save.className = 'primary';
  save.textContent = saveLabel;
  buttons.append(cancel, save);
  save.type = 'submit';

  form.append(heading, nameLabel, body, buttons);
  dialog.append(form);
  document.body.append(dialog);

  let drawToken = 0;
  async function drawPreview() {
    const mine = ++drawToken;
    const pack = await loadPack(packIdFor(draft.style));
    // The modern and block-world styles are one figure in one frame: every
    // layer sits in the same 1 : 3 box, back to front, so the parts line up
    // by construction.
    if (draft.style === MODERN_STYLE || draft.style === BLOCKWORLD_STYLE) {
      const block = draft.style === BLOCKWORLD_STYLE;
      const box = block ? blockworldBox(PREVIEW_W, PREVIEW_H) : modernBox(PREVIEW_W, PREVIEW_H);
      const skin = block ? blockworldColours(draft).skin : (draft.colors.skin || '#f2c9a0');
      const draws = block ? blockworldLayers(pack, draft, 'happy') : modernLayers(pack, draft, 'happy');
      const urls = await Promise.all(draws.map((layer) => (block
        ? blockworldLayerUrl(layer, skin)
        : modernLayerUrl(layer, skin))));
      if (mine !== drawToken) return;
      const layers = [];
      for (const url of urls) {
        if (!url) continue;
        const img = document.createElement('img');
        img.src = url;
        img.alt = '';
        Object.assign(img.style, { left: `${box.x}px`, top: `${box.y}px`, width: `${box.w}px`, height: `${box.h}px` });
        layers.push(img);
      }
      preview.replaceChildren(...layers);
      // The frame that is actually drawn: the layers arrive one frame at a
      // time, so this is the visible state a test (or a person) can wait for.
      preview.dataset.style = draft.style;
      return;
    }
    const boxes = partBoxes(PREVIEW_W, PREVIEW_H);
    const layers = [];
    const skin = draft.colors.skin || '#f2c9a0';
    for (const arm of [boxes.armLeft, boxes.armRight]) {
      const div = document.createElement('div');
      Object.assign(div.style, {
        left: `${arm.x}px`, top: `${arm.y}px`, width: `${arm.w}px`, height: `${arm.h}px`,
        background: skin, border: '2px solid #1d1d1d', boxSizing: 'border-box',
        borderRadius: draft.style === 'cartoon' ? `${arm.w / 2}px` : '0',
      });
      layers.push(div);
    }
    for (const slot of ['legs', 'body', 'head', 'eyes', 'mouth', 'accessory']) {
      const ref = partRef(pack, draft, slot, 'happy');
      if (!ref) continue;
      const img = document.createElement('img');
      img.src = await partUrl(ref, draft.colors[SLOT_COLOURS[slot]]);
      img.alt = '';
      const b = boxes[slot];
      Object.assign(img.style, { left: `${b.x}px`, top: `${b.y}px`, width: `${b.w}px`, height: `${b.h}px` });
      layers.push(img);
    }
    if (mine === drawToken) {
      preview.replaceChildren(...layers);
      preview.dataset.style = draft.style;
    }
  }

  function pressed(button, on) {
    button.setAttribute('aria-pressed', String(on));
  }

  /** Buttons whose aria-pressed is re-read in place (no re-render). */
  let pressedChecks = [];
  function pressedSync(button, check) {
    pressed(button, check());
    pressedChecks.push(() => pressed(button, check()));
  }
  function updatePressed() {
    for (const check of pressedChecks) check();
  }

  /**
   * A row of text buttons, one per appearance option of one group.
   * @param {string} label the row's name (one emoji and a word)
   * @param {readonly { value: string, label: string }[]} options
   * @param {() => string} current the value the character has now (re-read in place)
   * @param {(value: string) => void} choose called with the option that was pressed
   */
  function optionRow(label, options, current, choose) {
    const row = document.createElement('div');
    row.className = 'characters-row';
    row.setAttribute('role', 'group');
    row.setAttribute('aria-label', label);
    const head = document.createElement('span');
    head.className = 'characters-row-label';
    head.textContent = label;
    row.append(head);
    for (const option of options) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'characters-option characters-option-text';
      b.textContent = option.label;
      b.setAttribute('aria-label', option.label);
      pressedSync(b, () => current() === option.value);
      b.addEventListener('click', () => {
        choose(option.value);
        refresh();
      });
      row.append(b);
    }
    return row;
  }

  /** A colour row: the style's swatches plus the "any colour" picker. */
  function colourRow(label, key, swatches) {
    const row = document.createElement('div');
    row.className = 'characters-row';
    row.setAttribute('role', 'group');
    row.setAttribute('aria-label', `${label} colour`);
    const head = document.createElement('span');
    head.className = 'characters-row-label';
    head.textContent = `🎨 ${label}`;
    row.append(head);
    const names = swatchNames(draft.style, key);
    swatches.forEach((colour, i) => {
      const name = names[i] || colour;
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'characters-swatch';
      b.style.background = colour;
      b.setAttribute('aria-label', `${label} ${name}`);
      b.title = `${label} ${name}`;
      pressedSync(b, () => draft.colors[key] === colour);
      b.addEventListener('click', () => {
        draft.colors[key] = colour;
        refresh();
      });
      row.append(b);
    });
    const picker = document.createElement('input');
    picker.type = 'color';
    picker.value = draft.colors[key] || '#ffffff';
    picker.setAttribute('aria-label', `Any ${label.toLowerCase()} colour`);
    picker.style.width = '44px';
    picker.style.height = '44px';
    picker.addEventListener('change', () => {
      draft.colors[key] = picker.value.toLowerCase();
      refresh();
    });
    row.append(picker);
    return row;
  }

  /** The modern appearance rows, then the modern colour rows, in order. */
  function modernRows() {
    const out = [];
    for (const group of MODERN_GROUPS) {
      out.push(optionRow(group.label, group.options, () => modernOptionValue(draft, group.key),
        (value) => { draft = applyModernOption(draft, group.key, value); }));
    }
    for (const key of MODERN_COLOUR_KEYS) out.push(colourRow(MODERN_COLOUR_LABELS[key], key, MODERN_SWATCHES[key]));
    return out;
  }

  /** The block-world appearance rows, then its colour rows, in order. */
  function blockworldRows() {
    const out = [];
    for (const group of BLOCKWORLD_GROUPS) {
      out.push(optionRow(group.label, group.options, () => blockworldOptionValue(draft, group.key),
        (value) => { draft = applyBlockworldOption(draft, group.key, value); }));
    }
    for (const key of BLOCKWORLD_COLOUR_KEYS) {
      out.push(colourRow(BLOCKWORLD_COLOUR_LABELS[key], key, BLOCKWORLD_SWATCHES[key]));
    }
    return out;
  }

  async function drawChoices() {
    const pack = await loadPack(packIdFor(draft.style));
    pressedChecks = [];
    const rows = [];

    // A pet or a monster is a fixed preset: only its name can change.
    if (draft.style === BLOCKWORLD_STYLE && !canEditBlockworld(draft)) {
      const note = document.createElement('p');
      note.className = 'characters-note';
      note.textContent = '🐾 Pets and monsters keep their look';
      rows.push(note);
      return rows;
    }

    if (styles.length > 1) {
      const row = document.createElement('div');
      row.className = 'characters-row';
      const label = document.createElement('span');
      label.className = 'characters-row-label';
      label.textContent = 'Style';
      row.append(label);
      for (const style of styles) {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'characters-option characters-option-text';
        b.textContent = STYLE_LABELS[style];
        pressedSync(b, () => draft.style === style);
        b.addEventListener('click', () => {
          // Choosing the selected style is a no-op; coming back to a style
          // restores the parts and colours chosen in it.
          const next = chooseStyle(styleMemory, draft, style);
          styleMemory = next.memory;
          draft = next.draft;
          if (draft.style === MODERN_STYLE) draft.colors = modernColours(draft);
          if (draft.style === BLOCKWORLD_STYLE) draft.colors = blockworldColours(draft);
          refresh();
        });
        row.append(b);
      }
      rows.push(row);
    }

    if (draft.style === BLOCKWORLD_STYLE) {
      rows.push(...blockworldRows());
      return rows;
    }

    if (draft.style === MODERN_STYLE) {
      rows.push(...modernRows());
      return rows;
    }

    for (const slot of BUILDER_SLOTS) {
      const row = document.createElement('div');
      row.className = 'characters-row';
      row.setAttribute('role', 'group');
      row.setAttribute('aria-label', SLOT_LABELS[slot]);
      const label = document.createElement('span');
      label.className = 'characters-row-label';
      label.textContent = SLOT_LABELS[slot];
      row.append(label);
      for (const item of pack.items.filter((i) => i.kind === 'part' && i.slot === slot)) {
        const ref = `${pack.id}/${item.id}`;
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'characters-option';
        const partName = PART_NAMES[item.id] || item.tags[0] || item.id;
        b.setAttribute('aria-label', partName);
        b.title = partName;
        const img = document.createElement('img');
        img.alt = '';
        img.src = await partUrl(ref, draft.colors[SLOT_COLOURS[slot]]);
        b.append(img);
        pressedSync(b, () => partRef(pack, draft, slot, null) === ref);
        b.addEventListener('click', () => {
          draft.parts[slot] = ref;
          refresh();
        });
        row.append(b);
      }
      rows.push(row);
    }

    for (const key of Object.keys(SWATCHES)) {
      const row = document.createElement('div');
      row.className = 'characters-row';
      row.setAttribute('role', 'group');
      row.setAttribute('aria-label', `${COLOUR_LABELS[key]} colour`);
      const label = document.createElement('span');
      label.className = 'characters-row-label';
      label.textContent = `🎨 ${COLOUR_LABELS[key]}`;
      row.append(label);
      for (const colour of SWATCHES[key]) {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'characters-swatch';
        b.style.background = colour;
        b.setAttribute('aria-label', `${COLOUR_LABELS[key]} ${colour}`);
        pressedSync(b, () => draft.colors[key] === colour);
        b.addEventListener('click', () => {
          draft.colors[key] = colour;
          refresh();
        });
        row.append(b);
      }
      const picker = document.createElement('input');
      picker.type = 'color';
      picker.value = draft.colors[key] || '#ffffff';
      picker.setAttribute('aria-label', `Any ${COLOUR_LABELS[key].toLowerCase()} colour`);
      picker.style.width = '44px';
      picker.style.height = '44px';
      picker.addEventListener('change', () => {
        draft.colors[key] = picker.value.toLowerCase();
        refresh();
      });
      row.append(picker);
      rows.push(row);
    }
    return rows;
  }

  let choicesToken = 0;
  let panelStyle = null;
  async function refresh() {
    const mine = ++choicesToken;
    drawPreview().catch((e) => console.error(e));
    // Same style: the rows are still the right ones, so only their pressed
    // state changes. A style switch needs the other style's rows.
    if (panelStyle === draft.style) { updatePressed(); return; }
    const scroll = choices.scrollTop;
    const rows = await drawChoices();
    if (mine !== choicesToken) return;
    choices.replaceChildren(...rows);
    panelStyle = draft.style;
    choices.scrollTop = scroll;
  }

  // The dialog opens at once; the option rows fill in as the packs arrive.
  // Listen for close before the packs load: a quick click on the save button
  // must still be heard.
  dialog.returnValue = 'cancel';
  const closed = new Promise((resolve) => {
    dialog.addEventListener('close', () => resolve(dialog.returnValue), { once: true });
  });
  dialog.showModal();
  name.focus();
  styles = await availableStyles();
  if (dialog.open && !styles.includes(draft.style)) {
    const next = chooseStyle(styleMemory, draft, styles[0] || 'blocky');
    styleMemory = next.memory;
    draft = next.draft;
  }
  if (dialog.open) await refresh();

  const answer = await closed;
  const typed = name.value;
  dialog.remove();
  if (answer !== 'save') return null;
  return { ...draft, name: cleanName(typed, start.name || 'New hero') };
}

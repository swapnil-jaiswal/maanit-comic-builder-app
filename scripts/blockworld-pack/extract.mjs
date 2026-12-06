#!/usr/bin/env node
/**
 * Build public/packs/blockworld-basic/ from the approved sample.
 *
 * The sample holds six block-world figures (each <g id="character-N"> translated
 * by (N - 1) * 300, every part a group in the figure's local 0..300 x 0..900
 * frame) and a strip of six props. This script cuts the groups out with a
 * nesting-aware scan (groups ARE nested: it counts <g> and </g>), drops the
 * groups and ids (they carry nothing but names, so a flat list of elements
 * draws the same), keys the three people's own colours to the art keys and
 * writes one SVG per item plus pack.json.
 *
 * Colour keys: every key has three shades, front / top / side. The three face
 * paths of a block are painted front, top, side in that order, so the first
 * three colours of a block are its shades; every other colour of that block is
 * a texture square and snaps to the nearest shade. In the head and the neck the
 * person's skin becomes the part's own key (MAIN); in the other parts it becomes
 * the SKIN key (hands inside the arms). Colours that are not part of the block
 * (blush, eyes, outline, a cream vest, a teal hat band) are left alone.
 *
 * Usage: node scripts/blockworld-pack/extract.mjs [sample.svg]
 */
/* global process, console */
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SAMPLE = process.argv[2] ? path.resolve(process.argv[2]) : path.join(HERE, 'blockworld-sample.svg');
const OUT = path.join(HERE, '../../public/packs/blockworld-basic');

/** Outline colour, kept everywhere. */
const OUTLINE = '#2a2430';
/** The part's own colour: front, top, side. */
const MAIN = ['#ff00ff', '#ff99ff', '#990099'];
/** Skin showing inside another part (hands in the arms). */
const SKIN = ['#00ffff', '#99ffff', '#009999'];
/** Colours that are never keyed even when they sit inside a block. */
const KEEP = new Set([OUTLINE, 'none', '#fff8e9', '#df947d', '#f4deb2', '#fff0ce', '#e6cda3']);

const COLOUR_ATTR_RE = /\b(fill|stroke)="(#[0-9a-fA-F]{3,8})"/g;
const TAG_RE = /<[^>]+>/g;

const text = readFileSync(SAMPLE, 'utf8');

/* ---------------------------------------------------------------- reading */

/**
 * Cut one group out of the sample by id.
 * Groups are nested, so the scan counts opening and closing tags; a
 * self-closing <g/> is an empty group.
 * @param {string} markup
 * @param {string} id
 * @returns {{ inner: string, attrs: string }|null}
 */
function findGroup(markup, id) {
  const open = new RegExp(`<g id="${id}"([^>]*?)(/?)>`).exec(markup);
  if (!open) return null;
  if (open[2] === '/') return { inner: '', attrs: open[1] };
  const start = open.index + open[0].length;
  let depth = 1;
  const re = /<g\b[^>]*?(\/?)>|<\/g>/g;
  re.lastIndex = start;
  let m;
  while ((m = re.exec(markup))) {
    if (m[0] === '</g>') {
      depth -= 1;
      if (depth === 0) return { inner: markup.slice(start, m.index), attrs: open[1] };
    } else if (m[1] !== '/') {
      depth += 1;
    }
  }
  throw new Error(`group ${id} is not closed`);
}

/**
 * The direct children of a group body, in document order: groups keep their
 * body, leaf elements are returned as they are.
 * @param {string} markup
 * @returns {{ name: string, id: string, inner: string, raw: string }[]}
 */
function topNodes(markup) {
  const nodes = [];
  const re = /<(\/?)([a-zA-Z][\w:-]*)([^>]*?)(\/?)>/g;
  let depth = 0;
  let open = null;
  let m;
  while ((m = re.exec(markup))) {
    const [tag, close, name, attrs, self] = m;
    if (close) {
      depth -= 1;
      if (depth === 0 && open) {
        nodes.push({ name: open.name, id: open.id, inner: markup.slice(open.start, m.index), raw: markup.slice(open.tagStart, m.index + tag.length) });
        open = null;
      }
      continue;
    }
    if (depth === 0) {
      const idMatch = /\bid="([^"]*)"/.exec(attrs);
      const id = idMatch ? idMatch[1] : '';
      if (self === '/' || !isContainer(name)) {
        // A leaf element: it stands alone.
        nodes.push({ name, id, inner: '', raw: tag });
        continue;
      }
      open = { name, id, start: m.index + tag.length, tagStart: m.index };
    }
    if (self !== '/') depth += 1;
  }
  return nodes;
}

/** Elements that wrap other elements. */
function isContainer(name) {
  return name === 'g' || name === 'svg' || name === 'defs' || name === 'symbol';
}

/** Every leaf element under a markup string, in document order, without ids. */
function leaves(markup) {
  return topNodes(markup)
    .map((n) => (isContainer(n.name) ? leaves(n.inner) : stripIds(n.raw)))
    .filter((s) => s.length > 0)
    .join('');
}

function stripIds(markup) {
  return markup.replace(/\s+id="[^"]*"/g, '').replace(/\s+data-[a-z-]+="[^"]*"/g, '');
}

/* ---------------------------------------------------------------- colours */

function attrOf(tag, name) {
  const m = new RegExp(`\\b${name}="([^"]*)"`).exec(tag);
  return m ? m[1] : null;
}

/** Every distinct colour used anywhere in a markup string, in document order. */
function distinctColours(markup) {
  const seen = [];
  const out = [];
  for (const tag of markup.match(TAG_RE) || []) {
    COLOUR_ATTR_RE.lastIndex = 0;
    let m;
    while ((m = COLOUR_ATTR_RE.exec(tag))) {
      const c = m[2].toLowerCase();
      if (KEEP.has(c) || seen.includes(c)) continue;
      seen.push(c);
      out.push(c);
    }
  }
  return out;
}

function rgb(hex) {
  const h = hex.length === 4
    ? `#${hex[1]}${hex[1]}${hex[2]}${hex[2]}${hex[3]}${hex[3]}`
    : hex;
  return [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
}

function nearest(colour, shades) {
  const [r, g, b] = rgb(colour);
  let best = shades[0];
  let bestD = Infinity;
  for (const s of shades) {
    const [sr, sg, sb] = rgb(s);
    const d = (r - sr) ** 2 + (g - sg) ** 2 + (b - sb) ** 2;
    if (d < bestD) { bestD = d; best = s; }
  }
  return best;
}

/**
 * Map every colour of one block to a shade of a key.
 * The block's first three colours are its front, top and side; the rest are
 * texture squares and snap to the nearest of those three.
 * @param {string} blockMarkup
 * @param {string[]} triplet MAIN or SKIN
 * @returns {Map<string,string>}
 */
function shadeMap(blockMarkup, triplet) {
  const colours = distinctColours(blockMarkup);
  const shades = colours.slice(0, 3);
  const map = new Map();
  if (shades.length === 0) return map;
  for (const c of colours) map.set(c, nearest(c, shades) === shades[0] ? triplet[0]
    : nearest(c, shades) === shades[1] ? triplet[1] : triplet[2] ?? triplet[0]);
  return map;
}

/** Replace the colours of a markup string through one or more maps, first map wins. */
function keyMarkup(markup, ...maps) {
  return markup.replace(TAG_RE, (tag) => tag.replace(COLOUR_ATTR_RE, (all, name, colour) => {
    const c = colour.toLowerCase();
    for (const map of maps) if (map.has(c)) return `${name}="${map.get(c)}"`;
    return all;
  }));
}

/* ----------------------------------------------------------------- pieces */

const skins = {}; // person -> Map(sample skin colour -> MAIN or SKIN shade), built on demand

/**
 * The people's skin, read from their head block and mapped to either the part's
 * own key (head, neck) or the SKIN key (anywhere else).
 * @param {number} n
 * @param {boolean} ownKey
 * @returns {Map<string,string>}
 */
function skinMap(n, ownKey) {
  if (!skins[n]) skins[n] = findGroup(text, `head-block-${n}`).inner;
  return shadeMap(skins[n], ownKey ? MAIN : SKIN);
}

function group(id) {
  const g = findGroup(text, id);
  if (!g) throw new Error(`the sample has no group ${id}`);
  return g.inner;
}

/**
 * The sample paints one 4 px round-joined outline and leaves the rest
 * unfilled. Both are set on the root and dropped from every element: every
 * element carries its own fill, so nothing changes on screen and the parts stay
 * small enough for the old laptop.
 */
const ROOT_ATTRS = 'fill="none" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"';

const PAINTED = /^<(path|rect|circle|ellipse|line|polyline|polygon)\b/;

/** Move the repeated outline and "no fill" attributes up to the root. */
function hoistOutline(markup) {
  return markup.replace(TAG_RE, (tag) => {
    if (!PAINTED.test(tag)) return tag;
    if (!/\bfill="/.test(tag)) throw new Error(`element without a fill: ${tag}`);
    // Path data needs no space before a command letter or a minus sign.
    return tag
      .replace(/ fill="none"/g, '')
      .replace(/ stroke-width="4"/g, '')
      .replace(/ stroke-linecap="round"/g, '')
      .replace(/ stroke-linejoin="round"/g, '')
      .replace(/\bd="([^"]*)"/, (all, d) => `d="${d.replace(/\s+(?=[A-Za-z-])/g, '')}"`);
  });
}

/** The local 300 x 900 frame every part shares. */
function svg(markup) {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 300 900" width="300" height="900" ${ROOT_ATTRS}>${hoistOutline(markup)}</svg>\n`;
}

/** The first block of a part: its three face paths and its texture squares. */
function firstBlock(markup) {
  const nodes = topNodes(markup);
  const lead = nodes.find((n) => isContainer(n.name));
  return lead ? lead.inner : markup;
}

/**
 * One person's part: flatten it, key its own block colour and the person's skin.
 * @param {string} sourceId the sample group, e.g. legs-1
 * @param {number} person 1..3
 * @param {boolean} skinIsOwn the head and the neck carry skin as their own colour
 */
function personPart(sourceId, person, skinIsOwn) {
  const markup = leaves(group(sourceId));
  const own = shadeMap(firstBlock(group(sourceId)), MAIN);
  const skin = skinMap(person, skinIsOwn);
  return keyMarkup(markup, own, skin);
}

/** A whole creature figure minus its shadow, its label and its face. */
function creatureBody(n) {
  const nodes = topNodes(group(`character-${n}`));
  const out = [];
  for (const node of nodes) {
    if (!node.id || node.id === `shadow-${n}` || node.id === `label-${n}`) continue;
    if (node.id === `head-${n}`) {
      // Only the block groups of the head; the loose elements are the face.
      for (const child of topNodes(node.inner)) {
        if (child.name === 'g' && child.id !== `lantern-face-${n}`) out.push(leaves(child.inner));
      }
      continue;
    }
    out.push(leaves(node.raw));
  }
  return out.join('');
}

/** The loose elements of head-N: the face drawn on top of the head block. */
function looseFace(n) {
  const nodes = topNodes(group(`head-${n}`));
  return nodes.filter((x) => !isContainer(x.name)).map((x) => stripIds(x.raw)).join('');
}

const loose = (n, keep) => topNodes(group(`head-${n}`))
  .filter((x) => !isContainer(x.name))
  .filter((x) => keep(stripIds(x.raw)))
  .map((x) => stripIds(x.raw))
  .join('');

/* ------------------------------------------------------------------ items */

/** id -> { slot, role, tags, recolourable, markup } */
const ITEMS = [];
const add = (id, slot, role, markup, opts = {}) => {
  ITEMS.push({
    id,
    slot,
    role,
    markup,
    tags: [...(opts.default ? ['default'] : []), ...(opts.happy ? ['happy'] : []), role],
    recolourable: opts.recolourable ?? false,
  });
};

add('hair-back-none', 'hair-back', 'none', '', { default: true, recolourable: true });
add('hair-back-builder', 'hair-back', 'builder', personPart('hair-back-2', 2, false), { recolourable: true });

add('back-none', 'back', 'none', '', { default: true });
add('back-explorer', 'back', 'explorer', leaves(group('backpack-1')));

const PERSON = { explorer: 1, builder: 2, trader: 3 };
for (const [role, n] of Object.entries(PERSON)) {
  add(`legs-${role}`, 'legs', role, personPart(`legs-${n}`, n, false), { default: role === 'explorer', recolourable: true });
  add(`shoes-${role}`, 'shoes', role, personPart(`feet-${n}`, n, false), { default: role === 'explorer', recolourable: true });
  add(`body-${role}`, 'body', role, personPart(`body-${n}`, n, false), { default: role === 'explorer', recolourable: true });
  add(`arms-${role}`, 'arms', role, personPart(`arms-${n}`, n, false), { default: role === 'explorer', recolourable: true });
  add(`hair-front-${role}`, 'hair-front', role, personPart(`hair-${n}`, n, false), { default: role === 'explorer', recolourable: true });
  add(`held-${role}`, 'held', role, leaves(group(`held-item-${n}`)), { default: role === 'none' });
}
add('legs-none', 'legs', 'none', '', { recolourable: true });
add('shoes-none', 'shoes', 'none', '', { recolourable: true });
add('arms-none', 'arms', 'none', '', { recolourable: true });
add('hair-front-none', 'hair-front', 'none', '', { recolourable: true });
add('held-none', 'held', 'none', '', { default: true });

add('body-fox', 'body', 'fox', creatureBody(4, 'muzzle-4'));
add('body-golem', 'body', 'golem', creatureBody(5, 'lantern-case-5'));
add('body-dragon', 'body', 'dragon', creatureBody(6, 'dragon-snout-6'));

add('neck-none', 'neck', 'none', '', { recolourable: true });
add('neck-explorer', 'neck', 'explorer', personPart('neck-1', 1, true), { default: true, recolourable: true });

add('head-none', 'head', 'none', '', { recolourable: true });
add('head-explorer', 'head', 'explorer', keyMarkup(leaves(group('head-block-1')), shadeMap(group('head-block-1'), MAIN)), { default: true, recolourable: true });
// The trader's head is his block plus his own nose block.
add('head-trader', 'head', 'trader', keyMarkup(leaves(firstBlock(group('head-3'))) + leaves(group('nose-block-3')), shadeMap(group('head-block-3'), MAIN)), { recolourable: true });

const EYES = '#2a2430';
const HIGHLIGHT = '#fff8e9';
add('eyes-none', 'eyes', 'none', '', { default: false });
add('eyes-explorer', 'eyes', 'explorer', loose(1, (raw) => [EYES, HIGHLIGHT].includes((attrOf(raw, 'fill') || '').toLowerCase())), { default: true, happy: true });
// The fox and the dragon carry their whole face (eyes, nose, mouth, whiskers,
// the fox's cream mask) as loose elements of the head; the golem's face is its
// lantern plate plus the features drawn on it.
add('eyes-fox', 'eyes', 'fox', looseFace(4), { happy: true });
add('eyes-golem', 'eyes', 'golem', leaves(group('lantern-face-5')) + looseFace(5), { happy: true });
add('eyes-dragon', 'eyes', 'dragon', looseFace(6), { happy: true });

add('mouth-none', 'mouth', 'none', '', { default: false });
add('mouth-explorer', 'mouth', 'explorer', loose(1, (raw) => /^<path\b/.test(raw) || (attrOf(raw, 'fill') || '').toLowerCase() === '#df947d'), { default: true, happy: true });

add('hat-none', 'hat', 'none', '', { default: true, recolourable: true });
add('hat-explorer', 'hat', 'explorer', leaves(group('hat-1')), { recolourable: true });
add('hat-trader', 'hat', 'trader', keyMarkup(leaves(group('hat-3')), shadeMap(group('hat-crown-3'), MAIN)), { recolourable: true });

add('accessory-none', 'accessory', 'none', '', { default: true });
add('accessory-builder', 'accessory', 'builder', leaves(group('accessories-2')));
// The trader's cream apron and its badge, kept in the sample's own colours.
add('accessory-trader', 'accessory', 'trader', leaves(group('accessories-3')));

const BASE_IDS = ITEMS.map((i) => i.id);
if (new Set(BASE_IDS).size !== BASE_IDS.length) throw new Error('duplicate item id');
if (BASE_IDS.length !== 48) throw new Error(`expected 48 base parts, built ${BASE_IDS.length}`);

/** The 15 expression variants piece 4 draws: listed here so the index is complete. */
const EXPRESSION_BASES = ['eyes-explorer', 'mouth-explorer', 'eyes-fox', 'eyes-golem', 'eyes-dragon'];
const EXPRESSIONS = ['sad', 'angry', 'surprised'];

/** Slot paint order, back to front. */
const SLOT_ORDER = ['hair-back', 'back', 'legs', 'shoes', 'body', 'arms', 'neck', 'head',
  'eyes', 'mouth', 'hair-front', 'hat', 'accessory', 'held'];

/* ----------------------------------------------------------------- props */

const PROPS = [
  ['ore-crystal', 'prop-crystal-ore-block'],
  ['chest', 'prop-treasure-chest'],
  ['sword', 'prop-sword'],
  ['torch', 'prop-torch'],
  ['bench', 'prop-crafting-bench'],
  ['signpost', 'prop-signpost'],
];

/** Every number a d/x/y/width/height puts on the page, as x/y pairs. */
function inkBox(markup) {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  const see = (x, y) => {
    minX = Math.min(minX, x); maxX = Math.max(maxX, x);
    minY = Math.min(minY, y); maxY = Math.max(maxY, y);
  };
  for (const tag of markup.match(TAG_RE) || []) {
    const name = /^<([a-z]+)/.exec(tag)[1];
    if (name === 'rect') {
      const x = Number(attrOf(tag, 'x') ?? 0);
      const y = Number(attrOf(tag, 'y') ?? 0);
      see(x, y);
      see(x + Number(attrOf(tag, 'width')), y + Number(attrOf(tag, 'height')));
    } else if (name === 'path') {
      let cx = 0;
      let cy = 0;
      let sx = 0;
      let sy = 0;
      const tokens = (attrOf(tag, 'd') || '').match(/[MmLlHhVvZz]|-?\d+(?:\.\d+)?/g) || [];
      let cmd = 'M';
      for (let i = 0; i < tokens.length; i++) {
        const t = tokens[i];
        if (/^[MmLlHhVvZz]$/.test(t)) {
          cmd = t;
          if (t === 'Z' || t === 'z') { cx = sx; cy = sy; see(cx, cy); }
          continue;
        }
        const a = Number(t);
        if (cmd === 'M' || cmd === 'L') { cx = a; cy = Number(tokens[++i]); if (cmd === 'M') { sx = cx; sy = cy; } }
        else if (cmd === 'm' || cmd === 'l') { cx += a; cy += Number(tokens[++i]); if (cmd === 'm') { sx = cx; sy = cy; } }
        else if (cmd === 'H') cx = a;
        else if (cmd === 'h') cx += a;
        else if (cmd === 'V') cy = a;
        else if (cmd === 'v') cy += a;
        see(cx, cy);
      }
    }
  }
  return { minX, minY, maxX, maxY };
}

/** A 4 px outline sticks 2 px out of the geometry; the cell gets an 8 px margin. */
const HALF_STROKE = 2;
const MARGIN = 8;

function sticker(id, groupId) {
  const markup = stripIds(leaves(group(groupId)));
  const box = inkBox(markup);
  if (!Number.isFinite(box.minX)) throw new Error(`${id}: no ink found`);
  const x = Math.floor(box.minX - HALF_STROKE - MARGIN);
  const y = Math.floor(box.minY - HALF_STROKE - MARGIN);
  const w = Math.ceil(box.maxX + HALF_STROKE + MARGIN) - x;
  const h = Math.ceil(box.maxY + HALF_STROKE + MARGIN) - y;
  const svgText = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${x} ${y} ${w} ${h}" width="${w}" height="${h}" ${ROOT_ATTRS}>${hoistOutline(markup)}</svg>\n`;
  return { id, file: `${id}.svg`, width: w, height: h, markup: svgText, box: { x, y, w, h } };
}

/* ------------------------------------------------------------------ write */

mkdirSync(OUT, { recursive: true });
const written = [];
for (const item of ITEMS) {
  writeFileSync(path.join(OUT, `${item.id}.svg`), svg(item.markup));
  written.push(item.id);
}

const stickers = PROPS.map(([id, groupId]) => sticker(id, groupId));
for (const s of stickers) {
  writeFileSync(path.join(OUT, s.file), s.markup);
  written.push(s.id);
}

/** Items grouped by slot, base before its expression variants. */
const packItems = [];
for (const slot of SLOT_ORDER) {
  for (const item of ITEMS.filter((i) => i.slot === slot)) {
    packItems.push({ id: item.id, kind: 'part', slot, file: `${item.id}.svg`, width: 300, height: 900, tags: item.tags, recolourable: item.recolourable });
    if (EXPRESSION_BASES.includes(item.id)) {
      for (const e of EXPRESSIONS) {
        packItems.push({ id: `${item.id}-${e}`, kind: 'part', slot, file: `${item.id}-${e}.svg`, width: 300, height: 900, tags: [e], recolourable: item.recolourable });
      }
    }
  }
}
for (const s of stickers) {
  packItems.push({ id: s.id, kind: 'sticker', file: s.file, width: s.width, height: s.height, tags: ['blockworld'], recolourable: false });
}

const value = (v) => (Array.isArray(v) ? `[${v.map((x) => JSON.stringify(x)).join(', ')}]` : JSON.stringify(v));
const inline = (o) => `{ ${Object.entries(o).map(([k, v]) => `${JSON.stringify(k)}: ${value(v)}`).join(', ')} }`;
const packJson = [
  '{',
  ' "formatVersion": 1,',
  ' "id": "blockworld-basic",',
  ' "name": "Block world",',
  ' "style": "blockworld",',
  ' "licence": {',
  '  "id": "CC0-1.0",',
  '  "author": "Comic Studio contributors",',
  '  "url": "https://creativecommons.org/publicdomain/zero/1.0/"',
  ' },',
  ' "items": [',
  packItems.map((i) => `  ${inline(i)}`).join(',\n'),
  ' ]',
  '}',
  '',
].join('\n');
writeFileSync(path.join(OUT, 'pack.json'), packJson);

/* --------------------------------------------------------------- report */

/** A person's ink: top of the hair to the bottom of the shoes. */
function personInk(n) {
  const parts = ['legs', 'feet', 'body', 'arms', 'neck', 'head', 'hair', 'hat', 'accessories', 'held-item']
    .filter((p) => findGroup(text, `${p}-${n}`) !== null);
  const markup = parts.map((p) => leaves(group(`${p}-${n}`))).join('');
  const box = inkBox(markup);
  return { top: box.minY, bottom: box.maxY, height: box.maxY - box.minY };
}

const inks = [1, 2, 3].map((n) => ({ n, ...personInk(n) }));
const height = Math.max(...inks.map((i) => i.height));

console.log(`wrote ${written.length} SVGs and pack.json (${packItems.length} items) to ${OUT}`);
console.log(`people ink: ${inks.map((i) => `#${i.n} ${i.top}..${i.bottom} = ${i.height}`).join(', ')}`);
console.log(`ink height (tallest person, hair top to shoe bottom): ${height} px of 900 (modern kids: 695)`);
console.log(`stickers: ${stickers.map((s) => `${s.id} ${s.width}x${s.height}`).join(', ')}`);

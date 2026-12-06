#!/usr/bin/env node
/**
 * Build public/packs/modern-basic/ from the approved sample.
 *
 * Reads the six-kid sample (each kid is <g id="kid-kN"> translated by
 * (N - 1) * 300, every part a <g id="<part>-kN"> drawn in the kid's local
 * 0..300 x 0..900 frame), cuts each chosen part out with NO translate, keys the
 * kid's own colours to the two art keys (#ff00ff = the part's colour,
 * #00ffff = skin inside another part) and writes one 300 x 900 SVG per item
 * plus pack.json.
 *
 * Usage: node scripts/modern-pack/extract.mjs [sample.svg]
 */
/* global process, console */
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SAMPLE = process.argv[2] ? path.resolve(process.argv[2]) : path.join(HERE, 'modern-sample2.svg');
const OUT = path.join(HERE, '../../public/packs/modern-basic');

/** One #2a2430 outline, 4 px, everywhere. */
const OUTLINE = '#2a2430';
/** Key for "the part's own colour". */
const KEY_OWN = '#ff00ff';
/** Key for "skin showing inside another part". */
const KEY_SKIN = '#00ffff';
/** Colours that are never keyed: outline, eye/teeth white, lips, cheek blush. */
const KEEP = new Set([OUTLINE, '#ffffff', '#7a2d36', '#e36f7c', '#ff7b7b']);

const COLOUR_ATTR_RE = /\b(fill|stroke)="(#[0-9a-fA-F]{3,8})"/g;
const TAG_RE = /<[^>]+>/g;

/** @param {string} markup @param {string} name @returns {string|null} */
function attr(markup, name) {
  const m = new RegExp(`${name}="([^"]*)"`).exec(markup);
  return m ? m[1] : null;
}

/** Every literal colour used in a markup string, lower case, in order. */
function colours(markup) {
  const out = [];
  COLOUR_ATTR_RE.lastIndex = 0;
  let m;
  while ((m = COLOUR_ATTR_RE.exec(markup))) out.push(m[2].toLowerCase());
  return out;
}

/** Read the sample and return Map<'k1', Map<'head', { attrs, inner }>>. */
function readKids(text) {
  const kids = new Map();
  for (const line of text.split('\n')) {
    const open = /<g id="kid-(k\d)"[^>]*>/.exec(line);
    if (!open) continue;
    // The kid group is the last element on its line, so dropping the final
    // </g> leaves exactly the kid's own children.
    const body = line.slice(open.index + open[0].length).replace(/<\/g>\s*$/, '');
    const groups = new Map();
    const re = /<g id="([a-z-]+)-k\d"([^>]*?)(\/>|>([\s\S]*?)<\/g>)/g;
    let g;
    while ((g = re.exec(body))) groups.set(g[1], { attrs: g[2], inner: g[4] ?? '' });
    kids.set(`k${open[1].slice(1)}`, groups);
  }
  return kids;
}

/** The colours a kid's own skin and hair are painted with. */
function kidColours(kid) {
  const body = kid.get('body');
  const head = kid.get('head');
  const front = kid.get('hair-front');
  const skin = body ? colours(body.inner)[0] : colours(head.inner)[0];
  const hair = new Set(colours(front.inner).filter((c) => c !== OUTLINE));
  return {
    skin,
    hair,
    shirt: attr(kid.get('shirt').attrs, 'data-colour').toLowerCase(),
    bottoms: colours(kid.get('bottoms').inner)[0],
    shoes: colours(kid.get('shoes').inner)[0],
  };
}

/**
 * Replace colours with the art keys.
 * role 'skin' (body, ears, head): the skin is #ff00ff.
 * role 'hair' (hair-*, eyebrows-*): every colour but the outline is hair.
 * role 'wear' (shirt, bottoms, shoes): the own colour is #ff00ff.
 * role 'face' (eyes, nose, mouth, glasses): nothing is recoloured.
 * In every role the kid's skin, when it is not the part's own colour, becomes
 * #00ffff, and a colour nobody knows (a derived shade) becomes a faint
 * outline-coloured stroke or fill.
 */
function keyColours(markup, kid, role, own) {
  const map = new Map();
  if (role === 'hair') {
    // Every colour but the outline in a hair part is hair (shades included).
    for (const c of colours(markup)) if (c !== OUTLINE) map.set(c, KEY_OWN);
  } else {
    if (role === 'skin') map.set(kid.skin, KEY_OWN);
    else map.set(kid.skin, KEY_SKIN);
    if (role === 'wear') map.set(own, KEY_OWN);
  }

  return markup.replace(TAG_RE, (tag) => {
    if (!/^<(path|circle|ellipse|rect|line|polygon|polyline|text)\b/.test(tag)) return tag;
    const faint = new Set();
    const out = tag.replace(COLOUR_ATTR_RE, (all, name, colour) => {
      const c = colour.toLowerCase();
      if (map.has(c)) return `${name}="${map.get(c)}"`;
      if (KEEP.has(c)) return all;
      if (role === 'hair') return `${name}="${KEY_OWN}"`;
      faint.add(name);
      return `${name}="${OUTLINE}"`;
    });
    if (faint.size === 0) return out;
    const extra = [...faint].map((n) => `${n}-opacity="0.3"`).join(' ');
    return out.endsWith('/>')
      ? `${out.slice(0, -2)} ${extra}/>`
      : `${out.slice(0, -1)} ${extra}>`;
  });
}

/** Wrap a part's elements in the shared 300 x 900 frame. */
function svg(markup) {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 300 900" width="300" height="900">${markup}</svg>\n`;
}

const HAIR_KID = { curly: 'k1', straight: 'k2', crop: 'k3', wavy: 'k4', braids: 'k5', coily: 'k6' };
const HAIR = Object.keys(HAIR_KID);

/** id -> { part, kid, role, tags, recolourable } */
const ITEMS = [];
for (const h of HAIR) ITEMS.push({ id: `hair-back-${h}`, part: 'hair-back', kid: HAIR_KID[h], role: 'hair', tags: h === 'crop' ? ['default', 'crop'] : [h], recolourable: true });
ITEMS.push({ id: 'body-kid', part: 'body', kid: 'k2', role: 'skin', tags: ['default'], recolourable: true });
ITEMS.push({ id: 'bottoms-trousers', part: 'bottoms', kid: 'k1', role: 'wear', own: 'bottoms', tags: ['default', 'trousers'], recolourable: true });
ITEMS.push({ id: 'bottoms-skirt', part: 'bottoms', kid: 'k2', role: 'wear', own: 'bottoms', tags: ['skirt'], recolourable: true });
ITEMS.push({ id: 'shoes-trainers', part: 'shoes', kid: 'k1', role: 'wear', own: 'shoes', tags: ['default', 'trainers'], recolourable: true });
ITEMS.push({ id: 'shirt-tee', part: 'shirt', kid: 'k4', role: 'wear', own: 'shirt', tags: ['default', 'tee'], recolourable: true });
ITEMS.push({ id: 'shirt-stripe', part: 'shirt', kid: 'k1', role: 'wear', own: 'shirt', tags: ['stripe'], recolourable: true });
ITEMS.push({ id: 'ears-kid', part: 'ears', kid: 'k1', role: 'skin', tags: ['default'], recolourable: true });
ITEMS.push({ id: 'head-round', part: 'head', kid: 'k1', role: 'skin', tags: ['default', 'round'], recolourable: true });
ITEMS.push({ id: 'head-oval', part: 'head', kid: 'k2', role: 'skin', tags: ['oval'], recolourable: true });
ITEMS.push({ id: 'eyes-round', part: 'eyes', kid: 'k1', role: 'face', tags: ['default', 'happy'], recolourable: false });
ITEMS.push({ id: 'eyes-almond', part: 'eyes', kid: 'k2', role: 'face', tags: ['happy', 'almond'], recolourable: false });
ITEMS.push({ id: 'eyebrows-soft', part: 'eyebrows', kid: 'k1', role: 'hair', tags: ['default', 'happy'], recolourable: true });
ITEMS.push({ id: 'nose-button', part: 'nose', kid: 'k1', role: 'face', tags: ['default', 'button'], recolourable: false });
ITEMS.push({ id: 'nose-wider', part: 'nose', kid: 'k4', role: 'face', tags: ['wider'], recolourable: false });
ITEMS.push({ id: 'mouth-thin', part: 'mouth', kid: 'k1', role: 'face', tags: ['default', 'happy', 'thin'], recolourable: false });
ITEMS.push({ id: 'mouth-full', part: 'mouth', kid: 'k3', role: 'face', tags: ['happy', 'full'], recolourable: false });
for (const h of HAIR) ITEMS.push({ id: `hair-front-${h}`, part: 'hair-front', kid: HAIR_KID[h], role: 'hair', tags: h === 'crop' ? ['default', 'crop'] : [h], recolourable: true });
ITEMS.push({ id: 'glasses-none', part: 'glasses', kid: 'k1', role: 'face', tags: ['default', 'none'], recolourable: false });
ITEMS.push({ id: 'glasses-round', part: 'glasses', kid: 'k1', role: 'face', tags: ['round'], recolourable: false });

/** The 15 expression variants piece 4 draws; listed here so the index is complete. */
const EXPRESSION_BASES = ['eyes-round', 'eyes-almond', 'eyebrows-soft', 'mouth-thin', 'mouth-full'];
const EXPRESSIONS = ['sad', 'angry', 'surprised'];

const SLOT_ORDER = ['hair-back', 'body', 'bottoms', 'shoes', 'shirt', 'ears', 'head', 'eyes', 'eyebrows', 'nose', 'mouth', 'hair-front', 'glasses'];

const text = readFileSync(SAMPLE, 'utf8');
const kids = readKids(text);
if (kids.size !== 6) throw new Error(`expected 6 kids in the sample, found ${kids.size}`);

mkdirSync(OUT, { recursive: true });

const written = [];
for (const item of ITEMS) {
  const kid = kids.get(item.kid);
  if (!kid) throw new Error(`${item.id}: no kid ${item.kid}`);
  const group = kid.get(item.part);
  if (!group) throw new Error(`${item.id}: kid ${item.kid} has no ${item.part}`);
  const ctx = kidColours(kid);
  const markup = item.id === 'glasses-none' || group.inner.trim() === ''
    ? ''
    : keyColours(group.inner, ctx, item.role, ctx[item.own]);
  writeFileSync(path.join(OUT, `${item.id}.svg`), svg(markup));
  written.push(item.id);
}

/** Items grouped by slot, base before its expression variants. */
const packItems = [];
for (const slot of SLOT_ORDER) {
  for (const item of ITEMS.filter((i) => i.part === slot)) {
    packItems.push({ id: item.id, kind: 'part', slot, file: `${item.id}.svg`, width: 300, height: 900, tags: item.tags, recolourable: item.recolourable });
    if (EXPRESSION_BASES.includes(item.id)) {
      for (const e of EXPRESSIONS) {
        packItems.push({ id: `${item.id}-${e}`, kind: 'part', slot, file: `${item.id}-${e}.svg`, width: 300, height: 900, tags: [e], recolourable: item.recolourable });
      }
    }
  }
}

const value = (v) => (Array.isArray(v) ? `[${v.map((x) => JSON.stringify(x)).join(', ')}]` : JSON.stringify(v));
const inline = (o) => `{ ${Object.entries(o).map(([k, v]) => `${JSON.stringify(k)}: ${value(v)}`).join(', ')} }`;
const packJson = [
  '{',
  ' "formatVersion": 1,',
  ' "id": "modern-basic",',
  ' "name": "Modern kids",',
  ' "style": "modern",',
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

console.log(`wrote ${written.length} SVGs and pack.json (${packItems.length} items) to ${OUT}`);

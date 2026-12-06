#!/usr/bin/env node
/**
 * Writes the sad / angry / surprised face parts of the "block-world" pack.
 *
 * The happy faces are the base items (eyes-explorer, mouth-explorer, eyes-fox,
 * eyes-golem, eyes-dragon) cut out of the approved sheet by piece 1. This script
 * cuts the same faces out of the same sheet, so it can move them, and writes one
 * 300 x 900 SVG per expression. Nothing is hand drawn: every variant is the base
 * face with its eyes, brows and mouth reshaped, and its colours are untouched
 * (the faces are never recoloured, so no #ff00ff key appears here).
 *
 * Rules used (brief, piece 4):
 * - eyes: sad = 3 px lower and 4 px shorter; angry = 4 px shorter from the top;
 *   surprised = 4 px taller and 2 px wider on each side, highlight kept.
 * - brows: a 4 px slanting line above each eye. sad points down outward, angry
 *   points down inward, surprised sits raised and level. A base that already
 *   carries brows (the golem) keeps its own shape, tilted the same way.
 * - mouth: sad = the mouth flipped (corners down) and moved 4 px down; angry =
 *   a flat line across the old mouth; surprised = a 12 x 12 square centred on
 *   the old mouth.
 * - blush: kept except on the angry face.
 *
 * Usage: node scripts/blockworld-pack/expressions.mjs [sample.svg]
 * The sample defaults to the copy piece 1 adds next to this script.
 */
/* global process, console, Buffer */

import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.join(HERE, '../../public/packs/blockworld-basic');
const DEFAULT_SAMPLE = path.join(HERE, 'blockworld-sample.svg');

/** One #2a2430 outline, 4 px, everywhere (the root element carries the width). */
const OUTLINE = '#2a2430';
/** The SVG root piece 1 writes for every part: one shared 300 x 900 frame. */
const ROOT =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 300 900" width="300" height="900"' +
  ' fill="none" stroke-width="4" stroke-linecap="round" stroke-linejoin="round">';

/**
 * Where each face lives on the sheet, and which of its loose shapes the item
 * carries. The explorer's face is cut in two items (eyes and mouth), the
 * creatures carry their whole face.
 * @type {Record<string, { head: string, blocks: string[], face?: string, parts?: 'eyes'|'mouth' }>}
 */
const FACES = {
  'eyes-explorer': { head: 'head-1', blocks: ['head-block-1'], parts: 'eyes' },
  'mouth-explorer': { head: 'head-1', blocks: ['head-block-1'], parts: 'mouth' },
  'eyes-fox': { head: 'head-4', blocks: ['head-block-4'] },
  'eyes-golem': { head: 'head-5', blocks: ['lantern-case-5'], face: 'lantern-face-5' },
  'eyes-dragon': { head: 'head-6', blocks: ['dragon-head-6', 'dragon-snout-6'] },
};

const EXPRESSIONS = ['sad', 'angry', 'surprised'];

/** @param {string} text @param {string} id @returns {string} the inner markup of <g id> */
function groupInner(text, id) {
  const open = text.indexOf(`<g id="${id}"`);
  if (open < 0) throw new Error(`no group ${id} in the sample`);
  const start = text.indexOf('>', open) + 1;
  let depth = 1;
  const re = /<g\b|<\/g>/g;
  re.lastIndex = start;
  let m;
  while ((m = re.exec(text))) {
    depth += m[0] === '</g>' ? -1 : 1;
    if (depth === 0) return text.slice(start, m.index);
  }
  throw new Error(`unclosed group ${id}`);
}

/** @param {string} text @param {string} id @returns {string} the whole <g id> element */
function groupWhole(text, id) {
  const open = text.indexOf(`<g id="${id}"`);
  if (open < 0) throw new Error(`no group ${id} in the sample`);
  const start = text.indexOf('>', open) + 1;
  let depth = 1;
  const re = /<g\b|<\/g>/g;
  re.lastIndex = start;
  let m;
  while ((m = re.exec(text))) {
    depth += m[0] === '</g>' ? -1 : 1;
    if (depth === 0) return text.slice(open, m.index + m[0].length);
  }
  throw new Error(`unclosed group ${id}`);
}

/**
 * One shape with its attributes, groups flattened away.
 * @typedef {{ name: string, attrs: Record<string, string> }} Element
 */

/** Attributes the shared 300 x 900 root already carries, so items leave them off. */
const ROOT_DEFAULTS = { fill: 'none', 'stroke-width': '4', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' };

/** @param {string} markup @returns {Element[]} the rects and paths, in paint order */
function parseElements(markup) {
  const out = [];
  for (const m of markup.matchAll(/<(rect|path)\b([^>]*?)\/?>/g)) {
    /** @type {Record<string, string>} */
    const attrs = {};
    for (const a of m[2].matchAll(/([a-z-]+)="([^"]*)"/g)) {
      if (ROOT_DEFAULTS[a[1]] !== a[2]) attrs[a[1]] = a[2];
    }
    // Same path style as the base files piece 1 writes: no space before a command
    // or before a negative number.
    if (attrs.d) attrs.d = attrs.d.replace(/\s+([A-Za-z])/g, '$1').replace(/([\d.])\s+(-)/g, '$1$2');
    out.push({ name: m[1], attrs });
  }
  return out;
}

/** Attribute order of the base files, so diffs stay readable. */
const ATTR_ORDER = [
  'x',
  'y',
  'width',
  'height',
  'd',
  'fill',
  'stroke',
  'stroke-width',
  'stroke-linecap',
  'stroke-linejoin',
];

/** @param {Element} el @returns {string} one SVG element */
function emit(el) {
  const keys = Object.keys(el.attrs);
  const order = ATTR_ORDER.filter((k) => k in el.attrs).concat(keys.filter((k) => !ATTR_ORDER.includes(k)));
  return `<${el.name} ${order.map((k) => `${k}="${el.attrs[k]}"`).join(' ')}/>`;
}

/**
 * The loose face of one head group: its block (or case) removed, the face plate
 * inlined, and any other group (a block the face sits on) dropped.
 * @param {string} text the sample
 * @param {string} base one of FACES
 * @returns {string} markup without the blocks the face is painted on
 */
function faceMarkup(text, base) {
  const spec = FACES[base];
  let inner = groupInner(text, spec.head);
  for (const id of spec.blocks) inner = inner.replace(groupWhole(inner, id), '');
  if (spec.face) inner = inner.replace(groupWhole(inner, spec.face), groupInner(inner, spec.face));
  // Leftover groups are blocks (the fox muzzle, the golem's face is handled
  // above); those stay in the body item, so only their loose siblings are face.
  let prev;
  do {
    prev = inner;
    inner = inner.replace(/<g\b[^>]*>(?:(?!<g\b|<\/g>)[\s\S])*<\/g>/g, '');
  } while (inner !== prev);
  return inner;
}

/**
 * The happy face item of a base, exactly as piece 1 writes it.
 * @param {string} sampleText the approved sheet
 * @param {string} base eyes-explorer, mouth-explorer, eyes-fox, eyes-golem or eyes-dragon
 * @returns {string} a 300 x 900 SVG
 */
export function cutBase(sampleText, base) {
  if (!FACES[base]) throw new Error(`unknown face ${base}`);
  const { elements } = faceParts(sampleText, base);
  return `${ROOT}${elements.map(emit).join('')}</svg>`;
}

/** @param {string} d path data @returns {number[][]} every point the path visits */
function pathPoints(d) {
  const pts = [];
  let x = 0;
  let y = 0;
  let sx = 0;
  let sy = 0;
  let cmd = '';
  const tokens = d.match(/[MmLlHhVvZz]|-?\d*\.?\d+/g) || [];
  let i = 0;
  /** @returns {number} the next number in the path data */
  const num = () => Number(tokens[i++]);
  while (i < tokens.length) {
    if (/^[A-Za-z]$/.test(tokens[i])) cmd = tokens[i++];
    const rel = cmd === cmd.toLowerCase();
    if (cmd === 'Z' || cmd === 'z') {
      x = sx;
      y = sy;
      pts.push([x, y]);
      continue;
    }
    if (cmd === 'H' || cmd === 'h') x = rel ? x + num() : num();
    else if (cmd === 'V' || cmd === 'v') y = rel ? y + num() : num();
    else {
      const nx = num();
      const ny = num();
      x = rel ? x + nx : nx;
      y = rel ? y + ny : ny;
      if (cmd === 'M' || cmd === 'm') {
        sx = x;
        sy = y;
      }
    }
    pts.push([x, y]);
  }
  return pts;
}

/**
 * @typedef {{ minX: number, minY: number, maxX: number, maxY: number }} Box
 */

/** @param {number[][]} pts @returns {Box} */
function boxOf(pts) {
  const box = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
  for (const [x, y] of pts) {
    box.minX = Math.min(box.minX, x);
    box.minY = Math.min(box.minY, y);
    box.maxX = Math.max(box.maxX, x);
    box.maxY = Math.max(box.maxY, y);
  }
  return box;
}

/** @param {Element} el @returns {Box} the box of a rect or a path */
function elementBox(el) {
  if (el.name === 'rect') {
    const x = Number(el.attrs.x);
    const y = Number(el.attrs.y);
    return { minX: x, minY: y, maxX: x + Number(el.attrs.width), maxY: y + Number(el.attrs.height) };
  }
  return boxOf(pathPoints(el.attrs.d));
}

/** @param {Box} a @param {Box} b @returns {boolean} true when the boxes touch */
function overlaps(a, b) {
  return a.minX < b.maxX && b.minX < a.maxX && a.minY < b.maxY && b.minY < a.maxY;
}

/**
 * Sort a face's shapes into the parts an expression may touch.
 * @param {Element[]} elements a cut face
 * @returns {{ eyes: Element[], highlights: Element[], blushes: Element[], brow: Element|null,
 *   mouth: Element|null, others: Element[] }}
 */
function classify(elements) {
  /** @type {Element[]} */
  const eyes = [];
  /** @type {Element[]} */
  const highlights = [];
  /** @type {Element[]} */
  const blushes = [];
  /** @type {Element[]} */
  const lines = [];
  /** @type {Element[]} */
  const others = [];
  for (const el of elements) {
    if (el.name === 'rect') {
      const w = Number(el.attrs.width);
      const h = Number(el.attrs.height);
      if (w <= 4 && h <= 4) highlights.push(el);
      else if (w >= 10 && h >= 12) eyes.push(el);
      else if (w >= 10 && h <= 7) blushes.push(el);
      else others.push(el);
    } else if (!/[Zz]/.test(el.attrs.d) && (!el.attrs.fill || el.attrs.fill === 'none')) {
      lines.push(el);
    } else {
      others.push(el);
    }
  }
  // The lowest plain line is the mouth; a line above it is a brow the face came with.
  let brow = null;
  let mouth = null;
  if (lines.length > 0) {
    const sorted = lines.slice().sort((a, b) => elementBox(a).minY - elementBox(b).minY);
    mouth = sorted[sorted.length - 1];
    if (sorted.length > 1) brow = sorted[0];
  }
  return { eyes, highlights, blushes, brow, mouth, others };
}

/**
 * How far an eye and its glint move for an expression.
 * @param {string} expr sad, angry or surprised
 * @returns {{ dx: number, dy: number, dw: number, dh: number }}
 */
function eyeShift(expr) {
  if (expr === 'sad') return { dx: 0, dy: 3, dw: 0, dh: -4 };
  if (expr === 'angry') return { dx: 0, dy: 4, dw: 0, dh: -4 };
  return { dx: -2, dy: -2, dw: 4, dh: 4 };
}

/**
 * A generated brow line: 12 px long, dropping 4 px at one end.
 * @param {number} cx eye centre x
 * @param {number} eyeTop y of the top of the eye
 * @param {string} expr sad, angry or surprised
 * @param {number} centre x the face is built around (decides which end is outward)
 * @param {Box[]} blushes cheek marks the brow must not sit on
 * @returns {Element} the brow path
 */
function browLine(cx, eyeTop, expr, centre, blushes) {
  const half = 6;
  const outerLeft = cx < centre;
  let y = Math.round(expr === 'surprised' ? eyeTop - 14 : eyeTop - 12);
  const cxr = Math.round(cx);
  /** @type {Box} */
  let hit = { minX: cxr - half, minY: y, maxX: cxr + half, maxY: y + 4 };
  // Keep the brow off a cheek mark: lift it until it clears.
  for (let tries = 0; tries < 3 && blushes.some((b) => overlaps(hit, b)); tries++) {
    y -= 8;
    hit = { minX: cxr - half, minY: y, maxX: cxr + half, maxY: y + 4 };
  }
  const downOuter = expr === 'sad';
  let d;
  if (expr === 'surprised') {
    d = `M${cxr - half} ${y}H${cxr + half}`;
  } else if (downOuter === outerLeft) {
    d = `M${cxr + half} ${y}L${cxr - half} ${y + 4}`;
  } else {
    d = `M${cxr - half} ${y}L${cxr + half} ${y + 4}`;
  }
  return { name: 'path', attrs: { d, fill: 'none', stroke: OUTLINE } };
}

/**
 * Tilt a brow the face already has: sad drops the outward end, angry the inward
 * one, surprised lifts the whole brow.
 * @param {Element} el the base brow path
 * @param {string} expr sad, angry or surprised
 * @param {number} centre x the face is built around
 * @returns {Element} the same brow, sheared
 */
function tiltBrow(el, expr, centre) {
  const parts = el.attrs.d.split('M').filter((s) => s.trim() !== '');
  /** @type {string[]} */
  const out = [];
  for (const part of parts) {
    const pts = pathPoints(`M${part}`);
    const box = boxOf(pts);
    const span = Math.max(1, box.maxX - box.minX);
    const outerLeft = (box.minX + box.maxX) / 2 < centre;
    const moved = pts.map(([x, y]) => {
      if (expr === 'surprised') return [x, y - 4];
      const t = outerLeft
        ? // sad: the left end (outward) drops; angry: the right end (inward) drops
          (expr === 'sad' ? box.maxX - x : x - box.minX) / span
        : (expr === 'sad' ? x - box.minX : box.maxX - x) / span;
      return [x, Math.round(y + 3 + 4 * t)];
    });
    out.push(moved.map(([x, y], i) => `${i === 0 ? 'M' : 'L'}${x} ${y}`).join(''));
  }
  return { name: 'path', attrs: { d: out.join(''), fill: 'none', stroke: OUTLINE } };
}

/**
 * The mouth of an expression, built from the box of the base mouth.
 * @param {Box} box the base mouth
 * @param {string} expr sad, angry or surprised
 * @returns {Element} a path or the 12 x 12 surprised square
 */
function mouthShape(box, expr) {
  const x0 = Math.round(box.minX);
  const x1 = Math.round(box.maxX);
  const y0 = Math.round(box.minY);
  const y1 = Math.round(box.maxY);
  const cy = Math.round((y0 + y1) / 2);
  if (expr === 'surprised') {
    return {
      name: 'rect',
      attrs: {
        x: String(Math.round((x0 + x1) / 2) - 6),
        y: String(cy - 6),
        width: '12',
        height: '12',
        fill: 'none',
        stroke: OUTLINE,
      },
    };
  }
  // sad: the same line, flipped so the corners point down, 4 px lower.
  const d = expr === 'angry' ? `M${x0} ${cy}H${x1}` : `M${x0} ${y1 + 4}V${y0 + 4}H${x1}V${y1 + 4}`;
  return { name: 'path', attrs: { d, fill: 'none', stroke: OUTLINE } };
}

/**
 * The shapes of one item, plus the roles found in the whole face.
 * @param {string} sampleText the approved sheet
 * @param {string} base eyes-explorer, mouth-explorer, eyes-fox, eyes-golem or eyes-dragon
 * @returns {{ elements: Element[], cut: ReturnType<typeof classify> }}
 */
function faceParts(sampleText, base) {
  const elements = parseElements(faceMarkup(sampleText, base));
  const cut = classify(elements);
  const spec = FACES[base];
  if (spec.parts === 'eyes') {
    return { elements: elements.filter((el) => cut.eyes.includes(el) || cut.highlights.includes(el)), cut };
  }
  if (spec.parts === 'mouth') {
    return { elements: elements.filter((el) => el === cut.mouth || cut.blushes.includes(el)), cut };
  }
  return { elements, cut };
}

/**
 * One expression of one face: the same shapes, moved as the brief says.
 * @param {string} sampleText the approved sheet
 * @param {string} base eyes-explorer, mouth-explorer, eyes-fox, eyes-golem or eyes-dragon
 * @param {string} expr sad, angry or surprised
 * @returns {string} a 300 x 900 SVG
 */
export function expressionSvg(sampleText, base, expr) {
  const { elements, cut } = faceParts(sampleText, base);
  const shift = eyeShift(expr);
  const centres = cut.eyes.map((el) => Number(el.attrs.x) + Number(el.attrs.width) / 2);
  const centre = centres.length > 0 ? centres.reduce((a, b) => a + b, 0) / centres.length : 140;
  const browBoxes = cut.blushes.map(elementBox);
  const generated = cut.eyes.length > 0 && !cut.brow;

  /** @type {Element[]} */
  const out = [];
  let browsPlaced = false;
  let lastEye = null;
  for (const el of elements) {
    if (el === cut.brow) {
      out.push(tiltBrow(el, expr, centre));
      continue;
    }
    if (el === cut.mouth) {
      out.push(mouthShape(elementBox(el), expr));
      continue;
    }
    if (cut.blushes.includes(el)) {
      if (expr !== 'angry') out.push(el);
      continue;
    }
    if (cut.eyes.includes(el)) {
      if (generated && !browsPlaced) {
        for (const eye of cut.eyes) {
          const cx = Number(eye.attrs.x) + Number(eye.attrs.width) / 2;
          const top = Number(eye.attrs.y) + shift.dy;
          out.push(browLine(cx, top, expr, centre, browBoxes));
        }
        browsPlaced = true;
      }
      lastEye = { dx: shift.dx, dy: shift.dy };
      out.push({
        name: 'rect',
        attrs: {
          ...el.attrs,
          x: String(Number(el.attrs.x) + shift.dx),
          y: String(Number(el.attrs.y) + shift.dy),
          width: String(Number(el.attrs.width) + shift.dw),
          height: String(Number(el.attrs.height) + shift.dh),
        },
      });
      continue;
    }
    if (cut.highlights.includes(el)) {
      const d = lastEye || shift;
      out.push({
        name: 'rect',
        attrs: {
          ...el.attrs,
          x: String(Number(el.attrs.x) + d.dx),
          y: String(Number(el.attrs.y) + d.dy),
        },
      });
      continue;
    }
    out.push(el);
  }
  return `${ROOT}${out.map(emit).join('')}</svg>\n`;
}

/**
 * Write the 15 expression parts.
 * @param {string} samplePath the approved sheet
 * @returns {{ id: string, bytes: number }[]} ids and sizes written
 */
export function writeExpressions(samplePath = DEFAULT_SAMPLE) {
  const sampleText = readFileSync(samplePath, 'utf8');
  mkdirSync(OUT, { recursive: true });
  const written = [];
  for (const base of Object.keys(FACES)) {
    for (const expr of EXPRESSIONS) {
      const id = `${base}-${expr}`;
      const svg = expressionSvg(sampleText, base, expr);
      writeFileSync(path.join(OUT, `${id}.svg`), svg);
      written.push({ id, bytes: Buffer.byteLength(svg, 'utf8') });
    }
  }
  return written;
}

const invokedDirectly = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invokedDirectly) {
  const samplePath = process.argv[2] ? path.resolve(process.argv[2]) : DEFAULT_SAMPLE;
  const written = writeExpressions(samplePath);
  for (const { id, bytes } of written) console.log(`${id}.svg  ${bytes} bytes`);
  console.log(`${written.length} expression parts written from ${samplePath}`);
}

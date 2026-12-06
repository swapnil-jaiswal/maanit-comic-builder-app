import { describe, it, expect } from 'vitest';
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';
import { sanitizeSvg } from '../../src/assets/sanitizeSvg.js';
import { cutBase } from '../../scripts/blockworld-pack/expressions.mjs';

const dir = new URL('../../public/packs/blockworld-basic/', import.meta.url);
const read = (file) => readFileSync(new URL(file, dir), 'utf8');

/**
 * The approved sheet. Piece 1 also copies it into scripts/blockworld-pack/,
 * which is the default; while only this piece is on the branch, point
 * BLOCKWORLD_SAMPLE at the sheet instead of adding a second copy.
 */
const SAMPLE = process.env.BLOCKWORLD_SAMPLE
  ? process.env.BLOCKWORLD_SAMPLE
  : fileURLToPath(new URL('../../scripts/blockworld-pack/blockworld-sample.svg', import.meta.url));
if (!existsSync(SAMPLE)) {
  throw new Error(
    `block-world sheet not found at ${SAMPLE}: apply piece 1 (bw-1.patch) or set BLOCKWORLD_SAMPLE to blockworld-sample.svg`,
  );
}
const sample = readFileSync(SAMPLE, 'utf8');

const BASES = ['eyes-explorer', 'mouth-explorer', 'eyes-fox', 'eyes-golem', 'eyes-dragon'];
const EXPRESSIONS = ['sad', 'angry', 'surprised'];
const VARIANT_IDS = BASES.flatMap((b) => EXPRESSIONS.map((e) => `${b}-${e}`));

/**
 * The block (or case) a face sits on. The dragon's mouth is drawn on its snout
 * block, which is part of head-6, so the dragon face may use both head blocks.
 * @type {Record<string, string[]>}
 */
const HEAD_BLOCKS = {
  'eyes-explorer': ['head-block-1'],
  'mouth-explorer': ['head-block-1'],
  'eyes-fox': ['head-block-4'],
  'eyes-golem': ['lantern-case-5'],
  'eyes-dragon': ['dragon-head-6', 'dragon-snout-6'],
};

const { window } = new JSDOM('');
const env = {
  parse: (text) => new window.DOMParser().parseFromString(text, 'image/svg+xml'),
  serialize: (node) => new window.XMLSerializer().serializeToString(node),
};
const elementNames = (doc) => [...doc.getElementsByTagName('*')].map((el) => el.localName.toLowerCase());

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

/** @param {string} d path data @returns {number[][]} every point the path visits */
function pathPoints(d) {
  const pts = [];
  let x = 0;
  let y = 0;
  let cmd = '';
  let sx = 0;
  let sy = 0;
  const tokens = d.match(/[MmLlHhVvZz]|-?\d*\.?\d+/g) || [];
  let i = 0;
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
    if (cmd === 'H' || cmd === 'h') {
      x = rel ? x + num() : num();
    } else if (cmd === 'V' || cmd === 'v') {
      y = rel ? y + num() : num();
    } else {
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

/** @param {string[]} blocks block group ids @returns {{minX:number,minY:number,maxX:number,maxY:number}} */
function headBox(blocks) {
  const box = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
  /** @param {number} px @param {number} py */
  const add = (px, py) => {
    box.minX = Math.min(box.minX, px);
    box.minY = Math.min(box.minY, py);
    box.maxX = Math.max(box.maxX, px);
    box.maxY = Math.max(box.maxY, py);
  };
  for (const id of blocks) {
    const inner = groupInner(sample, id);
    for (const m of inner.matchAll(/<path\b[^>]*\sd="([^"]+)"/g)) {
      for (const [px, py] of pathPoints(m[1])) add(px, py);
    }
    for (const m of inner.matchAll(/<rect\b[^>]*\/>/g)) {
      const a = m[0];
      const g = (n) => Number(new RegExp(`${n}="(-?[\\d.]+)"`).exec(a)[1]);
      add(g('x'), g('y'));
      add(g('x') + g('width'), g('y') + g('height'));
    }
  }
  return box;
}

/** Every (x, y) pair the pack tests care about: rect placement and path M starts. */
function facePairs(svg) {
  const pairs = [];
  for (const m of svg.matchAll(/<rect\b[^>]*>/g)) {
    const a = m[0];
    const x = /\sx="(-?[\d.]+)"/.exec(a);
    const y = /\sy="(-?[\d.]+)"/.exec(a);
    if (x && y) pairs.push([Number(x[1]), Number(y[1])]);
  }
  for (const m of svg.matchAll(/\sd="([^"]+)"/g)) {
    for (const part of m[1].split('M').slice(1)) {
      const n = part.match(/-?\d*\.?\d+/g) || [];
      if (n.length >= 2) pairs.push([Number(n[0]), Number(n[1])]);
    }
  }
  return pairs;
}

const BASE_TEXTS = new Map(BASES.map((b) => [b, cutBase(sample, b)]));
const SCRIPT = fileURLToPath(new URL('../../scripts/blockworld-pack/expressions.mjs', import.meta.url));

describe('block-world face expressions', () => {
  it('has a file for every expression of every face base', () => {
    expect(existsSync(SCRIPT)).toBe(true);
    for (const id of VARIANT_IDS) expect(existsSync(new URL(`${id}.svg`, dir)), id).toBe(true);
  });

  it('each is a small 300 x 900 SVG that sanitising does not change', () => {
    for (const id of VARIANT_IDS) {
      const svg = read(`${id}.svg`);
      expect(Buffer.byteLength(svg, 'utf8'), id).toBeLessThan(6 * 1024);
      expect(svg, id).toMatch(/^<svg [^>]*xmlns="http:\/\/www\.w3\.org\/2000\/svg"/);
      expect(svg, id).toContain('viewBox="0 0 300 900"');
      expect(svg, id).not.toMatch(/script|href|on[a-z]+=|translate/i);
      const before = elementNames(env.parse(svg));
      expect(before[0]).toBe('svg');
      expect(before.length, `${id} draws something`).toBeGreaterThan(1);
      expect(elementNames(env.parse(sanitizeSvg(svg, env))), id).toEqual(before);
    }
  });

  it('keeps the sample face colours and never uses the recolour keys', () => {
    for (const id of VARIANT_IDS) {
      const svg = read(`${id}.svg`).toLowerCase();
      for (const key of ['#ff00ff', '#ff99ff', '#990099']) {
        expect(svg, `${id} has ${key}`).not.toContain(key);
      }
    }
  });

  it('each expression differs from its base and from the other two', () => {
    for (const base of BASES) {
      const texts = EXPRESSIONS.map((e) => read(`${base}-${e}.svg`));
      expect(new Set(texts).size, base).toBe(3);
      for (const [i, e] of EXPRESSIONS.entries()) {
        expect(texts[i], `${base}-${e} vs base`).not.toBe(BASE_TEXTS.get(base));
      }
    }
  });

  it('stays on the face: every point inside the head block of its base +/- 6 px', () => {
    for (const base of BASES) {
      const box = headBox(HEAD_BLOCKS[base]);
      for (const e of EXPRESSIONS) {
        const id = `${base}-${e}`;
        for (const [x, y] of facePairs(read(`${id}.svg`))) {
          expect(x, `${id} x`).toBeGreaterThanOrEqual(box.minX - 6);
          expect(x, `${id} x`).toBeLessThanOrEqual(box.maxX + 6);
          expect(y, `${id} y`).toBeGreaterThanOrEqual(box.minY - 6);
          expect(y, `${id} y`).toBeLessThanOrEqual(box.maxY + 6);
        }
      }
    }
  });

  it('names nothing after a game', () => {
    const files = VARIANT_IDS.map((id) => [`${id}.svg`, read(`${id}.svg`)]);
    files.push(['expressions.mjs', readFileSync(SCRIPT, 'utf8')]);
    for (const [name, text] of files) expect(text, name).not.toMatch(/minecraft|creeper|mojang|enderman/i);
  });
});

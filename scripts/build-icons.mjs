#!/usr/bin/env node
/* global process, console, Buffer */
/**
 * Draw the home-screen icons.
 *
 * The plan asks for "a plain enlargement of the existing favicon": the same
 * speech bubble, the same orange-cream page colour behind it, only bigger and
 * as PNG, because iOS and Android will not install a home-screen app without
 * one. Nothing new is drawn here — the shapes below are the numbers already in
 * public/favicon.svg, rasterised.
 *
 * Why a hand-written renderer: the repository may not add a dependency for
 * this, and the only renderer it ships (Fabric) needs a canvas. The shapes are
 * a rounded rectangle, a two-edge tail and an exclamation mark, so sixteen
 * samples per pixel is plenty and a PNG writer over zlib is about sixty lines.
 *
 * Run with `node scripts/build-icons.mjs`; the files it writes are committed,
 * and a unit test re-renders them so the committed PNGs can never drift from
 * this script.
 *
 * Colours: the page colour and the ink come from src/ui/app.css (--bg and
 * --ink); the blue is the app's --primary.
 */
import { deflateSync } from 'node:zlib';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

/** Colours, as the app's own variables name them. */
export const BG = '#f4f1ea';
export const PAPER = '#ffffff';
export const INK = '#1d1d1d';
export const BANG = '#2f6fdf';

/**
 * The favicon's shapes in its own 64-unit box (public/favicon.svg).
 * The bubble is a rounded rectangle from (4,8) to (60,48) with radius 10 and a
 * 4-unit border; the tail is the triangle (18,46) (14,60) (30,47); the "!" is
 * the text glyph, drawn here as a stem and a dot so it scales cleanly.
 */
export const SHAPES = Object.freeze({
  bubble: { left: 4, top: 8, right: 60, bottom: 48, radius: 10, stroke: 4 },
  tail: { points: [[18, 46], [14, 60], [30, 47]], stroke: 4 },
  stem: { left: 29.9, top: 23, right: 34.1, bottom: 37, radius: 1.3 },
  dot: { x: 32, y: 40.6, r: 2.5 },
});

/** A colour written as #rrggbb, as three numbers. */
export function rgb(hex) {
  return [
    Number.parseInt(hex.slice(1, 3), 16),
    Number.parseInt(hex.slice(3, 5), 16),
    Number.parseInt(hex.slice(5, 7), 16),
  ];
}

const BG_RGB = rgb(BG);
const PAPER_RGB = rgb(PAPER);
const INK_RGB = rgb(INK);
const BANG_RGB = rgb(BANG);

/** Distance from a point to a rounded rectangle's outline (negative inside). */
function roundedRectDistance(x, y, shape) {
  const halfWidth = (shape.right - shape.left) / 2 - shape.radius;
  const halfHeight = (shape.bottom - shape.top) / 2 - shape.radius;
  const centreX = (shape.left + shape.right) / 2;
  const centreY = (shape.top + shape.bottom) / 2;
  const qx = Math.abs(x - centreX) - halfWidth;
  const qy = Math.abs(y - centreY) - halfHeight;
  const outside = Math.hypot(Math.max(qx, 0), Math.max(qy, 0));
  const inside = Math.min(Math.max(qx, qy), 0);
  return outside + inside - shape.radius;
}

/** Distance from a point to a line segment. */
function segmentDistance(x, y, ax, ay, bx, by) {
  const dx = bx - ax;
  const dy = by - ay;
  const lengthSquared = dx * dx + dy * dy;
  const t = lengthSquared === 0 ? 0 : Math.min(1, Math.max(0, ((x - ax) * dx + (y - ay) * dy) / lengthSquared));
  return Math.hypot(x - (ax + t * dx), y - (ay + t * dy));
}

/** Is a point inside a polygon? The ray-casting rule; fine at these sizes. */
function insidePolygon(points, x, y) {
  let inside = false;
  for (let index = 0, previous = points.length - 1; index < points.length; previous = index, index += 1) {
    const [px, py] = points[index];
    const [qx, qy] = points[previous];
    if (py > y !== qy > y && x < ((qx - px) * (y - py)) / (qy - py) + px) inside = !inside;
  }
  return inside;
}

/**
 * The colour of one point, in the favicon's 64-unit box: the layers are drawn
 * in the SVG's own order, so the tail covers the bubble's bottom border.
 * @param {number} x
 * @param {number} y
 * @returns {number[]} r, g, b
 */
export function colourAt(x, y) {
  const bubble = SHAPES.bubble;
  const half = bubble.stroke / 2;
  const distance = roundedRectDistance(x, y, bubble);
  let colour = BG_RGB;
  if (distance <= half) colour = distance >= -half ? INK_RGB : PAPER_RGB;

  const tail = SHAPES.tail;
  const [a, b, c] = tail.points;
  // Every edge of the tail is stroked, as the favicon strokes the whole path:
  // the top edge's stroke is what merges the tail into the bubble's border
  // instead of leaving a thin seam across it.
  const tailHalf = tail.stroke / 2;
  const onTailEdge =
    segmentDistance(x, y, a[0], a[1], b[0], b[1]) <= tailHalf ||
    segmentDistance(x, y, b[0], b[1], c[0], c[1]) <= tailHalf ||
    segmentDistance(x, y, a[0], a[1], c[0], c[1]) <= tailHalf;
  if (onTailEdge) colour = INK_RGB;
  else if (insidePolygon(tail.points, x, y)) colour = PAPER_RGB;

  if (roundedRectDistance(x, y, SHAPES.stem) <= 0) colour = BANG_RGB;
  else if (Math.hypot(x - SHAPES.dot.x, y - SHAPES.dot.y) <= SHAPES.dot.r) colour = BANG_RGB;

  return colour;
}

/** Samples per pixel along each edge: 4x4 is a sixteenth of a pixel. */
const SAMPLES = 4;

/**
 * One icon as 8-bit RGBA pixels.
 *
 * A normal icon fills the whole 64-unit box. A maskable icon keeps its art
 * inside the middle 72% of the square, so iOS and Android may crop it to a
 * circle or a squircle without cutting the bubble's corners off.
 * @param {number} size
 * @param {{ maskable?: boolean }} [options]
 * @returns {Buffer}
 */
export function renderIcon(size, { maskable = false } = {}) {
  const room = maskable ? 0.72 : 1;
  const scale = (size * room) / 64;
  const offset = (size - 64 * scale) / 2;
  const pixels = Buffer.alloc(size * size * 4);
  const step = 1 / SAMPLES;
  for (let py = 0; py < size; py += 1) {
    for (let px = 0; px < size; px += 1) {
      let red = 0;
      let green = 0;
      let blue = 0;
      for (let sy = 0; sy < SAMPLES; sy += 1) {
        for (let sx = 0; sx < SAMPLES; sx += 1) {
          const x = (px + (sx + 0.5) * step - offset) / scale;
          const y = (py + (sy + 0.5) * step - offset) / scale;
          const colour = colourAt(x, y);
          red += colour[0];
          green += colour[1];
          blue += colour[2];
        }
      }
      const count = SAMPLES * SAMPLES;
      const at = (py * size + px) * 4;
      pixels[at] = Math.round(red / count);
      pixels[at + 1] = Math.round(green / count);
      pixels[at + 2] = Math.round(blue / count);
      pixels[at + 3] = 255;
    }
  }
  return pixels;
}

/** CRC-32, as a PNG chunk needs it. */
const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buffer) {
  let crc = 0xffffffff;
  for (const byte of buffer) crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

/** One PNG chunk: length, type, data, CRC of type and data. */
function chunk(type, data) {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length, 0);
  const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body), 0);
  return Buffer.concat([length, body, crc]);
}

/**
 * A PNG file from 8-bit RGBA pixels. No palette, no interlacing, one filter
 * byte of zero per row: the smallest thing every browser reads.
 * @param {number} width
 * @param {number} height
 * @param {Buffer} pixels width * height * 4 bytes
 * @returns {Buffer}
 */
export function encodePng(width, height, pixels) {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8; // 8 bits per channel
  header[9] = 6; // truecolour with alpha
  header[10] = 0; // deflate
  header[11] = 0; // adaptive filtering, as below
  header[12] = 0; // no interlacing
  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let row = 0; row < height; row += 1) {
    raw[row * (stride + 1)] = 0;
    pixels.copy(raw, row * (stride + 1) + 1, row * stride, (row + 1) * stride);
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

/** The icons the site ships: [file, size, maskable]. */
export const ICONS = Object.freeze([
  ['apple-touch-icon-180.png', 180, false],
  ['icon-192.png', 192, false],
  ['icon-512.png', 512, false],
  ['icon-512-maskable.png', 512, true],
]);

/** Where the icons go, relative to the repository root. */
export const ICON_DIR = 'public/icons';

/**
 * Write every icon. Exported so a test can render into a temporary folder
 * instead of over the committed files.
 * @param {string} dir
 * @returns {{ file: string, size: number, bytes: number }[]}
 */
export function writeIcons(dir) {
  mkdirSync(dir, { recursive: true });
  const written = [];
  for (const [name, size, maskable] of ICONS) {
    const png = encodePng(size, size, renderIcon(size, { maskable }));
    writeFileSync(join(dir, name), png);
    written.push({ file: `${ICON_DIR}/${name}`, size, bytes: png.length });
  }
  return written;
}

const here = dirname(fileURLToPath(import.meta.url));
const isMain = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];
if (isMain) {
  const root = join(here, '..');
  for (const icon of writeIcons(join(root, ICON_DIR))) {
    console.log(`${icon.file}: ${icon.size}x${icon.size}, ${icon.bytes} bytes`);
  }
}

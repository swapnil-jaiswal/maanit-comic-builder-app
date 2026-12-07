/**
 * The icon script (scripts/build-icons.mjs).
 *
 * The four PNGs in public/icons are committed, because the site serves them as
 * plain files. This test re-renders them from the script and compares bytes, so
 * a hand-edited PNG, or a shape changed without re-running the script, cannot
 * ship. It also reads one back to prove the encoder wrote a real PNG.
 */
import { readFileSync } from 'node:fs';
import { inflateSync } from 'node:zlib';
import { join } from 'node:path';
import { describe, it, expect } from 'vitest';
import { encodePng, renderIcon, ICONS, ICON_DIR } from '../../scripts/build-icons.mjs';

const root = new URL('../..', import.meta.url).pathname;

/** Walk a PNG, returning its chunks. */
function chunks(bytes) {
  const out = [];
  let at = 8;
  while (at < bytes.length) {
    const length = bytes.readUInt32BE(at);
    const type = bytes.subarray(at + 4, at + 8).toString('latin1');
    out.push({ type, data: bytes.subarray(at + 8, at + 8 + length) });
    at += 12 + length;
  }
  return out;
}

describe('the icon script', () => {
  it('writes a PNG any browser reads: 8-bit RGBA, one filter byte per row', () => {
    const size = 24;
    const png = encodePng(size, size, renderIcon(size));
    expect([...png.subarray(0, 8)]).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const parts = chunks(png);
    expect(parts.map((part) => part.type)).toEqual(['IHDR', 'IDAT', 'IEND']);
    const header = parts[0].data;
    expect(header.readUInt32BE(0)).toBe(size);
    expect(header.readUInt32BE(4)).toBe(size);
    expect(header[8]).toBe(8); // bit depth
    expect(header[9]).toBe(6); // truecolour with alpha
    const pixels = inflateSync(parts[1].data);
    expect(pixels.length).toBe(size * (size * 4 + 1));
  });

  it('paints the page colour at the edges and the paper inside the bubble', () => {
    const size = 64;
    const pixels = renderIcon(size);
    const at = (x, y) => [...pixels.subarray((y * size + x) * 4, (y * size + x) * 4 + 3)];
    expect(at(1, 1)).toEqual([0xf4, 0xf1, 0xea]); // the corner, outside the bubble
    expect(at(32, 16)).toEqual([0xff, 0xff, 0xff]); // inside the bubble, above the "!"
    expect(at(32, 24)).toEqual([0x2f, 0x6f, 0xdf]); // the blue mark
  });

  it('does not change between runs, so the committed files can be compared', () => {
    expect(Buffer.compare(renderIcon(96), renderIcon(96))).toBe(0);
  });

  // Rendering four icons, two of them 512 px, takes a couple of seconds on its
  // own; the default five-second test timeout is not enough on a busy machine.
  it('the committed icons are exactly what the script draws', () => {
    for (const [name, size, maskable] of ICONS) {
      const png = encodePng(size, size, renderIcon(size, { maskable }));
      const committed = readFileSync(join(root, ICON_DIR, name));
      expect(Buffer.compare(committed, png), `${ICON_DIR}/${name}`).toBe(0);
    }
  }, 30000);
});

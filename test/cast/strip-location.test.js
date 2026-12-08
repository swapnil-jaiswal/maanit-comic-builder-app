import { describe, it, expect } from 'vitest';
import { stripLocation, hasLocation, stripLocationFromBlob } from '../../src/core/stripLocation.js';
import { png, exifChunk, xmpPngChunk, jpeg, JFIF, EXIF, XMP, DQT, SCAN, concat, includes } from './helpers.js';

describe('stripLocation: JPEG', () => {
  it('takes out the Exif APP1 segment and keeps everything else byte for byte', () => {
    const clean = jpeg(JFIF(), DQT(), SCAN());
    const dirty = jpeg(JFIF(), EXIF(), DQT(), SCAN());
    expect(hasLocation(dirty, 'image/jpeg')).toBe(true);
    const out = stripLocation(dirty, 'image/jpeg');
    expect(out).toEqual(clean);
    expect(hasLocation(out, 'image/jpeg')).toBe(false);
  });

  it('takes out an XMP APP1 segment too', () => {
    const out = stripLocation(jpeg(EXIF(), XMP(), JFIF(), DQT(), SCAN()), 'image/jpeg');
    expect(out).toEqual(jpeg(JFIF(), DQT(), SCAN()));
    expect(includes(out, 'GPS')).toBe(false);
  });

  it('leaves a clean JPEG unchanged', () => {
    const clean = jpeg(JFIF(), DQT(), SCAN());
    expect(stripLocation(clean, 'image/jpeg')).toEqual(clean);
    expect(hasLocation(clean, 'image/jpeg')).toBe(false);
  });

  it('refuses a broken JPEG instead of passing it through unchecked', () => {
    const cut = jpeg(JFIF(), EXIF()).slice(0, 12);
    expect(() => stripLocation(cut, 'image/jpeg')).toThrow();
    expect(() => stripLocation(Uint8Array.from([1, 2, 3]), 'image/jpeg')).toThrow();
  });
});

describe('stripLocation: PNG', () => {
  it('takes out the eXIf chunk and an XMP iTXt chunk, keeps the rest', () => {
    const clean = png({ note: 'hello' });
    const dirty = png({ note: 'hello', before: [exifChunk(), xmpPngChunk()] });
    expect(hasLocation(dirty, 'image/png')).toBe(true);
    const out = stripLocation(dirty, 'image/png');
    expect(out).toEqual(clean);
    expect(hasLocation(out, 'image/png')).toBe(false);
  });

  it('finds an eXIf chunk after the picture data too', () => {
    const out = stripLocation(png({ after: [exifChunk()] }), 'image/png');
    expect(out).toEqual(png());
  });

  it('leaves a clean PNG unchanged and refuses a broken one', () => {
    expect(stripLocation(png(), 'image/png')).toEqual(png());
    expect(() => stripLocation(png().slice(0, 20), 'image/png')).toThrow();
    expect(() => stripLocation(concat(Uint8Array.from([0, 1, 2, 3])), 'image/png')).toThrow();
  });
});

describe('stripLocationFromBlob', () => {
  it('gives back a Blob of the same type without the location data', async () => {
    const blob = new Blob([jpeg(JFIF(), EXIF(), DQT(), SCAN())], { type: 'image/jpeg' });
    const out = await stripLocationFromBlob(blob);
    expect(out.type).toBe('image/jpeg');
    const bytes = new Uint8Array(await out.arrayBuffer());
    expect(bytes).toEqual(jpeg(JFIF(), DQT(), SCAN()));
  });

  it('refuses a type that is not PNG or JPEG', async () => {
    await expect(stripLocationFromBlob(new Blob(['x'], { type: 'image/gif' }))).rejects.toThrow();
  });
});

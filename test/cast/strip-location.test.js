import { describe, it, expect } from 'vitest';
import { stripLocation, hasLocation, stripLocationFromBlob } from '../../src/core/stripLocation.js';
import {
  png, pngChunk, exifChunk, xmpPngChunk, rawProfileChunk, jpeg, JFIF, EXIF, XMP, DQT, SCAN, APP13, ICC, MPF,
  scanOf, jpegSegment, concat, includes,
} from './helpers.js';

/** The same bytes a tEXt chunk holds, but with a keyword of our choosing. */
const textChunk = (keyword, text = 'x') => pngChunk('tEXt', concat(
  Uint8Array.from([...keyword].map((ch) => ch.charCodeAt(0))), Uint8Array.from([0]),
  Uint8Array.from([...text].map((ch) => ch.charCodeAt(0))),
));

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

  it('takes out Photoshop APP13 (IPTC), wherever it sits', () => {
    const first = scanOf(Uint8Array.from([0x12, 0x34]));
    const second = scanOf(Uint8Array.from([0x56, 0xff, 0xd9]), 2);
    const clean = jpeg(JFIF(), DQT(), first, second);
    // In a progressive file a metadata segment can sit between two scans.
    const dirty = jpeg(JFIF(), APP13(), DQT(), first, APP13(), second);
    expect(hasLocation(dirty, 'image/jpeg')).toBe(true);
    const out = stripLocation(dirty, 'image/jpeg');
    expect(includes(out, 'Photoshop 3.0')).toBe(false);
    expect(includes(out, 'GPS')).toBe(false);
    expect(out).toEqual(clean);
    expect(hasLocation(out, 'image/jpeg')).toBe(false);
  });

  it('takes out the MPF gain-map APP2, and leaves an ICC profile in APP2 alone', () => {
    const kept = jpeg(JFIF(), DQT(), scanOf(Uint8Array.from([1, 2, 3])), ICC(), scanOf(Uint8Array.from([4, 0xff, 0xd9])));
    // An APP2 between two scans: the profile stays, the gain map goes.
    expect(stripLocation(jpeg(JFIF(), DQT(), scanOf(Uint8Array.from([1, 2, 3])), ICC(), MPF(), scanOf(Uint8Array.from([4, 0xff, 0xd9]))), 'image/jpeg')).toEqual(kept);
    expect(includes(stripLocation(jpeg(JFIF(), MPF(), DQT(), SCAN()), 'image/jpeg'), 'MPF')).toBe(false);
    expect(includes(stripLocation(kept, 'image/jpeg'), 'ICC_PROFILE')).toBe(true);
  });

  it('finds an Exif APP1 between the scans of a progressive file, and keeps every scan', () => {
    const first = scanOf(Uint8Array.from([0x12, 0x34]));
    const second = scanOf(Uint8Array.from([0x56, 0xff, 0x00, 0x78, 0xff, 0xd9]), 2);
    const clean = jpeg(JFIF(), DQT(), first, second);
    const dirty = jpeg(JFIF(), DQT(), first, EXIF(), second);
    expect(hasLocation(dirty, 'image/jpeg')).toBe(true);
    expect(stripLocation(dirty, 'image/jpeg')).toEqual(clean);
    expect(hasLocation(clean, 'image/jpeg')).toBe(false);
  });

  it('walks over restart markers and stuffed bytes without losing the scan', () => {
    // RST0 and RST1 inside the scan, and a stuffed FF 00 that is not a marker.
    const data = Uint8Array.from([0x11, 0xff, 0xd0, 0x22, 0xff, 0x00, 0x33, 0xff, 0xd1, 0x44, 0xff, 0xd9]);
    const clean = jpeg(JFIF(), DQT(), scanOf(data));
    expect(stripLocation(clean, 'image/jpeg')).toEqual(clean);
    const out = stripLocation(jpeg(JFIF(), EXIF(), DQT(), scanOf(data)), 'image/jpeg');
    expect(out).toEqual(clean);
  });

  it('cuts a second picture appended after the first end marker', () => {
    const first = jpeg(JFIF(), DQT(), SCAN());
    const appended = jpeg(EXIF(), JFIF(), DQT(), SCAN());
    const dirty = concat(first, appended);
    expect(hasLocation(dirty, 'image/jpeg')).toBe(true);
    const out = stripLocation(dirty, 'image/jpeg');
    expect(out).toEqual(first);
    expect(includes(out, 'GPS')).toBe(false);
    expect(hasLocation(out, 'image/jpeg')).toBe(false);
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
    expect(() => hasLocation(Uint8Array.from([1, 2, 3]), 'image/jpeg')).toThrow();
  });

  it('refuses a start of scan with no scan after it', () => {
    const truncated = Uint8Array.from([0xff, 0xd8, 0xff, 0xda]);
    expect(() => stripLocation(truncated, 'image/jpeg')).toThrow(/stops before its end/);
    // The header itself, with the picture data cut off just the same.
    const headerOnly = jpeg(JFIF(), DQT(), jpegSegmentHead());
    expect(() => stripLocation(headerOnly, 'image/jpeg')).toThrow();
    // And a scan that begins and then stops: no end marker at all.
    const noEnd = jpeg(JFIF(), DQT(), Uint8Array.from([0xff, 0xda, 0, 8, 1, 1, 0, 0, 63, 0, 0x12, 0x34]));
    expect(() => stripLocation(noEnd, 'image/jpeg')).toThrow(/stops before its end/);
  });
});

/** A scan header on its own, with no picture data and no end marker. */
function jpegSegmentHead() {
  return Uint8Array.from([0xff, 0xda, 0, 8, 1, 1, 0, 0, 63, 0]);
}

describe('stripLocation: PNG', () => {
  it('takes out the eXIf chunk and an XMP iTXt chunk, keeps the rest', () => {
    const clean = png({ note: 'hello' });
    const dirty = png({ note: 'hello', before: [exifChunk(), xmpPngChunk()] });
    expect(hasLocation(dirty, 'image/png')).toBe(true);
    const out = stripLocation(dirty, 'image/png');
    expect(out).toEqual(clean);
    expect(hasLocation(out, 'image/png')).toBe(false);
  });

  it('takes out the "Raw profile type exif" tEXt ImageMagick writes', () => {
    const clean = png();
    const dirty = png({ before: [rawProfileChunk()] });
    expect(hasLocation(dirty, 'image/png')).toBe(true);
    expect(stripLocation(dirty, 'image/png')).toEqual(clean);
    expect(includes(stripLocation(dirty, 'image/png'), 'Raw profile type')).toBe(false);
  });

  it('takes out any text chunk whose keyword mentions GPS, in any case', () => {
    for (const keyword of ['GPS', 'gps', 'GPSLatitude', 'exif:GPSLatitude']) {
      const dirty = png({ before: [textChunk(keyword)] });
      expect(hasLocation(dirty, 'image/png')).toBe(true);
      expect(stripLocation(dirty, 'image/png')).toEqual(png());
    }
  });

  it('leaves an ordinary comment text chunk alone', () => {
    const clean = png({ note: 'hello' });
    expect(stripLocation(clean, 'image/png')).toEqual(clean);
    expect(hasLocation(clean, 'image/png')).toBe(false);
  });

  it('finds an eXIf chunk after the picture data too', () => {
    const out = stripLocation(png({ after: [exifChunk()] }), 'image/png');
    expect(out).toEqual(png());
  });

  it('cuts bytes a phone appended after the end of the picture', () => {
    const trailing = Uint8Array.from([...'a second picture, or junk'].map((ch) => ch.charCodeAt(0)));
    const dirty = concat(png(), trailing);
    expect(hasLocation(dirty, 'image/png')).toBe(true);
    expect(stripLocation(dirty, 'image/png')).toEqual(png());
    expect(hasLocation(png(), 'image/png')).toBe(false);
  });

  it('leaves a clean PNG unchanged and refuses a broken one', () => {
    expect(stripLocation(png(), 'image/png')).toEqual(png());
    expect(() => stripLocation(png().slice(0, 20), 'image/png')).toThrow();
    expect(() => stripLocation(concat(Uint8Array.from([0, 1, 2, 3])), 'image/png')).toThrow();
  });
});

describe('hasLocation agrees with stripLocation', () => {
  it('is true exactly when there is something to take out', () => {
    const cases = [
      ['image/jpeg', jpeg(JFIF(), DQT(), SCAN())],
      ['image/jpeg', jpeg(JFIF(), EXIF(), DQT(), SCAN())],
      ['image/jpeg', jpeg(JFIF(), APP13(), DQT(), SCAN())],
      ['image/jpeg', jpeg(JFIF(), MPF(), DQT(), SCAN())],
      ['image/jpeg', jpeg(JFIF(), ICC(), DQT(), SCAN())],
      ['image/jpeg', concat(jpeg(JFIF(), DQT(), SCAN()), Uint8Array.from([0, 1, 2]))],
      ['image/png', png()],
      ['image/png', png({ before: [exifChunk()] })],
      ['image/png', png({ before: [rawProfileChunk()] })],
      ['image/png', concat(png(), Uint8Array.from([9, 9]))],
    ];
    for (const [mime, bytes] of cases) {
      const out = stripLocation(bytes, mime);
      const changed = out.length !== bytes.length || out.some((b, i) => b !== bytes[i]);
      expect(hasLocation(bytes, mime)).toBe(changed);
    }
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

describe('stripLocation: the odd bytes a real camera leaves', () => {
  /** The number of lines, written INSIDE the picture data, as a camera may. */
  const dnl = () => jpegSegment(0xdc, Uint8Array.from([0x00, 0x01]));

  it('goes back into the scan after a DNL segment inside the picture data', () => {
    const data = concat(Uint8Array.from([0x11, 0x22]), dnl(), Uint8Array.from([0x33, 0xff, 0xd9]));
    const clean = jpeg(JFIF(), DQT(), scanOf(data));
    // The segment is bytes of the picture: it is kept, and the scan after it is
    // walked to the end marker rather than read as a broken marker.
    expect(hasLocation(clean, 'image/jpeg')).toBe(false);
    expect(stripLocation(clean, 'image/jpeg')).toEqual(clean);
    const dirty = jpeg(JFIF(), EXIF(), DQT(), scanOf(data));
    expect(hasLocation(dirty, 'image/jpeg')).toBe(true);
    expect(stripLocation(dirty, 'image/jpeg')).toEqual(clean);
  });

  it('steps over 0x00 padding between segments, and refuses any other byte there', () => {
    const pad = Uint8Array.from([0x00, 0x00, 0x00]);
    const clean = jpeg(JFIF(), pad, DQT(), SCAN());
    expect(hasLocation(clean, 'image/jpeg')).toBe(false);
    expect(stripLocation(clean, 'image/jpeg')).toEqual(clean);
    const dirty = jpeg(JFIF(), EXIF(), pad, DQT(), SCAN());
    expect(hasLocation(dirty, 'image/jpeg')).toBe(true);
    expect(stripLocation(dirty, 'image/jpeg')).toEqual(clean);
    // A byte between segments that is neither padding nor a marker start means
    // the segment before it was read short: the walk refuses the file rather
    // than stepping over the rest of that segment as if it were padding.
    for (const stray of [0x12, 0x45, 0xfe]) {
      const broken = jpeg(JFIF(), Uint8Array.from([stray]), DQT(), SCAN());
      expect(() => stripLocation(broken, 'image/jpeg')).toThrow(/broken marker/);
      expect(() => hasLocation(broken, 'image/jpeg')).toThrow(/broken marker/);
    }
  });

  it('refuses an APP1 whose own length leaves its payload between the segments', () => {
    // An APP1 that says its payload is empty: the Exif bytes that follow are
    // then walked as if they were between segments, and are not 0x00 padding.
    const short = jpeg(JFIF(), Uint8Array.from([0xff, 0xe1, 0x00, 0x02]), EXIF().subarray(4), DQT(), SCAN());
    expect(() => stripLocation(short, 'image/jpeg')).toThrow(/broken marker/);
    // And one that declares a length shorter than the length field itself.
    const tooShort = jpeg(JFIF(), Uint8Array.from([0xff, 0xe1, 0x00, 0x01]), DQT(), SCAN());
    expect(() => stripLocation(tooShort, 'image/jpeg')).toThrow(/broken marker/);
  });
});

describe('stripLocation: the keywords a place hides under', () => {
  it('drops the ImageMagick dump only when its keyword starts that way, and GPS anywhere', () => {
    // Either half of the rule is enough on its own.
    expect(hasLocation(png({ before: [textChunk('Raw profile type iptc')] }), 'image/png')).toBe(true);
    expect(hasLocation(png({ before: [textChunk('Raw profile type APP1')] }), 'image/png')).toBe(true);
    expect(hasLocation(png({ before: [textChunk('XMP:GPSLatitude')] }), 'image/png')).toBe(true);
    expect(hasLocation(png({ before: [textChunk('gps')] }), 'image/png')).toBe(true);
    // And a comment that merely mentions a raw profile is not one.
    expect(hasLocation(png({ before: [textChunk('Comment on a raw profile type')] }), 'image/png')).toBe(false);
  });
});

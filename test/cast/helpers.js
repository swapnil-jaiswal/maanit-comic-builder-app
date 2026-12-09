/**
 * Byte builders for the My cast tests: tiny but well-formed PNG and JPEG
 * files, so the tests run in node with no canvas.
 */

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

export function crc32(bytes) {
  let c = 0xffffffff;
  for (const b of bytes) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

const ascii = (s) => Uint8Array.from([...s].map((ch) => ch.charCodeAt(0)));

export function concat(...parts) {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
}

/** One PNG chunk with a correct CRC. */
export function pngChunk(type, data = new Uint8Array(0)) {
  const head = new Uint8Array(8);
  new DataView(head.buffer).setUint32(0, data.length);
  head.set(ascii(type), 4);
  const crc = new Uint8Array(4);
  new DataView(crc.buffer).setUint32(0, crc32(concat(ascii(type), data)));
  return concat(head, data, crc);
}

// zlib stream of one filtered row of one transparent RGBA pixel.
const IDAT_1X1 = Uint8Array.from([0x78, 0x9c, 0x63, 0x60, 0x00, 0x02, 0x00, 0x00, 0x05, 0x00, 0x01]);

/**
 * A 1 x 1 RGBA PNG. `note` adds a tEXt chunk so two pictures can differ;
 * `before` / `after` are extra chunks around IDAT.
 */
export function png({ note = '', before = [], after = [] } = {}) {
  const ihdr = new Uint8Array(13);
  const v = new DataView(ihdr.buffer);
  v.setUint32(0, 1); v.setUint32(4, 1);
  ihdr[8] = 8; ihdr[9] = 6;
  const chunks = [pngChunk('IHDR', ihdr), ...before];
  if (note) chunks.push(pngChunk('tEXt', concat(ascii('Comment'), new Uint8Array([0]), ascii(note))));
  chunks.push(pngChunk('IDAT', IDAT_1X1), ...after, pngChunk('IEND'));
  return concat(Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), ...chunks);
}

export function exifChunk() {
  // A minimal TIFF header plus the letters GPS, enough to be "location data".
  return pngChunk('eXIf', concat(ascii('MM'), Uint8Array.from([0, 42, 0, 0, 0, 8]), ascii('GPS')));
}

export function xmpPngChunk() {
  return pngChunk('iTXt', concat(ascii('XML:com.adobe.xmp'), Uint8Array.from([0, 0, 0, 0, 0]), ascii('<x:xmpmeta>GPSLatitude</x:xmpmeta>')));
}

/** The tEXt chunk ImageMagick writes when it dumps a photo's Exif by hand. */
export function rawProfileChunk() {
  return pngChunk('tEXt', concat(ascii('Raw profile type exif'), Uint8Array.from([0]), ascii('exif\n      92\n4578696600004d4d002a')));
}

/** One JPEG marker segment: FF xx, 2-byte length (including itself), payload. */
export function jpegSegment(marker, payload) {
  const head = Uint8Array.from([0xff, marker, 0, 0]);
  new DataView(head.buffer).setUint16(2, payload.length + 2);
  return concat(head, payload);
}

export const JFIF = () => jpegSegment(0xe0, concat(ascii('JFIF'), Uint8Array.from([0, 1, 1, 0, 0, 1, 0, 1, 0, 0])));
export const EXIF = () => jpegSegment(0xe1, concat(ascii('Exif'), Uint8Array.from([0, 0]), ascii('MM'), Uint8Array.from([0, 42, 0, 0, 0, 8]), ascii('GPS')));
export const XMP = () => jpegSegment(0xe1, concat(ascii('http://ns.adobe.com/xap/1.0/'), Uint8Array.from([0]), ascii('<x:xmpmeta>GPSLatitude</x:xmpmeta>')));
export const DQT = () => jpegSegment(0xdb, new Uint8Array(65));
/** Photoshop's own APP13, where IPTC and a place can be written. */
export const APP13 = () => jpegSegment(0xed, concat(ascii('Photoshop 3.0'), Uint8Array.from([0]), ascii('8BIM'), Uint8Array.from([4, 4, 0, 0, 0, 0, 0, 0]), ascii('GPSLatitude')));
/** An ICC colour profile in APP2: this one must stay. */
export const ICC = () => jpegSegment(0xe2, concat(ascii('ICC_PROFILE'), Uint8Array.from([0, 1, 1]), new Uint8Array(24)));
/** The multi-picture (gain map) APP2 PHP writes beside a phone photo. */
export const MPF = () => jpegSegment(0xe2, concat(ascii('MPF'), Uint8Array.from([0]), ascii('MM'), Uint8Array.from([0, 42, 0, 0, 0, 8, 0, 0])));
/** A scan header (one component, one table) with the given picture data after it. */
export const scanOf = (data, component = 1) => concat(jpegSegment(0xda, Uint8Array.from([component, 1, 0, 0, 63, 0])), data);
/** Start of scan with some entropy-coded bytes (one stuffed FF 00) and the end marker. */
export const SCAN = () => scanOf(Uint8Array.from([0x12, 0xff, 0x00, 0x34, 0xff, 0xd9]));

export function jpeg(...segments) {
  return concat(Uint8Array.from([0xff, 0xd8]), ...segments);
}

export function includes(bytes, text) {
  const needle = ascii(text);
  outer: for (let i = 0; i + needle.length <= bytes.length; i++) {
    for (let j = 0; j < needle.length; j++) if (bytes[i + j] !== needle[j]) continue outer;
    return true;
  }
  return false;
}

/** An in-memory picture store with the AssetStore methods the cast code uses. */
export function memoryAssets() {
  const rows = new Map();
  return {
    rows,
    async put(blob, { width, height }) {
      const { hashBlob } = await import('../../src/core/assets.js');
      const hash = await hashBlob(blob);
      rows.set(hash, { hash, mime: blob.type, width, height, blob });
      return { hash, mime: blob.type, width, height };
    },
    async get(hash) { return rows.has(hash) ? rows.get(hash).blob : null; },
    async getBytes(hash) { return rows.has(hash) ? rows.get(hash).blob.arrayBuffer() : null; },
    async has(hash) { return rows.has(hash); },
    async delete(hash) { rows.delete(hash); },
    async keys() { return [...rows.keys()]; },
  };
}

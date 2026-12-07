import { describe, it, expect } from 'vitest';
import { usedColors, buildPalette } from '../../src/packages/flipbook/palette.js';
import { frameDelays, gifRepeat, gifFileName, samples } from '../../src/packages/flipbook/gifTiming.js';
import { createGifWriter, encodeFlipbook } from '../../src/packages/flipbook/gifEncode.js';
import { FPS_STEPS, PENS } from '../../src/format/flipbook.js';

/**
 * A small GIF reader for the tests: logical size, global palette, loop
 * setting, and each frame's delay and decoded colour indexes (LZW).
 * @param {Uint8Array} bytes
 */
function readGif(bytes) {
  let p = 0;
  const u8 = () => bytes[p++];
  const u16 = () => { const v = bytes[p] | (bytes[p + 1] << 8); p += 2; return v; };
  const head = String.fromCharCode(...bytes.slice(0, 6));
  p = 6;
  const width = u16();
  const height = u16();
  const packed = u8();
  u8(); u8();
  let palette = [];
  if (packed & 0x80) {
    const size = 1 << ((packed & 7) + 1);
    for (let i = 0; i < size; i++) palette.push([u8(), u8(), u8()]);
  }
  const frames = [];
  let loop = null;
  let delay = 0;
  const subBlocks = () => {
    const out = [];
    for (let n = u8(); n !== 0; n = u8()) { for (let i = 0; i < n; i++) out.push(u8()); }
    return out;
  };
  for (;;) {
    const kind = u8();
    if (kind === 0x3b) break;
    if (kind === 0x21) {
      const label = u8();
      if (label === 0xf9) {
        u8(); u8(); delay = u16() * 10; u8(); u8();
      } else if (label === 0xff) {
        const n = u8();
        const id = String.fromCharCode(...bytes.slice(p, p + n));
        p += n;
        const data = subBlocks();
        if (id === 'NETSCAPE2.0') loop = data[1] | (data[2] << 8);
      } else subBlocks();
    } else if (kind === 0x2c) {
      u16(); u16();
      const w = u16();
      const h = u16();
      const fp = u8();
      let local = null;
      if (fp & 0x80) {
        local = [];
        const size = 1 << ((fp & 7) + 1);
        for (let i = 0; i < size; i++) local.push([u8(), u8(), u8()]);
      }
      const minCode = u8();
      const data = subBlocks();
      frames.push({ delay, indexes: lzw(minCode, data, w * h), palette: local || palette });
      delay = 0;
    } else throw new Error(`bad block ${kind} at ${p - 1}`);
  }
  return { head, width, height, palette, loop, frames };
}

function lzw(minCode, data, count) {
  const clear = 1 << minCode;
  const end = clear + 1;
  let size = minCode + 1;
  let dict = [];
  const reset = () => { dict = []; for (let i = 0; i < clear; i++) dict.push([i]); dict.push([], []); size = minCode + 1; };
  reset();
  const out = [];
  let bit = 0;
  let prev = null;
  while (out.length < count) {
    let code = 0;
    for (let i = 0; i < size; i++) { code |= ((data[(bit >> 3)] >> (bit & 7)) & 1) << i; bit++; }
    if (code === clear) { reset(); prev = null; continue; }
    if (code === end) break;
    let entry;
    if (code < dict.length) entry = dict[code];
    else entry = prev.concat(prev[0]);
    out.push(...entry);
    if (prev) dict.push(prev.concat(entry[0]));
    prev = entry;
    if (dict.length === (1 << size) && size < 12) size++;
  }
  return out;
}

const hex = ([r, g, b]) => `#${[r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('')}`;
const rgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));

describe('palette', () => {
  it('lists the colours a flipbook uses, in order, lower case', () => {
    const fb = {
      frames: [
        { id: 'f1', hold: 1, strokes: [{ color: '#E53935', width: 2, points: [0, 0] }, { color: '#000000', width: 2, points: [0, 0] }] },
        { id: 'f2', hold: 1, strokes: [{ color: '#e53935', width: 2, points: [0, 0] }, { color: '#123456', width: 2, points: [0, 0] }] },
      ],
    };
    expect(usedColors(fb)).toEqual(['#e53935', '#000000', '#123456']);
  });

  it('is white plus each colour and two lighter mixes: 25 colours for the eight pens', () => {
    const palette = buildPalette(PENS);
    expect(palette).toHaveLength(25);
    expect(palette[0]).toEqual([255, 255, 255]);
    for (const pen of PENS) expect(palette).toContainEqual(rgb(pen));
    expect(palette).toContainEqual([85, 85, 85]); // black one third of the way to white
    expect(palette).toContainEqual([170, 170, 170]);
    expect(palette.slice(1, 4)).toEqual([[0, 0, 0], [85, 85, 85], [170, 170, 170]]);
  });

  it('never repeats an entry and keeps at most 80 colours (241 entries)', () => {
    expect(buildPalette(['#ffffff'])).toEqual([[255, 255, 255]]);
    const many = Array.from({ length: 100 }, (_, i) => `#${(i * 2).toString(16).padStart(2, '0')}0000`);
    const palette = buildPalette(many);
    expect(palette.length).toBeLessThanOrEqual(241);
    expect(new Set(palette.map(hex)).size).toBe(palette.length);
    expect(palette).toContainEqual(rgb(many[79]));
    expect(palette).not.toContainEqual(rgb(many[80]));
  });
});

describe('delays', () => {
  it('rounds the running total so 12 a second plays 80, 90, 80 ms', () => {
    expect(frameDelays([1, 1, 1, 1, 1, 1], 12)).toEqual([80, 90, 80, 80, 90, 80]);
    expect(frameDelays([1, 1, 1], 6)).toEqual([170, 160, 170]);
    expect(frameDelays([1, 1], 2)).toEqual([500, 500]);
    expect(frameDelays([1, 1, 1], 3)).toEqual([330, 340, 330]);
    expect(frameDelays([1, 1, 1, 1], 8)).toEqual([130, 120, 130, 120]);
  });

  it('gives a held frame two or three beats', () => {
    expect(frameDelays([1, 2, 3], 12)).toEqual([80, 170, 250]);
    expect(frameDelays([3], 2)).toEqual([1500]);
  });

  it('adds up to the right total at every speed', () => {
    for (const fps of FPS_STEPS) {
      for (let n = 1; n <= 48; n++) {
        const delays = frameDelays(Array.from({ length: n }, () => 1), fps);
        expect(delays).toHaveLength(n);
        expect(delays.every((d) => d > 0 && d % 10 === 0)).toBe(true);
        expect(delays.reduce((a, b) => a + b, 0)).toBe(Math.round((n * 1000) / fps / 10) * 10);
      }
    }
  });

  it('loops forever or plays once', () => {
    expect(gifRepeat(true)).toBe(0);
    expect(gifRepeat(false)).toBe(-1);
  });

  it('names the file after the comic', () => {
    expect(gifFileName('The Amazing Story of JJ & Mikey!')).toBe('the-amazing-story-of-jj-mikey-flipbook.gif');
    expect(gifFileName('')).toBe('comic-flipbook.gif');
    expect(gifFileName('x'.repeat(80))).toBe(`${'x'.repeat(40)}-flipbook.gif`);
  });
});

describe('samples', () => {
  /** Four frames at 6 a second, the third one held for two beats (the acceptance book). */
  const book = {
    fps: 6,
    loop: false,
    frames: [
      { hold: 1, strokes: [] },
      { hold: 1, strokes: [] },
      { hold: 2, strokes: [] },
      { hold: 1, strokes: [] },
    ],
  };

  it('samples every beat of an actor book four times at 6 fps (min(4, floor(24/fps)))', () => {
    const list = samples({ ...book, actors: [{}] });
    expect(list).toHaveLength(20); // 5 beats x 4
    const starts = [0, 166.7, 333.3, 666.7]; // the acceptance book's four frame starts
    for (const start of starts) {
      expect(list.some((s) => Math.abs(s.ms - start) <= 10)).toBe(true);
    }
  });

  it('adds up to the cartoon length within 10 ms at every speed', () => {
    for (const fps of FPS_STEPS) {
      for (let n = 1; n <= 48; n += 7) {
        const frames = Array.from({ length: n }, (_, i) => ({ hold: 1 + (i % 3), strokes: [] }));
        const total = frames.reduce((sum, f) => sum + f.hold, 0);
        const list = samples({ fps, loop: true, frames, actors: [{}] });
        const sum = list.reduce((a, s) => a + s.delay, 0);
        expect(Math.abs(sum - (total * 1000) / fps)).toBeLessThanOrEqual(10);
        expect(list.every((s) => s.delay >= 10 && s.delay % 10 === 0)).toBe(true);
      }
    }
  });

  it('walks there and back without repeating the end frames', () => {
    const list = samples({
      fps: 12,
      loop: true,
      pingpong: true,
      frames: [1, 1, 1].map((hold) => ({ hold, strokes: [] })),
    });
    expect(list.map((s) => s.f)).toEqual([0, 0, 1, 1, 2, 2, 1, 1]);
    // The way back paints the film's own time running backwards, INSIDE the
    // frame being shown: frame 3 is two beats into the film, so on the way back
    // it is sampled at 125 and 83 ms — never on frame 4's first beat, which
    // would paint the wrong drawing (fix B1).
    const back = list.slice(4).map((s) => s.ms);
    expect(back[0]).toBeCloseTo(166.67, 1);
    expect(back[1]).toBeCloseTo(208.33, 1);
    expect(back[2]).toBeCloseTo(125, 1);
    expect(back[3]).toBeCloseTo(83.33, 1);
  });

  it('samples a book that only has drawings too, so pingpong still runs back', () => {
    const list = samples({ fps: 12, loop: true, pingpong: true, frames: [{ hold: 1 }, { hold: 1 }] });
    expect(list.map((s) => s.f)).toEqual([0, 0, 1, 1]);
  });
});

describe('GIF encoding (decoded back)', () => {
  const W = 8;
  const H = 6;
  /** RGBA pixels: white, with column `col` painted `color` and, if given, `over` painted on top of its middle rows. */
  function pixels(col, color, over) {
    const data = new Uint8ClampedArray(W * H * 4).fill(255);
    for (let y = 0; y < H; y++) {
      const c = over && y >= 2 && y <= 3 ? over : color;
      const [r, g, b] = rgb(c);
      const i = (y * W + col) * 4;
      data[i] = r; data[i + 1] = g; data[i + 2] = b;
    }
    return data;
  }

  it('writes every frame with its delay, the loop setting and exact pen colours', () => {
    const palette = buildPalette(['#e53935', '#1e88e5']);
    const writer = createGifWriter({ width: W, height: H, palette, repeat: 0 });
    writer.addFrame(pixels(1, '#e53935'), 80);
    writer.addFrame(pixels(4, '#1e88e5', '#e53935'), 170);
    writer.addFrame(pixels(7, '#1e88e5'), 250);
    const gif = readGif(writer.finish());
    expect(gif.head).toBe('GIF89a');
    expect([gif.width, gif.height]).toEqual([W, H]);
    expect(gif.loop).toBe(0);
    expect(gif.frames.map((f) => f.delay)).toEqual([80, 170, 250]);
    const colourAt = (f, x, y) => hex(f.palette[f.indexes[y * W + x]]);
    expect(colourAt(gif.frames[0], 1, 0)).toBe('#e53935');
    expect(colourAt(gif.frames[0], 0, 0)).toBe('#ffffff');
    expect(colourAt(gif.frames[1], 4, 0)).toBe('#1e88e5');
    expect(colourAt(gif.frames[1], 4, 2)).toBe('#e53935'); // the stroke on top keeps its colour
    expect(colourAt(gif.frames[2], 7, 5)).toBe('#1e88e5');
  });

  it('plays once when Loop is off', () => {
    const writer = createGifWriter({ width: W, height: H, palette: buildPalette(['#000000']), repeat: -1 });
    writer.addFrame(pixels(0, '#000000'), 500);
    expect(readGif(writer.finish()).loop).toBeNull();
  });

  it('encodeFlipbook renders frame by frame, reports progress and honours hold', async () => {
    const flipbook = {
      fps: 12,
      loop: true,
      frames: [
        { id: 'f1', hold: 1, strokes: [{ color: '#e53935', width: 4, points: [0, 0] }] },
        { id: 'f2', hold: 2, strokes: [{ color: '#43a047', width: 4, points: [0, 0] }] },
        { id: 'f3', hold: 3, strokes: [{ color: '#8e24aa', width: 4, points: [0, 0] }] },
      ],
    };
    const progress = [];
    const rendered = [];
    const bytes = await encodeFlipbook(flipbook, {
      width: W,
      height: H,
      render: (frame) => { rendered.push(frame.id); return pixels(2, frame.strokes[0].color); },
      onProgress: (done, total) => progress.push([done, total]),
    });
    const gif = readGif(bytes);
    expect(rendered).toEqual(['f1', 'f2', 'f3']);
    expect(progress).toEqual([[1, 3], [2, 3], [3, 3]]);
    expect(gif.frames.map((f) => f.delay)).toEqual([80, 170, 250]);
    expect(gif.loop).toBe(0);
    expect(gif.frames.map((f) => hex(f.palette[f.indexes[2]]))).toEqual(['#e53935', '#43a047', '#8e24aa']);
  });

  it('encodeFlipbook gives a drawings-only book the same bytes as the old path', async () => {
    const flipbook = {
      fps: 12,
      loop: true,
      frames: [
        { id: 'f1', hold: 1, strokes: [{ color: '#e53935', width: 4, points: [0, 0] }] },
        { id: 'f2', hold: 2, strokes: [{ color: '#43a047', width: 4, points: [0, 0] }] },
        { id: 'f3', hold: 1, strokes: [{ color: '#8e24aa', width: 4, points: [0, 0] }] },
      ],
    };
    const render = (frame) => pixels(2, frame.strokes[0].color);
    // What today's code writes, byte for byte: one frame per drawing, frameDelays.
    const today = createGifWriter({ width: W, height: H, palette: buildPalette(usedColors(flipbook)), repeat: 0 });
    frameDelays(flipbook.frames.map((f) => f.hold), 12).forEach((delay, i) => today.addFrame(render(flipbook.frames[i]), delay));
    const expected = today.finish();

    const got = await encodeFlipbook(flipbook, { width: W, height: H, render });
    expect(got).toEqual(expected);
    const gif = readGif(got);
    expect(gif.frames.map((f) => f.delay)).toEqual([80, 170, 80]);
  });

  it('encodeFlipbook samples an actor book and walks pingpong back without repeating ends', async () => {
    const book = {
      fps: 12,
      loop: true,
      pingpong: true,
      frames: [1, 1, 1].map((hold) => ({ hold, strokes: [] })),
      actors: [{ w: 10, h: 10, keys: [{ f: 0, x: 0, y: 0, scale: 1, rot: 0, flipX: false }] }],
    };
    const painted = [];
    const bytes = await encodeFlipbook(book, {
      width: W,
      height: H,
      render: (moment) => {
        painted.push([moment.f, Math.round(moment.ms)]);
        return pixels(0, '#000000');
      },
    });
    expect(painted.map(([f]) => f)).toEqual([0, 0, 1, 1, 2, 2, 1, 1]);
    const gif = readGif(bytes);
    const total = gif.frames.reduce((sum, f) => sum + f.delay, 0);
    expect(Math.abs(total - 333.33)).toBeLessThanOrEqual(10);
  });

  it('encodeFlipbook stops and gives null when cancelled', async () => {
    const flipbook = { fps: 6, loop: false, frames: [1, 2, 3].map((i) => ({ id: `f${i}`, hold: 1, strokes: [] })) };
    let calls = 0;
    const out = await encodeFlipbook(flipbook, {
      width: W,
      height: H,
      render: () => { calls += 1; return pixels(0, '#000000'); },
      isCancelled: () => calls >= 2,
    });
    expect(out).toBeNull();
    expect(calls).toBe(2);
  });

  it('keeps two pen colours a few units apart apart (fix 6)', () => {
    const palette = buildPalette(['#123456', '#123457']);
    const data = new Uint8ClampedArray(4 * 4).fill(255);
    const put = (x, c) => {
      const [r, g, b] = rgb(c);
      const i = x * 4;
      data[i] = r; data[i + 1] = g; data[i + 2] = b;
    };
    put(0, '#123456');
    put(3, '#123457');
    const writer = createGifWriter({ width: 4, height: 1, palette, repeat: 0 });
    writer.addFrame(data, 80);
    const gif = readGif(writer.finish());
    const colourAt = (x) => hex(gif.frames[0].palette[gif.frames[0].indexes[x]]);
    expect(colourAt(0)).toBe('#123456');
    expect(colourAt(3)).toBe('#123457'); // exact, not the pen one unit away
    expect(colourAt(1)).toBe('#ffffff');
  });
});

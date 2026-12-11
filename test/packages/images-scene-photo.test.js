/**
 * Fix round, PR 58 (FY1) — Sol's blocker on the tray:
 *
 * A background dropped from the tray is cut to its panel by cropToCover, whose
 * default type is PNG. A JPEG photo therefore landed as a PNG, the asset's mime
 * was 'image/png', and its scene had no `photo` flag — so the next ✨ request
 * offered a photo as the last scene with its box ticked. The crop now keeps the
 * file's own type (coverBlob/backgroundType), and the recorded scene says so.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

const cropToCover = vi.fn(async (blob, width, height, frame, type) => ({
  blob: new Blob(['cut'], { type }),
  width,
  height,
  frame,
}));
vi.mock('../../src/packages/images/cropCover.js', () => ({ cropToCover }));

const { backgroundType, coverBlob, batchSceneCommands } = await import('../../src/packages/images/batch.js');
const { recount } = await import('../../src/core/sizeBudget.js');

const H = 'c'.repeat(63) + '3';
const FRAME = { x: 0, y: 0, w: 400, h: 300 };

describe('a background keeps the type its bytes came in', () => {
  beforeEach(() => cropToCover.mockClear());

  it('a JPEG stays a JPEG', async () => {
    const out = await coverBlob({ blob: new Blob(['jpg'], { type: 'image/jpeg' }), width: 800, height: 600 }, FRAME, 'image/jpeg');
    expect(cropToCover).toHaveBeenCalledTimes(1);
    // The type is the fifth argument cropToCover takes (default 'image/png').
    expect(cropToCover.mock.calls[0][4]).toBe('image/jpeg');
    expect(out.blob.type).toBe('image/jpeg');
  });

  it('a PNG stays a PNG', async () => {
    const out = await coverBlob({ blob: new Blob(['png'], { type: 'image/png' }), width: 800, height: 600 }, FRAME, 'image/png');
    expect(cropToCover.mock.calls[0][4]).toBe('image/png');
    expect(out.blob.type).toBe('image/png');
  });

  it('the row size and the panel are passed through', async () => {
    await coverBlob({ blob: new Blob([], { type: 'image/jpeg' }), width: 800, height: 600 }, FRAME, 'image/jpeg');
    const [blob, width, height, frame] = cropToCover.mock.calls[0];
    expect(blob.type).toBe('image/jpeg');
    expect([width, height]).toEqual([800, 600]);
    expect(frame).toBe(FRAME);
  });

  it('anything unknown becomes the app PNG', () => {
    expect(backgroundType('image/webp')).toBe('image/png');
    expect(backgroundType(undefined)).toBe('image/png');
  });
});

describe("the tray's scene knows a photo", () => {
  /** A comic with the entry the press stored, as addAssetCommand leaves it. */
  function comicWith(entry) {
    const comic = { id: 'c1', updatedAt: '', pages: [{ id: 'p1', objects: [] }], assets: { [entry.hash]: { ...entry } } };
    recount(comic);
    return comic;
  }
  /** Run the press's scene commands the way the tray does, in their own step. */
  async function record(entry) {
    const comic = comicWith(entry);
    const commands = batchSceneCommands(comic, entry);
    const stack = {
      transaction: (label, fn) => fn(),
      execute: (command) => { command.do(); },
    };
    commands.forEach((command) => { stack.transaction('remember scene', () => stack.execute(command)); });
    return comic.assets[entry.hash].scene;
  }

  it('a JPEG entry records photo: true', async () => {
    const scene = await record({ hash: H, mime: 'image/jpeg', width: 4, height: 4 });
    expect(scene.photo).toBe(true);
    expect(scene.words).toBeUndefined(); // a tray never claims the words
  });

  it('a PNG entry records no photo flag', async () => {
    const scene = await record({ hash: H, mime: 'image/png', width: 4, height: 4 });
    expect(scene.photo).toBeUndefined();
    expect(typeof scene.at).toBe('string');
  });
});

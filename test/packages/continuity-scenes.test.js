import { describe, it, expect, beforeEach } from 'vitest';
import { createComic, createObject } from '../../src/format/comic.js';
import { lastScene, continueBox, sceneFields, artLookFrom, PHOTO_REASON } from '../../src/packages/aipicture/continuity/scenes.js';
import { notePending, takePending, clearPending, PENDING_MS } from '../../src/packages/aipicture/continuity/pending.js';
import { setSceneCommand, setArtLookCommand } from '../../src/packages/aipicture/continuity/commands.js';

const H1 = '0000000000000000000000000000000000000000000000000000000000000001';
const H2 = '0000000000000000000000000000000000000000000000000000000000000002';
function comic() {
  const c = createComic('t');
  for (const h of [H1, H2]) c.assets[h] = { hash: h, mime: 'image/png', width: 10, height: 10 };
  c.pages[0].objects.push(createObject('image', { assetHash: H1 }), createObject('image', { assetHash: H2 }));
  return c;
}

describe('lastScene', () => {
  it('none when no picture has a scene (first scene: box hidden)', () => {
    expect(lastScene(comic())).toBe(null);
    expect(continueBox(null)).toEqual({ show: false, ticked: false, reason: null });
  });
  it('the latest by time, not by page order', () => {
    const c = comic();
    c.assets[H1].scene = { at: '2026-12-11T10:00:00.000Z', words: 'late' };
    c.assets[H2].scene = { at: '2026-12-11T09:00:00.000Z', words: 'early' };
    expect(lastScene(c).hash).toBe(H1);
    expect(lastScene(c).scene.words).toBe('late');
  });
  it('skips a picture no page shows any more', () => {
    const c = comic();
    c.assets[H1].scene = { at: '2026-12-11T10:00:00.000Z' };
    c.assets[H2].scene = { at: '2026-12-11T09:00:00.000Z' };
    c.pages[0].objects = c.pages[0].objects.filter((o) => o.assetHash !== H1);
    expect(lastScene(c).hash).toBe(H2);
  });
  it('a photo starts unticked with one line why', () => {
    expect(continueBox({ scene: { at: 'x', photo: true } })).toEqual({ show: true, ticked: false, reason: PHOTO_REASON });
    expect(continueBox({ scene: { at: 'x' } })).toEqual({ show: true, ticked: true, reason: null });
  });
});

describe('sceneFields and artLookFrom', () => {
  it('time only without a pending request', () => {
    expect(sceneFields({ now: Date.UTC(2026, 11, 11) })).toEqual({ at: '2026-12-11T00:00:00.000Z' });
  });
  it('copies the provenance and marks a photo', () => {
    const pending = { comicId: 'c', words: 'w', mode: 'scene', choice: 'moment', continued: true, camera: null, at: 1 };
    expect(sceneFields({ pending, photo: true, now: 0 })).toEqual({
      at: '1970-01-01T00:00:00.000Z', words: 'w', mode: 'scene', choice: 'moment', continued: true, photo: true });
  });
  it('look keeps known values only', () => {
    expect(artLookFrom({ style: 'cartoon', light: 'zzz' })).toEqual({ style: 'cartoon' });
    expect(artLookFrom({})).toBe(null);
  });
});

describe('pending', () => {
  beforeEach(() => clearPending());
  const p = (over) => ({ comicId: 'c1', words: 'w', mode: 'scene', choice: null, continued: false, camera: null, at: 1000, ...over });
  it('taken once, for its own comic only', () => {
    notePending(p());
    expect(takePending('c2', 2000)).toBe(null);
    expect(takePending('c1', 2000).words).toBe('w');
    expect(takePending('c1', 2000)).toBe(null);
  });
  it('expires', () => {
    notePending(p());
    expect(takePending('c1', 1000 + PENDING_MS + 1)).toBe(null);
  });
  it('refuses empty words', () => expect(() => notePending(p({ words: '' }))).toThrow(TypeError));
});

describe('commands', () => {
  it('setScene does and undoes exactly', () => {
    const c = comic();
    const cmd = setSceneCommand(c, H1, { at: '2026-12-11T10:00:00.000Z' });
    expect(cmd.kind).toBe('setScene');
    cmd.do();
    expect(c.assets[H1].scene.at).toBe('2026-12-11T10:00:00.000Z');
    cmd.undo();
    expect('scene' in c.assets[H1]).toBe(false);
  });
  it('setScene on a missing picture says so', () => {
    expect(() => setSceneCommand(comic(), 'f'.repeat(64), { at: 'x' }).do()).toThrow('That picture is not in this comic.');
  });
  it('setArtLook does and undoes exactly', () => {
    const c = comic();
    const cmd = setArtLookCommand(c, { style: 'cartoon' });
    cmd.do();
    expect(c.artLook).toEqual({ style: 'cartoon' });
    cmd.undo();
    expect('artLook' in c).toBe(false);
  });
});

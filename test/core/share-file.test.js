// @vitest-environment jsdom
/**
 * "Share or save" (src/core/shareFile.js).
 *
 * A phone can hand a finished file straight to another app; a laptop cannot,
 * and must keep the plain download it has always had. What this file checks:
 *
 * - the share sheet is only offered when the browser says it can take a file
 *   (navigator.canShare with files), so a browser without it is untouched;
 * - a refusal from the share sheet (or a cancelled sheet) still keeps the
 *   file, through the old download;
 * - after a file is made, a browser that can share shows a fresh button
 *   instead of downloading behind the child's back, and that button is a
 *   big tap target in plain words.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import {
  canShareFile,
  fileFor,
  offerFile,
  shareOrDownload,
  isPhoneView,
  isTouchView,
} from '../../src/core/shareFile.js';

/** A small file to hand about. */
function makeBlob(bytes = [1, 2, 3], type = 'image/png') {
  return new Blob([new Uint8Array(bytes)], { type });
}

/** A navigator stand-in: `share` and `canShare` behave as told. */
function fakeNav({ share, canShare } = {}) {
  return {
    share: share || undefined,
    canShare: canShare || undefined,
  };
}

/** A browser that can share files: what an iPhone or an Android phone has. */
function sharingNav(behaviour = () => Promise.resolve()) {
  return fakeNav({
    share: vi.fn(behaviour),
    canShare: vi.fn((data) => Array.isArray(data.files) && data.files.length === 1),
  });
}

beforeEach(() => {
  document.body.innerHTML = '';
  document.getElementById('share-offer-style')?.remove();
});

describe('canShareFile', () => {
  it('is true only when the browser can take this file', () => {
    const file = fileFor(makeBlob(), 'page-01.png');
    expect(canShareFile(file, sharingNav())).toBe(true);
  });

  it('is false with no share function, no canShare, or an empty answer', () => {
    const file = fileFor(makeBlob(), 'page-01.png');
    expect(canShareFile(file, fakeNav())).toBe(false);
    expect(canShareFile(file, fakeNav({ share: () => Promise.resolve() }))).toBe(false);
    expect(canShareFile(file, fakeNav({ share: () => {}, canShare: () => false }))).toBe(false);
    expect(canShareFile(file, fakeNav({ share: () => {}, canShare: () => { throw new Error('no'); } }))).toBe(false);
    expect(canShareFile(null, sharingNav())).toBe(false);
  });
});

describe('fileFor', () => {
  it('keeps the name and the type of the bytes', () => {
    const file = fileFor(makeBlob([1], 'application/zip'), 'my-comic.zip');
    expect(file.name).toBe('my-comic.zip');
    expect(file.type).toBe('application/zip');
    expect(file.size).toBe(1);
  });
});

describe('shareOrDownload', () => {
  it('shares the file when the browser can share it', async () => {
    const nav = sharingNav();
    const save = vi.fn();
    const where = await shareOrDownload(makeBlob(), 'page-01.png', { nav, title: 'My comic', save });
    expect(where).toBe('shared');
    expect(save).not.toHaveBeenCalled();
    const data = nav.share.mock.calls[0][0];
    expect(data.files).toHaveLength(1);
    expect(data.files[0].name).toBe('page-01.png');
    expect(data.files[0].type).toBe('image/png');
    expect(data.title).toBe('My comic');
  });

  it('keeps the old download when the browser cannot share at all', async () => {
    const save = vi.fn();
    const where = await shareOrDownload(makeBlob(), 'page-01.png', { nav: fakeNav(), save });
    expect(where).toBe('downloaded');
    expect(save).toHaveBeenCalledTimes(1);
    expect(save.mock.calls[0][1]).toBe('page-01.png');
  });

  it('a refusal from the share sheet still keeps the file', async () => {
    const nav = sharingNav(() => Promise.reject(Object.assign(new Error('no'), { name: 'NotAllowedError' })));
    const save = vi.fn();
    const where = await shareOrDownload(makeBlob(), 'page-01.png', { nav, save });
    expect(where).toBe('downloaded');
    expect(save).toHaveBeenCalledTimes(1);
  });

  it('a cancelled share sheet still keeps the file', async () => {
    const nav = sharingNav(() => Promise.reject(Object.assign(new Error('gone'), { name: 'AbortError' })));
    const save = vi.fn();
    expect(await shareOrDownload(makeBlob(), 'page-01.png', { nav, save })).toBe('downloaded');
    expect(save).toHaveBeenCalledTimes(1);
  });

  it('a share that throws before it starts still keeps the file', async () => {
    const nav = fakeNav({
      share: () => { throw new Error('no share here'); },
      canShare: () => true,
    });
    const save = vi.fn();
    expect(await shareOrDownload(makeBlob(), 'page-01.png', { nav, save })).toBe('downloaded');
    expect(save).toHaveBeenCalledTimes(1);
  });
});

describe('offerFile: a fresh "Share or save" tap', () => {
  it('downloads at once, with no new button, where sharing is not possible', () => {
    const save = vi.fn();
    const offer = offerFile(makeBlob(), 'page-01.png', { nav: fakeNav(), save });
    expect(offer).toBeNull();
    expect(save).toHaveBeenCalledTimes(1);
    expect(document.querySelector('.share-offer')).toBeNull();
  });

  it('waits for a tap where sharing is possible, and says so in plain words', () => {
    const save = vi.fn();
    const nav = sharingNav();
    const offer = offerFile(makeBlob(), 'page-01.png', { nav, save, title: 'My comic' });
    expect(offer).not.toBeNull();
    expect(save).not.toHaveBeenCalled();
    const bar = document.querySelector('.share-offer');
    expect(bar).not.toBeNull();
    const go = bar.querySelector('.share-offer-go');
    expect(go.textContent).toBe('📤 Share or save');
    // The old way is still one tap away, in case the child prefers a file.
    expect(bar.querySelector('.share-offer-keep').textContent).toContain('my files');
    // A big target, as every button on a phone must be.
    expect(document.getElementById('share-offer-style').textContent).toContain('min-height: 48px');
    offer.close();
    expect(document.querySelector('.share-offer')).toBeNull();
  });

  it('shares on the tap, then goes away', async () => {
    const nav = sharingNav();
    const say = vi.fn();
    const offer = offerFile(makeBlob(), 'page-01.png', { nav, say, title: 'My comic' });
    document.querySelector('.share-offer-go').click();
    await vi.waitFor(() => expect(nav.share).toHaveBeenCalledTimes(1));
    await vi.waitFor(() => expect(document.querySelector('.share-offer')).toBeNull());
    expect(say).toHaveBeenCalledWith(expect.stringContaining('Shared'));
    expect(offer).not.toBeNull();
  });

  it('keeps the file through the download when the share sheet refuses', async () => {
    const nav = sharingNav(() => Promise.reject(Object.assign(new Error('no'), { name: 'NotAllowedError' })));
    const say = vi.fn();
    offerFile(makeBlob(), 'page-01.png', { nav, say });
    document.querySelector('.share-offer-go').click();
    await vi.waitFor(() => expect(document.querySelector('.share-offer')).toBeNull());
    expect(say).toHaveBeenCalledWith(expect.stringContaining('downloads'));
  });

  it('"Keep in my files" downloads and closes', () => {
    const nav = sharingNav();
    const say = vi.fn();
    const save = vi.fn();
    offerFile(makeBlob(), 'page-01.png', { nav, say, save });
    document.querySelector('.share-offer-keep').click();
    expect(save).toHaveBeenCalledTimes(1);
    expect(nav.share).not.toHaveBeenCalled();
    expect(document.querySelector('.share-offer')).toBeNull();
    expect(say).toHaveBeenCalledWith(expect.stringContaining('downloads'));
  });

  it('shows one offer at a time', () => {
    const nav = sharingNav();
    offerFile(makeBlob(), 'page-01.png', { nav });
    offerFile(makeBlob(), 'page-02.png', { nav });
    expect(document.querySelectorAll('.share-offer')).toHaveLength(1);
  });
});

describe('which screen this is', () => {
  /** A window whose media queries answer as told. */
  function win(answer) {
    return {
      matchMedia: (query) => ({ matches: answer(query) === true, media: query }),
    };
  }

  it('knows a phone by its shape, never by its user agent', () => {
    const small = win((query) => query.includes('max-width: 700px'));
    expect(isPhoneView(small)).toBe(true);
    const short = win((query) => query.includes('max-height: 500px'));
    expect(isPhoneView(short)).toBe(true);
    expect(isPhoneView(win(() => false))).toBe(false);
  });

  it('knows a finger by the pointer, and copes with a window that has none', () => {
    expect(isTouchView(win((query) => query.includes('pointer: coarse')))).toBe(true);
    expect(isTouchView(win(() => false))).toBe(false);
    expect(isTouchView({})).toBe(false);
  });
});

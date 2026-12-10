// @vitest-environment jsdom
/**
 * A comic that is opened on purpose comes out of the bin (finding 1), and a
 * comic the bin could not delete is still shown (finding 2).
 *
 * These are the real pieces, not stand-ins: the real ComicStore on
 * IndexedDB (fake-indexeddb), a real `.comic` file made by writeComicFile and
 * read back by readComicFile, and the real Drive sync rules over an in-memory
 * Drive with the api.js interface. The two failures Sol reproduced by hand —
 * a comic that reopened still binned, and edits lost to "Empty the bin" a
 * moment later — are what the first tests here fail on.
 */
import 'fake-indexeddb/auto';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { ComicStore, prepareImport, BIN_DAYS, BIN_MS } from '../../src/save/projects.js';
import { createSync } from '../../src/save/drive/sync.js';
import { writeComicFile, readComicFile } from '../../src/save/comicFile.js';
import { createComic, createPage, createObject } from '../../src/format/comic.js';
import { nextBinCheck } from '../../src/save/ui.js';

const DAY_MS = 24 * 60 * 60 * 1000;
const noAssets = { get: async () => null, getBytes: async () => null, put: async () => ({}) };

/** A ComicStore on a database of its own, so one test cannot see another's rows. @param {string} name */
async function openStore(name) {
  const db = await new Promise((resolve, reject) => {
    const req = indexedDB.open(`bin-open-test-${name}`, 1);
    req.onupgradeneeded = () => req.result.createObjectStore('comics', { keyPath: 'id' });
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return new ComicStore(/** @type {IDBDatabase} */ (db), { requests: null });
}

/** A comic with a page and a real edit in it, so "the edits are still here" means something. */
function realComic(title) {
  const comic = createComic(title);
  comic.updatedAt = '2026-12-01T09:30:00.000Z';
  const page = createPage();
  page.objects.push(createObject('caption', { text: 'Hello there' }));
  comic.pages.push(page);
  return comic;
}

/**
 * Put time in the bin on a comic's row, as the checks that came before would
 * have (each one adds the gap it covered, cut to two days). The stamp is left
 * alone, so a test can say "this comic went in long ago AND was seen for long
 * enough" without thirty checks.
 * @param {ComicStore} store
 * @param {string} id
 * @param {number} seenMs
 */
async function countInBin(store, id, seenMs) {
  await new Promise((resolve, reject) => {
    const t = store.db.transaction('comics', 'readwrite');
    const rows = t.objectStore('comics');
    const get = rows.get(id);
    get.onsuccess = () => { rows.put({ ...get.result, binSeenMs: seenMs }); };
    t.oncomplete = () => resolve(undefined);
    t.onerror = () => reject(t.error);
  });
}

/** localStorage, as a Map, for the Drive state and the sync session. */
function mapStorage() {
  const map = new Map();
  return {
    map,
    getItem: (/** @type {string} */ k) => (map.has(k) ? map.get(k) : null),
    setItem: (/** @type {string} */ k, /** @type {string} */ v) => { map.set(k, String(v)); },
    removeItem: (/** @type {string} */ k) => { map.delete(k); },
  };
}

/**
 * An in-memory Drive with the interface src/save/drive/api.js has: the fake
 * transport Sol used to reproduce the bug, without the network.
 */
function memoryDrive() {
  const files = new Map();
  const uploads = [];
  let next = 1;
  let clock = Date.UTC(2026, 11, 6, 9, 0, 0);
  const meta = (/** @type {any} */ f) => ({
    id: f.id,
    name: f.name,
    size: f.blob.size,
    version: f.version,
    modifiedTime: f.modifiedTime,
    appProperties: { ...f.appProperties },
    trashed: Boolean(f.trashed),
  });
  return {
    files,
    uploads,
    async findFolder() {
      const f = [...files.values()].find((x) => x.folder && !x.trashed);
      return f ? f.id : null;
    },
    async ensureFolder() {
      const f = [...files.values()].find((x) => x.folder && !x.trashed);
      if (f) return { id: f.id, name: f.name };
      files.set('folder', { id: 'folder', name: 'Comic Studio', folder: true, blob: new Blob([]), version: 1, appProperties: {}, trashed: false });
      return { id: 'folder', name: 'Comic Studio' };
    },
    async list() {
      return [...files.values()].filter((f) => !f.folder && !f.trashed).map(meta).sort((a, b) => (a.modifiedTime < b.modifiedTime ? 1 : -1));
    },
    async getMeta(/** @type {string} */ id) {
      const f = files.get(id);
      return f && !f.trashed ? meta(f) : null;
    },
    async findByComicId(/** @type {string} */ folderId, /** @type {string} */ comicId) {
      const f = [...files.values()].find((x) => !x.folder && !x.trashed && x.appProperties.comicId === comicId);
      return f ? meta(f) : null;
    },
    async download(/** @type {string} */ id) {
      const f = files.get(id);
      if (!f || f.trashed) {
        const error = new Error('not-found');
        // @ts-expect-error the api layer's own shape
        error.status = 404;
        throw error;
      }
      return f.blob;
    },
    async upload(/** @type {any} */ args) {
      uploads.push(args);
      let f = args.fileId ? files.get(args.fileId) : null;
      if (!f) {
        f = { id: `file${next++}`, version: 0, appProperties: {}, trashed: false };
        files.set(f.id, f);
      }
      f.name = args.name;
      f.blob = args.blob;
      f.version += 1;
      f.appProperties = { ...f.appProperties, ...args.appProperties };
      f.modifiedTime = new Date((clock += 1000)).toISOString();
      return meta(f);
    },
  };
}

/** The real Drive sync over the real store and the fake transport. */
function syncWith(store, drive) {
  return createSync({
    drive,
    store,
    assets: noAssets,
    writeFile: writeComicFile,
    readFile: readComicFile,
    storage: mapStorage(),
    session: mapStorage(),
    makeId: () => 'device-1',
    now: () => '2026-12-06T12:00:00.000Z',
  });
}

afterEach(() => {
  vi.useRealTimers();
});

describe('a comic opened from a .comic file', () => {
  it('comes out of the bin before it is the open comic, and its edits stay', async () => {
    const store = await openStore('file');
    const comic = realComic('Space Cats');
    await store.save(comic);
    await store.bin(comic.id);
    expect((await store.binList()).map((entry) => entry.id)).toEqual([comic.id]);

    // The child opens the comic's own .comic file: a real file, the real
    // reader, the real import check, then the save the app makes on opening.
    const file = await writeComicFile(comic, noAssets);
    const fromFile = await readComicFile(file, noAssets);
    const { comic: opened } = await prepareImport(fromFile, store);
    await store.save(opened, { takeOutOfBin: true });

    // It is open work now, not work waiting to be thrown away.
    expect(await store.info(opened.id)).toEqual({ id: comic.id, updatedAt: comic.updatedAt, binnedAt: null });
    expect((await store.list()).map((entry) => entry.id)).toEqual([comic.id]);
    expect(await store.binList()).toEqual([]);

    // The child draws for a while: ordinary auto-saves, which never add a stamp.
    opened.title = 'Space Cats 2';
    opened.pages[0].objects.push(createObject('caption', { text: 'A new line' }));
    await store.save(opened);

    // Emptying the bin a moment later must not take the comic on screen with it.
    expect(await store.emptyBin(null, { openId: opened.id })).toEqual([]);
    const stillHere = await store.load(comic.id);
    expect(stillHere.title).toBe('Space Cats 2');
    expect(stillHere.pages.flatMap((page) => page.objects).map((object) => object.text).sort()).toEqual(['A new line', 'Hello there']);
  });
});

describe('a comic opened from Google Drive', () => {
  /** A binned comic that is also on this laptop's Drive: the state that lost edits. */
  async function binnedOnDrive(name) {
    const drive = memoryDrive();
    const store = await openStore(name);
    const sync = syncWith(store, drive);
    const comic = realComic('Moon Bugs');
    await store.save(comic);
    expect((await sync.saveComic(comic)).status).toBe('saved');
    await store.bin(comic.id);
    expect((await store.info(comic.id)).binnedAt).toBeTruthy();
    return { store, sync, drive, comic };
  }

  it('comes out of the bin when it is opened, so its edits are not queued for deletion', async () => {
    const { store, sync, comic } = await binnedOnDrive('drive');

    const [entry] = await sync.listRemote();
    expect(entry).toMatchObject({ comicId: comic.id, binned: true, onThisLaptop: false });
    const opened = await sync.openRemote(entry.fileId);

    expect(opened.copied).toBe(false);
    expect(opened.comic.id).toBe(comic.id);
    // The bug, in one line: reopened still binned.
    expect(await store.info(comic.id)).toEqual({ id: comic.id, updatedAt: comic.updatedAt, binnedAt: null });
    expect((await store.list()).map((row) => row.id)).toEqual([comic.id]);
    expect(await store.binList()).toEqual([]);

    // New work saved after the open is not in the bin, so nothing can throw it
    // away (this is the "lost edits" half of the bug).
    const edited = { ...opened.comic, updatedAt: '2026-12-07T09:00:00.000Z' };
    await store.save(edited);
    expect(await store.emptyBin(null, { openId: edited.id })).toEqual([]);
    expect((await store.load(comic.id)).updatedAt).toBe('2026-12-07T09:00:00.000Z');
  });

  it('"Use the Drive one" comes out of the bin too', async () => {
    const { store, sync, drive, comic } = await binnedOnDrive('drive-use');
    // Another laptop saved a later edit, so this laptop is asked which to keep.
    const later = { ...comic, updatedAt: '2026-12-06T11:00:00.000Z' };
    const blob = await writeComicFile(later, noAssets);
    const file = [...drive.files.values()].find((f) => !f.folder);
    file.blob = blob;
    file.version += 1;
    file.appProperties = { ...file.appProperties, deviceId: 'other-device', updatedAt: later.updatedAt };

    const answer = await sync.resolve(comic, 'use-drive');

    expect(answer.open && answer.open.id).toBe(comic.id);
    expect((await store.info(comic.id)).binnedAt).toBe(null);
    expect(await store.binList()).toEqual([]);
  });
});

describe('deleting a comic that is open', () => {
  it('the purge keeps the comic this window has open', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-01T00:00:00.000Z'));
    const store = await openStore('purge-open');
    const comic = realComic('Open and old');
    await store.save(comic);
    await store.bin(comic.id);

    // Thirty-one days later its stamp says it may go — but it is on screen.
    vi.setSystemTime(new Date('2027-01-01T00:00:00.000Z'));
    expect(await store.purgeBin(Date.now(), { openId: comic.id })).toEqual([]);
    expect(await store.load(comic.id)).not.toBeNull();
    expect((await store.binList()).map((entry) => entry.id)).toEqual([comic.id]);
  });

  it('the purge asks the other windows, and keeps the comic one of them has open', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-01T00:00:00.000Z'));
    const store = await openStore('purge-elsewhere');
    const mine = realComic('Mine');
    const theirs = realComic('Theirs');
    for (const comic of [mine, theirs]) {
      await store.save(comic);
      await store.bin(comic.id);
      // Both have been in the bin long enough for the checks to have counted it.
      await countInBin(store, comic.id, BIN_MS);
    }
    vi.setSystemTime(new Date('2027-01-01T00:00:00.000Z'));

    /** @type {string[]} */
    const asked = [];
    // The other window says yes for its comic, and never answers for the rest.
    const isOpenElsewhere = async (/** @type {string} */ id) => {
      asked.push(id);
      return id === theirs.id;
    };

    const gone = await store.purgeBin(Date.now(), { openId: mine.id, isOpenElsewhere });

    expect(gone).toEqual([]);
    expect(await store.load(theirs.id)).not.toBeNull();
    expect(await store.load(mine.id)).not.toBeNull();
    // The comic on screen here is not even asked about; the other one is.
    expect(asked).toEqual([theirs.id]);
  });

  it('the purge still deletes a comic no window has open, after asking', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-01T00:00:00.000Z'));
    const store = await openStore('purge-asked');
    const comic = realComic('Nobody has it');
    await store.save(comic);
    await store.bin(comic.id);
    await countInBin(store, comic.id, BIN_MS);
    vi.setSystemTime(new Date('2027-01-01T00:00:00.000Z'));

    const gone = await store.purgeBin(Date.now(), { isOpenElsewhere: async () => false });

    expect(gone).toEqual([comic.id]);
    expect(await store.load(comic.id)).toBeNull();
  });

  it('an empty the bin asked by the child keeps the comic a window has open', async () => {
    const store = await openStore('empty-open');
    const kept = realComic('Kept open');
    const thrown = realComic('Thrown away');
    for (const comic of [kept, thrown]) {
      await store.save(comic);
      await store.bin(comic.id);
    }
    const counted = await store.binList();

    const gone = await store.emptyBin(
      counted.map(({ id, binnedAt }) => ({ id, binnedAt })),
      { openId: kept.id },
    );

    expect(gone).toEqual([thrown.id]);
    expect(await store.load(kept.id)).not.toBeNull();
    expect((await store.binList()).map((entry) => entry.id)).toEqual([kept.id]);
  });

  it('a window that cannot answer never keeps a comic for ever', async () => {
    const store = await openStore('empty-broken-ask');
    const comic = realComic('Nobody answers');
    await store.save(comic);
    await store.bin(comic.id);

    const gone = await store.emptyBin(null, {
      isOpenElsewhere: () => { throw new Error('the channel is gone'); },
    });

    expect(gone).toEqual([comic.id]);
  });
});

describe('a comic the clock check could not judge', () => {
  it('is still shown in the bin with the days it really has, and can be taken back', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-01T00:00:00.000Z'));
    const store = await openStore('waiting');
    const comic = realComic('Old news');
    await store.save(comic);
    await store.bin(comic.id);

    // My comics was opened yesterday, then the laptop's clock jumps a year.
    vi.setSystemTime(new Date('2027-12-01T00:00:00.000Z'));
    expect(await store.purgeBin(Date.now())).toEqual([]);

    // It is stored, and it counted two days of that year, not a year: the row's
    // own mark is what it counts from, so a leapt clock can only ever miss time.
    // Its stamp is behind us, but two days of thirty is not up, so it stays and
    // the list shows the days it really has.
    const [entry] = await store.binList({ clockWrong: true });
    expect(entry).toMatchObject({ id: comic.id, daysLeft: BIN_DAYS - 2, waiting: false, clockWrong: true });
    // With a clock the check could trust, the same days are shown and nothing
    // blames the clock: a row whose own count lags its stamp is normal for a
    // child who opens the app now and then (each open counts at most 2 days).
    const [trusted] = await store.binList();
    expect(trusted).toMatchObject({ daysLeft: BIN_DAYS - 2, waiting: false, clockWrong: false });

    // And it is still the child's comic: taking it back works as it always did.
    const back = await store.restore(comic.id);
    expect(back && back.id).toBe(comic.id);
    expect(await store.binList()).toEqual([]);
    expect((await store.list()).map((row) => row.id)).toEqual([comic.id]);
  });

  it('says waiting only for a comic whose days are up and which was kept', async () => {
    const store = await openStore('not-waiting');
    const comic = realComic('Fresh');
    await store.save(comic);
    await store.bin(comic.id);
    const [entry] = await store.binList();
    expect(entry).toMatchObject({ daysLeft: BIN_DAYS, waiting: false });
    // A clock that looked wrong rides along on the entry, but it is not what
    // makes a comic "waiting": the days it shows are its own count.
    expect((await store.binList({ clockWrong: true }))[0])
      .toMatchObject({ daysLeft: BIN_DAYS, waiting: false, clockWrong: true });
    // Its days are up and it is still here (a window had it open): that is what
    // "waiting" means, and it can still be taken back.
    await store.tx('readwrite', (s) => {
      const get = s.get(comic.id);
      get.onsuccess = () => s.put({ ...get.result, binSeenMs: BIN_MS });
      return get;
    });
    expect((await store.binList())[0]).toMatchObject({ daysLeft: 0, waiting: true });
  });
});

describe('the "last opened" time the clock guard is measured against', () => {
  const now = Date.parse('2027-12-01T00:00:00.000Z');

  it('moves forward on a normal-looking clock', () => {
    expect(nextBinCheck(now - 1 * DAY_MS, now)).toBe(now);
    expect(nextBinCheck(now - 2 * DAY_MS, now)).toBe(now);
    // The first open on this laptop has nothing to compare with.
    expect(nextBinCheck(null, now)).toBe(now);
  });

  it('moves on even when the clock jumped, so the bin is not stuck for ever', () => {
    const before = Date.parse('2026-12-01T00:00:00.000Z');
    // The open that sees the jump keeps its items (the guard skipped the
    // delete), but the baseline moves on: left behind, it would look like a
    // jump at every later open, and the bin would never empty again.
    expect(nextBinCheck(before, now)).toBe(now);
  });
});
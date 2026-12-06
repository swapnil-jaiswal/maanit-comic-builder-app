/**
 * Drive sync rules (src/save/drive/sync.js) and the stored sync state
 * (src/save/drive/syncState.js). Node environment, no network.
 *
 * The Drive here is a small in-memory fake with the same interface as
 * src/save/drive/api.js (piece A). It lives in this file so this piece does
 * not depend on piece A's fakeDrive.js being merged first.
 */
import { describe, it, expect } from 'vitest';
import { decide, createSync, driveFileName } from '../../src/save/drive/sync.js';
import {
  DRIVE_STATE_KEY,
  UPLOAD_KEY,
  emptyState,
  readDriveState,
  writeDriveState,
  clearDriveState,
  withDeviceId,
  withRecord,
} from '../../src/save/drive/syncState.js';
import { createComic } from '../../src/format/comic.js';
import { writeComicFile, readComicFile } from '../../src/save/comicFile.js';

class DriveFailure extends Error {
  constructor(code, extra = {}) {
    super(code);
    this.code = code;
    Object.assign(this, extra);
  }
}

/** In-memory Drive with the api.js interface. */
function memoryDrive() {
  const files = new Map();
  const sessions = new Map();
  const uploads = [];
  let next = 1;
  let failNext = false;
  let clock = Date.UTC(2026, 11, 6, 9, 0, 0);
  const meta = (f) => ({ id: f.id, name: f.name, size: f.blob.size, version: f.version, modifiedTime: f.modifiedTime, appProperties: { ...f.appProperties } });
  const drive = {
    files,
    uploads,
    failNextChunk() { failNext = true; },
    otherDeviceWrites(comicId, blob, updatedAt) {
      const f = [...files.values()].find((x) => x.appProperties.comicId === comicId);
      f.blob = blob;
      f.version += 1;
      f.appProperties = { ...f.appProperties, deviceId: 'other-device', updatedAt };
      f.modifiedTime = new Date((clock += 1000)).toISOString();
    },
    async findFolder() { return files.has('folder') ? 'folder' : null; },
    async ensureFolder() {
      if (!files.has('folder')) files.set('folder', { id: 'folder', name: 'Comic Studio', folder: true, blob: new Blob([]), version: 1, appProperties: { app: 'comic-studio-folder' } });
      return 'folder';
    },
    async list() {
      return [...files.values()].filter((f) => !f.folder).map(meta).sort((a, b) => (a.modifiedTime < b.modifiedTime ? 1 : -1));
    },
    async getMeta(id) { const f = files.get(id); return f ? meta(f) : null; },
    async findByComicId(folderId, comicId) {
      const f = [...files.values()].find((x) => !x.folder && x.appProperties.comicId === comicId);
      return f ? meta(f) : null;
    },
    async download(id, { onProgress } = {}) {
      const f = files.get(id);
      if (onProgress) onProgress(f.blob.size, f.blob.size);
      return f.blob;
    },
    async upload(args) {
      uploads.push(args);
      if (failNext) {
        failNext = false;
        const session = `s${next++}`;
        sessions.set(session, args.fileId || null);
        throw new DriveFailure('server', { session, offset: 0 });
      }
      if (args.resume && !sessions.has(args.resume.session)) throw new DriveFailure('server');
      let f = args.fileId ? files.get(args.fileId) : null;
      if (!f) {
        f = { id: `file${next++}`, version: 0, appProperties: {} };
        files.set(f.id, f);
      }
      f.name = args.name;
      f.blob = args.blob;
      f.version += 1;
      f.appProperties = { ...f.appProperties, ...args.appProperties };
      f.modifiedTime = new Date((clock += 1000)).toISOString();
      if (args.onProgress) args.onProgress(args.blob.size, args.blob.size);
      return meta(f);
    },
  };
  return drive;
}

/** The parts of ComicStore that sync uses, in a Map. */
function memoryStore() {
  const rows = new Map();
  return {
    rows,
    async save(comic) { rows.set(comic.id, JSON.parse(JSON.stringify(comic))); return new Date().toISOString(); },
    async load(id) { return rows.has(id) ? JSON.parse(JSON.stringify(rows.get(id))) : null; },
    async info(id) { const c = rows.get(id); return c ? { id: c.id, updatedAt: c.updatedAt } : null; },
    async list() { return [...rows.values()].map((c) => ({ id: c.id, title: c.title, updatedAt: c.updatedAt, savedAt: '' })); },
  };
}

function memoryStorage() {
  const map = new Map();
  return {
    map,
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
  };
}

const noAssets = { get: async () => null, put: async () => ({}) };

function comicAt(title, updatedAt, id) {
  const comic = createComic(title);
  comic.updatedAt = updatedAt;
  if (id) comic.id = id;
  return comic;
}

function setup(deviceId = 'dev-a', drive = memoryDrive(), storage = memoryStorage()) {
  const store = memoryStore();
  const session = memoryStorage();
  let n = 0;
  const sync = createSync({
    drive,
    store,
    assets: noAssets,
    writeFile: writeComicFile,
    readFile: readComicFile,
    storage,
    session,
    makeId: () => (n++ === 0 ? deviceId : `id-${n}`),
    now: () => '2026-12-06T12:00:00.000Z',
  });
  return { sync, drive, store, storage, session };
}

const T1 = '2026-12-06T10:00:00.000Z';
const T2 = '2026-12-06T11:00:00.000Z';
const T3 = '2026-12-06T11:30:00.000Z';

describe('decide()', () => {
  const local = { id: 'c1', updatedAt: T2 };
  const remote = (version, extra = {}) => ({ id: 'f1', version, appProperties: { comicId: 'c1', updatedAt: T1, deviceId: 'dev-b', ...extra } });
  const record = { fileId: 'f1', version: 4, updatedAt: T1, syncedAt: T1 };

  it('no Drive file: create', () => expect(decide(local, null, null, 'dev-a')).toBe('create'));
  it('no Drive file, even with an old record: create', () => expect(decide(local, null, record, 'dev-a')).toBe('create'));
  it('nobody else wrote: update', () => expect(decide(local, remote(4), record, 'dev-a')).toBe('update'));
  it('no record here but a Drive file exists: ask', () => expect(decide(local, remote(4), null, 'dev-a')).toBe('ask'));
  it('another device wrote: ask', () => expect(decide(local, remote(5), record, 'dev-a')).toBe('ask'));
  it('Drive changed but holds the same edit: same', () => expect(decide(local, remote(5, { updatedAt: T2 }), record, 'dev-a')).toBe('same'));
  it('the same edit and no record: same', () => expect(decide(local, remote(5, { updatedAt: T2 }), null, 'dev-a')).toBe('same'));
  it('this device wrote it last (record lost the race): update', () => expect(decide(local, remote(5, { deviceId: 'dev-a' }), record, 'dev-a')).toBe('update'));
});

describe('syncState', () => {
  it('reads an empty state when nothing is stored or the data is broken', () => {
    const storage = memoryStorage();
    expect(readDriveState(storage)).toEqual(emptyState());
    storage.setItem(DRIVE_STATE_KEY, '{not json');
    expect(readDriveState(storage)).toEqual({ folderId: '', deviceId: '', records: {} });
  });

  it('keeps only folder, device and records; never a token, email or name', () => {
    const storage = memoryStorage();
    const state = withRecord(withDeviceId(emptyState(), () => 'dev-a'), 'c1', { fileId: 'f1', version: 3, updatedAt: T1, syncedAt: T2, token: 'x' });
    writeDriveState({ ...state, folderId: 'folder', access_token: 'secret', email: 'a@b.c', name: 'Dad' }, storage);
    const raw = storage.getItem(DRIVE_STATE_KEY);
    expect(raw).not.toMatch(/secret|a@b\.c|Dad|token/);
    expect(JSON.parse(raw)).toEqual({ folderId: 'folder', deviceId: 'dev-a', records: { c1: { fileId: 'f1', version: 3, updatedAt: T1, syncedAt: T2 } } });
    expect(readDriveState(storage)).toEqual(JSON.parse(raw));
  });

  it('makes a device id once', () => {
    const a = withDeviceId(emptyState(), () => 'dev-a');
    expect(withDeviceId(a, () => 'dev-b').deviceId).toBe('dev-a');
  });

  it('clear removes the state and any half-finished upload', () => {
    const storage = memoryStorage();
    writeDriveState(withDeviceId(emptyState(), () => 'dev-a'), storage);
    storage.setItem(UPLOAD_KEY, '{}');
    clearDriveState(storage, storage);
    expect(storage.getItem(DRIVE_STATE_KEY)).toBe(null);
    expect(storage.getItem(UPLOAD_KEY)).toBe(null);
  });
});

describe('driveFileName()', () => {
  it('uses the title, safe for Drive, ending in .comic', () => {
    expect(driveFileName({ title: 'Space Cats' })).toBe('Space Cats.comic');
    expect(driveFileName({ title: 'a/b:c*?' })).toBe('a b c.comic');
    expect(driveFileName({ title: '  ' })).toBe('My comic.comic');
    expect(driveFileName({ title: 'x'.repeat(300) }).length).toBe(106);
  });
});

describe('saving to Drive', () => {
  it('creates once, then updates the same file, recording what was saved', async () => {
    const { sync, drive, storage } = setup();
    const comic = comicAt('Space Cats', T1, 'c1');
    expect((await sync.saveComic(comic)).status).toBe('saved');
    const state = readDriveState(storage);
    expect(state.deviceId).toBe('dev-a');
    expect(state.folderId).toBe('folder');
    const rec = state.records.c1;
    expect(rec).toMatchObject({ version: 1, updatedAt: T1, syncedAt: '2026-12-06T12:00:00.000Z' });
    expect(drive.files.get(rec.fileId).appProperties).toEqual({ app: 'comic-studio', comicId: 'c1', updatedAt: T1, deviceId: 'dev-a' });
    expect(drive.files.get(rec.fileId).name).toBe('Space Cats.comic');
    comic.updatedAt = T2;
    expect((await sync.saveComic(comic)).status).toBe('saved');
    expect(drive.uploads[1].fileId).toBe(rec.fileId);
    expect((await drive.list()).length).toBe(1);
    expect(readDriveState(storage).records.c1.version).toBe(2);
  });

  it('saving the same edit again only refreshes the record', async () => {
    const { sync, drive } = setup();
    const comic = comicAt('Space Cats', T1, 'c1');
    await sync.saveComic(comic);
    drive.files.get('file1').version += 1; // Drive bumped the version (for example a rename)
    expect((await sync.saveComic(comic)).status).toBe('same');
    expect(drive.uploads.length).toBe(1);
  });

  it('asks when another laptop saved a different edit', async () => {
    const { sync, drive } = setup();
    const comic = comicAt('Space Cats', T1, 'c1');
    await sync.saveComic(comic);
    drive.otherDeviceWrites('c1', await writeComicFile(comicAt('Space Cats', T3, 'c1'), noAssets), T3);
    comic.updatedAt = T2;
    const result = await sync.saveComic(comic);
    expect(result.status).toBe('ask');
    expect(result.remote.appProperties.deviceId).toBe('other-device');
    expect(drive.uploads.length).toBe(1);
  });

  it('a failed upload is resumed by the next save of the same edit', async () => {
    const { sync, drive, session } = setup();
    const comic = comicAt('Space Cats', T1, 'c1');
    drive.failNextChunk();
    await expect(sync.saveComic(comic)).rejects.toMatchObject({ code: 'server' });
    expect(sync.pending()).toMatchObject({ comicId: 'c1', updatedAt: T1 });
    expect(session.getItem(UPLOAD_KEY)).toBeTruthy();
    expect((await sync.saveComic(comic)).status).toBe('saved');
    expect(drive.uploads[1].resume).toEqual({ session: 's1' });
    expect(sync.pending()).toBe(null);
    expect(session.getItem(UPLOAD_KEY)).toBe(null);
  });

  it('a failed upload is started fresh if the comic changed since', async () => {
    const { sync, drive } = setup();
    const comic = comicAt('Space Cats', T1, 'c1');
    drive.failNextChunk();
    await expect(sync.saveComic(comic)).rejects.toBeTruthy();
    comic.updatedAt = T2;
    expect((await sync.saveComic(comic)).status).toBe('saved');
    expect(drive.uploads[1].resume).toBeUndefined();
  });
});

describe('the three conflict answers never lose a comic', () => {
  async function conflict() {
    const env = setup();
    const comic = comicAt('Space Cats', T1, 'c1');
    await env.store.save(comic);
    await env.sync.saveComic(comic);
    const theirs = comicAt('Space Cats', T3, 'c1');
    theirs.pages[0].objects = [];
    env.drive.otherDeviceWrites('c1', await writeComicFile(theirs, noAssets), T3);
    comic.updatedAt = T2;
    await env.store.save(comic);
    const result = await env.sync.saveComic(comic);
    expect(result.status).toBe('ask');
    return { ...env, comic, remote: result.remote };
  }

  it('💻 Keep this one: uploads over the Drive file', async () => {
    const { sync, drive, store, comic, storage } = await conflict();
    const result = await sync.resolve(comic, 'keep-local');
    expect(result.open).toBe(null);
    expect(store.rows.size).toBe(1);
    const files = await drive.list();
    expect(files.length).toBe(1);
    expect(files[0].appProperties).toMatchObject({ updatedAt: T2, deviceId: 'dev-a' });
    expect(readDriveState(storage).records.c1.version).toBe(files[0].version);
  });

  it('☁️ Use the Drive one: keeps this laptop\'s comic as a copy first', async () => {
    const { sync, drive, store, comic } = await conflict();
    const result = await sync.resolve(comic, 'use-drive');
    expect(result.open.id).toBe('c1');
    expect(result.open.updatedAt).toBe(T3);
    expect(store.rows.size).toBe(2);
    const copy = [...store.rows.values()].find((c) => c.id !== 'c1');
    expect(copy.title).toBe('Space Cats (this laptop)');
    expect(copy.updatedAt).toBe(T2);
    expect(store.rows.get('c1').updatedAt).toBe(T3);
    expect((await drive.list()).length).toBe(1);
  });

  it('📚 Keep both: the Drive one becomes a copy, both are on Drive and here', async () => {
    const { sync, drive, store, comic } = await conflict();
    const result = await sync.resolve(comic, 'keep-both');
    expect(result.open).toBe(null);
    expect(store.rows.size).toBe(2);
    const copy = [...store.rows.values()].find((c) => c.id !== 'c1');
    expect(copy.title).toBe('Space Cats (from Drive)');
    expect(copy.updatedAt).toBe(T3);
    const files = await drive.list();
    expect(files.length).toBe(2);
    expect(files.map((f) => f.appProperties.comicId).sort()).toEqual(['c1', copy.id].sort());
    expect(files.find((f) => f.appProperties.comicId === 'c1').appProperties.updatedAt).toBe(T2);
  });
});

describe('opening from Drive', () => {
  it('lists titles newest first and marks the ones already here', async () => {
    const { sync, store } = setup();
    const a = comicAt('Older', T1, 'ca');
    const b = comicAt('Newer', T2, 'cb');
    await sync.saveComic(a);
    await sync.saveComic(b);
    await store.save(b);
    const list = await sync.listRemote();
    expect(list.map((e) => [e.title, e.comicId, e.onThisLaptop])).toEqual([
      ['Newer', 'cb', true],
      ['Older', 'ca', false],
    ]);
  });

  it('a second laptop opens a comic and records it, so its next save is an update', async () => {
    const drive = memoryDrive();
    const one = setup('dev-a', drive);
    await one.sync.saveComic(comicAt('Space Cats', T1, 'c1'));
    const two = setup('dev-b', drive);
    const [entry] = await two.sync.listRemote();
    const { comic, copied } = await two.sync.openRemote(entry.fileId);
    expect(comic.id).toBe('c1');
    expect(copied).toBe(false);
    expect(two.store.rows.has('c1')).toBe(true);
    comic.updatedAt = T2;
    expect((await two.sync.saveComic(comic)).status).toBe('saved');
    expect(drive.uploads[drive.uploads.length - 1].fileId).toBe(entry.fileId);
  });

  it('an older Drive copy opens as a copy, never over newer work here', async () => {
    const drive = memoryDrive();
    const one = setup('dev-a', drive);
    await one.sync.saveComic(comicAt('Space Cats', T1, 'c1'));
    const two = setup('dev-b', drive);
    await two.store.save(comicAt('Space Cats', T2, 'c1'));
    const [entry] = await two.sync.listRemote();
    const { comic, copied } = await two.sync.openRemote(entry.fileId);
    expect(copied).toBe(true);
    expect(comic.id).not.toBe('c1');
    expect(two.store.rows.get('c1').updatedAt).toBe(T2);
  });

  it('checkOnOpen says "newer" only when another laptop saved a later edit', async () => {
    const { sync, drive } = setup();
    const comic = comicAt('Space Cats', T1, 'c1');
    expect(await sync.checkOnOpen(comic)).toBe('none');
    await sync.saveComic(comic);
    expect(await sync.checkOnOpen(comic)).toBe('none');
    drive.otherDeviceWrites('c1', await writeComicFile(comicAt('Space Cats', T3, 'c1'), noAssets), T3);
    expect(await sync.checkOnOpen(comic)).toBe('newer');
  });

  it('forget() clears the folder and records', async () => {
    const { sync, storage } = setup();
    await sync.saveComic(comicAt('Space Cats', T1, 'c1'));
    sync.forget();
    expect(storage.getItem(DRIVE_STATE_KEY)).toBe(null);
  });
});

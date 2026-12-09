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
import { whereLine } from '../../src/save/drive/location.js';
import {
  DRIVE_STATE_KEY,
  UPLOAD_KEY,
  emptyState,
  normalizeState,
  readDriveState,
  writeDriveState,
  clearDriveState,
  withDeviceId,
  withRecord,
} from '../../src/save/drive/syncState.js';
import { createComic } from '../../src/format/comic.js';
import { renameComic } from '../../src/save/projects.js';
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
  let failAfter = Infinity;
  let clock = Date.UTC(2026, 11, 6, 9, 0, 0);
  const meta = (f) => ({ id: f.id, name: f.name, size: f.blob.size, version: f.version, modifiedTime: f.modifiedTime, appProperties: { ...f.appProperties }, trashed: Boolean(f.trashed) });
  const folders = () => [...files.values()].filter((f) => f.folder && !f.trashed);
  const drive = {
    files,
    uploads,
    failNextChunk() { failNext = true; },
    /** Every upload after this many that worked fails, as a broken line would. */
    failAfterUploads(n) { failAfter = n; },
    /** Drive forgets every resumable session, as it does after about a week. */
    killSessions() { sessions.clear(); },
    /** Put a file in Drive's bin; a folder takes its comics with it. */
    trash(id) {
      const f = files.get(id);
      if (!f) return false;
      f.trashed = true;
      if (f.folder) for (const child of files.values()) if (!child.folder) child.trashed = true;
      return true;
    },
    otherDeviceWrites(comicId, blob, updatedAt) {
      const f = [...files.values()].find((x) => x.appProperties.comicId === comicId);
      f.blob = blob;
      f.version += 1;
      f.appProperties = { ...f.appProperties, deviceId: 'other-device', updatedAt };
      f.modifiedTime = new Date((clock += 1000)).toISOString();
    },
    async findFolder() { const [f] = folders(); return f ? f.id : null; },
    async ensureFolder() {
      const [f] = folders();
      if (f) return { id: f.id, name: f.name };
      const id = files.has('folder') ? `folder${next++}` : 'folder';
      files.set(id, { id, name: 'Comic Studio', folder: true, blob: new Blob([]), version: 1, appProperties: { app: 'comic-studio-folder' }, trashed: false });
      return { id, name: 'Comic Studio' };
    },
    async list() {
      return [...files.values()].filter((f) => !f.folder && !f.trashed).map(meta).sort((a, b) => (a.modifiedTime < b.modifiedTime ? 1 : -1));
    },
    async getMeta(id) { const f = files.get(id); return f && !f.trashed ? meta(f) : null; },
    async findByComicId(folderId, comicId) {
      const f = [...files.values()].find((x) => !x.folder && !x.trashed && x.appProperties.comicId === comicId);
      return f ? meta(f) : null;
    },
    async download(id, { onProgress } = {}) {
      const f = files.get(id);
      if (!f || f.trashed) throw new DriveFailure('not-found', { status: 404 });
      if (onProgress) onProgress(f.blob.size, f.blob.size);
      return f.blob;
    },
    async upload(args) {
      uploads.push(args);
      if (uploads.length > failAfter) throw new DriveFailure('server', { status: 503 });
      if (failNext) {
        failNext = false;
        const session = `s${next++}`;
        sessions.set(session, args.fileId || null);
        throw new DriveFailure('server', { session, offset: 0, status: 503 });
      }
      if (args.resume && !sessions.has(args.resume.session)) throw new DriveFailure('not-found', { status: 404 });
      let f = args.fileId ? files.get(args.fileId) : null;
      if (args.fileId && (!f || f.trashed)) throw new DriveFailure('not-found', { status: 404 });
      if (!f) {
        f = { id: `file${next++}`, version: 0, appProperties: {}, trashed: false };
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
    async bin(id) {
      const row = rows.get(id);
      if (!row) return null;
      if (!row.binnedAt) row.binnedAt = '2026-12-06T00:00:00.000Z';
      return row.binnedAt;
    },
    async info(id) {
      const c = rows.get(id);
      return c ? { id: c.id, updatedAt: c.updatedAt, binnedAt: c.binnedAt || null } : null;
    },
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

const noAssets = { get: async () => null, getBytes: async () => null, put: async () => ({}) };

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
  it('this device wrote a NEWER Drive copy: ask, never overwrite', () =>
    expect(decide(local, remote(5, { deviceId: 'dev-a', updatedAt: T3 }), record, 'dev-a')).toBe('ask'));
  it('a base older than Drive asks even when the device id matches (two tabs)', () =>
    expect(decide(local, remote(5, { deviceId: 'dev-a', updatedAt: T3 }), record, 'dev-a', { version: 1, updatedAt: T1 })).toBe('ask'));
  it('a base equal to Drive is an ordinary update', () =>
    expect(decide(local, remote(5, { deviceId: 'dev-a', updatedAt: T1 }), record, 'dev-a', { version: 1, updatedAt: T1 })).toBe('update'));
  it('no record, this device owns a not-newer Drive copy: update (after a disconnect)', () =>
    expect(decide(local, remote(5, { deviceId: 'dev-a', updatedAt: T1 }), null, 'dev-a')).toBe('update'));
  it('no record, this device owns a newer Drive copy: ask', () =>
    expect(decide(local, remote(5, { deviceId: 'dev-a', updatedAt: T3 }), null, 'dev-a')).toBe('ask'));
});

describe('syncState', () => {
  it('reads an empty state when nothing is stored or the data is broken', () => {
    const storage = memoryStorage();
    expect(readDriveState(storage)).toEqual(emptyState());
    storage.setItem(DRIVE_STATE_KEY, '{not json');
    expect(readDriveState(storage)).toEqual({ folderId: '', deviceId: '', records: {} });
  });

  it('keeps only folder, device and records; never a token, email or user name', () => {
    const storage = memoryStorage();
    const state = withRecord(withDeviceId(emptyState(), () => 'dev-a'), 'c1', { fileId: 'f1', version: 3, updatedAt: T1, syncedAt: T2, token: 'x' });
    writeDriveState({ ...state, folderId: 'folder', access_token: 'secret', email: 'a@b.c', name: 'Dad' }, storage);
    const raw = storage.getItem(DRIVE_STATE_KEY);
    expect(raw).not.toMatch(/secret|a@b\.c|Dad|token/);
    expect(JSON.parse(raw)).toEqual({ folderId: 'folder', deviceId: 'dev-a', records: { c1: { fileId: 'f1', version: 3, updatedAt: T1, syncedAt: T2 } } });
    expect(readDriveState(storage)).toEqual(JSON.parse(raw));
  });

  it('keeps the folder\'s own name when it is a string, and drops an empty or other name', () => {
    // The name is what the line calls the folder ("My Drive > Comics by Maya"),
    // so a real one is kept and comes back from storage unchanged.
    expect(normalizeState({ folderId: 'folder', folderName: 'Comics by Maya' }).folderName).toBe('Comics by Maya');
    const storage = memoryStorage();
    writeDriveState({ folderId: 'folder', folderName: 'Comics by Maya', deviceId: 'dev-a', records: {} }, storage);
    expect(readDriveState(storage).folderName).toBe('Comics by Maya');
    // An empty name, and anything that is not a string, is dropped rather than
    // stored: folderPath() has its own fallback for a name it does not have.
    expect(normalizeState({ folderId: 'folder', folderName: '' }))
      .toEqual({ folderId: 'folder', deviceId: '', records: {} });
    expect(normalizeState({ folderId: 'folder', folderName: 42 })).not.toHaveProperty('folderName');
    expect(normalizeState({ folderId: 'folder', folderName: { name: 'Comics by Maya' } })).not.toHaveProperty('folderName');
    expect(normalizeState({ folderId: 'folder', folderName: null })).not.toHaveProperty('folderName');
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

  it('a dead session is cleared, and one fresh upload saves the comic', async () => {
    const { sync, drive, session, storage } = setup();
    const comic = comicAt('Space Cats', T1, 'c1');
    drive.failNextChunk();
    await expect(sync.saveComic(comic)).rejects.toMatchObject({ code: 'server' });
    expect(sync.pending()).toMatchObject({ comicId: 'c1', session: 's1' });
    // Drive forgets the session, as it does after about a week.
    drive.killSessions();
    expect((await sync.saveComic(comic)).status).toBe('saved');
    expect(drive.uploads[1].resume).toEqual({ session: 's1' });
    expect(drive.uploads[2].resume).toBeUndefined();
    expect(sync.pending()).toBe(null);
    expect(session.getItem(UPLOAD_KEY)).toBe(null);
    // The comic is saved, and two more saves are ordinary updates.
    comic.updatedAt = T2;
    expect((await sync.saveComic(comic)).status).toBe('saved');
    comic.updatedAt = T3;
    expect((await sync.saveComic(comic)).status).toBe('saved');
    expect((await drive.list()).length).toBe(1);
    expect(readDriveState(storage).records.c1.updatedAt).toBe(T3);
  });

  it('a trashed folder is replaced by a new one and the comic is saved into it', async () => {
    const { sync, drive, storage } = setup();
    const comic = comicAt('Space Cats', T1, 'c1');
    await sync.saveComic(comic);
    const oldFolder = readDriveState(storage).folderId;
    const oldFile = readDriveState(storage).records.c1.fileId;
    drive.trash(oldFolder);
    comic.updatedAt = T2;
    expect((await sync.saveComic(comic)).status).toBe('saved');
    const state = readDriveState(storage);
    expect(state.folderId).not.toBe(oldFolder);
    expect(state.records.c1.fileId).not.toBe(oldFile);
    expect((await drive.list()).length).toBe(1);
    expect((await drive.list())[0].appProperties.updatedAt).toBe(T2);
  });

  it('a trashed folder is never named on the line: the new folder is named instead', async () => {
    const { sync, drive, storage } = setup();
    const comic = comicAt('Space Cats', T1, 'c1');
    await sync.saveComic(comic);
    const oldFolder = readDriveState(storage).folderId;
    // A grown-up renamed the folder, then binned it with the comics inside.
    drive.files.get(oldFolder).name = 'Maya comics';
    drive.trash(oldFolder);
    comic.updatedAt = T2;
    expect((await sync.saveComic(comic)).status).toBe('saved');
    const state = readDriveState(storage);
    expect(state.folderId).not.toBe(oldFolder);
    expect(state.folderName).not.toBe('Maya comics');
    expect(whereLine('saved', state)).toEqual({
      text: 'Saved to: My Drive > Comic Studio',
      href: `https://drive.google.com/drive/folders/${state.folderId}`,
    });
  });

  it('an existing folder is named as it is in Drive, not as the app calls it', async () => {
    const { sync, drive, storage } = setup();
    // A folder another laptop made, under a name the grown-up chose.
    drive.files.set('maya', {
      id: 'maya',
      name: 'Comics by Maya',
      folder: true,
      blob: new Blob([]),
      version: 1,
      appProperties: { app: 'comic-studio-folder' },
      trashed: false,
    });
    await sync.saveComic(comicAt('Space Cats', T1, 'c1'));
    const state = readDriveState(storage);
    expect(state.folderId).toBe('maya');
    expect(state.folderName).toBe('Comics by Maya');
    expect(whereLine('saved', state).text).toBe('Saved to: My Drive > Comics by Maya');
  });

  it('an edit made during a slow upload is not recorded; the next save sends it', async () => {
    const drive = memoryDrive();
    const storage = memoryStorage();
    let began;
    const started = new Promise((resolve) => { began = resolve; });
    let release;
    const gate = new Promise((resolve) => { release = resolve; });
    const sync = createSync({
      drive,
      store: memoryStore(),
      assets: noAssets,
      writeFile: async (c, a) => { began(); await gate; return writeComicFile(c, a); },
      readFile: readComicFile,
      storage,
      session: memoryStorage(),
      makeId: () => 'dev-a',
      now: () => '2026-12-06T12:00:00.000Z',
    });
    const comic = comicAt('Space Cats', T1, 'c1');
    const saving = sync.saveComic(comic);
    await started;
    // The child keeps drawing while the zip is being made.
    comic.updatedAt = T2;
    comic.title = 'Changed while saving';
    release();
    expect((await saving).status).toBe('saved');
    // The record and the Drive file hold the snapshot, not the live comic.
    expect(readDriveState(storage).records.c1.updatedAt).toBe(T1);
    const [file] = await drive.list();
    expect(file.appProperties.updatedAt).toBe(T1);
    expect(file.name).toBe('Space Cats.comic');
    // The next save sends the new edit.
    expect((await sync.saveComic(comic)).status).toBe('saved');
    expect((await drive.list())[0].appProperties.updatedAt).toBe(T2);
  });

  it('a stale tab never overwrites a newer Drive save by another tab', async () => {
    const drive = memoryDrive();
    const storage = memoryStorage();
    const one = setup('dev-a', drive, storage);
    const two = setup('dev-a', drive, storage);
    await one.sync.saveComic(comicAt('Space Cats', T1, 'c1'));
    // Tab two loaded the same edit, so its own base is T1.
    expect((await two.sync.saveComic(comicAt('Space Cats', T1, 'c1'))).status).toBe('same');
    // Tab one saves a newer edit.
    expect((await one.sync.saveComic(comicAt('Space Cats', T2, 'c1'))).status).toBe('saved');
    // Tab two still holds the old comic. Its save must ask, not overwrite.
    const result = await two.sync.saveComic(comicAt('Space Cats', T1, 'c1'));
    expect(result.status).toBe('ask');
    expect((await drive.list())[0].appProperties.updatedAt).toBe(T2);
  });

  it('a resumed session is only reused when the zip size still matches', async () => {
    const { sync, drive } = setup();
    const comic = comicAt('Space Cats', T1, 'c1');
    drive.failNextChunk();
    await expect(sync.saveComic(comic)).rejects.toMatchObject({ code: 'server' });
    expect(sync.pending()).toMatchObject({ comicId: 'c1', updatedAt: T1, size: expect.any(Number) });
    // The comic zips to a different size but still claims the same edit.
    comic.title = 'A much longer title for the very same edit';
    expect((await sync.saveComic(comic)).status).toBe('saved');
    expect(drive.uploads[1].resume).toBeUndefined();
    expect(sync.pending()).toBe(null);
  });
});

describe('the .comic zip is deterministic', () => {
  it('the same comic zipped twice gives identical bytes (mtime from updatedAt)', async () => {
    const comic = comicAt('Space Cats', T1, 'c1');
    const first = await writeComicFile(comic, noAssets);
    // Without a fixed mtime, fflate stamps the current time (2-second steps).
    await new Promise((resolve) => setTimeout(resolve, 2100));
    const second = await writeComicFile(comic, noAssets);
    const [a, b] = await Promise.all([first.arrayBuffer(), second.arrayBuffer()]);
    expect(new Uint8Array(a)).toEqual(new Uint8Array(b));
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

  it('☁️ Use the Drive one makes no "(this laptop)" copy when nothing was unsynced', async () => {
    const { sync, store } = setup();
    const comic = comicAt('Space Cats', T1, 'c1');
    await store.save(comic);
    await sync.saveComic(comic); // the record matches T1: nothing extra to keep
    const result = await sync.resolve(comic, 'use-drive');
    expect(result.open.id).toBe('c1');
    expect(store.rows.size).toBe(1);
  });

  it('☁️ Use the Drive one opens a file that claims another comic as a copy, with no record', async () => {
    const { sync, drive, store, storage, comic } = await conflict();
    // The blob now holds a comic that is not the one the file says it holds.
    const file = [...drive.files.values()].find((f) => f.appProperties.comicId === 'c1');
    file.blob = await writeComicFile(comicAt('Not mine', T3, 'intruder'), noAssets);

    const result = await sync.resolve(comic, 'use-drive');
    expect(result.open.id).not.toBe('c1');
    expect(result.open.id).not.toBe('intruder');
    expect(result.open.title).toBe('Not mine (from Drive)');
    // Nothing is linked to that Drive file, and the comic here is as it was.
    expect(readDriveState(storage).records[result.open.id]).toBeUndefined();
    expect(readDriveState(storage).records.intruder).toBeUndefined();
    expect(store.rows.get('c1').updatedAt).toBe(T2);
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

  it('📚 Keep both: the copy is recorded even if the second upload fails', async () => {
    const { sync, drive, store, comic, storage } = await conflict();
    drive.failAfterUploads(2); // the copy goes up; this laptop's upload fails
    await expect(sync.resolve(comic, 'keep-both')).rejects.toMatchObject({ code: 'server' });
    const copy = [...store.rows.values()].find((c) => c.id !== 'c1');
    expect(copy.title).toBe('Space Cats (from Drive)');
    expect(readDriveState(storage).records[copy.id]).toMatchObject({ fileId: expect.any(String) });
    expect((await drive.list()).length).toBe(2);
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

  it('says a binned comic is in the bin, not on this laptop', async () => {
    const { sync, store } = setup();
    await sync.saveComic(comicAt('Older', T1, 'ca'));
    await sync.saveComic(comicAt('Newer', T2, 'cb'));
    await store.save(comicAt('Older', T1, 'ca'));
    await store.save(comicAt('Newer', T2, 'cb'));
    // The child throws the older one away: it is still here, but it is not in
    // My comics any more, so "on this laptop too" would be a lie.
    await store.bin('ca');

    const list = await sync.listRemote();
    expect(list.map((e) => [e.comicId, e.onThisLaptop, e.binned])).toEqual([
      ['cb', true, false],
      ['ca', false, true],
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

  it('a newer Drive copy never overwrites an edit that was not sent', async () => {
    const drive = memoryDrive();
    const one = setup('dev-a', drive);
    const comic = comicAt('Space Cats', T1, 'c1');
    await one.store.save(comic);
    await one.sync.saveComic(comic); // the record says T1
    comic.updatedAt = T2;
    await one.store.save(comic); // edited here, never sent to Drive
    drive.otherDeviceWrites('c1', await writeComicFile(comicAt('Space Cats', T3, 'c1'), noAssets), T3);
    const [entry] = await one.sync.listRemote();
    const { comic: opened, copied } = await one.sync.openRemote(entry.fileId);
    expect(copied).toBe(false);
    expect(opened.updatedAt).toBe(T3);
    expect(one.store.rows.get('c1').updatedAt).toBe(T3);
    const kept = [...one.store.rows.values()].find((c) => c.id !== 'c1');
    expect(kept.title).toBe('Space Cats (this laptop)');
    expect(kept.updatedAt).toBe(T2);
  });

  it('the same is true when this laptop has no sync record yet', async () => {
    const drive = memoryDrive();
    const one = setup('dev-a', drive);
    await one.sync.saveComic(comicAt('Space Cats', T1, 'c1'));
    const two = setup('dev-b', drive);
    await two.store.save(comicAt('Space Cats', T2, 'c1'));
    drive.otherDeviceWrites('c1', await writeComicFile(comicAt('Space Cats', T3, 'c1'), noAssets), T3);
    const [entry] = await two.sync.listRemote();
    const { comic: opened } = await two.sync.openRemote(entry.fileId);
    expect(opened.updatedAt).toBe(T3);
    expect(two.store.rows.size).toBe(2);
    const kept = [...two.store.rows.values()].find((c) => c.id !== 'c1');
    expect(kept.title).toBe('Space Cats (this laptop)');
    expect(kept.updatedAt).toBe(T2);
  });

  it('opening a Drive copy over an identical local copy makes no extra copy', async () => {
    const drive = memoryDrive();
    const one = setup('dev-a', drive);
    await one.sync.saveComic(comicAt('Space Cats', T1, 'c1'));
    const two = setup('dev-b', drive);
    await two.store.save(comicAt('Space Cats', T1, 'c1')); // same edit, no record here
    const [entry] = await two.sync.listRemote();
    const { copied } = await two.sync.openRemote(entry.fileId);
    expect(copied).toBe(false);
    expect(two.store.rows.size).toBe(1);
  });

  it('a Drive file that does not claim the comic inside it opens as a copy, and the comic here is untouched', async () => {
    const drive = memoryDrive();
    const one = setup('dev-a', drive);
    await one.sync.saveComic(comicAt('Space Cats', T1, 'c1'));
    const two = setup('dev-b', drive);
    await two.store.save(comicAt('Space Cats', T2, 'c1')); // work here, not sent
    const [entry] = await two.sync.listRemote();
    // Someone drops another comic into this laptop's Drive file, leaving the
    // file's own appProperties naming "c1": the contents say otherwise.
    drive.files.get(entry.fileId).blob = await writeComicFile(comicAt('Not mine', T3, 'intruder'), noAssets);

    const { comic, copied } = await two.sync.openRemote(entry.fileId);
    expect(copied).toBe(true);
    expect(comic.id).not.toBe('c1');
    expect(comic.title).toBe('Not mine (copy)');
    // The comic saved here is exactly as it was, and nothing was relinked to
    // that Drive file.
    expect(two.store.rows.get('c1').updatedAt).toBe(T2);
    expect(two.store.rows.size).toBe(2);
    expect(readDriveState(two.storage).records[comic.id]).toBeUndefined();
  });

  it('a Drive file with no comicId at all opens as a copy', async () => {
    const drive = memoryDrive();
    const one = setup('dev-a', drive);
    await one.sync.saveComic(comicAt('Space Cats', T1, 'c1'));
    const two = setup('dev-b', drive);
    await two.store.save(comicAt('Space Cats', T2, 'c1'));
    const file = [...drive.files.values()].find((f) => !f.folder);
    delete file.appProperties.comicId;

    const { comic, copied } = await two.sync.openRemote(file.id);
    expect(copied).toBe(true);
    expect(comic.id).not.toBe('c1');
    expect(two.store.rows.get('c1').updatedAt).toBe(T2);
    expect(readDriveState(two.storage).records[comic.id]).toBeUndefined();
  });

  it('a planted record pointing at another comic\'s Drive file never overwrites it', async () => {
    const { sync, drive, store, storage } = setup();
    await sync.saveComic(comicAt('Space Cats', T1, 'c1'));
    await sync.saveComic(comicAt('Moon Dogs', T1, 'c2'));
    const theirs = [...drive.files.values()].find((f) => f.appProperties.comicId === 'c2');
    const theirBytes = await theirs.blob.text();
    // Someone plants a record in this laptop's storage: "c1 lives in c2's file".
    writeDriveState(
      withRecord(readDriveState(storage), 'c1', { fileId: theirs.id, version: theirs.version, updatedAt: T1, syncedAt: T1 }),
      storage,
    );

    const mine = comicAt('Space Cats', T2, 'c1');
    await store.save(mine);
    const result = await sync.saveComic(mine);
    expect(result.status).toBe('saved');
    // A new file of its own, never c2's: that comic's Drive copy is untouched.
    expect(result.meta.id).not.toBe(theirs.id);
    expect(theirs.appProperties.comicId).toBe('c2');
    expect(await theirs.blob.text()).toBe(theirBytes);
    expect(readDriveState(storage).records.c1.fileId).toBe(result.meta.id);
  });

  it('a planted record for a file that has gone still saves to a new file', async () => {
    const { sync, drive, storage } = setup();
    await sync.saveComic(comicAt('Space Cats', T1, 'c1'));
    const [file] = [...drive.files.values()].filter((f) => !f.folder);
    drive.trash(file.id);
    const mine = comicAt('Space Cats', T2, 'c1');
    const result = await sync.saveComic(mine);
    expect(result.status).toBe('saved');
    expect(result.meta.id).not.toBe(file.id);
    expect(readDriveState(storage).records.c1.fileId).toBe(result.meta.id);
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

  it('forget() clears the folder and records but keeps the device id', async () => {
    const { sync, storage } = setup();
    await sync.saveComic(comicAt('Space Cats', T1, 'c1'));
    const deviceId = readDriveState(storage).deviceId;
    sync.forget();
    const state = readDriveState(storage);
    expect(state.deviceId).toBe(deviceId);
    expect(state.folderId).toBe('');
    expect(state.records).toEqual({});
  });
});

describe('a renamed comic on Drive', () => {
  it('goes up under its new name through the ordinary save, over its own file', async () => {
    const { sync, drive, store } = setup();
    const comic = comicAt('Space Cats', T1);
    await store.save(comic);
    await sync.saveComic(comic);
    const [file] = [...drive.files.values()].filter((f) => !f.folder);
    expect(file.name).toBe('Space Cats.comic');

    const name = await renameComic(store, comic, 'Moon Cats');
    expect(name).toBe('Moon Cats');

    // No Drive rename call: the next save uploads the comic and names the file
    // from its title.
    expect(await sync.saveComic(comic)).toMatchObject({ status: 'saved' });
    const files = [...drive.files.values()].filter((f) => !f.folder);
    expect(files).toHaveLength(1);
    expect(files[0].id).toBe(file.id);
    expect(files[0].name).toBe('Moon Cats.comic');
    expect((await store.load(comic.id)).title).toBe('Moon Cats');
  });
});
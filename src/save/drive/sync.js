/**
 * The sync rules between this browser and Google Drive (DRIVE-SYNC-PLAN
 * sections 2 and 4, piece C).
 *
 * This module never talks to the network itself: it is given a `drive` object
 * with the interface of `api.js` (piece A), so the rules can be tested with an
 * in-memory Drive. Errors are recognised by their `code` property, never by
 * their class.
 *
 * Nothing here deletes a file, in the browser or in Drive: a conflict answer
 * can only make a copy or overwrite the app's own file, so no comic is lost.
 */
import { newId } from '../../format/comic.js';
import { readComicFile, writeComicFile } from '../comicFile.js';
import { prepareImport } from '../projects.js';
import {
  UPLOAD_KEY,
  clearDriveState,
  readDriveState,
  withDeviceId,
  withRecord,
  writeDriveState,
} from './syncState.js';

/** Characters Drive does not allow in a file name. */
const BAD_NAME_CHARS = /[/\\:*?"<>|]+/g;
const MAX_NAME_CHARS = 100;
const MAX_TITLE_CHARS = 120;

/**
 * @typedef {import('./syncState.js').SyncRecord} SyncRecord
 * @typedef {import('./syncState.js').DriveState} DriveState
 * @typedef {{ id: string, name?: string, size?: number, version: number, modifiedTime?: string, appProperties?: Record<string, string> }} RemoteMeta
 */

/**
 * What to do with a comic, from what is here, what is on Drive and what was
 * last synced on this device. The order matters (section 4 table):
 * the newest edit always wins, and anything that could overwrite someone
 * else's work becomes a question.
 * @param {{ id: string, updatedAt: string }} local
 * @param {RemoteMeta | null} remote
 * @param {SyncRecord | null} record
 * @param {string} deviceId
 * @returns {'create' | 'update' | 'ask' | 'same'}
 */
export function decide(local, remote, record, deviceId) {
  if (!remote) return 'create';
  const props = remote.appProperties || {};
  // Drive holds exactly this edit already (for example after a failed save).
  if (props.updatedAt === local.updatedAt) return 'same';
  if (!record) return 'ask';
  if (remote.version === record.version) return 'update';
  // The record lost a race, but the file on Drive is still this device's own.
  if (props.deviceId === deviceId) return 'update';
  return 'ask';
}

/**
 * The name of the Drive file for a comic: the title made safe for Drive.
 * @param {{ title?: string }} comic
 * @returns {string}
 */
export function driveFileName(comic) {
  const title = String((comic && comic.title) || '')
    .replace(BAD_NAME_CHARS, ' ')
    .slice(0, MAX_NAME_CHARS)
    .trim();
  return `${title || 'My comic'}.comic`;
}

/**
 * @param {object} comic
 * @param {string} deviceId
 * @returns {Record<string, string>} the appProperties written on every upload
 */
function appPropertiesFor(comic, deviceId) {
  return {
    app: 'comic-studio',
    comicId: comic.id,
    updatedAt: comic.updatedAt,
    deviceId,
  };
}

/**
 * A Drive error that means the stored resumable session can never continue:
 * Drive forgot it, or the file it was for is gone. One fresh upload fixes it.
 * @param {any} error
 * @returns {boolean}
 */
function deadSession(error) {
  if (!error) return false;
  if (error.code === 'not-found') return true;
  const status = Number(error.status);
  return status >= 400 && status < 500 && status !== 401 && status !== 408 && status !== 429;
}

/**
 * A copy of a comic under a new id, for when two versions must both be kept.
 * @param {object} comic
 * @param {string} suffix the words added to the title, such as " (this laptop)"
 * @returns {object}
 */
function copyOf(comic, suffix) {
  return {
    ...comic,
    id: newId('comic'),
    title: `${comic.title}${suffix}`.slice(0, MAX_TITLE_CHARS),
  };
}

/**
 * The sync rules, wired to a Drive, a ComicStore and an asset store.
 *
 * @param {object} options
 * @param {object} options.drive the Drive interface of section 7 (api.js or a fake)
 * @param {object} options.store ComicStore (save, info, load, list)
 * @param {object} options.assets the asset store writeComicFile needs
 * @param {(comic: object, assets: object) => Promise<Blob>} [options.writeFile]
 * @param {(blob: Blob, assets: object) => Promise<object>} [options.readFile]
 * @param {Storage} [options.storage]
 * @param {Storage} [options.session]
 * @param {() => string} [options.makeId]
 * @param {() => string} [options.now]
 */
export function createSync({
  drive,
  store,
  assets,
  writeFile = writeComicFile,
  readFile = readComicFile,
  storage = globalThis.localStorage,
  session = globalThis.sessionStorage,
  makeId = () => crypto.randomUUID(),
  now = () => new Date().toISOString(),
} = {}) {
  /** @type {{ comicId: string, updatedAt: string, session: string, fileId: string } | null} */
  let pending = readPending();

  /**
   * A half-finished upload survives a reload through sessionStorage, so the
   * next save can ask Drive to carry on instead of sending everything again.
   * @returns {{ comicId: string, updatedAt: string, session: string, fileId: string } | null}
   */
  function readPending() {
    try {
      const raw = session ? session.getItem(UPLOAD_KEY) : null;
      if (!raw) return null;
      const saved = JSON.parse(raw);
      if (!saved || typeof saved.comicId !== 'string' || typeof saved.updatedAt !== 'string' || typeof saved.session !== 'string') {
        return null;
      }
      return {
        comicId: saved.comicId,
        updatedAt: saved.updatedAt,
        session: saved.session,
        fileId: typeof saved.fileId === 'string' ? saved.fileId : '',
      };
    } catch {
      return null;
    }
  }

  /** @param {{ comicId: string, updatedAt: string, session: string, fileId: string }} upload */
  function setPending(upload) {
    pending = upload;
    try {
      if (session) session.setItem(UPLOAD_KEY, JSON.stringify(upload));
    } catch {
      // The in-memory copy is enough to resume without a reload.
    }
  }

  function clearPending() {
    pending = null;
    try {
      if (session) session.removeItem(UPLOAD_KEY);
    } catch {
      // Nothing else to clear.
    }
  }

  /**
   * The resume token for this save, if the last upload of the same comic
   * stopped on the same edit. A newer edit starts a fresh upload instead.
   * @param {object} comic
   * @returns {{ session: string } | undefined}
   */
  function takeResume(comic) {
    if (!pending || pending.comicId !== comic.id) return undefined;
    if (pending.updatedAt !== comic.updatedAt) {
      clearPending();
      return undefined;
    }
    return { session: pending.session };
  }

  /**
   * Read the state and make sure it has this device's id and a folder that is
   * still in Drive. A grown-up who trashed "Comic Studio" gets a new folder.
   * @returns {Promise<DriveState>}
   */
  async function readyState() {
    let state = readDriveState(storage);
    if (!state.deviceId) state = withDeviceId(state, makeId);
    if (state.folderId) {
      const folder = await drive.getMeta(state.folderId);
      if (!folder || folder.trashed) state = { ...state, folderId: '' };
    }
    if (!state.folderId) state = { ...state, folderId: String(await drive.ensureFolder()) };
    writeDriveState(state, storage);
    return state;
  }

  /**
   * The Drive file for a comic: the one this device recorded, else one with
   * the same comic id in the folder (another laptop made it).
   * @param {DriveState} state
   * @param {string} comicId
   * @returns {Promise<RemoteMeta | null>}
   */
  async function findRemote(state, comicId) {
    const record = state.records[comicId];
    if (record) {
      const meta = await drive.getMeta(record.fileId);
      if (meta) return meta;
    }
    if (!state.folderId) return null;
    return (await drive.findByComicId(state.folderId, comicId)) || null;
  }

  /**
   * @param {RemoteMeta} meta
   * @param {string} updatedAt
   * @returns {SyncRecord}
   */
  function recordFor(meta, updatedAt) {
    return { fileId: meta.id, version: meta.version, updatedAt, syncedAt: now() };
  }

  /**
   * Upload a comic, keeping a resumable session across failures. A session
   * that Drive has forgotten is dropped, and one fresh upload carries on.
   * @param {object} comic
   * @param {DriveState} state
   * @param {string | undefined} fileId
   * @param {{ onProgress?: (done: number, total: number) => void }} [options]
   * @returns {Promise<RemoteMeta>}
   */
  async function uploadComic(comic, state, fileId, { onProgress } = {}) {
    const blob = await writeFile(comic, assets);
    const send = (resume) =>
      drive.upload({
        fileId,
        folderId: state.folderId,
        name: driveFileName(comic),
        blob,
        appProperties: appPropertiesFor(comic, state.deviceId),
        onProgress,
        resume,
      });
    // Any Drive error may carry the session to continue from.
    const keep = (error) => {
      if (error && typeof error.session === 'string') {
        setPending({
          comicId: comic.id,
          updatedAt: comic.updatedAt,
          session: error.session,
          fileId: fileId || '',
        });
      }
      throw error;
    };
    const resume = takeResume(comic);
    try {
      return await send(resume);
    } catch (error) {
      if (resume && deadSession(error)) {
        clearPending();
        try {
          return await send(undefined);
        } catch (second) {
          return keep(second);
        }
      }
      return keep(error);
    }
  }

  /**
   * Save the open comic to Drive.
   * @param {object} comic
   * @param {{ onProgress?: (done: number, total: number) => void }} [options]
   * @returns {Promise<{ status: 'saved' | 'same' | 'ask', meta?: RemoteMeta, remote?: RemoteMeta | null }>}
   */
  async function saveComic(comic, { onProgress } = {}) {
    let state = await readyState();
    const remote = await findRemote(state, comic.id);
    const record = state.records[comic.id] || null;

    switch (decide(comic, remote, record, state.deviceId)) {
      case 'ask':
        return { status: 'ask', remote };
      case 'same': {
        // Drive already holds this edit: only the version number is out of date.
        const refreshed = record
          ? { ...record, version: remote.version, updatedAt: comic.updatedAt }
          : recordFor(remote, comic.updatedAt);
        writeDriveState(withRecord(state, comic.id, refreshed), storage);
        return { status: 'same', meta: remote };
      }
      case 'update': {
        const meta = await uploadComic(comic, state, remote.id, { onProgress });
        clearPending();
        writeDriveState(withRecord(state, comic.id, recordFor(meta, comic.updatedAt)), storage);
        return { status: 'saved', meta };
      }
      default: {
        const meta = await uploadComic(comic, state, undefined, { onProgress });
        clearPending();
        writeDriveState(withRecord(state, comic.id, recordFor(meta, comic.updatedAt)), storage);
        return { status: 'saved', meta };
      }
    }
  }

  /**
   * After a conflict question, do what the grown-up chose. Every answer keeps
   * both comics somewhere; nothing is deleted.
   * @param {object} comic the local comic
   * @param {'keep-local' | 'use-drive' | 'keep-both'} choice
   * @param {{ onProgress?: (done: number, total: number) => void }} [options]
   * @returns {Promise<{ open: object | null }>}
   */
  async function resolve(comic, choice, { onProgress } = {}) {
    let state = await readyState();
    const remote = await findRemote(state, comic.id);
    if (!remote && choice !== 'keep-local') {
      throw new Error('There is no copy of this comic on Drive any more.');
    }

    if (choice === 'keep-local') {
      // This laptop's comic wins: upload it over the app's own Drive file.
      const meta = await uploadComic(comic, state, remote ? remote.id : undefined, { onProgress });
      clearPending();
      writeDriveState(withRecord(state, comic.id, recordFor(meta, comic.updatedAt)), storage);
      return { open: null };
    }

    if (choice === 'use-drive') {
      // Keep this laptop's work as a copy BEFORE anything is overwritten.
      const localCopy = copyOf(comic, ' (this laptop)');
      await store.save(localCopy);
      const blob = await drive.download(remote.id, { onProgress });
      const fromDrive = await readFile(blob, assets);
      await store.save(fromDrive);
      state = withRecord(state, fromDrive.id, recordFor(remote, fromDrive.updatedAt));
      writeDriveState(state, storage);
      return { open: fromDrive };
    }

    // 'keep-both': the Drive comic becomes a copy (a second Drive file), and
    // this laptop's comic takes the original file back.
    const blob = await drive.download(remote.id, { onProgress });
    const fromDrive = await readFile(blob, assets);
    const driveCopy = copyOf(fromDrive, ' (from Drive)');
    await store.save(driveCopy);
    const copyMeta = await uploadComic(driveCopy, state, undefined);
    state = withRecord(state, driveCopy.id, recordFor(copyMeta, driveCopy.updatedAt));
    // Write now: if the second upload fails, the copy's record is still kept.
    writeDriveState(state, storage);
    const meta = await uploadComic(comic, state, remote.id, { onProgress });
    state = withRecord(state, comic.id, recordFor(meta, comic.updatedAt));
    writeDriveState(state, storage);
    return { open: null };
  }

  /**
   * The comics in the app's Drive folder, newest first (the order Drive
   * lists them in), with a mark for the ones this laptop already has.
   * @returns {Promise<{ fileId: string, comicId: string, title: string, modifiedTime: string, size: number, onThisLaptop: boolean }[]>}
   */
  async function listRemote() {
    const state = await readyState();
    const files = await drive.list(state.folderId);
    const out = [];
    for (const file of files) {
      const comicId = (file.appProperties && file.appProperties.comicId) || '';
      if (!comicId) continue;
      out.push({
        fileId: file.id,
        comicId,
        title: String(file.name || '').replace(/\.comic$/i, ''),
        modifiedTime: file.modifiedTime || '',
        size: typeof file.size === 'number' ? file.size : 0,
        onThisLaptop: !!(await store.info(comicId)),
      });
    }
    return out;
  }

  /**
   * Open a Drive comic here. Work this laptop has that was never sent to Drive
   * is kept as a "(this laptop)" copy first, like "Use the Drive one", and a
   * newer local edit opens as a copy instead (prepareImport), so nothing is
   * overwritten.
   * @param {string} fileId
   * @param {{ onProgress?: (done: number, total: number) => void }} [options]
   * @returns {Promise<{ comic: object, copied: boolean }>}
   */
  async function openRemote(fileId, { onProgress } = {}) {
    let state = await readyState();
    const blob = await drive.download(fileId, { onProgress });
    const downloaded = await readFile(blob, assets);
    const here = await store.info(downloaded.id);
    const record = state.records[downloaded.id] || null;
    // The Drive copy is about to take this comic's id. If this laptop has an
    // edit that never reached Drive, save it as its own comic first.
    const localIsNewer = here && here.updatedAt > downloaded.updatedAt;
    if (here && !localIsNewer && (!record || here.updatedAt !== record.updatedAt)) {
      const local = await store.load(downloaded.id);
      if (local) await store.save(copyOf(local, ' (this laptop)'));
    }
    const imported = await prepareImport(downloaded, store);
    await store.save(imported.comic);
    if (!imported.copied) {
      // Only the original id belongs to that Drive file; a copy is not synced
      // until it is saved to Drive itself.
      const meta = await drive.getMeta(fileId);
      if (meta) {
        state = withRecord(state, imported.comic.id, recordFor(meta, imported.comic.updatedAt));
        writeDriveState(state, storage);
      }
    }
    return { comic: imported.comic, copied: imported.copied };
  }

  /**
   * Is there a later edit of this comic on Drive? One cheap metadata call;
   * never uploads and never downloads the file.
   * @param {{ id: string, updatedAt: string }} comic
   * @returns {Promise<'newer' | 'none'>}
   */
  async function checkOnOpen(comic) {
    const state = readDriveState(storage);
    const record = state.records[comic.id];
    if (!state.folderId || !record) return 'none';
    let meta;
    try {
      meta = await drive.getMeta(record.fileId);
    } catch {
      // Offline or a lapsed token: stay quiet rather than show a surprise.
      return 'none';
    }
    if (!meta) return 'none';
    const updatedAt = (meta.appProperties && meta.appProperties.updatedAt) || '';
    return meta.version !== record.version && updatedAt > comic.updatedAt ? 'newer' : 'none';
  }

  /** The half-finished upload, if any. @returns {{ comicId: string, updatedAt: string, session: string, fileId: string } | null} */
  function pendingUpload() {
    return pending ? { ...pending } : null;
  }

  /** Forget the folder, device and records. Comics are untouched. */
  function forget() {
    clearDriveState(storage, session);
    pending = null;
  }

  return {
    saveComic,
    resolve,
    listRemote,
    openRemote,
    checkOnOpen,
    forget,
    pending: pendingUpload,
  };
}

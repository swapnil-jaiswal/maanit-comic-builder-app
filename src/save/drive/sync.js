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
import { FOLDER_NAME } from './api.js';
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
 *
 * `base` is what this tab itself last saw on Drive for the comic (kept in
 * memory, never in storage). A shared sync record can be newer than the one
 * this tab remembers, because a second tab on the same laptop wrote it, so a
 * matching `deviceId` alone proves nothing: if Drive's `updatedAt` is later
 * than the `base`, the answer is always `ask`.
 * @param {{ id: string, updatedAt: string }} local
 * @param {RemoteMeta | null} remote
 * @param {SyncRecord | null} record
 * @param {string} deviceId
 * @param {{ version: number, updatedAt: string } | null} [base]
 * @returns {'create' | 'update' | 'ask' | 'same'}
 */
export function decide(local, remote, record, deviceId, base = null) {
  if (!remote) return 'create';
  const props = remote.appProperties || {};
  // Drive holds exactly this edit already (for example after a failed save).
  if (props.updatedAt === local.updatedAt) return 'same';
  if (!record) {
    // A record was forgotten (a disconnect keeps the device id). The Drive file
    // is still this device's own, so update it when it is not newer.
    if (props.deviceId === deviceId && (!props.updatedAt || props.updatedAt <= local.updatedAt)) return 'update';
    return 'ask';
  }
  // A later Drive save than the one this tab last saw is never overwritten
  // without asking, even when the device id matches (two tabs, one laptop).
  if (base && props.updatedAt && props.updatedAt > base.updatedAt) return 'ask';
  const seen = base || record;
  if (remote.version === seen.version) return 'update';
  // The record lost a race, but the file on Drive is still this device's own
  // and not newer than this edit.
  if (props.deviceId === deviceId && (!props.updatedAt || props.updatedAt <= local.updatedAt)) return 'update';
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
 * A deep copy of the comic's JSON, taken before any await so an edit made while
 * a save is in flight cannot change what the zip, the app properties, the
 * resumable session or the sync record describe.
 * @param {object} comic
 * @returns {object}
 */
function snapshotOf(comic) {
  return JSON.parse(JSON.stringify(comic));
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
  /** @type {{ comicId: string, updatedAt: string, session: string, fileId: string, size: number } | null} */
  let pending = readPending();
  /**
   * What this tab last saw on Drive for each open comic, in memory only:
   * `{ version, updatedAt }`. A second tab shares localStorage but not this map,
   * so a newer Drive copy written by the other tab is never silently replaced.
   * @type {Map<string, { version: number, updatedAt: string }>}
   */
  const bases = new Map();

  /**
   * Remember that, as far as this tab knows, Drive now holds `version` for the
   * comic at `updatedAt`. Used by `decide()` to catch a stale tab.
   * @param {string} comicId
   * @param {number} version
   * @param {string} updatedAt
   */
  function rememberBase(comicId, version, updatedAt) {
    bases.set(comicId, { version: Number(version), updatedAt: String(updatedAt) });
  }

  /**
   * A half-finished upload survives a reload through sessionStorage, so the
   * next save can ask Drive to carry on instead of sending everything again.
   * The blob size is stored too: a resumed session is only safe when the comic
   * zips to exactly the same number of bytes.
   * @returns {{ comicId: string, updatedAt: string, session: string, fileId: string, size: number } | null}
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
        size: typeof saved.size === 'number' && Number.isFinite(saved.size) ? saved.size : -1,
      };
    } catch {
      return null;
    }
  }

  /** @param {{ comicId: string, updatedAt: string, session: string, fileId: string, size: number }} upload */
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
   * stopped on the same edit and the new zip is the same size. A newer edit (or
   * any other size, which a changed comic can produce) starts a fresh upload.
   * @param {object} comic
   * @param {number} size the size of the zip that is about to be sent
   * @returns {{ session: string } | undefined}
   */
  function takeResume(comic, size) {
    if (!pending || pending.comicId !== comic.id) return undefined;
    if (pending.updatedAt !== comic.updatedAt || pending.size !== size) {
      clearPending();
      return undefined;
    }
    return { session: pending.session };
  }

  /**
   * Store one comic's sync record. The state is read again right before the
   * write so another tab's records (written since this save began) are kept.
   * @param {string} comicId
   * @param {SyncRecord} record
   */
  function writeRecord(comicId, record) {
    writeDriveState(withRecord(readDriveState(storage), comicId, record), storage);
  }

  /**
   * Read the state and make sure it has this device's id and a folder that is
   * still in Drive. A grown-up who trashed "Comic Studio" gets a new folder.
   * The folder's own name is kept too, so the block can say where the comics
   * are without asking Google a second time.
   * @returns {Promise<DriveState>}
   */
  async function readyState() {
    let state = readDriveState(storage);
    if (!state.deviceId) state = withDeviceId(state, makeId);
    let folderName = state.folderName || '';
    if (state.folderId) {
      const folder = await drive.getMeta(state.folderId);
      // A binned or vanished folder loses its name too: the line must never
      // name a folder that is in the bin.
      if (!folder || folder.trashed) state = { ...state, folderId: '', folderName: '' };
      else folderName = String(folder.name || folderName);
    }
    if (!state.folderId) {
      // ensureFolder makes the app's own folder in the Drive root, or hands back
      // the one that is already there together with the name Drive holds for
      // it, so a renamed folder is named as it is, with no second request.
      const folder = await drive.ensureFolder();
      state = { ...state, folderId: String(folder.id) };
      folderName = String(folder.name || FOLDER_NAME);
    }
    // Re-read so records another tab wrote while we waited for Drive are kept.
    const latest = readDriveState(storage);
    const merged = { ...latest, folderId: state.folderId, folderName, deviceId: state.deviceId || latest.deviceId };
    writeDriveState(merged, storage);
    return merged;
  }

  /**
   * Does this Drive file say it holds that comic? Every upload here writes
   * `appProperties.comicId`, so a file that names another comic (or none) is
   * not ours to overwrite, whatever a stored record claims.
   * @param {RemoteMeta | null | undefined} meta
   * @param {string} comicId
   * @returns {boolean}
   */
  function claimsComic(meta, comicId) {
    return Boolean(meta) && String((meta.appProperties && meta.appProperties.comicId) || '') === String(comicId);
  }

  /**
   * The Drive file for a comic: the one this device recorded, else one with
   * the same comic id in the folder (another laptop made it).
   *
   * A record in storage is only a hint (finding 1): someone who plants one can
   * point it at another comic's Drive file, and saving would overwrite that
   * comic's copy. So the recorded file is used only when it says it holds this
   * comic; otherwise the folder is searched for the file that does.
   * @param {DriveState} state
   * @param {string} comicId
   * @returns {Promise<RemoteMeta | null>}
   */
  async function findRemote(state, comicId) {
    const record = state.records[comicId];
    if (record && record.fileId) {
      const meta = await drive.getMeta(record.fileId);
      if (claimsComic(meta, comicId)) return meta;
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
          size: blob.size,
        });
      }
      throw error;
    };
    const resume = takeResume(comic, blob.size);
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
   * Download a Drive comic and unpack it. The up-to-60 MB Blob lives only for
   * this call, so it is released as soon as readFile() returns.
   * @param {string} fileId
   * @param {((done: number, total: number) => void) | undefined} onProgress
   * @returns {Promise<object>}
   */
  async function readRemote(fileId, onProgress) {
    const blob = await drive.download(fileId, { onProgress });
    return readFile(blob, assets);
  }

  /**
   * Save the open comic to Drive.
   * @param {object} comic
   * @param {{ onProgress?: (done: number, total: number) => void }} [options]
   * @returns {Promise<{ status: 'saved' | 'same' | 'ask', meta?: RemoteMeta, remote?: RemoteMeta | null }>}
   */
  async function saveComic(comic, { onProgress } = {}) {
    // Snapshot before any await: an edit made while this save runs must not
    // leak into the zip, the app properties, the session or the record.
    const snap = snapshotOf(comic);
    const state = await readyState();
    const remote = await findRemote(state, snap.id);
    const record = state.records[snap.id] || null;
    const base = bases.get(snap.id) || null;

    switch (decide(snap, remote, record, state.deviceId, base)) {
      case 'ask':
        return { status: 'ask', remote };
      case 'same': {
        // Drive already holds this edit: only the version number is out of date.
        const refreshed = record
          ? { ...record, version: remote.version, updatedAt: snap.updatedAt }
          : recordFor(remote, snap.updatedAt);
        writeRecord(snap.id, refreshed);
        rememberBase(snap.id, remote.version, snap.updatedAt);
        return { status: 'same', meta: remote };
      }
      case 'update': {
        const meta = await uploadComic(snap, state, remote.id, { onProgress });
        clearPending();
        writeRecord(snap.id, recordFor(meta, snap.updatedAt));
        rememberBase(snap.id, meta.version, snap.updatedAt);
        return { status: 'saved', meta };
      }
      default: {
        const meta = await uploadComic(snap, state, undefined, { onProgress });
        clearPending();
        writeRecord(snap.id, recordFor(meta, snap.updatedAt));
        rememberBase(snap.id, meta.version, snap.updatedAt);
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
    // As with saveComic: a snapshot taken before the first await, so what is
    // uploaded and recorded is one edit, not whatever changed meanwhile.
    const snap = snapshotOf(comic);
    const state = await readyState();
    const remote = await findRemote(state, snap.id);
    if (!remote && choice !== 'keep-local') {
      throw new Error('There is no copy of this comic on Drive any more.');
    }
    const record = state.records[snap.id] || null;

    if (choice === 'keep-local') {
      // This laptop's comic wins: upload it over the app's own Drive file.
      const meta = await uploadComic(snap, state, remote ? remote.id : undefined, { onProgress });
      clearPending();
      writeRecord(snap.id, recordFor(meta, snap.updatedAt));
      rememberBase(snap.id, meta.version, snap.updatedAt);
      return { open: null };
    }

    if (choice === 'use-drive') {
      // Keep this laptop's work as a copy BEFORE anything is overwritten, but
      // only when there is work that never reached Drive.
      const baseAt = record
        ? record.updatedAt
        : (remote.appProperties && remote.appProperties.updatedAt) || '';
      if (snap.updatedAt !== baseAt) await store.save(copyOf(snap, ' (this laptop)'));
      const fromDrive = await readRemote(remote.id, onProgress);
      // The downloaded comic only keeps its own id when the Drive file says it
      // holds that comic (finding 2): a file someone else put in the folder
      // must never be linked to the comic saved here, so it opens as a copy
      // and no sync record is written for it.
      if (!claimsComic(remote, fromDrive.id)) {
        const copy = copyOf(fromDrive, ' (from Drive)');
        await store.save(copy, { takeOutOfBin: true });
        return { open: copy };
      }
      // "Use the Drive one" opens it here, so it is an explicit open too: it
      // comes out of the bin rather than being opened while queued for
      // deletion (finding 1).
      await store.save(fromDrive, { takeOutOfBin: true });
      writeRecord(fromDrive.id, recordFor(remote, fromDrive.updatedAt));
      rememberBase(fromDrive.id, remote.version, fromDrive.updatedAt);
      return { open: fromDrive };
    }

    // 'keep-both': the Drive comic becomes a copy (a second Drive file), and
    // this laptop's comic takes the original file back.
    const fromDrive = await readRemote(remote.id, onProgress);
    const driveCopy = copyOf(fromDrive, ' (from Drive)');
    await store.save(driveCopy);
    const copyMeta = await uploadComic(driveCopy, state, undefined);
    writeRecord(driveCopy.id, recordFor(copyMeta, driveCopy.updatedAt));
    rememberBase(driveCopy.id, copyMeta.version, driveCopy.updatedAt);
    const meta = await uploadComic(snap, state, remote.id, { onProgress });
    writeRecord(snap.id, recordFor(meta, snap.updatedAt));
    rememberBase(snap.id, meta.version, snap.updatedAt);
    return { open: null };
  }

  /**
   * The comics in the app's Drive folder, newest first (the order Drive
   * lists them in), with a mark for the ones this laptop already has — and a
   * separate mark for the ones in the bin, which are here but not in My
   * comics, so the list does not call a binned comic "on this laptop too"
   * (review fix 6).
   * @returns {Promise<{ fileId: string, comicId: string, title: string, modifiedTime: string, size: number, onThisLaptop: boolean, binned: boolean }[]>}
   */
  async function listRemote() {
    const state = await readyState();
    const files = await drive.list(state.folderId);
    const out = [];
    for (const file of files) {
      const comicId = (file.appProperties && file.appProperties.comicId) || '';
      if (!comicId) continue;
      const here = await store.info(comicId);
      const binned = Boolean(here && here.binnedAt);
      out.push({
        fileId: file.id,
        comicId,
        title: String(file.name || '').replace(/\.comic$/i, ''),
        modifiedTime: file.modifiedTime || '',
        size: typeof file.size === 'number' ? file.size : 0,
        onThisLaptop: Boolean(here) && !binned,
        binned,
      });
    }
    return out;
  }

  /**
   * Open a Drive comic here. Work this laptop has that was never sent to Drive
   * is kept as a " (this laptop)" copy first, like "Use the Drive one", and a
   * newer local edit opens as a copy instead, so nothing is overwritten.
   *
   * The downloaded comic only keeps its own id when the Drive file says it is
   * that comic (`appProperties.comicId`, written by every upload here). A file
   * that claims another id, or claims none, is opened as a copy under a new id:
   * a Drive file that someone else put in the folder can never take over, or be
   * linked to, a comic saved on this laptop (finding 3).
   * @param {string} fileId
   * @param {{ onProgress?: (done: number, total: number) => void }} [options]
   * @returns {Promise<{ comic: object, copied: boolean }>}
   */
  async function openRemote(fileId, { onProgress } = {}) {
    const state = await readyState();
    const meta = await drive.getMeta(fileId);
    const downloaded = await readRemote(fileId, onProgress);
    const recordedId = meta && meta.appProperties ? String(meta.appProperties.comicId || '') : '';
    if (!recordedId || recordedId !== downloaded.id) {
      // Not this comic as far as Drive is concerned: open it as a copy, and
      // never touch (or relink) the comic that has that id here.
      const copy = copyOf(downloaded, ' (copy)');
      await store.save(copy, { takeOutOfBin: true });
      return { comic: copy, copied: true };
    }
    const here = await store.info(downloaded.id);
    const record = state.records[downloaded.id] || null;
    const localIsNewer = here && here.updatedAt > downloaded.updatedAt;
    // The Drive copy is about to take this comic's id. If this laptop has an
    // edit that never reached Drive, save it as its own comic first.
    const baseHere = record ? record.updatedAt : downloaded.updatedAt;
    if (here && !localIsNewer && here.updatedAt !== baseHere) {
      const local = await store.load(downloaded.id);
      if (local) await store.save(copyOf(local, ' (this laptop)'));
    }
    const opened = localIsNewer ? copyOf(downloaded, ' (older copy)') : downloaded;
    // Opening from Drive is the child choosing this comic to work on, so it
    // comes out of the bin on the way in (finding 1), before it becomes the
    // open comic. An ordinary save would carry the stamp forward and leave a
    // comic that is open while queued for deletion, whose edits then go with
    // it when the bin is emptied or its 30 days run out.
    await store.save(opened, { takeOutOfBin: true });
    if (!localIsNewer) {
      // Only the original id belongs to that Drive file; a copy is not synced
      // until it is saved to Drive itself.
      writeRecord(opened.id, recordFor(meta, opened.updatedAt));
      rememberBase(opened.id, meta.version, opened.updatedAt);
    }
    return { comic: opened, copied: Boolean(localIsNewer) };
  }

  /**
   * The Drive file for a comic, found exactly the way `findRemote` finds it but
   * without asking Drive for the folder (no folder is made, nothing is written).
   * Used by the bin question, which must never open a sign-in or create a folder.
   * @param {string} comicId
   * @returns {Promise<RemoteMeta | null>}
   */
  async function findCopy(comicId) {
    return findRemote(readDriveState(storage), comicId);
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

  /** Forget the folder and records, but keep this laptop's device id so a
   * later save is recognised as an update of its own files. Comics are untouched. */
  function forget() {
    const deviceId = readDriveState(storage).deviceId;
    clearDriveState(storage, session);
    if (deviceId) writeDriveState({ folderId: '', deviceId, records: {} }, storage);
    bases.clear();
    pending = null;
  }

  return {
    saveComic,
    resolve,
    listRemote,
    openRemote,
    checkOnOpen,
    findCopy,
    forget,
    pending: pendingUpload,
  };
}

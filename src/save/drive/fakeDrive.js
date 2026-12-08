/**
 * An in-memory Drive that answers like `src/save/drive/api.js` (plan section 7).
 *
 * It is never loaded in production: the unit tests use it, and later an
 * end-to-end build may pick it with a flag that nothing else sets. Keeping the
 * Blobs in a Map means every method has the same results and the same
 * DriveError codes as the real client, with no network at all.
 */
import { CHUNK_BYTES, DriveError, FOLDER_MIME, FOLDER_NAME, FOLDER_TAG, APP_TAG } from './api.js';
import { MAX_FILE_BYTES } from '../comicFile.js';

const START = Date.UTC(2026, 11, 6, 10, 0, 0);

/**
 * Make a fake Drive.
 * @param {{ chunkBytes?: number }} [options] how big each upload step is
 * @returns {object} every method api.js offers (the seven the comics use, plus
 *   patchMeta, listByApp and createFolder for My cast), plus `files` (the Map)
 *   and the controls `failNextChunk`, `setOffline`, `expireToken`,
 *   `renewToken`, `trash` and `otherDeviceWrites` that the tests and the e2e
 *   build use
 */
export function createFakeDrive({ chunkBytes = CHUNK_BYTES } = {}) {
  /** @type {Map<string, any>} every file and the one folder, by id */
  const files = new Map();
  /** @type {Map<string, any>} uploads stopped by failNextChunk, waiting for resume */
  const pending = new Map();
  let nextId = 1;
  let clock = 0;
  let offline = false;
  let expired = false;
  let failNext = false;

  /** @returns {string} an ISO time a minute later than the last one */
  const stamp = () => new Date(START + clock++ * 60000).toISOString();
  const toMeta = (f) => ({
    id: f.id,
    name: f.name,
    size: f.size,
    version: f.version,
    modifiedTime: f.modifiedTime,
    appProperties: { ...f.appProperties },
    trashed: Boolean(f.trashed),
  });

  /** Throw the same errors the real client would, in the same order. */
  function check() {
    if (offline) throw new DriveError('offline', 0);
    if (expired) throw new DriveError('auth', 0);
  }

  /**
   * Write a pending upload into the Map, bumping the version.
   * @returns {object} the file meta
   */
  function commit(pendingFile, blob, onProgress) {
    const size = blob.size;
    let rec = pendingFile.fileId ? files.get(pendingFile.fileId) : null;
    if (pendingFile.fileId && (!rec || rec.trashed)) throw new DriveError('not-found', 404);
    if (!rec) {
      rec = {
        id: `file-${nextId++}`,
        name: '',
        mimeType: 'application/zip',
        parents: [],
        appProperties: {},
        version: 0,
        modifiedTime: '',
        size: 0,
        trashed: false,
        bytes: new Blob([], { type: 'application/zip' }),
      };
      files.set(rec.id, rec);
    }
    if (onProgress) {
      for (let done = 0; done < size; done += chunkBytes) onProgress(Math.min(done + chunkBytes, size), size);
    }
    rec.name = pendingFile.name || rec.name;
    rec.appProperties = { ...rec.appProperties, ...(pendingFile.appProperties || {}) };
    if (pendingFile.folderId && !rec.parents.includes(pendingFile.folderId)) rec.parents = [pendingFile.folderId];
    rec.size = size;
    rec.bytes = blob;
    rec.version += 1;
    rec.modifiedTime = stamp();
    return toMeta(rec);
  }

  async function findFolder() {
    check();
    for (const f of files.values()) {
      if (f.mimeType === FOLDER_MIME && f.appProperties.app === FOLDER_TAG && !f.trashed) return f.id;
    }
    return null;
  }

  async function ensureFolder() {
    check();
    for (const f of files.values()) {
      if (f.mimeType === FOLDER_MIME && f.appProperties.app === FOLDER_TAG && !f.trashed) {
        return { id: f.id, name: f.name };
      }
    }
    const id = `folder-${nextId++}`;
    files.set(id, {
      id,
      name: FOLDER_NAME,
      mimeType: FOLDER_MIME,
      parents: [],
      appProperties: { app: FOLDER_TAG },
      version: 1,
      modifiedTime: stamp(),
      size: 0,
      trashed: false,
      bytes: new Blob([], { type: 'application/zip' }),
    });
    return { id, name: FOLDER_NAME };
  }

  async function list(folderId) {
    check();
    const out = [];
    for (const f of files.values()) {
      if (f.parents.includes(folderId) && f.appProperties.app === APP_TAG && !f.trashed) out.push(toMeta(f));
    }
    out.sort((a, b) => (a.modifiedTime < b.modifiedTime ? 1 : a.modifiedTime > b.modifiedTime ? -1 : 0));
    return out;
  }

  async function getMeta(fileId) {
    check();
    const f = files.get(fileId);
    return f && !f.trashed ? toMeta(f) : null;
  }

  async function findByComicId(folderId, comicId) {
    check();
    for (const f of files.values()) {
      if (f.parents.includes(folderId) && f.appProperties.comicId === comicId && !f.trashed) return toMeta(f);
    }
    return null;
  }

  /** Newest first, as api.js answers: the same `appProperties.app` query, done in a Map. */
  async function listByApp(appTag) {
    check();
    const out = [];
    for (const f of files.values()) {
      if (f.appProperties.app === appTag && !f.trashed) out.push(toMeta(f));
    }
    out.sort((a, b) => (a.modifiedTime < b.modifiedTime ? 1 : a.modifiedTime > b.modifiedTime ? -1 : 0));
    return out;
  }

  /**
   * Change appProperties and/or the name, keeping the bytes and the size. Drive
   * merges the keys it is given, so a mark like removedAt is added to the rest.
   * @param {string} fileId
   * @param {{ appProperties?: object, name?: string }} changes
   * @returns {Promise<object>} the file meta
   */
  async function patchMeta(fileId, { appProperties, name } = {}) {
    check();
    const f = files.get(fileId);
    if (!f || f.trashed) throw new DriveError('not-found', 404);
    // Drive's rule for appProperties: a key set to null is deleted, the rest merge.
    for (const [key, value] of Object.entries(appProperties && typeof appProperties === 'object' ? appProperties : {})) {
      if (value === null) delete f.appProperties[key];
      else f.appProperties[key] = value;
    }
    if (typeof name === 'string' && name) f.name = name;
    // A metadata change is a new version in Drive, but the picture bytes stay put.
    f.version += 1;
    f.modifiedTime = stamp();
    return toMeta(f);
  }

  /**
   * Make a folder with a name, a place and a tag: what My cast needs under
   * "Comic Studio".
   * @param {{ name: string, parentId?: string, appProperties?: object }} folder
   * @returns {Promise<object>} the folder meta
   */
  async function createFolder({ name, parentId, appProperties } = {}) {
    check();
    const id = `folder-${nextId++}`;
    const rec = {
      id,
      name: String(name || FOLDER_NAME),
      mimeType: FOLDER_MIME,
      parents: parentId ? [parentId] : [],
      appProperties: { ...(appProperties || {}) },
      version: 1,
      modifiedTime: stamp(),
      size: 0,
      trashed: false,
      bytes: new Blob([], { type: 'application/zip' }),
    };
    files.set(id, rec);
    return toMeta(rec);
  }

  async function download(fileId, { onProgress, maxBytes = MAX_FILE_BYTES } = {}) {
    check();
    const f = files.get(fileId);
    if (!f || f.trashed) throw new DriveError('not-found', 404);
    if (f.size > maxBytes) throw new DriveError('too-big', 0);
    if (onProgress) onProgress(f.size, f.size);
    return f.bytes.slice(0, f.size, 'application/zip');
  }

  async function upload({ fileId, folderId, name, blob, appProperties, onProgress, resume } = {}) {
    check();
    const session = resume && resume.session;
    if (session) {
      const waiting = pending.get(session);
      if (!waiting) throw new DriveError('server', 500, { session, offset: 0 });
      pending.delete(session);
      return commit(waiting, blob || waiting.blob, onProgress);
    }
    if (!blob || typeof blob.size !== 'number') throw new TypeError('upload needs a Blob.');
    if (failNext) {
      failNext = false;
      const stuck = `fake-session-${nextId++}`;
      pending.set(stuck, { fileId, folderId, name, blob, appProperties });
      throw new DriveError('server', 503, { session: stuck, offset: 0 });
    }
    return commit({ fileId, folderId, name, appProperties }, blob, onProgress);
  }

  /** Make the next upload fail its first chunk, as if every retry did. */
  function failNextChunk() {
    failNext = true;
  }

  /** @param {boolean} on while true, every method rejects with DriveError('offline') */
  function setOffline(on) {
    offline = Boolean(on);
  }

  /** While the token is expired every method rejects with DriveError('auth'). */
  function expireToken() {
    expired = true;
  }

  /** Undo expireToken(). */
  function renewToken() {
    expired = false;
  }

  /**
   * Put a file in Drive's bin, as the grown-up can do in the Drive website.
   * Trashing a folder trashes what is inside it, as Drive does.
   * @param {string} fileId
   * @returns {boolean} true when that file was there
   */
  function trash(fileId) {
    const file = files.get(fileId);
    if (!file) return false;
    file.trashed = true;
    if (file.mimeType === FOLDER_MIME) {
      for (const child of files.values()) {
        if (child.parents.includes(fileId)) child.trashed = true;
      }
    }
    return true;
  }

  /**
   * Pretend another laptop saved this comic: a new version, its device id and
   * time, and new bytes when given.
   * @param {string} comicId
   * @param {{ updatedAt?: string, blob?: Blob }} [options]
   * @returns {string | null} the file id, or null when no such file
   */
  function otherDeviceWrites(comicId, { updatedAt, blob } = {}) {
    for (const f of files.values()) {
      if (f.appProperties.comicId !== comicId) continue;
      f.appProperties = {
        ...f.appProperties,
        deviceId: 'other-device',
        updatedAt: updatedAt || new Date().toISOString(),
      };
      f.version += 1;
      f.modifiedTime = stamp();
      if (blob) {
        f.bytes = blob;
        f.size = blob.size;
      }
      return f.id;
    }
    return null;
  }

  return {
    findFolder,
    ensureFolder,
    list,
    getMeta,
    findByComicId,
    listByApp,
    patchMeta,
    createFolder,
    download,
    upload,
    files,
    failNextChunk,
    setOffline,
    expireToken,
    renewToken,
    trash,
    otherDeviceWrites,
  };
}

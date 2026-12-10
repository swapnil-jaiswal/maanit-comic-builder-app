/**
 * A small Google Drive v3 client over plain `fetch` (plan sections 1 and 5).
 *
 * No gapi, no dependencies, no secret: the caller supplies an access token.
 * The token is only ever attached to Drive itself: an upload session URI is
 * checked against Drive's own upload root before use (a planted one is
 * ignored), and an upload request never follows a redirect.
 * Uploads are always resumable, so a broken connection continues where it
 * stopped. A chunk is a `Blob.slice()` of the zip; it is copied once into an
 * ArrayBuffer only to send it: the browser cannot state a length for a Blob
 * body, and the end-to-end test stub needs the bytes. That one 8 MB copy per
 * chunk is bounded, so the old 32-bit laptop never holds a second whole .comic.
 */
import { MAX_FILE_BYTES } from '../comicFile.js';

/** Drive v3 root, for everything except uploads. */
export const DRIVE_API = 'https://www.googleapis.com/drive/v3';
/** Drive v3 root that starts a resumable upload. */
export const DRIVE_UPLOAD = 'https://www.googleapis.com/upload/drive/v3';
/** MIME type Google uses for folders. */
export const FOLDER_MIME = 'application/vnd.google-apps.folder';
/** The folder the app makes in the grown-up's Drive. */
export const FOLDER_NAME = 'Comic Studio';
/** `appProperties.app` on every comic the app made. */
export const APP_TAG = 'comic-studio';
/** `appProperties.app` on the Comic Studio folder itself. */
export const FOLDER_TAG = 'comic-studio-folder';
/** Bytes per upload chunk: 8 MB, a multiple of the 256 KB Drive requires. */
export const CHUNK_BYTES = 8 * 1024 * 1024;

/** The one place the upload token may go: Drive's own resumable-upload root. */
const UPLOAD_ORIGIN = 'https://www.googleapis.com';
const UPLOAD_PATH = '/upload/drive/v3/';

/**
 * Is this a place the upload token may be sent? A resumable session URI comes
 * back from `Location` and is kept in sessionStorage between visits, so a
 * planted value can name any site at all. Only Drive's own upload root, over
 * https, with nothing odd in the URL, is allowed.
 * @param {unknown} url
 * @returns {boolean}
 */
export function uploadUrlAllowed(url) {
  let parsed;
  try {
    parsed = new URL(String(url));
  } catch {
    return false;
  }
  if (parsed.origin !== UPLOAD_ORIGIN) return false;
  if (parsed.username || parsed.password) return false;
  // The path before the query: no ".." tricks, and a real upload path.
  return parsed.pathname === '/upload/drive/v3' || parsed.pathname.startsWith(UPLOAD_PATH);
}

const KB256 = 256 * 1024;
const META_FIELDS = 'id,name,size,version,modifiedTime,appProperties,trashed';
// Drive v3 answers with only the fields the mask names, so `nextPageToken`
// has to be asked for by name; without it every listing stops at page one.
const LIST_FIELDS = `nextPageToken,files(${META_FIELDS})`;
/**
 * The most pages one listing will follow. 100 pages of 100 files is 10,000
 * comics in a folder; beyond that the answer is not a real Drive listing.
 */
export const MAX_LIST_PAGES = 100;
const MESSAGES = {
  auth: 'Google Drive needs a grown-up to sign in again.',
  offline: 'No internet. Your comic is still safe on this laptop.',
  'too-big': 'That comic is too big to send from this laptop.',
  'not-found': 'That comic is not in Google Drive any more.',
  server: 'Google Drive did not answer. Please try again in a minute.',
  'bad-reply': 'Google Drive sent an answer the app did not understand.',
};

/**
 * Anything that went wrong talking to Drive, with a code the UI can act on.
 * A failed upload also carries `session` (the resumable session URI) and
 * `offset` (the bytes Drive has confirmed) so the caller can continue it.
 */
export class DriveError extends Error {
  /**
   * @param {'auth' | 'offline' | 'too-big' | 'not-found' | 'server' | 'bad-reply'} code
   * @param {number} [status] HTTP status, or 0 when there was no answer at all
   * @param {{ message?: string, session?: string, offset?: number }} [extra] a kinder message and the place to resume from
   */
  constructor(code, status = 0, extra = {}) {
    super(extra.message || MESSAGES[code] || MESSAGES.server);
    this.name = 'DriveError';
    /** @type {string} */
    this.code = code;
    /** @type {number} */
    this.status = status;
    if (extra.session) this.session = extra.session;
    if (typeof extra.offset === 'number') this.offset = extra.offset;
  }
}

/** Escape a value for a Drive `q`: a backslash before a backslash and a quote. @param {string} value @returns {string} */
function quoted(value) {
  return String(value).replace(/\\/g, '\\\\').replace(/'/g, "\\'");
}

/**
 * Drive sends `size` and `version` as strings; the app wants numbers.
 * @param {any} raw a file resource from Drive
 * @returns {{ id: string, name: string, size: number, version: number, modifiedTime: string, appProperties: object, trashed: boolean }}
 */
function toMeta(raw) {
  const file = raw && typeof raw === 'object' ? raw : {};
  const props = file.appProperties && typeof file.appProperties === 'object' ? file.appProperties : {};
  return {
    id: String(file.id),
    name: file.name ? String(file.name) : '',
    size: Number(file.size || 0),
    version: Number(file.version || 0),
    modifiedTime: file.modifiedTime ? String(file.modifiedTime) : '',
    appProperties: { ...props },
    // In Drive's bin. It still answers a files.get, so the app must look.
    trashed: Boolean(file.trashed),
  };
}

/** The offset to send next, from a 308's `Range: bytes=0-N` (no header means nothing arrived). @param {string | null} range @returns {number} */
function offsetFromRange(range) {
  const m = /^bytes=0-(\d+)$/i.exec(String(range || ''));
  return m ? Number(m[1]) + 1 : 0;
}

/**
 * Is the resumable session gone? Drive answers 404 "not-found" for a session
 * it has forgotten, and any other 4xx (except a token problem or a retryable
 * 408/429) means the session cannot be used again. One fresh upload fixes it.
 * @param {number} status
 * @returns {boolean}
 */
function deadSession(status) {
  if (status === 404) return true;
  return status >= 400 && status < 500 && status !== 401 && status !== 408 && status !== 429;
}

/**
 * Should a failed chunk be tried again? Only a server problem, a timeout, a
 * rate limit, a network failure, or a 308 that made no progress (which is
 * counted as a failed try); a 4xx answer will not change by retrying.
 * @param {DriveError} error
 * @returns {boolean}
 */
function retryable(error) {
  if (error.code === 'offline') return true;
  if (error.code === 'bad-reply' && error.status === 308) return true;
  return error.status === 408 || error.status === 429 || error.status >= 500;
}

/** Newest first by `modifiedTime`, without toSorted() (too new for Firefox 115). @param {Array<object>} metas @returns {Array<object>} */
function newestFirst(metas) {
  metas.sort((a, b) => (a.modifiedTime < b.modifiedTime ? 1 : a.modifiedTime > b.modifiedTime ? -1 : 0));
  return metas;
}

/** Oldest first by `modifiedTime`: the folder made first wins over a duplicate. @param {Array<object>} metas @returns {Array<object>} */
function oldestFirst(metas) {
  metas.sort((a, b) => (a.modifiedTime < b.modifiedTime ? -1 : a.modifiedTime > b.modifiedTime ? 1 : 0));
  return metas;
}

/**
 * Build a Drive client. Nothing here talks to the network until a method runs.
 * @param {object} options
 * @param {() => string | null} options.getToken the current access token, or null
 * @param {(url: string, init?: object) => Promise<Response>} [options.fetchImpl]
 * @param {number} [options.chunkBytes] a positive multiple of 256 KB
 * @param {number} [options.retries] retries per failed chunk
 * @param {(ms: number) => Promise<void>} [options.wait] the backoff
 * @returns {object} findFolder, ensureFolder, list, getMeta, findByComicId,
 *   patchMeta, listByApp, createFolder, trash, download, upload
 */
export function createDriveApi({
  getToken,
  fetchImpl = (...args) => fetch(...args),
  chunkBytes = CHUNK_BYTES,
  retries = 2,
  wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
} = {}) {
  if (!Number.isInteger(chunkBytes) || chunkBytes <= 0 || chunkBytes % KB256 !== 0) {
    throw new RangeError('chunkBytes must be a positive multiple of 262144 bytes.');
  }

  /**
   * One request with the token attached. A rejected fetch is "offline".
   * @param {string} url @param {object} [init] @param {Function} [place] the upload position, for errors
   */
  async function send(url, init = {}, place) {
    const token = getToken();
    if (!token) throw new DriveError('auth', 0, place ? place() : undefined);
    const headers = new Headers(init.headers || {});
    headers.set('Authorization', `Bearer ${token}`);
    try {
      return await fetchImpl(url, { ...init, headers });
    } catch {
      throw new DriveError('offline', 0, place ? place() : undefined);
    }
  }

  /** A request that must not be a 401. @param {string} url @param {object} [init] @param {Function} [place] @returns {Promise<Response>} */
  async function call(url, init, place) {
    const res = await send(url, init, place);
    if (res.status === 401) throw new DriveError('auth', 401, place ? place() : undefined);
    return res;
  }

  /**
   * The URL check every upload request goes through before the token is
   * attached: only Drive's own upload root, and never a redirect, because a
   * redirect would carry the token wherever it points.
   * @param {string} url @param {object} [init] @param {Function} [place]
   * @returns {Promise<Response>}
   */
  async function uploadCall(url, init, place) {
    if (!uploadUrlAllowed(url)) throw new DriveError('bad-reply', 0, place ? place() : undefined);
    return call(url, { redirect: 'error', ...init }, place);
  }

  /** As uploadCall(), for a request whose own status is read by the caller. @param {string} url @param {object} [init] @param {Function} [place] @returns {Promise<Response>} */
  async function uploadSend(url, init, place) {
    if (!uploadUrlAllowed(url)) throw new DriveError('bad-reply', 0, place ? place() : undefined);
    return send(url, { redirect: 'error', ...init }, place);
  }

  /** The error for an answer the method did not expect. @param {Response} res @param {Function} [place] @returns {DriveError} */
  function failure(res, place) {
    const code = res.status === 404 ? 'not-found' : 'server';
    return new DriveError(code, res.status, place ? place() : undefined);
  }

  /** @param {Response} res @returns {Promise<any>} the JSON body, or DriveError bad-reply */
  async function readJson(res) {
    try {
      return await res.json();
    } catch {
      throw new DriveError('bad-reply', res.status);
    }
  }

  /** @param {Response} res @returns {Promise<object>} the file meta of an upload answer */
  async function readMeta(res) {
    const data = await readJson(res);
    if (!data || !data.id) throw new DriveError('bad-reply', res.status);
    return toMeta(data);
  }

  /**
   * Run a files.list query and follow `nextPageToken` to the end, so a folder
   * with more than one page of files is never half-listed. The token is only
   * sent because LIST_FIELDS names it: Drive answers with just the mask's fields.
   *
   * Two brakes keep a bad answer from becoming an endless listing: a token
   * Drive has already handed out means the pages are not moving forward, and
   * MAX_LIST_PAGES stops a listing that keeps inventing fresh tokens. Either
   * way what has been read so far is returned.
   * @param {string} q
   * @param {{ pageSize?: number, orderBy?: string }} [options]
   * @returns {Promise<Array<object>>}
   */
  async function queryPages(q, { pageSize = 100, orderBy = '' } = {}) {
    const out = [];
    const seen = new Set();
    let pageToken = '';
    for (let page = 0; page < MAX_LIST_PAGES; page += 1) {
      const params = [`q=${encodeURIComponent(q)}`, 'spaces=drive', `pageSize=${pageSize}`, `fields=${encodeURIComponent(LIST_FIELDS)}`];
      if (orderBy) params.push(`orderBy=${encodeURIComponent(orderBy)}`);
      if (pageToken) params.push(`pageToken=${encodeURIComponent(pageToken)}`);
      const res = await call(`${DRIVE_API}/files?${params.join('&')}`);
      if (res.status !== 200) throw failure(res);
      const data = await readJson(res);
      for (const raw of (data && data.files) || []) out.push(toMeta(raw));
      pageToken = data && typeof data.nextPageToken === 'string' ? data.nextPageToken : '';
      if (!pageToken) break;
      if (seen.has(pageToken)) break;
      seen.add(pageToken);
    }
    return out;
  }

  const folderQuery = `mimeType='${FOLDER_MIME}' and appProperties has { key='app' and value='${FOLDER_TAG}' } and trashed=false`;

  /**
   * The Comic Studio folder as Drive has it. The query already selects `name`,
   * so naming the folder to a caller costs nothing extra.
   * @returns {Promise<{ id: string, name: string } | null>}
   */
  async function findFolderMeta() {
    const [first] = await queryPages(folderQuery);
    return first || null;
  }

  /** @returns {Promise<string | null>} the Comic Studio folder id, if it exists */
  async function findFolder() {
    const first = await findFolderMeta();
    return first ? first.id : null;
  }

  /**
   * The folder id and its own name, making the folder if it is missing. The
   * name is what Drive holds, so a folder a grown-up renamed is spoken of as it
   * is called there.
   * @returns {Promise<{ id: string, name: string }>}
   */
  async function ensureFolder() {
    const found = await findFolderMeta();
    if (found) return { id: found.id, name: String(found.name || FOLDER_NAME) };
    const res = await call(`${DRIVE_API}/files?fields=${encodeURIComponent(META_FIELDS)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json; charset=UTF-8' },
      body: JSON.stringify({ name: FOLDER_NAME, mimeType: FOLDER_MIME, appProperties: { app: FOLDER_TAG } }),
    });
    if (res.status !== 200 && res.status !== 201) throw failure(res);
    const created = await readMeta(res);
    // Another tab may have made a folder at the same moment. List again and use
    // the oldest, so both laptops settle on the same one.
    const oldest = oldestFirst(await queryPages(folderQuery))[0];
    if (oldest) return { id: oldest.id, name: String(oldest.name || FOLDER_NAME) };
    return { id: created.id, name: String(created.name || FOLDER_NAME) };
  }

  /**
   * @param {string} folderId
   * @returns {Promise<Array<object>>} the comics in that folder, newest first
   */
  async function list(folderId) {
    const q = `'${quoted(folderId)}' in parents and appProperties has { key='app' and value='${APP_TAG}' } and trashed=false`;
    return newestFirst((await queryPages(q)).filter((meta) => !meta.trashed));
  }

  /** @param {string} fileId @returns {Promise<object | null>} the meta, or null when the file is gone or in the bin */
  async function getMeta(fileId) {
    const res = await call(`${DRIVE_API}/files/${encodeURIComponent(fileId)}?fields=${encodeURIComponent(META_FIELDS)}`);
    if (res.status === 404) return null;
    if (res.status !== 200) throw failure(res);
    const meta = await readMeta(res);
    return meta.trashed ? null : meta;
  }

  /**
   * @param {string} folderId
   * @param {string} comicId the comic's own id, kept in appProperties
   * @returns {Promise<object | null>} the newest file with that comic id, if any
   */
  async function findByComicId(folderId, comicId) {
    const q = `'${quoted(folderId)}' in parents and appProperties has { key='comicId' and value='${quoted(comicId)}' } and trashed=false`;
    // A lost answer can leave two copies; ask for the newest first so the
    // survivor is the one later saves update.
    const metas = await queryPages(q, { pageSize: 10, orderBy: 'modifiedTime desc' });
    return newestFirst(metas)[0] || null;
  }

  /**
   * Change a file's own details — its appProperties, and its name when asked —
   * without sending any bytes. Used for the My cast "removed" mark: a delete on
   * one laptop is a mark on the file, so Drive keeps the item and the other
   * laptop can move it to its own bin.
   *
   * Drive merges the appProperties it is given: keys that are named change,
   * and the ones it already holds (app, castId, kind, updatedAt, deviceId) stay.
   * There is no `alt=media` here and no upload session: this request carries
   * metadata only.
   * @param {string} fileId
   * @param {{ appProperties?: object, name?: string }} changes
   * @returns {Promise<object>} the file meta as Drive now holds it
   */
  async function patchMeta(fileId, { appProperties, name } = {}) {
    /** @type {Record<string, unknown>} */
    const body = {};
    if (appProperties && typeof appProperties === 'object') body.appProperties = { ...appProperties };
    if (typeof name === 'string' && name) body.name = name;
    const res = await call(`${DRIVE_API}/files/${encodeURIComponent(fileId)}?fields=${encodeURIComponent(META_FIELDS)}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json; charset=UTF-8' },
      body: JSON.stringify(body),
    });
    if (res.status === 404) throw new DriveError('not-found', 404);
    if (res.status !== 200) throw failure(res);
    return readMeta(res);
  }

  /**
   * Every file the app tagged with one `appProperties.app` value, newest first.
   * The My cast folders are told apart by their own tag (so they are found
   * without knowing which folder holds them), and the `.cast` files by
   * CAST_APP. Paging is the same list helper the comics use.
   * @param {string} appTag
   * @param {{ pageSize?: number, orderBy?: string }} [options]
   * @returns {Promise<Array<object>>}
   */
  async function listByApp(appTag, { pageSize = 100, orderBy = '' } = {}) {
    const q = `appProperties has { key='app' and value='${quoted(appTag)}' } and trashed=false`;
    return newestFirst((await queryPages(q, { pageSize, orderBy })).filter((meta) => !meta.trashed));
  }

  /**
   * Make a folder, as ensureFolder() does for the one Comic Studio folder, but
   * named and placed by the caller: My cast lives in "Comic Studio/My cast".
   * @param {{ name: string, parentId?: string, appProperties?: object }} folder
   * @returns {Promise<object>} the new folder's meta
   */
  async function createFolder({ name, parentId, appProperties } = {}) {
    /** @type {Record<string, unknown>} */
    const body = { name: String(name || FOLDER_NAME), mimeType: FOLDER_MIME };
    if (parentId) body.parents = [parentId];
    if (appProperties && typeof appProperties === 'object') body.appProperties = { ...appProperties };
    const res = await call(`${DRIVE_API}/files?fields=${encodeURIComponent(META_FIELDS)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json; charset=UTF-8' },
      body: JSON.stringify(body),
    });
    if (res.status !== 200 && res.status !== 201) throw failure(res);
    return readMeta(res);
  }

  /**
   * Download a comic. The cap is checked against the meta before any content is
   * requested, and again while streaming, so a wrong size cannot fill memory.
   * @param {string} fileId
   * @param {{ onProgress?: (done: number, total: number) => void, maxBytes?: number }} [options]
   * @returns {Promise<Blob>} the .comic bytes, type application/zip
   */
  async function download(fileId, { onProgress, maxBytes = MAX_FILE_BYTES } = {}) {
    const meta = await getMeta(fileId);
    if (!meta) throw new DriveError('not-found', 404);
    if (meta.size > maxBytes) throw new DriveError('too-big', 0);
    const res = await call(`${DRIVE_API}/files/${encodeURIComponent(fileId)}?alt=media`);
    if (res.status !== 200) throw failure(res);
    const total = meta.size || Number(res.headers.get('content-length') || 0);
    /** @type {Uint8Array[]} */
    const parts = [];
    let done = 0;
    const reader = res.body && typeof res.body.getReader === 'function' ? res.body.getReader() : null;
    if (reader) {
      for (;;) {
        const step = await reader.read();
        if (step.done) break;
        parts.push(step.value);
        done += step.value.length;
        if (done > maxBytes) {
          parts.length = 0;
          try {
            await reader.cancel();
          } catch {
            /* the reader is going away anyway */
          }
          throw new DriveError('too-big', 0);
        }
        if (onProgress) onProgress(done, Math.max(total, done));
      }
    } else {
      const whole = await res.blob();
      done = whole.size;
      if (done > maxBytes) throw new DriveError('too-big', 0);
      // A Blob is a valid part of a Blob: no ArrayBuffer copy on the old laptop.
      parts.push(whole);
      if (onProgress) onProgress(done, Math.max(total, done));
    }
    const blob = new Blob(parts, { type: 'application/zip' });
    parts.length = 0;
    return blob;
  }

  /**
   * Start a resumable session: POST for a new file, PATCH for an existing one,
   * and read the session URI back from `Location` (the CORS check in the plan).
   * @param {{ fileId?: string, folderId: string, name: string, blob: Blob, appProperties?: object }} file
   * @param {Function} place
   * @returns {Promise<string>}
   */
  async function startSession({ fileId, folderId, name, blob, appProperties }, place) {
    const where = fileId
      ? `${DRIVE_UPLOAD}/files/${encodeURIComponent(fileId)}?uploadType=resumable&fields=${encodeURIComponent(META_FIELDS)}`
      : `${DRIVE_UPLOAD}/files?uploadType=resumable&fields=${encodeURIComponent(META_FIELDS)}`;
    const meta = fileId ? { name, appProperties } : { name, mimeType: 'application/zip', parents: [folderId], appProperties };
    const res = await uploadCall(where, {
      method: fileId ? 'PATCH' : 'POST',
      headers: {
        'Content-Type': 'application/json; charset=UTF-8',
        'X-Upload-Content-Type': 'application/zip',
        'X-Upload-Content-Length': String(blob.size),
      },
      body: JSON.stringify(meta),
    }, place);
    if (res.status !== 200 && res.status !== 201) throw failure(res, place);
    const session = res.headers.get('location');
    if (!session) throw new DriveError('bad-reply', res.status, { message: 'Drive did not say where to send the comic.' });
    // Where to send the rest comes back in a header, so it is checked here too:
    // the token only ever goes to Drive's own upload root.
    if (!uploadUrlAllowed(session)) throw new DriveError('bad-reply', res.status);
    return session;
  }

  /**
   * Create a comic or replace an existing one. Always resumable: a failed chunk
   * is asked about and retried, and a final failure carries the session and
   * offset so the caller can continue it later.
   * @param {object} options
   * @param {string} [options.fileId] the Drive file to update; leave out for a new one
   * @param {string} options.folderId the Comic Studio folder
   * @param {string} options.name the file name, such as "Space cats.comic"
   * @param {Blob} options.blob the .comic bytes
   * @param {object} [options.appProperties] app, comicId, updatedAt, deviceId
   * @param {(done: number, total: number) => void} [options.onProgress]
   * @param {{ session: string }} [options.resume] continue an earlier upload
   * @returns {Promise<object>} the new file meta
   */
  async function upload({ fileId, folderId, name, blob, appProperties, onProgress, resume } = {}) {
    if (!blob || typeof blob.size !== 'number') throw new TypeError('upload needs a Blob.');
    const size = blob.size;
    // Refuse before starting or resuming a session: a zip over the app's own
    // limit cannot be downloaded again either, so it must never go up.
    if (size > MAX_FILE_BYTES) throw new DriveError('too-big', 0);
    /** @type {string | undefined} */
    let session = resume && resume.session ? String(resume.session) : undefined;
    // A resumed session is read back from sessionStorage, where a planted value
    // can name any site: never offer the token there, just start a fresh one.
    if (session && !uploadUrlAllowed(session)) session = undefined;
    let offset = 0;
    const place = () => ({ session, offset });
    /** Report the last chunk, then hand back the file meta. */
    const finish = async (res) => {
      if (onProgress) onProgress(size, size);
      return readMeta(res);
    };
    /**
     * A PUT to the session. The body is one chunk as bytes: an ArrayBuffer body
     * has a size the browser can state up front and the network layer can see,
     * where a Blob body streams past every proxy and test harness.
     */
    const put = (body, contentRange) => uploadSend(session, { method: 'PUT', headers: { 'Content-Range': contentRange }, body }, place);

    if (session) {
      // Continue an earlier upload: ask Drive how much of the comic it has.
      const ask = await uploadCall(session, { method: 'PUT', headers: { 'Content-Range': `bytes */${size}` } }, place);
      if (ask.status === 200 || ask.status === 201) return finish(ask);
      if (ask.status === 308) {
        offset = Math.min(offsetFromRange(ask.headers.get('range')), size);
      } else if (deadSession(ask.status)) {
        // The session is gone. One fresh upload replaces it, so a reload or a
        // week away never leaves a comic that cannot be saved.
        session = undefined;
      } else {
        throw failure(ask, place);
      }
    }
    if (!session) {
      session = await startSession({ fileId, folderId, name, blob, appProperties }, place);
    }

    while (offset < size) {
      let attempt = 0;
      for (;;) {
        const end = Math.min(offset + chunkBytes, size);
        /** @type {DriveError} */
        let failed;
        try {
          const chunk = await blob.slice(offset, end).arrayBuffer();
          const res = await put(chunk, `bytes ${offset}-${end - 1}/${size}`);
          if (res.status === 200 || res.status === 201) return finish(res);
          if (res.status === 308) {
            const next = Math.min(offsetFromRange(res.headers.get('range')), size);
            if (next > offset) {
              offset = next;
              if (onProgress) onProgress(offset, size);
              break;
            }
            // A 308 that says nothing arrived, or says the same offset, is not
            // progress: count it as a failed try so the upload cannot spin.
            failed = new DriveError('bad-reply', 308, place());
          } else {
            failed = res.status === 401 ? new DriveError('auth', 401, place()) : failure(res, place);
          }
        } catch (e) {
          if (!(e instanceof DriveError)) throw e;
          failed = e;
        }
        if (failed.code === 'auth') throw failed;
        if (!retryable(failed) || attempt >= retries) throw failed;
        await wait(1000 * Math.pow(2, attempt));
        attempt += 1;
        // Ask Drive how much arrived; if that fails too, keep the offset we trust.
        try {
          const ask = await put(undefined, `bytes */${size}`);
          if (ask.status === 200 || ask.status === 201) return finish(ask);
          if (ask.status === 308) {
            const next = Math.min(offsetFromRange(ask.headers.get('range')), size);
            if (next > offset) offset = next;
          } else if (ask.status === 401) {
            throw new DriveError('auth', 401, place());
          }
        } catch (e) {
          if (e instanceof DriveError && e.code === 'auth') throw e;
        }
      }
    }
    // Every byte is in but Drive has not answered with the file: ask once.
    const last = await uploadCall(session, { method: 'PUT', headers: { 'Content-Range': `bytes */${size}` } }, place);
    if (last.status === 200 || last.status === 201) return finish(last);
    throw failure(last, place);
  }

  /**
   * Move a file to Google Drive's own Trash. One PATCH with `{ trashed: true }`,
   * and nothing else: the app never sends DELETE and never empties the Trash,
   * so a grown-up can restore the comic from drive.google.com → Trash for 30 days.
   * @param {string} fileId
   * @returns {Promise<boolean>} true when it went to the Trash, false when it was already gone
   */
  async function trash(fileId) {
    const res = await call(`${DRIVE_API}/files/${encodeURIComponent(fileId)}?fields=id,trashed`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json; charset=UTF-8' },
      body: JSON.stringify({ trashed: true }),
    });
    if (res.status === 200) return true;
    if (res.status === 404) return false;
    throw failure(res);
  }

  return { findFolder, ensureFolder, list, getMeta, findByComicId, patchMeta, listByApp, createFolder, trash, download, upload };
}

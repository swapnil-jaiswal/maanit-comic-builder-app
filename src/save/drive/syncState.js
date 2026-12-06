/**
 * The Drive sync state kept between visits (DRIVE-SYNC-PLAN section 2).
 *
 * localStorage holds which comic is which Drive file. sessionStorage holds a
 * half-finished upload. Neither may ever hold a token, an email address or a
 * name: the normalisers below drop every field the app does not need.
 */

/** Where the folder id, device id and sync records live. */
export const DRIVE_STATE_KEY = 'comic-studio:drive';
/** Where a half-finished upload lives (sessionStorage: it dies with the tab). */
export const UPLOAD_KEY = 'comic-studio:drive-upload';

/**
 * @typedef {{ fileId: string, version: number, updatedAt: string, syncedAt: string }} SyncRecord
 * @typedef {{ folderId: string, folderName?: string, deviceId: string, records: Record<string, SyncRecord> }} DriveState
 */

/** @returns {DriveState} */
export function emptyState() {
  return { folderId: '', deviceId: '', records: {} };
}

/** @param {unknown} value @returns {value is Record<string, any>} */
function isObj(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Keep only the four fields of a sync record.
 * @param {unknown} value
 * @returns {SyncRecord | null} null when the record is not usable
 */
function normalizeRecord(value) {
  if (!isObj(value)) return null;
  const { fileId, version, updatedAt, syncedAt } = value;
  if (typeof fileId !== 'string' || fileId === '') return null;
  if (typeof version !== 'number' || !Number.isFinite(version)) return null;
  if (typeof updatedAt !== 'string' || updatedAt === '') return null;
  if (typeof syncedAt !== 'string' || syncedAt === '') return null;
  return { fileId, version, updatedAt, syncedAt };
}

/**
 * Turn anything read from storage into a clean state: strings for the folder
 * and device, and only well-formed records. Everything else is dropped.
 * @param {unknown} data
 * @returns {DriveState}
 */
export function normalizeState(data) {
  const state = emptyState();
  if (!isObj(data)) return state;
  if (typeof data.folderId === 'string') state.folderId = data.folderId;
  // The folder's own name, kept only so the block can say where the comics
  // are without asking Google again ('My Drive > Comic Studio').
  if (typeof data.folderName === 'string' && data.folderName !== '') state.folderName = data.folderName;
  if (typeof data.deviceId === 'string') state.deviceId = data.deviceId;
  if (isObj(data.records)) {
    for (const [comicId, value] of Object.entries(data.records)) {
      // These two names would change the object's prototype instead of making a key.
      if (comicId === '__proto__' || comicId === 'constructor') continue;
      const record = normalizeRecord(value);
      if (record) state.records[comicId] = record;
    }
  }
  return state;
}

/**
 * @param {Storage} [storage]
 * @returns {DriveState} emptyState() when nothing is stored, the JSON is broken
 *   or storage itself fails (for example in a locked-down browser)
 */
export function readDriveState(storage = globalThis.localStorage) {
  try {
    const raw = storage ? storage.getItem(DRIVE_STATE_KEY) : null;
    return raw ? normalizeState(JSON.parse(raw)) : emptyState();
  } catch {
    return emptyState();
  }
}

/**
 * @param {DriveState} state
 * @param {Storage} [storage]
 */
export function writeDriveState(state, storage = globalThis.localStorage) {
  if (!storage) return;
  try {
    storage.setItem(DRIVE_STATE_KEY, JSON.stringify(normalizeState(state)));
  } catch {
    // A full or blocked storage must not stop a save that already succeeded.
  }
}

/**
 * Forget the folder, the device id and every record, plus any half-finished
 * upload. Comics in the browser and in Drive are not touched.
 * @param {Storage} [storage]
 * @param {Storage} [session]
 */
export function clearDriveState(storage = globalThis.localStorage, session = globalThis.sessionStorage) {
  try {
    if (storage) storage.removeItem(DRIVE_STATE_KEY);
  } catch {
    // Nothing to do: the caller only wants it gone.
  }
  try {
    if (session) session.removeItem(UPLOAD_KEY);
  } catch {
    // As above.
  }
}

/**
 * Give the state a random device id the first time. It is not a fingerprint;
 * it only says "this browser made that upload".
 * @param {DriveState} state
 * @param {() => string} [makeId]
 * @returns {DriveState}
 */
export function withDeviceId(state, makeId = () => crypto.randomUUID()) {
  const next = normalizeState(state);
  if (!next.deviceId) next.deviceId = String(makeId());
  return next;
}

/**
 * @param {DriveState} state
 * @param {string} comicId
 * @param {SyncRecord | object | null} record an unusable record removes the entry
 * @returns {DriveState}
 */
export function withRecord(state, comicId, record) {
  const next = normalizeState(state);
  const clean = normalizeRecord(record);
  if (clean) next.records[comicId] = clean;
  else delete next.records[comicId];
  return next;
}

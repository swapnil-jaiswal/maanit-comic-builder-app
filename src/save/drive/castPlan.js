/**
 * What a My cast sync should do, worked out from the two sides alone (plan B7,
 * wave 2). No Drive, no IndexedDB, no clock: hand it the store rows, the files
 * Drive holds and what the last sync on THIS device saw, and it says what to do.
 *
 * The rule that never bends: Drive is a second copy, not the truth. An item
 * that is not on Drive is never deleted here, an item deleted here never loses
 * its file there (it gains a `removedAt` mark, so the other laptop moves it to
 * its own bin and the child can still take it back), and when both sides
 * changed while this laptop was away nothing is overwritten: both are kept, one
 * named "(copy 2)" and the copy from Drive named "(from Drive)".
 */

/** `appProperties.app` on every `.cast` file the app put in Drive. */
export const CAST_APP = 'comic-studio-cast';

/**
 * The `appProperties` a `.cast` file carries. Drive answers these back on every
 * list, so a sync can tell which item a file is and which version of it, without
 * downloading the file at all.
 * @param {object} item a cast item (src/format/cast.js)
 * @param {string} deviceId which laptop wrote this file
 * @returns {{ app: string, castId: string, kind: string, updatedAt: string, deviceId: string }}
 */
export function castFileProps(item, deviceId) {
  const props = {
    app: CAST_APP,
    castId: String((item && item.castId) || ''),
    kind: String((item && item.kind) || ''),
    updatedAt: String((item && item.updatedAt) || ''),
  };
  // A file with no device is a file this laptop cannot blame on anyone else,
  // so the key is left off rather than written empty.
  if (deviceId) props.deviceId = String(deviceId);
  return props;
}

/** Is this row in the bin or marked removed? Either way the child deleted it. */
function isGone(row) {
  return Boolean(row && (row.binnedAt || row.removedAt));
}

/** Is this Drive file marked as deleted here or on another laptop? */
function isRemoved(remote) {
  const props = (remote && remote.appProperties) || {};
  return Boolean(props.removedAt);
}

/** When this item was last saved here. */
function localTime(row) {
  return String((row && row.updatedAt) || '');
}

/** What the last sync on this device saw of an item, or null. */
function lastOf(last, castId) {
  return last && typeof last === 'object' && last[castId] ? last[castId] : null;
}

/**
 * Did this side change since the last sync? An item the last sync never saw is
 * new, which counts as changed.
 * @param {string} updatedAt
 * @param {object | null} seen
 */
function changedSince(updatedAt, seen) {
  if (!seen) return true;
  return String(seen.updatedAt || '') !== String(updatedAt || '');
}

/**
 * The actions one sync should take, in the order they are worked out: every
 * item here first (in the store's own order), then every item only Drive has.
 *
 * Each action names the item and, when Drive already holds a file for it, the
 * `fileId` and the remote meta it came from, so the runner never has to ask
 * Drive the same question twice.
 *
 * - `{ type: 'upload', castId, item, fileId?, clearsRemoved? }` send the item's
 *   `.cast` file (`clearsRemoved` means the item was taken back out of the bin
 *   here, so the Drive mark must be cleared as well)
 * - `{ type: 'download', castId, fileId, remote }` read the file into My cast
 * - `{ type: 'binLocal', castId, fileId, remote }` another laptop deleted it
 * - `{ type: 'markRemoved', castId, item?, fileId }` it was deleted here (with
 *   no `item` when the store has already let the row go for good)
 * - `{ type: 'restoreLocal', castId, item, fileId, remote }` it was taken back
 *   out of the bin on another laptop, so it comes back out here
 * - `{ type: 'keepBoth', castId, item, fileId, remote }` both sides changed
 *
 * @param {object} input
 * @param {object[]} input.local the store rows (binned ones included)
 * @param {{ fileId: string, appProperties: object }[]} input.remote the `.cast` files Drive holds
 * @param {Record<string, { updatedAt: string, fileId: string, removed?: boolean }>} input.last
 *   what the previous sync here saw; `removed` is set once this laptop moved a
 *   Drive-deleted item to its bin, so taking it back can be told apart from
 *   never having seen the delete
 * @param {{ castId: string, at?: string }[]} [input.gone] items deleted for
 *   good here whose removal mark Drive has not been told about yet. Their row
 *   is no longer in the store, so without this list the file would be fetched
 *   back and the delete would be undone.
 * @returns {object[]}
 */
export function planCastSync({ local = [], remote = [], last = {}, gone = [] } = {}) {
  /** @type {Map<string, object>} the file Drive holds for each cast id, newest wins */
  const remoteById = new Map();
  for (const file of remote) {
    const castId = file && file.appProperties ? String(file.appProperties.castId || '') : '';
    if (!castId) continue;
    const before = remoteById.get(castId);
    // A lost answer can leave two files for one item: the newer one is the one
    // to keep, so the older copy is never the one downloaded.
    if (!before || String(file.appProperties.updatedAt || '') >= String(before.appProperties.updatedAt || '')) {
      remoteById.set(castId, file);
    }
  }

  const actions = [];
  const seen = new Set();
  // A delete that has already left the store: the file must be marked, and it
  // must not come back, whatever else Drive says about it.
  const goneIds = new Set();
  for (const record of gone || []) {
    const castId = record && typeof record === 'object' ? String(record.castId || '') : String(record || '');
    if (castId) goneIds.add(castId);
  }

  for (const row of local) {
    const castId = row && row.castId ? String(row.castId) : '';
    if (!castId) continue;
    seen.add(castId);
    const file = remoteById.get(castId) || null;
    const seenBefore = lastOf(last, castId);

    if (!file) {
      // Drive has nothing for it. Deleting a local item that was never sent is
      // nothing to send; anything else is a new file.
      if (!isGone(row)) actions.push({ type: 'upload', castId, item: row });
      continue;
    }

    if (isGone(row)) {
      // Deleted here. Unless the other laptop took it back: the mark here went
      // up (`last.removed`) and the file no longer has it, so this laptop's bin
      // is undone and the newer file, if any, comes down.
      if (seenBefore && seenBefore.removed && !isRemoved(file)) {
        actions.push({ type: 'restoreLocal', castId, item: row, fileId: file.fileId, remote: file });
        if (changedSince(file.appProperties.updatedAt, seenBefore)) {
          actions.push({ type: 'download', castId, item: row, fileId: file.fileId, remote: file });
        }
        continue;
      }
      // A file another laptop already marked removed is settled; otherwise the
      // file gets the mark and stays in Drive.
      if (!isRemoved(file)) actions.push({ type: 'markRemoved', castId, item: row, fileId: file.fileId, remote: file });
      continue;
    }

    if (isRemoved(file)) {
      // Deleted on another laptop. Unless this laptop had already taken the
      // item back out of its bin — then the child's undo wins and the item is
      // sent again, which clears the mark (`clearsRemoved`).
      if (seenBefore && seenBefore.removed) {
        actions.push({ type: 'upload', castId, item: row, fileId: file.fileId, clearsRemoved: true });
      } else {
        // It goes to this laptop's bin too, so the child can still take it back.
        actions.push({ type: 'binLocal', castId, item: row, fileId: file.fileId, remote: file });
      }
      continue;
    }

    const here = changedSince(localTime(row), seenBefore);
    const there = changedSince(file.appProperties.updatedAt, seenBefore);
    // The last sync is forgotten (a cleared browser, a fresh profile) and both
    // sides hold the same version: they agree, so nothing is sent or copied.
    if (!seenBefore && localTime(row) && localTime(row) === String(file.appProperties.updatedAt || '')) continue;
    if (here && there) actions.push({ type: 'keepBoth', castId, item: row, fileId: file.fileId, remote: file });
    else if (here) actions.push({ type: 'upload', castId, item: row, fileId: file.fileId });
    else if (there) actions.push({ type: 'download', castId, item: row, fileId: file.fileId, remote: file });
    // Neither side moved: nothing to do, and nothing to say.
  }

  for (const [castId, file] of remoteById) {
    if (seen.has(castId)) continue;
    // Deleted here for good, and the store has already let the row go: the
    // file gets its mark (so the other laptop can bin it) and is never
    // fetched back, which would undo the child's delete.
    if (goneIds.has(castId)) {
      if (!isRemoved(file)) actions.push({ type: 'markRemoved', castId, fileId: file.fileId, remote: file });
      continue;
    }
    // A file that was deleted on another laptop is not brought back here; a
    // file this laptop has never had arrives.
    if (isRemoved(file)) continue;
    actions.push({ type: 'download', castId, fileId: file.fileId, remote: file });
  }

  return actions;
}

/**
 * How many items are waiting to go up: the button's "N new to send" badge.
 * A delete is something to send too (it is a mark on the file), so a row that
 * only has to be marked removed counts; a download is not.
 * @param {object[]} plan the actions planCastSync() returned
 * @returns {number}
 */
export function countToSend(plan) {
  let count = 0;
  for (const action of plan || []) {
    if (action.type === 'upload' || action.type === 'keepBoth' || action.type === 'markRemoved') count += 1;
  }
  return count;
}

/**
 * The 🗑️ bin of 🧺 My cast, and the one safe way to take freed pictures out of
 * the store.
 *
 * A deleted cast item does not lose its record at once: it gains a `binnedAt`
 * stamp and stays here for BIN_DAYS days (src/core/castStore.js), exactly like
 * a comic in the bin of My comics (src/save/projects.js). Its pictures are
 * still in use while it is in the bin, so nothing is swept until the bin lets
 * the item go.
 *
 * The order matters and is the whole point of this file: the RECORD goes
 * first, the BYTES after. A picture is stored once per hash and may be wanted
 * by a comic, by a shelf, or by another cast item, so a hash is only deleted
 * when the guard (src/core/castGuard.js) and the saved comics both agree that
 * nothing wants it any more.
 *
 * The bin is a tab of the My stuff dialog, so it is built from the same
 * `.mychars-*` classes the rest of that dialog uses and adds no look of its
 * own.
 */
import { assetInUse } from '../../core/assetEdits.js';
import { discardHashes } from '../../core/castGuard.js';
import { CAST_FULL_MESSAGE } from '../../core/castStore.js';
import { BIN_CLOCK_SLACK_MS, BIN_DAYS, BIN_MS } from '../../save/projects.js';

/** The words that name each kind of cast item, with the tab's own picture. */
const KIND_WORDS = Object.freeze({
  character: '🧑‍🎨 Character',
  object: '📦 Object',
  background: '🏞️ Background',
  sticker: '🌟 Sticker',
});

/**
 * Every picture hash a cast row uses: its one picture, its poses, and the
 * pictures listed in its `assets`. The same rule CastStore.usedHashes applies,
 * kept here so a row that is about to be deleted can still be read.
 * @param {object} row
 * @returns {Set<string>}
 */
function hashesIn(row) {
  const used = new Set();
  if (typeof row.hash === 'string') used.add(row.hash);
  for (const pose of Array.isArray(row.poses) ? row.poses : []) {
    if (pose && typeof pose.hash === 'string') used.add(pose.hash);
  }
  for (const hash of Object.keys(row.assets || {})) used.add(hash);
  return used;
}

/**
 * The comics a picture may still be shown in: the ones in My comics and the
 * ones in its bin, read in full. A comic in the bin is still a comic the child
 * can take back, so its pictures must stay.
 * @param {object | null} comicStore
 * @returns {Promise<object[]>}
 */
async function savedComics(comicStore) {
  const ids = new Set();
  if (typeof comicStore.list === 'function') {
    for (const row of await comicStore.list()) if (row && row.id) ids.add(row.id);
  }
  if (typeof comicStore.binList === 'function') {
    for (const row of await comicStore.binList()) if (row && row.id) ids.add(row.id);
  }
  const comics = [];
  for (const id of ids) {
    const comic = await comicStore.load(id);
    if (comic) comics.push(comic);
  }
  return comics;
}

/**
 * Every picture a comic names in its own `assets`: the entries a comic keeps
 * for the pictures it uses, which `assetInUse()` cannot always see.
 * @param {Iterable<object | null>} comics
 * @returns {Set<string>}
 */
function namedHashes(comics) {
  const named = new Set();
  for (const comic of comics) {
    if (!comic || !comic.assets) continue;
    for (const hash of Object.keys(comic.assets)) named.add(hash);
  }
  return named;
}

/**
 * Take the given pictures out of the store, but only the ones nothing wants.
 *
 * Call this AFTER the cast records that used the pictures were deleted: the
 * guard asks My cast what it holds, so a picture whose item is still in the bin
 * (or still in My cast) is kept. A saved comic keeps a picture too when it
 * shows it anywhere, and even when its only trace is an entry in the comic's
 * own `assets` — the comic names those bytes, so they are not ours to take
 * away, and `assetInUse()` cannot see such an entry: the map is asked directly.
 * The comic that is OPEN is asked about as well (`getOpenComic`): it is not one
 * of the saved comics, so a picture its own `assets` names would look unwanted
 * and be swept out from under the page the child is drawing on.
 *
 * The comics are read INSIDE the guard's own turn, not before it: a comic saved
 * while this sweep is waiting for the pictures lock is a comic this run must
 * see, or the sweep would delete a picture that has just been put on a page.
 * When the saved comics cannot be read at all the answer is "delete nothing":
 * an extra picture costs a little room, a lost one cannot be got back.
 *
 * The delete itself is the guard's (discardHashes), not a decision made here:
 * it runs under the browser-wide pictures lock, asks My cast and the claims a
 * save in another tab is holding, and takes only the bytes all of them agree
 * nothing wants.
 * @param {Iterable<string>} hashes
 * @param {{ assets: object, comicStore: object | null,
 *   getOpenComic?: (() => object | null | Promise<object | null>) | null }} stores
 * @returns {Promise<string[]>} the hashes that were really deleted
 */
export async function sweepFreedPictures(hashes, { assets, comicStore, getOpenComic = null } = {}) {
  const wanted = [...new Set(hashes || [])].filter((hash) => typeof hash === 'string' && hash);
  if (!wanted.length || !assets || typeof assets.delete !== 'function') return [];
  // No library to ask means no answer, and no answer means the pictures stay:
  // reading "there are no comics" into a store we were not given would delete
  // the pictures of every comic on the device.
  if (!comicStore || typeof comicStore.load !== 'function') {
    console.warn('Could not read the saved comics, so no pictures were deleted.');
    return [];
  }
  /** The comics as this run last read them, for the guard's per-hash question. */
  let latest = [];
  /** The comic that is open as the guard's turn last read it. */
  let open = null;
  /**
   * Read the comics again, inside the guard's turn: this is the fresh answer.
   * The comic that is OPEN is read here too, on every run and every retry: it
   * is not one of the saved comics, and a comic opened while this sweep waited
   * for the pictures lock would otherwise lose the picture its own `assets`
   * names.
   */
  const readUsed = async () => {
    open = typeof getOpenComic === 'function' ? await getOpenComic() : null;
    latest = await savedComics(comicStore);
    return namedHashes(open ? [...latest, open] : latest);
  };
  try {
    return await discardHashes(assets, wanted, {
      // A function, not a set: the guard asks it in the moment it deletes.
      used: readUsed,
      holds: (hash) => Boolean(open && assetInUse(open, hash))
        || latest.some((comic) => assetInUse(comic, hash)),
    });
  } catch (e) {
    // An unanswerable question keeps the bytes.
    console.warn('Could not tell whether a picture was still wanted:', e);
    return [];
  }
}

/**
 * The pictures of cast records that are gone: the ones My cast does not hold
 * any more (read after the records were deleted), and only those nothing else
 * wants. An unreadable cast means the pictures stay, the same as an unreadable
 * one keeps the guard from deleting.
 * @param {object} castStore
 * @param {Iterable<string>} hashes
 * @param {{ assets: object, comicStore: object | null, getOpenComic?: Function | null }} stores
 * @returns {Promise<string[]>}
 */
async function freePictures(castStore, hashes, { assets, comicStore, getOpenComic = null }) {
  let stillHeld;
  try {
    stillHeld = await castStore.usedHashes();
  } catch (e) {
    console.warn('Could not read My cast, so no pictures were deleted:', e);
    return [];
  }
  if (!stillHeld) return [];
  const free = [...new Set(hashes)].filter((hash) => !stillHeld.has(hash));
  return sweepFreedPictures(free, { assets, comicStore, getOpenComic });
}

/**
 * Empty the part of the bin whose BIN_DAYS are up: the records go first, then
 * the pictures nothing else wants.
 *
 * The hashes are read from the binned rows before they are deleted (a deleted
 * row cannot say which pictures it held), and are then filtered against what
 * My cast still holds — so a picture shared with an item that is still in the
 * bin, or still in My cast, is never touched, whichever store happens to be
 * registered with the guard.
 *
 * A clock that has jumped is not trusted with the bin, exactly as My comics
 * does not trust it (BIN_CLOCK_SLACK_MS): if this device's clock has moved
 * further than a laptop plausibly can since the bin was last checked — forward
 * or back — every item in the bin looks 30 days old, and throwing one away
 * cannot be undone. Nothing goes.
 *
 * A jump FORWARD also starts a `hold` (see binCheckStep): the check that saw the
 * jump cannot tell yesterday's binned item from a 30-day-old one, so neither can
 * the check after it, and nothing is purged until the hold has run out. A jump
 * back starts no hold, so the bin is never stuck by it.
 *
 * `lastOpenedAt` and `holdUntil` are what the caller read with readBinCheck();
 * left out, the stamps this device keeps are read here, so a caller that forgets
 * them cannot undo the protection.
 * @param {{ castStore: object, assets: object, comicStore: object | null,
 *   now?: number, lastOpenedAt?: number | null, holdUntil?: number,
 *   getOpenComic?: Function | null }} stores
 * @returns {Promise<string[]>} the castIds that were deleted for good
 */
export async function purgeCastBin({
  castStore, assets, comicStore, now = Date.now(), lastOpenedAt, holdUntil,
  getOpenComic = null,
} = {}) {
  if (!castStore || typeof castStore.purgeBin !== 'function') return [];
  const seen = lastOpenedAt === undefined || holdUntil === undefined ? readBinCheck() : null;
  const at = lastOpenedAt === undefined ? seen.at : lastOpenedAt;
  const hold = holdUntil === undefined ? seen.hold : holdUntil;
  if (!binCheckStep(at, now, hold).mayPurge) return [];
  const binned = await castStore.binList({ now });
  const heldBy = new Map();
  for (const row of binned) heldBy.set(row.castId, hashesIn(row));
  const gone = await castStore.purgeBin(now);
  if (!gone.length) return [];
  const freed = [];
  for (const castId of gone) {
    for (const hash of heldBy.get(castId) || []) freed.push(hash);
  }
  await freePictures(castStore, freed, { assets, comicStore, getOpenComic });
  return gone;
}

/** @returns {HTMLElement} a new element with one class and some words */
function labelled(tag, className, text) {
  const el = document.createElement(tag);
  el.className = className;
  if (text) el.textContent = text;
  return el;
}

/** @returns {HTMLButtonElement} one of the dialog's own buttons */
function actionButton(text, onClick) {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'mychars-btn';
  b.textContent = text;
  b.addEventListener('click', onClick);
  return b;
}

/** How many days a binned item has left, in words a child reads. */
function daysText(entry) {
  if (entry.waiting) return '⏳ ready to be thrown away';
  const days = Number(entry.daysLeft) || 0;
  return `📅 ${days} ${days === 1 ? 'day' : 'days'} left`;
}

/**
 * Where this device keeps the time the bin was last checked, so a clock that
 * jumped can be told apart from 30 days really going by (BIN_CLOCK_SLACK_MS,
 * the same rule My comics keeps its own bin by).
 */
const BIN_SEEN_KEY = 'comic-studio.cast-bin-checked';

/**
 * What one check of the bin may do, and what to keep for the next one
 * (finding 1). The same rule My comics keeps its own bin by (src/save/ui.js):
 * the two bins are emptied by the same clock on the same laptop.
 *
 * A clock that has moved further than a laptop plausibly can is never trusted
 * with a delete, forward or back. The dangerous one is a jump FORWARD by D:
 * every item binned before it is stamped with the old clock, so on the jumped
 * clock those items look D days older than they really are, and a purge on the
 * very next check would throw away an item binned yesterday. A baseline that
 * leapt with the clock cannot stop that — it no longer looks like a jump — so
 * the jump also starts a `hold`: BIN_MS of the jumped clock must pass before
 * anything is purged. From the moment of the jump the clock ticks at the same
 * pace as real time, so by the end of the hold every item binned before the
 * jump really is 30 days old, whenever it was binned.
 *
 * A jump BACK cannot make anything look 30 days old (a stamp in the future is
 * never expired), so it starts no hold and drops a running one: a clock that was
 * put back does not leave the bin stuck for ever.
 * @param {number | null} lastOpenedAt the baseline before this check
 * @param {number} now
 * @param {number} [holdUntil] the hold the last check left, in milliseconds
 * @returns {{ mayPurge: boolean, jumped: boolean, at: number, hold: number }}
 */
export function binCheckStep(lastOpenedAt, now, holdUntil = 0) {
  const known = typeof lastOpenedAt === 'number' && Number.isFinite(lastOpenedAt);
  const moved = known ? now - lastOpenedAt : 0;
  const forward = moved > BIN_CLOCK_SLACK_MS;
  const backward = moved < -BIN_CLOCK_SLACK_MS;
  const kept = typeof holdUntil === 'number' && Number.isFinite(holdUntil) && holdUntil > 0 ? holdUntil : 0;
  const hold = forward ? Math.max(kept, now + BIN_MS) : backward ? 0 : kept;
  return { mayPurge: !forward && !backward && now >= hold, jumped: forward || backward, at: now, hold };
}

/**
 * Where the time before which nothing may be purged is kept, beside the time of
 * the last check.
 */
const BIN_HOLD_KEY = 'comic-studio.cast-bin-hold';

/**
 * One stamp from this device's own storage, as a moment in milliseconds, or null
 * for a key this browser has never written (or cannot read).
 * @param {string} key
 * @returns {number | null}
 */
function storedTime(key) {
  try {
    const raw = globalThis.localStorage ? globalThis.localStorage.getItem(key) : null;
    const at = Number(raw);
    return raw && Number.isFinite(at) && at > 0 ? at : null;
  } catch {
    return null;
  }
}

/**
 * Every stamp this device keeps about the bin: when it was last checked, and the
 * time before which nothing may be purged. Both are the time alone, so a stamp
 * this file wrote before the hold existed is still a baseline.
 * @returns {{ at: number | null, hold: number }}
 */
function readBinCheck() {
  return { at: storedTime(BIN_SEEN_KEY), hold: storedTime(BIN_HOLD_KEY) || 0 };
}

/**
 * Record what this check taught: the time it was taken at, and the hold a clock
 * that jumped started. Both are kept — the baseline alone cannot protect the bin
 * across a jump (binCheckStep), and a baseline left behind would look like a
 * jump for ever and the bin would never be emptied again. The hold is written
 * first: a storage that took only one of them must not lose the protection.
 * @param {number} now
 * @param {number | null} [lastOpenedAt] the baseline before this check
 * @param {number} [holdUntil] the hold before this check
 */
function markBinCheck(now, lastOpenedAt = null, holdUntil = 0) {
  const step = binCheckStep(lastOpenedAt, now, holdUntil);
  try {
    if (!globalThis.localStorage) return;
    if (step.hold) globalThis.localStorage.setItem(BIN_HOLD_KEY, String(step.hold));
    else globalThis.localStorage.removeItem(BIN_HOLD_KEY);
    globalThis.localStorage.setItem(BIN_SEEN_KEY, String(step.at));
  } catch {
    // No storage: no history to keep.
  }
}

/**
 * The 🗑️ bin tab: one card per binned item with the days it has left and
 * "↩️ Put back", and "🗑️ Empty the bin" asking first.
 *
 * The pictures of an item whose days are up are swept the first time this tab
 * is shown, so a deleted item leaves for good even if the child never presses
 * "Empty the bin" — the same way My comics sweeps its bin.
 * @param {HTMLElement} container the tab's body; this call owns what is in it
 * @param {object} stores
 * @param {object} stores.castStore the My cast store (src/core/castStore.js)
 * @param {object} [stores.assets] the picture store, for the little previews
 * @param {object} [stores.comicStore] the saved comics, so their pictures stay
 * @param {() => object | null} [stores.getOpenComic] the comic that is open,
 *   which is not one of the saved comics: a picture its own `assets` names must
 *   stay, or the page the child is drawing on loses it
 * @param {() => void} [stores.onChange] called when My cast changed, so the
 *   list beside this tab can be shown again
 * @param {(text: string) => void} [stores.say] the dialog's message line
 * @returns {{ refresh: () => Promise<void> }}
 */
export function renderCastBin(container, {
  castStore, assets, comicStore, onChange, say, getOpenComic = null,
} = {}) {
  const tell = typeof say === 'function' ? say : () => {};
  const changed = typeof onChange === 'function' ? onChange : () => {};
  /** The rows as they were last read, for the buttons that act on one. */
  let rows = [];
  /** A refresh that lands after a later one must not paint over it. */
  let latest = 0;
  /** The question "are you sure?" while it is on screen, or null. */
  let asking = null;

  container.textContent = '';
  const section = document.createElement('section');
  section.className = 'mychars-cast-bin';
  section.setAttribute('aria-label', 'Bin of My cast');
  const hint = labelled('p', 'mychars-tip', `Only things in the bin are deleted after ${BIN_DAYS} days.`);
  const grid = labelled('div', 'mychars-grid');
  const empty = labelled('p', 'mychars-empty', 'The bin is empty.');
  const row = labelled('div', 'mychars-row');
  const emptyButton = actionButton('🗑️ Empty the bin', () => askEmpty());
  row.append(emptyButton);
  /** What is wrong with the store, shown instead of the list (or nothing). */
  const problem = labelled('p', 'mychars-message');
  problem.hidden = true;
  section.append(hint, problem, empty, grid, row);
  container.append(section);

  /** One card of the bin: its picture, its name, its days and "Put back". */
  function binCard(entry) {
    const card = labelled('div', 'mychars-card');
    const hash = entry.kind === 'character'
      ? (entry.poses && entry.poses[0] ? entry.poses[0].hash : '')
      : entry.hash;
    if (assets && typeof assets.url === 'function' && hash) {
      const img = document.createElement('img');
      img.className = 'mychars-thumb';
      img.alt = '';
      assets.url(hash).then((url) => {
        // The bin may have been rebuilt while the picture was on its way.
        if (url && card.isConnected) img.src = url;
      }).catch((e) => console.warn('Could not show a binned picture:', e));
      card.append(img);
    }
    card.append(labelled('span', 'mychars-name', `${KIND_WORDS[entry.kind] || 'Picture'}: ${entry.name || 'Untitled'}`));
    card.append(labelled('span', 'mychars-tip', daysText(entry)));
    const buttons = labelled('div', 'mychars-row');
    const back = actionButton('↩️ Put back', () => putBack(entry));
    back.setAttribute('aria-label', `Put ${entry.name || 'it'} back in My cast`);
    buttons.append(back);
    card.append(buttons);
    return card;
  }

  /** Paint the rows that were read, or the words that say why there are none. */
  function paint(entries, words) {
    grid.textContent = '';
    problem.hidden = !words;
    problem.textContent = words || '';
    if (words) {
      hint.hidden = true;
      grid.hidden = true;
      empty.hidden = true;
      row.hidden = true;
      return;
    }
    // The 30-day line belongs to the things in the bin, so it is only there
    // when something is: an empty bin says "The bin is empty." and nothing
    // about deleting, which used to sit under "Saved here, on this device" and
    // read as if saved things were about to go.
    hint.hidden = !entries.length;
    grid.hidden = !entries.length;
    empty.hidden = Boolean(entries.length);
    row.hidden = !entries.length;
    emptyButton.textContent = entries.length === 1
      ? '🗑️ Empty the bin (1 thing)'
      : `🗑️ Empty the bin (${entries.length} things)`;
    for (const entry of entries) grid.append(binCard(entry));
  }

  /** Take the item back out of the bin, into My cast. */
  async function putBack(entry) {
    let refused = null;
    try {
      await castStore.restore(entry.castId);
    } catch (e) {
      refused = e;
    }
    // The fix wave: restore() checks the limits, so a full kind or a full byte
    // budget refuses the item and it stays in the bin. Whether that is said
    // with a CastFullError or by leaving the stamp on, the row is read back:
    // the child must never be told an item is back when My cast refused it.
    const after = await castStore.get(entry.castId).catch(() => null);
    if (refused || (after && after.binnedAt)) {
      tell((refused && refused.message) || CAST_FULL_MESSAGE);
      // A row that has gone for good (another tab purged it, or the child
      // deleted it) is no longer in the bin this tab is showing.
      if (!after) await refresh();
      return;
    }
    if (!after) {
      tell('That is not in the bin any more.');
      await refresh();
      return;
    }
    tell(`${entry.name || 'It'} is back in My cast.`);
    changed();
    await refresh();
  }

  /** Show the question, with the count, before anything is thrown away. */
  function askEmpty() {
    if (!rows.length || asking) return;
    // What the child is looking at when the question goes up, frozen here: a
    // refresh can land while the question is on screen (another tab bins an
    // item, or this one is shown again), and the answer is about the rows that
    // were COUNTED, not about whatever is in the bin when the yes is pressed.
    const agreed = rows.map((entry) => ({
      castId: entry.castId,
      binnedAt: entry.binnedAt,
      hashes: [...hashesIn(entry)],
    }));
    const ask = labelled('div', 'mychars-ask mychars-row');
    ask.append(
      labelled('span', 'mychars-note', `Throw away ${rows.length === 1 ? 'this thing' : `all ${rows.length} things`} for good?`),
      actionButton('✔️ Yes, throw them away', () => emptyTheBin(ask, agreed)),
      actionButton('✖️ No', () => { asking = null; ask.remove(); }),
    );
    asking = ask;
    section.prepend(ask);
  }

  /**
   * The child said yes: records first, then the pictures nothing wants.
   *
   * "Empty the bin" means everything the child was asked about, whatever its
   * 30 days say, so the frozen list taken when the question was asked is
   * passed to the store and deleted in ONE transaction that checks each one's
   * `binnedAt` again. Reading the bin again here would throw away an item that
   * was binned after the question went up and was never counted.
   * @param {HTMLElement} ask the question that was answered
   * @param {{ castId: string, binnedAt: string, hashes: string[] }[]} agreed the rows as they were counted
   */
  async function emptyTheBin(ask, agreed = []) {
    asking = null;
    if (ask.isConnected) ask.remove();
    const counted = agreed.map((entry) => ({ castId: entry.castId, binnedAt: entry.binnedAt }));
    let gone;
    const freed = [];
    try {
      gone = await castStore.emptyBin(counted);
    } catch (e) {
      console.error('Could not empty the bin of My cast:', e);
      tell('The bin could not be emptied. Please try again.');
      changed();
      await refresh();
      return;
    }
    const byId = new Map(agreed.map((entry) => [entry.castId, entry]));
    for (const castId of gone) {
      const entry = byId.get(castId);
      for (const hash of (entry ? entry.hashes : [])) freed.push(hash);
    }
    if (gone.length) await freePictures(castStore, freed, { assets, comicStore, getOpenComic });
    tell(gone.length
      ? `🗑️ ${gone.length === 1 ? '1 thing is' : `${gone.length} things are`} gone for good.`
      : 'The bin was already empty.');
    changed();
    await refresh();
  }

  /** Read the bin and paint it. Asked for again after every change. */
  async function refresh() {
    const run = latest + 1;
    latest = run;
    if (!castStore || typeof castStore.binList !== 'function') {
      paint([], 'My cast cannot be opened right now. Please try again in a moment.');
      return;
    }
    // An item whose days are up leaves for good, even when nothing is pressed.
    try {
      const now = Date.now();
      const seen = readBinCheck();
      const gone = await purgeCastBin({
        castStore, assets, comicStore, getOpenComic, now, lastOpenedAt: seen.at, holdUntil: seen.hold,
      });
      markBinCheck(now, seen.at, seen.hold);
      if (gone.length) changed();
    } catch (e) {
      console.warn('Could not sweep the bin of My cast:', e);
    }
    let entries;
    try {
      entries = await castStore.binList();
    } catch (e) {
      console.error('Could not read the bin of My cast:', e);
      if (run === latest) paint([], 'The bin could not be read. Please try again.');
      return;
    }
    if (run !== latest) return;
    rows = entries;
    paint(entries, '');
  }

  refresh();
  return { refresh };
}

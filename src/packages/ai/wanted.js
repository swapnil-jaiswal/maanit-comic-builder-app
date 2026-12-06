/**
 * The "is this picture still wanted?" rule (M5 review fix 2).
 *
 * "Use it" reads the held picture, decodes it and maybe shrinks it, which takes
 * a moment. The dialog can close, the comic can be replaced or the page can
 * change while that happens, and a cancelled picture must never appear on the
 * page. So the answer is captured up front as a plain ticket, and the ticket is
 * checked again after every await.
 *
 * Plain data only: no DOM, no Fabric and no editor, so it can be unit-tested in
 * the node environment (docs/FORMAT.md).
 */

/**
 * @typedef {object} AddTicket
 * @property {object | null} comic  the comic that was on screen
 * @property {string | null} pageId the page the child was looking at
 * @property {object | null} blob   the exact picture that was held
 * @property {number} token         bumped whenever the panel is torn down or reused
 */

/**
 * @typedef {object} AddState
 * @property {object | null} comic
 * @property {string | null} pageId
 * @property {object | null} blob
 * @property {number} token
 */

/**
 * Take a ticket before the first await of "Use it".
 * @param {object | null} comic
 * @param {{ id?: string } | null} page
 * @param {object | null} blob
 * @param {number} token
 * @returns {AddTicket}
 */
export function takeTicket(comic, page, blob, token) {
  const pageId = page && typeof page.id === 'string' ? page.id : null;
  return { comic: comic || null, pageId, blob: blob || null, token };
}

/**
 * True only when nothing has changed since the ticket was taken: the same
 * panel generation, the same comic, the same page and the same picture.
 * @param {AddTicket} asked
 * @param {AddState} now
 * @returns {boolean}
 */
export function stillWanted(asked, now) {
  if (!asked || !now) return false;
  if (!asked.comic || !asked.blob || !asked.pageId) return false;
  if (asked.token !== now.token) return false;
  if (asked.comic !== now.comic) return false;
  if (asked.pageId !== now.pageId) return false;
  return asked.blob === now.blob;
}

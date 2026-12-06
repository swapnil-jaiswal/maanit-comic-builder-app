/**
 * publication.json: the little note that tells the gallery what this folder
 * is (plan B7). It names no project file, no picture bytes and no characters,
 * only what a visitor may see.
 */

/**
 * A date as YYYY-MM-DD, in the family's own timezone (that is the day the
 * child pressed Publish). A broken Date falls back to today.
 * @param {Date} [date]
 * @returns {string}
 */
export function isoDate(date) {
  const when = date instanceof Date && !Number.isNaN(date.getTime()) ? date : new Date();
  const pad = (n) => (n < 10 ? `0${n}` : String(n));
  return `${when.getFullYear()}-${pad(when.getMonth() + 1)}-${pad(when.getDate())}`;
}

/**
 * The text of publication.json.
 * @param {{ title?: string, credit?: string, pages?: number, date?: Date }} info
 * @returns {string}
 */
export function publicationJson({ title, credit, pages, date } = {}) {
  const count = Math.floor(Number(pages));
  const doc = {
    format: 'comic-studio-publication',
    version: 1,
    title: String(title === undefined || title === null ? '' : title),
    credit: String(credit === undefined || credit === null ? '' : credit),
    pages: Number.isFinite(count) && count > 0 ? count : 0,
    published: isoDate(date),
  };
  return `${JSON.stringify(doc, null, 2)}\n`;
}

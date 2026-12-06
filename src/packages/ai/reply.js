/**
 * Checking the Worker's reply (plan B11): a plain module so it can be unit
 * tested without a browser.
 *
 * The Worker always answers with "data:image/jpeg;base64," + the payload. A
 * charset parameter is accepted too ("data:image/jpeg;charset=utf-8;base64,").
 * Anything longer than MAX_IMAGE_CHARS is refused before it is decoded, so a
 * strange reply cannot fill the old laptop's memory.
 */

/** Longest image string the panel will decode. */
export const MAX_IMAGE_CHARS = 8000000;

/** The reply prefix the Worker always uses. */
export const JPEG_PREFIX = 'data:image/jpeg;base64,';

/**
 * @param {unknown} value
 * @returns {boolean} true for a data URL of a JPEG or PNG
 */
export function isImageReply(value) {
  if (typeof value !== 'string' || !value) return false;
  if (value.length > MAX_IMAGE_CHARS) return false;
  return /^data:image\/(?:jpeg|jpg|png)(?:;[^,]*)?base64,/i.test(value);
}

/**
 * The base64 payload of a data URL, without the header.
 * @param {string} dataUrl
 * @returns {string}
 */
export function payloadOf(dataUrl) {
  const comma = typeof dataUrl === 'string' ? dataUrl.indexOf(',') : -1;
  return comma < 0 ? '' : dataUrl.slice(comma + 1);
}

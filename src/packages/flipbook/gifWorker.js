/**
 * The GIF worker (plan H4, section 8.2).
 *
 * Vite bundles this file as a classic script; it uses the same encoder code as
 * the page-thread fallback (./gifEncode.js). One frame is in flight at a time:
 * the page sends 'frame' and waits for 'frame-done' before sending the next,
 * so at most one pixel buffer and one indexed copy exist at once on this side.
 *
 * In:  { type: 'start', width, height, palette, repeat }
 *      { type: 'frame', pixels: ArrayBuffer (transferred), delay }
 *      { type: 'finish' }
 * Out: { type: 'ready' } | { type: 'frame-done' } | { type: 'done', bytes } | { type: 'error', message }
 */
import { createGifWriter } from './gifEncode.js';

/** @type {ReturnType<typeof createGifWriter>|null} */
let writer = null;

/**
 * @param {Error|string} error
 * @returns {string}
 */
function messageOf(error) {
  if (error && typeof error.message === 'string') return error.message;
  return String(error);
}

self.onmessage = (event) => {
  const message = (event && event.data) || {};
  try {
    if (message.type === 'start') {
      writer = createGifWriter({
        width: message.width,
        height: message.height,
        palette: message.palette,
        repeat: message.repeat,
      });
      self.postMessage({ type: 'ready' });
      return;
    }
    if (message.type === 'frame') {
      if (!writer) throw new Error('No GIF was started.');
      const pixels = new Uint8ClampedArray(message.pixels);
      writer.addFrame(pixels, message.delay);
      self.postMessage({ type: 'frame-done' });
      return;
    }
    if (message.type === 'finish') {
      if (!writer) throw new Error('No GIF was started.');
      const bytes = writer.finish();
      writer = null;
      self.postMessage({ type: 'done', bytes: bytes.buffer }, [bytes.buffer]);
      return;
    }
    throw new Error(`Unknown message: ${message.type}`);
  } catch (error) {
    writer = null;
    self.postMessage({ type: 'error', message: messageOf(error) });
  }
};

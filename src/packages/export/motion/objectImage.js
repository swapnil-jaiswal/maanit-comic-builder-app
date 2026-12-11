/**
 * One moving thing, drawn on its own (C2, private to the motion layer).
 *
 * The Read viewer draws the page without its moving things, then draws each of
 * them once on a layer above (motion/layer.js). A thing drawn there must have a
 * see-through background, or its own white page would hide the page under it:
 * this file puts the app's own renderer on a transparent Fabric canvas the size
 * of the thing, shifted so its box sits at 0, 0, and hands back a PNG.
 *
 * Everything in page units in, page units out; `scale` only changes how many
 * pixels the PNG has. Nothing here touches the comic.
 */
import * as fabric from 'fabric';
import { ensureFonts } from '../../../core/fonts.js';
import { buildObject, renderContext } from '../../../canvas/page.js';

/** @param {unknown} value @returns {number} */
function num(value) {
  const number = Number(value);
  return Number.isFinite(number) ? number : 0;
}

/**
 * The rectangle an object covers in page units once it is turned about its
 * top-left corner — the same corner Fabric.js turns about (the maths of
 * panels/effective.js), with a speech bubble's tail included so a tail is never
 * cut off.
 * @param {object} object
 * @returns {{ x: number, y: number, w: number, h: number }}
 */
export function boxOf(object) {
  const w = num(object.w);
  const h = num(object.h);
  const x = num(object.x);
  const y = num(object.y);
  const rad = (num(object.rotation) * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  /** @type {number[]} */
  const xs = [];
  /** @type {number[]} */
  const ys = [];
  for (const [px, py] of [[0, 0], [w, 0], [w, h], [0, h]]) {
    xs.push(x + px * cos - py * sin);
    ys.push(y + px * sin + py * cos);
  }
  const tail = object && object.tail;
  if (tail && Number.isFinite(Number(tail.x)) && Number.isFinite(Number(tail.y))) {
    xs.push(x + num(tail.x) * cos - num(tail.y) * sin);
    ys.push(y + num(tail.x) * sin + num(tail.y) * cos);
  }
  const minX = Math.min(...xs);
  const minY = Math.min(...ys);
  return { x: minX, y: minY, w: Math.max(...xs) - minX, h: Math.max(...ys) - minY };
}

/**
 * Draw one object on a see-through canvas the size of its box.
 * @param {object} comic
 * @param {object} object
 * @param {{ assets?: object | null, scale?: number }} [opts]
 * @returns {Promise<null | { url: string, box: { x: number, y: number, w: number, h: number } }>}
 *   null when this browser (or a test page) cannot make a picture at all.
 */
export async function renderObjectImage(comic, object, { assets = null, scale = 1 } = {}) {
  const box = boxOf(object);
  const s = Number(scale) > 0 ? Number(scale) : 1;
  const width = Math.max(1, Math.round(box.w * s));
  const height = Math.max(1, Math.round(box.h * s));
  const element = document.createElement('canvas');
  // A test page (jsdom) or a browser without 2d canvases can draw nothing: no
  // picture, and the caller keeps the finished still page.
  if (typeof element.getContext !== 'function' || !element.getContext('2d')) return null;
  // No page under it: a transparent canvas, so the still page shows through.
  const canvas = new fabric.StaticCanvas(element, {
    width,
    height,
    enableRetinaScaling: false,
    renderOnAddRemove: false,
  });
  try {
    canvas.setZoom(s);
    const ctx = renderContext(comic, assets);
    if (object.font) await ensureFonts([object.font]);
    // Shifted so the box's top-left corner is the canvas's 0, 0; the turn and
    // the flips come along with the object unchanged.
    const picture = await buildObject({ ...object, x: num(object.x) - box.x, y: num(object.y) - box.y }, ctx);
    canvas.add(picture);
    canvas.renderAll();
    return { url: canvas.toDataURL({ format: 'png', multiplier: 1 }), box };
  } finally {
    await canvas.dispose().catch(() => false);
    element.width = 0;
    element.height = 0;
  }
}

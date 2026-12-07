/**
 * Build the Fabric objects for one page, for the live canvas and for export.
 * Coordinates are page units; the caller sets the zoom.
 */
import * as fabric from 'fabric';
import { renderers, pageLayers } from '../core/renderers.js';
import { fontFamily } from '../core/fonts.js';
import { isPanelColour } from '../packages/panels/isColour.js';
import { fixedGroup, replaceGroupParts } from './fixedGroup.js';
import { isTouchScreen } from './gestures.js';

// Every object is placed by its top-left corner, matching the comic format.
fabric.FabricObject.ownDefaults.originX = 'left';
fabric.FabricObject.ownDefaults.originY = 'top';
// Big, easy-to-grab handles for a child using a mouse (plan B4). On a touch
// screen the drawn handle stays small (24 px, so four dots do not cover a
// little sticker) and only the area a finger may hit grows to the 44 px a
// fingertip needs (`touchCornerSize`). The mouse laptop keeps exactly the
// handles it has today.
const TOUCH = isTouchScreen();
Object.assign(fabric.InteractiveFabricObject.ownDefaults, {
  cornerSize: TOUCH ? 24 : 22,
  touchCornerSize: TOUCH ? 44 : 34,
  transparentCorners: false,
  cornerColor: '#2f6fdf',
  cornerStrokeColor: '#ffffff',
  cornerStyle: 'circle',
  borderColor: '#2f6fdf',
  borderScaleFactor: 2.5,
  padding: 6,
  // Dragging a handle past the other side must not flip the object, since
  // the flip would not be saved (flips have their own button later).
  lockScalingFlip: true,
});

/**
 * @param {object} comic
 * @param {object | null} assets
 * @returns {import('../core/renderers.js').RenderContext}
 */
export function renderContext(comic, assets) {
  return {
    fabric,
    assets,
    comic,
    fontFamily,
    fixedGroup,
    replaceGroupParts,
    packUrl: (ref) => `${import.meta.env.BASE_URL}packs/${ref.split('/')[0]}/`,
  };
}

/**
 * The white page plus every registered page layer (panel frames, title bar,
 * narration...). Drawn under all objects and never selectable.
 */
export function buildDecorations(comic, page, ctx) {
  const { width, height } = comic.page;
  const out = [new fabric.Rect({ left: 0, top: 0, width, height, fill: '#ffffff' })];
  for (const layer of pageLayers.list()) {
    try {
      out.push(...layer.build(page, ctx));
    } catch (e) {
      console.error(`Page layer "${layer.id}" failed:`, e);
    }
  }
  for (const fo of out) fo.set({ selectable: false, evented: false });
  return out;
}

/** Shown for an object type whose package has not registered a renderer yet. */
function placeholder(object) {
  return new fabric.Group(
    [
      new fabric.Rect({ left: 0, top: 0, width: object.w, height: object.h, fill: '#f0f0f0', stroke: '#888888', strokeDashArray: [12, 8] }),
      new fabric.FabricText(object.type, { left: 10, top: 10, fontSize: 28, fill: '#666666' }),
    ],
    { subTargetCheck: false },
  );
}

/**
 * Put a Fabric object where the model says. Renderers draw at w x h.
 *
 * A panel colour is not something the child added: it belongs to its panel, so
 * it is drawn like a page layer — never selectable, never taking a click. If
 * it could be picked, the object bar would offer to Unlock or copy it (both of
 * which break it), and box-selecting inside the panel would catch it instead
 * of the objects on top.
 */
export function applyGeometry(fo, object) {
  const colour = isPanelColour(object);
  fo.set({
    left: object.x,
    top: object.y,
    angle: object.rotation,
    flipX: object.flipX,
    flipY: object.flipY,
    scaleX: 1,
    scaleY: 1,
    lockMovementX: object.locked,
    lockMovementY: object.locked,
    lockScalingX: object.locked,
    lockScalingY: object.locked,
    lockRotation: object.locked,
    hasControls: !object.locked,
    selectable: !colour,
    evented: !colour,
  });
  fo.setCoords();
}

/**
 * The model patch after the user moved, resized or turned a Fabric object.
 * @returns {object}
 */
export function geometryPatch(fo, object) {
  const patch = {
    x: round(fo.left),
    y: round(fo.top),
    w: Math.max(1, round(fo.width * fo.scaleX)),
    h: Math.max(1, round(fo.height * fo.scaleY)),
    rotation: round(fo.angle % 360),
  };
  const renderer = renderers.get(object.type);
  if (renderer && renderer.toPatch) Object.assign(patch, renderer.toPatch(fo, { ...object, ...patch }));
  return patch;
}

/**
 * @param {object} object a format v1 object
 * @param {import('../core/renderers.js').RenderContext} ctx
 */
export async function buildObject(object, ctx) {
  const renderer = renderers.get(object.type);
  let fo;
  try {
    fo = renderer ? await renderer.create(object, ctx) : placeholder(object);
  } catch (e) {
    console.error(`Could not draw ${object.type} ${object.id}:`, e);
    fo = placeholder(object);
  }
  fo.comicId = object.id;
  applyGeometry(fo, object);
  return fo;
}

/**
 * Update an existing Fabric object in place.
 * @returns {boolean} false if it must be rebuilt with buildObject()
 */
export function updateObject(fo, object, ctx) {
  const renderer = renderers.get(object.type);
  if (!renderer || !renderer.update) return false;
  // A resize must redraw at the new size, so geometry-only fast paths are
  // fine only when w and h did not change.
  try {
    if (renderer.update(fo, object, ctx) === 'rebuild') return false;
  } catch (e) {
    console.error(`Could not update ${object.type} ${object.id}:`, e);
    return false;
  }
  applyGeometry(fo, object);
  return true;
}

function round(n) {
  return Math.round(n * 10) / 10;
}

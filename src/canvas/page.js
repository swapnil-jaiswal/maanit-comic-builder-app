/**
 * Build the Fabric objects for one page, for the live canvas and for export.
 * Coordinates are page units; the caller sets the zoom.
 */
import * as fabric from 'fabric';
import { renderers, pageLayers } from '../core/renderers.js';
import { fontFamily } from '../core/fonts.js';
import { isPanelColour } from '../packages/panels/isColour.js';
import { effectivePanels } from '../packages/panels/effective.js';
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

/** The drawn size of a handle, and the finger target around it, in pixels. */
export const HANDLE = Object.freeze({ corner: 24, touch: 44, mouseCorner: 22, mouseTouch: 34 });
/** The air a handle keeps between itself and the object when it stands off. */
export const HANDLE_GAP = 4;
/**
 * How narrow an object must be on screen before its handles stand off it:
 * three fingertip targets across (`touchCornerSize` each). Any narrower and
 * four dots on its corners hide most of the artwork.
 */
export const SMALL_ON_SCREEN = 3 * HANDLE.touch;
/** The padding an object has had all along, and keeps when it is big enough. */
export const PADDING = 6;
/**
 * The line every panel is drawn with, in page units. The panels page layer
 * (packages/panels) draws it under the objects, which leaves its inner half
 * hidden behind a background picture; a background picture therefore paints
 * the very same line on its own edge. One set of numbers, so the two can
 * never drift apart.
 */
export const PANEL_LINE = Object.freeze({ colour: '#000000', width: 8 });

Object.assign(fabric.InteractiveFabricObject.ownDefaults, {
  cornerSize: TOUCH ? HANDLE.corner : HANDLE.mouseCorner,
  touchCornerSize: TOUCH ? HANDLE.touch : HANDLE.mouseTouch,
  transparentCorners: false,
  cornerColor: '#2f6fdf',
  cornerStrokeColor: '#ffffff',
  cornerStyle: 'circle',
  borderColor: '#2f6fdf',
  borderScaleFactor: 2.5,
  padding: PADDING,
  // Dragging a handle past the other side must not flip the object, since
  // the flip would not be saved (flips have their own button later).
  lockScalingFlip: true,
});

/**
 * How far the handles stand off an object's box, in screen pixels (fabric adds
 * this padding around the box and puts each handle on the padded corner).
 *
 * A mouse keeps the 6 px it has always had, so the laptop is untouched. On a
 * touch screen a small object gets its handles moved clear of its box instead:
 * a drawn handle reaches `cornerSize / 2` (12 px) back towards the object from
 * where it is centred, so a padding of 12 px + a small gap puts every dot
 * wholly outside the artwork, and the child can see the sticker they are
 * turning. A big object keeps the 6 px, where the dots only sit on its corners
 * and there is plenty of it left to see.
 *
 * @param {number} screenWidth the object's width as drawn, in screen pixels
 * @param {number} screenHeight the object's height as drawn, in screen pixels
 * @param {boolean} [touch] touch screen or mouse; defaults to this device
 * @returns {number} padding in screen pixels
 */
export function handlePadding(screenWidth, screenHeight, touch = TOUCH) {
  if (!touch) return PADDING;
  const across = Math.min(Math.abs(screenWidth), Math.abs(screenHeight));
  return across < SMALL_ON_SCREEN ? HANDLE.corner / 2 + HANDLE_GAP : PADDING;
}

/**
 * An object's size as the child sees it, in screen pixels: its own box times
 * its scale times the canvas zoom.
 * @param {import('fabric').FabricObject} fo
 * @returns {{ width: number, height: number }}
 */
export function screenSize(fo) {
  const canvas = fo.canvas;
  const zoom = canvas && typeof canvas.getZoom === 'function' ? canvas.getZoom() : 1;
  return {
    width: Math.abs(fo.width * fo.scaleX) * zoom,
    height: Math.abs(fo.height * fo.scaleY) * zoom,
  };
}

/**
 * Let the screen, not a fixed number, decide how far this object's handles
 * stand off it (plan item: phone grab-dots). Fabric reads `padding` every time
 * it places a handle and every time it draws the box, so one getter keeps the
 * dots where a finger can see, and hit, them through a move, a resize and a
 * pinch alike. A mouse keeps the plain number, and the laptop is untouched.
 *
 * @param {import('fabric').FabricObject} fo
 */
function keepHandlesClear(fo) {
  if (!TOUCH) return;
  Object.defineProperty(fo, 'padding', {
    configurable: true,
    enumerable: true,
    get() {
      if (this._paddingOverride !== undefined) return this._paddingOverride;
      const { width, height } = screenSize(this);
      return handlePadding(width, height, true);
    },
    /** An explicit padding still wins, as it would on the plain property. */
    set(value) {
      this._paddingOverride = value;
    },
  });
}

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
  keepHandlesClear(fo);
  applyGeometry(fo, object);
  keepPanelLine(fo, object, ctx);
  return fo;
}

/** Where a comic's objects live, so one object's page can be found by its id. */
const pageIndex = new WeakMap();

/**
 * The page of this comic that holds the object with this id, or null. Built
 * once per comic and rebuilt when an object is new to it, so a render of many
 * objects costs one look-up each.
 * @param {object} comic
 * @param {string} id
 * @returns {object | null}
 */
function pageOfObject(comic, id) {
  if (!comic || !Array.isArray(comic.pages) || typeof id !== 'string') return null;
  let index = pageIndex.get(comic);
  let page = index && index.get(id);
  if (!page) {
    index = new Map();
    for (const each of comic.pages) {
      for (const object of each.objects || []) {
        if (typeof object.id === 'string') index.set(object.id, each);
      }
    }
    pageIndex.set(comic, index);
    page = index.get(id) || null;
  }
  return page;
}

/**
 * The panel frame a picture covers exactly, when it is a panel's background:
 * the panel's own box, not turned. Anything else — a picture moved a little,
 * a picture over two panels — is an ordinary object and gets no line of its
 * own.
 * @param {object} object
 * @param {import('../core/renderers.js').RenderContext} ctx
 * @returns {{ id: string | null, x: number, y: number, w: number, h: number } | null}
 */
export function backgroundFrame(object, ctx) {
  if (!object || object.type !== 'image') return null;
  if (Number(object.rotation) % 360 !== 0) return null;
  const page = pageOfObject(ctx.comic, object.id);
  if (!page) return null;
  const same = (a, b) => Number.isFinite(a) && Math.abs(a - b) <= 0.5;
  const frame = effectivePanels(ctx.comic, page).find((f) =>
    same(f.x, object.x) && same(f.y, object.y) && same(f.w, object.w) && same(f.h, object.h));
  if (!frame) return null;
  if (typeof object.panelId === 'string' && frame.id && frame.id !== object.panelId) return null;
  return frame;
}

/** The object's own paint, for objects that also draw their panel's line. */
const savedPaint = new WeakMap();

/**
 * Paint the panel's line on the edge of a background picture, after the
 * picture and inside the object's own render. That puts it above the picture
 * and below every object drawn later, as the panel line should be, without a
 * second object taking clicks, being saved, or being exported on its own.
 * @param {CanvasRenderingContext2D} context
 * @param {number} width
 * @param {number} height
 */
function paintPanelLine(context, width, height) {
  context.save();
  context.strokeStyle = PANEL_LINE.colour;
  context.lineWidth = PANEL_LINE.width;
  context.strokeRect(-width / 2, -height / 2, width, height);
  context.restore();
}

/**
 * Give this Fabric object the panel line when the model says it is a panel's
 * background, and take it away when it no longer is (the child moved it, or
 * another page's render reused the object).
 * @param {import('fabric').FabricObject} fo
 * @param {object} object
 * @param {import('../core/renderers.js').RenderContext} ctx
 */
export function keepPanelLine(fo, object, ctx) {
  const wanted = Boolean(backgroundFrame(object, ctx));
  const paint = savedPaint.get(fo);
  if (wanted === Boolean(paint)) return;
  if (!wanted) {
    fo.drawObject = paint;
    savedPaint.delete(fo);
    return;
  }
  // An object does not always paint itself with _render(): a picture is a
  // group of one image, and a group paints its children instead. drawObject()
  // is the step every object goes through, so the line goes there, after the
  // object's own paint and before the next object's.
  const own = fo.drawObject.bind(fo);
  savedPaint.set(fo, own);
  fo.drawObject = function drawWithPanelLine(context, forClipping, cache) {
    own(context, forClipping, cache);
    if (!forClipping) paintPanelLine(context, this.width, this.height);
  };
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
  keepPanelLine(fo, object, ctx);
  return true;
}

function round(n) {
  return Math.round(n * 10) / 10;
}

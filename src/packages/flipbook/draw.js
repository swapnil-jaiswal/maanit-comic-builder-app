/**
 * Drawing a flipbook frame with plain Canvas 2D (no Fabric.js).
 *
 * The studio's stage, the viewer, the GIF export and the still picture on the
 * page all draw frames through these functions, so a frame looks the same
 * everywhere. Points are whole numbers on the fixed STAGE (1000 x 750); `fit`
 * says where that stage sits inside the canvas being drawn on.
 *
 * Every frame is drawn straight from its strokes: no frame pictures are kept
 * in memory (plan section 7).
 */
import { STAGE } from '../../format/flipbook.js';

/** The light blue of the previous frame's ghost (plan section 5.1). */
export const GHOST_COLOR = '#64b5f6';
/** How faint the ghost is: about 30% (plan section 5.1). */
export const GHOST_ALPHA = 0.3;

/**
 * Fit the 4:3 stage inside a box without stretching it: the stage keeps its
 * shape, is as large as the box allows, and is centred (letterboxed), so a
 * box of any shape gets bars on the long side.
 * @param {number} boxW
 * @param {number} boxH
 * @returns {{ x: number, y: number, scale: number, width: number, height: number }}
 */
export function fitStage(boxW, boxH) {
  const scale = Math.min(boxW / STAGE.width, boxH / STAGE.height);
  const width = STAGE.width * scale;
  const height = STAGE.height * scale;
  return { x: (boxW - width) / 2, y: (boxH - height) / 2, scale, width, height };
}

/**
 * Draw one frame into a canvas context, clipped at the stage edge.
 *
 * `color` overrides every stroke's own colour (the ghost), `alpha` fades the
 * whole drawing, and `paper` paints a background first, which the GIF needs.
 * Without `paper` the bars beside the stage stay see-through.
 *
 * @param {CanvasRenderingContext2D} ctx
 * @param {object | null} frame `{ strokes: [{ color, width, points }] }`
 * @param {{ x: number, y: number, scale: number, width: number, height: number }} fit
 * @param {{ color?: string | null, alpha?: number, paper?: string | null }} [options]
 */
export function drawFrame(ctx, frame, fit, { color = null, alpha = 1, paper = null } = {}) {
  ctx.save();
  if (paper) {
    ctx.fillStyle = paper;
    ctx.fillRect(fit.x, fit.y, fit.width, fit.height);
  }
  ctx.beginPath();
  ctx.rect(fit.x, fit.y, fit.width, fit.height);
  ctx.clip();
  ctx.globalAlpha = alpha;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  const strokes = frame && Array.isArray(frame.strokes) ? frame.strokes : [];
  for (const stroke of strokes) {
    if (!stroke || !Array.isArray(stroke.points) || stroke.points.length < 2) continue;
    const pts = stroke.points;
    const lineWidth = Math.max(0.5, (Number(stroke.width) || 1) * fit.scale);
    const ink = color || stroke.color || '#000000';
    ctx.lineWidth = lineWidth;
    if (pts.length === 2) {
      // A single pair is a dot: a filled circle with the stroke's width as its diameter.
      ctx.beginPath();
      ctx.arc(fit.x + pts[0] * fit.scale, fit.y + pts[1] * fit.scale, lineWidth / 2, 0, 2 * Math.PI);
      ctx.fillStyle = ink;
      ctx.fill();
      continue;
    }
    ctx.beginPath();
    ctx.moveTo(fit.x + pts[0] * fit.scale, fit.y + pts[1] * fit.scale);
    for (let i = 2; i + 1 < pts.length; i += 2) {
      ctx.lineTo(fit.x + pts[i] * fit.scale, fit.y + pts[i + 1] * fit.scale);
    }
    ctx.strokeStyle = ink;
    ctx.stroke();
  }
  ctx.restore();
}

/**
 * Draw the previous frame faintly and blue, to guide the next drawing.
 * @param {CanvasRenderingContext2D} ctx
 * @param {object | null} frame
 * @param {{ x: number, y: number, scale: number, width: number, height: number }} fit
 */
export function drawGhost(ctx, frame, fit) {
  drawFrame(ctx, frame, fit, { color: GHOST_COLOR, alpha: GHOST_ALPHA });
}

/**
 * How big to draw a still picture of a w x h box: the box's own shape, scaled
 * down until its longest side is at most `maxSide`, and never smaller than one
 * pixel a side.
 * @param {number} w
 * @param {number} h
 * @param {number} maxSide
 * @returns {{ width: number, height: number }}
 */
export function posterSize(w, h, maxSide) {
  const width0 = Math.max(0, Number(w) || 0);
  const height0 = Math.max(0, Number(h) || 0);
  const longest = Math.max(width0, height0);
  const k = longest > maxSide ? maxSide / longest : 1;
  return {
    width: Math.max(1, Math.round(width0 * k)),
    height: Math.max(1, Math.round(height0 * k)),
  };
}

/**
 * Mirror for the drawing tool (wave 18, piece 18): plan 2.6, "🪞 Mirror".
 *
 * A drawing's points live in a 0 to 1000 box, so a left-right mirror is
 * x -> 1000 - x: the line's own frame, not the page. The mirrored stroke is
 * stored as a second ordinary stroke, so a mirror costs every stroke twice
 * and the point limit counts it (session.planStroke checks both together).
 */

/** A drawing's own width in points space. */
export const MIRROR_SIDE = 1000;

/** The mirror line in a drawing's own frame: the middle of its box. */
export const MIRROR_CENTRE = MIRROR_SIDE / 2;

/**
 * Flip a flat point list left to right about a vertical line.
 * @param {number[]} points flat [x, y, ...] array
 * @param {number} [centre] the line to flip about, default 500 (x 100 -> 900)
 * @returns {number[]} a new flat array
 */
export function mirrorPoints(points, centre = MIRROR_CENTRE) {
  const out = points.slice();
  for (let i = 0; i + 1 < out.length; i += 2) out[i] = 2 * centre - out[i];
  return out;
}

/**
 * The same stroke, mirrored left to right. Colour, width and fill come along;
 * anything else the tool puts on a stroke does too.
 * @param {{ color: string, width: number, points: number[], fill?: string }} stroke
 * @param {number} [centre] the line to flip about, default 500
 * @returns {{ color: string, width: number, points: number[], fill?: string }}
 */
export function mirrorStroke(stroke, centre = MIRROR_CENTRE) {
  const out = { ...stroke, points: mirrorPoints(stroke.points, centre) };
  // The format drops a default fill; a stroke without one stays without one.
  if (stroke.fill === undefined) delete out.fill;
  return out;
}

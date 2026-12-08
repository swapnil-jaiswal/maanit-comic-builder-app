/**
 * Editable words over the bubbles (Word export, piece docx-c).
 *
 * The page picture keeps the words baked into it: they are drawn by the same
 * renderer as "Save PDF", so a page can never drift. This optional mode adds a
 * second layer on top of it. Over each bubble's and caption's text area sits an
 * anchored Word text box, filled with that bubble's own fill colour and with no
 * outline, holding the same words as live text. If an app keeps the box, the
 * child or the grown-up can correct a word in place; if it drops the box, the
 * baked words still show and the page still reads. Nothing is lost either way,
 * which is what makes this safe to offer.
 *
 * Nothing about the page is re-derived here. A bubble's inner rectangle is
 * `textBox()` from packages/bubbles/shape.js, a caption's is `captionTextBox()`
 * from packages/captions/words.js, and the size the words are drawn at is
 * `fontSizeFor()` from core/textFit.js against the very rule its renderer
 * passes — so the box sits where the words are, not where a second guess says
 * they should be.
 *
 * Where the picture sits on the sheet is docx-a's business: writer.js fits the
 * page into the text area and hands the hook the picture's size in EMU, where
 * its top-left corner is on the sheet, the paper it used and the comic page's
 * size in page units. The paper is no longer guessed: if a hand-made box says
 * nothing about it, `planLayout()` is asked for each paper in turn and the one
 * that reproduces that picture exactly is kept, so this file and the writer
 * still cannot disagree.
 *
 * Only upright text is covered. A rotated or flipped object keeps its baked
 * words: its text area is no longer an axis-aligned rectangle on the sheet, and
 * an overlay box that cannot follow the letters would only put words on top of
 * words. A sound word is skipped for a different reason: its box is invisible,
 * its letters are painted a bright colour with a thick outline, and the art
 * behind it is the drawing itself, so there is no fill colour to hide behind.
 *
 * Pure: no DOM, no Fabric.js, no zip. The XML is text, like ooxml.js, and is
 * unit tested as text.
 */

import { fontSizeFor } from '../../core/textFit.js';
import { fontFamily } from '../../core/fonts.js';
import { bubbleTextRule, textBox } from '../bubbles/shape.js';
import { captionTextBox, captionTextRule } from '../captions/words.js';
import { estimateTextWidth } from '../shapes/overflow.js';
import {
  EMU_PER_TWIP, MARGIN_TWIPS, WPS_NS, escapeXml, isRtl,
} from './ooxml.js';
import { planLayout } from './writer.js';

/**
 * The font these boxes ask for when the object's own stack names no font Word
 * has: Comic Sans MS, which every copy of Word installs, and which is already
 * the face the app's own fallback stack names after its web font.
 */
export const OVERLAY_FONT = 'Comic Sans MS';

/**
 * The families Word itself installs, lower case: the handful of faces both
 * Office for Windows and Office for Mac bring with them.
 *
 * The app draws with web fonts it ships — "Comic Neue" and the look fonts'
 * first names — and Word has none of them. Writing one of those names in
 * w:rFonts would not show that face: Word would substitute one of its own
 * choosing, at a width nobody measured, and the words in the box would no
 * longer sit where the words in the picture do. So a box asks for the first
 * family of the object's stack that Word really has, and only that.
 *
 * Measuring is untouched by this: the boxes are still fitted with the measure
 * the page was drawn with (the button's canvas measure per font family), so
 * each box is the size of the words in the picture whoever ends up drawing
 * them on the sheet.
 */
const WORD_FONTS = new Set([
  'arial', 'arial black', 'calibri', 'cambria', 'comic sans ms', 'courier new',
  'georgia', 'impact', 'times new roman', 'trebuchet ms', 'verdana',
]);

/**
 * The font a box asks for: the first family of the object's own stack — the
 * app's registry (`core/fonts.js`), whose stack names the face the page was
 * drawn with and its fallbacks after it — that Word installs. A stack with no
 * such family in it (the default comic stack starts with the web font Comic
 * Neue, and the hand stack with Segoe Print) gives OVERLAY_FONT, as does an
 * object that names no font at all.
 * @param {object | null | undefined} object
 * @returns {string}
 */
export function fontOf(object) {
  const stack = typeof object === 'object' && object ? fontFamily(object.font) : fontFamily(undefined);
  const families = String(stack || '')
    .split(',')
    .map((family) => family.trim().replace(/^["']|["']$/g, '').trim())
    .filter(Boolean);
  for (const family of families) {
    if (WORD_FONTS.has(family.toLowerCase())) return family;
  }
  return OVERLAY_FONT;
}

/**
 * How much smaller the words are set than the renderer draws them: 5% off the
 * fitted size, so Word's own wrapping has slack and a word is never clipped by
 * a width Fabric measured and Word measured a hair wider.
 */
export const OVERLAY_SHRINK = 0.95;

/**
 * A bold comic face is about this much wider than the plain one, so a bold
 * bubble is fitted at a slightly smaller size and its words still fit.
 */
const BOLD_WIDEN = 1.06;

/**
 * The ids these boxes use. Word wants every wp:docPr id in a document to be its
 * own; docx-a numbers the page pictures from 1, so the overlays start well
 * clear of any page count (LIMITS.maxPages is 60) and give each page a block of
 * its own (LIMITS.maxObjectsPerPage is 200).
 */
export const OVERLAY_ID_BASE = 1000000;
/** Ids per page: room for every object a page may hold, and then some. */
const IDS_PER_PAGE = 1000;

/** Where the overlay boxes sit in the drawing order, above the picture. */
const RELATIVE_HEIGHT_BASE = 251658240;

/** The caption renderer's clearance from torn paper teeth, in page units. */
const TORN_PAPER_INSET = 12;

/** The paper Word was asked for, in the order the writer offers them. */
const PAPERS = ['a4', 'letter'];

/** The one colour form the comic format stores, lower case, or null. */
const HEX_COLOUR = /^#[0-9a-f]{6}$/i;

/** VML's own point: 12700 EMU, so a fallback can be written in points. */
const EMU_PER_POINT = 12700;

/** The biggest number WordprocessingML will take for an offset or an extent. */
export const EMU_MAX = 2147483647;

/**
 * How the words sit down the box: at its very top, which is where the renderers
 * start them. A bubble's and a caption's words are a Fabric Textbox built with
 * originY: 'top' (packages/bubbles/index.js, packages/captions/index.js), so
 * the box anchors its text at the top too. A renderer that ever centred its
 * words would say 'ctr' here, and the box would follow it.
 */
export const OVERLAY_VALIGN = 't';

/** @param {unknown} value @returns {number} a finite number, or 0 */
function num(value) {
  const number = Number(value);
  return Number.isFinite(number) ? number : 0;
}

/**
 * A colour as Word writes one, or null when the field holds nothing usable.
 * @param {unknown} value
 * @returns {string | null}
 */
function colourOf(value) {
  if (typeof value !== 'string') return null;
  const colour = value.trim();
  if (!HEX_COLOUR.test(colour)) return null;
  return colour.slice(1).toUpperCase();
}

/**
 * The words of a text field as the renderer sees them: a string, with carriage
 * returns folded, and nothing at all when it is not a string.
 * @param {unknown} value
 * @returns {string}
 */
function textOf(value) {
  if (typeof value !== 'string') return '';
  return value.replace(/\r\n?/g, '\n');
}

/**
 * The paper, the margins and the two scales a page's overlay needs.
 *
 * `pageBox` is what writer.js hands the hook: the picture's size in EMU, the
 * comic page's size in page units, the paper it used, and the picture's
 * top-left corner on the sheet in EMU (`left`, `top`). Those four numbers are
 * used as given, so the two files cannot disagree about the paper or about
 * where the picture sits.
 *
 * A hand-made box (a test, or a caller of an older writer) may carry only the
 * sizes: then planLayout() is asked for A4 and for Letter and the answer that
 * reproduces the picture exactly is kept. If no paper reproduces it, the
 * closest is used, which still puts the boxes within a few units of the words.
 *
 * `xScale` and `yScale` are twips per page unit on the sheet: the picture's
 * size divided by the page it drew. `paperWidth` and `paperHeight` are the
 * sheet's own size in twips, which is what says whether a box is still on the
 * page.
 *
 * @param {{ page?: { width: number, height: number } }} comic
 * @param {{ cx: number, cy: number, pageWidth: number, pageHeight: number,
 *   paper?: string, left?: number, top?: number }} pageBox
 * @returns {{
 *   paper: string, textWidth: number, textHeight: number,
 *   paperWidth: number, paperHeight: number,
 *   unitsWide: number, unitsHigh: number,
 *   left: number, top: number, xScale: number, yScale: number,
 * } | null} null when the box says nothing usable
 */
export function sheetFor(comic, pageBox) {
  const box = pageBox && typeof pageBox === 'object' ? pageBox : {};
  const unitsWide = num(box.pageWidth);
  const unitsHigh = num(box.pageHeight);
  const cx = num(box.cx);
  const cy = num(box.cy);
  if (!(unitsWide > 0) || !(unitsHigh > 0) || !(cx > 0) || !(cy > 0)) return null;

  const layout = layoutFor(comic, box, cx, cy);
  // Twips, because every other length in the writer is twips and the picture's
  // own size in EMU divides cleanly by 635.
  const pictureWidth = cx / EMU_PER_TWIP;
  const pictureHeight = cy / EMU_PER_TWIP;
  return {
    paper: layout.paper,
    textWidth: layout.textWidth,
    textHeight: layout.textHeight,
    paperWidth: layout.pageWidth,
    paperHeight: layout.pageHeight,
    // The comic page itself, in page units. What is outside it is not drawn at
    // all, so a box there would sit on blank paper.
    unitsWide,
    unitsHigh,
    left: emuOf(box.left, MARGIN_TWIPS + (layout.textWidth - pictureWidth) / 2),
    top: emuOf(box.top, MARGIN_TWIPS),
    xScale: pictureWidth / unitsWide,
    yScale: pictureHeight / unitsHigh,
  };
}

/**
 * A length the writer handed over, in twips: its own `left` or `top` when it
 * gave one, else the value worked out from the paper.
 * @param {unknown} given an EMU offset, or nothing
 * @param {number} fallback twips
 * @returns {number}
 */
function emuOf(given, fallback) {
  const emu = Number(given);
  if (Number.isFinite(emu) && emu >= 0) return emu / EMU_PER_TWIP;
  return fallback;
}

/**
 * The layout the writer used: the paper it named, or, for a box that names
 * none, the paper whose own picture size matches this one best.
 * @param {{ page?: { width: number, height: number } }} comic
 * @param {{ paper?: unknown }} box
 * @param {number} cx
 * @param {number} cy
 * @returns {ReturnType<typeof planLayout>}
 */
function layoutFor(comic, box, cx, cy) {
  const named = typeof box.paper === 'string' ? box.paper.toLowerCase() : '';
  if (named === 'a4' || named === 'letter') return planLayout(comic, named);
  /** @type {{ distance: number, layout: ReturnType<typeof planLayout> } | null} */
  let closest = null;
  for (const paper of PAPERS) {
    const layout = planLayout(comic, paper);
    const distance = Math.abs(layout.cx - cx) + Math.abs(layout.cy - cy);
    if (distance === 0) return layout;
    if (!closest || distance < closest.distance) closest = { distance, layout };
  }
  return closest.layout;
}

/**
 * The inner rectangle of one object's words, in its own box coordinates, or
 * null when the object has no words to cover or is not an upright bubble or
 * caption.
 *
 * The rectangle comes from the renderer that draws the words — the same call,
 * with the same numbers — so a change in a bubble's proportions moves both.
 * @param {object} object
 * @returns {{ x: number, y: number, width: number, height: number, rule: object } | null}
 */
export function textAreaOf(object) {
  if (!object || typeof object !== 'object') return null;
  // A sound word is skipped rather than covered: its box is invisible, its
  // letters are painted bright with a thick outline, and the art behind it is
  // the drawing itself, so there is no fill colour to sit on.
  const kind = object.type;
  if (kind !== 'bubble' && kind !== 'caption') return null;
  const rotation = num(object.rotation);
  if (rotation !== 0) return null;
  // A flipped object's words are mirrored; an upright box over them would be
  // words on words. (A missing flag is false, as everywhere else in the app.)
  if (object.flipX === true || object.flipY === true) return null;
  const width = num(object.w);
  const height = num(object.h);
  if (!(width > 0) || !(height > 0)) return null;
  if (!textOf(object.text).trim()) return null;

  if (kind === 'caption') {
    // Torn paper keeps its teeth out of the words' way, exactly as the caption
    // renderer measures them (packages/captions/index.js).
    const inset = object.box === 'torn' ? TORN_PAPER_INSET : 0;
    const innerWidth = Math.max(1, width - inset * 2);
    const innerHeight = Math.max(1, height - inset * 2);
    const area = captionTextBox(innerWidth, innerHeight);
    return {
      x: area.x + inset,
      y: area.y + inset,
      width: area.width,
      height: area.height,
      rule: captionTextRule(innerWidth, innerHeight),
    };
  }

  const area = textBox(object.style, width, height);
  return {
    x: area.x,
    y: area.y,
    width: area.width,
    height: area.height,
    rule: bubbleTextRule(object.style, width, height),
  };
}

/**
 * The size a bubble's or a caption's words are drawn at, in page units: the
 * object's own size when it has one, else the biggest that fits its inner
 * rectangle at the limits that object's renderer uses. A bold object is
 * measured a little wider, so Word's bolder face still fits.
 * @param {object} object
 * @param {{ rule: object }} area from textAreaOf()
 * @param {(text: string, fontSize: number) => number} measure
 * @returns {number}
 */
function fontSizeOf(object, area, measure) {
  const text = textOf(object.text);
  const face = object.bold === true ? (line, size) => measure(line, size) * BOLD_WIDEN : measure;
  return fontSizeFor(text, area.rule, object.fontSize, face);
}

/**
 * The alignment the words are set with: the object's own, else the default its
 * type starts with (a bubble's words are centred, a caption's read from the
 * left).
 * @param {object} object
 * @returns {'left' | 'center' | 'right'}
 */
function alignOf(object) {
  const set = object.align;
  if (set === 'left' || set === 'center' || set === 'right') return set;
  return object.type === 'caption' ? 'left' : 'center';
}

/**
 * Every box to draw on one page, in the page's stacking order, as plain
 * numbers: where the box sits on the sheet and how big it is (EMU), how big its
 * words are (half-points), and what fills and what colour they are.
 *
 * The box covers the text area and nothing else, so the bubble's own outline
 * and its tail stay visible; its fill is the bubble's fill, which is what hides
 * the baked words underneath it when an app keeps both.
 *
 * A box that Word could not place is left out altogether: one whose text area
 * is not on the comic page (the page is the picture, so the words are not in
 * the file at all), one whose offset or size would not fit WordprocessingML's
 * numbers, and one that would hang off the sheet. Such an object keeps its
 * baked words, which is what the whole mode falls back to anyway.
 *
 * @param {{ pages?: object[], page?: object }} comic
 * @param {number} pageIndex
 * @param {{ cx: number, cy: number, pageWidth: number, pageHeight: number,
 *   paper?: string, left?: number, top?: number }} pageBox
 * @param {{
 *   measure?: (text: string, fontSize: number) => number,
 *   measureFor?: (object: object) => ((text: string, fontSize: number) => number) | null | undefined,
 * }} [options]
 *   `measureFor` is asked per object and answers with the measure its renderer
 *   used — the button passes a canvas measure per font family, so the boxes are
 *   fitted exactly as the page pictures were drawn. `measure` (or, failing
 *   that, the per-letter estimate) is the fallback where no canvas exists.
 * @returns {Array<object>} empty when the page has nothing to cover
 */
export function overlayBoxes(comic, pageIndex, pageBox, options = {}) {
  const sheet = sheetFor(comic, pageBox);
  if (!sheet) return [];
  const estimate = typeof options.measure === 'function' ? options.measure : estimateTextWidth;
  /** The measure one object's words were drawn with. */
  const measureOf = (object) => {
    if (typeof options.measureFor === 'function') {
      const found = options.measureFor(object);
      if (typeof found === 'function') return found;
    }
    return estimate;
  };
  const pages = comic && Array.isArray(comic.pages) ? comic.pages : [];
  const page = pages[pageIndex];
  const objects = page && Array.isArray(page.objects) ? page.objects : [];
  const emu = (twips) => Math.round(twips * EMU_PER_TWIP);
  /** @type {Array<object>} */
  const boxes = [];

  for (const object of objects) {
    const area = textAreaOf(object);
    if (!area) continue;
    // Where the words are on the comic page, in page units, before anything is
    // converted: a text area the page itself does not show gets no box. The
    // picture is the page, so a box over something off it would land on blank
    // paper — or on the sheet's margin, which is where Word will not place it.
    const areaLeft = num(object.x) + area.x;
    const areaTop = num(object.y) + area.y;
    if (!onPicture(areaLeft, areaTop, area.width, area.height, sheet)) continue;
    const text = textOf(object.text);
    const size = fontSizeOf(object, area, measureOf(object));
    // A twip is a tenth of a half-point, so the size on the sheet in half-points
    // is the fitted size times the scale, a tenth of it, and 5% off the top.
    const halfPoints = Math.max(2, Math.round(size * sheet.xScale * 0.1 * OVERLAY_SHRINK));
    const left = emu(sheet.left + areaLeft * sheet.xScale);
    const top = emu(sheet.top + areaTop * sheet.yScale);
    const width = emu(area.width * sheet.xScale);
    const height = emu(area.height * sheet.yScale);
    if (!onSheet(left, top, width, height, sheet)) continue;
    const order = boxes.length + 1;
    boxes.push({
      id: OVERLAY_ID_BASE + pageIndex * IDS_PER_PAGE + order,
      name: `Page ${pageIndex + 1} words ${order}`,
      left,
      top,
      width,
      height,
      fill: colourOf(object.fill) || 'FFFFFF',
      colour: colourOf(object.color) || '000000',
      size: halfPoints,
      align: alignOf(object),
      bold: object.bold === true,
      italic: object.italic === true,
      font: fontOf(object),
      // Where the words start in the box: the renderer's own alignment.
      valign: OVERLAY_VALIGN,
      rtl: isRtl(text),
      // Above everything that floats, and in page order, so no two boxes tie
      // and a later word covers an earlier one. The page picture is inline, so
      // it is in the text flow and this never lifts a box behind it.
      relativeHeight: RELATIVE_HEIGHT_BASE + pageIndex * IDS_PER_PAGE + order,
      text,
    });
  }
  return boxes;
}

/**
 * Is this text area on the comic page itself? The picture is the page, so
 * anything outside it is not drawn anywhere: a box over it would cover blank
 * paper beside the picture, and the words it holds would be words the picture
 * does not show.
 * @param {number} left @param {number} top @param {number} width @param {number} height
 * @param {{ unitsWide: number, unitsHigh: number }} sheet
 * @returns {boolean}
 */
function onPicture(left, top, width, height, sheet) {
  return left >= 0 && top >= 0 && width > 0 && height > 0
    && left + width <= sheet.unitsWide
    && top + height <= sheet.unitsHigh;
}

/**
 * Would Word take this box? Every offset and size must be a number it can hold
 * (no negative, nothing past the end of its 32-bit EMU range), and the box must
 * sit inside the sheet: a box hanging off the page is not a box over a bubble
 * any more.
 * @param {number} left @param {number} top @param {number} width @param {number} height
 * @param {{ paperWidth: number, paperHeight: number }} sheet
 * @returns {boolean}
 */
function onSheet(left, top, width, height, sheet) {
  for (const value of [left, top, width, height]) {
    if (!Number.isFinite(value) || value < 0 || value > EMU_MAX) return false;
  }
  if (!(width > 0) || !(height > 0)) return false;
  return left + width <= sheet.paperWidth * EMU_PER_TWIP
    && top + height <= sheet.paperHeight * EMU_PER_TWIP;
}

/**
 * One run of words: text nodes with their spacing kept, a line break for each
 * typed line, a tab for each tab. The font, the colour and the size are the
 * bubble's own, so the words in the box look like the words underneath it.
 * @param {object} box from overlayBoxes()
 * @returns {string}
 */
function runXml(box) {
  const font = escapeXml(box.font || OVERLAY_FONT);
  const props = `<w:rFonts w:ascii="${font}" w:hAnsi="${font}"`
    + ` w:cs="${font}" w:eastAsia="${font}"/>`
    + (box.bold ? '<w:b/><w:bCs/>' : '')
    + (box.italic ? '<w:i/><w:iCs/>' : '')
    + `<w:color w:val="${box.colour}"/>`
    + `<w:sz w:val="${box.size}"/><w:szCs w:val="${box.size}"/>`
    + (box.rtl ? '<w:rtl/>' : '');
  /** @type {string[]} */
  const body = [];
  for (const piece of box.text.split(/(\n|\t)/)) {
    if (piece === '') continue;
    if (piece === '\n') body.push('<w:br/>');
    else if (piece === '\t') body.push('<w:tab/>');
    else body.push(`<w:t xml:space="preserve">${escapeXml(piece)}</w:t>`);
  }
  return `<w:r><w:rPr>${props}</w:rPr>${body.join('')}</w:r>`;
}

/**
 * The one paragraph a text box holds. Its properties are in the schema's order
 * (bidi before spacing, jc after it), and its spacing is set to nothing so the
 * first line starts at the top of the box, where the renderer starts it.
 * @param {object} box
 * @returns {string}
 */
function paragraphOf(box) {
  const props = (box.rtl ? '<w:bidi/>' : '')
    + '<w:spacing w:before="0" w:after="0" w:line="240" w:lineRule="auto"/>'
    + `<w:jc w:val="${box.align}"/>`;
  return `<w:p><w:pPr>${props}</w:pPr>${runXml(box)}</w:p>`;
}

/**
 * The modern half of the drawing: a wps:wsp text box in a wp:anchor, in front of
 * the text, with no wrapping and an exact position on the page.
 * @param {object} box
 * @param {string} content the w:txbxContent of the box
 * @returns {string}
 */
function anchorOf(box, content) {
  return '<wp:anchor distT="0" distB="0" distL="0" distR="0" simplePos="0"'
    + ` relativeHeight="${box.relativeHeight}" behindDoc="0" locked="0" layoutInCell="1" allowOverlap="1">`
    + '<wp:simplePos x="0" y="0"/>'
    + `<wp:positionH relativeFrom="page"><wp:posOffset>${box.left}</wp:posOffset></wp:positionH>`
    + `<wp:positionV relativeFrom="page"><wp:posOffset>${box.top}</wp:posOffset></wp:positionV>`
    + `<wp:extent cx="${box.width}" cy="${box.height}"/>`
    + '<wp:effectExtent l="0" t="0" r="0" b="0"/>'
    + '<wp:wrapNone/>'
    + `<wp:docPr id="${box.id}" name="${escapeXml(box.name)}" descr=""/>`
    + '<wp:cNvGraphicFramePr/>'
    + '<a:graphic>'
    + `<a:graphicData uri="${WPS_NS}">`
    + '<wps:wsp>'
    + '<wps:cNvSpPr txBox="1"/>'
    + '<wps:spPr>'
    + `<a:xfrm><a:off x="0" y="0"/><a:ext cx="${box.width}" cy="${box.height}"/></a:xfrm>`
    + '<a:prstGeom prst="rect"><a:avLst/></a:prstGeom>'
    + `<a:solidFill><a:srgbClr val="${box.fill}"/></a:solidFill>`
    + '<a:ln><a:noFill/></a:ln>'
    + '</wps:spPr>'
    + `<wps:txbx>${content}</wps:txbx>`
    + '<wps:bodyPr rot="0" vert="horz" wrap="square" lIns="0" tIns="0" rIns="0" bIns="0"'
    + ` anchor="${box.valign || OVERLAY_VALIGN}" anchorCtr="0"><a:noAutofit/></wps:bodyPr>`
    + '</wps:wsp>'
    + '</a:graphicData></a:graphic></wp:anchor>';
}

/**
 * The plain half of the drawing, for an app that does not know the shape
 * language: a VML text box in the same place, painted in the bubble's own fill
 * so it hides the baked words exactly as the modern half does. It names no
 * shape type, so it needs no shapetype declaration to go with it: a bare
 * v:shape is a rectangle, and a text frame inside one is a text box. Word
 * itself only reads this half when it cannot read the modern one, which is why
 * the file still opens everywhere.
 * @param {object} box
 * @param {string} content the w:txbxContent of the box
 * @returns {string}
 */
function fallbackOf(box, content) {
  const points = (emu) => Math.round((emu / EMU_PER_POINT) * 100) / 100;
  const style = 'position:absolute;'
    + `left:${points(box.left)}pt;top:${points(box.top)}pt;`
    + `width:${points(box.width)}pt;height:${points(box.height)}pt;`
    + `z-index:${box.relativeHeight};`
    + 'mso-position-horizontal-relative:page;mso-position-vertical-relative:page;'
    + 'mso-wrap-style:none;';
  return '<w:pict>'
    + `<v:shape id="words${box.id}" style="${escapeXml(style)}" stroked="f"`
    + ` filled="t" fillcolor="#${box.fill}">`
    + `<v:textbox inset="0,0,0,0">${content}</v:textbox>`
    + '<w10:wrap type="none"/>'
    + '</v:shape>'
    + '</w:pict>';
}

/**
 * One box as run-level XML: a run holding mc:AlternateContent, whose two
 * alternatives are the drawing itself (the modern shape) and a plain picture
 * (the VML one). That is how Word writes a text box, and it is what makes the
 * mode safe: a reader that knows either form shows the words as editable text,
 * a reader that knows neither skips the run and leaves the baked words in the
 * page picture alone.
 * @param {object} box from overlayBoxes()
 * @returns {string}
 */
export function boxXml(box) {
  const content = `<w:txbxContent>${paragraphOf(box)}</w:txbxContent>`;
  return '<w:r><mc:AlternateContent>'
    + `<mc:Choice Requires="wps"><w:drawing>${anchorOf(box, content)}</w:drawing></mc:Choice>`
    + `<mc:Fallback>${fallbackOf(box, content)}</mc:Fallback>`
    + '</mc:AlternateContent></w:r>';
}

/**
 * Every box of a page as the run-level XML writer.js puts after the picture, or
 * an empty string when there is nothing to cover.
 * @param {Array<object>} boxes
 * @returns {string}
 */
export function overlayXml(boxes) {
  if (!Array.isArray(boxes) || boxes.length === 0) return '';
  return boxes.map((box) => boxXml(box)).join('');
}

/**
 * The overlay hook of "Save Word", for the optional mode.
 *
 * The returned function is asked once per page with that page's picture box
 * (writer.js's OVERLAY HOOK) and answers with the runs to put in the picture's
 * paragraph. It needs no relationships of its own: a text box names no part, so
 * `rels` is never returned and the file's relationship list is untouched.
 *
 * @param {{ pages?: object[], page?: object }} comic
 * @param {{
 *   measure?: (text: string, fontSize: number) => number,
 *   measureFor?: (object: object) => ((text: string, fontSize: number) => number) | null | undefined,
 * }} [options]
 *   `measure` is text width in page units, the same contract core/textFit.js
 *   uses. `measureFor` is the better one: it is asked per object and answers
 *   with the measure that object's renderer used — the button passes
 *   `canvasMeasure(fontFamily(object.font))` for each family, so a box is fitted
 *   exactly as the page pictures were drawn. The per-letter estimate is only the
 *   fallback, for where no canvas exists.
 * @returns {(pageIndex: number, pageBox: {
 *   cx: number, cy: number, pageWidth: number, pageHeight: number,
 *   paper?: string, left?: number, top?: number,
 * }) => { xml: string }}
 */
export function makeOverlay(comic, options = {}) {
  return (pageIndex, pageBox) => {
    const boxes = overlayBoxes(comic, pageIndex, pageBox, options);
    return { xml: overlayXml(boxes) };
  };
}

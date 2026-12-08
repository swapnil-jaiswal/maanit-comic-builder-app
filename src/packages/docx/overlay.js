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
 * page into the text area and hands the hook the picture's size in EMU plus the
 * comic page's size in page units. The paper and the margins are recovered by
 * asking `planLayout()` for each paper in turn and keeping the one that
 * reproduces that picture exactly, so this file and the writer cannot disagree
 * about the paper, and the hook needed no extra geometry at all.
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
import { bubbleTextRule, textBox } from '../bubbles/shape.js';
import { captionTextBox, captionTextRule } from '../captions/words.js';
import { estimateTextWidth } from '../shapes/overflow.js';
import {
  EMU_PER_TWIP, MARGIN_TWIPS, WPS_NS, escapeXml, isRtl,
} from './ooxml.js';
import { planLayout } from './writer.js';

/** The font these boxes ask for. Word on a computer has it; nothing is shipped. */
export const OVERLAY_FONT = 'Comic Sans MS';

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
 * `pageBox` is what writer.js hands the hook: the picture's size in EMU and the
 * comic page's size in page units. Asking planLayout() for A4 and for Letter
 * and keeping the answer that reproduces the picture exactly is how the paper
 * is known without adding a field to the hook; if no paper reproduces it (a
 * writer that changes its fitting, a hand-made box in a test), the closest one
 * is used, which still puts the boxes within a few units of the words.
 *
 * `left` and `top` are the picture's top-left corner on the sheet, in twips.
 * The picture is centred in the text area, and its paragraph starts the sheet
 * (writer.js sets pageBreakBefore on every picture but the first), so its top
 * is the top margin exactly.
 *
 * `xScale` and `yScale` are twips per page unit on the sheet: the picture's
 * size divided by the page it drew.
 *
 * @param {{ page?: { width: number, height: number } }} comic
 * @param {{ cx: number, cy: number, pageWidth: number, pageHeight: number }} pageBox
 * @returns {{
 *   paper: string, textWidth: number, textHeight: number,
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

  /** @type {{ distance: number, layout: ReturnType<typeof planLayout> } | null} */
  let closest = null;
  for (const paper of PAPERS) {
    const layout = planLayout(comic, paper);
    const distance = Math.abs(layout.cx - cx) + Math.abs(layout.cy - cy);
    if (distance === 0) { closest = { distance, layout }; break; }
    if (!closest || distance < closest.distance) closest = { distance, layout };
  }
  const layout = closest.layout;
  // Twips, because every other length in the writer is twips and the picture's
  // own size in EMU divides cleanly by 635.
  const pictureWidth = cx / EMU_PER_TWIP;
  const pictureHeight = cy / EMU_PER_TWIP;
  return {
    paper: layout.paper,
    textWidth: layout.textWidth,
    textHeight: layout.textHeight,
    left: MARGIN_TWIPS + (layout.textWidth - pictureWidth) / 2,
    top: MARGIN_TWIPS,
    xScale: pictureWidth / unitsWide,
    yScale: pictureHeight / unitsHigh,
  };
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
 * rectangle at the limits that object's renderer uses.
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
 * @param {{ pages?: object[], page?: object }} comic
 * @param {number} pageIndex
 * @param {{ cx: number, cy: number, pageWidth: number, pageHeight: number }} pageBox
 * @param {{ measure?: (text: string, fontSize: number) => number }} [options]
 * @returns {Array<object>} empty when the page has nothing to cover
 */
export function overlayBoxes(comic, pageIndex, pageBox, options = {}) {
  const sheet = sheetFor(comic, pageBox);
  if (!sheet) return [];
  const measure = typeof options.measure === 'function' ? options.measure : estimateTextWidth;
  const pages = comic && Array.isArray(comic.pages) ? comic.pages : [];
  const page = pages[pageIndex];
  const objects = page && Array.isArray(page.objects) ? page.objects : [];
  const emu = (twips) => Math.round(twips * EMU_PER_TWIP);
  /** @type {Array<object>} */
  const boxes = [];

  for (const object of objects) {
    const area = textAreaOf(object);
    if (!area) continue;
    const text = textOf(object.text);
    const size = fontSizeOf(object, area, measure);
    // A twip is a tenth of a half-point, so the size on the sheet in half-points
    // is the fitted size times the scale, a tenth of it, and 5% off the top.
    const halfPoints = Math.max(2, Math.round(size * sheet.xScale * 0.1 * OVERLAY_SHRINK));
    const order = boxes.length + 1;
    boxes.push({
      id: OVERLAY_ID_BASE + pageIndex * IDS_PER_PAGE + order,
      name: `Page ${pageIndex + 1} words ${order}`,
      left: emu(sheet.left + (num(object.x) + area.x) * sheet.xScale),
      top: emu(sheet.top + (num(object.y) + area.y) * sheet.yScale),
      width: emu(area.width * sheet.xScale),
      height: emu(area.height * sheet.yScale),
      fill: colourOf(object.fill) || 'FFFFFF',
      colour: colourOf(object.color) || '000000',
      size: halfPoints,
      align: alignOf(object),
      bold: object.bold === true,
      italic: object.italic === true,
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
 * One run of words: text nodes with their spacing kept, a line break for each
 * typed line, a tab for each tab. The font, the colour and the size are the
 * bubble's own, so the words in the box look like the words underneath it.
 * @param {object} box from overlayBoxes()
 * @returns {string}
 */
function runXml(box) {
  const props = `<w:rFonts w:ascii="${OVERLAY_FONT}" w:hAnsi="${OVERLAY_FONT}"`
    + ` w:cs="${OVERLAY_FONT}" w:eastAsia="${OVERLAY_FONT}"/>`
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
    + ' anchor="t" anchorCtr="0"><a:noAutofit/></wps:bodyPr>'
    + '</wps:wsp>'
    + '</a:graphicData></a:graphic></wp:anchor>';
}

/**
 * The plain half of the drawing, for an app that does not know the shape
 * language: a VML text box in the same place, with no ink of its own. It names
 * no shape type, so it needs no shapetype declaration to go with it: a bare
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
    + `<v:shape id="words${box.id}" style="${escapeXml(style)}" stroked="f" filled="f">`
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
 * @param {{ measure?: (text: string, fontSize: number) => number }} [options]
 *   `measure` is text width in page units, the same contract core/textFit.js
 *   uses. The default is a per-letter estimate of the comic font; a caller with
 *   a canvas (the button, which already has one) can pass `canvasMeasure(...)`
 *   so a box is fitted exactly as the page pictures were drawn.
 * @returns {(pageIndex: number, pageBox: {
 *   cx: number, cy: number, pageWidth: number, pageHeight: number,
 * }) => { xml: string }}
 */
export function makeOverlay(comic, options = {}) {
  return (pageIndex, pageBox) => {
    const boxes = overlayBoxes(comic, pageIndex, pageBox, options);
    return { xml: overlayXml(boxes) };
  };
}

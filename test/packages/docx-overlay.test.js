// @vitest-environment jsdom
/**
 * Editable words over the bubbles (Word export, piece docx-c).
 *
 * Two kinds of test here. The first reads the overlay's own numbers: where a
 * box lands in EMU, how big it is, what fills it, which words it holds, and
 * which objects get no box at all. The second builds a real .docx through
 * docx-a's writer with this overlay plugged in and reads the document with
 * jsdom's XML parser, so the XML a child's Word would open is what is checked:
 * every prefix declared, no repair-worthy surprise, and no two shapes sharing a
 * docPr id with a page picture.
 */
import { describe, it, expect } from 'vitest';
import { unzipSync, strFromU8 } from 'fflate';
import {
  EMU_PER_TWIP, MARGIN_TWIPS, MC_NS, VML_NS, W10_NS, WPS_NS,
} from '../../src/packages/docx/ooxml.js';
import { buildDocx, planLayout } from '../../src/packages/docx/writer.js';
import {
  EMU_MAX, OVERLAY_SHRINK, fontOf, makeOverlay, overlayBoxes, overlayXml, sheetFor, textAreaOf,
} from '../../src/packages/docx/overlay.js';
import { fontSizeFor } from '../../src/core/textFit.js';
import { registerFont } from '../../src/core/fonts.js';
import { textBox } from '../../src/packages/bubbles/shape.js';
import { captionTextBox } from '../../src/packages/captions/words.js';

/** A bubble with every field the overlay reads, and sensible defaults. */
function bubble(changes = {}) {
  return {
    id: 'obj_bubble',
    type: 'bubble',
    style: 'speech',
    x: 100,
    y: 200,
    w: 400,
    h: 300,
    rotation: 0,
    flipX: false,
    flipY: false,
    text: 'Hello world',
    font: 'core/comic-body',
    fontSize: null,
    color: '#000000',
    align: 'center',
    fill: '#ffffff',
    stroke: '#000000',
    ...changes,
  };
}

/** A caption, which keeps its words left aligned by default. */
function caption(changes = {}) {
  return {
    id: 'obj_caption',
    type: 'caption',
    x: 500,
    y: 900,
    w: 300,
    h: 200,
    rotation: 0,
    text: 'Once upon a time',
    fontSize: null,
    color: '#1d1d1d',
    align: 'left',
    fill: '#fff6c8',
    stroke: '#000000',
    box: 'square',
    ...changes,
  };
}

/** One page of a comic. */
function page(objects = [], changes = {}) {
  return {
    id: 'page_1',
    kind: 'story',
    layout: '1',
    titleBar: null,
    narration: '',
    dialogue: [],
    panels: [],
    objects,
    ...changes,
  };
}

/** A comic of the given page shape holding one page. */
function comicOf(objects, size = { width: 1240, height: 1754 }) {
  return { title: 'My comic', page: size, pages: [page(objects)] };
}

/**
 * What the writer hands the hook for this comic and paper: the picture's size
 * in EMU, the page's size in page units, the paper, and the picture's own
 * top-left corner on the sheet. Taken from planLayout itself, so a change in
 * docx-a's fitting shows up here rather than being hidden.
 * @param {object} comic @param {string} paper
 */
function pageBoxFor(comic, paper = 'a4') {
  const layout = planLayout(comic, paper);
  return {
    cx: layout.cx,
    cy: layout.cy,
    pageWidth: layout.pageUnits.width,
    pageHeight: layout.pageUnits.height,
    paper: layout.paper,
    left: layout.left,
    top: layout.top,
  };
}

/** The same box an older writer gave: sizes only, no paper and no corner. */
function sizesOnly(box) {
  return { cx: box.cx, cy: box.cy, pageWidth: box.pageWidth, pageHeight: box.pageHeight };
}

/** A png-ish Blob, as the injected page renderer must return one. */
function pngBlob(marker = 0) {
  return new Blob([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, marker])], { type: 'image/png' });
}

/** Open a .docx and read one part as text. */
async function docXmlOf(comic, options = {}) {
  const blob = await buildDocx(comic, { renderPage: () => pngBlob(), ...options });
  const files = unzipSync(new Uint8Array(await blob.arrayBuffer()));
  return strFromU8(files['word/document.xml']);
}

/** Parse an XML part with the browser's own parser, and fail on a parser error. */
function parse(xml) {
  const doc = new window.DOMParser().parseFromString(xml, 'application/xml');
  expect(doc.getElementsByTagName('parsererror').length).toBe(0);
  return doc;
}

/** Every element in a document, whatever its namespace. */
function elementsOf(doc) {
  return Array.from(doc.getElementsByTagName('*'));
}

/** The overlay's boxes for page 0 of a comic, laid out as the writer would. */
function boxesFor(comic, options = {}) {
  return overlayBoxes(comic, 0, pageBoxFor(comic), options);
}

describe('where a box lands on the sheet', () => {
  it('puts a Tall page bubble over its text area, in EMU', () => {
    const comic = comicOf([bubble()]);
    const layout = planLayout(comic, 'a4');
    const picture = layout.cx / EMU_PER_TWIP;
    const scale = picture / 1240;
    // The writer centres the picture in the text area and puts its top at the
    // margin; the box then starts where the bubble's own text area starts, 160
    // page units into the page. Its own `left` and `top` are what is used.
    const expectedLeft = Math.round((layout.left / EMU_PER_TWIP + 160 * scale) * EMU_PER_TWIP);
    const expectedTop = Math.round((layout.top / EMU_PER_TWIP + 248 * scale) * EMU_PER_TWIP);
    const [box] = boxesFor(comic);
    expect(box.left).toBe(expectedLeft);
    expect(box.top).toBe(expectedTop);
    expect(layout.top).toBe(MARGIN_TWIPS * EMU_PER_TWIP);
    // The picture is 7 inches wide on A4 and the page 1240 units, so a box of
    // 163 EMU per unit is about 1.65 inches of paper: a real size, not a
    // factor of a thousand out.
    expect(box.left).toBeGreaterThan(0);
    expect(box.width).toBe(Math.round(280 * scale * EMU_PER_TWIP));
    expect(box.width).toBeGreaterThan(1_400_000);
    expect(box.width).toBeLessThan(1_800_000);
  });

  it('covers exactly the rectangle the renderer draws the words in', () => {
    const comic = comicOf([bubble({ w: 400, h: 300 })]);
    const area = textBox('speech', 400, 300);
    // The overlay reads the same rectangle the renderer does, including its
    // own rule limits, so nothing about the box is a second guess.
    expect(textAreaOf(comic.pages[0].objects[0])).toEqual({
      ...area, rule: { ...area, min: 14, max: 90, lineHeight: 1.16 },
    });
    const sheet = sheetFor(comic, pageBoxFor(comic));
    const [box] = boxesFor(comic);
    // Back to page units: the box is the renderer's own rectangle, no guess.
    // A box is a whole number of EMU, so a page unit comes back within a
    // hundredth of itself: 1 EMU is 1/635 of a twip.
    expect(box.width / EMU_PER_TWIP / sheet.xScale).toBeCloseTo(area.width, 2);
    expect(box.height / EMU_PER_TWIP / sheet.yScale).toBeCloseTo(area.height, 2);
    expect((box.left / EMU_PER_TWIP - sheet.left) / sheet.xScale - 100).toBeCloseTo(area.x, 2);
    expect((box.top / EMU_PER_TWIP - sheet.top) / sheet.yScale - 200).toBeCloseTo(area.y, 2);
  });

  it('follows a Wide page onto landscape paper', () => {
    const comic = comicOf([bubble({ x: 200, y: 100 })], { width: 1760, height: 990 });
    const layout = planLayout(comic, 'a4');
    const sheet = sheetFor(comic, pageBoxFor(comic));
    expect(layout.landscape).toBe(true);
    expect(sheet.paper).toBe('a4');
    // A sideways sheet: the text area is wider than it is tall.
    expect(sheet.textWidth).toBeGreaterThan(sheet.textHeight);
    const [box] = boxesFor(comic);
    const scale = layout.cx / EMU_PER_TWIP / 1760;
    expect(box.left).toBe(Math.round((layout.left / EMU_PER_TWIP
      + (200 + textBox('speech', 400, 300).x) * scale) * EMU_PER_TWIP));
    // Still on the sheet: the box is inside the page's own width.
    expect(box.left + box.width).toBeLessThan(16838 * EMU_PER_TWIP);
  });

  it('takes the paper the writer names, and works it out for an older box', () => {
    const tall = comicOf([bubble()]);
    const letter = pageBoxFor(tall, 'letter');
    const a4 = pageBoxFor(tall, 'a4');
    // The box for one paper is never mistaken for the other's.
    expect(letter.cx).not.toBe(a4.cx);
    expect(sheetFor(tall, letter).paper).toBe('letter');
    expect(sheetFor(tall, a4).paper).toBe('a4');
    expect(sheetFor(tall, letter).textWidth).toBe(12240 - MARGIN_TWIPS * 2);
    // A box that names no paper and gives no corner is read back from the
    // picture's own size, exactly as before the writer said so itself.
    for (const paper of ['a4', 'letter']) {
      const full = pageBoxFor(tall, paper);
      const readBack = sheetFor(tall, sizesOnly(full));
      expect(readBack.paper).toBe(paper);
      // Within a 635th of a twip: the writer's corner is a whole EMU.
      expect(readBack.left).toBeCloseTo(full.left / EMU_PER_TWIP, 2);
      expect(readBack.top).toBeCloseTo(full.top / EMU_PER_TWIP, 2);
      const [fromFull] = overlayBoxes(tall, 0, full);
      const [fromSizes] = overlayBoxes(tall, 0, sizesOnly(full));
      expect(Math.abs(fromSizes.left - fromFull.left)).toBeLessThanOrEqual(1);
      expect(Math.abs(fromSizes.top - fromFull.top)).toBeLessThanOrEqual(1);
      expect(fromSizes.width).toBe(fromFull.width);
    }
  });

  it('covers a caption too, inside its torn paper', () => {
    const comic = comicOf([caption({ box: 'torn', x: 500, y: 900 })]);
    const sheet = sheetFor(comic, pageBoxFor(comic));
    const [box] = boxesFor(comic);
    // Torn paper keeps 12 units clear of its teeth, then the caption's own 16.
    const area = captionTextBox(300 - 24, 200 - 24);
    expect(box.width / EMU_PER_TWIP / sheet.xScale).toBeCloseTo(area.width, 2);
    expect((box.left / EMU_PER_TWIP - sheet.left) / sheet.xScale - 500).toBeCloseTo(12 + area.x, 2);
    expect(box.align).toBe('left');
  });
});

describe('what a box holds and looks like', () => {
  it('takes the bubble’s own fill, text colour and words', () => {
    const comic = comicOf([bubble({ text: 'Look out!', fill: '#FFF6C8', color: '#1D6FF2' })]);
    const [box] = boxesFor(comic);
    expect(box.text).toBe('Look out!');
    expect(box.fill).toBe('FFF6C8');
    expect(box.colour).toBe('1D6FF2');
    expect(box.align).toBe('center');
  });

  it('sets the fitted size about 5% under the renderer’s', () => {
    const comic = comicOf([bubble({ text: 'Hello world' })]);
    const sheet = sheetFor(comic, pageBoxFor(comic));
    const [box] = boxesFor(comic);
    // Half-points on the sheet: page units x the scale, a tenth of a twip a
    // half-point, 5% off.
    const onSheet = box.size / 2; // points
    const drawn = (box.size / (sheet.xScale * 0.1 * 0.95)) * 0.48 * sheet.xScale / 9.6;
    expect(onSheet).toBeLessThan(drawn);
    expect(onSheet / drawn).toBeCloseTo(0.95, 1);
    // A fixed size is kept, not re-fitted: 40 page units is 40 x the scale.
    const fixed = boxesFor(comicOf([bubble({ fontSize: 40 })]));
    expect(fixed[0].size).toBe(Math.round(40 * sheet.xScale * 0.1 * 0.95));
  });

  it('is filled, has no outline, no insets, no autofit and wraps', () => {
    const xml = overlayXml(boxesFor(comicOf([bubble({ fill: '#ffffff' })])));
    expect(xml).toContain('<a:solidFill><a:srgbClr val="FFFFFF"/></a:solidFill>');
    expect(xml).toContain('<a:ln><a:noFill/></a:ln>');
    expect(xml).toContain('lIns="0" tIns="0" rIns="0" bIns="0"');
    expect(xml).toContain('<a:noAutofit/>');
    expect(xml).toContain('wrap="square"');
    // In front of the picture, not behind the text, and not part of the flow.
    expect(xml).toContain('behindDoc="0"');
    expect(xml).toContain('<wp:wrapNone/>');
  });

  it('asks for a font Word has, in the app’s alignment', () => {
    const xml = overlayXml(boxesFor(comicOf([bubble()])));
    // The comic-body stack starts with Comic Neue, which is this app's own web
    // font: Word does not have it, so the box asks for the first family of the
    // stack Word does have — Comic Sans MS — and Word draws the words in a face
    // it is sure to have rather than substituting one of its own.
    expect(xml).toContain('w:ascii="Comic Sans MS"');
    expect(xml).toContain('w:hAnsi="Comic Sans MS"');
    expect(xml).not.toContain('Comic Neue');
    expect(xml).toContain('<w:jc w:val="center"/>');
    // The words start at the top of the box, where the renderer starts them
    // (a bubble's Textbox is built with originY: 'top').
    expect(xml).toContain('w:before="0" w:after="0"');
    expect(xml).toContain('anchor="t"');
  });

  it('takes the font an object names from the registry, when Word has it', () => {
    registerFont('test/fonts', 'Arial Black, sans-serif');
    const comic = comicOf([bubble({ font: 'test/fonts' })]);
    const [box] = boxesFor(comic);
    expect(box.font).toBe('Arial Black');
    expect(overlayXml([box])).toContain('w:ascii="Arial Black"');
    // An object that names no font is drawn in the app's own fallback stack,
    // whose first family Word has is Comic Sans MS.
    expect(fontOf({})).toBe('Comic Sans MS');
    expect(fontOf(null)).toBe('Comic Sans MS');
    expect(fontOf({ font: 'nobody/registered-this' })).toBe('Comic Sans MS');
  });

  it('never names a font Word does not install', () => {
    // The look fonts' stacks start with the app's web fonts; a box may not ask
    // Word for one of those, because Word would substitute a face nobody sized
    // these boxes against.
    registerFont('test/web-only', '"Comic Neue", "Chalkboard SE", cursive');
    registerFont('test/with-a-word-font', '"Segoe Print", "Trebuchet MS", cursive');
    expect(fontOf({ font: 'test/web-only' })).toBe('Comic Sans MS');
    expect(fontOf({ font: 'test/with-a-word-font' })).toBe('Trebuchet MS');
    for (const font of ['test/web-only', 'test/with-a-word-font', 'core/comic-body', '']) {
      expect(fontOf({ font })).not.toBe('Comic Neue');
    }
  });

  it('names no part and asks for no relationship', () => {
    const comics = comicOf([bubble(), caption()]);
    const answer = makeOverlay(comics)(0, pageBoxFor(comics));
    expect(answer.rels).toBeUndefined();
    expect(overlayXml(boxesFor(comics))).not.toContain('r:embed');
  });

  it('paints the plain fallback in the bubble’s own fill, not see-through', () => {
    const xml = overlayXml(boxesFor(comicOf([bubble({ fill: '#FFF6C8' })])));
    // A reader that falls back to VML kept a see-through box before: the baked
    // words showed through the live ones and the page was unreadable.
    expect(xml).toContain('filled="t"');
    expect(xml).toContain('fillcolor="#FFF6C8"');
    expect(xml).not.toContain('filled="f"');
  });
});

describe('the measure the page was drawn with', () => {
  /**
   * A measure with the width a Chinese face really has: a character is one em
   * wide, not the half em the per-letter estimate assumes.
   */
  const wide = (text, size) => [...String(text)].reduce(
    (sum, ch) => sum + (/[\u2E80-\u9FFF\uFF00-\uFFEF]/.test(ch) ? size : size * 0.53), 0,
  );

  it('fits a Chinese line by its real width, not by the Latin estimate', () => {
    const comic = comicOf([bubble({ text: '你好，世界' })]);
    const object = comic.pages[0].objects[0];
    const area = textAreaOf(object);
    const sheet = sheetFor(comic, pageBoxFor(comic));
    const withCanvas = overlayBoxes(comic, 0, pageBoxFor(comic), { measureFor: () => wide });
    const fitted = fontSizeFor(object.text, area.rule, object.fontSize, wide);
    expect(withCanvas[0].size).toBe(Math.max(2, Math.round(fitted * sheet.xScale * 0.1 * OVERLAY_SHRINK)));
    // The estimate counts a Chinese character as about half an em, so it picks
    // a size nearly twice too big for this bubble, and Word would clip it.
    const estimated = overlayBoxes(comic, 0, pageBoxFor(comic));
    expect(estimated[0].size).toBeGreaterThan(withCanvas[0].size);
  });

  it('asks the measure for each object, and keeps the estimate where it has none', () => {
    const comic = comicOf([bubble({ id: 'obj_one', text: '你好，世界' }), caption({ id: 'obj_two' })]);
    const asked = [];
    const boxes = overlayBoxes(comic, 0, pageBoxFor(comic), {
      measureFor: (object) => {
        asked.push(object.id);
        return object.type === 'bubble' ? wide : null;
      },
    });
    expect(asked).toEqual(['obj_one', 'obj_two']);
    // The caption had no canvas measure of its own, so the estimate fitted it.
    expect(boxes).toHaveLength(2);
    expect(boxes[1].size).toBe(overlayBoxes(comic, 0, pageBoxFor(comic))[1].size);
    expect(boxes[0].size).not.toBe(overlayBoxes(comic, 0, pageBoxFor(comic))[0].size);
  });
});

describe('boxes Word could not place', () => {
  it('leaves out a box whose numbers are past the end of Word’s range', () => {
    const huge = comicOf([bubble({ w: 1000000, h: 1000000 })]);
    const layout = planLayout(huge, 'a4');
    // Its width alone on the sheet would be more than an EMU offset may be.
    expect(Math.round(0.7 * 1000000 * (layout.cx / EMU_PER_TWIP / 1240) * EMU_PER_TWIP)).toBeGreaterThan(EMU_MAX);
    expect(boxesFor(huge)).toEqual([]);
    expect(overlayXml(boxesFor(huge))).toBe('');
    // The same page with a bubble of a sensible size is drawn.
    expect(boxesFor(comicOf([bubble({ w: 400, h: 300 })]))).toHaveLength(1);
  });

  it('leaves out a box over something the page itself does not show', () => {
    // The page is 1240 wide and the picture is that page, so a bubble starting
    // one unit past its right edge is not in the file anywhere: no box is made
    // for it, even though that box would sit comfortably on the paper beside
    // the picture.
    const comic = comicOf([
      bubble({ id: 'obj_off', text: 'Off', x: 1241, y: 100, w: 40 }),
      bubble({ id: 'obj_on', text: 'On', x: 100, y: 100 }),
    ]);
    expect(comic.page.width).toBe(1240);
    expect(boxesFor(comic).map((box) => box.text)).toEqual(['On']);
    // The paper, unlike the picture, would have taken it: the picture is what
    // says no.
    const sheet = sheetFor(comic, pageBoxFor(comic));
    expect(sheet.left + 1241 * sheet.xScale).toBeLessThan(sheet.paperWidth);
    // A bubble that hangs into the page from the left by its own width is out
    // too, and one that is only just inside it is kept.
    expect(boxesFor(comicOf([bubble({ text: 'Past', x: 1200, y: 100 })]))).toEqual([]);
    expect(boxesFor(comicOf([bubble({ text: 'Inside', x: 700, y: 100 })]))).toHaveLength(1);
  });

  it('leaves out a box that would hang off the sheet, or start before it', () => {
    const comic = comicOf([
      bubble({ id: 'obj_too_far', text: 'Far', x: 1200, y: 100 }),
      bubble({ id: 'obj_before', text: 'Before', x: -260, y: 100 }),
      bubble({ id: 'obj_fine', text: 'Fine', x: 100, y: 100 }),
    ]);
    const boxes = boxesFor(comic);
    expect(boxes.map((box) => box.text)).toEqual(['Fine']);
    const sheet = sheetFor(comic, pageBoxFor(comic));
    expect(boxes[0].left + boxes[0].width).toBeLessThanOrEqual(sheet.paperWidth * EMU_PER_TWIP);
    expect(sheet.paperWidth).toBe(11906);
  });

  it('leaves out a box that is on the picture but would run past the paper', () => {
    // The writer fits the picture inside the margins, so a box on the picture
    // is always on the sheet and only onPicture ever says no. A caller's own
    // box need not fit: here the picture sits at the sheet's own left edge and
    // is wider than the sheet, so the bubble at its right end is still on the
    // picture while its words would hang off the paper's right edge.
    const comic = comicOf([bubble({ id: 'obj_edge', text: 'Edge', x: 880, y: 200 })]);
    const area = textAreaOf(comic.pages[0].objects[0]);
    // On the comic page itself: the words are in the picture, so onPicture is
    // happy with them.
    expect(880 + area.x + area.width).toBeLessThanOrEqual(1240);
    // And they do get a box when the writer's own box places the picture.
    expect(boxesFor(comic)).toHaveLength(1);

    const widePicture = { ...pageBoxFor(comic), left: 0, cx: 12500 * EMU_PER_TWIP };
    const sheet = sheetFor(comic, widePicture);
    expect(sheet.paperWidth).toBe(11906);
    const left = sheet.left + (880 + area.x) * sheet.xScale;
    expect(left + area.width * sheet.xScale).toBeGreaterThan(sheet.paperWidth);
    // Only the paper says no: no box, and nothing written for it.
    expect(overlayBoxes(comic, 0, widePicture)).toEqual([]);
    expect(overlayXml(overlayBoxes(comic, 0, widePicture))).toBe('');
  });
});

describe('which objects get no box', () => {
  it('leaves a rotated bubble and a rotated caption with their baked words', () => {
    const comic = comicOf([bubble({ rotation: 90 }), caption({ rotation: -15 }), bubble({ id: 'obj_upright' })]);
    const boxes = boxesFor(comic);
    expect(boxes).toHaveLength(1);
    expect(boxes[0].text).toBe('Hello world');
    expect(overlayXml(boxesFor(comicOf([bubble({ rotation: 3 })])))).toBe('');
  });

  it('leaves a sound word alone: its box is invisible and its art is the drawing', () => {
    const comic = comicOf([{
      id: 'obj_sfx', type: 'sfx', x: 10, y: 10, w: 300, h: 200, rotation: 0,
      text: 'BOOM!', fill: '#ffdd00', stroke: '#000000', color: '#000000',
    }]);
    expect(boxesFor(comic)).toEqual([]);
    expect(overlayXml(boxesFor(comic))).toBe('');
  });

  it('leaves a flipped object alone, and an empty one', () => {
    const comic = comicOf([
      bubble({ id: 'obj_flip', flipX: true }),
      bubble({ id: 'obj_blank', text: '   ' }),
      caption({ id: 'obj_notype', w: 0 }),
    ]);
    expect(boxesFor(comic)).toEqual([]);
  });

  it('answers an empty string when the page has nothing to cover', () => {
    const comic = comicOf([{ id: 'obj_pic', type: 'image', x: 0, y: 0, w: 100, h: 100, assetHash: 'a'.repeat(64) }]);
    expect(boxesFor(comic)).toEqual([]);
    expect(overlayXml([])).toBe('');
    expect(makeOverlay(comic)(0, pageBoxFor(comic))).toEqual({ xml: '' });
  });

  it('answers an empty string for a page box with nothing usable in it', () => {
    expect(overlayBoxes(comicOf([bubble()]), 0, { cx: 0, cy: 0, pageWidth: 0, pageHeight: 0 })).toEqual([]);
    expect(overlayBoxes(comicOf([bubble()]), 0, null)).toEqual([]);
    expect(sheetFor(comicOf([bubble()]), null)).toBe(null);
    // A page the comic does not have is not an error, it is nothing to draw.
    expect(overlayBoxes(comicOf([bubble()]), 7, pageBoxFor(comicOf([bubble()])))).toEqual([]);
  });
});

describe('the XML a reader is given', () => {
  it('parses, and declares every prefix it uses', async () => {
    const comic = comicOf([bubble(), caption()]);
    const xml = await docXmlOf(comic, { overlay: makeOverlay(comic) });
    const doc = parse(xml);
    const root = doc.documentElement;
    expect(root.lookupNamespaceURI('mc')).toBe(MC_NS);
    expect(root.lookupNamespaceURI('wps')).toBe(WPS_NS);
    expect(root.lookupNamespaceURI('v')).toBe(VML_NS);
    expect(root.lookupNamespaceURI('w10')).toBe(W10_NS);
    // Every prefix on every element and attribute resolves through the root.
    for (const element of elementsOf(doc)) {
      const colon = element.tagName.indexOf(':');
      if (colon > 0) {
        const prefix = element.tagName.slice(0, colon);
        expect(element.lookupNamespaceURI(prefix), `${element.tagName} uses an undeclared prefix`).toBeTruthy();
      }
      for (const attribute of Array.from(element.attributes)) {
        const at = attribute.name.indexOf(':');
        if (at > 0 && attribute.name !== 'xmlns' && !attribute.name.startsWith('xmlns:')) {
          const prefix = attribute.name.slice(0, at);
          expect(element.lookupNamespaceURI(prefix), `${attribute.name} uses an undeclared prefix`).toBeTruthy();
        }
      }
    }
  });

  it('holds a modern shape and a plain fallback, in one run each', async () => {
    const comic = comicOf([bubble()]);
    const xml = await docXmlOf(comic, { overlay: makeOverlay(comic) });
    const doc = parse(xml);
    expect(doc.getElementsByTagName('mc:AlternateContent')).toHaveLength(1);
    expect(doc.getElementsByTagName('mc:Choice')[0].getAttribute('Requires')).toBe('wps');
    expect(doc.getElementsByTagName('wps:wsp')).toHaveLength(1);
    // The two alternatives are a drawing and a picture, inside a run: the
    // order Word itself writes, so neither half is nested where the schema
    // does not allow it.
    const alternate = doc.getElementsByTagName('mc:AlternateContent')[0];
    expect(alternate.parentNode.tagName).toBe('w:r');
    expect(alternate.children[0].children[0].tagName).toBe('w:drawing');
    expect(alternate.children[1].children[0].tagName).toBe('w:pict');
    expect(doc.getElementsByTagName('mc:Fallback')[0].getElementsByTagName('v:shape')).toHaveLength(1);
    // The box is in the same paragraph as its page's picture, after it.
    const paragraph = doc.getElementsByTagName('w:p')[0];
    expect(paragraph.getElementsByTagName('wp:inline')).toHaveLength(1);
    expect(paragraph.getElementsByTagName('mc:AlternateContent')).toHaveLength(1);
    expect(paragraph.children).toHaveLength(3);
  });

  it('gives every shape its own docPr id, and never a page picture’s', async () => {
    const first = [bubble({ id: 'obj_a' }), bubble({ id: 'obj_b', x: 100, y: 600 })];
    const second = [bubble({ id: 'obj_c' })];
    const comic = { title: 'Two pages', page: { width: 1240, height: 1754 }, pages: [page(first), page(second, { id: 'page_2' })] };
    const xml = await docXmlOf(comic, { overlay: makeOverlay(comic) });
    const doc = parse(xml);
    const ids = Array.from(doc.getElementsByTagName('wp:docPr')).map((node) => node.getAttribute('id'));
    expect(ids).toHaveLength(5); // two page pictures and three boxes
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ids) expect(Number(id)).toBeGreaterThan(0);
    // Every id is a whole number, as Word requires.
    for (const id of ids) expect(String(Number(id))).toBe(id);
  });

  it('escapes the words the way docx-a does, and drops what Word refuses', async () => {
    const text = 'Fish & <chips> "please"\u0007 😀';
    const comic = comicOf([bubble({ text })]);
    const xml = overlayXml(boxesFor(comic));
    expect(xml).toContain('Fish &amp; &lt;chips&gt; &quot;please&quot; 😀');
    expect(xml).not.toContain('\u0007');
    // And the whole file still parses with it in it.
    const doc = parse(await docXmlOf(comic, { overlay: makeOverlay(comic) }));
    const typed = Array.from(doc.getElementsByTagName('w:t')).map((node) => node.textContent);
    expect(typed).toContain('Fish & <chips> "please" 😀');
  });

  it('marks a right-to-left line, as the words script does', () => {
    const comic = comicOf([bubble({ text: 'שלום' })]);
    const [box] = boxesFor(comic);
    expect(box.rtl).toBe(true);
    const xml = overlayXml([box]);
    expect(xml).toContain('<w:bidi/>');
    expect(xml).toContain('<w:rtl/>');
    expect(xml).toContain('w:jc w:val="center"');
  });

  it('keeps a typed line break as a break, not as a paragraph', () => {
    const comic = comicOf([bubble({ text: 'One\ntwo' })]);
    const xml = overlayXml(boxesFor(comic));
    // The words are written once for the modern half and once for the plain
    // fallback, and each half holds one paragraph with a break in it.
    expect(xml.match(/<w:br\/>/g)).toHaveLength(2);
    expect(xml.match(/<w:p>/g)).toHaveLength(2);
  });

  it('leaves the file byte for byte the same without the mode', async () => {
    const comic = comicOf([bubble()]);
    const plain = await docXmlOf(comic);
    const nulled = await docXmlOf(comic, { overlay: () => null });
    expect(plain).toBe(nulled);
    // And the words are not in it anywhere: no box, no extra run.
    expect(parse(plain).getElementsByTagName('mc:AlternateContent')).toHaveLength(0);
  });
});

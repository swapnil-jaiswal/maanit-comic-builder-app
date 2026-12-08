// @vitest-environment jsdom
/**
 * The XML parts of a Word file (Word export, piece docx-a).
 *
 * Each builder is parsed with the browser's own XML parser (jsdom's
 * DOMParser), so a part that Word would refuse as malformed fails here first.
 * The order checks are about the strict order the OOXML schema demands: Word
 * says "unreadable content" for a misplaced w:sectPr or a w:pPr after a run.
 */
import { describe, it, expect } from 'vitest';
import {
  A_NS, CT_NS, PAPER, PIC_NS, PKG_REL_NS, REL_TYPES, R_NS, W_NS, WP_NS,
  appXml, cleanText, contentTypesXml, coreXml, documentRelsXml, documentXml,
  escapeXml, isRtl, paragraphXml, pictureParagraphXml, rootRelsXml,
  sectionPropertiesXml, stylesXml,
} from '../../src/packages/docx/ooxml.js';

/**
 * Parse a part, and fail loudly if it is not well-formed XML.
 *
 * A bare fragment (one paragraph, one section's properties) has no namespace
 * declaration of its own: it is written to sit inside word/document.xml, which
 * declares them. Such a fragment is parsed inside a stand-in element that
 * declares exactly the namespaces the document does, so nothing about the
 * fragment's own markup is changed by the test.
 */
function parse(xml) {
  const namespaces = `xmlns:w="${W_NS}" xmlns:r="${R_NS}" xmlns:wp="${WP_NS}"`
    + ` xmlns:a="${A_NS}" xmlns:pic="${PIC_NS}"`;
  const whole = xml.startsWith('<?xml')
    ? xml
    : `<?xml version="1.0" encoding="UTF-8"?><stand-in ${namespaces}>${xml}</stand-in>`;
  const doc = new window.DOMParser().parseFromString(whole, 'application/xml');
  const errors = doc.getElementsByTagName('parsererror');
  expect(errors.length, errors.length ? errors[0].textContent : '').toBe(0);
  return doc;
}

/** Every child element's local name, in document order. */
function childNames(element) {
  return Array.from(element.children).map((child) => child.localName);
}

/** The first element with this local name, or null. */
function first(doc, name) {
  return doc.getElementsByTagName(name)[0] || null;
}

describe('text and escaping', () => {
  it('escapes the four characters XML marks up', () => {
    expect(escapeXml('a & b < c > d "e"')).toBe('a &amp; b &lt; c &gt; d &quot;e&quot;');
    expect(escapeXml('JJ & Mikey')).toBe('JJ &amp; Mikey');
  });

  it('keeps a line break and a tab, and takes out what Word refuses', () => {
    expect(cleanText('a\r\nb\rc')).toBe('a\nb\nc');
    expect(cleanText('a\u0000b\u0007c\u001fd')).toBe('abcd');
    expect(cleanText('tab\there')).toBe('tab\there');
    // A UTF-16 half on its own is not a character.
    expect(cleanText('a\uD800b')).toBe('ab');
    expect(cleanText('a\uDC00b')).toBe('ab');
    // U+FFFE and U+FFFF are non-characters, and XML 1.0 forbids them.
    expect(cleanText('a\uFFFEb\uFFFFc')).toBe('abc');
    expect(escapeXml('so\uFFFEon')).toBe('soon');
  });

  it('keeps an emoji, a Devanagari word and 2000 characters whole', () => {
    expect(escapeXml('Wow 😀!')).toBe('Wow 😀!');
    expect(escapeXml('नमस्ते')).toBe('नमस्ते');
    expect(cleanText('x'.repeat(2000))).toHaveLength(2000);
  });

  it('knows which language a line starts in', () => {
    expect(isRtl('שלום עולם')).toBe(true);
    expect(isRtl('مرحبا')).toBe(true);
    expect(isRtl('2024: שלום')).toBe(true);
    expect(isRtl('Hello')).toBe(false);
    expect(isRtl('नमस्ते')).toBe(false);
    expect(isRtl('😀')).toBe(false);
    expect(isRtl('')).toBe(false);
  });
});

describe('paragraphXml', () => {
  it('puts paragraph properties before the runs, in the schema order', () => {
    const doc = parse(paragraphXml({
      text: 'Words', style: 'Heading2', keepNext: true, pageBreakBefore: true, align: 'center',
    }));
    const paragraph = first(doc, 'w:p');
    expect(childNames(paragraph)).toEqual(['pPr', 'r']);
    const properties = paragraph.children[0];
    expect(childNames(properties)).toEqual(['pStyle', 'keepNext', 'pageBreakBefore', 'jc']);
    expect(properties.children[0].getAttribute('w:val')).toBe('Heading2');
  });

  it('turns a typed line break into w:br and a tab into w:tab, keeping spaces', () => {
    const doc = parse(paragraphXml({ text: 'one\ntwo\tthree  four' }));
    const run = doc.getElementsByTagName('w:r')[0];
    const pieces = Array.from(run.children);
    expect(pieces[0].localName).toBe('rPr');
    expect(pieces.slice(1).map((piece) => piece.localName)).toEqual(['t', 'br', 't', 'tab', 't']);
    const texts = doc.getElementsByTagName('w:t');
    expect(Array.from(texts).map((t) => t.textContent)).toEqual(['one', 'two', 'three  four']);
    for (const t of texts) expect(t.getAttribute('xml:space')).toBe('preserve');
  });

  it('lays a right-to-left line out right to left, and a Devanagari one left to right', () => {
    const hebrew = parse(paragraphXml({ text: 'שלום' }));
    expect(hebrew.getElementsByTagName('w:bidi')).toHaveLength(1);
    expect(hebrew.getElementsByTagName('w:rtl')).toHaveLength(1);

    const hindi = parse(paragraphXml({ text: 'नमस्ते' }));
    expect(hindi.getElementsByTagName('w:bidi')).toHaveLength(0);
    expect(hindi.getElementsByTagName('w:rtl')).toHaveLength(0);
  });

  it('makes no empty run for an empty line', () => {
    const doc = parse(paragraphXml({ text: '' }));
    expect(doc.getElementsByTagName('w:r')).toHaveLength(0);
    expect(doc.getElementsByTagName('w:p')).toHaveLength(1);
  });

  it('carries a 2000-character line in one part', () => {
    const long = 'A'.repeat(2000);
    const doc = parse(paragraphXml({ text: long }));
    expect(first(doc, 'w:t').textContent).toBe(long);
  });
});

describe('pictureParagraphXml', () => {
  /** The same markup a page's picture is built with. */
  function picture(extra = {}) {
    return pictureParagraphXml({
      relId: 'rId2', docPrId: 3, name: 'word/media/page003.png', description: 'Page 3',
      cx: 1000, cy: 2000, ...extra,
    });
  }

  it('builds wp:inline in its schema order, after the paragraph properties', () => {
    const doc = parse(picture());
    const paragraph = first(doc, 'w:p');
    expect(childNames(paragraph)).toEqual(['pPr', 'r']);
    const inline = first(doc, 'wp:inline');
    expect(childNames(inline)).toEqual(['extent', 'effectExtent', 'docPr', 'cNvGraphicFramePr', 'graphic']);
    expect(inline.children[0].getAttribute('cx')).toBe('1000');
    expect(first(doc, 'wp:docPr').getAttribute('id')).toBe('3');
    expect(first(doc, 'a:blip').getAttribute('r:embed')).toBe('rId2');
    expect(first(doc, 'a:graphicData').getAttribute('uri')).toBe('http://schemas.openxmlformats.org/drawingml/2006/picture');
  });

  it('starts a fresh sheet only when asked', () => {
    expect(parse(picture()).getElementsByTagName('w:pageBreakBefore')).toHaveLength(0);
    expect(parse(picture({ pageBreakBefore: true })).getElementsByTagName('w:pageBreakBefore')).toHaveLength(1);
  });

  it('places an overlay in the picture paragraph, after the picture', () => {
    const doc = parse(picture({ extraXml: '<w:r><w:t>over</w:t></w:r>' }));
    expect(childNames(first(doc, 'w:p'))).toEqual(['pPr', 'r', 'r']);
    // No overlay means no difference at all, not an empty run.
    expect(picture({ extraXml: '' })).toBe(picture());
  });
});

describe('documentXml', () => {
  it('puts the section properties last in the body, where the schema wants them', () => {
    const doc = parse(documentXml(
      [paragraphXml({ text: 'one' }), paragraphXml({ text: 'two' })],
      sectionPropertiesXml({ paper: 'a4' }),
    ));
    const body = first(doc, 'w:body');
    expect(childNames(body)).toEqual(['p', 'p', 'sectPr']);
    expect(body.lastElementChild.localName).toBe('sectPr');
  });

  it('declares the namespaces the drawing needs', () => {
    const xml = documentXml([], sectionPropertiesXml());
    for (const part of ['w', 'r', 'wp', 'pic']) expect(xml).toContain(`xmlns:${part}="`);
    expect(parse(xml).documentElement.namespaceURI).toBe(W_NS);
  });
});

describe('sectionPropertiesXml', () => {
  it('is A4 or Letter, portrait or landscape, with 10 mm margins', () => {
    expect(PAPER.a4).toEqual({ w: 11906, h: 16838 });
    expect(PAPER.letter).toEqual({ w: 12240, h: 15840 });

    const tall = parse(sectionPropertiesXml({ paper: 'a4' }));
    expect(first(tall, 'w:pgSz').getAttribute('w:w')).toBe('11906');
    expect(first(tall, 'w:pgSz').getAttribute('w:h')).toBe('16838');
    expect(first(tall, 'w:pgSz').getAttribute('w:orient')).toBeNull();
    expect(first(tall, 'w:pgMar').getAttribute('w:top')).toBe('567');

    const wide = parse(sectionPropertiesXml({ paper: 'a4', landscape: true }));
    expect(first(wide, 'w:pgSz').getAttribute('w:w')).toBe('16838');
    expect(first(wide, 'w:pgSz').getAttribute('w:h')).toBe('11906');
    expect(first(wide, 'w:pgSz').getAttribute('w:orient')).toBe('landscape');

    const letter = parse(sectionPropertiesXml({ paper: 'letter', landscape: true }));
    expect(first(letter, 'w:pgSz').getAttribute('w:w')).toBe('15840');
    expect(first(letter, 'w:pgSz').getAttribute('w:h')).toBe('12240');

    // An unknown paper is A4, as in the PDF dialog.
    expect(first(parse(sectionPropertiesXml({ paper: 'a5' })), 'w:pgSz').getAttribute('w:w')).toBe('11906');
  });

  it('keeps pgSz before pgMar, and writes no untyped grid', () => {
    const doc = parse(sectionPropertiesXml());
    // A sheet size and its margins, and nothing else: w:docGrid carries only
    // an untyped pitch, which every reader guesses at differently.
    expect(childNames(first(doc, 'w:sectPr'))).toEqual(['pgSz', 'pgMar']);
    expect(sectionPropertiesXml()).not.toContain('docGrid');
  });
});

describe('stylesXml', () => {
  it('names a standard font and both headings, with complex-script sizes', () => {
    const doc = parse(stylesXml());
    expect(doc.documentElement.namespaceURI).toBe(W_NS);
    const text = stylesXml();
    expect(text).toContain('w:ascii="Calibri"');
    expect(text).toContain('w:cs="Arial"');
    expect(text).toContain('<w:szCs w:val="22"/>');
    const ids = Array.from(doc.getElementsByTagName('w:style')).map((style) => style.getAttribute('w:styleId'));
    expect(ids).toEqual(['Normal', 'Heading1', 'Heading2']);
    // A style's own children are name, basedOn, next, qFormat, pPr, rPr.
    const heading = Array.from(doc.getElementsByTagName('w:style')).find((style) => style.getAttribute('w:styleId') === 'Heading1');
    expect(childNames(heading)).toEqual(['name', 'basedOn', 'next', 'qFormat', 'pPr', 'rPr']);
    expect(childNames(first(doc, 'w:style'))).toEqual(['name', 'qFormat']);
  });

  it('names English, and no other language for the whole file', () => {
    // w:bidi="ar-SA" claimed every file's complex script was Arabic: a Hebrew,
    // Hindi or Greek line then came out in a face chosen for Arabic and was
    // laid out right to left even when the line was not.
    expect(stylesXml()).toContain('<w:lang w:val="en-GB"/>');
    expect(stylesXml()).not.toContain('w:bidi');
  });
});

describe('properties and the package', () => {
  it('gives the core properties a title and no author or dates', () => {
    const doc = parse(coreXml({ title: 'JJ & Mikey <3' }));
    expect(first(doc, 'dc:title').textContent).toBe('JJ & Mikey <3');
    const xml = coreXml({ title: 'A comic' });
    expect(xml).not.toMatch(/dc:creator|cp:lastModifiedBy|dcterms:created|dcterms:modified/);
    expect(coreXml()).not.toMatch(/<dc:title>/);
  });

  it('names Comic Studio as the application', () => {
    const doc = parse(appXml());
    expect(first(doc, 'Application').textContent).toBe('Comic Studio');
  });

  it('gives every part of the package a content type', () => {
    const doc = parse(contentTypesXml());
    expect(doc.documentElement.namespaceURI).toBe(CT_NS);
    const defaults = Array.from(doc.getElementsByTagName('Default')).map((d) => d.getAttribute('Extension'));
    expect(defaults).toEqual(['rels', 'xml', 'jpg', 'png']);
    const overrides = Array.from(doc.getElementsByTagName('Override')).map((o) => o.getAttribute('PartName'));
    expect(overrides).toEqual([
      '/word/document.xml', '/word/styles.xml', '/docProps/core.xml', '/docProps/app.xml',
    ]);
  });

  it('links the document to its styles and to every picture', () => {
    const root = parse(rootRelsXml());
    expect(root.documentElement.namespaceURI).toBe(PKG_REL_NS);
    const ids = Array.from(root.getElementsByTagName('Relationship')).map((r) => r.getAttribute('Id'));
    expect(ids).toEqual(['rId1', 'rId2', 'rId3']);

    const doc = parse(documentRelsXml([
      { id: 'rId1', type: 'styles', target: 'styles.xml' },
      { id: 'rId2', type: 'image', target: 'word/media/page001.jpg' },
      { id: 'rIdOv1', type: 'http://example.invalid/type', target: 'media/over.png' },
    ]));
    const rels = Array.from(doc.getElementsByTagName('Relationship'));
    expect(rels.map((r) => r.getAttribute('Id'))).toEqual(['rId1', 'rId2', 'rIdOv1']);
    expect(rels[0].getAttribute('Type')).toBe(REL_TYPES.styles);
    expect(rels[1].getAttribute('Type')).toBe(REL_TYPES.image);
    expect(rels[2].getAttribute('Type')).toBe('http://example.invalid/type');
  });
});

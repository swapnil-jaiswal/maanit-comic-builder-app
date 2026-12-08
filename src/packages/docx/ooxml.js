/**
 * The XML parts of a Word file, built as text (Word export, piece docx-a).
 *
 * The app has no .docx library, so WordprocessingML is written by hand, the
 * same way src/packages/pdf/writer.js writes a PDF. It is a small amount of
 * XML: a content-type table, two relationship files, the document, a styles
 * sheet and two properties files. Nothing is compressed here; writer.js puts
 * these strings in the zip.
 *
 * Two rules are easy to break by accident and make Word say "unreadable
 * content", so they are spelled out where they are applied:
 *
 *  - a child element goes where the schema says it goes: paragraph properties
 *    before runs, section properties last in the body, run properties in the
 *    schema's own order (rFonts, b, i, sz, szCs, rtl);
 *  - text is escaped, and the characters Word rejects (the C0 controls it
 *    never draws) are taken out before they reach the file.
 *
 * Pure: no DOM, no Fabric.js, no browser API at all.
 */

/** The main WordprocessingML namespace. */
export const W_NS = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
/** Relationships, as used by r:embed and by the .rels files. */
export const R_NS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
/** DrawingML, for pictures and the shapes an overlay adds. */
export const A_NS = 'http://schemas.openxmlformats.org/drawingml/2006/main';
/** The picture shape a page image is drawn in. */
export const PIC_NS = 'http://schemas.openxmlformats.org/drawingml/2006/picture';
/** Wordprocessing drawing: wp:inline and wp:docPr. */
export const WP_NS = 'http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing';
/** The shape language a text box is written in (the overlay of piece docx-c). */
export const WPS_NS = 'http://schemas.microsoft.com/office/word/2010/wordprocessingShape';
/** Markup compatibility: mc:AlternateContent, which keeps a shape readable everywhere. */
export const MC_NS = 'http://schemas.openxmlformats.org/markup-compatibility/2006';
/** The older drawing language, used for the plain fallback of a shape. */
export const VML_NS = 'urn:schemas-microsoft-com:vml';
/** The Word half of VML: w10:wrap puts a fallback shape in front of the text. */
export const W10_NS = 'urn:schemas-microsoft-com:office:word';
/** The package's own relationships namespace (used by the two .rels files). */
export const PKG_REL_NS = 'http://schemas.openxmlformats.org/package/2006/relationships';
/** The package's content-type table namespace. */
export const CT_NS = 'http://schemas.openxmlformats.org/package/2006/content-types';

/** Paper sizes in twips, portrait. A4 is the PDF dialog's default too. */
export const PAPER = Object.freeze({
  a4: Object.freeze({ w: 11906, h: 16838 }),
  letter: Object.freeze({ w: 12240, h: 15840 }),
});

/** 1 inch is 1440 twips and 914400 EMU, so one twip is 635 EMU. */
export const TWIPS_PER_INCH = 1440;
export const EMU_PER_INCH = 914400;
export const EMU_PER_TWIP = EMU_PER_INCH / TWIPS_PER_INCH;

/** About 10 mm of white all round, in twips (1 mm is 56.7 twips). */
export const MARGIN_TWIPS = 567;

/** The type of the file this package writes. */
export const DOCX_MIME = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

/** The relationship types a document needs, by short name. */
export const REL_TYPES = Object.freeze({
  officeDocument: `${R_NS}/officeDocument`,
  styles: `${R_NS}/styles`,
  image: `${R_NS}/image`,
  coreProperties: 'http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties',
  extendedProperties: `${R_NS}/extended-properties`,
});

/** The first line of every XML part. */
const XML_DECL = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';

/** The body font. Word, Google Docs, LibreOffice and Pages all have it. */
const FONT = 'Calibri';
/** The font a complex script (Arabic, Hebrew, Devanagari) is drawn in. */
const CS_FONT = 'Arial';

/**
 * The characters Word never draws and the XML parser may refuse: the C0
 * controls except a tab and a line break, DEL, and the two non-characters
 * U+FFFE and U+FFFF, which XML 1.0 forbids outright. A regular expression is
 * the only readable way to say this, so the control-character rule is waived
 * here.
 */
// eslint-disable-next-line no-control-regex
const BAD_CONTROLS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F\uFFFE\uFFFF]/g;

/**
 * A UTF-16 half without its other half: not a character at all. The lookahead
 * and lookbehind say exactly that.
 */
const LONE_SURROGATES = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g;

/** A character that is read right to left. */
const RTL_CHAR = /[\u0590-\u08FF\uFB1D-\uFDFD\uFE70-\uFEFC\u{10800}-\u{10FFF}\u{1E800}-\u{1EFFF}]/u;

/**
 * A character that is read left to right. Letters only: digits, punctuation,
 * spaces and emoji have no direction of their own and are skipped by the
 * caller. The wide ranges cover the Thai, Lao and Tibetan blocks, whose vowel
 * signs are combining marks — harmless here, since each character is tested on
 * its own — so the misleading-character-class rule is waived on this line.
 */
// eslint-disable-next-line no-misleading-character-class
const LTR_CHAR = /[A-Za-z\u00C0-\u024F\u0370-\u058F\u0900-\u0DFF\u0E00-\u0FFF\u1D00-\u1FFF\u2C60-\u2C7F\uA720-\uA7FF\uFB00-\uFB06]/u;

/**
 * The words of a field as Word may receive them: typed line breaks kept as
 * line feeds, and nothing Word would refuse — no lone surrogate, no C0
 * control, no DEL, and neither of the two non-characters XML 1.0 forbids.
 * @param {unknown} value
 * @returns {string}
 */
export function cleanText(value) {
  const text = value === undefined || value === null ? '' : String(value);
  return text
    .replace(/\r\n?/g, '\n')
    .replace(LONE_SURROGATES, '')
    .replace(BAD_CONTROLS, '');
}

/**
 * Text for an XML text node or an attribute value.
 * @param {unknown} value
 * @returns {string}
 */
export function escapeXml(value) {
  return cleanText(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/**
 * Is the first character that has a direction read right to left?
 *
 * Digits, punctuation, spaces and emoji have no direction of their own, so
 * they are skipped: "2024: שלום" is still a Hebrew line. A line with no
 * directional character at all is left to right.
 * @param {unknown} value
 * @returns {boolean}
 */
export function isRtl(value) {
  const text = cleanText(value);
  for (const character of text) {
    if (RTL_CHAR.test(character)) return true;
    if (LTR_CHAR.test(character)) return false;
  }
  return false;
}

/**
 * The run properties, in the order the schema wants them.
 * @param {{ bold?: boolean, italic?: boolean, rtl?: boolean, size?: number }} [options]
 *   `size` is in half-points, as w:sz wants it
 * @returns {string}
 */
function runProperties({ bold = false, italic = false, rtl = false, size = 0 } = {}) {
  const parts = [`<w:rFonts w:ascii="${FONT}" w:hAnsi="${FONT}" w:cs="${CS_FONT}" w:eastAsia="${FONT}"/>`];
  if (bold) parts.push('<w:b/>');
  if (italic) parts.push('<w:i/>');
  if (size > 0) {
    parts.push(`<w:sz w:val="${size}"/>`);
    parts.push(`<w:szCs w:val="${size}"/>`);
  }
  if (rtl) parts.push('<w:rtl/>');
  return `<w:rPr>${parts.join('')}</w:rPr>`;
}

/**
 * One run's worth of words: text nodes with their spacing kept, a line break
 * for each typed line, and a tab for each tab. Word only keeps a run of
 * spaces with xml:space="preserve", which is why it is always set.
 * @param {string} text already cleaned
 * @returns {string}
 */
function runBody(text) {
  const out = [];
  for (const piece of text.split(/(\n|\t)/)) {
    if (piece === '') continue;
    if (piece === '\n') out.push('<w:br/>');
    else if (piece === '\t') out.push('<w:tab/>');
    else out.push(`<w:t xml:space="preserve">${escapeXml(piece)}</w:t>`);
  }
  return out.join('');
}

/**
 * One run of words, made right to left when the words are.
 * @param {string} text
 * @param {{ bold?: boolean, italic?: boolean, rtl?: boolean, size?: number }} [options]
 * @returns {string}
 */
export function runXml(text, options = {}) {
  const clean = cleanText(text);
  if (clean === '') return '';
  const rtl = options.rtl === undefined ? isRtl(clean) : Boolean(options.rtl);
  return `<w:r>${runProperties({ ...options, rtl })}${runBody(clean)}</w:r>`;
}

/**
 * One paragraph of words.
 *
 * The properties go first and in the schema's order: pStyle, keepNext,
 * pageBreakBefore, bidi, jc. A right-to-left paragraph also gets w:bidi, so
 * its punctuation lands at the correct end of the line.
 *
 * @param {{
 *   text?: string,
 *   style?: string,
 *   bold?: boolean,
 *   italic?: boolean,
 *   rtl?: boolean,
 *   size?: number,
 *   align?: 'left'|'center'|'right'|'both',
 *   keepNext?: boolean,
 *   pageBreakBefore?: boolean,
 * }} [options]
 * @returns {string}
 */
export function paragraphXml(options = {}) {
  const {
    text = '', style = '', bold = false, italic = false, align = '',
    keepNext = false, pageBreakBefore = false,
  } = options;
  const clean = cleanText(text);
  const rtl = options.rtl === undefined ? isRtl(clean) : Boolean(options.rtl);
  const props = [];
  if (style) props.push(`<w:pStyle w:val="${style}"/>`);
  if (keepNext) props.push('<w:keepNext/>');
  if (pageBreakBefore) props.push('<w:pageBreakBefore/>');
  if (rtl) props.push('<w:bidi/>');
  if (align) props.push(`<w:jc w:val="${align}"/>`);
  const properties = props.length ? `<w:pPr>${props.join('')}</w:pPr>` : '';
  const run = clean === '' ? '' : runXml(clean, { bold, italic, rtl, size: options.size });
  return `<w:p>${properties}${run}</w:p>`;
}

/**
 * One page of the comic as one picture, centred in its paragraph.
 *
 * `extraXml` is run-level XML placed in the same paragraph, after the picture:
 * that is how the overlay hook of writer.js puts editable words over a page
 * without moving the picture. It is empty unless an overlay asked for it, so
 * the paragraph is byte for byte the same without one.
 *
 * @param {{
 *   relId: string,
 *   docPrId: number,
 *   name: string,
 *   description?: string,
 *   cx: number,
 *   cy: number,
 *   extraXml?: string,
 *   pageBreakBefore?: boolean,
 * }} options
 *   `pageBreakBefore` is how one picture is given to each sheet: the paragraph
 *   starts a fresh page, so no empty paragraph (and no empty sheet) is needed
 *   between two pictures.
 * @returns {string}
 */
export function pictureParagraphXml(options) {
  const {
    relId, docPrId, name, description = '', cx, cy, extraXml = '', pageBreakBefore = false,
  } = options;
  const safeName = escapeXml(name);
  const safeDescription = escapeXml(description);
  // wp:inline's children are in a fixed order: extent, effectExtent, docPr,
  // cNvGraphicFramePr, graphic. a:graphicData's uri names the picture schema.
  const drawing = '<w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0">'
    + `<wp:extent cx="${cx}" cy="${cy}"/>`
    + '<wp:effectExtent l="0" t="0" r="0" b="0"/>'
    + `<wp:docPr id="${docPrId}" name="${safeName}" descr="${safeDescription}"/>`
    + '<wp:cNvGraphicFramePr><a:graphicFrameLocks noChangeAspect="1"/></wp:cNvGraphicFramePr>'
    + '<a:graphic><a:graphicData uri="' + PIC_NS + '">'
    + '<pic:pic>'
    + `<pic:nvPicPr><pic:cNvPr id="${docPrId}" name="${safeName}"/><pic:cNvPicPr/></pic:nvPicPr>`
    + `<pic:blipFill><a:blip r:embed="${relId}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>`
    + '<pic:spPr><a:xfrm><a:off x="0" y="0"/>'
    + `<a:ext cx="${cx}" cy="${cy}"/></a:xfrm>`
    + '<a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr>'
    + '</pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>';
  // Nothing but the picture on the line, so the 2% slack in writer.js is
  // never eaten by a paragraph's own spacing.
  const properties = '<w:pPr>'
    + (pageBreakBefore ? '<w:pageBreakBefore/>' : '')
    + '<w:spacing w:before="0" w:after="0" w:line="240" w:lineRule="auto"/>'
    + '<w:jc w:val="center"/></w:pPr>';
  return `<w:p>${properties}${drawing}${extraXml}</w:p>`;
}

/**
 * The one section's page size and margins. A Wide comic turns the paper
 * sideways: the width and height swap, and w:orient says so, so Word prints it
 * landscape instead of squeezing it into a tall sheet.
 * @param {{ paper?: string, landscape?: boolean, margin?: number }} [options]
 * @returns {string}
 */
export function sectionPropertiesXml({ paper = 'a4', landscape = false, margin = MARGIN_TWIPS } = {}) {
  const size = PAPER[String(paper).toLowerCase()] || PAPER.a4;
  const width = landscape ? size.h : size.w;
  const height = landscape ? size.w : size.h;
  const orient = landscape ? ' w:orient="landscape"' : '';
  return '<w:sectPr>'
    + `<w:pgSz w:w="${width}" w:h="${height}"${orient}/>`
    + `<w:pgMar w:top="${margin}" w:right="${margin}" w:bottom="${margin}" w:left="${margin}"`
    + ' w:header="0" w:footer="0" w:gutter="0"/>'
    + '</w:sectPr>';
}

/**
 * word/document.xml: every block in order, and the section properties last in
 * the body, which is where the schema puts them.
 *
 * The prefixes a page picture needs are always declared, and so are the four a
 * text box needs (mc, wps, v, w10): a namespace that is declared and not used
 * costs a few bytes and is valid, which is what lets an overlay's XML be built
 * before the document that holds it. mc:Ignorable is not needed for a shape
 * inside mc:Choice, because `Requires` already says what it needs.
 * @param {string[]} blocks
 * @param {string} sectionProperties from sectionPropertiesXml()
 * @returns {string}
 */
export function documentXml(blocks, sectionProperties) {
  const body = (Array.isArray(blocks) ? blocks : []).join('');
  return XML_DECL
    + `<w:document xmlns:w="${W_NS}" xmlns:r="${R_NS}" xmlns:wp="${WP_NS}"`
    + ` xmlns:a="${A_NS}" xmlns:pic="${PIC_NS}"`
    + ` xmlns:mc="${MC_NS}" xmlns:wps="${WPS_NS}" xmlns:v="${VML_NS}" xmlns:w10="${W10_NS}">`
    + `<w:body>${body}${sectionProperties}</w:body></w:document>`;
}

/**
 * [Content_Types].xml. Both picture types are declared whatever the pages
 * turn out to be: a declared type that is not used is valid, and it means the
 * table never has to be written after the pictures are drawn.
 * @returns {string}
 */
export function contentTypesXml() {
  return XML_DECL
    + `<Types xmlns="${CT_NS}">`
    + '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
    + '<Default Extension="xml" ContentType="application/xml"/>'
    + '<Default Extension="jpg" ContentType="image/jpeg"/>'
    + '<Default Extension="png" ContentType="image/png"/>'
    + '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>'
    + '<Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>'
    + '<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>'
    + '<Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/>'
    + '</Types>';
}

/**
 * _rels/.rels: the parts a package names from outside: the document itself,
 * its properties and its application properties.
 * @returns {string}
 */
export function rootRelsXml() {
  return XML_DECL
    + `<Relationships xmlns="${PKG_REL_NS}">`
    + `<Relationship Id="rId1" Type="${REL_TYPES.officeDocument}" Target="word/document.xml"/>`
    + `<Relationship Id="rId2" Type="${REL_TYPES.coreProperties}" Target="docProps/core.xml"/>`
    + `<Relationship Id="rId3" Type="${REL_TYPES.extendedProperties}" Target="docProps/app.xml"/>`
    + '</Relationships>';
}

/**
 * word/_rels/document.xml.rels: the styles sheet and every picture the
 * document names by r:embed.
 * @param {{ id: string, type?: string, target: string }[]} relationships
 *   `type` is a short name from REL_TYPES ("styles", "image") or a full URL
 * @returns {string}
 */
export function documentRelsXml(relationships) {
  const items = (Array.isArray(relationships) ? relationships : []).map((rel) => {
    const type = REL_TYPES[rel.type] || rel.type || REL_TYPES.image;
    return `<Relationship Id="${escapeXml(rel.id)}" Type="${escapeXml(type)}" Target="${escapeXml(rel.target)}"/>`;
  });
  return XML_DECL + `<Relationships xmlns="${PKG_REL_NS}">${items.join('')}</Relationships>`;
}

/**
 * word/styles.xml: a readable standard font, and the two headings the words
 * script uses. Nothing else: a comic's look is in the pictures, not in styles.
 * @returns {string}
 */
export function stylesXml() {
  return XML_DECL
    + `<w:styles xmlns:w="${W_NS}">`
    + '<w:docDefaults><w:rPrDefault><w:rPr>'
    + `<w:rFonts w:ascii="${FONT}" w:hAnsi="${FONT}" w:cs="${CS_FONT}" w:eastAsia="${FONT}"/>`
    + '<w:sz w:val="22"/><w:szCs w:val="22"/>'
    + '<w:lang w:val="en-GB"/>'
    + '</w:rPr></w:rPrDefault>'
    + '<w:pPrDefault><w:pPr><w:spacing w:after="120" w:line="276" w:lineRule="auto"/></w:pPr></w:pPrDefault>'
    + '</w:docDefaults>'
    + '<w:style w:type="paragraph" w:default="1" w:styleId="Normal">'
    + '<w:name w:val="Normal"/><w:qFormat/>'
    + '</w:style>'
    + '<w:style w:type="paragraph" w:styleId="Heading1">'
    + '<w:name w:val="heading 1"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/>'
    + '<w:pPr><w:keepNext/><w:spacing w:before="240" w:after="120"/><w:outlineLvl w:val="0"/></w:pPr>'
    + '<w:rPr><w:b/><w:sz w:val="32"/><w:szCs w:val="32"/></w:rPr>'
    + '</w:style>'
    + '<w:style w:type="paragraph" w:styleId="Heading2">'
    + '<w:name w:val="heading 2"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/>'
    + '<w:pPr><w:keepNext/><w:spacing w:before="240" w:after="60"/><w:outlineLvl w:val="1"/></w:pPr>'
    + '<w:rPr><w:b/><w:sz w:val="26"/><w:szCs w:val="26"/></w:rPr>'
    + '</w:style>'
    + '</w:styles>';
}

/**
 * docProps/core.xml: the comic's title and nothing else. There is no creator
 * and no date on purpose, so a file made on any computer says only what the
 * child called the comic (plan: no author, editor or date).
 * @param {{ title?: unknown }} [options]
 * @returns {string}
 */
export function coreXml({ title = '' } = {}) {
  const text = cleanText(title).trim();
  return XML_DECL
    + '<cp:coreProperties'
    + ' xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties"'
    + ' xmlns:dc="http://purl.org/dc/elements/1.1/"'
    + ' xmlns:dcterms="http://purl.org/dc/terms/"'
    + ' xmlns:dcmitype="http://purl.org/dc/dcmitype/"'
    + ' xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">'
    + (text ? `<dc:title>${escapeXml(text)}</dc:title>` : '')
    + '</cp:coreProperties>';
}

/**
 * docProps/app.xml: which program made the file. The version is left out so
 * the same comic always makes the same bytes.
 * @returns {string}
 */
export function appXml() {
  return XML_DECL
    + '<Properties'
    + ' xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties"'
    + ' xmlns:vt="http://schemas.openxmlformats.org/officeDocument/2006/docPropsVTypes">'
    + '<Application>Comic Studio</Application>'
    + '</Properties>';
}

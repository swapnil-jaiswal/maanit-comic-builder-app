// @vitest-environment jsdom
/**
 * The Word file itself (Word export, piece docx-a).
 *
 * Each test builds a real .docx in memory, opens it with fflate (the same
 * library the app uses, no new dependency) and reads the parts with jsdom's
 * XML parser. The pictures are injected by a stand-in renderer, so no canvas
 * and no browser picture encoder is needed: the writer never touches either.
 */
import { describe, it, expect } from 'vitest';
import { unzipSync, strFromU8 } from 'fflate';
import { createHash } from 'node:crypto';
import { buildDocx, FIT, mediaName, planLayout } from '../../src/packages/docx/writer.js';
import { EMU_PER_TWIP, MARGIN_TWIPS, PAPER } from '../../src/packages/docx/ooxml.js';

/** A PNG signature plus one marker byte, so every page's bytes are its own. */
function png(marker = 0) {
  return new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, marker]);
}

/** The page picture the stand-in renderer hands over. */
function pngBlob(marker = 0) {
  return new Blob([png(marker)], { type: 'image/png' });
}

/** One page of a comic, with nothing on it but what a test puts there. */
function page(changes = {}) {
  return {
    id: `page_${Math.random().toString(36).slice(2, 8)}`,
    kind: 'story',
    layout: '1',
    titleBar: null,
    narration: '',
    dialogue: [],
    panels: [],
    objects: [],
    ...changes,
  };
}

/** A comic of `count` empty pages on the given page shape. */
function comicOf(count, size = { width: 1240, height: 1754 }, title = 'My comic') {
  const pages = [];
  for (let i = 0; i < count; i += 1) pages.push(page({ id: `page_${i + 1}`, narration: `Page ${i + 1} words` }));
  return { title, page: size, pages };
}

/** Open a .docx, keeping every part's bytes. */
async function open(blob) {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  const files = unzipSync(bytes);
  const text = (name) => strFromU8(files[name]);
  return { bytes, files, text, names: Object.keys(files) };
}

/** Parse a part with the browser's own XML parser. */
function parse(xml) {
  const doc = new window.DOMParser().parseFromString(xml, 'application/xml');
  const errors = doc.getElementsByTagName('parsererror');
  expect(errors.length, errors.length ? errors[0].textContent : '').toBe(0);
  return doc;
}

/** sha256 of some bytes. */
function sha(bytes) {
  return createHash('sha256').update(Buffer.from(bytes)).digest('hex');
}

/** The picture paragraphs of a document, in order. */
function pictureParagraphs(doc) {
  return Array.from(doc.getElementsByTagName('w:p')).filter((p) => p.getElementsByTagName('wp:inline').length > 0);
}

/** Every text of a document, in order. */
function texts(doc) {
  return Array.from(doc.getElementsByTagName('w:t')).map((t) => t.textContent);
}

/** A renderer that draws page n with byte n. */
function renderer(calls = []) {
  return (index) => {
    calls.push(index);
    return pngBlob(index);
  };
}

describe('the parts of the file', () => {
  it('makes a real zip holding a document, its styles and its properties', async () => {
    const file = await buildDocx(comicOf(2), { renderPage: renderer() });
    expect(file.type).toBe('application/vnd.openxmlformats-officedocument.wordprocessingml.document');
    const opened = await open(file);
    expect(opened.names.sort()).toEqual([
      '[Content_Types].xml',
      '_rels/.rels',
      'docProps/app.xml',
      'docProps/core.xml',
      'word/_rels/document.xml.rels',
      'word/document.xml',
      'word/media/page001.png',
      'word/media/page002.png',
      'word/styles.xml',
    ]);
    for (const name of ['word/document.xml', 'word/styles.xml', '[Content_Types].xml', '_rels/.rels', 'word/_rels/document.xml.rels', 'docProps/core.xml', 'docProps/app.xml']) {
      expect(() => parse(opened.text(name))).not.toThrow();
    }
  });

  it('gives every part a content type', async () => {
    const opened = await open(await buildDocx(comicOf(2), { renderPage: renderer() }));
    const types = parse(opened.text('[Content_Types].xml'));
    const defaults = new Map(Array.from(types.getElementsByTagName('Default'))
      .map((d) => [d.getAttribute('Extension'), d.getAttribute('ContentType')]));
    const overrides = new Set(Array.from(types.getElementsByTagName('Override'))
      .map((o) => o.getAttribute('PartName')));
    for (const name of opened.names) {
      const extension = name.split('.').pop();
      const covered = overrides.has(`/${name}`) || defaults.has(extension);
      expect(covered, `${name} has no content type`).toBe(true);
    }
    expect(defaults.get('png')).toBe('image/png');
    expect(defaults.get('rels')).toContain('relationships');
  });

  it('resolves every r:embed to a picture that is really in the zip', async () => {
    const opened = await open(await buildDocx(comicOf(3), { renderPage: renderer() }));
    const doc = parse(opened.text('word/document.xml'));
    const rels = parse(opened.text('word/_rels/document.xml.rels'));
    const targets = new Map(Array.from(rels.getElementsByTagName('Relationship'))
      .map((rel) => [rel.getAttribute('Id'), rel.getAttribute('Target')]));
    const embeds = Array.from(doc.getElementsByTagName('a:blip')).map((blip) => blip.getAttribute('r:embed'));
    expect(embeds).toEqual(['rId2', 'rId3', 'rId4']);
    for (const id of embeds) {
      const target = targets.get(id);
      expect(target, `${id} has no relationship`).toBeTruthy();
      expect(opened.files[`word/${target}`], `${target} is not in the zip`).toBeTruthy();
    }
  });

  it('puts each page\u2019s own picture bytes under the name the document asks for', async () => {
    const opened = await open(await buildDocx(comicOf(3), { renderPage: renderer() }));
    expect(Array.from(opened.files['word/media/page001.png'])).toEqual(Array.from(png(0)));
    expect(Array.from(opened.files['word/media/page003.png'])).toEqual(Array.from(png(2)));
    expect(mediaName(0, 'png')).toBe('word/media/page001.png');
    expect(mediaName(11, 'jpg')).toBe('word/media/page012.jpg');
  });

  it('numbers every picture id once, so Word never refuses the file', async () => {
    const opened = await open(await buildDocx(comicOf(4), { renderPage: renderer() }));
    const doc = parse(opened.text('word/document.xml'));
    const ids = Array.from(doc.getElementsByTagName('wp:docPr')).map((pr) => pr.getAttribute('id'));
    expect(ids).toEqual(['1', '2', '3', '4']);
    expect(new Set(ids).size).toBe(ids.length);
    // A picture's own name inside the drawing must be unique too.
    const pictureIds = Array.from(doc.getElementsByTagName('pic:cNvPr')).map((pr) => pr.getAttribute('id'));
    expect(new Set(pictureIds).size).toBe(pictureIds.length);
  });

  it('puts the section properties last in the body', async () => {
    const opened = await open(await buildDocx(comicOf(2), { renderPage: renderer() }));
    const doc = parse(opened.text('word/document.xml'));
    const body = doc.getElementsByTagName('w:body')[0];
    expect(body.lastElementChild.localName).toBe('sectPr');
    expect(body.getElementsByTagName('w:sectPr')).toHaveLength(1);
  });
});

describe('paper and page shape', () => {
  const shapes = [
    { name: 'Tall', size: { width: 1240, height: 1754 }, landscape: false },
    { name: 'Wide', size: { width: 1760, height: 990 }, landscape: true },
    { name: 'Square', size: { width: 1240, height: 1240 }, landscape: false },
  ];
  const papers = [
    { name: 'a4', size: PAPER.a4 },
    { name: 'letter', size: PAPER.letter },
  ];

  for (const shape of shapes) {
    for (const paper of papers) {
      it(`sets ${paper.name} up ${shape.landscape ? 'landscape' : 'portrait'} for a ${shape.name} page`, async () => {
        const opened = await open(await buildDocx(comicOf(1, shape.size), { renderPage: renderer(), paper: paper.name }));
        const doc = parse(opened.text('word/document.xml'));
        const size = doc.getElementsByTagName('w:pgSz')[0];
        expect(size.getAttribute('w:w')).toBe(String(shape.landscape ? paper.size.h : paper.size.w));
        expect(size.getAttribute('w:h')).toBe(String(shape.landscape ? paper.size.w : paper.size.h));
        expect(size.getAttribute('w:orient')).toBe(shape.landscape ? 'landscape' : null);
        // About 10 mm of white all round.
        const margin = doc.getElementsByTagName('w:pgMar')[0];
        expect(Number(margin.getAttribute('w:top'))).toBe(MARGIN_TWIPS);
        expect(MARGIN_TWIPS / 56.6929).toBeCloseTo(10, 0);
      });
    }
  }

  it('fits the picture inside the text area, keeping its shape', async () => {
    for (const shape of shapes) {
      const layout = planLayout({ page: shape.size }, 'a4');
      const opened = await open(await buildDocx(comicOf(1, shape.size), { renderPage: renderer() }));
      const doc = parse(opened.text('word/document.xml'));
      const extent = doc.getElementsByTagName('wp:extent')[0];
      const cx = Number(extent.getAttribute('cx'));
      const cy = Number(extent.getAttribute('cy'));
      expect(cx).toBe(layout.cx);
      expect(cy).toBe(layout.cy);
      expect(cx).toBeLessThanOrEqual(layout.textWidth * FIT * EMU_PER_TWIP);
      expect(cy).toBeLessThanOrEqual(layout.textHeight * FIT * EMU_PER_TWIP);
      // The same scale on both axes: the page's shape is the picture's shape.
      expect(cx / cy).toBeCloseTo(shape.size.width / shape.size.height, 2);
    }
  });

  it('leaves 2% of the text area empty in both directions, so a page break makes no blank sheet', () => {
    for (const paper of ['a4', 'letter']) {
      for (const size of [{ width: 1240, height: 1754 }, { width: 1760, height: 990 }, { width: 1240, height: 1240 }]) {
        const layout = planLayout({ page: size }, paper);
        const usedWidth = layout.cx / EMU_PER_TWIP;
        const usedHeight = layout.cy / EMU_PER_TWIP;
        expect(usedWidth).toBeLessThanOrEqual(layout.textWidth * FIT);
        expect(usedHeight).toBeLessThanOrEqual(layout.textHeight * FIT);
        // Whichever direction runs out first keeps its 2%: that slack is what
        // stops a page break from making an empty sheet.
        const tightest = Math.min(
          (layout.textWidth - usedWidth) / layout.textWidth,
          (layout.textHeight - usedHeight) / layout.textHeight,
        );
        expect(tightest).toBeCloseTo(1 - FIT, 2);
        expect(layout.textWidth - usedWidth).toBeGreaterThan(4);
      }
    }
    const tall = planLayout({ page: { width: 1240, height: 1754 } }, 'a4');
    expect(tall.cx / EMU_PER_TWIP).toBeCloseTo(tall.textWidth * FIT, 0);
    expect(tall.textHeight - tall.cy / EMU_PER_TWIP).toBeGreaterThan(4);
  });

  it('puts one page break between pictures and none after the last', async () => {
    const opened = await open(await buildDocx(comicOf(3), { renderPage: renderer() }));
    const doc = parse(opened.text('word/document.xml'));
    const breaks = doc.getElementsByTagName('w:pageBreakBefore');
    // Two between the three pictures, and one before the words script.
    expect(breaks).toHaveLength(3);
    // The first picture carries none; the last picture carries the second.
    const pictures = pictureParagraphs(doc);
    expect(pictures).toHaveLength(3);
    expect(pictures[0].getElementsByTagName('w:pageBreakBefore')).toHaveLength(0);
    expect(pictures[1].getElementsByTagName('w:pageBreakBefore')).toHaveLength(1);
    expect(pictures[2].getElementsByTagName('w:pageBreakBefore')).toHaveLength(1);
    // A picture starts its own sheet, so no empty paragraph holds the break.
    expect(doc.getElementsByTagName('w:br')).toHaveLength(0);
  });
});

describe('the words script at the end', () => {
  it('puts a Words heading and one Page heading per page that has words', async () => {
    const comic = {
      title: 'The map',
      page: { width: 1240, height: 1754 },
      pages: [
        page({
          id: 'one',
          titleBar: { text: 'Page 1', color: '#fff' },
          panels: [{ id: 'p1', x: 100, y: 200, w: 900, h: 900 }],
          objects: [
            { id: 'b1', type: 'bubble', style: 'speech', text: 'Hello!', x: 140, y: 240, w: 300, h: 150, panelId: 'p1' },
            { id: 's1', type: 'sfx', text: 'BOOM!', x: 140, y: 600, w: 300, h: 150, panelId: 'p1' },
          ],
        }),
        page({ id: 'two', narration: 'The end.' }),
        page({ id: 'three' }),
      ],
    };
    const opened = await open(await buildDocx(comic, { renderPage: renderer() }));
    const doc = parse(opened.text('word/document.xml'));
    const styles = Array.from(doc.getElementsByTagName('w:pStyle')).map((style) => style.getAttribute('w:val'));
    expect(styles.filter((style) => style === 'Heading1')).toHaveLength(1);
    expect(styles.filter((style) => style === 'Heading2')).toHaveLength(2);
    const body = texts(doc);
    expect(body).toEqual([
      'Words',
      'Page 1',
      'Page 1',
      'Hello!',
      'Sound: BOOM!',
      'Page 2',
      'The end.',
    ]);
    // The words come after the last picture, and the heading starts its own
    // sheet so the comic reads cleanly from cover to cover.
    const paragraphs = Array.from(doc.getElementsByTagName('w:p'));
    const pictureAt = paragraphs.map((p, i) => (p.getElementsByTagName('wp:inline').length > 0 ? i : -1)).filter((i) => i >= 0);
    const wordsAt = paragraphs.findIndex((p) => Array.from(p.getElementsByTagName('w:t')).some((t) => t.textContent === 'Words'));
    expect(pictureAt).toEqual([0, 1, 2]);
    expect(wordsAt).toBe(3);
    expect(paragraphs[wordsAt].getElementsByTagName('w:pageBreakBefore')).toHaveLength(1);
  });

  it('names a speaker the way the child typed it', async () => {
    const comic = {
      title: 'A comic',
      page: { width: 1240, height: 1754 },
      pages: [page({
        panels: [{ id: 'p1', x: 100, y: 100, w: 900, h: 900 }],
        objects: [{ id: 'b1', type: 'bubble', style: 'speech', text: 'Zap: Hello!', x: 140, y: 140, w: 300, h: 150, panelId: 'p1' }],
      })],
    };
    const opened = await open(await buildDocx(comic, { renderPage: renderer() }));
    expect(texts(parse(opened.text('word/document.xml')))).toContain('Zap: Hello!');
  });
});

describe('hard words', () => {
  /** One page carrying every kind of awkward text at once. */
  const long = 'A'.repeat(2000);
  function awkward() {
    return {
      title: 'JJ & Mikey <3 "best" friends',
      page: { width: 1240, height: 1754 },
      pages: [page({
        panels: [{ id: 'p1', x: 100, y: 100, w: 900, h: 900 }],
        objects: [
          { id: 'b1', type: 'bubble', style: 'speech', text: 'Hello & goodbye < world > "now"', x: 140, y: 140, w: 300, h: 150, panelId: 'p1' },
          { id: 'b2', type: 'bubble', style: 'speech', text: 'Wow 😀!', x: 140, y: 340, w: 300, h: 150, panelId: 'p1' },
          { id: 'b3', type: 'bubble', style: 'speech', text: 'a\u0001b', x: 140, y: 540, w: 300, h: 150, panelId: 'p1' },
          { id: 'b4', type: 'bubble', style: 'speech', text: 'שלום עולם', x: 600, y: 140, w: 300, h: 150, panelId: 'p1' },
          { id: 'b5', type: 'bubble', style: 'speech', text: 'नमस्ते', x: 600, y: 340, w: 300, h: 150, panelId: 'p1' },
          { id: 'b6', type: 'bubble', style: 'speech', text: long, x: 600, y: 540, w: 300, h: 150, panelId: 'p1' },
        ],
      })],
    };
  }

  it('escapes, keeps, or takes out exactly what Word expects', async () => {
    const opened = await open(await buildDocx(awkward(), { renderPage: renderer() }));
    const xml = opened.text('word/document.xml');
    expect(xml).not.toContain('Hello & goodbye');
    expect(xml).toContain('Hello &amp; goodbye &lt; world &gt; &quot;now&quot;');
    expect(xml).not.toContain('\u0001');
    const all = texts(parse(xml));
    expect(all).toContain('Hello & goodbye < world > "now"');
    expect(all).toContain('Wow 😀!');
    expect(all).toContain('ab');
    expect(all).toContain('שלום עולם');
    expect(all).toContain('नमस्ते');
    expect(all).toContain(long);
    // The title is escaped in the properties too.
    expect(opened.text('docProps/core.xml')).toContain('JJ &amp; Mikey &lt;3 &quot;best&quot; friends');
  });

  it('lays a right-to-left line out right to left, and leaves the rest alone', async () => {
    const doc = parse((await open(await buildDocx(awkward(), { renderPage: renderer() }))).text('word/document.xml'));
    const paragraphOf = (text) => Array.from(doc.getElementsByTagName('w:p'))
      .find((p) => Array.from(p.getElementsByTagName('w:t')).some((t) => t.textContent === text));
    const hebrew = paragraphOf('שלום עולם');
    expect(hebrew.getElementsByTagName('w:bidi')).toHaveLength(1);
    expect(hebrew.getElementsByTagName('w:rtl')).toHaveLength(1);
    const hindi = paragraphOf('नमस्ते');
    expect(hindi.getElementsByTagName('w:bidi')).toHaveLength(0);
    const plain = paragraphOf('Wow 😀!');
    expect(plain.getElementsByTagName('w:bidi')).toHaveLength(0);
  });

  it('takes the two non-characters out of a title, a speaker and a bubble’s words', async () => {
    const comic = {
      title: 'The map\uFFFF',
      page: { width: 1240, height: 1754 },
      pages: [page({
        dialogue: [{ speaker: 'Zap\uFFFE', text: 'Look out!' }],
        objects: [{ id: 'b1', type: 'bubble', style: 'speech', text: 'Hi\uFFFEm\uFFFF!', x: 140, y: 140, w: 300, h: 150 }],
      })],
    };
    const opened = await open(await buildDocx(comic, { renderPage: renderer() }));
    // U+FFFE and U+FFFF are not characters at all, and XML 1.0 forbids them in
    // a document: Word says "unreadable content" for a file that holds one.
    for (const part of ['word/document.xml', 'docProps/core.xml']) {
      expect(opened.text(part)).not.toMatch(/[\uFFFE\uFFFF]/);
    }
    expect(texts(parse(opened.text('word/document.xml')))).toEqual(['Words', 'Page 1', 'Him!', 'Zap: Look out!']);
    expect(opened.text('docProps/core.xml')).toContain('<dc:title>The map</dc:title>');
  });

  it('writes no creator, no editor and no dates', async () => {
    const opened = await open(await buildDocx(comicOf(1), { renderPage: renderer() }));
    const core = opened.text('docProps/core.xml');
    expect(core).toContain('<dc:title>My comic</dc:title>');
    expect(core).not.toMatch(/dc:creator|cp:lastModifiedBy|dcterms:|<cp:revision/);
    expect(opened.text('docProps/app.xml')).toContain('<Application>Comic Studio</Application>');
  });
});

describe('the same comic makes the same file', () => {
  it('is byte for byte identical twice, dates included', async () => {
    const one = await open(await buildDocx(comicOf(3), { renderPage: renderer() }));
    const two = await open(await buildDocx(comicOf(3), { renderPage: renderer() }));
    expect(sha(one.bytes)).toBe(sha(two.bytes));
    // 1980-01-01 00:00, the earliest a zip can hold: never "now".
    const signature = [0x50, 0x4b, 0x03, 0x04];
    let at = -1;
    for (let i = 0; i < one.bytes.length - 4; i += 1) {
      if (signature.every((byte, k) => one.bytes[i + k] === byte)) {
        at = i;
        break;
      }
    }
    expect(at).toBe(0);
    expect(Array.from(one.bytes.slice(at + 10, at + 14))).toEqual([0, 0, 0x21, 0]);
  });

  it('does not change a byte when no overlay is used', async () => {
    const plain = sha((await open(await buildDocx(comicOf(2), { renderPage: renderer() }))).bytes);
    const nulled = sha((await open(await buildDocx(comicOf(2), { renderPage: renderer(), overlay: null }))).bytes);
    const asked = sha((await open(await buildDocx(comicOf(2), {
      renderPage: renderer(),
      overlay: () => null,
    }))).bytes);
    expect(nulled).toBe(plain);
    expect(asked).toBe(plain);
  });
});

describe('the overlay hook', () => {
  it('asks once per page for the picture box, and puts the answer in that page', async () => {
    const seen = [];
    const opened = await open(await buildDocx(comicOf(2), {
      renderPage: renderer(),
      overlay: (index, box) => {
        seen.push({ index, box });
        return { xml: `<w:r><w:t xml:space="preserve">over ${index + 1}</w:t></w:r>` };
      },
    }));
    expect(seen).toHaveLength(2);
    expect(seen[0].index).toBe(0);
    // The picture's size, the page's size, the paper and the picture's own
    // top-left corner on the sheet: everything the overlay needs, and nothing
    // it has to work out for itself.
    const layout = planLayout(comicOf(2), 'a4');
    expect(seen[0].box).toEqual({
      cx: layout.cx,
      cy: layout.cy,
      pageWidth: 1240,
      pageHeight: 1754,
      paper: 'a4',
      left: layout.left,
      top: layout.top,
    });
    expect(seen[0].box.cx).toBeGreaterThan(0);
    expect(seen[0].box.left).toBeGreaterThan(0);
    expect(seen[0].box.top).toBe(MARGIN_TWIPS * EMU_PER_TWIP);
    const doc = parse(opened.text('word/document.xml'));
    const over = texts(doc).filter((text) => text.startsWith('over'));
    expect(over).toEqual(['over 1', 'over 2']);
    // Each overlay sits in its own page's paragraph, after its picture.
    for (const paragraph of pictureParagraphs(doc)) {
      expect(paragraph.getElementsByTagName('wp:inline')).toHaveLength(1);
      expect(paragraph.children.length).toBe(3);
    }
  });

  it('names the paper it really used, so a Letter file says Letter', async () => {
    const seen = [];
    await buildDocx(comicOf(1), {
      renderPage: renderer(),
      paper: 'letter',
      overlay: (index, box) => { seen.push(box); return { xml: '' }; },
    });
    expect(seen[0].paper).toBe('letter');
    const letter = planLayout(comicOf(1), 'letter');
    const a4 = planLayout(comicOf(1), 'a4');
    expect(seen[0].left).toBe(letter.left);
    expect(seen[0].left).not.toBe(a4.left);
  });

  it('carries the relationships an overlay needs, and refuses one that is taken', async () => {
    const opened = await open(await buildDocx(comicOf(1), {
      renderPage: renderer(),
      overlay: () => ({
        xml: '<w:r><w:t>over</w:t></w:r>',
        rels: [{ id: 'rIdOverlay1', type: 'image', target: 'media/over.png' }],
      }),
    }));
    const rels = parse(opened.text('word/_rels/document.xml.rels'));
    const found = Array.from(rels.getElementsByTagName('Relationship')).find((rel) => rel.getAttribute('Id') === 'rIdOverlay1');
    expect(found.getAttribute('Target')).toBe('media/over.png');
    expect(found.getAttribute('Type')).toContain('/image');

    await expect(buildDocx(comicOf(1), {
      renderPage: renderer(),
      overlay: () => ({ xml: '', rels: [{ id: 'rId2', target: 'media/other.png' }] }),
    })).rejects.toThrow(/already used/);
  });
});

describe('progress and stopping', () => {
  it('says which page it is drawing, before that page is drawn, counted from one', async () => {
    const seen = [];
    await buildDocx(comicOf(3), {
      renderPage: (index) => {
        // The line for this page is already on screen: nothing is ever
        // reported one page late, and page 1 is reported before it starts.
        seen.push(`draw ${index + 1} after ${seen.length ? seen[seen.length - 1] : 'nothing'}`);
        return pngBlob(index);
      },
      onProgress: (page, total) => seen.push(`progress ${page} of ${total}`),
    });
    expect(seen).toEqual([
      'progress 1 of 3',
      `draw 1 after progress 1 of 3`,
      'progress 2 of 3',
      `draw 2 after progress 2 of 3`,
      'progress 3 of 3',
      `draw 3 after progress 3 of 3`,
    ]);
  });

  it('stops cleanly when the child presses Stop, and draws no more pages', async () => {
    const calls = [];
    const controller = new AbortController();
    const building = buildDocx(comicOf(4), {
      renderPage: renderer(calls),
      signal: controller.signal,
      onProgress: (page) => {
        // Stop is pressed while page 2 is due: page 1 is drawn, page 2 never.
        if (page === 2) controller.abort();
      },
    });
    await expect(building).rejects.toThrow(/stopped/);
    expect(calls).toEqual([0]);
    await building.catch((error) => expect(error.name).toBe('AbortError'));
  });

  it('refuses a job already stopped, without drawing a page', async () => {
    const calls = [];
    const controller = new AbortController();
    controller.abort();
    await expect(buildDocx(comicOf(2), { renderPage: renderer(calls), signal: controller.signal }))
      .rejects.toThrow(/stopped/);
    expect(calls).toEqual([]);
  });

  it('refuses a comic with no pages, and a job with no renderer', async () => {
    await expect(buildDocx({ title: 'Empty', page: { width: 1240, height: 1754 }, pages: [] }, { renderPage: renderer() }))
      .rejects.toThrow(/at least one page/);
    await expect(buildDocx(comicOf(1), {})).rejects.toThrow(/draw each page/);
  });

  it('says plainly that a page which came out empty stops the job', async () => {
    await expect(buildDocx(comicOf(2), { renderPage: () => new Blob([], { type: 'image/png' }) }))
      .rejects.toThrow(/came out empty/);
  });

  it('refuses pages drawn as different kinds of picture', async () => {
    const types = ['image/png', 'image/jpeg'];
    await expect(buildDocx(comicOf(2), {
      renderPage: (index) => new Blob([png(index)], { type: types[index] }),
    })).rejects.toThrow(/same kind of picture/);
  });
});

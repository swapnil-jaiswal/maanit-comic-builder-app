/**
 * The sticker request asks for the look the 🧸 3D pack is drawn in (piece
 * "prompt", item: owner-approved art change 2026-12-10).
 *
 * The pack is flat cel shading: a few flat light and dark shapes, one small
 * white shine spot, a thin dark outline, no gradients and no filters. The words
 * a child pastes into ChatGPT used to ask for "soft shading" and "a soft
 * highlight", which is a different, airbrushed look, so a sticker made that way
 * sat beside the pack's own stickers looking like a different family. These
 * checks pin the words to the art: what the pack is drawn as is what the
 * request asks for.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import {
  MAX_REQUEST, SAFETY_LINE, FRIENDLY_LINE, NO_WORDS_LINE,
  buildRequest, describeShape,
} from '../../src/packages/aipicture/request.js';

/** The request a child gets for "a happy dragon" on a square page. */
const words = () => buildRequest({ mode: 'sticker', what: 'a happy dragon', shape: describeShape(1600, 1600) });

describe('the sticker request asks for the flat cel look of the 3D pack', () => {
  it('says flat, and says nothing about soft shading', () => {
    const text = words();
    expect(text).toContain('flat');
    expect(text).not.toContain('soft shading');
    expect(text).not.toContain('soft highlight');
  });

  it('describes the pack\'s own cel shading: two flat shapes, a shine spot, a thin outline', () => {
    const text = words();
    // One darker shape toward the bottom right and one lighter toward the top
    // left: the two flat shapes every pack sticker is drawn with.
    expect(text).toContain('one darker flat shape toward the bottom right');
    expect(text).toContain('one lighter flat shape toward the top left');
    expect(text).toContain('a small white shine spot');
    expect(text).toContain('thin dark outline');
    // Flat means flat: no gradients and no soft blur anywhere in the request.
    expect(text).toContain('no gradients');
    expect(text).toContain('no soft blur');
    expect(text).not.toContain('gradient ');
    expect(text).not.toContain('smooth shading');
  });

  it('is the look the pack is really drawn in, checked against the pack\'s own files', () => {
    const dir = new URL('../../public/packs/shaded-stickers/', import.meta.url);
    const pack = JSON.parse(readFileSync(new URL('pack.json', dir), 'utf8'));
    // The words name a look the pack can be held to: a sticker drawn with a
    // gradient, a filter or no shine spot would make the request a lie.
    const sample = pack.items.slice(0, 12);
    expect(sample.length).toBeGreaterThan(0);
    for (const item of sample) {
      const svg = readFileSync(new URL(item.file, dir), 'utf8');
      expect(svg, item.id).not.toMatch(/Gradient|url\(#|<filter|mix-blend/i);
      // The shine spot: a white ellipse, the one highlight the words promise.
      expect(svg, item.id).toMatch(/<ellipse[^>]*fill="#ffffff"/);
      // The thin dark outline the words promise.
      expect(svg, item.id).toContain('stroke="#2b2b2b"');
    }
  });

  it('keeps the safety line first, the names rule and the no-words line, whatever a child types', () => {
    // A long "what" may be cut, so the fixed sentences are what must survive.
    const text = buildRequest({ mode: 'sticker', what: 'a'.repeat(400), shape: describeShape(1600, 1600) });
    expect(text.startsWith(SAFETY_LINE)).toBe(true);
    expect(SAFETY_LINE).toContain('made-up');
    expect(text).toContain('One single thing only');
    expect(text).toContain('about 80% of a square picture');
    expect(text).toContain('flat cel shading');
    expect(text).toContain(NO_WORDS_LINE);
    expect(text.trim().endsWith(FRIENDLY_LINE)).toBe(true);
  });

  it('never asks for more words than ChatGPT reads comfortably', () => {
    const longest = buildRequest({
      mode: 'sticker',
      what: 'a dragon riding a bicycle through a forest of tall bright trees'.repeat(4),
      shape: describeShape(1600, 1600),
    });
    expect(longest.length).toBeLessThanOrEqual(MAX_REQUEST);
  });
});

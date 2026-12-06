/**
 * The app and the Worker must agree, or the child is shown words that are not
 * what gets sent. This file imports both sides and compares them:
 *
 * - the picker lists (who, place, mood) and their order;
 * - the prompt builder, for every combination of choices, with and without
 *   free text;
 * - the block-list words and its harmless-phrase exceptions;
 * - the verdict of the block-list on a pile of sample texts.
 */
import { describe, expect, it } from 'vitest';
import * as client from '../../src/packages/ai/prompt.js';
import * as clientBlock from '../../src/packages/ai/blocklist.js';
import * as worker from '../../worker/src/index.js';

describe('lists', () => {
  it('has the same whos, places and moods, in the same order', () => {
    expect([...client.WHO]).toEqual([...worker.WHO]);
    expect([...client.PLACE]).toEqual([...worker.PLACE]);
    expect([...client.MOOD]).toEqual([...worker.MOOD]);
    expect(client.NOBODY).toBe(worker.NOBODY);
    expect(client.STYLE_SUFFIX).toBe(worker.STYLE_SUFFIX);
  });

  it('has the same block-list and exceptions', () => {
    expect([...clientBlock.BLOCK_WORDS]).toEqual([...worker.BLOCK_WORDS]);
    expect([...clientBlock.BLOCK_EXCEPTIONS]).toEqual([...worker.BLOCK_EXCEPTIONS]);
  });
});

describe('the prompt', () => {
  it('is identical for every combination, with and without free text', () => {
    const extras = ['', 'a big hat', 'a rainbow over the sea'];
    for (const who of client.WHO) {
      for (const place of client.PLACE) {
        for (const mood of client.MOOD) {
          for (const extra of extras) {
            expect(
              worker.buildPrompt({ who, place, mood, extra }),
              `${who} / ${place} / ${mood} / ${extra}`,
            ).toBe(client.buildPrompt({ who, place, mood, extra }));
          }
        }
      }
    }
  });

  it('stays inside the Worker prompt limit even with the longest free text', () => {
    for (const who of client.WHO) {
      for (const place of client.PLACE) {
        const prompt = worker.buildPrompt({ who, place, mood: 'spooky', extra: 'a'.repeat(60) });
        expect(prompt.length).toBeLessThanOrEqual(worker.MAX_PROMPT);
        expect(prompt.length).toBeGreaterThanOrEqual(worker.MIN_PROMPT);
      }
    }
  });

  it('uses the Worker lists by index, so an index cannot carry words', () => {
    expect(worker.pickIndex(0, worker.WHO)).toBe(worker.WHO[0]);
    expect(worker.pickIndex(-1, worker.WHO)).toBeNull();
    expect(worker.pickIndex(worker.WHO.length, worker.WHO)).toBeNull();
    expect(worker.pickIndex('0', worker.WHO)).toBeNull();
    expect(worker.pickIndex(1.5, worker.WHO)).toBeNull();
  });
});

describe('block-list verdicts', () => {
  const samples = [
    'a happy dragon',
    'a monster with lots of blood',
    'k1ll',
    's e x',
    'k.i.l.l',
    'a shooting star',
    'a water gun',
    'a blood orange',
    '3 cats close to a tree',
    '2 dogs drive a car',
    'a house at 12 Baker Street',
    'a bottle of beer',
    'a vape pen',
    'a bikini',
    'a friendly robot with a painted gunship',
    'a begun story',
    'a dragon calling 9876543210',
  ];

  it('gives the same answer on both sides', () => {
    for (const sample of samples) {
      expect(clientBlock.findBlockedReason(sample), sample).toBe(worker.findBlockedReason(sample));
    }
  });
});

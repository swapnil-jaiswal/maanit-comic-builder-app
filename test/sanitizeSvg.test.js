// @vitest-environment jsdom
import { describe, it, expect } from 'vitest';
import { sanitizeSvg } from '../src/assets/sanitizeSvg.js';

const wrap = (body) => `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 10 10">${body}</svg>`;

describe('sanitizeSvg', () => {
  it('keeps ordinary shapes', () => {
    const out = sanitizeSvg(wrap('<rect x="1" y="1" width="5" height="5" fill="#ff0000"/>'));
    expect(out).toContain('<rect');
    expect(out).toContain('fill="#ff0000"');
  });

  it('removes scripts, foreign HTML, images and event handlers', () => {
    const out = sanitizeSvg(wrap(
      '<script>alert(1)</script><foreignObject><div>hi</div></foreignObject><image href="https://evil.test/x.png"/>' +
      '<rect onclick="alert(1)" onload="alert(2)" width="1" height="1"/>',
    ));
    expect(out).not.toMatch(/script|foreignObject|<image|onclick|onload|evil/i);
    expect(out).toContain('<rect');
  });

  it('removes outside links but keeps links inside the file', () => {
    const out = sanitizeSvg(wrap(
      '<defs><linearGradient id="g"/></defs><use href="#g"/><use xlink:href="https://evil.test/a.svg#x"/>' +
      '<rect fill="url(https://evil.test/p)" stroke="url(#g)" width="1" height="1"/><a href="javascript:alert(1)"><rect/></a>',
    ));
    expect(out).toContain('href="#g"');
    expect(out).not.toMatch(/evil|javascript|<a /);
    expect(out).toContain('stroke="url(#g)"');
  });

  it('rejects something that is not an SVG', () => {
    expect(() => sanitizeSvg('<html><body/></html>')).toThrow(/SVG/);
    expect(() => sanitizeSvg('not xml <<<')).toThrow(/SVG/);
  });
});

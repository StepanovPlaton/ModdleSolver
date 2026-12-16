// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { extractText } from '../src/content/extract/dom-text';
import { makeDom } from './helpers/fixtures';

function element(html: string): Element {
  const { document } = makeDom(`<div id="root">${html}</div>`);
  const root = document.getElementById('root');
  if (!root) {
    throw new Error('root not found');
  }
  return root;
}

describe('extractText', () => {
  it('keeps raw TeX from Moodle math wrappers', () => {
    const text = extractText(element('<p>Значение: \\(\\sqrt{16} = 4\\).</p>'));
    expect(text).toContain('\\(\\sqrt{16} = 4\\)');
  });

  it('converts MathML TeX annotations back to delimiters', () => {
    const text = extractText(
      element(
        '<p>Формула <math><semantics><annotation encoding="application/x-tex">x^2 + 1</annotation></semantics></math></p>',
      ),
    );
    expect(text).toContain('\\(x^2 + 1\\)');
  });

  it('converts MathJax containers using data-latex', () => {
    const text = extractText(element('<p><mjx-container data-latex="a+b"></mjx-container></p>'));
    expect(text).toContain('\\(a+b\\)');
  });

  it('converts MathJax 2 display scripts', () => {
    const text = extractText(
      element('<p><script type="math/tex; mode=display">x = 1</script></p>'),
    );
    expect(text).toContain('\\[x = 1\\]');
  });

  it('removes junk elements and keeps block structure', () => {
    const text = extractText(
      element(
        '<h4 class="accesshide">Question text</h4><p>Первый</p><div class="sr-only">скрыто</div><p>Второй<br>перенос</p><script>alert(1)</script>',
      ),
    );
    expect(text).not.toContain('Question text');
    expect(text).not.toContain('скрыто');
    expect(text).not.toContain('alert');
    expect(text).toContain('Первый');
    expect(text).toContain('Второй');
    expect(text).toContain('перенос');
  });

  it('replaces images with markers from the callback', () => {
    const text = extractText(
      element('<p>До <img src="x.png"> после</p>'),
      { markerFor: () => 'img-1' },
    );
    expect(text).toBe('До [img-1] после');
  });
});

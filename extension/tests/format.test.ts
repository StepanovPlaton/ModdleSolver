import { describe, expect, it } from 'vitest';
import { optionText, stemText, stripImageMarkers } from '../src/content/ui/format';
import { makeQuestion } from './helpers/questions';

describe('answer formatting', () => {
  it('strips image markers and provides a fallback for image-only options', () => {
    expect(stripImageMarkers('  [img-1]  ')).toBe('');
    const question = makeQuestion({
      kind: 'multichoice-single',
      options: [{ id: 'o1', text: '[img-1]', imageIds: [] }],
    });
    expect(optionText(question, 'o1')).toBe('[вариант с изображением]');
  });

  it('resolves option and stem texts', () => {
    const question = makeQuestion({ kind: 'matching' });
    expect(optionText(question, 'o2')).toBe('Второй вариант');
    expect(stemText(question, 's1')).toBe('Утверждение 1');
    expect(optionText(question, 'missing')).toBe('Вариант missing');
    expect(stemText(question, 'missing')).toBe('Утверждение missing');
  });
});

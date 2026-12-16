import { describe, expect, it } from 'vitest';
import { ApiError } from '../src/shared/errors';
import { buildRepairMessages, buildSolveMessages } from '../src/shared/prompts';
import { makeImage, makeQuestion } from './helpers/questions';

describe('buildSolveMessages', () => {
  it('builds a system prompt with the schema and a text user message', () => {
    const question = makeQuestion({ kind: 'multichoice-single' });
    const messages = buildSolveMessages(question);
    expect(messages).toHaveLength(2);
    expect(messages[0]?.role).toBe('system');
    expect(String(messages[0]?.content)).toContain('optionId');
    expect(String(messages[0]?.content)).toContain('3–5 предложений');
    expect(String(messages[0]?.content)).toContain('идентификаторы');
    expect(typeof messages[1]?.content).toBe('string');
    expect(String(messages[1]?.content)).toContain('o1:');
  });

  it('adds image parts in order with labels and roles', () => {
    const question = makeQuestion({
      kind: 'multichoice-single',
      images: [
        makeImage({ id: 'img-1', role: 'question' }),
        makeImage({
          id: 'img-2',
          role: 'option',
          ownerId: 'o2',
          dataUrl: 'data:image/png;base64,BBBB',
        }),
      ],
    });
    const messages = buildSolveMessages(question);
    const user = messages[1]?.content;
    expect(Array.isArray(user)).toBe(true);
    if (!Array.isArray(user)) {
      return;
    }
    const textParts = user.filter((part) => part.type === 'text');
    const imageParts = user.filter((part) => part.type === 'image_url');
    expect(imageParts).toHaveLength(2);
    expect(textParts.map((part) => (part.type === 'text' ? part.text : '')).join('\n')).toContain(
      'img-2',
    );
    expect(imageParts[1]).toEqual({
      type: 'image_url',
      image_url: { url: 'data:image/png;base64,BBBB' },
    });
  });

  it('skips failed images and marks incomplete context', () => {
    const question = makeQuestion({
      kind: 'multichoice-single',
      incompleteContext: true,
      images: [
        makeImage({ status: 'ok' }),
        makeImage({ id: 'img-2', status: 'failed', dataUrl: undefined }),
      ],
    });
    const messages = buildSolveMessages(question);
    const user = messages[1]?.content;
    const serialized = JSON.stringify(user);
    expect(serialized).not.toContain('img-2');
    expect(serialized).toContain('контекст неполный');
  });

  it('throws ApiError for unsupported kinds', () => {
    const question = makeQuestion({ kind: 'unknown' });
    expect(() => buildSolveMessages(question)).toThrowError(ApiError);
  });
});

describe('buildRepairMessages', () => {
  it('appends the raw response and the issues', () => {
    const question = makeQuestion({ kind: 'multichoice-single' });
    const base = buildSolveMessages(question);
    const repair = buildRepairMessages(base, '{bad json', ['Не удалось разобрать JSON']);
    expect(repair).toHaveLength(base.length + 2);
    expect(repair[base.length]?.role).toBe('assistant');
    expect(repair[base.length + 1]?.role).toBe('user');
    expect(String(repair[base.length + 1]?.content)).toContain('Не удалось разобрать JSON');
  });
});

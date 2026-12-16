// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { watchQuestionBlocks } from '../src/content/extract';
import { makeDom } from './helpers/fixtures';

const BLOCK = `
<div id="question-123-1" class="que multichoice">
  <div class="formulation"><div class="qtext"><p>Вопрос</p></div>
  <fieldset class="ablock"><div class="answer"><div class="r0"><input type="radio" name="q123:1_answer" value="0"></div></div></fieldset></div>
</div>`;

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('watchQuestionBlocks', () => {
  it('debounces DOM changes and reports new question blocks', async () => {
    const { document } = makeDom(BLOCK);
    const onChange = vi.fn();
    const stop = watchQuestionBlocks(document, { debounceMs: 100, onChange });

    const second = document.querySelector('.que')?.cloneNode(true) as Element;
    second.id = 'question-123-2';
    document.getElementById('responseform')?.append(second);

    await vi.advanceTimersByTimeAsync(150);
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange.mock.calls[0]?.[0]).toHaveLength(2);

    const third = document.querySelector('.que')?.cloneNode(true) as Element;
    third.id = 'question-123-3';
    document.getElementById('responseform')?.append(third);
    await vi.advanceTimersByTimeAsync(150);
    expect(onChange).toHaveBeenCalledTimes(2);

    stop();
  });

  it('ignores mutations inside the extension UI host', async () => {
    const { document } = makeDom(BLOCK);
    const onChange = vi.fn();
    const stop = watchQuestionBlocks(document, { debounceMs: 50, onChange });

    const host = document.createElement('div');
    host.id = 'moodle-solver-root';
    document.body.append(host);

    const block = document.querySelector('.que')?.cloneNode(true) as Element;
    host.append(block);

    await vi.advanceTimersByTimeAsync(100);
    expect(onChange).not.toHaveBeenCalled();

    stop();
  });

  it('notifies again when the question content changes', async () => {
    const { document } = makeDom(BLOCK);
    const onChange = vi.fn();
    const stop = watchQuestionBlocks(document, { debounceMs: 50, onChange });

    const qtext = document.querySelector('.qtext p');
    if (qtext) {
      qtext.textContent = 'Обновлённый текст вопроса';
    }

    await vi.advanceTimersByTimeAsync(100);
    expect(onChange).toHaveBeenCalledTimes(1);

    stop();
  });
});

// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { extractQuestionWithControls, type AdapterContext } from '../src/content/extract/adapters';
import {
  hasUserResponse,
  insertAnswer,
  shouldAutoInsert,
  supportsInsertion,
} from '../src/content/insert';
import type { AnswerPayload, ExtractedQuestion } from '../src/shared/types';

const FIXTURE_DIR = resolve(process.cwd(), 'tests/fixtures/moodle-4.5');
const CONTEXT: AdapterContext = {
  site: 'http://127.0.0.1:8000',
  attemptId: '123',
  pageIndex: 0,
};

function mountFixture(name: string): Element {
  const html = readFileSync(resolve(FIXTURE_DIR, name), 'utf8');
  document.open();
  document.write(html);
  document.close();
  const block = document.querySelector('.que');
  if (!block) {
    throw new Error('question block not found');
  }
  return block;
}

function optionIdByText(question: ExtractedQuestion, text: string): string {
  const option = question.options.find((item) => item.text.trim() === text);
  if (!option) {
    throw new Error(`option "${text}" not found in ${question.options.map((o) => o.text).join(' | ')}`);
  }
  return option.id;
}

function stemIdByText(question: ExtractedQuestion, text: string): string {
  const stem = question.stems.find((item) => item.text.trim() === text);
  if (!stem) {
    throw new Error(`stem "${text}" not found`);
  }
  return stem.id;
}

function inputByValue(block: Element, value: string): HTMLInputElement {
  const input = block.querySelector<HTMLInputElement>(`input[type="radio"][value="${value}"]:not(.sr-only)`);
  if (!input) {
    throw new Error(`radio value ${value} not found`);
  }
  return input;
}

beforeEach(() => {
  viResetDom();
});

function viResetDom(): void {
  document.open();
  document.write('<!doctype html><html><body></body></html>');
  document.close();
}

describe('answer insertion', () => {
  it('selects a single radio option and fires change events', () => {
    const block = mountFixture('attempt-a-q01-multichoice-single.html');
    const { question } = extractQuestionWithControls(block, CONTEXT);
    const targetText = '12';
    const optionId = optionIdByText(question, targetText);
    const answer = { kind: 'multichoice-single', optionId } satisfies AnswerPayload;

    const changes: Event[] = [];
    block.addEventListener('change', (event) => changes.push(event));

    const outcome = insertAnswer(block, CONTEXT, question.key, answer);
    expect(outcome.ok).toBe(true);
    // The option labels are shuffled, so find the checked radio and compare its label text.
    const checked = block.querySelector<HTMLInputElement>('input[type="radio"]:checked:not(.sr-only)');
    expect(checked).not.toBeNull();
    const checkedLabel = document.getElementById(checked?.getAttribute('aria-labelledby') ?? '');
    expect(checkedLabel?.textContent?.trim()).toContain(targetText);
    expect(changes.length).toBeGreaterThan(0);
  });

  it('sets the exact checkbox set for multiple choice', () => {
    const block = mountFixture('attempt-a-q02-multichoice-multi.html');
    const { question } = extractQuestionWithControls(block, CONTEXT);
    const first = optionIdByText(question, 'Катеты равны 3 и 4.');
    const second = optionIdByText(question, 'Гипотенуза равна 5.');
    const third = optionIdByText(question, 'Площадь треугольника равна 12.');

    expect(
      insertAnswer(block, CONTEXT, question.key, {
        kind: 'multichoice-multi',
        optionIds: [first, second, third],
      }).ok,
    ).toBe(true);

    const thirdChecked = Array.from(block.querySelectorAll<HTMLInputElement>('input[type="checkbox"]:checked')).length;
    expect(thirdChecked).toBe(3);

    expect(
      insertAnswer(block, CONTEXT, question.key, {
        kind: 'multichoice-multi',
        optionIds: [first, second],
      }).ok,
    ).toBe(true);
    const checked = Array.from(block.querySelectorAll<HTMLInputElement>('input[type="checkbox"]:checked'));
    expect(checked).toHaveLength(2);
  });

  it('selects true/false values', () => {
    const block = mountFixture('attempt-a-q04-truefalse.html');
    const { question } = extractQuestionWithControls(block, CONTEXT);
    expect(insertAnswer(block, CONTEXT, question.key, { kind: 'truefalse', value: true }).ok).toBe(true);
    expect(inputByValue(block, '1').checked).toBe(true);
    expect(inputByValue(block, '0').checked).toBe(false);

    expect(insertAnswer(block, CONTEXT, question.key, { kind: 'truefalse', value: false }).ok).toBe(true);
    expect(inputByValue(block, '1').checked).toBe(false);
    expect(inputByValue(block, '0').checked).toBe(true);
  });

  it('writes short answer and numerical values through native setters with events', () => {
    const shortBlock = mountFixture('attempt-a-q05-shortanswer.html');
    const shortData = extractQuestionWithControls(shortBlock, CONTEXT);
    const shortInput = shortBlock.querySelector<HTMLInputElement>('input[type="text"]');
    if (!shortInput) throw new Error('short answer input not found');
    const events: string[] = [];
    shortInput.addEventListener('input', () => events.push('input'));
    shortInput.addEventListener('change', () => events.push('change'));

    expect(
      insertAnswer(shortBlock, CONTEXT, shortData.question.key, {
        kind: 'shortanswer',
        acceptedAnswers: ['Париж'],
      }).ok,
    ).toBe(true);
    expect(shortInput.value).toBe('Париж');
    expect(events).toEqual(['input', 'change']);

    const numericalBlock = mountFixture('attempt-a-q08-numerical.html');
    const numericalData = extractQuestionWithControls(numericalBlock, CONTEXT);
    expect(
      insertAnswer(numericalBlock, CONTEXT, numericalData.question.key, {
        kind: 'numerical',
        value: '30',
      }).ok,
    ).toBe(true);
    expect(numericalBlock.querySelector<HTMLInputElement>('input[type="text"]')?.value).toBe('30');
  });

  it('sets matching selects by option text', () => {
    const block = mountFixture('attempt-a-q06-matching.html');
    const { question } = extractQuestionWithControls(block, CONTEXT);
    const pairs = [
      { stem: '2 + 2', choice: '4' },
      { stem: '3 × 3', choice: '9' },
      { stem: '10 ÷ 2', choice: '5' },
    ].map((pair) => ({
      stemId: stemIdByText(question, pair.stem),
      optionId: optionIdByText(question, pair.choice),
    }));

    const selects = Array.from(block.querySelectorAll<HTMLSelectElement>('select'));
    const changes: string[] = [];
    for (const select of selects) {
      select.addEventListener('change', () => changes.push(select.name));
    }

    const outcome = insertAnswer(block, CONTEXT, question.key, { kind: 'matching', pairs });
    expect(outcome.ok).toBe(true);
    expect(changes).toHaveLength(3);

    const selectedTexts = selects.map(
      (select) => select.options[select.selectedIndex]?.textContent?.trim(),
    );
    expect(new Set(selectedTexts)).toEqual(new Set(['4', '9', '5']));
  });

  it('refuses a stale question key, essay, partial matching and disabled controls', () => {
    const singleBlock = mountFixture('attempt-a-q01-multichoice-single.html');
    const singleData = extractQuestionWithControls(singleBlock, CONTEXT);
    const before = Array.from(singleBlock.querySelectorAll<HTMLInputElement>('input[type="radio"]:checked')).length;
    const stale = insertAnswer(singleBlock, CONTEXT, 'other-key', {
      kind: 'multichoice-single',
      optionId: singleData.question.options[0]?.id ?? '',
    });
    expect(stale.ok).toBe(false);
    expect(
      Array.from(singleBlock.querySelectorAll<HTMLInputElement>('input[type="radio"]:checked')).length,
    ).toBe(before);

    const essayBlock = mountFixture('attempt-a-q07-essay.html');
    const essayData = extractQuestionWithControls(essayBlock, CONTEXT);
    const essay = insertAnswer(essayBlock, CONTEXT, essayData.question.key, {
      kind: 'essay',
      plan: ['План'],
      theses: ['Тезис'],
    });
    expect(essay.ok).toBe(false);
    expect(essay.reason).toContain('показ и копирование');

    const matchBlock = mountFixture('attempt-a-q06-matching.html');
    const matchData = extractQuestionWithControls(matchBlock, CONTEXT);
    const partial = insertAnswer(matchBlock, CONTEXT, matchData.question.key, {
      kind: 'matching',
      pairs: [{ stemId: matchData.question.stems[0]?.id ?? '', optionId: matchData.question.options[0]?.id ?? '' }],
    });
    expect(partial.ok).toBe(false);
    expect(Array.from(matchBlock.querySelectorAll<HTMLSelectElement>('select')).every((s) => s.value === '0')).toBe(true);

    const disabledBlock = mountFixture('attempt-a-q01-multichoice-single.html');
    const disabledData = extractQuestionWithControls(disabledBlock, CONTEXT);
    const target = optionIdByText(disabledData.question, '12');
    for (const input of Array.from(disabledBlock.querySelectorAll<HTMLInputElement>('input[type="radio"]'))) {
      input.disabled = true;
    }
    const disabled = insertAnswer(disabledBlock, CONTEXT, disabledData.question.key, {
      kind: 'multichoice-single',
      optionId: target,
    });
    expect(disabled.ok).toBe(false);
  });

  it('preserves focus and detects existing user responses', () => {
    const block = mountFixture('attempt-a-q04-truefalse.html');
    const { question, controls } = extractQuestionWithControls(block, CONTEXT);
    const outside = document.createElement('button');
    document.body.append(outside);
    outside.focus();
    expect(hasUserResponse(controls)).toBe(false);

    expect(insertAnswer(block, CONTEXT, question.key, { kind: 'truefalse', value: true }).ok).toBe(true);
    expect(document.activeElement).toBe(outside);

    const after = extractQuestionWithControls(block, CONTEXT).controls;
    expect(hasUserResponse(after)).toBe(true);
  });

  it('supports insertion only for supported kinds and applies auto-insert decisions', () => {
    for (const kind of ['multichoice-single', 'multichoice-multi', 'truefalse', 'shortanswer', 'numerical', 'matching']) {
      expect(supportsInsertion(kind)).toBe(true);
    }
    expect(supportsInsertion('essay')).toBe(false);
    expect(supportsInsertion('unknown')).toBe(false);

    expect(
      shouldAutoInsert({ enabled: true, resultKind: 'truefalse', alreadyApplied: false, userResponded: false }),
    ).toBe(true);
    expect(
      shouldAutoInsert({ enabled: false, resultKind: 'truefalse', alreadyApplied: false, userResponded: false }),
    ).toBe(false);
    expect(
      shouldAutoInsert({ enabled: true, resultKind: 'truefalse', alreadyApplied: true, userResponded: false }),
    ).toBe(false);
    expect(
      shouldAutoInsert({ enabled: true, resultKind: 'truefalse', alreadyApplied: false, userResponded: true }),
    ).toBe(false);
    expect(
      shouldAutoInsert({ enabled: true, resultKind: 'essay', alreadyApplied: false, userResponded: false }),
    ).toBe(false);
  });
});

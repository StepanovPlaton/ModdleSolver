// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import {
  detectPageKind,
  extractPageQuestionEntries,
  extractQuestionsFromPage,
  findQuestionBlocks,
} from '../src/content/extract';
import { loadFixture, makeDom } from './helpers/fixtures';

interface Case {
  file: string;
  kind: string;
  options: number;
  stems: number;
  images: number;
  textContains: string;
}

const CASES: Case[] = [
  {
    file: 'attempt-a-q01-multichoice-single.html',
    kind: 'multichoice-single',
    options: 4,
    stems: 0,
    images: 1,
    textContains: '2^3 + 4',
  },
  {
    file: 'attempt-a-q02-multichoice-multi.html',
    kind: 'multichoice-multi',
    options: 4,
    stems: 0,
    images: 1,
    textContains: 'прямоугольный треугольник',
  },
  {
    file: 'attempt-a-q03-multichoice-images.html',
    kind: 'multichoice-single',
    options: 4,
    stems: 0,
    images: 4,
    textContains: 'ровно три стороны',
  },
  {
    file: 'attempt-a-q04-truefalse.html',
    kind: 'truefalse',
    options: 0,
    stems: 0,
    images: 0,
    textContains: '\\sqrt{16} = 4',
  },
  {
    file: 'attempt-a-q05-shortanswer.html',
    kind: 'shortanswer',
    options: 0,
    stems: 0,
    images: 0,
    textContains: 'Франции',
  },
  {
    file: 'attempt-a-q06-matching.html',
    kind: 'matching',
    options: 3,
    stems: 3,
    images: 0,
    textContains: 'Сопоставьте',
  },
  {
    file: 'attempt-a-q07-essay.html',
    kind: 'essay',
    options: 0,
    stems: 0,
    images: 0,
    textContains: 'ax^2 + bx + c = 0',
  },
  {
    file: 'attempt-a-q08-numerical.html',
    kind: 'numerical',
    options: 0,
    stems: 0,
    images: 1,
    textContains: '15%',
  },
];

describe('Moodle 4.5 question fixtures', () => {
  for (const testCase of CASES) {
    it(`extracts ${testCase.kind} from ${testCase.file}`, () => {
      const { document, location } = loadFixture(testCase.file);
      const result = extractQuestionsFromPage(document, location);
      expect(result.pageKind).toBe('attempt');
      expect(result.questions).toHaveLength(1);
      const [question] = result.questions;
      expect(question).toBeDefined();
      if (!question) return;

      expect(question.kind).toBe(testCase.kind);
      expect(question.attemptId).toBe('123');
      expect(question.site).toBe('http://127.0.0.1:8000');
      expect(question.options).toHaveLength(testCase.options);
      expect(question.stems).toHaveLength(testCase.stems);
      expect(question.images).toHaveLength(testCase.images);
      expect(question.questionText).toContain(testCase.textContains);
      expect(question.questionText).not.toContain('Flag question');
      expect(question.questionText).not.toContain('Select one');
      expect(question.questionText).not.toContain('Question text');
      expect(question.key).toContain('http://127.0.0.1:8000|123|');
      expect(question.options.every((option) => option.id.length > 2)).toBe(true);
    });
  }

  it('binds images to image-only answer options', () => {
    const { document, location } = loadFixture('attempt-a-q03-multichoice-images.html');
    const [question] = extractQuestionsFromPage(document, location).questions;
    expect(question?.images).toHaveLength(4);
    expect(question?.images.every((image) => image.role === 'option')).toBe(true);
    expect(question?.options.every((option) => option.imageIds.length === 1)).toBe(true);
    expect(question?.options.every((option) => option.text.includes('[img-'))).toBe(true);
  });

  it('collects question images and ignores theme flag icons', () => {
    const { document, location } = loadFixture('attempt-a-q01-multichoice-single.html');
    const [question] = extractQuestionsFromPage(document, location).questions;
    expect(question?.images).toHaveLength(1);
    expect(question?.images[0]?.role).toBe('question');
    expect(question?.images[0]?.sourceUrl).toContain('/pluginfile.php/');
    expect(question?.questionText).toContain('[img-1]');
  });

  it('extracts matching pairs with stable content-based identifiers', () => {
    const { document, location } = loadFixture('attempt-a-q06-matching.html');
    const [question] = extractQuestionsFromPage(document, location).questions;
    expect(new Set(question?.stems.map((stem) => stem.text))).toEqual(
      new Set(['10 ÷ 2', '3 × 3', '2 + 2']),
    );
    expect(new Set(question?.options.map((option) => option.text))).toEqual(new Set(['9', '4', '5']));
    expect(question?.stems.every((stem) => stem.id.length > 2)).toBe(true);
  });

  it('keeps option ids and the question key stable when answers are shuffled', () => {
    const { document, location } = loadFixture('attempt-a-q01-multichoice-single.html');
    const [first] = extractQuestionsFromPage(document, location).questions;
    const answer = document.querySelector('.answer');
    expect(answer).not.toBeNull();
    if (!answer || !first) return;
    const children = Array.from(answer.children);
    answer.append(...children.reverse());

    const [second] = extractQuestionsFromPage(document, location).questions;
    expect(second).toBeDefined();
    if (!second) return;

    const ids = (options: typeof first.options) =>
      Object.fromEntries(options.map((option) => [option.text.trim(), option.id]));
    expect(ids(second.options)).toEqual(ids(first.options));
    expect(second.key).toBe(first.key);
  });

  it('keeps five question blocks in DOM order for queueing', () => {
    const blocks = ['1', '2', '3', '4', '5']
      .map(
        (slot) => `
        <div id="question-123-${slot}" class="que truefalse">
          <div class="formulation">
            <div class="qtext"><p>Вопрос ${slot}</p></div>
            <fieldset class="ablock"><div class="answer">
              <div class="r0"><input type="radio" name="q123:${slot}_answer" value="1" id="q123:${slot}_answertrue">
                <label for="q123:${slot}_answertrue">True</label></div>
              <div class="r1"><input type="radio" name="q123:${slot}_answer" value="0" id="q123:${slot}_answerfalse">
                <label for="q123:${slot}_answerfalse">False</label></div>
            </div></fieldset>
          </div>
        </div>`,
      )
      .join('');
    const { document, location } = makeDom(blocks);
    const entries = extractPageQuestionEntries(document, location).entries;
    expect(entries.map((entry) => entry.question.slotId)).toEqual(['1', '2', '3', '4', '5']);
    expect(entries.map((entry) => entry.question.questionText)).toEqual([
      'Вопрос 1',
      'Вопрос 2',
      'Вопрос 3',
      'Вопрос 4',
      'Вопрос 5',
    ]);
  });

  it('extracts several questions from one page for test B', () => {
    const { document, location } = loadFixture('attempt-b-multi.html', '/mod/quiz/attempt.php?attempt=123&cmid=3&page=0');
    const result = extractQuestionsFromPage(document, location);
    expect(result.questions).toHaveLength(2);
    expect(result.questions.map((question) => question.kind)).toEqual(['truefalse', 'shortanswer']);
    expect(result.questions[0]?.key).not.toBe(result.questions[1]?.key);
  });

  it('does not extract on review or summary pages', () => {
    const review = loadFixture('review.html', '/mod/quiz/review.php?attempt=123&cmid=2');
    expect(detectPageKind(review.document, review.location)).toBe('review');
    expect(extractQuestionsFromPage(review.document, review.location).questions).toEqual([]);

    const summary = loadFixture('summary.html', '/mod/quiz/summary.php?attempt=123&cmid=2');
    expect(detectPageKind(summary.document, summary.location)).toBe('summary');
    expect(extractQuestionsFromPage(summary.document, summary.location).questions).toEqual([]);
  });

  it('ignores question blocks inside modals', () => {
    const { document, location } = loadFixture('attempt-a-q01-multichoice-single.html');
    const block = document.querySelector('.que');
    const modal = document.createElement('div');
    modal.className = 'modal';
    if (block) {
      modal.append(block.cloneNode(true));
    }
    document.body.append(modal);
    expect(findQuestionBlocks(document)).toHaveLength(1);
    expect(extractQuestionsFromPage(document, location).questions).toHaveLength(1);
  });
});

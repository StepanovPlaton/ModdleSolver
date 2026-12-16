// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import {
  acquireImages,
  extractQuestionsFromPage,
  type ImageAcquisitionDeps,
} from '../src/content/extract';
import type { QuestionImageRef } from '../src/shared/types';
import { makeDom } from './helpers/fixtures';

const QUESTION_HTML = `
<div id="question-123-1" class="que multichoice">
  <div class="formulation">
    <div class="qtext"><p>Текст вопроса</p>
      <img class="icon" src="http://127.0.0.1:8000/theme/image.php/adaptable/core/1/i/unflagged">
      <img src="http://127.0.0.1:8000/pluginfile.php/1/question/questiontext/123/1/1/q.png" width="100" height="100">
      <img src="http://127.0.0.1:8000/pluginfile.php/1/question/questiontext/123/1/1/q.png" width="100" height="100">
      <img src="http://127.0.0.1:8000/pluginfile.php/1/question/questiontext/123/1/1/r.png" width="300" height="300">
    </div>
    <fieldset class="ablock"><legend class="prompt">Select one:</legend>
      <div class="answer">
        <div class="r0"><input type="radio" name="q123:1_answer" value="0" id="q123:1_answer0" aria-labelledby="q123:1_answer0_label">
          <div id="q123:1_answer0_label" data-region="answer-label"><p><img src="http://127.0.0.1:8000/pluginfile.php/1/question/answer/123/1/1/a.png" width="90" height="90"></p></div>
        </div>
        <div class="r1"><input type="radio" name="q123:1_answer" value="1" id="q123:1_answer1" aria-labelledby="q123:1_answer1_label">
          <div id="q123:1_answer1_label" data-region="answer-label"><p>Вариант Б</p></div>
        </div>
      </div>
    </fieldset>
  </div>
</div>`;

describe('image collection', () => {
  it('deduplicates images, binds option images and skips theme icons', () => {
    const { document, location } = makeDom(QUESTION_HTML);
    const [question] = extractQuestionsFromPage(document, location).questions;
    expect(question).toBeDefined();
    if (!question) return;

    expect(question.images).toHaveLength(3);
    expect(question.images.map((image) => image.role)).toEqual(['question', 'question', 'option']);
    expect(question.images[0]?.sourceUrl).toContain('/pluginfile.php/');
    expect(question.options[0]?.imageIds).toHaveLength(1);
    expect(question.options[1]?.imageIds).toHaveLength(0);
    expect(question.questionText).toContain('[img-1]');
    expect(question.questionText).toContain('[img-2]');
    expect(question.questionText).not.toContain('unflagged');
  });

  it('limits the number of images and marks the context incomplete', () => {
    const images = Array.from({ length: 8 }, (_, index) =>
      `<img src="http://127.0.0.1:8000/pluginfile.php/1/question/questiontext/123/1/1/i${index}.png" width="100" height="100">`,
    ).join('');
    const html = QUESTION_HTML.replace(
      /<img[^>]*pluginfile[^>]*>\s*<img[^>]*pluginfile[^>]*>\s*<img[^>]*pluginfile[^>]*>/,
      images,
    );
    const { document, location } = makeDom(html);
    const [question] = extractQuestionsFromPage(document, location).questions;
    expect(question?.images).toHaveLength(6);
    expect(question?.incompleteContext).toBe(true);
    expect(question?.warnings.join(' ')).toContain('лимита');
    expect(question?.questionText).toContain('[img-6]');
    expect(question?.questionText).not.toContain('[img-7]');
  });
});

describe('image acquisition', () => {
  it('shares downloads, rejects external images and handles missing sources', async () => {
    const refs: QuestionImageRef[] = [
      { id: 'img-1', role: 'question', mime: 'image/png', sourceUrl: 'https://cdn.example/q.png', status: 'pending' },
      { id: 'img-2', role: 'option', ownerId: 'o1', mime: 'image/png', sourceUrl: 'https://cdn.example/q.png', status: 'pending' },
      { id: 'img-3', role: 'question', mime: 'image/png', sourceUrl: 'https://other.example/x.png', status: 'pending' },
      { id: 'img-4', role: 'question', mime: 'image/png', status: 'pending' },
    ];
    const question = { images: refs, incompleteContext: false, warnings: [] as string[] };

    const fetchImage = vi.fn(async () => new Blob(['png'], { type: 'image/png' }));
    const normalize = vi.fn(async () => ({
      dataUrl: 'data:image/png;base64,AAAA',
      mime: 'image/png',
      width: 10,
      height: 10,
    }));
    const deps: ImageAcquisitionDeps = {
      isAllowedSource: (url) => !url.includes('other.example'),
      fetchImage,
      normalize,
    };

    const outcome = await acquireImages(question, deps);

    expect(fetchImage).toHaveBeenCalledTimes(1);
    expect(normalize).toHaveBeenCalledTimes(1);
    expect(refs[0]?.status).toBe('ok');
    expect(refs[0]?.dataUrl).toBe('data:image/png;base64,AAAA');
    expect(refs[1]?.status).toBe('ok');
    expect(refs[2]?.status).toBe('failed');
    expect(refs[2]?.reason).toBe('external');
    expect(refs[3]?.status).toBe('failed');
    expect(refs[3]?.reason).toBe('missing-source');
    expect(outcome.failed).toBe(2);
    expect(question.incompleteContext).toBe(true);
    expect(question.warnings.length).toBe(1);
  });

  it('marks images failed when normalization fails', async () => {
    const refs: QuestionImageRef[] = [
      { id: 'img-1', role: 'question', mime: 'image/png', sourceUrl: 'http://127.0.0.1:8000/a.png', status: 'pending' },
    ];
    const question = { images: refs, incompleteContext: false, warnings: [] as string[] };
    const deps: ImageAcquisitionDeps = {
      isAllowedSource: () => true,
      fetchImage: async () => new Blob(['x'], { type: 'image/png' }),
      normalize: async () => {
        throw new Error('decode failed');
      },
    };

    const outcome = await acquireImages(question, deps);
    expect(refs[0]?.status).toBe('failed');
    expect(refs[0]?.reason).toBe('unavailable');
    expect(outcome.incomplete).toBe(true);
  });
});

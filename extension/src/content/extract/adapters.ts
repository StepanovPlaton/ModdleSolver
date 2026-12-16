import type {
  ExtractedQuestion,
  QuestionKind,
  QuestionOption,
  QuestionStem,
} from '../../shared/types';
import { extractText } from './dom-text';
import {
  candidateIdentities,
  collectImages,
  markerMap,
  selectImageRefs,
  type ImageCandidate,
  type RawImageContainer,
} from './images';
import { computeQuestionKey, hashString } from './key';

export interface AdapterContext {
  site: string;
  attemptId: string;
  pageIndex: number;
}

interface RawOption {
  element: Element | null;
  text: string;
  input?: HTMLInputElement;
}

interface RawStem {
  element: Element | null;
  text: string;
  select?: HTMLSelectElement;
}

interface RawStructure {
  kind: QuestionKind;
  options: RawOption[];
  stems: RawStem[];
  choices: string[];
}

function isChoiceInput(input: HTMLInputElement): boolean {
  if (input.type !== 'radio' && input.type !== 'checkbox') {
    return false;
  }
  if (input.disabled || input.value === '-1') {
    return false;
  }
  if (input.getAttribute('aria-hidden') === 'true' || input.classList.contains('sr-only')) {
    return false;
  }
  return !input.closest('.sr-only, .accesshide, .qtype_multichoice_clearchoice');
}

function labelForInput(block: Element, input: HTMLInputElement): Element | null {
  const labelledBy = input.getAttribute('aria-labelledby');
  if (labelledBy) {
    const element = block.ownerDocument.getElementById(labelledBy);
    if (element) {
      return element;
    }
  }
  const row = input.closest('.r0, .r1');
  const answerLabel = row?.querySelector('[data-region="answer-label"]');
  if (answerLabel) {
    return answerLabel;
  }
  if (input.id) {
    const label = Array.from(block.querySelectorAll('label')).find(
      (candidate) => candidate.htmlFor === input.id,
    );
    if (label) {
      return label;
    }
  }
  return input.parentElement;
}

function detectKind(block: Element): QuestionKind {
  const classes = block.classList;
  if (classes.contains('multichoice')) {
    const hasCheckbox = Array.from(
      block.querySelectorAll<HTMLInputElement>('.ablock .answer input[type="checkbox"], .answer input[type="checkbox"]'),
    ).some(isChoiceInput);
    return hasCheckbox ? 'multichoice-multi' : 'multichoice-single';
  }
  if (classes.contains('truefalse')) return 'truefalse';
  if (classes.contains('shortanswer')) return 'shortanswer';
  if (classes.contains('match') || classes.contains('matching')) return 'matching';
  if (classes.contains('essay')) return 'essay';
  if (classes.contains('numerical')) return 'numerical';
  return 'unknown';
}

function parseStructure(block: Element, kind: QuestionKind): RawStructure {
  const structure: RawStructure = { kind, options: [], stems: [], choices: [] };

  if (kind === 'multichoice-single' || kind === 'multichoice-multi') {
    const answer = block.querySelector('.ablock .answer') ?? block.querySelector('.answer');
    if (answer) {
      const inputs = Array.from(answer.querySelectorAll<HTMLInputElement>('input')).filter(isChoiceInput);
      structure.options = inputs.map((input) => {
        const label = labelForInput(block, input);
        return {
          element: label,
          input,
          text: label ? extractText(label) : (input.getAttribute('aria-label') ?? ''),
        };
      });
    }
    return structure;
  }

  if (kind === 'matching') {
    const rows = Array.from(
      block.querySelectorAll('.ablock table.answer tr, table.answer tr'),
    );
    const seenChoices = new Set<string>();
    for (const row of rows) {
      const textCell = row.querySelector('td.text') ?? row.children[0] ?? row;
      const select = row.querySelector('select');
      structure.stems.push({
        element: textCell,
        select: select ?? undefined,
        text: extractText(textCell),
      });
      if (!select) {
        continue;
      }
      for (const option of Array.from(select.options)) {
        const text = option.textContent?.trim() ?? '';
        if (!text || option.value === '0' || option.value === '') {
          continue;
        }
        if (!seenChoices.has(text)) {
          seenChoices.add(text);
          structure.choices.push(text);
        }
      }
    }
    return structure;
  }

  return structure;
}

function assignIds(
  items: Array<{ text: string; imageIdentities: string[] }>,
  prefix: string,
): string[] {
  const used = new Map<string, number>();
  return items.map((item) => {
    const base = `${prefix}${hashString(`${item.text}\u241f${item.imageIdentities.join('\u241f')}`).slice(0, 8)}`;
    const count = used.get(base) ?? 0;
    used.set(base, count + 1);
    return count === 0 ? base : `${base}-${count + 1}`;
  });
}

function blockIds(block: Element, context: AdapterContext): { attemptId: string; slotId: string } {
  const match = block.id.match(/^question-(\d+)-(\d+)$/);
  let attemptId = context.attemptId || match?.[1] || '';
  let slotId = match?.[2] ?? '';

  if (!slotId) {
    const input = block.querySelector<HTMLInputElement>('input[name^="q"]');
    const name = input?.getAttribute('name') ?? '';
    const nameMatch = name.match(/^q(\d+):(\d+)_/);
    if (nameMatch) {
      attemptId = attemptId || (nameMatch[1] ?? '');
      slotId = nameMatch[2] ?? '';
    }
  }

  return { attemptId, slotId };
}

function questionTextContainer(block: Element): Element | null {
  return (
    block.querySelector('.formulation .qtext') ??
    block.querySelector('.qtext') ??
    block.querySelector('.formulation') ??
    null
  );
}

export interface QuestionControls {
  choiceInputs: Map<string, HTMLInputElement>;
  allChoiceInputs: HTMLInputElement[];
  booleanInputs: { trueInput: HTMLInputElement; falseInput: HTMLInputElement } | null;
  textInputs: Array<HTMLInputElement | HTMLTextAreaElement>;
  matchingSelects: Map<string, HTMLSelectElement>;
  allMatchingSelects: HTMLSelectElement[];
}

export interface QuestionExtraction {
  question: ExtractedQuestion;
  controls: QuestionControls;
}

/**
 * Converts a Moodle `.que` block into the normalized question structure and
 * returns references to the corresponding form controls for answer insertion.
 */
export function extractQuestionWithControls(
  block: Element,
  context: AdapterContext,
): QuestionExtraction {
  const kind = detectKind(block);
  const structure = parseStructure(block, kind);
  const textContainer = questionTextContainer(block);

  const containers: RawImageContainer[] = [];
  if (textContainer) {
    containers.push({ element: textContainer, role: 'question' });
  }

  const optionContainerIndex = structure.options.map((option) => {
    if (!option.element) {
      return -1;
    }
    const index = containers.length;
    containers.push({ element: option.element, role: 'option' });
    return index;
  });

  const stemContainerIndex = structure.stems.map((stem) => {
    if (!stem.element) {
      return -1;
    }
    const index = containers.length;
    containers.push({ element: stem.element, role: 'stem' });
    return index;
  });

  const collected = collectImages(containers, block.ownerDocument);

  const optionIds = assignIds(
    structure.options.map((option, index) => {
      const containerIndex = optionContainerIndex[index] ?? -1;
      return {
        text: option.text,
        imageIdentities: containerIndex >= 0
          ? candidateIdentities(collected.candidates, containerIndex)
          : [],
      };
    }),
    'o',
  );

  const stemIds = assignIds(
    structure.stems.map((stem, index) => {
      const containerIndex = stemContainerIndex[index] ?? -1;
      return {
        text: stem.text,
        imageIdentities: containerIndex >= 0
          ? candidateIdentities(collected.candidates, containerIndex)
          : [],
      };
    }),
    's',
  );

  const choiceIds = assignIds(
    structure.choices.map((text) => ({ text, imageIdentities: [] })),
    'o',
  );

  const ownerByContainer = new Map<number, string>();
  optionContainerIndex.forEach((containerIndex, index) => {
    if (containerIndex >= 0) {
      const id = optionIds[index];
      if (id) {
        ownerByContainer.set(containerIndex, id);
      }
    }
  });
  stemContainerIndex.forEach((containerIndex, index) => {
    if (containerIndex >= 0) {
      const id = stemIds[index];
      if (id) {
        ownerByContainer.set(containerIndex, id);
      }
    }
  });

  const resolvedCandidates: ImageCandidate[] = collected.candidates.map((candidate) => ({
    ...candidate,
    ownerId: ownerByContainer.get(candidate.containerIndex),
  }));

  const selected = selectImageRefs(resolvedCandidates);
  const images = selected.refs;
  const markers = markerMap(resolvedCandidates, images);
  const markerFor = (element: Element): string | undefined => markers.get(element);

  const questionText = textContainer ? extractText(textContainer, { markerFor }) : '';

  const options: QuestionOption[] = structure.options.map((option, index) => {
    const id = optionIds[index] ?? `o${index + 1}`;
    const element = option.element;
    return {
      id,
      text: element ? extractText(element, { markerFor }) : option.text,
      imageIds: images
        .filter((image) => image.role === 'option' && image.ownerId === id)
        .map((image) => image.id),
    };
  });

  if (kind === 'matching') {
    structure.choices.forEach((choice, index) => {
      const id = choiceIds[index];
      if (!id) {
        return;
      }
      options.push({ id, text: choice, imageIds: [] });
    });
  }

  const stems: QuestionStem[] = structure.stems.map((stem, index) => {
    const id = stemIds[index] ?? `s${index + 1}`;
    const element = stem.element;
    return {
      id,
      text: element ? extractText(element, { markerFor }) : stem.text,
      imageIds: images
        .filter((image) => image.role === 'stem' && image.ownerId === id)
        .map((image) => image.id),
    };
  });

  const ids = blockIds(block, context);
  const warnings: string[] = [];
  if (selected.omitted > 0) {
    warnings.push(`Часть изображений не отправлена из-за лимита: ${selected.omitted}.`);
  }

  const question: ExtractedQuestion = {
    key: '',
    kind,
    site: context.site,
    attemptId: ids.attemptId,
    slotId: ids.slotId,
    pageIndex: context.pageIndex,
    questionText,
    questionHtml: textContainer instanceof HTMLElement ? textContainer.innerHTML : '',
    options,
    stems,
    images,
    incompleteContext: selected.omitted > 0,
    warnings,
    createdAt: Date.now(),
  };

  question.key = computeQuestionKey(question);

  const controls: QuestionControls = {
    choiceInputs: new Map(),
    allChoiceInputs: structure.options
      .map((option) => option.input)
      .filter((input): input is HTMLInputElement => Boolean(input)),
    booleanInputs: null,
    textInputs: [],
    matchingSelects: new Map(),
    allMatchingSelects: [],
  };

  structure.options.forEach((option, index) => {
    const id = optionIds[index];
    if (id && option.input) {
      controls.choiceInputs.set(id, option.input);
    }
  });

  structure.stems.forEach((stem, index) => {
    const id = stemIds[index];
    if (id && stem.select) {
      controls.matchingSelects.set(id, stem.select);
      controls.allMatchingSelects.push(stem.select);
    }
  });

  if (kind === 'truefalse') {
    const answer = block.querySelector('.ablock .answer') ?? block.querySelector('.answer');
    const inputs = Array.from(
      answer?.querySelectorAll<HTMLInputElement>('input[type="radio"]') ?? [],
    ).filter(isChoiceInput);
    const trueInput = inputs.find((input) => input.value === '1');
    const falseInput = inputs.find((input) => input.value === '0');
    if (trueInput && falseInput) {
      controls.booleanInputs = { trueInput, falseInput };
    }
  }

  if (kind === 'shortanswer' || kind === 'numerical') {
    controls.textInputs = Array.from(
      block.querySelectorAll<HTMLInputElement>(
        '.ablock input[type="text"], input[type="text"][name$="_answer"]',
      ),
    );
  }

  if (kind === 'essay') {
    const textarea = block.querySelector<HTMLTextAreaElement>(
      '.ablock textarea, textarea[name$="_answer"]',
    );
    if (textarea) {
      controls.textInputs.push(textarea);
    }
  }

  return { question, controls };
}

export function extractQuestion(block: Element, context: AdapterContext): ExtractedQuestion {
  return extractQuestionWithControls(block, context).question;
}
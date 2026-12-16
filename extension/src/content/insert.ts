import type { AnswerPayload } from '../shared/types';
import {
  extractQuestionWithControls,
  type AdapterContext,
  type QuestionControls,
} from './extract/adapters';
import { optionText } from './ui/format';

export interface InsertOutcome {
  ok: boolean;
  reason?: string;
}

const INSERTABLE_KINDS = new Set([
  'multichoice-single',
  'multichoice-multi',
  'truefalse',
  'shortanswer',
  'numerical',
  'matching',
]);

export function supportsInsertion(kind: string): boolean {
  return INSERTABLE_KINDS.has(kind);
}

export function hasUserResponse(controls: QuestionControls): boolean {
  if (controls.allChoiceInputs.some((input) => input.checked)) {
    return true;
  }
  if (controls.booleanInputs && (controls.booleanInputs.trueInput.checked || controls.booleanInputs.falseInput.checked)) {
    return true;
  }
  if (controls.textInputs.some((input) => input.value.trim() !== '')) {
    return true;
  }
  if (controls.allMatchingSelects.some((select) => select.value !== '' && select.value !== '0')) {
    return true;
  }
  return false;
}

export interface AutoInsertDecision {
  enabled: boolean;
  resultKind: string;
  alreadyApplied: boolean;
  userResponded: boolean;
}

export function shouldAutoInsert(decision: AutoInsertDecision): boolean {
  return (
    decision.enabled &&
    supportsInsertion(decision.resultKind) &&
    !decision.alreadyApplied &&
    !decision.userResponded
  );
}

function failure(reason: string): InsertOutcome {
  return { ok: false, reason };
}

function setNativeValue(
  element: HTMLInputElement | HTMLTextAreaElement,
  value: string,
): void {
  const prototype = element instanceof HTMLTextAreaElement
    ? HTMLTextAreaElement.prototype
    : HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(prototype, 'value')?.set;
  if (setter) {
    setter.call(element, value);
  } else {
    element.value = value;
  }
  element.dispatchEvent(new Event('input', { bubbles: true }));
  element.dispatchEvent(new Event('change', { bubbles: true }));
}

function setSelectValue(select: HTMLSelectElement, value: string): void {
  select.value = value;
  select.dispatchEvent(new Event('input', { bubbles: true }));
  select.dispatchEvent(new Event('change', { bubbles: true }));
}

function normalizeText(value: string): string {
  return value.replace(/\s+/g, ' ').trim();
}

interface ChoiceSnapshot {
  input: HTMLInputElement;
  checked: boolean;
}

interface TextSnapshot {
  input: HTMLInputElement | HTMLTextAreaElement;
  value: string;
}

interface SelectSnapshot {
  select: HTMLSelectElement;
  value: string;
}

function restoreChoices(snapshots: ChoiceSnapshot[]): void {
  for (const snapshot of snapshots) {
    if (snapshot.input.checked !== snapshot.checked) {
      snapshot.input.click();
    }
  }
}

function restoreText(snapshots: TextSnapshot[]): void {
  for (const snapshot of snapshots) {
    setNativeValue(snapshot.input, snapshot.value);
  }
}

function restoreSelects(snapshots: SelectSnapshot[]): void {
  for (const snapshot of snapshots) {
    setSelectValue(snapshot.select, snapshot.value);
  }
}

/**
 * Inserts a validated answer into the current question form.
 * All checks run before any change; unexpected read-back failures are rolled back.
 */
export function insertAnswer(
  block: Element,
  context: AdapterContext,
  expectedQuestionKey: string,
  answer: AnswerPayload,
): InsertOutcome {
  const { question, controls } = extractQuestionWithControls(block, context);
  if (question.key !== expectedQuestionKey) {
    return failure('Вопрос изменился. Сгенерируйте ответ заново.');
  }
  if (!supportsInsertion(question.kind)) {
    return failure('Для этого типа доступны только показ и копирование.');
  }
  if (answer.kind !== question.kind) {
    return failure('Ответ не соответствует типу вопроса.');
  }

  const choiceSnapshots: ChoiceSnapshot[] = [];
  const textSnapshots: TextSnapshot[] = [];
  const selectSnapshots: SelectSnapshot[] = [];

  const snapshotChoices = (inputs: HTMLInputElement[]): void => {
    for (const input of inputs) {
      if (!choiceSnapshots.some((snapshot) => snapshot.input === input)) {
        choiceSnapshots.push({ input, checked: input.checked });
      }
    }
  };

  const activeElement = document.activeElement instanceof HTMLElement
    ? document.activeElement
    : null;
  const scrollX = window.scrollX;
  const scrollY = window.scrollY;

  try {
    switch (answer.kind) {
      case 'multichoice-single': {
        const input = controls.choiceInputs.get(answer.optionId);
        if (!input || input.disabled) {
          return failure('Не удалось найти вариант ответа в форме.');
        }
        snapshotChoices(controls.allChoiceInputs);
        if (!input.checked) {
          input.click();
        }
        if (!input.checked) {
          restoreChoices(choiceSnapshots);
          return failure('Не удалось выбрать вариант ответа.');
        }
        break;
      }
      case 'multichoice-multi': {
        if (answer.optionIds.length === 0) {
          return failure('Ответ не содержит выбранных вариантов.');
        }
        const targets = new Set(answer.optionIds);
        const inputsById = new Map<HTMLInputElement, string>();
        for (const [id, input] of controls.choiceInputs) {
          inputsById.set(input, id);
        }
        for (const id of targets) {
          const input = controls.choiceInputs.get(id);
          if (!input || input.disabled) {
            return failure('Не удалось найти все выбранные варианты в форме.');
          }
        }
        snapshotChoices(controls.allChoiceInputs);
        for (const input of controls.allChoiceInputs) {
          if (input.disabled) {
            continue;
          }
          const id = inputsById.get(input);
          const desired = id !== undefined && targets.has(id);
          if (input.checked !== desired) {
            input.click();
          }
        }
        const finalIds = new Set(
          controls.allChoiceInputs
            .filter((input) => input.checked)
            .map((input) => inputsById.get(input))
            .filter((id): id is string => Boolean(id)),
        );
        if (
          finalIds.size !== targets.size ||
          Array.from(targets).some((id) => !finalIds.has(id))
        ) {
          restoreChoices(choiceSnapshots);
          return failure('Не удалось привести набор вариантов к рекомендуемому.');
        }
        break;
      }
      case 'truefalse': {
        if (!controls.booleanInputs) {
          return failure('Не удалось найти переключатель «Верно/Неверно».');
        }
        const input = answer.value
          ? controls.booleanInputs.trueInput
          : controls.booleanInputs.falseInput;
        if (input.disabled) {
          return failure('Переключатель недоступен для выбора.');
        }
        snapshotChoices([controls.booleanInputs.trueInput, controls.booleanInputs.falseInput]);
        if (!input.checked) {
          input.click();
        }
        if (!input.checked) {
          restoreChoices(choiceSnapshots);
          return failure('Не удалось выбрать ответ «Верно/Неверно».');
        }
        break;
      }
      case 'shortanswer': {
        const value = answer.acceptedAnswers[0];
        if (!value) {
          return failure('Ответ не содержит текста.');
        }
        const inputs = controls.textInputs.filter(
          (input) => !input.disabled && !(input instanceof HTMLInputElement && input.readOnly),
        );
        if (inputs.length !== 1) {
          return failure('Не удалось однозначно определить поле ответа.');
        }
        const input = inputs[0];
        if (!input) {
          return failure('Не удалось найти поле ответа.');
        }
        textSnapshots.push({ input, value: input.value });
        setNativeValue(input, value);
        if (input.value !== value) {
          restoreText(textSnapshots);
          return failure('Не удалось записать ответ в поле.');
        }
        break;
      }
      case 'numerical': {
        if (!answer.value) {
          return failure('Ответ не содержит числа.');
        }
        const inputs = controls.textInputs.filter(
          (input) => !input.disabled && !(input instanceof HTMLInputElement && input.readOnly),
        );
        if (inputs.length !== 1) {
          return failure('Не удалось однозначно определить поле числового ответа.');
        }
        const input = inputs[0];
        if (!input) {
          return failure('Не удалось найти поле числового ответа.');
        }
        textSnapshots.push({ input, value: input.value });
        setNativeValue(input, answer.value);
        if (input.value !== answer.value) {
          restoreText(textSnapshots);
          return failure('Не удалось записать число в поле.');
        }
        break;
      }
      case 'matching': {
        if (answer.pairs.length !== question.stems.length) {
          return failure('Ответ сопоставления неполный.');
        }
        const plans: Array<{ select: HTMLSelectElement; value: string }> = [];
        for (const pair of answer.pairs) {
          const select = controls.matchingSelects.get(pair.stemId);
          if (!select || select.disabled) {
            return failure('Не удалось найти поле сопоставления для утверждения.');
          }
          const targetText = normalizeText(optionText(question, pair.optionId));
          const matches = Array.from(select.options).filter(
            (option) =>
              option.value !== '0' &&
              option.value !== '' &&
              normalizeText(option.textContent ?? '') === targetText,
          );
          if (matches.length !== 1) {
            return failure('Не удалось однозначно найти вариант в списке сопоставления.');
          }
          const match = matches[0];
          if (!match) {
            return failure('Не удалось найти вариант в списке сопоставления.');
          }
          plans.push({ select, value: match.value });
        }

        for (const plan of plans) {
          if (!selectSnapshots.some((snapshot) => snapshot.select === plan.select)) {
            selectSnapshots.push({ select: plan.select, value: plan.select.value });
          }
        }
        for (const plan of plans) {
          setSelectValue(plan.select, plan.value);
        }
        const mismatch = plans.some((plan) => plan.select.value !== plan.value);
        if (mismatch) {
          restoreSelects(selectSnapshots);
          return failure('Не удалось установить все соответствия.');
        }
        break;
      }
      case 'essay':
        return failure('Для эссе доступны только показ и копирование.');
    }
  } catch {
    restoreChoices(choiceSnapshots);
    restoreText(textSnapshots);
    restoreSelects(selectSnapshots);
    return failure('Не удалось подставить ответ. Изменения отменены.');
  } finally {
    if (activeElement && activeElement.isConnected && document.activeElement !== activeElement) {
      activeElement.focus({ preventScroll: true });
    }
    if (window.scrollX !== scrollX || window.scrollY !== scrollY) {
      window.scrollTo(scrollX, scrollY);
    }
  }

  return { ok: true };
}

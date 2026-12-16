export type ApiErrorCode =
  | 'bad_request'
  | 'unauthorized'
  | 'forbidden'
  | 'not_found'
  | 'rate_limited'
  | 'server'
  | 'network'
  | 'timeout'
  | 'canceled'
  | 'invalid_response'
  | 'unsupported';

export class ApiError extends Error {
  readonly code: ApiErrorCode;
  readonly status?: number;

  constructor(code: ApiErrorCode, message: string, status?: number) {
    super(message);
    this.name = 'ApiError';
    this.code = code;
    this.status = status;
  }
}

export class ModelValidationError extends Error {
  readonly issues: string[];
  readonly raw: string;

  constructor(issues: string[], raw: string) {
    super(issues.join('; ') || 'Некорректный ответ модели.');
    this.name = 'ModelValidationError';
    this.issues = issues;
    this.raw = raw;
  }
}

export function sanitizeSecret(text: string, secret: string): string {
  if (!secret) {
    return text;
  }
  return text.split(secret).join('[скрыто]');
}

export function extractProviderMessage(bodyText: string, secret: string): string | null {
  if (!bodyText) {
    return null;
  }
  let message: string | null = null;
  try {
    const parsed = JSON.parse(bodyText) as {
      error?: { message?: unknown } | string;
      message?: unknown;
    };
    if (typeof parsed.error === 'string') {
      message = parsed.error;
    } else if (parsed.error && typeof parsed.error.message === 'string') {
      message = parsed.error.message;
    } else if (typeof parsed.message === 'string') {
      message = parsed.message;
    }
  } catch {
    message = bodyText.slice(0, 300);
  }
  if (!message) {
    return null;
  }
  const clean = sanitizeSecret(message, secret).replace(/\s+/g, ' ').trim();
  return clean ? clean.slice(0, 300) : null;
}

export function userMessage(error: unknown): string {
  if (error instanceof ApiError) {
    switch (error.code) {
      case 'unauthorized':
        return 'Ключ API отклонён. Проверьте ключ в настройках.';
      case 'forbidden':
        return 'Доступ к модели запрещён. Проверьте права ключа и выбранную модель.';
      case 'not_found':
        return 'API или модель не найдены. Проверьте базовый URL и название модели.';
      case 'rate_limited':
        return 'Слишком много запросов. Подождите немного и повторите.';
      case 'bad_request':
        return 'Запрос отклонён провайдером. Проверьте модель и поддержку изображений.';
      case 'server':
        return 'Ошибка на стороне провайдера. Повторите попытку позже.';
      case 'network':
        return 'Не удалось связаться с API. Проверьте сеть и базовый URL.';
      case 'timeout':
        return 'Превышено время ожидания ответа. Повторите попытку.';
      case 'canceled':
        return 'Запрос отменён.';
      case 'invalid_response':
        return 'Модель вернула некорректный ответ. Попробуйте другую модель.';
      case 'unsupported':
        return 'Этот тип вопроса пока не поддерживается.';
    }
  }
  if (error instanceof ModelValidationError) {
    return 'Ответ модели не прошёл проверку. Попробуйте сгенерировать заново или выбрать другую модель.';
  }
  if (error instanceof Error && error.message) {
    return error.message;
  }
  return 'Неизвестная ошибка.';
}

import { describe, expect, it } from 'vitest';
import {
  ApiError,
  extractProviderMessage,
  sanitizeSecret,
  userMessage,
} from '../src/shared/errors';

describe('errors', () => {
  it('maps API error codes to user messages', () => {
    expect(userMessage(new ApiError('unauthorized', '401'))).toContain('Ключ API');
    expect(userMessage(new ApiError('rate_limited', '429'))).toContain('Слишком много');
    expect(userMessage(new ApiError('timeout', 'timeout'))).toContain('время ожидания');
    expect(userMessage(new ApiError('network', 'x'))).toContain('связаться');
  });

  it('sanitizes secrets from text', () => {
    expect(sanitizeSecret('Invalid key sk-secret-123 used', 'sk-secret-123')).toBe(
      'Invalid key [скрыто] used',
    );
  });

  it('extracts and sanitizes provider messages', () => {
    const message = extractProviderMessage(
      JSON.stringify({ error: { message: 'Bad key sk-123 for request' } }),
      'sk-123',
    );
    expect(message).toBe('Bad key [скрыто] for request');
    expect(extractProviderMessage('not json sk-123', 'sk-123')).toBe('not json [скрыто]');
    expect(extractProviderMessage('', 'sk')).toBeNull();
  });
});

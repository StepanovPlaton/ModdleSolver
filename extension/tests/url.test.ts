import { describe, expect, it } from 'vitest';
import {
  joinApiPath,
  normalizeApiBaseUrl,
  normalizeMoodleSite,
  originOfUrl,
} from '../src/shared/url';

describe('normalizeApiBaseUrl', () => {
  it('keeps a clean base URL', () => {
    expect(normalizeApiBaseUrl('https://api.openai.com/v1')).toBe('https://api.openai.com/v1');
  });

  it('removes trailing slashes', () => {
    expect(normalizeApiBaseUrl('https://api.openai.com/v1///')).toBe('https://api.openai.com/v1');
  });

  it('adds https when the scheme is missing', () => {
    expect(normalizeApiBaseUrl('api.example.com/v1')).toBe('https://api.example.com/v1');
  });

  it('strips pasted chat completions and models endpoints', () => {
    expect(normalizeApiBaseUrl('https://api.example.com/v1/chat/completions')).toBe(
      'https://api.example.com/v1',
    );
    expect(normalizeApiBaseUrl('https://api.example.com/v1/models/')).toBe(
      'https://api.example.com/v1',
    );
  });

  it('removes query and hash', () => {
    expect(normalizeApiBaseUrl('https://api.example.com/v1?key=1#x')).toBe(
      'https://api.example.com/v1',
    );
  });

  it('rejects unsupported schemes and empty values', () => {
    expect(() => normalizeApiBaseUrl('ftp://example.com')).toThrow();
    expect(() => normalizeApiBaseUrl('   ')).toThrow();
  });

  it('keeps a local stand URL with port', () => {
    expect(normalizeApiBaseUrl('http://127.0.0.1:8000')).toBe('http://127.0.0.1:8000');
  });
});

describe('normalizeMoodleSite', () => {
  it('returns the origin without a path', () => {
    expect(normalizeMoodleSite('http://127.0.0.1:8000/moodle/course/view.php?id=2')).toBe(
      'http://127.0.0.1:8000',
    );
  });

  it('adds https for bare hosts', () => {
    expect(normalizeMoodleSite('moodle.example.com')).toBe('https://moodle.example.com');
  });

  it('uses originOfUrl for arbitrary URLs', () => {
    expect(originOfUrl('https://example.com/v1/chat')).toBe('https://example.com');
  });
});

describe('joinApiPath', () => {
  it('joins paths without duplicate slashes', () => {
    expect(joinApiPath('https://host/v1/', '/models')).toBe('https://host/v1/models');
    expect(joinApiPath('https://host/v1', 'chat/completions')).toBe(
      'https://host/v1/chat/completions',
    );
  });
});

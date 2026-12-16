import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { JSDOM } from 'jsdom';

export const FIXTURE_DIR = resolve(process.cwd(), 'tests/fixtures/moodle-4.5');
export const FIXTURE_SITE = 'http://127.0.0.1:8000';

export interface FixtureDocument {
  document: Document;
  location: Location;
  window: JSDOM['window'];
}

export function loadFixture(name: string, path = '/mod/quiz/attempt.php?attempt=123&cmid=2&page=0'): FixtureDocument {
  const html = readFileSync(resolve(FIXTURE_DIR, name), 'utf8');
  const dom = new JSDOM(html, { url: FIXTURE_SITE + path });
  return {
    document: dom.window.document,
    location: dom.window.location as unknown as Location,
    window: dom.window,
  };
}

export function makeDom(html: string, path = '/mod/quiz/attempt.php?attempt=123&cmid=2&page=0'): FixtureDocument {
  const dom = new JSDOM(
    `<!doctype html><html><head></head><body id="page-mod-quiz-attempt"><form id="responseform">${html}</form></body></html>`,
    { url: FIXTURE_SITE + path },
  );
  return {
    document: dom.window.document,
    location: dom.window.location as unknown as Location,
    window: dom.window,
  };
}

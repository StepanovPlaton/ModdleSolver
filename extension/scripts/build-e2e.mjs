#!/usr/bin/env node
/**
 * Builds a test-only copy of the extension for local Moodle E2E tests.
 * Production dist manifest never contains static content scripts or localhost
 * host permissions.
 */
import { cpSync, existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const root = resolve(process.cwd());
const dist = join(root, 'dist');
const out = join(root, 'dist-e2e');

if (!existsSync(join(dist, 'manifest.json'))) {
  throw new Error('dist/manifest.json not found; run npm run build first');
}

rmSync(out, { recursive: true, force: true });
cpSync(dist, out, { recursive: true });

const manifestPath = join(out, 'manifest.json');
const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
manifest.host_permissions = ['http://127.0.0.1:8000/*', 'https://*/*'];
manifest.content_scripts = [
  {
    matches: ['http://127.0.0.1:8000/*'],
    js: ['content.js'],
    run_at: 'document_idle',
    all_frames: false,
  },
];
writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
process.stdout.write(`e2e extension: ${out}\n`);

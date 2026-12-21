import { readFile } from 'node:fs/promises';
import { build } from 'esbuild';

const license = await readFile('node_modules/jose/LICENSE.md', 'utf8');
await build({
  entryPoints: ['src/native/host.ts'],
  outfile: 'dist/native/host.mjs',
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  banner: { js: `/* jose\n${license}\n*/` },
});

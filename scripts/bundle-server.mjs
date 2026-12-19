#!/usr/bin/env node
// Regroupe le serveur en un seul fichier pour l'application de bureau (lot D), avec ses ressources.
// Le serveur se développe sans étape de build (TypeScript natif de Node 22.18) ; ce regroupement ne sert qu'à l'embarquer.
//
//   node scripts/bundle-server.mjs [dossier]      (défaut : desktop/src-tauri/resources)
//
// Produit : server/server.mjs (serveur et dépendances), web/ (interface), pack/ (personas, prompts, schémas, configuration).

import { build } from 'esbuild';
import { cpSync, existsSync, mkdirSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const out = resolve(process.argv[2] ?? join(root, 'desktop', 'src-tauri', 'resources'));

rmSync(join(out, 'server'), { recursive: true, force: true });
mkdirSync(join(out, 'server'), { recursive: true });

const result = await build({
  entryPoints: [join(root, 'server', 'src', 'main.ts')],
  outfile: join(out, 'server', 'server.mjs'),
  bundle: true,
  platform: 'node',
  target: 'node22',
  format: 'esm',
  // Modules intégrés de Node (node:sqlite compris, que esbuild ne connaît pas encore comme tel).
  external: ['node:*'],
  // Certaines dépendances sont en CommonJS : require, __filename et __dirname leur sont rendus.
  banner: {
    js: [
      "import { createRequire as __sttRequire } from 'node:module';",
      "import { fileURLToPath as __sttPath } from 'node:url';",
      "import { dirname as __sttDir } from 'node:path';",
      'const require = __sttRequire(import.meta.url);',
      'const __filename = __sttPath(import.meta.url);',
      'const __dirname = __sttDir(__filename);',
    ].join('\n'),
  },
  legalComments: 'external',
  metafile: true,
  logLevel: 'warning',
});

// Ressources lues à l'exécution : interface et pack, sans node_modules ni fichiers de développement.
const skip = new Set(['node_modules', 'package.json', 'package-lock.json']);
const copyTree = (from, to) => {
  rmSync(to, { recursive: true, force: true });
  cpSync(from, to, { recursive: true, filter: (src) => !skip.has(src.split(/[\\/]/).pop()) });
};
copyTree(join(root, 'web'), join(out, 'web'));
copyTree(join(root, 'pack'), join(out, 'pack'));
writeFileSync(join(out, 'server', 'package.json'), JSON.stringify({ type: 'module', private: true }, null, 2) + '\n');

const size = (p) => (statSync(p).isDirectory() ? readdirSync(p).reduce((n, f) => n + size(join(p, f)), 0) : statSync(p).size);
const mb = (n) => `${(n / 1024 / 1024).toFixed(1)} Mo`;
console.log(`serveur regroupé : ${join(out, 'server', 'server.mjs')} (${mb(size(join(out, 'server', 'server.mjs')))}, ${Object.keys(result.metafile.inputs).length} modules)`);
console.log(`ressources : web ${mb(size(join(out, 'web')))}, pack ${mb(size(join(out, 'pack')))}`);
if (!existsSync(join(out, 'pack', 'personas'))) throw new Error('pack incomplet : personas absentes');

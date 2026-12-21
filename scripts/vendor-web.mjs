#!/usr/bin/env node
// Bibliothèques et polices de l'interface web, livrées avec elle (web/vendor/) : le cockpit ne charge rien d'Internet,
// ce qu'exige le serveur embarqué de l'application de bureau (poste hors ligne, réseau local fermé).
//
//   npm run vendor:web            recopie depuis node_modules (versions figées dans package.json, suivies par Dependabot)
//   npm run vendor:web -- --check  vérifie que web/vendor correspond exactement à node_modules (utilisé par les tests)
//
// Écrit web/vendor/manifest.json (paquet, version, licence, fichiers avec leur SHA-256) et les licences dans
// web/vendor/licences/. Polices : woff2 seulement, styles normaux, tous les sous-ensembles (unicode-range : le navigateur
// ne télécharge que ceux dont la page a besoin).

import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const nm = join(root, 'node_modules');
const outDir = join(root, 'web', 'vendor');

export const LIBS = [
  { pkg: 'vue', file: 'dist/vue.global.prod.js' },
  { pkg: 'js-yaml', file: 'dist/js-yaml.min.js' },
  { pkg: 'marked', file: 'lib/marked.umd.js' },
  { pkg: 'dompurify', file: 'dist/purify.min.js' },
  // Chargées au premier besoin par rich.js (diagrammes, formules).
  { pkg: 'mermaid', file: 'dist/mermaid.min.js' },
  { pkg: 'temml', file: 'dist/temml.min.js' },
  // Planète de l'écran de connexion (stt/login-planet.js) : three.js r128, la version du jeu STT.
  { pkg: 'three', file: 'build/three.min.js' },
  // QR code du second facteur (Mon compte), chargé à l'ouverture de la mise en place.
  { pkg: 'qrcode-generator', file: 'dist/qrcode.js' },
];

export const FONTS = [
  { pkg: '@fontsource/inter', weights: [400, 500, 600, 700, 800] },
  { pkg: '@fontsource/jetbrains-mono', weights: [400, 600] },
  { pkg: '@fontsource/ibm-plex-mono', weights: [400, 600] },
  { pkg: '@fontsource/fira-code', weights: [400, 600] },
  { pkg: '@fontsource/atkinson-hyperlegible', weights: [400, 700] },
  { pkg: '@fontsource/source-serif-4', weights: [400, 600] },
];

const sha256 = (buf) => createHash('sha256').update(buf).digest('hex');
const meta = (pkg) => JSON.parse(readFileSync(join(nm, pkg, 'package.json'), 'utf8'));
const licenceName = (m) => (typeof m.license === 'string' ? m.license : m.license?.type ?? 'voir licence').replace(/\s+/g, ' ');

/** Ce que web/vendor doit contenir : chemin relatif -> contenu. */
export function plan() {
  const files = new Map();
  const packages = [];
  const licences = (pkg) => {
    const dir = join(nm, pkg);
    for (const f of readdirSync(dir).filter((f) => /^(licen[cs]e|copying)/i.test(f))) {
      files.set(`licences/${pkg.replace('@', '').replace('/', '-')}${f.replace(/^(licen[cs]e|copying)/i, '')}.txt`, readFileSync(join(dir, f)));
    }
  };
  for (const { pkg, file } of LIBS) {
    const m = meta(pkg);
    const name = file.split('/').pop();
    files.set(name, readFileSync(join(nm, pkg, file)));
    licences(pkg);
    packages.push({ name: pkg, version: m.version, license: licenceName(m), files: [name] });
  }
  let css = '/* Polices de l’interface, livrées avec elle (scripts/vendor-web.mjs). Licence : SIL Open Font License 1.1. */\n';
  for (const { pkg, weights } of FONTS) {
    const m = meta(pkg);
    const used = [];
    for (const w of weights) {
      const src = readFileSync(join(nm, pkg, `${w}.css`), 'utf8');
      css += `\n/* ${pkg} ${w} */\n`;
      css += src.replace(/src:\s*url\(\.\/files\/([^)]+\.woff2)\) format\('woff2'\)(?:,\s*url\([^)]+\.woff\) format\('woff'\))?;/g, (_, f) => {
        files.set(`fonts/${f}`, readFileSync(join(nm, pkg, 'files', f)));
        used.push(`fonts/${f}`);
        return `src: url(fonts/${f}) format('woff2');`;
      });
    }
    if (!used.length) throw new Error(`${pkg} : aucune police woff2 trouvée`);
    licences(pkg);
    packages.push({ name: pkg, version: m.version, license: licenceName(m), files: used });
  }
  if (/url\(\.\/files/.test(css)) throw new Error('fonts.css : une source de police n’a pas été réécrite');
  files.set('fonts.css', Buffer.from(css));
  const manifest = {
    note: 'Généré par scripts/vendor-web.mjs depuis node_modules ; ne pas modifier à la main.',
    packages,
    files: Object.fromEntries([...files].sort(([a], [b]) => a.localeCompare(b)).map(([p, b]) => [p, sha256(b)])),
  };
  files.set('manifest.json', Buffer.from(JSON.stringify(manifest, null, 2) + '\n'));
  return files;
}

function walk(dir, base = dir) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? walk(p, base) : [relative(base, p).split('\\').join('/')];
  });
}

/** Différences entre web/vendor et ce qu'il devrait contenir. */
export function check() {
  const want = plan();
  const have = new Set(walk(outDir));
  const problems = [];
  for (const [p, buf] of want) {
    if (!have.has(p)) problems.push(`manquant : ${p}`);
    else if (sha256(readFileSync(join(outDir, p))) !== sha256(buf)) problems.push(`différent : ${p}`);
    have.delete(p);
  }
  for (const p of have) problems.push(`en trop : ${p}`);
  return problems;
}

function main() {
  if (process.argv.includes('--check')) {
    const problems = check();
    if (problems.length) {
      console.error(`web/vendor n’est pas à jour (npm run vendor:web) :\n  ${problems.slice(0, 20).join('\n  ')}`);
      process.exit(1);
    }
    console.log('web/vendor est à jour.');
    return;
  }
  const files = plan();
  rmSync(outDir, { recursive: true, force: true });
  let bytes = 0;
  for (const [p, buf] of files) {
    mkdirSync(dirname(join(outDir, p)), { recursive: true });
    writeFileSync(join(outDir, p), buf);
    bytes += buf.length;
  }
  console.log(`web/vendor : ${files.size} fichiers, ${(bytes / 1e6).toFixed(1)} Mo`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();

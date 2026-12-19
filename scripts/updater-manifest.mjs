#!/usr/bin/env node
// Publication de l'application (lot D2) : renomme les paquets construits par la CI et écrit le manifeste de mise à jour.
//
//   node scripts/updater-manifest.mjs --dir artefacts --out dist --version 0.2.0 --tag app-v0.2.0 \
//        --repo mcgivrer/stt-cockpit [--base-url https://miroir.exemple.fr/stt] [--notes "…"]
//
// `artefacts/bundle-<cible>/…` : le dossier `bundle/` de `tauri build --target <cible>` pour chaque cible.
// `dist/` reçoit des noms sans espace (`stt-cockpit_<version>_<plateforme>.<ext>`, avec leur `.sig`) et `latest.json`,
// au format du module de mise à jour de Tauri : une entrée `<os>-<arch>-<paquet>` par paquet signé, et `<os>-<arch>`
// pour le paquet par défaut de la plateforme (NSIS, .app, AppImage).

import { copyFileSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/** Cible Rust -> plateforme du manifeste. */
export const PLATFORMS = {
  'x86_64-pc-windows-msvc': 'windows-x86_64',
  'aarch64-pc-windows-msvc': 'windows-aarch64',
  'x86_64-apple-darwin': 'darwin-x86_64',
  'aarch64-apple-darwin': 'darwin-aarch64',
  'x86_64-unknown-linux-gnu': 'linux-x86_64',
  'aarch64-unknown-linux-gnu': 'linux-aarch64',
};

/** Paquet par défaut de chaque système, pour la clé `<os>-<arch>`. */
const DEFAULT_KIND = { windows: 'nsis', darwin: 'app', linux: 'appimage' };

/** Type de paquet et extension retenue, d'après le nom produit par tauri-bundler ; null pour le reste. */
export function kindOf(file) {
  if (file.endsWith('.sig')) return null;
  if (/-setup\.exe$/i.test(file)) return { kind: 'nsis', ext: 'setup.exe' };
  if (/\.msi$/i.test(file)) return { kind: 'msi', ext: 'msi' };
  if (/\.app\.tar\.gz$/i.test(file)) return { kind: 'app', ext: 'app.tar.gz' };
  if (/\.dmg$/i.test(file)) return { kind: 'dmg', ext: 'dmg' };
  if (/\.AppImage$/.test(file)) return { kind: 'appimage', ext: 'AppImage' };
  if (/\.deb$/i.test(file)) return { kind: 'deb', ext: 'deb' };
  if (/\.rpm$/i.test(file)) return { kind: 'rpm', ext: 'rpm' };
  return null;
}

function walk(dir) {
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
}

/** Paquets trouvés dans `artefacts/bundle-<cible>/`. */
export function collect(dir) {
  const found = [];
  for (const sub of readdirSync(dir)) {
    const target = sub.replace(/^bundle-/, '');
    const platform = PLATFORMS[target];
    if (!platform) throw new Error(`${sub} : cible inconnue (attendu bundle-<cible Rust>)`);
    for (const path of walk(join(dir, sub))) {
      const k = kindOf(basename(path));
      if (!k) continue;
      let sig = null;
      try {
        sig = readFileSync(`${path}.sig`, 'utf8').trim();
      } catch {
        // paquet non signé pour la mise à jour (dmg, par exemple) : publié, absent du manifeste
      }
      found.push({ path, platform, ...k, sig });
    }
  }
  return found;
}

export function manifest(found, { version, tag, repo, baseUrl, notes, date = new Date() }) {
  const base = baseUrl ? baseUrl.replace(/\/$/, '') : `https://github.com/${repo}/releases/download/${tag}`;
  const files = [];
  const platforms = {};
  const seen = new Set();
  for (const f of found) {
    const name = `stt-cockpit_${version}_${f.platform}${f.kind === 'nsis' ? '-' : '.'}${f.ext}`;
    if (seen.has(name)) throw new Error(`deux paquets donneraient ${name}`);
    seen.add(name);
    files.push({ from: f.path, name, sig: f.sig });
    if (!f.sig) continue;
    const entry = { signature: f.sig, url: `${base}/${encodeURIComponent(name)}` };
    platforms[`${f.platform}-${f.kind}`] = entry;
    if (DEFAULT_KIND[f.platform.split('-')[0]] === f.kind) platforms[f.platform] = entry;
  }
  if (!Object.keys(platforms).length) throw new Error('aucun paquet signé : TAURI_SIGNING_PRIVATE_KEY manquait-il à la construction ?');
  const json = {
    version,
    notes: notes ?? `STT Cockpit ${version} : https://github.com/${repo}/releases/tag/${tag}`,
    pub_date: date.toISOString().replace(/\.\d{3}Z$/, 'Z'),
    platforms: Object.fromEntries(Object.entries(platforms).sort(([a], [b]) => a.localeCompare(b))),
  };
  return { json, files };
}

function main() {
  const args = process.argv.slice(2);
  const opt = (n) => {
    const i = args.indexOf(n);
    return i >= 0 ? args[i + 1] : undefined;
  };
  const [dir, out, version, tag, repo] = ['--dir', '--out', '--version', '--tag', '--repo'].map(opt);
  if (!dir || !out || !version || !tag || !repo) throw new Error('arguments : --dir --out --version --tag --repo [--base-url] [--notes]');
  if (!/^\d+\.\d+\.\d+(-[0-9A-Za-z.]+)?$/.test(version)) throw new Error(`version invalide : ${version}`);
  const { json, files } = manifest(collect(dir), { version, tag, repo, baseUrl: opt('--base-url'), notes: opt('--notes') });
  mkdirSync(out, { recursive: true });
  for (const f of files) {
    copyFileSync(f.from, join(out, f.name));
    if (f.sig) writeFileSync(join(out, `${f.name}.sig`), `${f.sig}\n`);
  }
  writeFileSync(join(out, 'latest.json'), `${JSON.stringify(json, null, 2)}\n`);
  console.log(`${files.length} paquets, ${Object.keys(json.platforms).length} entrées dans ${join(out, 'latest.json')}`);
  for (const f of files) console.log(`  ${f.name}${f.sig ? ' (signé)' : ''}`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    main();
  } catch (e) {
    console.error(`Manifeste impossible : ${e.message}`);
    process.exit(1);
  }
}

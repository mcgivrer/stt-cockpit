#!/usr/bin/env node
// Prépare l'application de bureau (lot D) : serveur regroupé et ressources, puis le binaire Node embarqué (sidecar).
//
//   npm run desktop:prepare                          Node officiel pour la machine qui construit
//   npm run desktop:prepare -- --target aarch64-apple-darwin
//   npm run desktop:prepare -- --node /usr/bin/node  binaire Node local (hors ligne)
//   npm run desktop:prepare -- --node-version 22.23.5
//
// Node est téléchargé depuis nodejs.org et vérifié par la somme SHA-256 publiée (SHASUMS256.txt). Il est rangé sous
// desktop/src-tauri/binaries/stt-node-<cible>[.exe], le nom que Tauri attend pour `bundle.externalBin`.

import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const tauri = join(root, 'desktop', 'src-tauri');

/** Cible Rust -> archive Node officielle. */
export const NODE_DIST = {
  'x86_64-pc-windows-msvc': { dist: 'win-x64', ext: 'zip' },
  'aarch64-pc-windows-msvc': { dist: 'win-arm64', ext: 'zip' },
  'x86_64-apple-darwin': { dist: 'darwin-x64', ext: 'tar.gz' },
  'aarch64-apple-darwin': { dist: 'darwin-arm64', ext: 'tar.gz' },
  'x86_64-unknown-linux-gnu': { dist: 'linux-x64', ext: 'tar.xz' },
  'aarch64-unknown-linux-gnu': { dist: 'linux-arm64', ext: 'tar.xz' },
};

export function hostTarget() {
  try {
    const host = execFileSync('rustc', ['-vV'], { encoding: 'utf8' }).match(/^host: (.+)$/m);
    if (host) return host[1].trim();
  } catch {
    // rustc absent : on déduit la cible de Node lui-même
  }
  const arch = { x64: 'x86_64', arm64: 'aarch64' }[process.arch];
  const os = { win32: 'pc-windows-msvc', darwin: 'apple-darwin', linux: 'unknown-linux-gnu' }[process.platform];
  if (!arch || !os) throw new Error(`plateforme non prise en charge : ${process.platform}/${process.arch}`);
  return `${arch}-${os}`;
}

/** Ligne de SHASUMS256.txt pour un fichier : « <sha256>  <nom> ». */
export function checksumFor(shasums, file) {
  const line = shasums.split('\n').find((l) => l.trim().endsWith(`  ${file}`));
  if (!line) throw new Error(`${file} absent de SHASUMS256.txt`);
  return line.trim().split(/\s+/)[0];
}

async function download(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url} : HTTP ${res.status}`);
  return Buffer.from(await res.arrayBuffer());
}

function find(dir, name) {
  for (const f of readdirSync(dir)) {
    const p = join(dir, f);
    if (statSync(p).isDirectory()) {
      const hit = find(p, name);
      if (hit) return hit;
    } else if (f === name) {
      return p;
    }
  }
  return null;
}

async function main() {
  const args = process.argv.slice(2);
  const opt = (name) => {
    const i = args.indexOf(name);
    return i >= 0 ? args[i + 1] : undefined;
  };
  const target = opt('--target') ?? hostTarget();
  const version = opt('--node-version') ?? process.versions.node;
  const [major, minor] = version.split('.').map(Number);
  if (major < 22 || (major === 22 && minor < 18)) throw new Error(`Node ${version} : 22.18 ou plus est nécessaire (TypeScript natif, node:sqlite)`);
  const exe = target.includes('windows') ? '.exe' : '';
  const dest = join(tauri, 'binaries', `stt-node-${target}${exe}`);

  execFileSync(process.execPath, [join(root, 'scripts', 'bundle-server.mjs')], { stdio: 'inherit' });

  mkdirSync(dirname(dest), { recursive: true });
  const local = opt('--node');
  if (local) {
    copyFileSync(local, dest);
    console.log(`Node local copié : ${local} -> ${dest}`);
  } else {
    const dist = NODE_DIST[target];
    if (!dist) throw new Error(`cible ${target} : pas de Node officiel connu, utilisez --node <chemin>`);
    const file = `node-v${version}-${dist.dist}.${dist.ext}`;
    const base = `https://nodejs.org/dist/v${version}`;
    const expected = checksumFor((await download(`${base}/SHASUMS256.txt`)).toString('utf8'), file);
    const archive = await download(`${base}/${file}`);
    const got = createHash('sha256').update(archive).digest('hex');
    if (got !== expected) throw new Error(`${file} : somme SHA-256 inattendue (${got}, attendu ${expected})`);
    const work = mkdtempSync(join(tmpdir(), 'stt-node-'));
    try {
      writeFileSync(join(work, file), archive);
      execFileSync('tar', ['-xf', join(work, file), '-C', work]);
      const bin = find(work, `node${exe}`);
      if (!bin) throw new Error(`node${exe} introuvable dans ${file}`);
      copyFileSync(bin, dest);
    } finally {
      rmSync(work, { recursive: true, force: true });
    }
    console.log(`Node ${version} (${dist.dist}, SHA-256 vérifiée) -> ${dest}`);
  }
  if (!exe) chmodSync(dest, 0o755);
  // Licence de Node, livrée avec l'application.
  const lic = join(tauri, 'resources', 'NODE-LICENSE.txt');
  if (!existsSync(lic)) writeFileSync(lic, 'Node.js est distribué sous licence MIT : https://github.com/nodejs/node/blob/main/LICENSE\n');
  console.log(`Prêt : cargo tauri build (dans desktop/src-tauri), cible ${target}.`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((e) => {
    console.error(`Préparation impossible : ${e.message}`);
    process.exit(1);
  });
}

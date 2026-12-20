#!/usr/bin/env node
// Tout recompiler en une commande : le runner, puis l'application de bureau (serveur regroupé, Node embarqué, paquet du
// système). Le serveur n'a pas d'étape de compilation : Node exécute son TypeScript directement.
//
//   npm run build:all                    runner et application
//   npm run build:all -- --runner        runner seulement
//   npm run build:all -- --desktop       application seulement
//   npm run build:all -- --install       et remplace le stt-runner du PATH par celui qui vient d'être compilé
//
// Paquet de l'application selon le système : .deb sous Linux (WSL compris), .app sous macOS, installeur NSIS sous Windows ;
// sans les artefacts de mise à jour signés, que seule la CI produit (desktop/src-tauri/tauri.local.json).

import { spawnSync } from 'node:child_process';
import { chmodSync, copyFileSync, existsSync, mkdirSync, readdirSync, renameSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { delimiter, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const args = new Set(process.argv.slice(2));
const known = ['--runner', '--desktop', '--install'];
for (const a of args) if (!known.includes(a)) fail(`option inconnue : ${a} (${known.join(', ')})`);
const onlyRunner = args.has('--runner') && !args.has('--desktop');
const onlyDesktop = args.has('--desktop') && !args.has('--runner');
const win = process.platform === 'win32';
const exe = win ? '.exe' : '';
const BUNDLES = { linux: 'deb', darwin: 'app', win32: 'nsis' };
const done = [];

function fail(msg) {
  console.error(`\nArrêt : ${msg}`);
  process.exit(1);
}

function step(title) {
  console.log(`\n\x1b[1;36m==> ${title}\x1b[0m`);
}

/** Lance une commande dans le dépôt, sortie affichée ; `true` si elle réussit. */
function run(cmd, cmdArgs, opts = {}) {
  const r = spawnSync(cmd, cmdArgs, { cwd: root, stdio: 'inherit', shell: win, ...opts });
  if (r.error) fail(`${cmd} introuvable (${r.error.message})`);
  return r.status === 0;
}

const t0 = Date.now();
const [maj, min] = process.versions.node.split('.').map(Number);
if (maj < 22 || (maj === 22 && min < 18)) fail(`Node ${process.versions.node} : il faut 22.18 ou plus (nvm use).`);

if (!onlyDesktop) {
  step('Runner (cargo build --release -p stt-runner)');
  if (!run('cargo', ['build', '--release', '-p', 'stt-runner'])) fail('compilation du runner');
  const bin = join(root, 'target', 'release', `stt-runner${exe}`);
  done.push(`runner : ${bin}`);
  if (args.has('--install')) done.push(install(bin));
}

if (!onlyRunner) {
  step('Serveur regroupé et Node embarqué (desktop:prepare)');
  if (!run('npm', ['run', 'desktop:prepare'])) {
    console.log('    téléchargement du Node officiel impossible : copie du Node qui lance ce script');
    if (!run('npm', ['run', 'desktop:prepare', '--', '--node', process.execPath])) fail('préparation de l’application');
  }
  const bundle = BUNDLES[process.platform];
  step(`Application de bureau (tauri build, paquet ${bundle ?? 'par défaut'})`);
  const tauriArgs = ['tauri', 'build', '--config', join('desktop', 'src-tauri', 'tauri.local.json'), ...(bundle ? ['--bundles', bundle] : [])];
  if (!run('npx', tauriArgs)) fail('construction de l’application (prérequis : bash scripts/setup-desktop-linux.sh sous Linux et WSL)');
  const out = join(root, 'desktop', 'src-tauri', 'target', 'release', 'bundle');
  done.push(`application : ${newest(out) ?? out}`);
}

step(`Terminé en ${Math.round((Date.now() - t0) / 1000)} s`);
for (const d of done) console.log(`    ${d}`);

/** Le paquet le plus récent sous bundle/ (un niveau de dossier par type de paquet). */
function newest(dir) {
  if (!existsSync(dir)) return null;
  const files = readdirSync(dir).flatMap((k) => {
    const sub = join(dir, k);
    return statSync(sub).isDirectory() ? readdirSync(sub).map((f) => join(sub, f)) : [];
  });
  return files.sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs)[0] ?? null;
}

/**
 * Remplace le stt-runner du PATH (sinon ~/.cargo/bin, puis ~/.local/bin) par le binaire compilé : copie à côté, puis
 * renommage, ce qui marche même si l'ancien tourne encore (il continue jusqu'à sa relance).
 */
function install(bin) {
  const name = `stt-runner${exe}`;
  const inPath = (process.env.PATH ?? '').split(delimiter).map((d) => join(d, name)).find((p) => existsSync(p) && resolve(p) !== resolve(bin));
  const dest = inPath ?? [join(homedir(), '.cargo', 'bin', name), join(homedir(), '.local', 'bin', name)].find((p) => existsSync(dirname(p))) ?? join(homedir(), '.local', 'bin', name);
  mkdirSync(dirname(dest), { recursive: true });
  const tmp = `${dest}.nouveau`;
  copyFileSync(bin, tmp);
  if (!win) chmodSync(tmp, 0o755);
  try {
    renameSync(tmp, dest);
  } catch (e) {
    fail(`remplacement de ${dest} impossible (${e.message}) ; arrête le runner, puis relance avec --install`);
  }
  return `installé : ${dest}${inPath ? '' : ' (ajoute ce dossier à ton PATH s’il n’y est pas)'} ; relance le runner pour prendre la nouvelle version`;
}

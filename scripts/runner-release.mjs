#!/usr/bin/env node
// Publication du runner (lot S5, RG_23_02, RG_23_08) : clé de signature, manifeste signé, vérification.
//
//   node scripts/runner-release.mjs keygen [--out ~/.config/stt-release/runner-release.key]
//       Crée une paire ed25519. La clé privée (PEM) va dans un fichier hors du dépôt, puis dans le secret
//       RUNNER_SIGNING_KEY de la CI ; la clé publique s'ajoute à pack/config/runner-release-keys.txt.
//
//   RUNNER_SIGNING_KEY="$(cat …)" node scripts/runner-release.mjs manifest --dir bin --out dist --version 0.5.0 \
//       [--base https://github.com/mcgivrer/stt-cockpit/releases/download]
//       `bin/` contient un binaire par cible : stt-runner-<version>-<cible>[.exe]. Écrit dans `dist/` les binaires,
//       manifest.json (version, protocole, et par cible l'adresse, la taille et le SHA-256) et manifest.json.sig
//       (signature ed25519 du manifeste, octet pour octet, en base64).
//
//   node scripts/runner-release.mjs verify --dir dist [--keys pack/config/runner-release-keys.txt]
//       Vérifie la signature avec les clés publiques du dépôt, comme le feront le cockpit et le runner.

import { createHash, createPrivateKey, createPublicKey, generateKeyPairSync, sign, verify } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..');

/** RG_23_01 : les six cibles d'une release. */
export const TARGETS = [
  'x86_64-unknown-linux-musl',
  'aarch64-unknown-linux-musl',
  'x86_64-apple-darwin',
  'aarch64-apple-darwin',
  'x86_64-pc-windows-msvc',
  'aarch64-pc-windows-msvc',
];

const SPKI_ED25519 = Buffer.from('302a300506032b6570032100', 'hex');

export const fileName = (version, target) => `stt-runner-${version}-${target}${target.includes('windows') ? '.exe' : ''}`;

/** Protocole parlé par le runner de ce dépôt (runner/src/protocol.rs). */
export function protocolVersion() {
  const m = /pub const PROTOCOL_VERSION: u32 = (\d+);/.exec(readFileSync(join(REPO, 'runner/src/protocol.rs'), 'utf8'));
  if (!m) throw new Error('PROTOCOL_VERSION introuvable dans runner/src/protocol.rs');
  return Number(m[1]);
}

/** Clé publique brute (32 octets, base64) d'une clé ed25519. */
export const rawPublic = (key) => (key.type === 'public' ? key : createPublicKey(key)).export({ format: 'der', type: 'spki' }).subarray(12).toString('base64');

export function keysFrom(text) {
  return text
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith('#'))
    .map((l) => Buffer.from(l, 'base64'))
    .filter((b) => b.length === 32);
}

export function verifyManifest(manifest, signatureB64, keys) {
  const sig = Buffer.from(signatureB64.trim(), 'base64');
  return keys.some((k) => verify(null, Buffer.from(manifest), createPublicKey({ key: Buffer.concat([SPKI_ED25519, k]), format: 'der', type: 'spki' }), sig));
}

/** Manifeste d'une release, tel qu'il sera signé : une cible par binaire trouvé dans `dir`. */
export function buildManifest({ dir, version, base, protocol, publishedAt = new Date().toISOString() }) {
  const targets = {};
  const missing = [];
  for (const t of TARGETS) {
    const f = join(dir, fileName(version, t));
    if (!existsSync(f)) {
      missing.push(t);
      continue;
    }
    const bytes = readFileSync(f);
    targets[t] = { url: `${base.replace(/\/+$/, '')}/runner-v${version}/${fileName(version, t)}`, sha256: createHash('sha256').update(bytes).digest('hex'), size: bytes.length };
  }
  return { manifest: JSON.stringify({ format: 1, version, protocol, published_at: publishedAt, targets }, null, 2) + '\n', missing };
}

function args(argv) {
  const out = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) out[a.slice(2)] = argv[i + 1]?.startsWith('--') || argv[i + 1] === undefined ? true : argv[++i];
    else out._.push(a);
  }
  return out;
}

function main() {
  const a = args(process.argv.slice(2));
  const cmd = a._[0];
  if (cmd === 'keygen') {
    const out = resolve(String(a.out ?? join(homedir(), '.config', 'stt-release', 'runner-release.key')));
    // La clé privée ne va jamais dans le dépôt.
    if (!relative(REPO, out).startsWith('..')) throw new Error(`refusé : ${out} est dans le dépôt. Choisis un fichier hors du dépôt (--out).`);
    if (existsSync(out)) throw new Error(`${out} existe déjà : rien n'est écrasé.`);
    const { privateKey, publicKey } = generateKeyPairSync('ed25519');
    mkdirSync(dirname(out), { recursive: true, mode: 0o700 });
    writeFileSync(out, privateKey.export({ format: 'pem', type: 'pkcs8' }), { mode: 0o600 });
    console.log(`Clé privée écrite dans ${out} (0600). Copie son contenu dans le secret RUNNER_SIGNING_KEY du dépôt GitHub, puis garde-la hors ligne.`);
    console.log('Clé publique, à ajouter dans pack/config/runner-release-keys.txt (la courante d’abord) :');
    console.log(rawPublic(publicKey));
    return;
  }
  if (cmd === 'manifest') {
    const version = String(a.version ?? '');
    if (!/^\d+\.\d+\.\d+(-rc\.\d+)?$/.test(version)) throw new Error('--version au format 1.2.3 ou 1.2.3-rc.4');
    const dir = resolve(String(a.dir ?? 'bin'));
    const outDir = resolve(String(a.out ?? 'dist'));
    const base = String(a.base ?? `https://github.com/${process.env.GITHUB_REPOSITORY ?? 'mcgivrer/stt-cockpit'}/releases/download`);
    const pem = process.env.RUNNER_SIGNING_KEY;
    if (!pem) throw new Error('variable RUNNER_SIGNING_KEY absente (clé privée PEM, voir docs/runner-releases.md)');
    const { manifest, missing } = buildManifest({ dir, version, base, protocol: protocolVersion() });
    if (missing.length) throw new Error(`binaire manquant pour : ${missing.join(', ')} (attendu : ${fileName(version, missing[0])} dans ${dir})`);
    mkdirSync(outDir, { recursive: true });
    for (const t of TARGETS) copyFileSync(join(dir, fileName(version, t)), join(outDir, fileName(version, t)));
    const key = createPrivateKey(pem);
    writeFileSync(join(outDir, 'manifest.json'), manifest);
    writeFileSync(join(outDir, 'manifest.json.sig'), sign(null, Buffer.from(manifest), key).toString('base64') + '\n');
    console.log(`manifest.json signé (${TARGETS.length} cibles, protocole ${protocolVersion()}, clé publique ${rawPublic(key)}) dans ${outDir}`);
    return;
  }
  if (cmd === 'verify') {
    const dir = resolve(String(a.dir ?? 'dist'));
    const keys = keysFrom(readFileSync(resolve(String(a.keys ?? join(REPO, 'pack/config/runner-release-keys.txt'))), 'utf8'));
    if (!keys.length) throw new Error('aucune clé publique dans pack/config/runner-release-keys.txt : le cockpit et les runners refuseraient la release');
    const manifest = readFileSync(join(dir, 'manifest.json'), 'utf8');
    if (!verifyManifest(manifest, readFileSync(join(dir, 'manifest.json.sig'), 'utf8'), keys)) {
      throw new Error('signature invalide avec les clés du dépôt : le secret RUNNER_SIGNING_KEY ne correspond à aucune clé de pack/config/runner-release-keys.txt');
    }
    const m = JSON.parse(manifest);
    for (const [t, f] of Object.entries(m.targets)) {
      const file = join(dir, f.url.split('/').pop());
      if (existsSync(file)) {
        const sum = createHash('sha256').update(readFileSync(file)).digest('hex');
        if (sum !== f.sha256 || statSync(file).size !== f.size) throw new Error(`${t} : binaire différent du manifeste`);
      }
    }
    console.log(`manifest.json de ${m.version} : signature valide, ${Object.keys(m.targets).length} cibles.`);
    return;
  }
  console.error('Usage : node scripts/runner-release.mjs keygen | manifest | verify (voir l’en-tête du script)');
  process.exit(2);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    main();
  } catch (e) {
    console.error(`Erreur : ${e.message}`);
    process.exit(1);
  }
}

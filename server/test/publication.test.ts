// Lot D2 : paquets renommés et manifeste latest.json au format du module de mise à jour de Tauri.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const script = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', 'scripts', 'updater-manifest.mjs');

function put(root: string, rel: string, sig?: string) {
  const p = join(root, rel);
  mkdirSync(dirname(p), { recursive: true });
  writeFileSync(p, `contenu de ${rel}`);
  if (sig) writeFileSync(`${p}.sig`, `${sig}\n`);
}

describe('publication de l’application', () => {
  it('renomme les paquets et écrit un manifeste par plateforme et par paquet', () => {
    const dir = mkdtempSync(join(tmpdir(), 'stt-publication-'));
    try {
      const a = join(dir, 'artefacts');
      put(a, 'bundle-x86_64-pc-windows-msvc/nsis/STT Cockpit_0.2.0_x64-setup.exe', 'SIG-WIN');
      put(a, 'bundle-aarch64-apple-darwin/macos/STT Cockpit.app.tar.gz', 'SIG-MAC');
      put(a, 'bundle-aarch64-apple-darwin/dmg/STT Cockpit_0.2.0_aarch64.dmg');
      put(a, 'bundle-x86_64-unknown-linux-gnu/appimage/STT Cockpit_0.2.0_amd64.AppImage', 'SIG-APPIMAGE');
      put(a, 'bundle-x86_64-unknown-linux-gnu/deb/STT Cockpit_0.2.0_amd64.deb', 'SIG-DEB');
      put(a, 'bundle-x86_64-unknown-linux-gnu/appimage/build_appimage.sh');
      const out = join(dir, 'dist');
      const r = spawnSync(process.execPath, [script, '--dir', a, '--out', out, '--version', '0.2.0', '--tag', 'app-v0.2.0', '--repo', 'mcgivrer/stt-cockpit'], { encoding: 'utf8' });
      assert.equal(r.status, 0, r.stderr);

      assert.deepEqual(readdirSync(out).sort(), [
        'latest.json',
        'stt-cockpit_0.2.0_darwin-aarch64.app.tar.gz',
        'stt-cockpit_0.2.0_darwin-aarch64.app.tar.gz.sig',
        'stt-cockpit_0.2.0_darwin-aarch64.dmg',
        'stt-cockpit_0.2.0_linux-x86_64.AppImage',
        'stt-cockpit_0.2.0_linux-x86_64.AppImage.sig',
        'stt-cockpit_0.2.0_linux-x86_64.deb',
        'stt-cockpit_0.2.0_linux-x86_64.deb.sig',
        'stt-cockpit_0.2.0_windows-x86_64-setup.exe',
        'stt-cockpit_0.2.0_windows-x86_64-setup.exe.sig',
      ]);
      const m = JSON.parse(readFileSync(join(out, 'latest.json'), 'utf8'));
      assert.equal(m.version, '0.2.0');
      assert.match(m.pub_date, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/);
      const base = 'https://github.com/mcgivrer/stt-cockpit/releases/download/app-v0.2.0/';
      assert.deepEqual(Object.keys(m.platforms), [
        'darwin-aarch64',
        'darwin-aarch64-app',
        'linux-x86_64',
        'linux-x86_64-appimage',
        'linux-x86_64-deb',
        'windows-x86_64',
        'windows-x86_64-nsis',
      ]);
      assert.deepEqual(m.platforms['windows-x86_64'], { signature: 'SIG-WIN', url: `${base}stt-cockpit_0.2.0_windows-x86_64-setup.exe` });
      assert.deepEqual(m.platforms['linux-x86_64'], m.platforms['linux-x86_64-appimage'], 'AppImage par défaut sous Linux');
      assert.equal(m.platforms['linux-x86_64-deb'].signature, 'SIG-DEB');
      assert.equal(m.platforms['darwin-aarch64'].url, `${base}stt-cockpit_0.2.0_darwin-aarch64.app.tar.gz`);
      assert.equal(readFileSync(join(out, 'stt-cockpit_0.2.0_linux-x86_64.deb'), 'utf8'), 'contenu de bundle-x86_64-unknown-linux-gnu/deb/STT Cockpit_0.2.0_amd64.deb');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('refuse une publication sans paquet signé', () => {
    const dir = mkdtempSync(join(tmpdir(), 'stt-publication-'));
    try {
      put(join(dir, 'a'), 'bundle-aarch64-apple-darwin/dmg/STT Cockpit_0.2.0_aarch64.dmg');
      const r = spawnSync(process.execPath, [script, '--dir', join(dir, 'a'), '--out', join(dir, 'd'), '--version', '0.2.0', '--tag', 'app-v0.2.0', '--repo', 'x/y'], { encoding: 'utf8' });
      assert.equal(r.status, 1);
      assert.match(r.stderr, /aucun paquet signé/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('accepte un miroir et refuse une version invalide', () => {
    const dir = mkdtempSync(join(tmpdir(), 'stt-publication-'));
    try {
      put(join(dir, 'a'), 'bundle-x86_64-unknown-linux-gnu/appimage/STT Cockpit_1.0.0-rc.1_amd64.AppImage', 'S');
      const ok = spawnSync(process.execPath, [script, '--dir', join(dir, 'a'), '--out', join(dir, 'd'), '--version', '1.0.0-rc.1', '--tag', 'app-v1.0.0-rc.1', '--repo', 'x/y', '--base-url', 'http://127.0.0.1:8765/'], { encoding: 'utf8' });
      assert.equal(ok.status, 0, ok.stderr);
      const m = JSON.parse(readFileSync(join(dir, 'd', 'latest.json'), 'utf8'));
      assert.equal(m.platforms['linux-x86_64'].url, 'http://127.0.0.1:8765/stt-cockpit_1.0.0-rc.1_linux-x86_64.AppImage');
      const bad = spawnSync(process.execPath, [script, '--dir', join(dir, 'a'), '--out', join(dir, 'd'), '--version', 'v1', '--tag', 't', '--repo', 'x/y'], { encoding: 'utf8' });
      assert.equal(bad.status, 1);
      assert.match(bad.stderr, /version invalide/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

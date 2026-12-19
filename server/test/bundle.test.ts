// Lot D : le serveur regroupé (scripts/bundle-server.mjs) démarre comme dans l'application de bureau, avec ses
// ressources (interface, pack) et l'écoute réseau local en HTTPS. Ignoré sans esbuild ou sans openssl.
import assert from 'node:assert/strict';
import { type ChildProcess, execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { request } from 'node:https';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { client, PWD, sleep } from './helpers.ts';

const root = fileURLToPath(new URL('../../', import.meta.url));
const ready = existsSync(join(root, 'node_modules', 'esbuild')) && (() => {
  try {
    execFileSync('openssl', ['version'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
})();

const freePort = () =>
  new Promise<number>((resolve) => {
    const s = createServer().listen(0, '127.0.0.1', () => {
      const p = (s.address() as { port: number }).port;
      s.close(() => resolve(p));
    });
  });

let dir = '';
let child: ChildProcess | null = null;
let log = '';
let port = 0;
let lanPort = 0;

describe('lot D : serveur regroupé pour l’application de bureau', { skip: !ready }, () => {
  before(async () => {
    dir = mkdtempSync(join(tmpdir(), 'stt-bundle-'));
    execFileSync(process.execPath, [join(root, 'scripts', 'bundle-server.mjs'), join(dir, 'res')], { stdio: 'ignore' });
    execFileSync('openssl', ['req', '-x509', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:prime256v1', '-nodes', '-days', '30', '-subj', '/CN=stt-cockpit',
      '-keyout', join(dir, 'key.pem'), '-out', join(dir, 'cert.pem')], { stdio: 'ignore' });
    [port, lanPort] = [await freePort(), await freePort()];
    // Même environnement que celui que l'application donne au serveur embarqué ; aucun accès au dépôt.
    child = spawn(process.execPath, [join(dir, 'res', 'server', 'server.mjs')], {
      cwd: dir,
      env: {
        PATH: process.env.PATH,
        STT_HOST: '127.0.0.1',
        STT_PORT: String(port),
        STT_DATA_DIR: join(dir, 'donnees'),
        STT_WEB_DIR: join(dir, 'res', 'web'),
        STT_PACK_DIR: join(dir, 'res', 'pack'),
        STT_LAN_PORT: String(lanPort),
        STT_LAN_HOST: '127.0.0.1',
        STT_TLS_CERT: join(dir, 'cert.pem'),
        STT_TLS_KEY: join(dir, 'key.pem'),
        STT_STOP_ON_STDIN_CLOSE: '1',
      },
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    child.stdout!.on('data', (d) => (log += d));
    child.stderr!.on('data', (d) => (log += d));
    for (let i = 0; i < 100 && !/Empreinte du certificat/.test(log); i++) await sleep(100);
  });
  after(async () => {
    if (child && child.exitCode === null) {
      const exited = new Promise((r) => child!.once('exit', r));
      child.kill('SIGTERM');
      await exited;
    }
    rmSync(dir, { recursive: true, force: true });
  });

  it('démarre, sert l’interface et lit le pack embarqué', async () => {
    assert.match(log, /Réseau local \(HTTPS\) : https:\/\/127\.0\.0\.1:\d+/, log);
    assert.match(log, /Empreinte du certificat : sha256:[0-9a-f]{64}/);
    const api = client(`http://127.0.0.1:${port}`);
    assert.equal((await api('/api/v1/info')).json.name, 'stt-cockpit');
    const page = await fetch(`http://127.0.0.1:${port}/`);
    assert.equal(page.status, 200);
    assert.match(await page.text(), /<html/i);
    await api('/api/v1/setup', { body: { email: 'admin@exemple.fr', name: 'Admin', password: PWD } });
    const token = (await api('/api/v1/auth/login', { body: { email: 'admin@exemple.fr', password: PWD } })).json.token;
    const personas = (await api('/api/v1/personas', { token })).json.personas;
    assert.ok(personas.length >= 8, `${personas.length} personas`);
    assert.ok(existsSync(join(dir, 'donnees', 'cockpit.db')) || existsSync(join(dir, 'donnees')), 'données dans le dossier donné');
  });

  it('répond en HTTPS sur le réseau local', async () => {
    const body = await new Promise<string>((resolve, reject) => {
      request(`https://127.0.0.1:${lanPort}/api/v1/info`, { rejectUnauthorized: false }, (res) => {
        let d = '';
        res.on('data', (c) => (d += c));
        res.on('end', () => resolve(d));
      })
        .on('error', reject)
        .end();
    });
    assert.equal(JSON.parse(body).lan.port, lanPort);
  });

  it('s’arrête proprement quand l’application ferme son entrée standard', async () => {
    const exited = new Promise<number | null>((r) => child!.once('exit', (code) => r(code)));
    child!.stdin!.end();
    const code = await Promise.race([exited, sleep(5000).then(() => 'délai' as const)]);
    assert.equal(code, 0, `arrêt attendu, obtenu ${code}\n${log}`);
  });
});

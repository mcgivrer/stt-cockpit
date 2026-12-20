// Lot D, de bout en bout : le vrai runner Rust s'enrôle par l'écoute HTTPS du réseau local avec un certificat auto-signé,
// épinglé par le code d'enrôlement. Un code dont l'empreinte ne correspond pas est refusé dès la poignée de main TLS.
// Prérequis : `cargo build -p stt-runner` et openssl. Le test est ignoré sinon.
import assert from 'node:assert/strict';
import { type ChildProcess, execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { type App, buildApp } from '../src/app.ts';
import { client, PWD, sleep } from './helpers.ts';

const bin = new URL('../../target/debug/stt-runner', import.meta.url).pathname;
const hasOpenssl = (() => {
  try {
    execFileSync('openssl', ['version'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
})();

let app: App;
let api: ReturnType<typeof client>;
let admin = '';
let dir = '';
const children: ChildProcess[] = [];

function runner(name: string, server: string, code: string): { child: ChildProcess; log: () => string; cfg: string } {
  const cfg = join(dir, `${name}.toml`);
  let out = '';
  const child = spawn(bin, ['--config', cfg, '--server', server, '--join-token', code, '--name', name, '--mock'], { cwd: dir, env: { ...process.env, RUST_LOG: 'info', HOME: dir, USERPROFILE: dir } });
  child.stdout!.on('data', (d) => (out += d));
  child.stderr!.on('data', (d) => (out += d));
  children.push(child);
  return { child, log: () => out, cfg };
}

const until = async <T>(fn: () => Promise<T | null | false | undefined>, ms = 10_000): Promise<T> => {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > end) throw new Error('délai dépassé');
    await sleep(100);
  }
};

describe('lot D : runner Rust en TLS épinglé', { skip: !existsSync(bin) || !hasOpenssl }, () => {
  before(async () => {
    dir = mkdtempSync(join(tmpdir(), 'stt-runner-tls-'));
    execFileSync('openssl', ['req', '-x509', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:prime256v1', '-nodes', '-days', '30', '-subj', '/CN=stt-cockpit',
      '-keyout', join(dir, 'key.pem'), '-out', join(dir, 'cert.pem')], { stdio: 'ignore' });
    app = await buildApp({ dataDir: ':memory:', webDir: null, port: 0, host: '127.0.0.1', lanPort: 0, lanHost: '127.0.0.1', tlsCert: join(dir, 'cert.pem'), tlsKey: join(dir, 'key.pem') });
    await app.fastify.listen({ host: '127.0.0.1', port: 0 });
    await app.listenLan();
    api = client(`http://127.0.0.1:${(app.fastify.server.address() as { port: number }).port}`);
    await api('/api/v1/setup', { body: { email: 'admin@exemple.fr', name: 'Admin', password: PWD } });
    admin = (await api('/api/v1/auth/login', { body: { email: 'admin@exemple.fr', password: PWD } })).json.token;
  });
  after(async () => {
    for (const c of children) {
      if (c.exitCode === null) {
        const exited = new Promise((r) => c.once('exit', r));
        c.kill('SIGTERM');
        await exited;
      }
    }
    await app.close();
    rmSync(dir, { recursive: true, force: true });
  });

  it('le runner s’enrôle avec le code stt1 et garde l’empreinte dans sa configuration', async () => {
    const e = (await api('/api/v1/machines/enrollments', { token: admin, body: {} })).json;
    const r = runner('poste-tls', app.lan!.urls[0], e.code);
    const m = await until(async () => (await api('/api/v1/machines', { token: admin })).json.machines.find((x: any) => x.name === 'poste-tls' && x.online));
    assert.ok(m, r.log());
    const cfg = readFileSync(r.cfg, 'utf8');
    assert.match(cfg, new RegExp(`server_fingerprint = "sha256:${app.lan!.fingerprint}"`));
    assert.match(cfg, /machine_token = "sttm_/);
    assert.doesNotMatch(cfg, /join_token = /, 'le jeton d’enrôlement est effacé une fois utilisé');
  });

  it('une empreinte qui ne correspond pas : refus à la poignée de main, aucune machine enrôlée', async () => {
    const e = (await api('/api/v1/machines/enrollments', { token: admin, body: {} })).json;
    const wrong = `stt1.${e.token}.${Buffer.alloc(32, 7).toString('base64url')}`;
    const r = runner('poste-usurpe', app.lan!.urls[0], wrong);
    await until(async () => /certificat du serveur inattendu/.test(r.log()), 10_000).catch(() => assert.fail(r.log()));
    const names = (await api('/api/v1/machines', { token: admin })).json.machines.map((x: any) => x.name);
    assert.deepEqual(names, ['poste-tls']);
  });
});

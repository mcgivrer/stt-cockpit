// Lot D : écoute réseau local en HTTPS, empreinte du certificat, code d'enrôlement épinglé.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { request } from 'node:https';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { TLSSocket } from 'node:tls';
import { after, before, describe, it } from 'node:test';
import WebSocket from 'ws';
import { type App, buildApp } from '../src/app.ts';
import { enrollmentCode, fingerprintOf } from '../src/lan.ts';
import { client, PWD } from './helpers.ts';

let app: App;
let dir = '';
let api: ReturnType<typeof client>;
let admin = '';

/** GET HTTPS sans vérification d'autorité : on compare l'empreinte présentée, comme le runner. */
function get(url: string): Promise<{ status: number; body: any; fingerprint: string }> {
  return new Promise((resolve, reject) => {
    const req = request(url, { rejectUnauthorized: false }, (res) => {
      const fp = (res.socket as TLSSocket).getPeerCertificate().fingerprint256.replace(/:/g, '').toLowerCase();
      let data = '';
      res.on('data', (c) => (data += c));
      res.on('end', () => resolve({ status: res.statusCode!, body: JSON.parse(data || 'null'), fingerprint: fp }));
    });
    req.on('error', reject);
    req.end();
  });
}

describe('lot D : écoute réseau local en HTTPS', () => {
  before(async () => {
    dir = mkdtempSync(join(tmpdir(), 'stt-lan-'));
    execFileSync('openssl', ['req', '-x509', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:prime256v1', '-nodes', '-days', '30', '-subj', '/CN=stt-cockpit',
      '-keyout', join(dir, 'key.pem'), '-out', join(dir, 'cert.pem')], { stdio: 'ignore' });
    app = await buildApp({ dataDir: ':memory:', webDir: null, port: 0, host: '127.0.0.1', lanPort: 0, lanHost: '127.0.0.1', tlsCert: join(dir, 'cert.pem'), tlsKey: join(dir, 'key.pem') });
    await app.fastify.listen({ host: '127.0.0.1', port: 0 });
    api = client(`http://127.0.0.1:${(app.fastify.server.address() as { port: number }).port}`);
    await api('/api/v1/setup', { body: { email: 'admin@exemple.fr', name: 'Admin', password: PWD } });
    admin = (await api('/api/v1/auth/login', { body: { email: 'admin@exemple.fr', password: PWD } })).json.token;
  });
  after(async () => {
    await app.close();
    rmSync(dir, { recursive: true, force: true });
  });

  it('même vecteur que crates/stt-net : le code d’enrôlement porte l’empreinte en base64url', () => {
    assert.equal(enrollmentCode('stte_vecteur', '0f'.repeat(32)), 'stt1.stte_vecteur.Dw8PDw8PDw8PDw8PDw8PDw8PDw8PDw8PDw8PDw8PDw8');
    assert.equal(enrollmentCode('sttj_abc', null), 'sttj_abc');
  });

  it('les mêmes routes répondent en HTTPS sur le réseau local, avec le certificat annoncé', async () => {
    assert.equal(app.lan, null);
    const lan = await app.listenLan();
    const expected = fingerprintOf(readFileSync(join(dir, 'cert.pem')));
    assert.equal(lan.fingerprint, expected);
    assert.deepEqual(lan.urls, [`https://127.0.0.1:${lan.port}`]);
    const r = await get(`https://127.0.0.1:${lan.port}/api/v1/info`);
    assert.equal(r.status, 200);
    assert.equal(r.fingerprint, expected, 'le certificat présenté est celui dont on annonce l’empreinte');
    assert.deepEqual(r.body.lan, { port: lan.port, urls: lan.urls, fingerprint: `sha256:${expected}` });
    // L'écoute principale (fenêtre de l'application) annonce la même chose.
    assert.equal((await api('/api/v1/info')).json.lan.fingerprint, `sha256:${expected}`);
  });

  it('le code d’enrôlement épingle le certificat, et un runner s’enrôle par l’écoute HTTPS', async () => {
    const e = (await api('/api/v1/machines/enrollments', { token: admin, body: { label: 'atelier' } })).json;
    const fp = app.lan!.fingerprint;
    assert.equal(e.code, `stt1.${e.token}.${Buffer.from(fp, 'hex').toString('base64url')}`);
    assert.equal(e.fingerprint, `sha256:${fp}`);
    assert.deepEqual(e.urls, app.lan!.urls);
    // WebSocket des runners à travers l'écoute HTTPS.
    const ws = new WebSocket(`wss://127.0.0.1:${app.lan!.port}/ws/runner`, { headers: { Authorization: `Bearer ${e.token}` }, rejectUnauthorized: false });
    const welcome = await new Promise<any>((resolve, reject) => {
      ws.on('open', () =>
        ws.send(JSON.stringify({ type: 'hello', protocol: 2, uuid: '55555555-5555-4555-8555-555555555555', name: 'atelier', os: 'linux', arch: 'x86_64', version: '0.1.0', labels: [], slots: 1, harnesses: [], git: '2.43.0' })),
      );
      ws.on('message', (m) => resolve(JSON.parse(String(m))));
      ws.on('error', reject);
    });
    assert.equal(welcome.type, 'welcome');
    assert.match(welcome.machine_token, /^sttm_/);
    ws.close();
    const machines = (await api('/api/v1/machines', { token: admin })).json.machines;
    assert.equal(machines[0].name, 'atelier');
  });
});

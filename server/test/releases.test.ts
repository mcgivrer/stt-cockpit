// Lot S5, releases des runners : import vérifié d'une release signée (RG_15_13, RG_15_14, RG_15_17), canaux et promotion
// (RG_15_03, RG_15_04), proposition aux machines selon la politique (RG_15_06 à RG_15_12), drain (RG_15_11), probation et
// retour arrière (RG_23_07, RG_15_18, RG_15_25), protocole précédent accepté (RG_22_06).
import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import { cpSync, mkdtempSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { type App, buildApp } from '../src/app.ts';
import { PROTOCOL_VERSION } from '../src/protocol.ts';
import { cmpVersion, TARGETS } from '../src/releases.ts';
import { client, connectRunner, type FakeRunner, PWD, sleep } from './helpers.ts';

const T = 'x86_64-unknown-linux-musl';
const A = 'aaaaaaaa-0000-4000-8000-000000000001';
const B = 'bbbbbbbb-0000-4000-8000-000000000002';
const C = 'cccccccc-0000-4000-8000-000000000003';

const key = generateKeyPairSync('ed25519');
const other = generateKeyPairSync('ed25519');
const raw = (k: typeof key) => (k.publicKey.export({ format: 'der', type: 'spki' }) as Buffer).subarray(12).toString('base64');

// Releases servies en local, comme GitHub : <base>/runner-v<version>/manifest.json et .sig.
const files = new Map<string, string>();
let base = '';
function release(version: string, o: { by?: typeof key; drop?: string; protocol?: number } = {}) {
  const targets: Record<string, unknown> = {};
  for (const t of TARGETS) {
    if (t === o.drop) continue;
    const bin = `stt-runner ${version} ${t}`;
    targets[t] = { url: `${base}/bin/${version}/${t}`, sha256: createHash('sha256').update(bin).digest('hex'), size: bin.length };
  }
  const manifest = JSON.stringify({ format: 1, version, protocol: o.protocol ?? 3, published_at: '2026-12-20T20:00:00Z', targets }, null, 2);
  files.set(`/runner-v${version}/manifest.json`, manifest);
  files.set(`/runner-v${version}/manifest.json.sig`, sign(null, Buffer.from(manifest), (o.by ?? key).privateKey).toString('base64'));
}

let app: App;
let api: ReturnType<typeof client>;
let http: Server;
let wsBase = '';
let tok = '';
let userTok = '';
const runners: FakeRunner[] = [];
const R: Record<string, FakeRunner> = {};

async function machine(uuid: string, version: string, more: { prev_version?: string | null; protocol?: number; updates?: boolean } = {}) {
  const e = (await api('/api/v1/machines/enrollments', { token: tok, body: {} })).json;
  const r = await connectRunner(wsBase, e.token, uuid, ['claude'], 1, '2.43.0', { version, target: T, updates: more.updates ?? true, prev_version: more.prev_version, protocol: more.protocol });
  runners.push(r);
  R[uuid] = r;
  return r;
}
const m = async (uuid: string) => (await api('/api/v1/machines', { token: tok })).json.machines.find((x: any) => x.uuid === uuid);

describe('lot S5 : releases des runners', () => {
  before(async () => {
    http = createServer((req, res) => {
      const body = files.get(req.url ?? '');
      res.writeHead(body ? 200 : 404).end(body ?? 'introuvable');
    });
    await new Promise<void>((r) => http.listen(0, '127.0.0.1', r));
    base = `http://127.0.0.1:${(http.address() as { port: number }).port}`;
    const pack = mkdtempSync(join(tmpdir(), 'stt-releases-pack-'));
    cpSync(join(import.meta.dirname, '..', '..', 'pack'), pack, { recursive: true });
    writeFileSync(join(pack, 'config', 'runner-release-keys.txt'), `# test\n${raw(key)}\n`);
    app = await buildApp({ dataDir: ':memory:', webDir: null, port: 0, host: '127.0.0.1', packDir: pack, runnerReleasesUrl: base });
    await app.fastify.listen({ host: '127.0.0.1', port: 0 });
    const port = (app.fastify.server.address() as { port: number }).port;
    api = client(`http://127.0.0.1:${port}`);
    wsBase = `ws://127.0.0.1:${port}`;
    await api('/api/v1/setup', { body: { email: 'admin@exemple.fr', name: 'Admin', password: PWD } });
    tok = (await api('/api/v1/auth/login', { body: { email: 'admin@exemple.fr', password: PWD } })).json.token;
    await api('/api/v1/users', { token: tok, body: { email: 'ana@exemple.fr', name: 'Ana', role: 'user', password: PWD } });
    userTok = (await api('/api/v1/auth/login', { body: { email: 'ana@exemple.fr', password: PWD } })).json.token;
  });
  after(async () => {
    for (const r of runners) r.ws.close();
    await app.close();
    http.close();
  });

  it('versions : 1.2.3 et 1.2.3-rc.4, une finale passe après ses rc', () => {
    assert.ok(cmpVersion('0.5.0', '0.5.0-rc.2') > 0);
    assert.ok(cmpVersion('0.5.0-rc.10', '0.5.0-rc.9') > 0);
    assert.ok(cmpVersion('0.10.0', '0.9.9') > 0);
  });

  it('RG_15_13, RG_15_14, RG_15_17 : import vérifié ; signature, six cibles et protocole contrôlés', async () => {
    assert.equal((await api('/api/v1/releases', { token: userTok })).status, 403);
    const v = (await api('/api/v1/releases', { token: tok })).json;
    assert.deepEqual([v.keys, v.channels, v.policy.window, v.releases_url], [1, { stable: null, canary: null }, 'immediat', base]);
    const pub = (body: unknown) => api('/api/v1/releases', { token: tok, body });
    assert.match((await pub({ version: 'v0.5', channel: 'stable' })).json.message, /1\.2\.3/);
    assert.match((await pub({ version: '0.5.0-rc.1', channel: 'stable' })).json.message, /rc ne part pas/);
    assert.match((await pub({ version: '0.5.0', channel: 'stable' })).json.message, /Pas de release runner-v0\.5\.0/);
    release('0.5.0', { by: other });
    assert.equal((await pub({ version: '0.5.0', channel: 'stable' })).json.error, 'bad_signature');
    release('0.5.0', { drop: 'aarch64-pc-windows-msvc' });
    assert.match((await pub({ version: '0.5.0', channel: 'stable' })).json.message, /six binaires signés : aarch64-pc-windows-msvc manque/);
    release('0.5.0', { protocol: PROTOCOL_VERSION + 1 });
    assert.equal((await pub({ version: '0.5.0', channel: 'stable' })).json.error, 'protocol');
    release('0.5.0');
    const r = await pub({ version: '0.5.0', channel: 'stable', notes: 'Premier runner signé.' });
    assert.equal(r.status, 201);
    assert.deepEqual([r.json.release.status, r.json.release.channel, r.json.release.targets.length], ['active', 'stable', 6]);
    release('0.4.9');
    assert.match((await pub({ version: '0.4.9', channel: 'stable' })).json.message, /plus récente que 0\.5\.0/);
    assert.equal((await pub({ version: '0.5.0', channel: 'canary' })).status, 409);
  });

  it('RG_23_04, RG_15_11 : la version du canal est proposée ; la machine ne reçoit plus d’exécution pendant la mise à jour', async () => {
    const a = await machine(A, '0.4.0');
    const offer = await a.next((x) => x.type === 'update.offer');
    assert.deepEqual([offer.version, offer.drain, offer.probation_s, offer.drain_timeout_s], ['0.5.0', true, 600, 1800]);
    assert.equal(offer.manifest, files.get('/runner-v0.5.0/manifest.json'), 'manifeste tel que signé');
    assert.deepEqual([(await m(A)).update.phase, (await m(A)).target, (await m(A)).protocol], ['offered', T, PROTOCOL_VERSION]);
    // Pas de placement pendant la mise à jour : le message reste en file.
    const t = (await api('/api/v1/threads', { token: tok, body: { persona_id: 'camille' } })).json.thread;
    const msg = (await api(`/api/v1/threads/${t.id}/messages`, { token: tok, body: { text: 'Bonjour' } })).json;
    await sleep(150);
    assert.equal((await api(`/api/v1/runs/${msg.runs[0].id}`, { token: tok })).json.run.status, 'queued');
    for (const phase of ['draining', 'downloading', 'installing']) a.ws.send(JSON.stringify({ type: 'update.status', version: '0.5.0', from: '0.4.0', phase, error: null, until: null }));
    await sleep(100);
    assert.equal((await m(A)).update.phase, 'installing');
    // Relance : la nouvelle version se connecte, en probation ; l'exécution en file part sur elle.
    a.ws.close();
    await sleep(80);
    const a2 = await connectRunner(wsBase, a.machineToken!, A, ['claude'], 1, '2.43.0', { version: '0.5.0', target: T, updates: true, prev_version: '0.4.0' });
    runners.push(a2);
    R[A] = a2;
    const ma = await m(A);
    assert.deepEqual([ma.version, ma.update.phase, ma.prev_version], ['0.5.0', 'probation', '0.4.0']);
    const start = await a2.start('camille');
    assert.equal(start.run_id, msg.runs[0].id);
    a2.end(start.run_id, 'Bonjour !');
  });

  it('RG_23_07 : nouvelle version en probation, confirmée ; un échec la bloque, « Mettre à jour » la relance', async () => {
    // Machine B : la mise à jour aboutit.
    const b = await machine(B, '0.4.0');
    await b.next((x) => x.type === 'update.offer');
    b.ws.send(JSON.stringify({ type: 'update.status', version: '0.5.0', from: '0.4.0', phase: 'probation', error: null, until: Date.now() + 600_000 }));
    await sleep(80);
    assert.equal((await m(B)).update.phase, 'probation');
    b.ws.send(JSON.stringify({ type: 'update.status', version: '0.5.0', from: '0.4.0', phase: 'done', error: null, until: null }));
    await sleep(80);
    assert.equal((await m(B)).update.phase, 'done');
    // Machine C : échec, la version est bloquée pour elle et une alerte part aux admins.
    const c = await machine(C, '0.4.0');
    await c.next((x) => x.type === 'update.offer');
    c.ws.send(JSON.stringify({ type: 'update.status', version: '0.5.0', from: '0.4.0', phase: 'failed', error: 'binaire altéré', until: null }));
    await sleep(80);
    const mc = await m(C);
    assert.deepEqual([mc.update.phase, mc.blocked_version], ['failed', '0.5.0']);
    assert.ok((await api('/api/v1/notifications', { token: tok })).json.notifications.some((n: any) => n.kind === 'release.echec' && /n'a pas pu passer en 0\.5\.0/.test(n.title)));
    assert.equal(app.releases.tick(), 0, 'pas de nouvelle proposition d’office');
    const up = await api(`/api/v1/machines/${C}/update`, { token: tok, body: {} });
    assert.equal(up.json.machine.update.phase, 'offered');
    assert.equal((await c.next((x) => x.type === 'update.offer')).version, '0.5.0');
    assert.equal((await api(`/api/v1/machines/${C}/update`, { token: tok, body: {} })).json.error, 'busy');
  });

  it('RG_15_04 : une rc ne se promeut pas ; une finale en canary devient la stable et part aux deux canaux', async () => {
    await api(`/api/v1/machines/${B}/release`, { method: 'PATCH', token: tok, body: { channel: 'canary' } });
    release('0.6.0-rc.1');
    assert.equal((await api('/api/v1/releases', { token: tok, body: { version: '0.6.0-rc.1', channel: 'canary' } })).status, 201);
    const b = R[B];
    assert.equal((await b.next((x) => x.type === 'update.offer')).version, '0.6.0-rc.1', 'machine canary : la rc');
    b.ws.send(JSON.stringify({ type: 'update.status', version: '0.6.0-rc.1', from: '0.5.0', phase: 'done', error: null, until: null }));
    assert.equal((await api('/api/v1/releases/promote', { token: tok, body: {} })).json.error, 'rc');
    release('0.6.0');
    await api('/api/v1/releases', { token: tok, body: { version: '0.6.0', channel: 'canary' } });
    const p = await api('/api/v1/releases/promote', { token: tok, body: {} });
    assert.deepEqual([p.json.release.channel, p.json.release.status], ['stable', 'active']);
    const v = (await api('/api/v1/releases', { token: tok })).json;
    assert.deepEqual(v.channels, { stable: '0.6.0', canary: '0.6.0' });
    assert.deepEqual(v.releases.map((r: any) => [r.version, r.status]), [['0.6.0', 'active'], ['0.6.0-rc.1', 'remplacee'], ['0.5.0', 'remplacee']]);
  });

  it('RG_15_18 : retirer la version courante ramène le canal à la précédente, et ses machines à leur .prev', async () => {
    // Machine D en 0.6.0, avec 0.5.0 gardée : elle revient sans téléchargement.
    const D = 'dddddddd-0000-4000-8000-000000000004';
    const d = await machine(D, '0.6.0', { prev_version: '0.5.0' });
    const y = await api('/api/v1/releases/0.6.0/yank', { token: tok, body: {} });
    assert.equal(y.status, 200, JSON.stringify(y.json));
    assert.deepEqual(y.json.channels, { stable: '0.5.0', canary: '0.6.0-rc.1' });
    assert.equal(y.json.release.status, 'retiree');
    assert.equal((await d.next((x) => x.type === 'update.rollback')).drain, true);
    const md = await m(D);
    assert.deepEqual([md.update.phase, md.blocked_version], ['rollback', '0.6.0']);
    // La version revient : la machine est en 0.5.0.
    d.ws.send(JSON.stringify({ type: 'update.status', version: '0.5.0', from: '0.6.0', phase: 'rolled_back', error: 'retour arrière demandé depuis le cockpit', until: null }));
    await sleep(80);
    assert.equal((await m(D)).update.phase, 'rolled_back');
    assert.equal((await api('/api/v1/releases/0.5.0/yank', { token: tok, body: {} })).json.error, 'no_previous');
  });

  it('RG_15_08, RG_15_09, RG_15_06 : manuelle, heures creuses, « Déployer maintenant » hors fenêtre', async () => {
    const E = 'eeeeeeee-0000-4000-8000-000000000005';
    const noon = new Date();
    noon.setHours(12, 0, 0, 0);
    const night = new Date(noon);
    night.setHours(23);
    app.releases.clock = () => noon.getTime();
    assert.equal((await api('/api/v1/releases/policy', { method: 'PATCH', token: tok, body: { window: 'jamais' } })).status, 400);
    await api('/api/v1/releases/policy', { method: 'PATCH', token: tok, body: { window: 'creuses', probation_min: 5, drain: false } });
    const e = await machine(E, '0.4.0');
    await sleep(150);
    assert.equal(app.releases.tick(noon.getTime()), 0, 'midi : hors des heures creuses');
    assert.equal((await m(E)).update, null);
    assert.ok(app.releases.tick(night.getTime()) >= 1, '23 h : heures creuses');
    const offer = await e.next((x) => x.type === 'update.offer');
    assert.deepEqual([offer.version, offer.drain, offer.probation_s], ['0.5.0', false, 300]);
    // Manuelle : rien d'office, mais « Déployer maintenant » passe.
    await api('/api/v1/releases/policy', { method: 'PATCH', token: tok, body: { auto: false } });
    e.ws.send(JSON.stringify({ type: 'update.status', version: '0.5.0', from: '0.4.0', phase: 'failed', error: 'test', until: null }));
    await sleep(80);
    await api(`/api/v1/machines/${E}/release`, { method: 'PATCH', token: tok, body: { pinned_version: '0.6.0-rc.1' } });
    assert.equal(app.releases.tick(night.getTime()), 0);
    assert.equal((await api('/api/v1/releases/channels/stable/deploy', { token: tok, body: {} })).json.offered, 1);
    assert.equal((await e.next((x) => x.type === 'update.offer')).version, '0.6.0-rc.1', 'épinglée sur une version');
    assert.equal((await api(`/api/v1/machines/${E}/release`, { method: 'PATCH', token: tok, body: { pinned_version: '9.9.9' } })).status, 400);
  });

  it('RG_22_06 : un runner du protocole précédent travaille, mais ne reçoit pas de mise à jour', async () => {
    const F = 'ffffffff-0000-4000-8000-000000000006';
    await api('/api/v1/releases/policy', { method: 'PATCH', token: tok, body: { auto: true, window: 'immediat' } });
    await machine(F, '0.1.0', { protocol: 2, updates: false });
    await sleep(150);
    const mf = await m(F);
    assert.deepEqual([mf.online, mf.protocol, mf.update], [true, 2, null]);
    assert.match((await api(`/api/v1/machines/${F}/update`, { token: tok, body: {} })).json.message, /protocole 2/);
  });

  it('RG_15_05, RG_15_19, RG_15_22 : publications, promotion, retrait, politique et canaux inscrits au journal d’audit', async () => {
    const all = (await api('/api/v1/audit?action=release.&limit=200', { token: tok })).json.entries as any[];
    const of = (action: string) => all.filter((e) => e.action === action);
    assert.deepEqual(of('release.publiee').map((e) => e.target_id).reverse().slice(-2), ['0.6.0-rc.1', '0.6.0']);
    // Promotion : le canal stable passe de 0.5.0 à 0.6.0, l'échec (rc) n'est pas inscrit.
    assert.equal(of('release.promue').length, 1);
    assert.deepEqual([of('release.promue')[0].before?.stable, of('release.promue')[0].after?.stable], ['0.5.0', '0.6.0']);
    const yank = of('release.retiree');
    assert.equal(yank.length, 1, 'le retrait refusé (no_previous) n’est pas inscrit');
    assert.deepEqual([yank[0].target_id, yank[0].before.stable, yank[0].after.stable], ['0.6.0', '0.6.0', '0.5.0']);
    const pol = of('release.politique');
    assert.ok(pol.some((e) => e.before?.window === 'immediat' && e.after?.window === 'creuses'));
    assert.ok(!pol.some((e) => e.after?.window === 'jamais'), 'une politique refusée (400) n’est pas inscrite');
    assert.equal(of('release.deploiement')[0].note, 'proposée à 1 machine');
    // RG_15_22 : canal et épinglage d'une machine, avant et après.
    const canal = (await api('/api/v1/audit?action=machine.canal', { token: tok })).json.entries as any[];
    assert.ok(canal.some((e) => e.target_id === B && e.before.channel === 'stable' && e.after.channel === 'canary'));
    assert.ok(canal.some((e) => e.before.pinned_version === null && e.after.pinned_version === '0.6.0-rc.1'));
    assert.equal(canal.filter((e) => e.after?.pinned_version === '9.9.9').length, 0);
  });
});

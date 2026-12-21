// Lot W, machines : enrôlement par un admin ou, s'il l'autorise, par chacun pour ses machines (RG_28_06) ; rattachement,
// réservation, renommage et révocation par un admin (RG_28_07), validés ; machine révoquée annoncée en direct.
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { WebSocket } from 'ws';
import { type App, buildApp } from '../src/app.ts';
import { client, connectRunner, PWD, sleep } from './helpers.ts';

let app: App;
let api: ReturnType<typeof client>;
let wsBase = '';
const tok: Record<string, string> = {};
const uid: Record<string, string> = {};
const A = '77777777-7777-4777-8777-777777777777';
const B = '88888888-8888-4888-8888-888888888888';

describe('lot W : machines', () => {
  before(async () => {
    app = await buildApp({ dataDir: ':memory:', webDir: null, port: 0, host: '127.0.0.1' });
    await app.fastify.listen({ host: '127.0.0.1', port: 0 });
    const port = (app.fastify.server.address() as { port: number }).port;
    api = client(`http://127.0.0.1:${port}`);
    wsBase = `ws://127.0.0.1:${port}`;
    await api('/api/v1/setup', { body: { email: 'admin@exemple.fr', name: 'Admin', password: PWD } });
    tok.admin = (await api('/api/v1/auth/login', { body: { email: 'admin@exemple.fr', password: PWD } })).json.token;
    for (const k of ['ana', 'bob']) {
      uid[k] = (await api('/api/v1/users', { token: tok.admin, body: { email: `${k}@exemple.fr`, name: k[0].toUpperCase() + k.slice(1), role: 'user', password: PWD } })).json.user.id;
      tok[k] = (await api('/api/v1/auth/login', { body: { email: `${k}@exemple.fr`, password: PWD } })).json.token;
    }
  });
  after(async () => {
    await app.close();
  });

  it('RG_28_06 : sans autorisation, seul un admin enrôle ; autorisé, chacun enrôle une machine rattachée à lui', async () => {
    assert.deepEqual((await api('/api/v1/settings', { token: tok.ana })).json.settings, { user_enroll: false, require_2fa_admins: false });
    assert.equal((await api('/api/v1/machines/enrollments', { token: tok.ana, body: {} })).status, 403);
    assert.equal((await api('/api/v1/settings', { method: 'PATCH', token: tok.ana, body: { user_enroll: true } })).status, 403);
    assert.equal((await api('/api/v1/settings', { method: 'PATCH', token: tok.admin, body: { user_enroll: 'oui' } })).status, 400);
    assert.deepEqual((await api('/api/v1/settings', { method: 'PATCH', token: tok.admin, body: { user_enroll: true } })).json.settings, { user_enroll: true, require_2fa_admins: false });
    // Ana ne peut pas rattacher sa machine à quelqu'un d'autre : elle est à elle.
    const e = await api('/api/v1/machines/enrollments', { token: tok.ana, body: { owner_id: uid.bob } });
    assert.equal(e.status, 201);
    assert.equal(e.json.owner_id, uid.ana);
    const r = await connectRunner(wsBase, e.json.token, A, ['ollama']);
    const m = (await api('/api/v1/machines', { token: tok.ana })).json.machines.find((x: any) => x.uuid === A);
    assert.deepEqual([m.owner_id, m.online], [uid.ana, true]);
    // Un utilisateur ne renomme, ne rattache ni ne révoque (RG_28_07).
    assert.equal((await api(`/api/v1/machines/${A}`, { method: 'PATCH', token: tok.ana, body: { name: 'x' } })).status, 403);
    assert.equal((await api(`/api/v1/machines/${A}`, { method: 'DELETE', token: tok.ana })).status, 403);
    r.ws.close();
  });

  it('un admin enrôle une machine déjà rattachée à un compte, ou partagée', async () => {
    assert.equal((await api('/api/v1/machines/enrollments', { token: tok.admin, body: { owner_id: 'u-inconnu' } })).status, 400);
    const e = await api('/api/v1/machines/enrollments', { token: tok.admin, body: { owner_id: uid.bob, label: 'portable de Bob' } });
    const r = await connectRunner(wsBase, e.json.token, B, ['ollama']);
    assert.equal((await api('/api/v1/machines', { token: tok.admin })).json.machines.find((x: any) => x.uuid === B).owner_id, uid.bob);
    r.ws.close();
    await sleep(50);
  });

  it('RG_28_07 : modifications validées ; une machine partagée n’est réservée à personne', async () => {
    const patch = (body: unknown) => api(`/api/v1/machines/${B}`, { method: 'PATCH', token: tok.admin, body });
    assert.equal((await patch({ name: '' })).status, 400);
    assert.equal((await patch({ slots: 0 })).status, 400);
    assert.equal((await patch({ slots: 2.5 })).status, 400);
    assert.equal((await patch({ labels: ['gpu', 'mauvais label'] })).status, 400);
    assert.equal((await patch({ owner_id: 'u-inconnu' })).status, 400);
    let m = (await patch({ name: 'Portable de Bob', slots: 3, labels: ['gpu', 'linux'], reserved: true })).json.machine;
    assert.deepEqual([m.name, m.slots, m.labels, m.reserved, m.owner_id], ['Portable de Bob', 3, ['gpu', 'linux'], true, uid.bob]);
    m = (await patch({ owner_id: null })).json.machine;
    assert.deepEqual([m.owner_id, m.reserved], [null, false]);
    m = (await patch({ reserved: true })).json.machine;
    assert.equal(m.reserved, false, 'pas de réservation sans rattachement');
  });

  it('révocation : la machine quitte le cockpit, annoncée en direct', async () => {
    const ws = new WebSocket(`${wsBase}/ws/client?token=${tok.ana}`);
    const events: any[] = [];
    ws.on('message', (raw) => events.push(JSON.parse(raw.toString())));
    await new Promise((r) => ws.once('open', r));
    assert.equal((await api(`/api/v1/machines/${B}`, { method: 'DELETE', token: tok.admin })).status, 200);
    await sleep(100);
    assert.ok(events.some((e) => e.type === 'machine.removed' && e.uuid === B));
    assert.ok(!(await api('/api/v1/machines', { token: tok.ana })).json.machines.some((x: any) => x.uuid === B));
    assert.equal((await api(`/api/v1/machines/${B}`, { method: 'DELETE', token: tok.admin })).status, 404);
    ws.close();
  });
});

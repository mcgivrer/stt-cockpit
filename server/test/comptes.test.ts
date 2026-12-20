// Lot W, comptes : invitations et liens de réinitialisation (RG_29_04, RG_29_05), rôles et suspension (RG_28_09, RG_28_16),
// sessions (RG_29_14), profil, mot de passe et activité du compte connecté.
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { WebSocket } from 'ws';
import { type App, buildApp } from '../src/app.ts';
import { client, PWD, sleep } from './helpers.ts';

let app: App;
let api: ReturnType<typeof client>;
let wsBase = '';
const tok: Record<string, string> = {};
const uid: Record<string, string> = {};

/** Événements en direct d'un compte ; `closed` donne le code de fermeture quand le serveur la ferme. */
async function live(token: string): Promise<{ ws: WebSocket; closed: Promise<number> }> {
  const ws = new WebSocket(`${wsBase}/ws/client?token=${token}`);
  const closed = new Promise<number>((r) => ws.on('close', (code) => r(code)));
  await new Promise((r) => ws.once('message', r));
  return { ws, closed };
}
const within = <T>(p: Promise<T>, ms = 2000) => Promise.race([p, sleep(ms).then(() => 'délai' as const)]);

describe('lot W : comptes', () => {
  before(async () => {
    app = await buildApp({ dataDir: ':memory:', webDir: null, port: 0, host: '127.0.0.1' });
    await app.fastify.listen({ host: '127.0.0.1', port: 0 });
    const port = (app.fastify.server.address() as { port: number }).port;
    api = client(`http://127.0.0.1:${port}`);
    wsBase = `ws://127.0.0.1:${port}`;
    await api('/api/v1/setup', { body: { email: 'admin@exemple.fr', name: 'Admin', password: PWD } });
    tok.admin = (await api('/api/v1/auth/login', { body: { email: 'admin@exemple.fr', password: PWD } })).json.token;
    uid.admin = (await api('/api/v1/auth/me', { token: tok.admin })).json.user.id;
    const sup = await api('/api/v1/users', { token: tok.admin, body: { email: 'sup@exemple.fr', name: 'Sup', role: 'superviseur', password: PWD } });
    uid.sup = sup.json.user.id;
    tok.sup = (await api('/api/v1/auth/login', { body: { email: 'sup@exemple.fr', password: PWD } })).json.token;
  });
  after(async () => {
    await app.close();
  });

  let invite = { id: '', token: '' };
  it('RG_29_04 : un admin invite ; le lien dit pour qui, puis crée le compte et sa session, une seule fois', async () => {
    assert.equal((await api('/api/v1/invitations', { token: tok.sup, body: { email: 'ana@exemple.fr' } })).status, 403);
    assert.equal((await api('/api/v1/invitations', { token: tok.admin, body: { email: 'pas-une-adresse' } })).status, 400);
    assert.equal((await api('/api/v1/invitations', { token: tok.admin, body: { email: 'sup@exemple.fr' } })).status, 409);
    const r = await api('/api/v1/invitations', { token: tok.admin, body: { email: 'Ana@Exemple.fr', role: 'superviseur' } });
    assert.equal(r.status, 201);
    assert.match(r.json.token, /^stti_/);
    assert.equal(r.json.link.email, 'ana@exemple.fr');
    assert.ok(r.json.link.expires_at - Date.now() > 71 * 3600_000);
    invite = { id: r.json.link.id, token: r.json.token };
    const listed = (await api('/api/v1/invitations', { token: tok.admin })).json.invitations;
    assert.deepEqual(listed.map((x: any) => x.email), ['ana@exemple.fr']);
    assert.ok(!('token_hash' in listed[0]), 'le condensat du jeton ne sort pas');
    // Relance : nouveau lien, l'ancien ne sert plus.
    const renewed = await api(`/api/v1/invitations/${invite.id}/renew`, { token: tok.admin, body: {} });
    assert.equal((await api(`/api/v1/links/${invite.token}`)).status, 404);
    invite = { id: renewed.json.link.id, token: renewed.json.token };
    const peek = await api(`/api/v1/links/${invite.token}`);
    assert.deepEqual([peek.json.link.kind, peek.json.link.email, peek.json.link.role], ['invitation', 'ana@exemple.fr', 'superviseur']);
    // RG_29_02 : 12 caractères au minimum.
    assert.equal((await api(`/api/v1/links/${invite.token}`, { body: { name: 'Ana Lopez', password: 'Court-1234a' } })).status, 400);
    const used = await api(`/api/v1/links/${invite.token}`, { body: { name: 'Ana Lopez', password: PWD } });
    assert.equal(used.json.user.role, 'superviseur');
    uid.ana = used.json.user.id;
    tok.ana = used.json.token;
    assert.equal((await api('/api/v1/auth/me', { token: tok.ana })).json.user.name, 'Ana Lopez');
    assert.equal((await api(`/api/v1/links/${invite.token}`, { body: { name: 'X', password: PWD } })).status, 410);
    assert.equal((await api('/api/v1/invitations', { token: tok.admin })).json.invitations.length, 0);
  });

  it('une invitation expirée ou révoquée ne sert plus', async () => {
    const r = (await api('/api/v1/invitations', { token: tok.admin, body: { email: 'bob@exemple.fr' } })).json;
    app.db.prepare('UPDATE account_links SET expires_at = ? WHERE id = ?').run(Date.now() - 1, r.link.id);
    const peek = await api(`/api/v1/links/${r.token}`);
    assert.deepEqual([peek.status, peek.json.error], [410, 'expired_link']);
    assert.equal((await api(`/api/v1/invitations/${r.link.id}`, { method: 'DELETE', token: tok.admin })).status, 200);
    assert.equal((await api(`/api/v1/links/${r.token}`)).status, 404);
  });

  it('RG_28_16 : rôles ; personne ne retire ses propres droits ; un changement de rôle relance les événements en direct', async () => {
    assert.equal((await api(`/api/v1/users/${uid.admin}`, { method: 'PATCH', token: tok.admin, body: { role: 'user' } })).status, 400);
    assert.equal((await api(`/api/v1/users/${uid.ana}`, { method: 'PATCH', token: tok.admin, body: { role: 'chef' } })).status, 400);
    const ws = await live(tok.ana);
    const r = await api(`/api/v1/users/${uid.ana}`, { method: 'PATCH', token: tok.admin, body: { role: 'user' } });
    assert.equal(r.json.user.role, 'user');
    assert.equal(await within(ws.closed), 4000);
    assert.equal((await api('/api/v1/auth/me', { token: tok.ana })).json.user.role, 'user', 'la session reste valable');
    const users = (await api('/api/v1/users', { token: tok.admin })).json.users;
    const ana = users.find((u: any) => u.id === uid.ana);
    assert.equal(ana.has_password, true);
    assert.ok(ana.last_login_at > 0 && ana.sessions >= 1);
  });

  it('suspension : sessions et événements en direct fermés, connexion refusée ; réactivation', async () => {
    const ws = await live(tok.ana);
    const r = await api(`/api/v1/users/${uid.ana}`, { method: 'PATCH', token: tok.admin, body: { status: 'suspendu' } });
    assert.equal(r.json.user.status, 'suspendu');
    assert.equal(await within(ws.closed), 4401);
    assert.equal((await api('/api/v1/auth/me', { token: tok.ana })).status, 401);
    assert.equal((await api('/api/v1/auth/login', { body: { email: 'ana@exemple.fr', password: PWD } })).status, 401);
    assert.equal((await api(`/api/v1/users/${uid.ana}/reset-link`, { token: tok.admin, body: {} })).status, 409);
    await api(`/api/v1/users/${uid.ana}`, { method: 'PATCH', token: tok.admin, body: { status: 'actif' } });
    tok.ana = (await api('/api/v1/auth/login', { body: { email: 'ana@exemple.fr', password: PWD } })).json.token;
    assert.ok(tok.ana);
  });

  it('RG_29_05 : lien de réinitialisation généré par un admin ; toutes les sessions sont fermées', async () => {
    const r = await api(`/api/v1/users/${uid.ana}/reset-link`, { token: tok.admin, body: {} });
    assert.equal(r.status, 201);
    assert.match(r.json.token, /^sttr_/);
    const peek = (await api(`/api/v1/links/${r.json.token}`)).json.link;
    assert.deepEqual([peek.kind, peek.email, peek.name], ['reinit', 'ana@exemple.fr', 'Ana Lopez']);
    const NEW = 'Un-nouveau-mot-de-passe-7';
    assert.equal((await api(`/api/v1/links/${r.json.token}`, { body: { password: NEW } })).json.kind, 'reinit');
    assert.equal((await api('/api/v1/auth/me', { token: tok.ana })).status, 401, 'ancienne session fermée');
    assert.equal((await api('/api/v1/auth/login', { body: { email: 'ana@exemple.fr', password: PWD } })).status, 401);
    tok.ana = (await api('/api/v1/auth/login', { body: { email: 'ana@exemple.fr', password: NEW } })).json.token;
    assert.ok(tok.ana);
    assert.equal((await api(`/api/v1/links/${r.json.token}`, { body: { password: PWD } })).status, 410);
    // Un admin ferme les sessions d'un autre compte.
    assert.equal((await api(`/api/v1/users/${uid.ana}/sessions/revoke`, { token: tok.admin, body: {} })).json.closed, 1);
    assert.equal((await api('/api/v1/auth/me', { token: tok.ana })).status, 401);
    tok.ana = (await api('/api/v1/auth/login', { body: { email: 'ana@exemple.fr', password: NEW } })).json.token;
  });

  it('Mon compte : nom, mot de passe (les autres sessions fermées), fermeture des autres sessions', async () => {
    const NEW = 'Un-nouveau-mot-de-passe-7';
    const other = (await api('/api/v1/auth/login', { body: { email: 'ana@exemple.fr', password: NEW } })).json.token;
    const otherWs = await live(other);
    const mine = await live(tok.ana);
    assert.equal((await api('/api/v1/auth/me', { method: 'PATCH', token: tok.ana, body: { name: '  ' } })).status, 400);
    assert.equal((await api('/api/v1/auth/me', { method: 'PATCH', token: tok.ana, body: { name: 'Ana L.' } })).json.user.name, 'Ana L.');
    assert.equal((await api('/api/v1/auth/password', { token: tok.ana, body: { current: 'faux', password: PWD } })).status, 400);
    const changed = await api('/api/v1/auth/password', { token: tok.ana, body: { current: NEW, password: PWD } });
    assert.equal(changed.json.closed, 1);
    assert.equal(await within(otherWs.closed), 4401);
    assert.equal(await within(mine.closed, 300), 'délai', 'la session courante reste ouverte');
    assert.equal((await api('/api/v1/auth/me', { token: other })).status, 401);
    assert.equal((await api('/api/v1/auth/me', { token: tok.ana })).status, 200);
    const third = (await api('/api/v1/auth/login', { body: { email: 'ana@exemple.fr', password: PWD } })).json.token;
    assert.equal((await api('/api/v1/auth/sessions/close-others', { token: tok.ana, body: {} })).json.closed, 1);
    assert.equal((await api('/api/v1/auth/me', { token: third })).status, 401);
    mine.ws.close();
  });

  it('activité du compte par jour local : prompts, tokens, temps machine', async () => {
    const th = (await api('/api/v1/threads', { token: tok.ana, body: { persona_id: 'lea' } })).json.thread;
    await api(`/api/v1/threads/${th.id}/messages`, { token: tok.ana, body: { text: 'Bonjour' } });
    const d = (await api(`/api/v1/usage/me/days?tz=${new Date().getTimezoneOffset()}`, { token: tok.ana })).json.days;
    const today = new Date(Date.now() - new Date().getTimezoneOffset() * 60_000).toISOString().slice(0, 10);
    assert.deepEqual(d[today], { p: 1, t: 0, m: 0 });
  });
});

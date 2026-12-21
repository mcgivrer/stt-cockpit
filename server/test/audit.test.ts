// Journal d'audit (RG_28_10) : ce qui y entre (comptes, invitations, personas, réglages, machines, projets, fils privés
// lus par un admin, export de consommation), ce qui n'y entre jamais (secrets, actions refusées), qui le lit, ses filtres.
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { WebSocket } from 'ws';
import { type App, buildApp } from '../src/app.ts';
import { diff } from '../src/audit.ts';
import { client, connectRunner, PWD, sleep } from './helpers.ts';

let app: App;
let api: ReturnType<typeof client>;
let wsBase = '';
const tok: Record<string, string> = {};
const uid: Record<string, string> = {};

const journal = async (query = '') => (await api(`/api/v1/audit${query}`, { token: tok.admin })).json as { entries: any[]; next: number | null; actors: { id: string; name: string }[] };
const last = async (action: string) => (await journal(`?action=${encodeURIComponent(action)}`)).entries[0];

describe("journal d'audit", () => {
  before(async () => {
    app = await buildApp({ dataDir: ':memory:', webDir: null, port: 0, host: '127.0.0.1' });
    await app.fastify.listen({ host: '127.0.0.1', port: 0 });
    const port = (app.fastify.server.address() as { port: number }).port;
    api = client(`http://127.0.0.1:${port}`);
    wsBase = `ws://127.0.0.1:${port}`;
    await api('/api/v1/setup', { body: { email: 'admin@exemple.fr', name: 'Alice Admin', password: PWD } });
    tok.admin = (await api('/api/v1/auth/login', { body: { email: 'admin@exemple.fr', password: PWD } })).json.token;
    uid.admin = (await api('/api/v1/auth/me', { token: tok.admin })).json.user.id;
    for (const [k, role] of [['sup', 'superviseur'], ['ana', 'user']] as const) {
      uid[k] = (await api('/api/v1/users', { token: tok.admin, body: { email: `${k}@exemple.fr`, name: k === 'sup' ? 'Sam Sup' : 'Ana User', role, password: PWD } })).json.user.id;
      tok[k] = (await api('/api/v1/auth/login', { body: { email: `${k}@exemple.fr`, password: PWD } })).json.token;
    }
  });
  after(async () => {
    await app.close();
  });

  it('RG_28_10 : seuls les admins le lisent', async () => {
    assert.equal((await api('/api/v1/audit')).status, 401);
    assert.equal((await api('/api/v1/audit', { token: tok.ana })).status, 403);
    assert.equal((await api('/api/v1/audit', { token: tok.sup })).status, 403);
    assert.equal((await api('/api/v1/audit', { token: tok.admin })).status, 200);
  });

  it('premier admin et comptes créés : qui, quand, depuis où, et le compte créé', async () => {
    const first = await last('compte.premier_admin');
    assert.equal(first.actor_name, 'Alice Admin');
    assert.equal(first.actor_id, uid.admin);
    assert.deepEqual(first.after, { name: 'Alice Admin', role: 'admin', status: 'actif', email: 'admin@exemple.fr' });
    const created = (await journal('?action=compte.cree')).entries;
    assert.deepEqual(created.map((e) => e.target_label), ['Ana User', 'Sam Sup']);
    assert.equal(created[0].actor_id, uid.admin);
    assert.equal(created[0].ip, '127.0.0.1');
    assert.ok(Math.abs(created[0].at - Date.now()) < 60_000);
  });

  it('RG_16_04 : rôle et état d’un compte, avec avant et après ; un refus n’est pas inscrit', async () => {
    assert.equal((await api(`/api/v1/users/${uid.ana}`, { method: 'PATCH', token: tok.admin, body: { role: 'dieu' } })).status, 400);
    assert.equal((await api(`/api/v1/users/${uid.ana}`, { method: 'PATCH', token: tok.sup, body: { role: 'admin' } })).status, 403);
    assert.equal((await journal('?action=compte.modifie')).entries.length, 0);
    await api(`/api/v1/users/${uid.ana}`, { method: 'PATCH', token: tok.admin, body: { role: 'superviseur' } });
    const e = await last('compte.modifie');
    assert.deepEqual([e.target_id, e.target_label, e.before, e.after], [uid.ana, 'Ana User', { role: 'user' }, { role: 'superviseur' }]);
    await api(`/api/v1/users/${uid.ana}`, { method: 'PATCH', token: tok.admin, body: { role: 'user' } });
    tok.ana = (await api('/api/v1/auth/login', { body: { email: 'ana@exemple.fr', password: PWD } })).json.token;
  });

  it('RG_16_02 : invitations créées, relancées, révoquées, acceptées ; lien de réinitialisation ; jamais un jeton', async () => {
    const inv = await api('/api/v1/invitations', { token: tok.admin, body: { email: 'bob@exemple.fr', role: 'user' } });
    const renewed = await api(`/api/v1/invitations/${inv.json.link.id}/renew`, { token: tok.admin, body: {} });
    const other = await api('/api/v1/invitations', { token: tok.admin, body: { email: 'eve@exemple.fr' } });
    await api(`/api/v1/invitations/${other.json.link.id}`, { method: 'DELETE', token: tok.admin });
    assert.deepEqual((await last('invitation.creee')).after, { email: 'eve@exemple.fr', role: 'user' });
    assert.equal((await last('invitation.renouvelee')).target_label, 'bob@exemple.fr');
    const revoked = await last('invitation.revoquee');
    assert.deepEqual([revoked.target_label, revoked.before, revoked.after], ['eve@exemple.fr', { email: 'eve@exemple.fr', role: 'user' }, null]);
    // Acceptée : au nom du nouveau compte, sans compte connecté.
    const used = await api(`/api/v1/links/${renewed.json.token}`, { body: { name: 'Bob Neuf', password: PWD } });
    assert.equal(used.status, 200);
    const acc = await last('invitation.acceptee');
    assert.deepEqual([acc.actor_name, acc.target_label, acc.note], ['Bob Neuf', 'Bob Neuf', 'compte créé au rôle user']);
    // Réinitialisation : le lien créé par l'admin, puis son usage par le compte.
    const reset = await api(`/api/v1/users/${uid.ana}/reset-link`, { token: tok.admin, body: {} });
    assert.equal((await last('compte.lien_reinit')).target_id, uid.ana);
    await api(`/api/v1/links/${reset.json.token}`, { body: { password: `${PWD}-bis` } });
    const re = await last('compte.mdp_reinitialise');
    assert.deepEqual([re.actor_id, re.target_id], [uid.ana, uid.ana]);
    tok.ana = (await api('/api/v1/auth/login', { body: { email: 'ana@exemple.fr', password: `${PWD}-bis` } })).json.token;
    // Ni lien, ni mot de passe, ni condensat, où que ce soit dans le journal.
    const dump = JSON.stringify((await journal('?limit=200')).entries);
    for (const secret of [inv.json.token, renewed.json.token, reset.json.token, PWD]) assert.ok(!dump.includes(secret), 'secret au journal');
    assert.doesNotMatch(dump, /stt[ijr]_|token|hash|password/i);
  });

  it('RG_17_21 : profil, mot de passe et sessions du compte connecté', async () => {
    await api('/api/v1/auth/me', { method: 'PATCH', token: tok.ana, body: { name: 'Ana Martin' } });
    const p = await last('profil.modifie');
    assert.deepEqual([p.actor_id, p.before, p.after], [uid.ana, { name: 'Ana User' }, { name: 'Ana Martin' }]);
    assert.equal((await api('/api/v1/auth/password', { token: tok.ana, body: { current: 'faux', password: `${PWD}-ter` } })).status >= 400, true);
    assert.equal((await journal('?action=compte.mdp_change')).entries.length, 0, 'mot de passe actuel faux : rien');
    await api('/api/v1/auth/password', { token: tok.ana, body: { current: `${PWD}-bis`, password: `${PWD}-ter` } });
    assert.equal((await last('compte.mdp_change')).actor_id, uid.ana);
    await api(`/api/v1/users/${uid.sup}/sessions/revoke`, { token: tok.admin, body: {} });
    assert.match((await last('compte.sessions_fermees')).note, /^1 session fermée$/);
    tok.sup = (await api('/api/v1/auth/login', { body: { email: 'sup@exemple.fr', password: PWD } })).json.token;
  });

  it('RG_13_30, RG_12_28, RG_12_08 : fiche modifiée (champs changés seuls, longs textes par leur longueur), archivée, exportée', async () => {
    const lea = (await api('/api/v1/personas', { token: tok.admin })).json.personas.find((p: any) => p.id === 'lea');
    const consignes = `${'Relire chaque livrable avant de le rendre. '.repeat(6)}Une consigne de plus.`;
    const r = await api('/api/v1/personas/lea', { method: 'PUT', token: tok.admin, body: { ...lea, effort: 'low', consignes } });
    assert.equal(r.status, 200, JSON.stringify(r.json));
    const e = await last('persona.modifiee');
    assert.equal(e.target_label, lea.name);
    // Les consignes changent ce que reçoit le CLI : nouvelle version (RG_30_14).
    assert.deepEqual(Object.keys(e.after).sort(), ['consignes', 'effort', 'version']);
    assert.deepEqual([e.before.version, e.after.version], [lea.version, lea.version + 1]);
    assert.deepEqual([e.before.effort, e.after.effort], [lea.effort, 'low']);
    assert.equal(e.after.consignes, `(${consignes.length} caractères)`, 'un long texte n’entre que par sa longueur');
    // Une fiche refusée par le schéma n'est pas inscrite.
    const n = (await journal('?action=persona.modifiee')).entries.length;
    assert.equal((await api('/api/v1/personas/lea', { method: 'PUT', token: tok.admin, body: { ...lea, effort: 'énorme' } })).status, 400);
    assert.equal((await journal('?action=persona.modifiee')).entries.length, n);
    await api('/api/v1/personas/yann/archive', { token: tok.admin, body: {} });
    await api('/api/v1/personas/yann/restore', { token: tok.admin, body: {} });
    assert.deepEqual((await journal('?action=persona.')).entries.slice(0, 2).map((x) => [x.action, x.target_id]), [
      ['persona.restauree', 'yann'],
      ['persona.archivee', 'yann'],
    ]);
    const yaml = await fetch(`${wsBase.replace('ws', 'http')}/api/v1/personas/export?archived=1`, { headers: { authorization: `Bearer ${tok.admin}` } });
    assert.equal(yaml.status, 200);
    assert.equal((await last('personas.exportees')).note, 'export YAML, archivées comprises');
  });

  it('RG_12_04 : import appliqué inscrit, simple aperçu non ; configuration par défaut restaurée', async () => {
    const yaml = await (await fetch(`${wsBase.replace('ws', 'http')}/api/v1/personas/export`, { headers: { authorization: `Bearer ${tok.admin}` } })).text();
    const one = yaml.split('---\n')[0].replace(/^effort: .*$/m, 'effort: high');
    await api('/api/v1/personas/import', { token: tok.admin, body: { yaml: one, apply: false } });
    const before = (await journal('?action=personas.importees')).entries.length;
    assert.equal(before, 0, 'l’aperçu n’est pas inscrit');
    const applied = await api('/api/v1/personas/import', { token: tok.admin, body: { yaml: one, apply: true } });
    assert.equal(applied.json.applied, true);
    assert.match((await last('personas.importees')).note, /^0 ajout, 1 modification : /);
    await api('/api/v1/personas/restore', { token: tok.admin, body: { mode: 'add' } });
    assert.match((await last('personas.par_defaut')).note, /^ajouter les manquantes/);
  });

  it('RG_16_24 : réglage du cockpit, avant et après', async () => {
    await api('/api/v1/settings', { method: 'PATCH', token: tok.admin, body: { user_enroll: true } });
    const e = await last('reglages.modifies');
    assert.deepEqual([e.before, e.after], [{ user_enroll: false }, { user_enroll: true }]);
  });

  it('machines : code d’enrôlement (jamais le code lui-même), réglages, révocation', async () => {
    const enr = await api('/api/v1/machines/enrollments', { token: tok.admin, body: { label: 'portable-labo', owner_id: uid.ana } });
    const e = await last('machine.code_enrolement');
    assert.equal(e.target_label, 'portable-labo');
    assert.match(e.note, /rattachée à Ana Martin$/);
    assert.ok(!JSON.stringify(e).includes(enr.json.token) && !JSON.stringify(e).includes(enr.json.code));
    const uuid = 'aaaaaaaa-0000-4000-8000-00000000a0d1';
    const r = await connectRunner(wsBase, enr.json.token, uuid);
    await api(`/api/v1/machines/${uuid}`, { method: 'PATCH', token: tok.admin, body: { slots: 3, reserved: true } });
    const m = await last('machine.modifiee');
    assert.deepEqual([m.target_id, m.before, m.after], [uuid, { reserved: false, slots: 1 }, { reserved: true, slots: 3 }]);
    await api(`/api/v1/machines/${uuid}`, { method: 'DELETE', token: tok.admin });
    const del = await last('machine.revoquee');
    assert.deepEqual([del.target_label, del.before.owner, del.after], [`runner-${uuid.slice(0, 4)}`, 'Ana Martin', null]);
    r.ws.close();
  });

  it('RG_04_13, RG_03_21, RG_03_23 : projet créé, équipe changée, archivé, supprimé', async () => {
    const projet = { id: 'audit-demo', name: 'Démo audit', repo_url: 'https://exemple.fr/demo.git', members: [] as string[], personas: ['lea'] };
    assert.equal((await api('/api/v1/projects', { token: tok.sup, body: projet })).status, 201);
    const c = await last('projet.cree');
    assert.deepEqual([c.actor_id, c.target_id, c.after.supervisor, c.after.members], [uid.sup, 'audit-demo', 'Sam Sup', []]);
    await api('/api/v1/projects/audit-demo', { method: 'PATCH', token: tok.sup, body: { members: [uid.ana], personas: ['lea', 'yann'] } });
    const t = await last('projet.modifie');
    assert.deepEqual([t.before, t.after], [
      { members: [], personas: ['lea'] },
      { members: ['Ana Martin'], personas: ['lea', 'yann'] },
    ]);
    await api('/api/v1/projects/audit-demo', { method: 'PATCH', token: tok.sup, body: { status: 'archive' } });
    assert.deepEqual((await last('projet.archive')).after, { status: 'archive' });
    assert.equal((await api('/api/v1/projects/audit-demo', { method: 'DELETE', token: tok.sup })).status, 403);
    assert.equal((await journal('?action=projet.supprime')).entries.length, 0);
    await api('/api/v1/projects/audit-demo', { method: 'DELETE', token: tok.admin });
    const d = await last('projet.supprime');
    assert.deepEqual([d.target_label, d.before.name, d.before.members, d.after], ['Démo audit', 'Démo audit', ['Ana Martin'], null]);
  });

  it('RG_07_12 : un admin qui lit le fil privé d’un autre compte est inscrit, une fois par heure ; son propre fil non', async () => {
    const t = (await api('/api/v1/threads', { token: tok.ana, body: { persona_id: 'lea' } })).json.thread;
    await api(`/api/v1/threads/${t.id}/messages`, { token: tok.ana });
    assert.equal((await journal('?action=fil.consulte')).entries.length, 0, 'sa propre lecture : rien');
    await api(`/api/v1/threads/${t.id}/messages`, { token: tok.admin });
    await api(`/api/v1/threads/${t.id}/messages`, { token: tok.admin });
    const reads = (await journal('?action=fil.consulte')).entries;
    assert.equal(reads.length, 1, 'une fois par heure');
    assert.deepEqual([reads[0].actor_id, reads[0].target_id, reads[0].note], [uid.admin, t.id, 'fil de Ana Martin']);
    const mine = (await api('/api/v1/threads', { token: tok.admin, body: { persona_id: 'lea' } })).json.thread;
    await api(`/api/v1/threads/${mine.id}/messages`, { token: tok.admin });
    assert.equal((await journal('?action=fil.consulte')).entries.length, 1);
  });

  it('RG_11_03 : « Copier en CSV » de la consommation', async () => {
    await api('/api/v1/usage/export', { token: tok.ana, body: { scope: 'all', days: 7, rows: 4 } });
    const e = await last('consommation.exportee');
    assert.deepEqual([e.actor_id, e.target_label, e.note], [uid.ana, 'Tous les projets visibles', 'CSV, 4 lignes, 7 jours']);
  });

  it('filtres : famille d’actions, auteur, texte ; pages de 50 ; auteurs connus', async () => {
    const byFamily = (await journal('?action=compte.')).entries;
    assert.ok(byFamily.length >= 5 && byFamily.every((e) => e.action.startsWith('compte.')));
    const byAna = (await journal(`?actor=${uid.ana}`)).entries;
    assert.ok(byAna.length >= 3 && byAna.every((e) => e.actor_id === uid.ana));
    const text = (await journal('?q=portable-labo')).entries;
    assert.deepEqual(text.map((e) => e.action), ['machine.code_enrolement']);
    const p1 = await journal('?limit=5');
    assert.equal(p1.entries.length, 5);
    assert.equal(p1.next, p1.entries[4].id);
    const p2 = await journal(`?limit=5&before=${p1.next}`);
    assert.ok(p2.entries[0].id < p1.entries[4].id, 'la page suivante continue');
    assert.ok(p1.actors.some((a) => a.id === uid.admin && a.name === 'Alice Admin'));
  });

  it('en direct : chaque entrée part aux admins, pas aux autres', async () => {
    const listen = async (token: string) => {
      const ws = new WebSocket(`${wsBase}/ws/client?token=${token}`);
      const got: any[] = [];
      ws.on('message', (raw) => got.push(JSON.parse(raw.toString())));
      await new Promise((r) => ws.once('message', r));
      return { ws, got };
    };
    const a = await listen(tok.admin), u = await listen(tok.ana);
    await api('/api/v1/settings', { method: 'PATCH', token: tok.admin, body: { user_enroll: false } });
    await sleep(150);
    assert.ok(a.got.some((m) => m.type === 'audit.created' && m.entry.action === 'reglages.modifies'));
    assert.ok(!u.got.some((m) => m.type === 'audit.created'));
    a.ws.close();
    u.ws.close();
  });

  it('diff : champs changés seuls, secrets retirés, longs textes réduits', () => {
    assert.deepEqual(diff({ a: 1, b: 2 }, { a: 1, b: 3 }), { before: { b: 2 }, after: { b: 3 } });
    assert.deepEqual(diff({ a: 1 }, { a: 1 }), { before: null, after: null });
    assert.deepEqual(diff(null, { name: 'x', password: 'p', machine_token: 't', token_hash: 'h', tokens_per_day: 5 }), { before: null, after: { name: 'x', tokens_per_day: 5 } });
    const long = 'x'.repeat(500);
    assert.deepEqual(diff({ prompt: long }, { prompt: `${long}y` }), { before: { prompt: '(500 caractères)' }, after: { prompt: '(501 caractères)' } });
  });
});

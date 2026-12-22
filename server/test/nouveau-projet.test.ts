// Nouveau projet sans dépôt existant (RG_33_16 à RG_33_19) : premier commit du dépôt vide confié à un runner (protocole 4),
// gabarits de la pile, état du dépôt, relance, dépôt gardé tel quel, sujet « Cadrer le projet ».
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { type App, buildApp } from '../src/app.ts';
import { client, connectRunner, type FakeRunner, PWD, sleep } from './helpers.ts';

let app: App;
let api: ReturnType<typeof client>;
let ws = '';
const tok: Record<string, string> = {};
const uid: Record<string, string> = {};
const runners: FakeRunner[] = [];

const project = async (id: string) => (await api(`/api/v1/projects/${id}`, { token: tok.sup })).json.project;
const until = async (pred: () => Promise<boolean>, ms = 3000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await pred()) return true;
    await sleep(40);
  }
  return false;
};
const runner = async (uuid: string, protocol = 4) => {
  const join_ = (await api('/api/v1/machines/enrollments', { token: tok.admin, body: {} })).json.token;
  const r = await connectRunner(ws, join_, uuid, ['ollama'], 2, '2.43.0', { protocol });
  runners.push(r);
  return r;
};
const nouveau = (id: string, stack = 'node') => ({
  id,
  name: `Projet ${id}`,
  description: 'Un outil de suivi des cargaisons.',
  repo_url: `git@github.com:mcgivrer/${id}.git`,
  members: [uid.ana],
  personas: ['camille', 'lea'],
  repo_init: { stack },
});

describe('nouveau projet : dépôt vide initialisé par un runner', () => {
  before(async () => {
    app = await buildApp({ dataDir: ':memory:', webDir: null, port: 0, host: '127.0.0.1' });
    await app.fastify.listen({ host: '127.0.0.1', port: 0 });
    const port = (app.fastify.server.address() as { port: number }).port;
    api = client(`http://127.0.0.1:${port}`);
    ws = `ws://127.0.0.1:${port}`;
    await api('/api/v1/setup', { body: { email: 'admin@exemple.fr', name: 'Admin', password: PWD } });
    tok.admin = (await api('/api/v1/auth/login', { body: { email: 'admin@exemple.fr', password: PWD } })).json.token;
    for (const [k, role, name] of [['sup', 'superviseur', 'Sophie Martin'], ['ana', 'user', 'Ana']] as const) {
      uid[k] = (await api('/api/v1/users', { token: tok.admin, body: { email: `${k}@exemple.fr`, name, role, password: PWD } })).json.user.id;
      tok[k] = (await api('/api/v1/auth/login', { body: { email: `${k}@exemple.fr`, password: PWD } })).json.token;
    }
    const all = (await api('/api/v1/personas', { token: tok.admin })).json.personas;
    for (const id of ['camille', 'lea']) {
      const p = all.find((x: any) => x.id === id);
      await api(`/api/v1/personas/${id}`, { method: 'PUT', token: tok.admin, body: { ...p, provider: 'ollama', model: null } });
    }
  });
  after(async () => {
    for (const r of runners) r.ws.close();
    await app.close();
  });

  it('RG_33_16 : sans machine, le nouveau projet attend son premier commit ; pile contrôlée ; un dépôt existant reste « prêt »', async () => {
    assert.equal((await api('/api/v1/projects', { token: tok.sup, body: nouveau('mauvaise-pile', 'cobol') })).status, 400);
    const r = await api('/api/v1/projects', { token: tok.sup, body: nouveau('cargo') });
    assert.equal(r.status, 201);
    assert.equal(r.json.project.repo_state, 'a-initialiser');
    assert.equal(r.json.project.repo_stack, 'node');
    assert.match(r.json.project.repo_note, /En attente d’une machine/);
    const ex = await api('/api/v1/projects', { token: tok.sup, body: { ...nouveau('existant'), repo_init: undefined } });
    assert.equal(ex.json.project.repo_state, 'pret');
    assert.equal(ex.json.project.repo_stack, null);
    // L'explorateur n'a rien à lire tant que la branche principale n'existe pas.
    const b = await api('/api/v1/projects/cargo/repo/branches', { token: tok.sup });
    assert.equal(b.status, 409);
    assert.equal(b.json.error, 'repo_not_ready');
  });

  it('RG_33_17 : un runner en protocole 3 ne reçoit rien ; un runner en protocole 4 reçoit les gabarits de la pile', async () => {
    const v3 = await runner('33333333-3333-4333-8333-333333333333', 3);
    await sleep(200);
    assert.equal(v3.inbox.filter((m) => m.type === 'repo.init').length, 0);
    assert.equal((await project('cargo')).repo_state, 'a-initialiser');
    v3.ws.close(); // la suite n'a besoin que de machines en protocole 4

    const v4 = await runner('44444444-4444-4444-8444-444444444444');
    const m = await v4.next((x) => x.type === 'repo.init');
    assert.equal(m.project_id, 'cargo');
    assert.equal(m.repo_url, 'git@github.com:mcgivrer/cargo.git');
    assert.equal(m.main_branch, 'main');
    assert.deepEqual(m.author, { name: 'Sophie Martin', email: 'sup@exemple.fr' });
    assert.match(m.message, /Initialisation de Projet cargo/);
    const f = Object.fromEntries(m.files.map((x: any) => [x.path, x]));
    assert.deepEqual(Object.keys(f).sort(), ['.gitignore', '.stt/check', '.stt/check.cmd', 'AGENTS.md', 'CLAUDE.md', 'README.md']);
    assert.match(f['README.md'].content, /^# Projet cargo\n\nUn outil de suivi des cargaisons\./);
    assert.match(f['README.md'].content, /fusion dans `main` : npm ci puis npm test/);
    assert.match(f['AGENTS.md'].content, /ne pousse jamais sur `main`/);
    assert.match(f['AGENTS.md'].content, /Node\.js et TypeScript/);
    assert.match(f['CLAUDE.md'].content, /^@AGENTS\.md$/m);
    assert.match(f['.gitignore'].content, /^\.env$/m);
    assert.match(f['.gitignore'].content, /^node_modules\/$/m);
    assert.equal(f['.stt/check'].executable, true);
    assert.match(f['.stt/check'].content, /^#!\/bin\/sh/);
    assert.match(f['.stt/check'].content, /npm test/);
    assert.equal(f['.stt/check.cmd'].executable, false);
    assert.match(f['.stt/check.cmd'].content, /\r\n/);
    assert.doesNotMatch(f['.stt/check.cmd'].content, /[^\r]\n/);
    assert.doesNotMatch(JSON.stringify(m.files), /\{\{\w+\}\}/, 'toutes les variables des gabarits sont remplies');
    const p = await project('cargo');
    assert.equal(p.repo_state, 'en-cours');
    assert.match(p.repo_note, /Premier commit confié à runner-4444/);

    // RG_33_19 : premier commit poussé, le dépôt est prêt ; le sujet « Cadrer le projet » attend le superviseur.
    v4.ws.send(JSON.stringify({ type: 'repo.init.result', req_id: m.req_id, status: 'initialized', head: 'a'.repeat(40), output: '' }));
    assert.ok(await until(async () => (await project('cargo')).repo_state === 'pret'));
    assert.match((await project('cargo')).repo_note, /Premier commit aaaaaaaaaaaa poussé par runner-4444/);
    const sujets = (await api('/api/v1/sujets?project=cargo', { token: tok.sup })).json.sujets;
    const s = sujets.find((x: any) => x.title === 'Cadrer le projet');
    assert.ok(s, 'sujet « Cadrer le projet » créé');
    assert.equal(s.assignee_id, uid.sup);
    assert.equal(s.priority, 'haute');
    assert.match(s.description, /Camille/);
    const n = (await api('/api/v1/notifications', { token: tok.sup })).json.notifications.find((x: any) => x.kind === 'projet.depot');
    assert.equal(n.title, 'Dépôt de Projet cargo initialisé');
    assert.equal(n.link.sujet_id, s.id);
    const audit = (await api('/api/v1/audit?action=projet.depot-initialise', { token: tok.admin })).json.entries;
    assert.equal(audit.length, 1);
    assert.equal(audit[0].actor_id, null);
  });

  it('RG_33_18 : un dépôt qui n’est pas vide n’est pas touché ; relancer ou le garder tel quel, par le superviseur', async () => {
    const r = await api('/api/v1/projects', { token: tok.sup, body: nouveau('plein', 'rust') });
    assert.equal(r.status, 201);
    const v4 = runners.find((x) => x.uuid.startsWith('4444'))!;
    const m = await v4.next((x) => x.type === 'repo.init' && x.project_id === 'plein');
    assert.match(m.files.find((x: any) => x.path === '.stt/check').content, /cargo test/);
    v4.ws.send(JSON.stringify({ type: 'repo.init.result', req_id: m.req_id, status: 'not_empty', head: null, output: 'le dépôt contient déjà : refs/heads/main' }));
    assert.ok(await until(async () => (await project('plein')).repo_state === 'echec'));
    assert.match((await project('plein')).repo_note, /n’est pas vide \(refs\/heads\/main\)/);
    assert.ok((await api('/api/v1/notifications', { token: tok.sup })).json.notifications.some((x: any) => x.title === 'Dépôt de Projet plein non initialisé'));

    assert.equal((await api('/api/v1/projects/plein/repo/init', { token: tok.ana, body: { action: 'retry' } })).status, 403);
    assert.equal((await api('/api/v1/projects/plein/repo/init', { token: tok.sup, body: { action: 'ailleurs' } })).status, 400);
    const retry = await api('/api/v1/projects/plein/repo/init', { token: tok.sup, body: { action: 'retry' } });
    assert.equal(retry.json.project.repo_state, 'en-cours');
    const m2 = await v4.next((x) => x.type === 'repo.init' && x.project_id === 'plein');
    v4.ws.send(JSON.stringify({ type: 'repo.init.result', req_id: m2.req_id, status: 'error', head: null, output: 'git push : Permission denied (publickey).' }));
    assert.ok(await until(async () => (await project('plein')).repo_state === 'echec'));
    assert.match((await project('plein')).repo_note, /Permission denied/);
    // Un résultat périmé (déjà traité) ne change plus rien.
    v4.ws.send(JSON.stringify({ type: 'repo.init.result', req_id: m2.req_id, status: 'initialized', head: 'b'.repeat(40), output: '' }));
    await sleep(150);
    assert.equal((await project('plein')).repo_state, 'echec');

    const keep = await api('/api/v1/projects/plein/repo/init', { token: tok.sup, body: { action: 'keep' } });
    assert.equal(keep.json.project.repo_state, 'pret');
    assert.match(keep.json.project.repo_note, /gardé tel quel par Sophie Martin/);
    assert.equal((await api('/api/v1/projects/plein/repo/init', { token: tok.sup, body: { action: 'retry' } })).status, 409);
    const audit = (await api('/api/v1/audit?action=projet.', { token: tok.admin })).json.entries.map((e: any) => e.action);
    assert.ok(audit.includes('projet.depot-relance') && audit.includes('projet.depot-garde'), audit.join(', '));
    // Pas de « Cadrer le projet » pour un dépôt gardé tel quel : il a déjà son histoire.
    assert.ok(!(await api('/api/v1/sujets?project=plein', { token: tok.sup })).json.sujets.some((x: any) => x.title === 'Cadrer le projet'));
  });

  it('RG_33_17 : la machine part pendant le premier commit, une autre le reprend ; sans dépôt, les personas travaillent sans copie', async () => {
    const v4 = runners.find((x) => x.uuid.startsWith('4444'))!;
    await api('/api/v1/projects', { token: tok.sup, body: nouveau('relais', 'python') });
    await v4.next((x) => x.type === 'repo.init' && x.project_id === 'relais');
    // Un message à une persona du projet pendant ce temps : son exécution part sans worktree.
    const th = (await api('/api/v1/projects/relais/threads', { token: tok.ana, body: { persona_id: 'lea' } })).json.thread;
    await api(`/api/v1/threads/${th.id}/messages`, { token: tok.ana, body: { text: 'Bonjour Léa.' } });
    const start = await v4.start('lea');
    assert.equal(start.workspace, null);

    v4.ws.close();
    assert.ok(await until(async () => (await project('relais')).repo_state === 'a-initialiser'));
    assert.match((await project('relais')).repo_note, /La machine qui faisait le premier commit est partie/);
    const other = await runner('55555555-5555-4555-8555-555555555555');
    const m = await other.next((x) => x.type === 'repo.init' && x.project_id === 'relais');
    assert.match(m.files.find((x: any) => x.path === '.gitignore').content, /__pycache__/);
    other.ws.send(JSON.stringify({ type: 'repo.init.result', req_id: m.req_id, status: 'initialized', head: 'c'.repeat(40), output: '' }));
    assert.ok(await until(async () => (await project('relais')).repo_state === 'pret'));
    // Dépôt prêt : la copie de lecture du fil revient.
    await api(`/api/v1/threads/${th.id}/messages`, { token: tok.ana, body: { text: 'Et maintenant ?' } });
    const again = await other.start('lea', 'Et maintenant');
    assert.equal(again.workspace?.mode, 'read');
    assert.equal(again.workspace?.repo_url, 'git@github.com:mcgivrer/relais.git');
  });
});

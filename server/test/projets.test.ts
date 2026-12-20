// Lot S1 : projets (RG_33) et sujets (RG_36).
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { WebSocket } from 'ws';
import { type App, buildApp } from '../src/app.ts';

let app: App;
let base: string;

const api = async (path: string, init: { method?: string; token?: string; body?: unknown } = {}) => {
  const res = await fetch(base + path, {
    method: init.method ?? (init.body ? 'POST' : 'GET'),
    headers: { 'content-type': 'application/json', ...(init.token ? { authorization: `Bearer ${init.token}` } : {}) },
    body: init.body ? JSON.stringify(init.body) : undefined,
  });
  const text = await res.text();
  return { status: res.status, json: text ? JSON.parse(text) : null };
};

const PWD = 'Un-mot-de-passe-solide-42';
const tok: Record<string, string> = {};
const uid: Record<string, string> = {};

describe('lot S1 : projets et sujets', () => {
  before(async () => {
    app = await buildApp({ dataDir: ':memory:', webDir: null, port: 0, host: '127.0.0.1' });
    await app.fastify.listen({ host: '127.0.0.1', port: 0 });
    base = `http://127.0.0.1:${(app.fastify.server.address() as { port: number }).port}`;
    await api('/api/v1/setup', { body: { email: 'admin@exemple.fr', name: 'Admin', password: PWD } });
    tok.admin = (await api('/api/v1/auth/login', { body: { email: 'admin@exemple.fr', password: PWD } })).json.token;
    for (const [k, role] of [['sup', 'superviseur'], ['sup2', 'superviseur'], ['ana', 'user'], ['bob', 'user'], ['eve', 'user']] as const) {
      const r = await api('/api/v1/users', { token: tok.admin, body: { email: `${k}@exemple.fr`, name: k[0].toUpperCase() + k.slice(1), role, password: PWD } });
      uid[k] = r.json.user.id;
      tok[k] = (await api('/api/v1/auth/login', { body: { email: `${k}@exemple.fr`, password: PWD } })).json.token;
    }
    uid.admin = (await api('/api/v1/auth/me', { token: tok.admin })).json.user.id;
  });
  after(async () => {
    await app.close();
  });

  const projet = { id: 'stt-moteur', name: 'Moteur STT', repo_url: 'git@github.com:mcgivrer/stt.git', members: [] as string[], personas: ['camille', 'lea'] };

  it('RG_33_01 / RG_33_03 : création réservée aux superviseurs et admins, champs contrôlés', async () => {
    assert.equal((await api('/api/v1/projects', { token: tok.ana, body: projet })).status, 403);
    assert.equal((await api('/api/v1/projects', { token: tok.sup, body: { ...projet, id: 'Moteur STT' } })).status, 400);
    assert.equal((await api('/api/v1/projects', { token: tok.sup, body: { ...projet, repo_url: 'ftp://x' } })).status, 400);
    assert.equal((await api('/api/v1/projects', { token: tok.sup, body: { ...projet, personas: ['inconnue'] } })).status, 400);
    assert.equal((await api('/api/v1/projects', { token: tok.sup, body: { ...projet, description: 'x'.repeat(201) } })).status, 400);
    const ok = await api('/api/v1/projects', { token: tok.sup, body: { ...projet, description: 'Le moteur de simulation.', members: [uid.ana, uid.bob] } });
    assert.equal(ok.status, 201);
    assert.equal(ok.json.project.description, 'Le moteur de simulation.');
    assert.equal(ok.json.project.supervisor_id, uid.sup);
    assert.equal(ok.json.project.main_branch, 'main');
    assert.equal((await api('/api/v1/projects', { token: tok.sup, body: projet })).status, 409);
  });

  it('annuaire des comptes actifs pour choisir les membres : superviseurs et admins', async () => {
    const d = await api('/api/v1/users/directory', { token: tok.sup });
    assert.equal(d.status, 200);
    assert.ok(d.json.users.some((u: any) => u.id === uid.ana && u.name === 'Ana' && u.role === 'user' && !('email' in u)));
    assert.equal((await api('/api/v1/users/directory', { token: tok.ana })).status, 403);
    const p = await api('/api/v1/projects/stt-moteur', { method: 'PATCH', token: tok.sup, body: { description: 'Moteur et physique.' } });
    assert.equal(p.json.project.description, 'Moteur et physique.');
  });

  it('RG_33_02 : chacun ne voit que ses projets', async () => {
    assert.deepEqual((await api('/api/v1/projects', { token: tok.ana })).json.projects.map((p: any) => p.id), ['stt-moteur']);
    assert.equal((await api('/api/v1/projects', { token: tok.eve })).json.projects.length, 0);
    assert.equal((await api('/api/v1/projects/stt-moteur', { token: tok.eve })).status, 404);
    assert.equal((await api('/api/v1/projects/stt-moteur', { token: tok.sup2 })).status, 404);
    const seen = await api('/api/v1/projects/stt-moteur', { token: tok.admin });
    assert.equal(seen.status, 200);
    assert.equal(seen.json.lead, 'camille');
    assert.deepEqual(seen.json.people.map((x: any) => x.name).sort(), ['Ana', 'Bob', 'Sup']);
  });

  it('RG_33_03 : seul le superviseur ou un admin gère ; seul un admin change le superviseur', async () => {
    assert.equal((await api('/api/v1/projects/stt-moteur', { method: 'PATCH', token: tok.ana, body: { name: 'X' } })).status, 403);
    assert.equal((await api('/api/v1/projects/stt-moteur', { method: 'PATCH', token: tok.sup, body: { supervisor_id: uid.sup2 } })).status, 403);
    const r = await api('/api/v1/projects/stt-moteur', { method: 'PATCH', token: tok.sup, body: { name: 'Moteur de STT' } });
    assert.equal(r.json.project.name, 'Moteur de STT');
  });

  it("RG_33_02 : les événements d'un projet ne vont qu'aux comptes qui le voient", async () => {
    const wsBase = base.replace('http', 'ws');
    const listen = async (t: string) => {
      const ws = new WebSocket(`${wsBase}/ws/client?token=${t}`);
      const got: any[] = [];
      ws.on('message', (raw) => got.push(JSON.parse(raw.toString())));
      await new Promise((r) => ws.once('open', r));
      return { ws, got };
    };
    const ana = await listen(tok.ana);
    const eve = await listen(tok.eve);
    await api('/api/v1/projects/stt-moteur', { method: 'PATCH', token: tok.sup, body: { name: 'Moteur STT' } });
    await new Promise((r) => setTimeout(r, 150));
    assert.ok(ana.got.some((m) => m.type === 'project.updated' && m.project.name === 'Moteur STT'));
    assert.ok(!eve.got.some((m) => m.type === 'project.updated'));
    ana.ws.close();
    eve.ws.close();
  });

  it("RG_33_04 : seules les personas de l'équipe répondent dans les fils du projet", async () => {
    assert.equal((await api('/api/v1/projects/stt-moteur/threads', { token: tok.ana, body: { persona_id: 'oscar' } })).status, 400);
    const th = (await api('/api/v1/projects/stt-moteur/threads', { token: tok.ana, body: { persona_id: 'lea' } })).json.thread;
    assert.equal(th.kind, 'direct');
    // Même persona, même compte : le même fil revient.
    assert.equal((await api('/api/v1/projects/stt-moteur/threads', { token: tok.ana, body: { persona_id: 'lea' } })).json.thread.id, th.id);
    const posted = await api(`/api/v1/threads/${th.id}/messages`, { token: tok.ana, body: { text: '@oscar un avis ?' } });
    assert.equal(posted.json.runs.length, 0);
    assert.match(posted.json.errors[0], /ne fait pas partie de l’équipe/);
    // Le fil privé d'Ana reste invisible à Bob.
    assert.equal((await api(`/api/v1/threads/${th.id}/messages`, { token: tok.bob })).status, 404);
  });

  it('fil de réunion : un seul par projet, lisible par tous ses membres', async () => {
    const a = (await api('/api/v1/projects/stt-moteur/threads', { token: tok.ana, body: { kind: 'reunion' } })).json.thread;
    const b = (await api('/api/v1/projects/stt-moteur/threads', { token: tok.bob, body: { kind: 'reunion' } })).json.thread;
    assert.equal(a.id, b.id);
    await api(`/api/v1/threads/${a.id}/messages`, { token: tok.ana, body: { text: '@lea point du jour ?' } });
    const msgs = (await api(`/api/v1/threads/${a.id}/messages`, { token: tok.bob })).json.messages;
    assert.equal(msgs[0].text, '@lea point du jour ?');
    assert.equal((await api(`/api/v1/threads/${a.id}/messages`, { token: tok.eve })).status, 404);
    const listed = (await api('/api/v1/projects/stt-moteur/threads', { token: tok.bob })).json.threads.map((t: any) => t.kind);
    assert.deepEqual(listed, ['reunion']); // le fil privé d'Ana n'apparaît pas
  });

  it('RG_30_13 / RG_21_01 : sans mention, la cheffe de projet répond en réunion ; effort libre ; liste des fils', async () => {
    const reunion = (await api('/api/v1/projects/stt-moteur/threads', { token: tok.bob, body: { kind: 'reunion' } })).json.thread;
    const asked = await api(`/api/v1/threads/${reunion.id}/messages`, { token: tok.bob, body: { text: 'Où en est-on ?' } });
    assert.deepEqual(asked.json.errors, []);
    assert.deepEqual(asked.json.runs.map((r: any) => r.persona_id), ['camille']);
    // `!high` sans mention vaut pour la persona du fil privé, dans ses bornes, et ne part pas dans le prompt.
    const th = (await api('/api/v1/projects/stt-moteur/threads', { token: tok.ana, body: { persona_id: 'lea' } })).json.thread;
    const fast = await api(`/api/v1/threads/${th.id}/messages`, { token: tok.ana, body: { text: 'Relis le README !high' } });
    assert.equal(fast.json.runs[0].effort, 'high');
    assert.equal((await api(`/api/v1/runs/${fast.json.runs[0].id}`, { token: tok.ana })).json.run.prompt, 'Relis le README');
    const over = await api(`/api/v1/threads/${th.id}/messages`, { token: tok.ana, body: { text: 'Encore !max' } });
    assert.equal(over.json.runs.length, 0);
    assert.match(over.json.errors[0], /hors des bornes/);
    // La liste des fils dit combien de messages, le dernier, et les exécutions encore en cours (ici en file).
    const listed = (await api('/api/v1/projects/stt-moteur/threads', { token: tok.ana })).json.threads;
    const mine = listed.find((t: any) => t.id === th.id);
    assert.ok(mine.messages >= 3 && mine.last_at > 0);
    assert.ok(mine.active_runs.some((r: any) => r.id === fast.json.runs[0].id && r.status === 'queued' && !('prompt' in r)));
    assert.ok(listed.find((t: any) => t.kind === 'reunion').active_runs.some((r: any) => r.persona_id === 'camille'));
  });

  it('consommation du compte connecté (« Ma consommation du jour »)', async () => {
    const r = await api(`/api/v1/usage/me?since=${Date.now() - 3600_000}`, { token: tok.ana });
    assert.equal(r.status, 200);
    assert.deepEqual(Object.keys(r.json).sort(), ['cost_usd', 'machine_ms', 'runs', 'since', 'tokens']);
    assert.equal(r.json.runs, 0); // rien de fini : les exécutions attendent une machine
    assert.equal((await api('/api/v1/usage', { token: tok.ana })).status, 403);
  });

  let sujetId = '';
  it('RG_36_02 : un membre crée un sujet pour lui-même ; assigner à un autre revient au superviseur', async () => {
    assert.equal((await api('/api/v1/sujets', { token: tok.eve, body: { project_id: 'stt-moteur', title: 'X' } })).status, 404);
    assert.equal((await api('/api/v1/sujets', { token: tok.ana, body: { project_id: 'stt-moteur', title: 'X', assignee_id: uid.bob } })).status, 403);
    assert.equal((await api('/api/v1/sujets', { token: tok.sup, body: { project_id: 'stt-moteur', title: 'X', assignee_id: uid.eve } })).status, 400);
    const mine = await api('/api/v1/sujets', { token: tok.ana, body: { project_id: 'stt-moteur', title: 'Brancher Mistral Vibe', priority: 'haute' } });
    assert.equal(mine.status, 201);
    assert.equal(mine.json.sujet.state, 'a-cadrer');
    assert.equal(mine.json.sujet.waiting, true);
    sujetId = mine.json.sujet.id;
    const forBob = await api('/api/v1/sujets', { token: tok.sup, body: { project_id: 'stt-moteur', title: 'Tests de contrat Codex', assignee_id: uid.bob } });
    assert.equal(forBob.status, 201);
  });

  it("RG_36_03 / RG_36_04 : visibilité et liste par défaut (sujets ouverts du compte)", async () => {
    assert.deepEqual((await api('/api/v1/sujets', { token: tok.ana })).json.sujets.map((s: any) => s.title), ['Brancher Mistral Vibe']);
    assert.deepEqual((await api('/api/v1/sujets', { token: tok.bob })).json.sujets.map((s: any) => s.title), ['Tests de contrat Codex']);
    assert.equal((await api(`/api/v1/sujets/${sujetId}`, { token: tok.bob })).status, 404); // ni assigné, ni créateur, ni superviseur
    assert.equal((await api('/api/v1/sujets?assignee=all', { token: tok.sup })).json.sujets.length, 2);
    assert.equal((await api('/api/v1/sujets?assignee=all&q=vibe', { token: tok.admin })).json.sujets.length, 1);
  });

  it('RG_36_06 : la personne assignée ouvre le cadrage avec la cheffe de projet', async () => {
    assert.equal((await api(`/api/v1/sujets/${sujetId}/cadrage`, { method: 'POST', token: tok.sup })).status, 403);
    const opened = await api(`/api/v1/sujets/${sujetId}/cadrage`, { method: 'POST', token: tok.ana });
    assert.equal(opened.status, 201);
    assert.equal(opened.json.thread.persona_id, 'camille');
    const msgs = (await api(`/api/v1/threads/${opened.json.thread.id}/messages`, { token: tok.ana })).json.messages;
    assert.equal(msgs[0].from_kind, 'system');
    assert.match(msgs[0].text, /Brancher Mistral Vibe/);
    const run = app.db.prepare('SELECT persona_id, status, prompt FROM runs WHERE id = ?').get(opened.json.run_id) as any;
    assert.equal(run.persona_id, 'camille');
    assert.equal(run.status, 'queued'); // aucun runner : la demande attend
    assert.match(run.prompt, /au plus trois questions/);
    const s = (await api(`/api/v1/sujets/${sujetId}`, { token: tok.ana })).json.sujet;
    assert.equal(s.state, 'cadrage');
    assert.equal(s.cadrage_thread_id, opened.json.thread.id);
    // Deuxième clic : le même fil, sans nouvelle fiche ni nouvelle demande.
    const again = await api(`/api/v1/sujets/${sujetId}/cadrage`, { method: 'POST', token: tok.ana });
    assert.equal(again.status, 200);
    assert.equal(again.json.started, false);
  });

  it("RG_36_06 : sans cheffe de projet active dans l'équipe, le cadrage est refusé", async () => {
    await api('/api/v1/projects', { token: tok.sup, body: { id: 'sans-cp', name: 'Sans CP', repo_url: 'https://exemple.fr/r.git', members: [uid.ana], personas: ['lea'] } });
    const s = (await api('/api/v1/sujets', { token: tok.ana, body: { project_id: 'sans-cp', title: 'Seul' } })).json.sujet;
    const r = await api(`/api/v1/sujets/${s.id}/cadrage`, { method: 'POST', token: tok.ana });
    assert.equal(r.status, 409);
    assert.match(r.json.message, /cheffe de projet/);
  });

  it('RG_36_09 / RG_36_10 : réassigner, clore, rouvrir, abandonner, avec historique', async () => {
    assert.equal((await api(`/api/v1/sujets/${sujetId}`, { method: 'PATCH', token: tok.ana, body: { assignee_id: uid.bob } })).status, 403);
    const re = await api(`/api/v1/sujets/${sujetId}`, { method: 'PATCH', token: tok.sup, body: { assignee_id: uid.bob } });
    assert.equal(re.json.sujet.assignee_id, uid.bob);
    // Le cadrage d'Ana lui reste privé : pour Bob, le sujet est à cadrer.
    assert.equal(re.json.sujet.state, 'a-cadrer');
    assert.equal((await api(`/api/v1/sujets/${sujetId}`, { method: 'PATCH', token: tok.bob, body: { action: 'close' } })).json.sujet.state, 'clos');
    assert.equal((await api(`/api/v1/sujets/${sujetId}`, { method: 'PATCH', token: tok.bob, body: { action: 'close' } })).status, 409);
    assert.equal((await api(`/api/v1/sujets/${sujetId}`, { method: 'PATCH', token: tok.bob, body: { action: 'reopen' } })).json.sujet.state, 'a-cadrer');
    assert.equal((await api(`/api/v1/sujets/${sujetId}`, { method: 'PATCH', token: tok.ana, body: { action: 'abandon' } })).json.sujet.state, 'abandonne');
    const h = (await api(`/api/v1/sujets/${sujetId}`, { token: tok.sup })).json.history.map((x: any) => x.what);
    assert.deepEqual(h, ['Sujet créé', 'Cadrage ouvert avec la cheffe de projet', 'Réassigné à Bob', 'Sujet clos', 'Sujet rouvert', 'Sujet abandonné']);
  });

  it('RG_33_10 / RG_33_03 : projet archivé en lecture seule, restaurable, supprimé par un admin seulement', async () => {
    const reunion = (await api('/api/v1/projects/stt-moteur/threads', { token: tok.ana, body: { kind: 'reunion' } })).json.thread;
    assert.equal((await api('/api/v1/projects/stt-moteur', { method: 'DELETE', token: tok.admin })).status, 409);
    assert.equal((await api('/api/v1/projects/stt-moteur', { method: 'PATCH', token: tok.sup, body: { status: 'archive' } })).json.project.status, 'archive');
    assert.equal((await api(`/api/v1/threads/${reunion.id}/messages`, { token: tok.ana, body: { text: '@lea encore' } })).status, 409);
    assert.equal((await api('/api/v1/sujets', { token: tok.ana, body: { project_id: 'stt-moteur', title: 'Y' } })).status, 409);
    assert.equal((await api('/api/v1/projects/stt-moteur', { method: 'PATCH', token: tok.sup, body: { name: 'Z' } })).status, 409);
    // Les fils restent lisibles.
    assert.equal((await api(`/api/v1/threads/${reunion.id}/messages`, { token: tok.bob })).status, 200);
    assert.equal((await api('/api/v1/projects/stt-moteur', { method: 'DELETE', token: tok.sup })).status, 403);
    assert.equal((await api('/api/v1/projects/stt-moteur', { method: 'PATCH', token: tok.sup, body: { status: 'actif' } })).json.project.status, 'actif');
    await api('/api/v1/projects/stt-moteur', { method: 'PATCH', token: tok.sup, body: { status: 'archive' } });
    assert.equal((await api('/api/v1/projects/stt-moteur', { method: 'DELETE', token: tok.admin })).status, 200);
    assert.equal((await api('/api/v1/projects/stt-moteur', { token: tok.admin })).status, 404);
    const left = app.db.prepare("SELECT COUNT(*) AS n FROM threads WHERE project_id = 'stt-moteur'").get() as { n: number };
    assert.equal(left.n, 0);
  });
});

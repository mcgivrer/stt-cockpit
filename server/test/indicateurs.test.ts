// Lot « indicateurs » : temps humain par type et par lot (actif, revue, saisie manuelle ; RG_26_05, RG_26_09), attentes de
// décision (plan, question d'une persona, revue), et par lot la charge estimée, le levier (RG_26_10), les temps machine
// et écoulé (RG_26_08) et le taux de reprise (RG_26_11).
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { type App, buildApp } from '../src/app.ts';
import { MIGRATIONS, openDb } from '../src/db.ts';
import { client, connectRunner, type FakeRunner, PWD, sleep } from './helpers.ts';

let app: App;
let api: ReturnType<typeof client>;
let runner: FakeRunner;
const tok: Record<string, string> = {};
const uid: Record<string, string> = {};

const json = (o: unknown) => `Voici.\n\n\`\`\`json\n${JSON.stringify(o, null, 1)}\n\`\`\``;
const report = (task_id: string, status = 'done') => ({ task_id, status, summary: `${task_id} : ${status}.`, files_changed: [], tests: [], decisions: [], open_questions: [], handoffs: [], next_steps: [], review: null });
const task = (id: string, assignee: string, estimate: number, needs_review = false) => ({
  id, title: `Tâche ${id}`, brief: `Brief de ${id}.`, acceptance: [`${id} livrée`], assignee, effort: 'medium', depends_on: [], estimate_human_h: estimate, needs_review,
});
const PLAN = {
  lot: { id: 'L1', title: 'Mesures', goal: 'Mesurer le levier.', is_new: true },
  summary: 'Trois tâches.',
  tasks: [task('T1', 'hugo', 2, true), task('T2', 'yann', 1.5), task('T3', 'remi', 0)],
  risks: [],
  questions_for_dp: [],
};

/** Un battement de 15 s, toujours entier (le précédent du compte est oublié). */
async function beat(who: string, body: Record<string, unknown>) {
  (app.usage as unknown as { lastBeat: Map<string, number> }).lastBeat.clear();
  return (await api('/api/v1/usage/heartbeat', { token: tok[who], body })).json;
}
const board = async (who = 'admin', scope = 'stt') => (await api(`/api/v1/usage/board?scope=${scope}&days=30`, { token: tok[who] })).json;
const tasks = async () => Object.fromEntries((await api('/api/v1/projects/stt/tasks', { token: tok.ana })).json.tasks.map((t: any) => [t.code, t]));

describe('lot indicateurs : temps humain, attentes de décision, levier, reprises', () => {
  before(async () => {
    app = await buildApp({ dataDir: ':memory:', webDir: null, port: 0, host: '127.0.0.1' });
    await app.fastify.listen({ host: '127.0.0.1', port: 0 });
    const port = (app.fastify.server.address() as { port: number }).port;
    api = client(`http://127.0.0.1:${port}`);
    await api('/api/v1/setup', { body: { email: 'admin@exemple.fr', name: 'Admin', password: PWD } });
    tok.admin = (await api('/api/v1/auth/login', { body: { email: 'admin@exemple.fr', password: PWD } })).json.token;
    for (const [k, role] of [['sup', 'superviseur'], ['ana', 'user'], ['eve', 'user']] as const) {
      uid[k] = (await api('/api/v1/users', { token: tok.admin, body: { email: `${k}@exemple.fr`, name: k[0].toUpperCase() + k.slice(1), role, password: PWD } })).json.user.id;
      tok[k] = (await api('/api/v1/auth/login', { body: { email: `${k}@exemple.fr`, password: PWD } })).json.token;
    }
    const all = (await api('/api/v1/personas', { token: tok.admin })).json.personas;
    for (const id of ['camille', 'hugo', 'yann', 'remi']) {
      const p = all.find((x: any) => x.id === id);
      await api(`/api/v1/personas/${id}`, { method: 'PUT', token: tok.admin, body: { ...p, provider: 'ollama', model: null } });
    }
    await api('/api/v1/projects', { token: tok.sup, body: { id: 'stt', name: 'STT', repo_url: 'https://exemple.fr/stt.git', members: [uid.ana], personas: ['camille', 'hugo', 'yann', 'remi'] } });
    await api('/api/v1/projects', { token: tok.sup, body: { id: 'autre', name: 'Autre', repo_url: 'https://exemple.fr/autre.git', members: [], personas: ['camille'] } });
    const join_ = (await api('/api/v1/machines/enrollments', { token: tok.admin, body: {} })).json.token;
    runner = await connectRunner(`ws://127.0.0.1:${port}`, join_, '44444444-4444-4444-8444-444444444444', ['ollama'], 8);
  });
  after(async () => {
    runner?.ws.close();
    await app.close();
  });

  let cadrage = '';
  let planId = '';
  let lotId = '';
  it('question d’une persona, puis plan : relu (revue), puis validé ; le temps du plan passe sur son lot', async () => {
    const sujet = (await api('/api/v1/sujets', { token: tok.ana, body: { project_id: 'stt', title: 'Mesures' } })).json.sujet.id;
    cadrage = (await api(`/api/v1/sujets/${sujet}/cadrage`, { method: 'POST', token: tok.ana })).json.thread.id;
    // Camille pose d'abord une question, sur une carte.
    const s1 = await runner.start('camille');
    runner.end(s1.run_id, 'Une question.\n```card\n{"kind": "decision", "title": "Cible ?", "text": "Laquelle ?", "actions": [{"label": "Linux", "act": "choose", "arg": "Linux d’abord."}]}\n```');
    await sleep(120);
    const q = (await api(`/api/v1/threads/${cadrage}/messages`, { token: tok.ana })).json.messages.filter((m: any) => m.meta?.cards).at(-1);
    await sleep(30);
    assert.equal((await api(`/api/v1/messages/${q.id}/cards/0`, { token: tok.ana, body: { action: 0 } })).status, 200);
    const s2 = await runner.start('camille', 'Linux d’abord');
    runner.end(s2.run_id, json(PLAN));
    await sleep(150);
    planId = (await api(`/api/v1/threads/${cadrage}/messages`, { token: tok.ana })).json.messages.at(-1).meta.plan_id;
    assert.ok(planId);
    // Ana relit le plan (revue), puis passe du temps ailleurs dans le projet (actif, sans lot).
    assert.equal((await beat('ana', { project_id: 'stt', plan_id: planId, review: true })).counted_ms, 15_000);
    await beat('ana', { project_id: 'stt' });
    // Un plan d'un autre projet ne s'impute pas.
    await beat('ana', { project_id: 'stt', plan_id: 'pl-inconnu', review: true });
    const ok = await api(`/api/v1/plans/${planId}/decision`, { token: tok.ana, body: { action: 'validate' } });
    assert.equal(ok.json.plan.status, 'validee');
    lotId = ok.json.plan.lot_id;
    const b = await board();
    const onLot = b.human.filter((h: any) => h.lot === lotId);
    assert.deepEqual(onLot.map((h: any) => [h.kind, h.ms]), [['review', 15_000]], 'la relecture du plan est sur le lot');
    assert.equal(b.human.filter((h: any) => !h.lot).reduce((a: number, h: any) => a + h.ms, 0), 30_000, 'le reste : projet sans lot');
    const kinds = b.decisions.map((d: any) => d.kind).sort();
    assert.deepEqual(kinds, ['plan', 'question']);
    assert.ok(b.decisions.every((d: any) => d.n === 1 && d.wait_ms >= 0 && d.user === uid.ana));
  });

  it('revue d’un livrable renvoyée puis validée ; tâche en échec relancée : reprises et attentes de revue', async () => {
    let t = await tasks();
    const s1 = await runner.start('hugo');
    await beat('ana', { project_id: 'stt', task_id: t.T1.id });
    runner.end(s1.run_id, '', { structured: report('T1') });
    const s2 = await runner.start('yann');
    runner.end(s2.run_id, '', { structured: report('T2', 'failed') });
    const s3 = await runner.start('remi');
    runner.end(s3.run_id, '', { structured: report('T3') });
    await sleep(150);
    t = await tasks();
    assert.deepEqual([t.T1.status, t.T2.status, t.T3.status], ['en-revue', 'echec', 'terminee']);
    assert.ok(t.T1.review_asked_at, 'la revue attend un humain depuis la fin de T1');
    // Ana relit le livrable, puis le renvoie.
    await beat('ana', { project_id: 'stt', task_id: t.T1.id, review: true });
    assert.equal((await api(`/api/v1/tasks/${t.T1.id}/review`, { token: tok.ana, body: { action: 'rework', note: 'Ajoute un test.' } })).status, 200);
    const r1 = await runner.start('hugo', 'Ajoute un test');
    runner.end(r1.run_id, '', { structured: report('T1') });
    await sleep(120);
    assert.equal((await api(`/api/v1/tasks/${t.T1.id}/review`, { token: tok.ana, body: { action: 'validate' } })).json.task.status, 'terminee');
    // T2 relancée par la superviseure.
    assert.equal((await api(`/api/v1/tasks/${t.T2.id}/retry`, { token: tok.sup, body: {} })).status, 200);
    const r2 = await runner.start('yann');
    runner.end(r2.run_id, '', { structured: report('T2') });
    await sleep(150);
    t = await tasks();
    assert.deepEqual([t.T1.reworks, t.T1.retries, t.T2.reworks, t.T2.retries, t.T3.reworks], [1, 0, 0, 1, 0]);
    assert.equal(t.T1.review_asked_at, null);
    const revues = (await board()).decisions.filter((d: any) => d.kind === 'revue');
    assert.equal(revues.reduce((a: number, d: any) => a + d.n, 0), 2, 'deux réponses de revue : renvoi, puis validation');
  });

  it('RG_26_05 : saisie manuelle contrôlée, la sienne seulement', async () => {
    const bad = async (body: Record<string, unknown>, who = 'ana') => (await api('/api/v1/usage/manual', { token: tok[who], body })).status;
    const today = new Date().toISOString().slice(0, 10);
    const base = { project_id: 'stt', lot_id: lotId, day: today, minutes: 30, label: 'Réunion de lancement' };
    assert.equal(await bad({ ...base, minutes: 0 }), 400);
    assert.equal(await bad({ ...base, minutes: 721 }), 400, '12 h au plus');
    assert.equal(await bad({ ...base, minutes: 1.5 }), 400);
    assert.equal(await bad({ ...base, day: '2099-01-01' }), 400);
    assert.equal(await bad({ ...base, day: '2020-01-01' }), 400, '90 jours au plus');
    assert.equal(await bad({ ...base, label: '  ' }), 400);
    assert.equal(await bad({ ...base, project_id: 'autre' }), 404, 'projet que le compte ne voit pas');
    assert.equal(await bad({ ...base, project_id: 'autre', lot_id: lotId }, 'sup'), 400, 'lot d’un autre projet');
    const ok = await api('/api/v1/usage/manual', { token: tok.ana, body: base });
    assert.equal(ok.status, 201);
    assert.deepEqual([ok.json.entry.ms, ok.json.entry.lot_id, ok.json.entry.label], [1_800_000, lotId, 'Réunion de lancement']);
    const extra = (await api('/api/v1/usage/manual', { token: tok.ana, body: { ...base, lot_id: null, minutes: 10, label: 'Essai sur banc' } })).json.entry;
    assert.deepEqual((await api('/api/v1/usage/manual', { token: tok.ana })).json.entries.map((e: any) => e.label).sort(), ['Essai sur banc', 'Réunion de lancement']);
    assert.equal((await api('/api/v1/usage/manual', { token: tok.eve })).json.entries.length, 0);
    assert.equal((await api(`/api/v1/usage/manual/${extra.id}`, { method: 'DELETE', token: tok.eve })).status, 404, 'pas celle d’un autre');
    assert.equal((await api(`/api/v1/usage/manual/${extra.id}`, { method: 'DELETE', token: tok.ana })).status, 200);
    const m = (await board()).manual;
    assert.deepEqual(m.map((x: any) => [x.lot, x.ms, x.user]), [[lotId, 1_800_000, uid.ana]]);
  });

  it('RG_26_10, RG_26_08, RG_26_11 : par lot, charge estimée, temps humain, levier, temps machine et écoulé, reprises', async () => {
    const lot = (await board()).lots.find((l: any) => l.id === lotId);
    assert.ok(lot, 'le lot du plan est dans le tableau');
    assert.deepEqual([lot.code, lot.tasks, lot.done, lot.open], ['L1', 3, 3, 0]);
    assert.deepEqual([lot.estimate_h, lot.estimated], [3.5, 2], 'T3 estimée à 0 h ne compte pas');
    // Relecture du plan (15 s) + T1 au premier plan (15 s) + relecture de T1 (15 s) + réunion (30 min).
    assert.deepEqual([lot.human_ms, lot.review_ms, lot.manual_ms], [45_000 + 1_800_000, 30_000, 1_800_000]);
    assert.ok(Math.abs(lot.lever - (3.5 * 3_600_000) / 1_845_000) < 1e-9, `levier ${lot.lever}`);
    assert.equal(lot.machine_ms, 5 * 1000, 'cinq exécutions de 1 s');
    assert.ok(lot.elapsed_ms >= 0 && lot.elapsed_ms < 60_000);
    assert.deepEqual([lot.reworked, lot.started, lot.reworks, lot.retries], [2, 3, 1, 1]);
    assert.equal(lot.decisions, 3, 'le plan et les deux réponses de revue');
    // Un plan déjà refusé n'a pas de lot ; un lot sans temps humain mesuré n'a pas de levier.
    app.db.prepare("INSERT INTO lots (id, project_id, code, title, goal, kind, created_at) VALUES ('lot-vide', 'stt', 'L2', 'Vide', '', 'plan', ?)").run(Date.now());
    app.db
      .prepare("INSERT INTO tasks (id, project_id, lot_id, code, title, assignee, effort, status, estimate_human_h, origin, created_at, updated_at) VALUES ('tk-v', 'stt', 'lot-vide', 'X1', 'X', 'hugo', 'low', 'a-faire', 4, 'plan', ?, ?)")
      .run(Date.now(), Date.now());
    const vide = (await board()).lots.find((l: any) => l.id === 'lot-vide');
    assert.deepEqual([vide.estimate_h, vide.human_ms, vide.lever, vide.elapsed_ms, vide.started], [4, 0, null, null, 0]);
  });

  it('RG_28_04 : une utilisatrice voit les totaux de l’équipe, sans le détail des autres comptes', async () => {
    await beat('sup', { project_id: 'stt', task_id: (await tasks()).T1.id });
    const b = await board('ana');
    assert.ok(b.human.some((h: any) => h.user === null), 'le temps de la superviseure, sans son nom');
    assert.ok(b.human.every((h: any) => h.user === null || h.user === uid.ana));
    assert.ok(b.decisions.every((d: any) => d.user === null || d.user === uid.ana));
    assert.ok(b.lots.find((l: any) => l.id === lotId).human_ms > 1_845_000, 'le lot compte toute l’équipe');
    assert.equal((await api('/api/v1/usage/board?scope=autre&days=30', { token: tok.ana })).status, 404);
  });

  it('migration 16 : le temps humain et les plans tranchés d’avant sont repris', () => {
    const dir = mkdtempSync(join(tmpdir(), 'stt-mig16-'));
    try {
      const file = join(dir, 'stt.db');
      const old = openDb(file, MIGRATIONS.slice(0, 15));
      const t = Date.now();
      old.exec("INSERT INTO users (id, email, name, role, status, created_at) VALUES ('u1', 'a@b.fr', 'A', 'admin', 'actif', 0)");
      old.exec("INSERT INTO projects (id, name, repo_url, main_branch, supervisor_id, status, created_at, updated_at) VALUES ('p', 'P', 'https://x/p.git', 'main', 'u1', 'actif', 0, 0)");
      old.prepare("INSERT INTO human_time (user_id, project_id, hour, ms) VALUES ('u1', 'p', 1000, 45000)").run();
      old.prepare("INSERT INTO plans (id, project_id, thread_id, proposed_by, data, status, decided_by, decided_at, response_ms, lot_id, created_at) VALUES ('pl', 'p', 'th', 'camille', '{}', 'validee', 'u1', ?, 60000, 'lot-1', ?)").run(t, t - 60_000);
      old.close();
      const db = openDb(file);
      assert.deepEqual({ ...(db.prepare('SELECT lot_id, kind, ms FROM human_time').get() as object) }, { lot_id: '', kind: 'active', ms: 45000 });
      assert.deepEqual({ ...(db.prepare('SELECT kind, lot_id, wait_ms FROM decisions').get() as object) }, { kind: 'plan', lot_id: 'lot-1', wait_ms: 60000 });
      assert.deepEqual(Object.keys(db.prepare('SELECT reworks, retries, review_asked_at FROM tasks LIMIT 0').columns().reduce((a: any, c: any) => ({ ...a, [c.name]: 1 }), {})), ['reworks', 'retries', 'review_asked_at']);
      db.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

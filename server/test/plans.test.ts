// Lot S2 : plans, lots, tâches, dispatcher, revue, demandes directes.
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { type App, buildApp } from '../src/app.ts';
import { client, connectRunner, type FakeRunner, PWD, sleep } from './helpers.ts';

let app: App;
let api: ReturnType<typeof client>;
let runner: FakeRunner;
const tok: Record<string, string> = {};
const uid: Record<string, string> = {};

const json = (o: unknown) => `Voici.\n\n\`\`\`json\n${JSON.stringify(o, null, 1)}\n\`\`\``;
const report = (task_id: string, status = 'done', review: unknown = null) => ({
  task_id,
  status,
  summary: `${task_id} : ${status}.`,
  files_changed: [],
  tests: [],
  decisions: [],
  open_questions: [],
  handoffs: [],
  next_steps: [],
  review,
});
const task = (id: string, assignee: string, deps: string[] = [], needs_review = false) => ({
  id,
  title: `Tâche ${id}`,
  brief: `Brief de ${id}.`,
  acceptance: [`${id} livrée`],
  assignee,
  effort: 'medium',
  depends_on: deps,
  estimate_human_h: 1.5,
  needs_review,
});
const PLAN = {
  lot: { id: 'L1', title: 'Runner v0', goal: 'Un runner répond.', is_new: true },
  summary: 'Quatre tâches.',
  tasks: [task('T1', 'hugo'), task('T2', 'lea', ['T1'], true), task('T3', 'yann', ['T2']), task('T4', 'remi', ['T2'])],
  risks: [],
  questions_for_dp: [],
};

describe('lot S2 : plans, lots et tâches', () => {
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
    // Le runner simulé porte le harness « ollama » : l'équipe y bascule.
    const all = (await api('/api/v1/personas', { token: tok.admin })).json.personas;
    for (const id of ['camille', 'hugo', 'lea', 'yann', 'remi']) {
      const p = all.find((x: any) => x.id === id);
      assert.equal((await api(`/api/v1/personas/${id}`, { method: 'PUT', token: tok.admin, body: { ...p, provider: 'ollama', model: null } })).status, 200);
    }
    await api('/api/v1/projects', {
      token: tok.sup,
      body: { id: 'stt', name: 'STT', repo_url: 'https://exemple.fr/stt.git', members: [uid.ana], personas: ['camille', 'hugo', 'lea', 'yann', 'remi'] },
    });
    const join = (await api('/api/v1/machines/enrollments', { token: tok.admin, body: {} })).json.token;
    runner = await connectRunner(`ws://127.0.0.1:${port}`, join, '33333333-3333-4333-8333-333333333333', ['ollama'], 8);
  });
  after(async () => {
    runner?.ws.close();
    await app.close();
  });

  let sujetId = '';
  let cadrage = '';
  let planId = '';

  it('RG_25_01 / RG_25_02 : la cheffe de projet reçoit l’état du projet, et son plan est enregistré « proposé »', async () => {
    sujetId = (await api('/api/v1/sujets', { token: tok.ana, body: { project_id: 'stt', title: 'Runner v0' } })).json.sujet.id;
    cadrage = (await api(`/api/v1/sujets/${sujetId}/cadrage`, { method: 'POST', token: tok.ana })).json.thread.id;
    const start = await runner.start('camille');
    assert.match(start.prompt, /## État du projet STT/);
    assert.match(start.prompt, /- lea \(Léa\) : développeuse, effort low à high, relu par remi/);
    assert.match(start.prompt, /"lot"/); // le schéma du plan
    // Un plan dont une tâche sort de l'équipe est refusé avec un message.
    runner.end(start.run_id, json({ ...PLAN, tasks: [task('T1', 'oscar')] }));
    await sleep(150);
    let msgs = (await api(`/api/v1/threads/${cadrage}/messages`, { token: tok.ana })).json.messages;
    assert.match(msgs.at(-1).text, /hors de l’équipe active/);
    // Ana relance : le bon plan arrive.
    await api(`/api/v1/threads/${cadrage}/messages`, { token: tok.ana, body: { text: 'Refais le plan avec l’équipe.' } });
    const again = await runner.start('camille', 'Refais le plan');
    runner.end(again.run_id, json(PLAN));
    await sleep(150);
    msgs = (await api(`/api/v1/threads/${cadrage}/messages`, { token: tok.ana })).json.messages;
    const card = msgs.at(-1);
    assert.equal(card.meta.card, 'plan');
    planId = card.meta.plan_id;
    assert.equal((await api(`/api/v1/plans/${planId}`, { token: tok.ana })).json.plan.status, 'proposee');
    assert.equal((await api(`/api/v1/plans/${planId}`, { token: tok.eve })).status, 404);
  });

  it('RG_25_03 : seuls la personne du fil, le superviseur ou un admin décident ; un amendement invalide est refusé', async () => {
    assert.equal((await api(`/api/v1/plans/${planId}/decision`, { token: tok.eve, body: { action: 'validate' } })).status, 404);
    const bad = await api(`/api/v1/plans/${planId}/decision`, { token: tok.ana, body: { action: 'validate', plan: { ...PLAN, tasks: [task('T1', 'hugo', ['T9'])] } } });
    assert.equal(bad.status, 400);
    assert.match(bad.json.message, /absente du plan/);
  });

  let ids: Record<string, string> = {};
  it('RG_36_08 / RG_25_04 : la validation forme le lot du sujet et lance les tâches prêtes', async () => {
    const ok = await api(`/api/v1/plans/${planId}/decision`, { token: tok.ana, body: { action: 'validate' } });
    assert.equal(ok.json.plan.status, 'validee');
    assert.ok(ok.json.plan.response_ms >= 0);
    const board = (await api('/api/v1/projects/stt/tasks', { token: tok.ana })).json;
    assert.equal(board.lots[0].title, 'Sujet · Runner v0');
    ids = Object.fromEntries(board.tasks.map((t: any) => [t.code, t.id]));
    const st = Object.fromEntries(board.tasks.map((t: any) => [t.code, t.status]));
    assert.deepEqual(st, { T1: 'en-cours', T2: 'a-faire', T3: 'a-faire', T4: 'a-faire' });
    assert.equal((await api(`/api/v1/sujets/${sujetId}`, { token: tok.ana })).json.sujet.state, 'realisation');
    assert.equal((await api('/api/v1/projects/stt/tasks', { token: tok.eve })).status, 404);
  });

  const status = async () =>
    Object.fromEntries((await api('/api/v1/projects/stt/tasks', { token: tok.ana })).json.tasks.filter((t: any) => t.origin === 'plan').map((t: any) => [t.code, t.status]));

  it('RG_25_05 / RG_25_06 / RG_25_07 : brief, rapport, compte rendu de la cheffe de projet', async () => {
    const t1 = await runner.start('hugo');
    assert.match(t1.prompt, /# Tâche T1 · Tâche T1/);
    assert.match(t1.prompt, /Critères d’acceptation :\n- T1 livrée/);
    assert.match(t1.prompt, /task_id « T1 »/);
    assert.equal(t1.effort, 'high'); // medium ramené dans les bornes de Hugo (high à max)
    runner.end(t1.run_id, json(report('T1')));
    const summary = await runner.start('camille', 'Rapport de fin de tâche T1');
    assert.match(summary.prompt, /Avancement du lot L1 « Sujet · Runner v0 » : 1 tâche\(s\) terminée\(s\) sur 4/);
    assert.doesNotMatch(summary.prompt, /## État du projet/); // demande interne : pas de contexte
    runner.end(summary.run_id, 'T1 terminée.');
    assert.deepEqual(await status(), { T1: 'terminee', T2: 'en-cours', T3: 'a-faire', T4: 'a-faire' });
  });

  it('RG_25_08 : une tâche de code passe en revue ; une revue négative la renvoie avec les corrections', async () => {
    const t2 = await runner.start('lea');
    runner.end(t2.run_id, json(report('T2')));
    const t4 = await runner.start('remi');
    assert.match(t4.prompt, /Tu relis :\n- T2 · Tâche T2 \(lea\)/);
    assert.deepEqual(await status(), { T1: 'terminee', T2: 'en-revue', T3: 'a-faire', T4: 'en-cours' });
    runner.end(
      t4.run_id,
      json(report('T4', 'done', { verdict: 'changes_requested', findings: [{ file: 'src/a.rs', line: 3, severity: 'blocking', comment: 'Pas de test', suggestion: 'Ajoute un test' }] })),
    );
    const t2bis = await runner.start('lea');
    assert.match(t2bis.prompt, /Corrections demandées à la tentative précédente :[\s\S]*src\/a\.rs:3 \(blocking\) Pas de test → Ajoute un test/);
    assert.equal(t2bis.session_id, `s-${t2.run_id}`); // même fil, même session
    assert.deepEqual(await status(), { T1: 'terminee', T2: 'en-cours', T3: 'a-faire', T4: 'a-faire' });
    runner.end(t2bis.run_id, json(report('T2')));
    const t4bis = await runner.start('remi');
    runner.end(t4bis.run_id, json(report('T4', 'done', { verdict: 'approved', findings: [] })));
    const t3 = await runner.start('yann');
    assert.deepEqual(await status(), { T1: 'terminee', T2: 'terminee', T3: 'en-cours', T4: 'terminee' });
    // RG_25_09 : sans rapport conforme, la tâche est bloquée ; relancée, elle repart.
    runner.end(t3.run_id, 'Fini, sans rapport.');
    await sleep(150);
    assert.equal((await status()).T3, 'bloquee');
    assert.equal((await api(`/api/v1/tasks/${ids.T3}/retry`, { token: tok.eve, body: {} })).status, 404);
    assert.equal((await api(`/api/v1/tasks/${ids.T3}/retry`, { token: tok.sup, body: { assignee: 'oscar' } })).status, 400);
    assert.equal((await api(`/api/v1/tasks/${ids.T3}/retry`, { token: tok.sup, body: {} })).json.task.status, 'en-cours');
    const t3bis = await runner.start('yann');
    assert.equal(t3bis.session_id, `s-${t3.run_id}`);
    runner.end(t3bis.run_id, json(report('T3')));
    await sleep(150);
    assert.equal((await status()).T3, 'terminee');
  });

  it('RG_25_04 : une seule tâche à la fois par persona', async () => {
    const two = { ...PLAN, lot: { id: 'L2', title: 'Deux pour Léa', goal: '', is_new: true }, tasks: [task('A', 'lea'), task('B', 'lea')] };
    const th = (await api('/api/v1/projects/stt/threads', { token: tok.sup, body: { persona_id: 'camille' } })).json.thread;
    await api(`/api/v1/threads/${th.id}/messages`, { token: tok.sup, body: { text: 'Deux tâches pour Léa.' } });
    const c = await runner.start('camille', 'Deux tâches pour Léa.');
    runner.end(c.run_id, json(two));
    await sleep(150);
    const plan = (await api('/api/v1/projects/stt/plans', { token: tok.sup })).json.plans.find((p: any) => p.data.lot.id === 'L2');
    await api(`/api/v1/plans/${plan.id}/decision`, { token: tok.sup, body: { action: 'validate' } });
    const a = await runner.start('lea');
    await sleep(150);
    assert.equal(runner.starts().filter((m) => m.persona_id === 'lea').length, 0); // B attend
    runner.end(a.run_id, json(report('A')));
    const b = await runner.start('lea');
    runner.end(b.run_id, json(report('B')));
    await runner.start('camille', 'Rapport de fin de tâche B').then((m) => runner.end(m.run_id, 'ok'));
  });

  it('RG_33_13 : une demande directe devient une tâche « Demandes directes », avec sa consommation', async () => {
    const th = (await api('/api/v1/projects/stt/threads', { token: tok.ana, body: { persona_id: 'lea' } })).json.thread;
    await api(`/api/v1/threads/${th.id}/messages`, { token: tok.ana, body: { text: 'Peux-tu regarder le parseur ?' } });
    let board = (await api('/api/v1/projects/stt/tasks', { token: tok.ana })).json;
    const lot = board.lots.find((l: any) => l.kind === 'direct');
    assert.equal(lot.title, 'Demandes directes');
    let d = board.tasks.find((t: any) => t.lot_id === lot.id);
    assert.equal(d.status, 'en-cours');
    assert.equal(d.title, 'Peux-tu regarder le parseur ?');
    assert.equal(d.thread_id, th.id);
    const r = await runner.start('lea');
    runner.end(r.run_id, 'Regardé.', { usage: { input: 300, output: 20 } });
    await sleep(150);
    board = (await api('/api/v1/projects/stt/tasks', { token: tok.ana })).json;
    d = board.tasks.find((t: any) => t.id === d.id);
    assert.equal(d.status, 'terminee');
    assert.equal(d.usage.tokens, 320);
    // Les messages à la cheffe de projet n'en créent pas.
    const before = board.tasks.length;
    const cp = (await api('/api/v1/projects/stt/threads', { token: tok.ana, body: { persona_id: 'camille' } })).json.thread;
    await api(`/api/v1/threads/${cp.id}/messages`, { token: tok.ana, body: { text: 'Où en est-on ?' } });
    await runner.start('camille', 'Où en est-on ?').then((m) => runner.end(m.run_id, 'Tout va bien.'));
    await sleep(100);
    assert.equal((await api('/api/v1/projects/stt/tasks', { token: tok.ana })).json.tasks.length, before);
  });

  it('RG_36_10 : clore un sujet aux tâches ouvertes demande confirmation ; un sujet planifié ne s’abandonne pas', async () => {
    // Nouveau sujet, plan validé, tâche encore ouverte.
    const s = (await api('/api/v1/sujets', { token: tok.ana, body: { project_id: 'stt', title: 'Petit sujet' } })).json.sujet;
    await api(`/api/v1/sujets/${s.id}/cadrage`, { method: 'POST', token: tok.ana });
    const c = await runner.start('camille', 'Petit sujet');
    runner.end(c.run_id, json({ ...PLAN, lot: { id: 'L3', title: 'Petit', goal: '', is_new: true }, tasks: [task('X', 'hugo')] }));
    await sleep(150);
    const plan = (await api('/api/v1/projects/stt/plans', { token: tok.ana })).json.plans.find((p: any) => p.data.lot.id === 'L3');
    await api(`/api/v1/plans/${plan.id}/decision`, { token: tok.ana, body: { action: 'validate' } });
    await runner.start('hugo');
    assert.equal((await api(`/api/v1/sujets/${s.id}`, { method: 'PATCH', token: tok.ana, body: { action: 'abandon' } })).status, 409);
    const closing = await api(`/api/v1/sujets/${s.id}`, { method: 'PATCH', token: tok.ana, body: { action: 'close' } });
    assert.equal(closing.status, 409);
    assert.match(closing.json.message, /1 tâche\(s\) encore ouverte\(s\)/);
    assert.equal((await api(`/api/v1/sujets/${s.id}`, { method: 'PATCH', token: tok.ana, body: { action: 'close', confirm: true } })).json.sujet.state, 'clos');
  });

  it('RG_25_03 : un plan refusé ne crée rien', async () => {
    const th = (await api('/api/v1/projects/stt/threads', { token: tok.sup, body: { persona_id: 'camille' } })).json.thread;
    await api(`/api/v1/threads/${th.id}/messages`, { token: tok.sup, body: { text: 'Un autre plan.' } });
    const c = await runner.start('camille', 'Un autre plan.');
    runner.end(c.run_id, json({ ...PLAN, lot: { id: 'L4', title: 'Refusé', goal: '', is_new: true } }));
    await sleep(150);
    const plan = (await api('/api/v1/projects/stt/plans', { token: tok.sup })).json.plans.find((p: any) => p.data.lot.id === 'L4');
    const before = (await api('/api/v1/projects/stt/tasks', { token: tok.sup })).json.tasks.length;
    assert.equal((await api(`/api/v1/plans/${plan.id}/decision`, { token: tok.sup, body: { action: 'refuse' } })).json.plan.status, 'refusee');
    assert.equal((await api(`/api/v1/plans/${plan.id}/decision`, { token: tok.sup, body: { action: 'validate' } })).status, 409);
    assert.equal((await api('/api/v1/projects/stt/tasks', { token: tok.sup })).json.tasks.length, before);
  });

  it('RG_25_03 : en réunion, la personne dont le message a produit le plan en décide', async () => {
    // Le fil de réunion est ouvert par le superviseur ; Ana écrit sans mention : la cheffe de projet répond (RG_30_13).
    const reunion = (await api('/api/v1/projects/stt/threads', { token: tok.sup, body: { kind: 'reunion' } })).json.thread;
    await api(`/api/v1/threads/${reunion.id}/messages`, { token: tok.ana, body: { text: 'Un plan pour la doc ?' } });
    const c = await runner.start('camille', 'Un plan pour la doc ?');
    runner.end(c.run_id, json({ ...PLAN, lot: { id: 'L5', title: 'Doc', goal: '', is_new: true } }));
    await sleep(150);
    const plan = (await api('/api/v1/projects/stt/plans', { token: tok.ana })).json.plans.find((p: any) => p.data.lot.id === 'L5');
    assert.equal(plan.requested_by, uid.ana);
    assert.equal((await api(`/api/v1/plans/${plan.id}/decision`, { token: tok.ana, body: { action: 'refuse' } })).json.plan.status, 'refusee');
  });
});

// Kanban piloté : glisser-déposer des tâches (move), backlog, lancement automatique ou piloté, déplacements de la cheffe de projet.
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
const report = (task_id: string) => ({
  task_id,
  status: 'done',
  summary: `${task_id} : fait.`,
  files_changed: [],
  tests: [],
  decisions: [],
  open_questions: [],
  handoffs: [],
  next_steps: [],
  review: null,
});
const task = (id: string, assignee: string, deps: string[] = []) => ({
  id,
  title: `Tâche ${id}`,
  brief: `Brief de ${id}.`,
  acceptance: [`${id} livrée`],
  assignee,
  effort: 'medium',
  depends_on: deps,
  estimate_human_h: 1,
  needs_review: false,
});
const plan = (lot: string, tasks: unknown[]) => ({ lot: { id: lot, title: `Lot ${lot}`, goal: '', is_new: true }, summary: '', tasks, risks: [], questions_for_dp: [] });

const board = async () => (await api('/api/v1/projects/kb/tasks', { token: tok.sup })).json;
const byCode = async (lot: string) => {
  const b = await board();
  const l = b.lots.find((x: any) => x.code === lot);
  return Object.fromEntries(b.tasks.filter((t: any) => t.lot_id === l.id).map((t: any) => [t.code, t]));
};
const move = (id: string, to: string, who = 'sup') => api(`/api/v1/tasks/${id}/move`, { token: tok[who], body: { to } });
const messages = async (thread: string) => (await api(`/api/v1/threads/${thread}/messages`, { token: tok.sup })).json.messages;

/** Plan proposé par Camille dans un fil du superviseur, puis validé. */
async function validated(lot: string, tasks: unknown[]): Promise<string> {
  const th = (await api('/api/v1/projects/kb/threads', { token: tok.sup, body: { persona_id: 'camille' } })).json.thread;
  await api(`/api/v1/threads/${th.id}/messages`, { token: tok.sup, body: { text: `Plan ${lot}.` } });
  const c = await runner.start('camille', `Plan ${lot}.`);
  runner.end(c.run_id, json(plan(lot, tasks)));
  await sleep(150);
  const pl = (await api('/api/v1/projects/kb/plans', { token: tok.sup })).json.plans.find((p: any) => p.data.lot.id === lot);
  assert.equal((await api(`/api/v1/plans/${pl.id}/decision`, { token: tok.sup, body: { action: 'validate' } })).json.plan.status, 'validee');
  return th.id;
}

describe('kanban : glisser-déposer, backlog et lancement piloté', () => {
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
    for (const id of ['camille', 'hugo', 'lea', 'yann']) {
      const p = all.find((x: any) => x.id === id);
      await api(`/api/v1/personas/${id}`, { method: 'PUT', token: tok.admin, body: { ...p, provider: 'ollama', model: null } });
    }
    const created = await api('/api/v1/projects', {
      token: tok.sup,
      body: { id: 'kb', name: 'Kanban', repo_url: 'https://exemple.fr/kb.git', members: [uid.ana], personas: ['camille', 'hugo', 'lea', 'yann'] },
    });
    assert.equal(created.json.project.launch_mode, 'auto');
    const join = (await api('/api/v1/machines/enrollments', { token: tok.admin, body: {} })).json.token;
    runner = await connectRunner(`ws://127.0.0.1:${port}`, join, '44444444-4444-4444-8444-444444444444', ['ollama'], 8);
  });
  after(async () => {
    runner?.ws.close();
    await app.close();
  });

  let t: Record<string, any> = {};

  it('lancement automatique : une tâche glissée vers « En cours » part si ses dépendances sont terminées, sinon le refus dit pourquoi', async () => {
    await validated('L1', [task('T1', 'hugo'), task('T2', 'lea', ['T1'])]);
    const h = await runner.start('hugo');
    t = await byCode('L1');
    assert.equal(t.T1.status, 'en-cours');
    const refused = await move(t.T2.id, 'en-cours');
    assert.equal(refused.status, 409);
    assert.equal(refused.json.message, 'T2 attend T1 (en cours).');
    assert.equal((await move(t.T2.id, 'en-revue')).status, 409);
    assert.equal((await move(t.T2.id, 'n-importe')).status, 400);
    assert.equal((await move(t.T2.id, 'en-cours', 'eve')).status, 404); // hors du projet
    assert.equal((await move(t.T2.id, 'a-faire', 'ana')).status, 403); // membre, mais pas la personne qui a validé le plan
    runner.end(h.run_id, json(report('T1')));
    await runner.start('camille', 'Rapport de fin de tâche T1').then((m) => runner.end(m.run_id, 'T1 terminée.'));
    const l = await runner.start('lea');
    runner.end(l.run_id, json(report('T2')));
    await runner.start('camille', 'Rapport de fin de tâche T2').then((m) => runner.end(m.run_id, 'T2 terminée.'));
  });

  it('backlog : glissée vers « À faire », une tâche en cours s’arrête proprement et ne repart plus d’elle-même', async () => {
    await validated('L2', [task('A', 'hugo'), task('B', 'yann')]);
    const a = await runner.start('hugo');
    const b = await runner.start('yann');
    t = await byCode('L2');
    const r = await move(t.A.id, 'a-faire');
    assert.equal(r.status, 200);
    assert.equal(r.json.note, 'Exécution arrêtée proprement : la tâche revient au backlog.');
    const stop = await runner.next((m) => m.type === 'run.cancel' && m.run_id === a.run_id);
    runner.end(stop.run_id, 'Arrêté.', { status: 'cancelled' });
    await sleep(150);
    t = await byCode('L2');
    assert.equal(t.A.status, 'a-faire');
    assert.equal(t.A.held, true);
    await sleep(150);
    assert.equal(runner.starts().filter((m) => m.persona_id === 'hugo').length, 0); // pas de relance automatique
    // Relancée à la main : même fil, même session, même branche.
    const again = await move(t.A.id, 'en-cours');
    assert.equal(again.json.note, 'Hugo prend A.');
    const a2 = await runner.start('hugo');
    assert.equal(a2.session_id, `s-${a.run_id}`);
    runner.end(a2.run_id, json(report('A')));
    await runner.start('camille', 'Rapport de fin de tâche A').then((m) => runner.end(m.run_id, 'ok'));
    // Glissée vers « Bloqué ou annulé » : annulée ; vers « Terminé » : close à la main (superviseur seulement).
    const c = await move(t.B.id, 'annulee');
    assert.equal(c.json.note, 'Annulation demandée : l’exécution s’arrête proprement.');
    const stopB = await runner.next((m) => m.type === 'run.cancel' && m.run_id === b.run_id);
    runner.end(stopB.run_id, 'Arrêté.', { status: 'cancelled' });
    await sleep(150);
    assert.equal((await byCode('L2')).B.status, 'annulee');
    // Une tâche annulée revient au backlog ; c'est une relance (RG_26_11).
    const back = await move(t.B.id, 'a-faire');
    assert.equal(back.json.task.status, 'a-faire');
    assert.equal(back.json.task.retries, 1);
    assert.equal((await move(t.B.id, 'terminee')).json.task.status, 'terminee');
    assert.equal((await move(t.B.id, 'a-faire')).status, 409);
  });

  it('lancement piloté : rien ne part seul, la cheffe de projet lance les tâches par sa réponse', async () => {
    assert.equal((await api('/api/v1/projects/kb', { method: 'PATCH', token: tok.sup, body: { launch_mode: 'n-importe' } })).status, 400);
    const p = await api('/api/v1/projects/kb', { method: 'PATCH', token: tok.sup, body: { launch_mode: 'pilote' } });
    assert.equal(p.json.project.launch_mode, 'pilote');
    const thread = await validated('L3', [task('X', 'lea'), task('Y', 'yann', ['X']), task('Z', 'hugo')]);
    t = await byCode('L3');
    assert.deepEqual([t.X.status, t.Y.status, t.Z.status], ['a-faire', 'a-faire', 'a-faire']);
    // La cheffe de projet est sollicitée : le kanban, les références des tâches et la consigne des déplacements.
    const kick = await runner.start('camille', 'Le plan est validé : lot L3');
    assert.match(kick.prompt, /## Kanban du projet Kanban/);
    assert.match(kick.prompt, /- L3\/Y Tâche Y \(yann\) : à faire \(attend X\)/);
    assert.match(kick.prompt, /Lancement des tâches : piloté/);
    assert.deepEqual(kick.output_schema.required, ['reply', 'plan', 'moves', 'prompt_changes']);
    const moves = [
      { task: 'L3/X', to: 'en-cours', reason: 'Premier maillon.' },
      { task: 'L3/Y', to: 'en-cours', reason: 'Pour voir.' },
      { task: 'L9/Q', to: 'en-cours', reason: 'Inconnue.' },
      { task: 'L3/Z', to: 'terminee', reason: 'Pas permis.' },
    ];
    runner.end(kick.run_id, 'ok', { structured: { reply: 'Je lance X.', plan: null, moves } });
    const x = await runner.start('lea');
    await sleep(150);
    t = await byCode('L3');
    assert.equal(t.X.status, 'en-cours');
    assert.equal(t.Y.status, 'a-faire');
    assert.equal(t.Z.status, 'a-faire');
    const note = (await messages(thread)).at(-1).text;
    assert.match(note, /^Déplacements demandés par Camille :/);
    assert.match(note, /- L3\/X → En cours : Léa prend X\./);
    assert.match(note, /- L3\/Y → En cours : refusé, Y attend X \(en cours\)\./);
    assert.match(note, /- L9\/Q → En cours : refusé, tâche introuvable/);
    assert.match(note, /- L3\/Z → Terminée : refusé, seuls/);
    // Fin de X : le compte rendu de la cheffe de projet lance Y, par un bloc JSON (outil sans sortie structurée).
    runner.end(x.run_id, json(report('X')));
    const cr = await runner.start('camille', 'Rapport de fin de tâche X');
    assert.match(cr.prompt, /## Kanban du projet Kanban/);
    runner.end(cr.run_id, `X est livrée, Yann peut enchaîner.\n\n\`\`\`json\n${JSON.stringify({ moves: [{ task: 'Y', to: 'en-cours', reason: 'X terminée.' }] })}\n\`\`\``);
    const y = await runner.start('yann');
    runner.end(y.run_id, json(report('Y')));
    await runner.start('camille', 'Rapport de fin de tâche Y').then((m) => runner.end(m.run_id, 'ok'));
    // Un humain lance Z en la glissant ; relancer une tâche en échec la fait partir aussi.
    assert.equal((await move(t.Z.id, 'en-cours')).json.note, 'Hugo prend Z.');
    const z = await runner.start('hugo');
    runner.end(z.run_id, 'Pas de rapport.', { status: 'error' });
    await sleep(150);
    assert.equal((await byCode('L3')).Z.status, 'echec');
    assert.equal((await api(`/api/v1/tasks/${t.Z.id}/retry`, { token: tok.sup, body: {} })).json.task.status, 'en-cours');
    const z2 = await runner.start('hugo');
    runner.end(z2.run_id, json(report('Z')));
    await runner.start('camille', 'Rapport de fin de tâche Z').then((m) => runner.end(m.run_id, 'ok'));
  });

  it('une persona occupée : la tâche lancée attend son tour, et le dit', async () => {
    await validated('L4', [task('P', 'lea'), task('Q', 'lea')]);
    await runner.start('camille', 'Le plan est validé : lot L4').then((m) => runner.end(m.run_id, 'ok', { structured: { reply: 'Je laisse faire.', plan: null, moves: null } }));
    t = await byCode('L4');
    assert.equal((await move(t.P.id, 'en-cours')).json.note, 'Léa prend P.');
    const p = await runner.start('lea');
    const q = await move(t.Q.id, 'en-cours');
    assert.equal(q.json.note, 'Léa termine P d’abord : Q part ensuite.');
    assert.equal(q.json.task.status, 'prete');
    runner.end(p.run_id, json(report('P')));
    await runner.start('lea').then((m) => runner.end(m.run_id, json(report('Q'))));
  });
});

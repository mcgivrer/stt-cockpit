// La cheffe de projet demande la fusion d'une branche relue et approuvée, que le DP autorise (RG_33_14) ; une tâche close
// sans fusion se fusionne encore.
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { type App, buildApp } from '../src/app.ts';
import { client, connectRunner, FakeRunner, PWD, sleep } from './helpers.ts';

let app: App;
let api: ReturnType<typeof client>;
let runner: FakeRunner;
const tok: Record<string, string> = {};
const uid: Record<string, string> = {};

const json = (o: unknown) => `Voici.\n\n\`\`\`json\n${JSON.stringify(o, null, 1)}\n\`\`\``;
const report = (task_id: string, review: unknown = null) => ({
  task_id,
  status: 'done',
  summary: `${task_id} : fait.`,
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
  estimate_human_h: 1,
  needs_review,
});
const plan = (lot: string, tasks: unknown[]) => ({ lot: { id: lot, title: `Lot ${lot}`, goal: '', is_new: true }, summary: '', tasks, risks: [], questions_for_dp: [] });
const byCode = async () => Object.fromEntries((await api('/api/v1/projects/cf/tasks', { token: tok.sup })).json.tasks.map((t: any) => [t.code, t]));
const lead = (structured: unknown) => ({ structured });

describe('fusion demandée par la cheffe de projet, et fusion d’une tâche close sans fusion', () => {
  before(async () => {
    app = await buildApp({ dataDir: ':memory:', webDir: null, port: 0, host: '127.0.0.1' });
    await app.fastify.listen({ host: '127.0.0.1', port: 0 });
    const port = (app.fastify.server.address() as { port: number }).port;
    api = client(`http://127.0.0.1:${port}`);
    await api('/api/v1/setup', { body: { email: 'admin@exemple.fr', name: 'Admin', password: PWD } });
    tok.admin = (await api('/api/v1/auth/login', { body: { email: 'admin@exemple.fr', password: PWD } })).json.token;
    const ana = (await api('/api/v1/users', { token: tok.admin, body: { email: 'ana@exemple.fr', name: 'Ana', role: 'user', password: PWD } })).json.user.id;
    uid.sup = (await api('/api/v1/users', { token: tok.admin, body: { email: 'sup@exemple.fr', name: 'Sup', role: 'superviseur', password: PWD } })).json.user.id;
    tok.sup = (await api('/api/v1/auth/login', { body: { email: 'sup@exemple.fr', password: PWD } })).json.token;
    tok.ana = (await api('/api/v1/auth/login', { body: { email: 'ana@exemple.fr', password: PWD } })).json.token;
    const all = (await api('/api/v1/personas', { token: tok.admin })).json.personas;
    for (const id of ['camille', 'lea', 'remi']) {
      const p = all.find((x: any) => x.id === id);
      await api(`/api/v1/personas/${id}`, { method: 'PUT', token: tok.admin, body: { ...p, provider: 'ollama', model: null } });
    }
    await api('/api/v1/projects', { token: tok.sup, body: { id: 'cf', name: 'Fusions', repo_url: 'https://exemple.fr/cf.git', members: [ana], personas: ['camille', 'lea', 'remi'] } });
    const join = (await api('/api/v1/machines/enrollments', { token: tok.admin, body: {} })).json.token;
    runner = await connectRunner(`ws://127.0.0.1:${port}`, join, '77777777-7777-4777-8777-777777777777', ['ollama'], 8);
  });
  after(async () => {
    runner?.ws.close();
    await app.close();
  });

  it('relue et approuvée par Rémi, Camille demande la fusion de la branche de Léa, le DP l’autorise ; trop tôt, c’est refusé', async () => {
    const th = (await api('/api/v1/projects/cf/threads', { token: tok.sup, body: { persona_id: 'camille' } })).json.thread;
    await api(`/api/v1/threads/${th.id}/messages`, { token: tok.sup, body: { text: 'Plan L1.' } });
    const c = await runner.start('camille', 'Plan L1.');
    runner.end(c.run_id, json(plan('L1', [task('T1', 'lea', [], true), task('R1', 'remi', ['T1']), task('T2', 'lea', ['R1'], true)])));
    await sleep(150);
    const pl = (await api('/api/v1/projects/cf/plans', { token: tok.sup })).json.plans[0];
    await api(`/api/v1/plans/${pl.id}/decision`, { token: tok.sup, body: { action: 'validate' } });
    const t1 = await runner.start('lea', 'Tâche T1');
    runner.end(t1.run_id, json(report('T1')), { git: FakeRunner.git() });
    await runner.start('camille', 'Rapport de fin de tâche T1').then((m) => runner.end(m.run_id, 'ok', lead({ reply: 'En revue.', plan: null, moves: null })));
    // Trop tôt : la revue de Rémi n'a pas encore tranché.
    const r1 = await runner.start('remi', 'Tâche R1');
    assert.equal((await byCode()).T1.merge_state, 'ouverte');
    runner.end(r1.run_id, json(report('R1', { verdict: 'approved', findings: [] })));
    const cr = await runner.start('camille', 'Rapport de fin de tâche R1');
    assert.match(cr.prompt, /L1\/T1 Tâche T1 \(lea\) : en revue \(revue approuvée par la persona relectrice, fusion possible, branche persona\/lea\/t1-tache-t1, 1 commit\)/);
    assert.match(cr.prompt, /« fusionnee » demande au DP l’autorisation de fusionner/);
    assert.match(cr.prompt, /git log origin\/main\.\.origin\/<branche>/);
    assert.ok(cr.output_schema.properties.moves.anyOf[1].items.properties.to.enum.includes('fusionnee'));
    runner.end(cr.run_id, 'ok', lead({ reply: 'Je fais fusionner T1.', plan: null, moves: [{ task: 'L1/T1', to: 'fusionnee', reason: 'Revue de Rémi approuvée.' }, { task: 'L1/R1', to: 'fusionnee', reason: 'Pour voir.' }] }));
    await sleep(150);
    // RG_33_14 : rien ne part vers une machine ; la fusion attend l'autorisation du DP, qui est prévenu.
    assert.equal(runner.inbox.filter((x: any) => x.type === 'merge.request').length, 0);
    assert.equal((await byCode()).T1.merge_state, 'a-autoriser');
    let msgs = (await api(`/api/v1/threads/${th.id}/messages`, { token: tok.sup })).json.messages;
    assert.match(msgs.at(-1).text, /- L1\/T1 → Fusion : autorisation de fusionner persona\/lea\/t1-tache-t1 demandée au DP ; le cockpit la fusionnera quand il l’aura autorisée, après la vérification du dépôt\./);
    assert.match(msgs.at(-1).text, /- L1\/R1 → Fusion : refusé, R1 n’a pas de branche à fusionner\./);
    const n = (await api('/api/v1/notifications', { token: tok.sup })).json.notifications.find((x: any) => x.kind === 'fusion.a-autoriser');
    assert.match(n.text, /^Camille demande la fusion, après la revue approuvée de Rémi ; la branche persona\/lea\/t1-tache-t1 \(1 commit\) attend ton autorisation pour être fusionnée dans main\.$/);
    // Le DP autorise : la fusion part, au nom du DP, et le fil dit qui a demandé et qui a autorisé.
    assert.equal((await api(`/api/v1/tasks/${(await byCode()).T1.id}/merge`, { token: tok.sup, body: {} })).json.task.merge_state, 'en-cours');
    const m = await runner.mergeRequest();
    assert.equal(m.branch, 'persona/lea/t1-tache-t1');
    runner.mergeResult(m.req_id, 'merged', { head: 'cafe001' });
    await sleep(150);
    const t = await byCode();
    assert.deepEqual([t.T1.status, t.T1.merge_state, t.T1.merged_by_persona, t.T1.merged_by], ['terminee', 'fusionnee', 'camille', uid.sup]);
    const tmsgs = (await api(`/api/v1/threads/${t.T1.thread_id}/messages`, { token: tok.sup })).json.messages;
    assert.ok(tmsgs.some((x: any) => /fusionnée dans main à la demande de Camille \(cheffe de projet\), autorisée par Sup\./.test(x.text)));
    const audit = (await api('/api/v1/audit?action=tache.fusionnee', { token: tok.admin })).json.entries;
    assert.ok(audit.some((e: any) => e.actor_id === uid.sup && /demandée par Camille \(cheffe de projet\)/.test(e.note)));
    // L'attente du DP est comptée comme une décision « fusion ».
    assert.ok((app.db.prepare("SELECT COUNT(*) AS n FROM decisions WHERE kind = 'fusion'").get() as { n: number }).n >= 1);
    // T2 : Camille demande la fusion avant la revue, c'est refusé avec la raison.
    const t2 = await runner.start('lea', 'Tâche T2');
    runner.end(t2.run_id, json(report('T2')), { git: FakeRunner.git() });
    const cr2 = await runner.start('camille', 'Rapport de fin de tâche T2');
    runner.end(cr2.run_id, 'ok', lead({ reply: 'Je tente.', plan: null, moves: [{ task: 'L1/T2', to: 'fusionnee', reason: 'Vite.' }] }));
    await sleep(150);
    msgs = (await api(`/api/v1/threads/${th.id}/messages`, { token: tok.sup })).json.messages;
    assert.match(msgs.at(-1).text, /- L1\/T2 → Fusion : refusé, T2 : revue de la persona relectrice attendue\./);
  });

  it('close à la main sans fusion, la branche se fusionne encore depuis la fiche (superviseur ou admin)', async () => {
    const t = await byCode();
    assert.equal((await api(`/api/v1/tasks/${t.T2.id}/close`, { token: tok.sup, body: {} })).json.task.status, 'terminee');
    const closed = (await byCode()).T2;
    assert.deepEqual([closed.status, closed.merge_state, closed.commits], ['terminee', 'ouverte', 1]);
    assert.equal((await api(`/api/v1/tasks/${t.T2.id}/merge`, { token: tok.ana, body: {} })).status, 403);
    assert.equal((await api(`/api/v1/tasks/${t.T2.id}/merge`, { token: tok.sup, body: {} })).json.task.merge_state, 'en-cours');
    const m = await runner.mergeRequest();
    runner.mergeResult(m.req_id, 'merged', { head: 'cafe002' });
    await sleep(150);
    const after = (await byCode()).T2;
    assert.deepEqual([after.status, after.merge_state], ['terminee', 'fusionnee']);
    assert.equal((await api(`/api/v1/tasks/${t.T2.id}/merge`, { token: tok.sup, body: {} })).status, 409); // déjà fusionnée
  });
});

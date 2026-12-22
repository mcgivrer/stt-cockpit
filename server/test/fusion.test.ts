// Lots S2b et S3 : sortie structurée, worktrees et branches, revue humaine, fusion, résolution, explorateur.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { type App, buildApp } from '../src/app.ts';
import { client, connectRunner, FakeRunner, PWD, sleep } from './helpers.ts';

let app: App;
let api: ReturnType<typeof client>;
let runner: FakeRunner;
let base = '';
let origin = '';
const tok: Record<string, string> = {};
const uid: Record<string, string> = {};

const git = (cwd: string, ...args: string[]) => execFileSync('git', ['-c', 'user.name=T', '-c', 'user.email=t@t', ...args], { cwd, encoding: 'utf8' });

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
  estimate_human_h: 1,
  needs_review,
});
const PLAN = {
  lot: { id: 'L1', title: 'Runner v0', goal: 'Un runner répond.', is_new: true },
  summary: 'Une ADR, du code relu, une analyse.',
  tasks: [task('T1', 'hugo'), task('T2', 'lea', ['T1'], true), task('T3', 'remi', ['T2']), task('T4', 'yann', ['T2'])],
  risks: [],
  questions_for_dp: [],
};

describe('lots S2b et S3 : sortie structurée, branches et fusion', () => {
  before(async () => {
    // Dépôt « distant » : main avec un fichier source et une ADR.
    base = mkdtempSync(join(tmpdir(), 'stt-fusion-'));
    origin = join(base, 'origin.git');
    mkdirSync(origin);
    git(origin, 'init', '--quiet', '--bare', '-b', 'main');
    const seed = join(base, 'seed');
    mkdirSync(join(seed, 'src'), { recursive: true });
    mkdirSync(join(seed, 'docs', 'adr'), { recursive: true });
    git(seed, 'init', '--quiet', '-b', 'main');
    writeFileSync(join(seed, 'LISEZMOI.md'), '# STT\n');
    writeFileSync(join(seed, 'src', 'a.rs'), 'fn a() {}\n');
    writeFileSync(join(seed, 'docs', 'adr', '0001.md'), '# ADR 1\n');
    git(seed, 'add', '-A');
    git(seed, 'commit', '--quiet', '-m', 'départ');
    git(seed, 'push', '--quiet', origin, 'main');

    app = await buildApp({ dataDir: ':memory:', webDir: null, port: 0, host: '127.0.0.1', allowFileRepos: true });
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
    for (const id of ['camille', 'hugo', 'lea', 'yann', 'remi']) {
      const p = all.find((x: any) => x.id === id);
      await api(`/api/v1/personas/${id}`, { method: 'PUT', token: tok.admin, body: { ...p, provider: 'ollama', model: null } });
    }
    await api('/api/v1/projects', { token: tok.sup, body: { id: 'stt', name: 'STT', repo_url: `file://${origin}`, members: [uid.ana], personas: ['camille', 'hugo', 'lea', 'yann', 'remi'] } });
    const join_ = (await api('/api/v1/machines/enrollments', { token: tok.admin, body: {} })).json.token;
    runner = await connectRunner(`ws://127.0.0.1:${port}`, join_, '44444444-4444-4444-8444-444444444444', ['ollama'], 8);
  });
  after(async () => {
    runner?.ws.close();
    await app.close();
    rmSync(base, { recursive: true, force: true });
  });

  const board = async () => (await api('/api/v1/projects/stt/tasks', { token: tok.ana })).json.tasks as any[];
  const byCode = async (code: string) => (await board()).find((t) => t.code === code);
  const lastMsg = async (thread: string) => (await api(`/api/v1/threads/${thread}/messages`, { token: tok.ana })).json.messages.at(-1);
  let cadrage = '';
  let planId = '';

  it('S2b : la cheffe de projet reçoit un schéma {reply, plan} ; sa réponse structurée est affichée, son plan enregistré', async () => {
    const s = (await api('/api/v1/sujets', { token: tok.ana, body: { project_id: 'stt', title: 'Runner v0' } })).json.sujet;
    cadrage = (await api(`/api/v1/sujets/${s.id}/cadrage`, { method: 'POST', token: tok.ana })).json.thread.id;
    const q = await runner.start('camille');
    assert.equal(q.output_schema.title, 'Réponse de la cheffe de projet');
    assert.deepEqual(q.output_schema.required, ['reply', 'plan', 'moves', 'prompt_changes']);
    // RG_33_05 : hors tâche, la persona lit une copie de la branche principale propre au fil.
    assert.equal(q.workspace.mode, 'read');
    assert.equal(q.workspace.repo_url, `file://${origin}`);
    assert.equal(q.workspace.main_branch, 'main');
    assert.match(q.workspace.key, /^th-[A-Za-z0-9]+$/);
    // Une question, sans plan.
    runner.end(q.run_id, '', { structured: { reply: 'Le runner doit-il tourner sous Windows ?', plan: null } });
    await sleep(150);
    assert.equal((await lastMsg(cadrage)).text, 'Le runner doit-il tourner sous Windows ?');
    await api(`/api/v1/threads/${cadrage}/messages`, { token: tok.ana, body: { text: 'Linux seulement.' } });
    const p = await runner.start('camille', 'Linux seulement.');
    assert.equal(p.workspace.key, q.workspace.key, 'même fil, même worktree');
    runner.end(p.run_id, '{"reply":"Voici le plan."}', { structured: { reply: 'Voici le plan.', plan: PLAN } });
    await sleep(150);
    const msgs = (await api(`/api/v1/threads/${cadrage}/messages`, { token: tok.ana })).json.messages;
    assert.equal(msgs.at(-2).text, 'Voici le plan.');
    assert.equal(msgs.at(-1).meta.card, 'plan');
    planId = msgs.at(-1).meta.plan_id;
  });

  let t1Key = '';
  it('RG_33_05 / RG_33_06 : une tâche démarre sur sa branche ; sans relecteur, sa fusion attend l’autorisation du DP (RG_33_14)', async () => {
    await api(`/api/v1/plans/${planId}/decision`, { token: tok.ana, body: { action: 'validate' } });
    const t1 = await runner.start('hugo');
    assert.equal(t1.output_schema.title, 'Rapport de fin de tâche');
    assert.equal(t1.output_schema.$schema, undefined);
    const w = t1.workspace;
    assert.equal(w.mode, 'branch');
    assert.match(w.branch, /^persona\/hugo\/t1-tache-t1$/);
    assert.deepEqual(w.author, { name: 'Hugo', email: 'hugo@personas.stt' });
    assert.deepEqual(w.co_author, { name: 'Ana', email: 'ana@exemple.fr' });
    assert.equal(w.commit_message, 'T1 · Tâche T1');
    assert.match(t1.prompt, /Tu travailles sur la branche persona\/hugo\/t1-tache-t1/);
    t1Key = w.key;
    runner.end(t1.run_id, '', { structured: report('T1'), git: FakeRunner.git({ branch: w.branch, files: ['docs/adr/0002.md'] }) });
    await sleep(150);
    let t = await byCode('T1');
    assert.deepEqual([t.status, t.merge_state, t.files], ['en-revue', 'a-autoriser', ['docs/adr/0002.md']]);
    assert.ok(t.merge_asked_at, 'l’attente du DP est datée');
    // Le rapport structuré n'est pas montré brut.
    assert.equal((await lastMsg(t.thread_id)).text, 'Rapport de fin de tâche (done) : T1 : done.');
    // Le DP est prévenu, et la carte du fil lui propose d'autoriser ; personne d'autre n'autorise ni ne refuse.
    const notes = (await api('/api/v1/notifications', { token: tok.sup })).json.notifications;
    assert.ok(notes.some((n: any) => n.kind === 'fusion.a-autoriser' && /Hugo a terminé, sans relecteur ; la branche persona\/hugo\/t1-tache-t1 \(1 commit\) attend ton autorisation/.test(n.text)));
    assert.ok(!(await api('/api/v1/notifications', { token: tok.ana })).json.notifications.some((n: any) => n.kind === 'fusion.a-autoriser'));
    assert.equal((await api(`/api/v1/tasks/${t.id}/merge`, { token: tok.ana, body: {} })).status, 403);
    assert.equal((await api(`/api/v1/tasks/${t.id}/merge`, { token: tok.ana, body: { action: 'refuse' } })).status, 403);
    assert.equal((await api(`/api/v1/tasks/${t.id}/merge`, { token: tok.sup, body: { action: 'oups' } })).status, 400);
    const r = await api(`/api/v1/tasks/${t.id}/merge`, { token: tok.sup, body: {} });
    assert.equal(r.json.task.merge_state, 'en-cours');
    const m = await runner.mergeRequest();
    assert.equal(m.branch, w.branch);
    assert.equal(m.check, true);
    assert.deepEqual(m.author, { name: 'Sup', email: 'sup@exemple.fr' });
    runner.mergeResult(m.req_id, 'merged', { head: 'f00d' });
    const rm = await runner.next((x) => x.type === 'worktree.remove');
    assert.deepEqual([rm.project_id, rm.key], ['stt', t1Key]);
    t = await byCode('T1');
    assert.deepEqual([t.status, t.merge_state], ['terminee', 'fusionnee']);
    assert.match((await lastMsg(t.thread_id)).text, /fusionnée dans main par Sup/);
    const msgs = (await api(`/api/v1/threads/${t.thread_id}/messages`, { token: tok.ana })).json.messages;
    assert.ok(msgs.some((x: any) => x.text === 'Fusion de persona/hugo/t1-tache-t1 autorisée par Sup.'));
    await runner.start('camille', 'Rapport de fin de tâche T1').then((x) => runner.end(x.run_id, 'ok'));
  });

  let t2: any;
  it('RG_33_07 : la tâche relue ouvre une demande de fusion ; le relecteur lit sa branche', async () => {
    const s2 = await runner.start('lea');
    t2 = s2;
    runner.end(s2.run_id, '', { structured: report('T2'), git: FakeRunner.git({ branch: s2.workspace.branch, commits: 2, files: ['src/b.rs'], rejected: ['docs/hors.md'] }) });
    const r3 = await runner.start('remi');
    assert.equal(r3.workspace.mode, 'read');
    assert.equal(r3.workspace.ref, s2.workspace.branch);
    const t = await byCode('T2');
    assert.deepEqual([t.status, t.merge_state, t.commits], ['en-revue', 'ouverte', 2]);
    const msgs = (await api(`/api/v1/threads/${t.thread_id}/messages`, { token: tok.ana })).json.messages;
    assert.ok(msgs.some((m: any) => /hors du périmètre de lea, annulées : docs\/hors\.md/.test(m.text)));
    // RG_33_12 : la revue approuvée attend la validation humaine.
    runner.end(r3.run_id, '', { structured: report('T3', 'done', { verdict: 'approved', findings: [] }) });
    await sleep(150);
    const after = await byCode('T2');
    assert.deepEqual([after.status, after.merge_state], ['en-revue', 'revue-approuvee']);
    assert.equal((await byCode('T4')).status, 'a-faire');
    await runner.start('camille', 'Rapport de fin de tâche T3').then((x) => runner.end(x.run_id, 'ok'));
  });

  it('RG_25_08 : un membre renvoie une tâche relue en reprise ; elle repart sur sa branche, puis sa revue repasse', async () => {
    const t = await byCode('T2');
    assert.equal((await api(`/api/v1/tasks/${t.id}/review`, { token: tok.eve, body: { action: 'rework', note: 'x' } })).status, 404);
    assert.equal((await api(`/api/v1/tasks/${t.id}/review`, { token: tok.ana, body: { action: 'rework', note: '  ' } })).status, 400);
    const r = await api(`/api/v1/tasks/${t.id}/review`, { token: tok.ana, body: { action: 'rework', note: 'Gère le cas du fichier vide.' } });
    assert.equal(r.status, 200);
    assert.match(r.json.task.feedback, /^Reprise demandée par Ana : Gère le cas du fichier vide\./);
    const again = await runner.start('lea', 'Gère le cas du fichier vide');
    assert.equal(again.workspace.key, t2.workspace.key, 'même worktree');
    assert.equal(again.workspace.branch, t2.workspace.branch, 'même branche');
    const running = await byCode('T2');
    assert.deepEqual([running.status, running.merge_state, running.run_machine], ['en-cours', null, '44444444-4444-4444-8444-444444444444']);
    assert.equal((await byCode('T3')).status, 'a-faire', 'la revue repassera');
    assert.match((await lastMsg(t.thread_id)).text, /Reprise demandée par Ana/);
    // Corrections livrées : la revue repart, approuve, et la tâche attend de nouveau la validation humaine.
    runner.end(again.run_id, '', { structured: report('T2'), git: FakeRunner.git({ branch: t2.workspace.branch, commits: 2, files: ['src/b.rs'] }) });
    const rev = await runner.start('remi');
    runner.end(rev.run_id, '', { structured: report('T3', 'done', { verdict: 'approved', findings: [] }) });
    await sleep(150);
    const after = await byCode('T2');
    assert.deepEqual([after.status, after.merge_state, after.run_machine], ['en-revue', 'revue-approuvee', null]);
    // Comptes rendus de la cheffe de projet sur T2 et T3 : rendus, pour libérer les places du runner.
    for (const code of ['T2', 'T3']) await runner.start('camille', `Rapport de fin de tâche ${code}`).then((x) => runner.end(x.run_id, 'ok'));
  });

  it('RG_33_12 : un membre valide la revue, le superviseur fusionne ; RG_33_08 : un conflit part en résolution', async () => {
    const t = await byCode('T2');
    assert.equal((await api(`/api/v1/tasks/${t.id}/review`, { token: tok.eve, body: {} })).status, 404);
    let r = await api(`/api/v1/tasks/${t.id}/review`, { token: tok.ana, body: { action: 'validate' } });
    assert.equal(r.json.task.merge_state, 'revue-validee');
    assert.equal(r.json.task.review_ok_by, uid.ana);
    assert.equal((await api(`/api/v1/tasks/${t.id}/merge`, { token: tok.ana, body: {} })).status, 403);
    r = await api(`/api/v1/tasks/${t.id}/merge`, { token: tok.sup, body: {} });
    assert.equal(r.json.task.merge_state, 'en-cours');
    const m = await runner.mergeRequest();
    assert.deepEqual(m.author, { name: 'Sup', email: 'sup@exemple.fr' });
    runner.mergeResult(m.req_id, 'conflict', { conflicts: ['src/a.rs'] });
    const res = await runner.start('lea', 'Résoudre');
    assert.equal(res.workspace.branch, t2.workspace.branch);
    assert.equal(res.workspace.key, t2.workspace.key, 'même worktree que la tâche d’origine');
    assert.equal(res.workspace.sync_main, true);
    assert.match(res.prompt, /Fichiers en conflit : src\/a\.rs/);
    let after = await byCode('T2');
    assert.deepEqual([after.status, after.merge_state, after.merge_note], ['en-revue', 'conflit', 'conflits : src/a.rs']);
    assert.equal((await byCode('T2-R1')).status, 'en-cours');

    // Résolution faite : la fusion repart ; cette fois, la vérification du dépôt échoue.
    runner.end(res.run_id, '', { structured: report('T2-R1'), git: FakeRunner.git({ branch: t2.workspace.branch, commits: 3 }) });
    await sleep(150);
    assert.deepEqual([(await byCode('T2')).merge_state, (await byCode('T2')).commits], ['a-autoriser', 3], 'la branche a changé : nouvelle autorisation');
    // Refusée, puis le DP revient dessus.
    assert.equal((await api(`/api/v1/tasks/${t.id}/merge`, { token: tok.sup, body: { action: 'refuse', note: 'x'.repeat(4001) } })).status, 413);
    r = await api(`/api/v1/tasks/${t.id}/merge`, { token: tok.sup, body: { action: 'refuse', note: 'Attends la démo de jeudi.' } });
    assert.deepEqual([r.json.task.status, r.json.task.merge_state, r.json.task.merge_note], ['en-revue', 'refusee', 'Attends la démo de jeudi.']);
    assert.equal((await api(`/api/v1/tasks/${t.id}/merge`, { token: tok.sup, body: { action: 'refuse' } })).status, 409, 'plus rien à refuser');
    assert.match((await lastMsg(t.thread_id)).text, /^Fusion de persona\/lea\/t2-tache-t2 refusée par Sup : Attends la démo de jeudi\.$/);
    const refus = (await api('/api/v1/audit?action=tache.fusion-refusee', { token: tok.admin })).json.entries;
    assert.ok(refus.some((e: any) => e.target_id === t.id && e.actor_id === uid.sup));
    await api(`/api/v1/tasks/${t.id}/merge`, { token: tok.sup, body: {} });
    const m2 = await runner.mergeRequest();
    assert.equal((await byCode('T2-R1')).status, 'terminee');
    runner.mergeResult(m2.req_id, 'checks_failed', { output: 'code 3\ntests rouges' });
    const res2 = await runner.start('lea', 'Résoudre');
    assert.match(res2.prompt, /tests rouges/);
    after = await byCode('T2');
    assert.equal(after.merge_state, 'tests-ko');
    runner.end(res2.run_id, '', { structured: report('T2-R2'), git: FakeRunner.git({ branch: t2.workspace.branch, commits: 4 }) });
    await sleep(150);
    await api(`/api/v1/tasks/${t.id}/merge`, { token: tok.sup, body: {} });
    const m3 = await runner.mergeRequest();
    runner.mergeResult(m3.req_id, 'merged', { head: 'beef' });
    // Fusion faite : le worktree de la tâche et celui de sa revue sont nettoyés, la suite démarre.
    const removed = [(await runner.next((x) => x.type === 'worktree.remove')).key, (await runner.next((x) => x.type === 'worktree.remove')).key].sort();
    const t3 = await byCode('T3');
    assert.deepEqual(removed, [t2.workspace.key, t3.wt_key].sort());
    after = await byCode('T2');
    assert.deepEqual([after.status, after.merge_state, after.merged_by], ['terminee', 'fusionnee', uid.sup]);
    // RG_05_14 : la fusion réussie est inscrite au journal d'audit, au nom de qui l'a lancée.
    const fusions = (await api('/api/v1/audit?action=tache.fusionnee', { token: tok.admin })).json.entries;
    const f = fusions.find((e: any) => e.target_id === after.id);
    assert.ok(f, 'fusion de T2 au journal');
    assert.equal(f.actor_id, uid.sup);
    assert.match(f.note, /→ main \(beef\)/);
    const t4 = await runner.start('yann');
    assert.equal(t4.workspace.mode, 'read', 'Yann est en lecture seule : pas de branche');
    assert.equal(t4.workspace.branch, null);
    runner.end(t4.run_id, '', { structured: report('T4') });
    await sleep(150);
    assert.equal((await byCode('T4')).status, 'terminee');
  });

  it('S2b : sans sortie structurée, le bloc JSON de la réponse sert toujours ; une erreur git bloque la tâche', async () => {
    const th = (await api('/api/v1/projects/stt/threads', { token: tok.sup, body: { persona_id: 'camille' } })).json.thread;
    await api(`/api/v1/threads/${th.id}/messages`, { token: tok.sup, body: { text: 'Un correctif.' } });
    const c = await runner.start('camille', 'Un correctif.');
    const plan = { ...PLAN, lot: { id: 'L2', title: 'Correctif', goal: '', is_new: true }, tasks: [task('C1', 'lea')] };
    runner.end(c.run_id, `Plan :\n\`\`\`json\n${JSON.stringify(plan)}\n\`\`\``);
    await sleep(150);
    const pl = (await api('/api/v1/projects/stt/plans', { token: tok.sup })).json.plans.find((p: any) => p.data.lot.id === 'L2');
    await api(`/api/v1/plans/${pl.id}/decision`, { token: tok.sup, body: { action: 'validate' } });
    const r = await runner.start('lea');
    runner.end(r.run_id, `Fait.\n\`\`\`json\n${JSON.stringify(report('C1'))}\n\`\`\``, { git: FakeRunner.git({ error: 'poussée de la branche : refusée', pushed: false }) });
    await sleep(150);
    const t = await byCode('C1');
    assert.equal(t.status, 'bloquee');
    assert.match(t.feedback, /Le dépôt n’a pas pu être mis à jour : poussée de la branche : refusée/);
  });

  it('RG_33_09 : l’explorateur lit le dépôt depuis le clone du cockpit ; diff de la branche d’une tâche', async () => {
    let r = await api('/api/v1/projects/stt/repo/tree', { token: tok.ana });
    assert.equal(r.status, 200, JSON.stringify(r.json));
    assert.deepEqual(r.json.entries.map((e: any) => `${e.type}:${e.name}`), ['dir:docs', 'dir:src', 'file:LISEZMOI.md']);
    r = await api('/api/v1/projects/stt/repo/tree?path=docs/adr', { token: tok.ana });
    assert.deepEqual(r.json.entries.map((e: any) => e.path), ['docs/adr/0001.md']);
    r = await api('/api/v1/projects/stt/repo/file?path=src/a.rs', { token: tok.ana });
    assert.deepEqual([r.json.content, r.json.binary, r.json.ref], ['fn a() {}\n', false, 'main']);
    assert.equal((await api('/api/v1/projects/stt/repo/file?path=../etc/passwd', { token: tok.ana })).status, 400);
    assert.equal((await api('/api/v1/projects/stt/repo/file?path=absent.md', { token: tok.ana })).status, 404);
    assert.equal((await api('/api/v1/projects/stt/repo/tree?ref=--upload-pack=x', { token: tok.ana })).status, 400);
    assert.equal((await api('/api/v1/projects/stt/repo/tree', { token: tok.eve })).status, 404);

    // La branche de C1 existe dans le dépôt : le cockpit en montre le diff.
    const c1 = await byCode('C1');
    const work = join(base, 'work');
    git(base, 'clone', '--quiet', origin, 'work');
    git(work, 'checkout', '--quiet', '-b', c1.branch);
    writeFileSync(join(work, 'src', 'a.rs'), 'fn a() { println!("STT"); }\n');
    git(work, 'commit', '--quiet', '-am', 'C1');
    git(work, 'push', '--quiet', 'origin', c1.branch);
    await app.repos.refresh(app.projects.get('stt')!);
    r = await api('/api/v1/projects/stt/repo/branches', { token: tok.ana });
    assert.deepEqual(r.json.branches.map((b: any) => b.name).sort(), [c1.branch, 'main'].sort());
    r = await api(`/api/v1/tasks/${c1.id}/diff`, { token: tok.ana });
    assert.deepEqual(r.json.files, [{ status: 'M', path: 'src/a.rs' }]);
    assert.match(r.json.patch, /\+fn a\(\) \{ println!\("STT"\); \}/);
    r = await api(`/api/v1/projects/stt/repo/file?path=src/a.rs&ref=${encodeURIComponent(c1.branch)}`, { token: tok.ana });
    assert.match(r.json.content, /println/);
    // Explorateur : diff d'une branche, commits de toutes les branches (avec la leur), commits d'une branche seule.
    r = await api(`/api/v1/projects/stt/repo/diff?ref=${encodeURIComponent(c1.branch)}`, { token: tok.ana });
    assert.deepEqual([r.json.main_branch, r.json.files], ['main', [{ status: 'M', path: 'src/a.rs' }]]);
    assert.equal((await api('/api/v1/projects/stt/repo/diff', { token: tok.ana })).status, 400);
    r = await api('/api/v1/projects/stt/repo/commits?limit=5', { token: tok.ana });
    assert.deepEqual(r.json.commits[0], { ...r.json.commits[0], subject: 'C1', branch: c1.branch, files: ['src/a.rs'] });
    assert.ok(r.json.commits.some((c: any) => c.branch === 'main' && c.subject === 'départ'));
    r = await api(`/api/v1/projects/stt/repo/commits?ahead=1&ref=${encodeURIComponent(c1.branch)}`, { token: tok.ana });
    assert.deepEqual(r.json.commits.map((c: any) => c.subject), ['C1']);
    r = await api(`/api/v1/projects/stt/repo/commits?since=${Date.now() + 3600_000}`, { token: tok.ana });
    assert.deepEqual(r.json.commits, []);
    assert.equal((await api('/api/v1/projects/stt/repo/commits?ref=--all', { token: tok.ana })).status, 400);
  });
});

// Prompts versionnés (RG_30_18 à RG_30_21) : la cheffe de projet propose à la demande d'un humain, un admin valide ou
// refuse ; chaque version est gardée, et une version précédente se rétablit en nouvelle version.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { type App, buildApp } from '../src/app.ts';
import { client, connectRunner, type FakeRunner, PWD, sleep } from './helpers.ts';

let app: App;
let api: ReturnType<typeof client>;
let runner: FakeRunner;
const tok: Record<string, string> = {};
const uid: Record<string, string> = {};
const PACK_LEA = readFileSync(join(import.meta.dirname, '..', '..', 'pack', 'prompts', 'developpeuse.md'), 'utf8');
const lead = (prompt_changes: unknown, reply = 'Voici ma proposition.') => ({ structured: { reply, plan: null, moves: null, prompt_changes } });

describe('prompts versionnés : proposition, validation, versions, rétablissement', () => {
  let thread = '';
  const msgs = async () => (await api(`/api/v1/threads/${thread}/messages`, { token: tok.ana })).json.messages as any[];
  const ask = async (text: string) => {
    await api(`/api/v1/threads/${thread}/messages`, { token: tok.ana, body: { text } });
    return runner.start('camille', text);
  };

  before(async () => {
    app = await buildApp({ dataDir: ':memory:', webDir: null, port: 0, host: '127.0.0.1' });
    await app.fastify.listen({ host: '127.0.0.1', port: 0 });
    const port = (app.fastify.server.address() as { port: number }).port;
    api = client(`http://127.0.0.1:${port}`);
    await api('/api/v1/setup', { body: { email: 'admin@exemple.fr', name: 'Admin', password: PWD } });
    tok.admin = (await api('/api/v1/auth/login', { body: { email: 'admin@exemple.fr', password: PWD } })).json.token;
    for (const [k, role] of [['sup', 'superviseur'], ['ana', 'user']] as const) {
      uid[k] = (await api('/api/v1/users', { token: tok.admin, body: { email: `${k}@exemple.fr`, name: k[0].toUpperCase() + k.slice(1), role, password: PWD } })).json.user.id;
      tok[k] = (await api('/api/v1/auth/login', { body: { email: `${k}@exemple.fr`, password: PWD } })).json.token;
    }
    const all = (await api('/api/v1/personas', { token: tok.admin })).json.personas;
    for (const id of ['camille', 'lea']) {
      const p = all.find((x: any) => x.id === id);
      await api(`/api/v1/personas/${id}`, { method: 'PUT', token: tok.admin, body: { ...p, provider: 'ollama', model: null } });
    }
    await api('/api/v1/projects', { token: tok.sup, body: { id: 'pv', name: 'Prompts', repo_url: 'https://exemple.fr/pv.git', members: [uid.ana], personas: ['camille', 'lea'] } });
    const join_ = (await api('/api/v1/machines/enrollments', { token: tok.admin, body: {} })).json.token;
    runner = await connectRunner(`ws://127.0.0.1:${port}`, join_, '55555555-5555-4555-8555-555555555555', ['ollama'], 4);
    thread = (await api('/api/v1/projects/pv/threads', { token: tok.ana, body: { persona_id: 'camille' } })).json.thread.id;
  });
  after(async () => {
    runner?.ws.close();
    await app.close();
  });

  let ppLea = '';
  it('RG_30_18 : à la demande d’Ana, Camille propose ; les cibles invalides sont refusées avec la raison ; seuls les admins sont prévenus', async () => {
    const r = await ask('Ajoute dans le prompt de Léa : toujours écrire un test avant le code.');
    // Le message parle de prompt et nomme Léa : la cheffe de projet reçoit la consigne et le prompt de Léa, pas ceux des autres.
    assert.match(r.prompt, /## Prompts de l’équipe/);
    assert.match(r.prompt, /### Léa \(lea\) · prompt de rôle en service, version 2/);
    assert.match(r.prompt, /### Règles communes en service \(version 0, celles du pack\)/);
    assert.ok(!r.prompt.includes('### Camille (camille)'), 'seulement la persona nommée');
    assert.ok(r.output_schema.required.includes('prompt_changes'));
    const text = `${PACK_LEA.trim()}\n\n## Tests\n\nToujours écrire un test avant le code.\n`;
    runner.end(r.run_id, 'ok', lead([
      { target: 'lea', part: 'role', text, summary: 'Test avant le code, demandé par Ana.' },
      { target: 'fantome', part: 'role', text: 'x', summary: 'y' },
      { target: 'commun', part: 'role', text: 'x', summary: 'y' },
    ]));
    await sleep(200);
    const m = await msgs();
    const card = m.find((x) => x.meta?.prompt_id && x.meta?.cards)?.meta.cards[0];
    assert.equal(card.title, 'Prompt à valider : Léa · prompt de rôle');
    assert.deepEqual(card.actions.map((a: any) => a.act), ['goto', 'prompt']);
    const summary = m.at(-1).text;
    assert.match(summary, /^Modifications de prompt proposées par Camille :/);
    assert.match(summary, /- Léa · prompt de rôle : proposée, à valider par un admin\./);
    assert.match(summary, /- fantome : refusée, fantome n’est pas une persona active\./);
    assert.match(summary, /- Règles communes : refusée, les règles communes se proposent avec « part » : « regles »\./);
    const notes = (await api('/api/v1/notifications', { token: tok.admin })).json.notifications;
    assert.ok(notes.some((n: any) => n.kind === 'prompt.a-valider' && n.title === 'Prompt à valider : Léa · prompt de rôle' && n.link.screen === 'prompts'));
    assert.ok(!(await api('/api/v1/notifications', { token: tok.ana })).json.notifications.some((n: any) => n.kind === 'prompt.a-valider'));
    // Les propositions ne se voient et ne se tranchent qu'entre admins, y compris par la carte.
    assert.equal((await api('/api/v1/prompts', { token: tok.sup })).status, 403);
    const g = (await api('/api/v1/prompts', { token: tok.admin })).json;
    const pp = g.proposals.find((x: any) => x.target === 'lea');
    assert.deepEqual([pp.status, pp.part, pp.requested_by, pp.proposed_by, pp.base.trim()], ['proposee', 'role', uid.ana, 'camille', PACK_LEA.trim()]);
    ppLea = pp.id;
    const cardMsg = m.find((x) => x.meta?.prompt_id === ppLea && x.meta?.cards);
    assert.equal((await api(`/api/v1/messages/${cardMsg.id}/cards/0`, { token: tok.ana, body: { action: 1 } })).status, 403);
  });

  it('RG_30_19 : l’admin valide ; Léa passe en version 3 avec son propre prompt de rôle, et le reçoit à l’exécution suivante', async () => {
    const m = await msgs();
    const cardMsg = m.find((x) => x.meta?.prompt_id === ppLea && x.meta?.cards);
    const r = await api(`/api/v1/messages/${cardMsg.id}/cards/0`, { token: tok.admin, body: { action: 1 } });
    assert.equal(r.status, 200, JSON.stringify(r.json));
    assert.equal(r.json.answer.note, 'Version 3 validée par Admin.');
    const lea = (await api('/api/v1/personas', { token: tok.admin })).json.personas.find((p: any) => p.id === 'lea');
    assert.equal(lea.version, 3);
    assert.match(lea.prompt_text, /Toujours écrire un test avant le code\./);
    assert.match((await msgs()).at(-1).text, /^Nouvelle version validée par Admin : Léa · prompt de rôle, version 3\. Léa ouvre une nouvelle session au prochain message\.$/);
    assert.equal((await api(`/api/v1/prompts/proposals/${ppLea}`, { token: tok.admin, body: { action: 'validate' } })).status, 409, 'déjà tranchée');
    // Exécution suivante : le prompt système porte la nouvelle version.
    const t = (await api('/api/v1/projects/pv/threads', { token: tok.ana, body: { persona_id: 'lea' } })).json.thread.id;
    await api(`/api/v1/threads/${t}/messages`, { token: tok.ana, body: { text: 'Bonjour Léa.' } });
    const run = await runner.start('lea', 'Bonjour Léa.');
    assert.match(run.system_prompt, /## Tests\n\nToujours écrire un test avant le code\./);
    runner.end(run.run_id, 'Bonjour.');
    const audit = (await api('/api/v1/audit?action=prompt.valide', { token: tok.admin })).json.entries;
    assert.ok(audit.some((e: any) => e.target_id === 'lea' && e.actor_id && /Léa · prompt de rôle, version 3/.test(e.note)));
  });

  it('RG_30_20 / RG_30_21 : versions du prompt de Léa ; rétablir la version 2 crée la version 4, revenue au prompt du pack', async () => {
    let v = (await api('/api/v1/prompts/lea/versions', { token: tok.admin })).json;
    assert.equal(v.current, 3);
    assert.deepEqual(v.versions.map((x: any) => x.version), [3, 2]);
    assert.match(v.versions[0].note, /^proposée par Camille à la demande de Ana, validée par Admin : Test avant le code, demandé par Ana\.$/);
    assert.equal(v.versions[0].role_override, true);
    assert.equal(v.versions[1].role_override, false);
    assert.equal(v.versions[1].text, PACK_LEA);
    assert.equal((await api('/api/v1/prompts/lea/versions/3/restore', { token: tok.admin, body: {} })).status, 409, 'déjà en service');
    assert.equal((await api('/api/v1/prompts/lea/versions/2/restore', { token: tok.sup, body: {} })).status, 403);
    assert.deepEqual((await api('/api/v1/prompts/lea/versions/2/restore', { token: tok.admin, body: {} })).json, { version: 4 });
    const lea = (await api('/api/v1/personas', { token: tok.admin })).json.personas.find((p: any) => p.id === 'lea');
    assert.deepEqual([lea.version, lea.prompt_text], [4, undefined]);
    v = (await api('/api/v1/prompts/lea/versions', { token: tok.admin })).json;
    assert.deepEqual([v.versions[0].version, v.versions[0].note, v.versions[0].text], [4, 'rétablie depuis la version 2 par Admin', PACK_LEA]);
  });

  it('RG_30_18 : règles communes ; une nouvelle proposition remplace celle qui attendait ; validée, toute l’équipe change de session', async () => {
    const common = (await api('/api/v1/prompts', { token: tok.admin })).json.common;
    assert.equal(common.version, 0);
    let r = await ask('Change les règles communes : tutoie toujours le DP.');
    assert.match(r.prompt, /### Règles communes en service/);
    runner.end(r.run_id, 'ok', lead([{ target: 'commun', part: 'regles', text: `${common.text.trim()}\n- Tutoie le DP.\n`, summary: 'Tutoiement.' }]));
    await sleep(150);
    r = await ask('Finalement, règles communes : tutoie le DP et signe tes messages.');
    runner.end(r.run_id, 'ok', lead([{ target: 'commun', part: 'regles', text: `${common.text.trim()}\n- Tutoie le DP et signe tes messages.\n`, summary: 'Tutoiement et signature.' }]));
    await sleep(150);
    const props = (await api('/api/v1/prompts', { token: tok.admin })).json.proposals.filter((x: any) => x.target === 'commun');
    assert.deepEqual(props.map((x: any) => x.status).sort(), ['proposee', 'remplacee']);
    const open = props.find((x: any) => x.status === 'proposee');
    const p = await api(`/api/v1/prompts/proposals/${open.id}`, { token: tok.admin, body: { action: 'validate' } });
    assert.deepEqual([p.json.proposal.status, p.json.proposal.version], ['validee', 1]);
    assert.match((await msgs()).at(-1).text, /Toutes les personas ouvrent une nouvelle session au prochain message\./);
    // Les règles communes valent pour tous : sessions oubliées, prompt système à jour.
    assert.equal((app.db.prepare('SELECT COUNT(*) AS n FROM persona_sessions').get() as { n: number }).n, 0);
    const t = (await api('/api/v1/projects/pv/threads', { token: tok.ana, body: { persona_id: 'lea' } })).json.thread.id;
    await api(`/api/v1/threads/${t}/messages`, { token: tok.ana, body: { text: 'Re.' } });
    const run = await runner.start('lea', 'Re.');
    assert.equal(run.session_id, null, 'nouvelle session');
    assert.match(run.system_prompt, /- Tutoie le DP et signe tes messages\./);
    runner.end(run.run_id, 'ok');
    // Rétablir les règles du pack : version 2, au texte du pack.
    assert.deepEqual((await api('/api/v1/prompts/commun/versions/0/restore', { token: tok.admin, body: {} })).json, { version: 2 });
    const v = (await api('/api/v1/prompts/commun/versions', { token: tok.admin })).json;
    assert.deepEqual(v.versions.map((x: any) => x.version), [2, 1, 0]);
    assert.equal(v.versions[0].text, common.text);
  });

  it('RG_30_19 : refus avec une raison ; une proposition dont le prompt a changé entre-temps ne se valide pas', async () => {
    let r = await ask('Ajoute à Léa une consigne : commits en anglais.');
    runner.end(r.run_id, 'ok', lead([{ target: 'lea', part: 'consignes', text: 'Messages de commit en anglais.', summary: 'Commits en anglais.' }]));
    await sleep(150);
    let pp = (await api('/api/v1/prompts', { token: tok.admin })).json.proposals.find((x: any) => x.status === 'proposee');
    assert.equal((await api(`/api/v1/prompts/proposals/${pp.id}`, { token: tok.admin, body: { action: 'oups' } })).status, 400);
    const ref = await api(`/api/v1/prompts/proposals/${pp.id}`, { token: tok.admin, body: { action: 'refuse', note: 'On garde le français.' } });
    assert.deepEqual([ref.json.proposal.status, ref.json.proposal.note], ['refusee', 'On garde le français.']);
    assert.equal((await msgs()).at(-1).text, 'Proposition refusée par Admin : Léa · consignes propres. On garde le français.');
    // Nouvelle proposition, puis la fiche de Léa est modifiée dans l'éditeur : la proposition est périmée.
    r = await ask('Consigne pour Léa : commits courts.');
    runner.end(r.run_id, 'ok', lead([{ target: 'lea', part: 'consignes', text: 'Messages de commit courts.', summary: 'Commits courts.' }]));
    await sleep(150);
    pp = (await api('/api/v1/prompts', { token: tok.admin })).json.proposals.find((x: any) => x.status === 'proposee');
    const lea = (await api('/api/v1/personas', { token: tok.admin })).json.personas.find((p: any) => p.id === 'lea');
    await api('/api/v1/personas/lea', { method: 'PUT', token: tok.admin, body: { ...lea, consignes: 'Toujours relire son diff.' } });
    const stale = await api(`/api/v1/prompts/proposals/${pp.id}`, { token: tok.admin, body: { action: 'validate' } });
    assert.deepEqual([stale.status, stale.json.error], [409, 'stale']);
    // L'édition dans l'éditeur est aussi une version notée.
    const v = (await api('/api/v1/prompts/lea/versions', { token: tok.admin })).json;
    assert.deepEqual([v.versions[0].version, v.versions[0].consignes, v.versions[0].note], [5, 'Toujours relire son diff.', 'fiche modifiée']);
    const audit = (await api('/api/v1/audit?action=prompt.refuse', { token: tok.admin })).json.entries;
    assert.equal(audit.length, 1);
  });

  it('RG_30_18 : sans demande d’un humain (compte rendu de tâche), une proposition de prompt est ignorée', async () => {
    const task = { id: 'T1', title: 'Tâche T1', brief: 'Brief.', acceptance: ['T1 livrée'], assignee: 'lea', effort: 'medium', depends_on: [], estimate_human_h: 1, needs_review: false };
    const r = await ask('Un plan pour T1.');
    runner.end(r.run_id, 'ok', { structured: { reply: 'Plan.', plan: { lot: { id: 'L1', title: 'Lot', goal: '', is_new: true }, summary: '', tasks: [task], risks: [], questions_for_dp: [] }, moves: null, prompt_changes: null } });
    await sleep(150);
    const pl = (await api('/api/v1/projects/pv/plans', { token: tok.ana })).json.plans[0];
    await api(`/api/v1/plans/${pl.id}/decision`, { token: tok.ana, body: { action: 'validate' } });
    const t1 = await runner.start('lea', 'Tâche T1');
    runner.end(t1.run_id, '', { structured: { task_id: 'T1', status: 'done', summary: 'Fait.', files_changed: [], tests: [], decisions: [], open_questions: [], handoffs: [], next_steps: [], review: null } });
    const cr = await runner.start('camille', 'Rapport de fin de tâche T1');
    assert.ok(!cr.prompt.includes('## Prompts de l’équipe'), 'pas de consigne de prompts dans un compte rendu');
    runner.end(cr.run_id, 'ok', lead([{ target: 'lea', part: 'consignes', text: 'Toujours plus vite.', summary: 'Vitesse.' }], 'T1 est faite.'));
    await sleep(150);
    const planThread = pl.thread_id;
    const last = (await api(`/api/v1/threads/${planThread}/messages`, { token: tok.ana })).json.messages.at(-1);
    assert.equal(last.text, 'Modifications de prompt ignorées : Camille ne les propose qu’à la demande d’un humain.');
    assert.ok(!(await api('/api/v1/prompts', { token: tok.admin })).json.proposals.some((x: any) => x.text === 'Toujours plus vite.'));
  });
});

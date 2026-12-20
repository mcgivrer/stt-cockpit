// Lot S4 : notifications (RG_35) et cartes des fils (RG_34_07, RG_34_08).
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { WebSocket } from 'ws';
import { type App, buildApp } from '../src/app.ts';
import { cleanCard, extractCards } from '../src/cards.ts';
import { client, connectRunner, FakeRunner, PWD, sleep } from './helpers.ts';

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
  lot: { id: 'L1', title: 'Export CSV', goal: 'Un export par mois.', is_new: true },
  summary: 'Du code relu, puis une analyse.',
  tasks: [task('T1', 'lea', [], true), task('T2', 'remi', ['T1']), task('T3', 'hugo', ['T2'])],
  risks: [],
  questions_for_dp: [],
};

/** Client WebSocket d'un compte : garde les événements reçus. */
async function listen(wsBase: string, token: string): Promise<{ ws: WebSocket; events: any[] }> {
  const ws = new WebSocket(`${wsBase}/ws/client?token=${token}`);
  const events: any[] = [];
  ws.on('message', (raw) => events.push(JSON.parse(raw.toString())));
  await new Promise((r) => ws.once('open', r));
  return { ws, events };
}

describe('cartes : nettoyage (RG_34_08)', () => {
  it('une persona n’a que choose et goto, vers une page connue, quatre boutons au plus', () => {
    const c = cleanCard(
      {
        kind: 'decision',
        title: 'Cible arm64 ?',
        text: 'Une décision.',
        actions: [
          { label: 'Oui', act: 'choose', arg: 'Oui, on l’ajoute.' },
          { label: 'Fusionner', act: 'merge', arg: { task_id: 'x' } },
          { label: 'Ailleurs', act: 'goto', arg: 'https://exemple.fr' },
          { label: 'Kanban', act: 'goto', arg: 'taches' },
          { label: 'Non', act: 'choose' },
          { label: 'Peut-être', act: 'choose', arg: 'p' },
          { label: 'Plus tard', act: 'choose', arg: 'l' },
        ],
      },
      false,
    )!;
    assert.deepEqual(
      c.actions.map((a) => [a.act, a.arg]),
      [
        ['choose', 'Oui, on l’ajoute.'],
        ['goto', 'taches'],
        ['choose', 'Non'],
        ['choose', 'p'],
      ],
    );
    assert.equal(c.level, 'info');
    // Le cockpit, lui, a open-doc et merge.
    assert.equal(cleanCard({ kind: 'revue', actions: [{ label: 'Valider', act: 'merge', arg: { task_id: 'x' } }] }, true)!.actions[0].act, 'merge');
    // Genre inconnu : information ; bloc illisible : null.
    assert.equal(cleanCard({ kind: 'pirate', title: 'x' }, false)!.kind, 'info');
    assert.deepEqual(extractCards('Avant\n```card\n{"title": "ok"}\n```\n```card\n{pas du json}\n```').map((x) => x?.title ?? null), ['ok', null]);
  });
});

describe('lot S4 : notifications et cartes', () => {
  let app: App;
  let api: ReturnType<typeof client>;
  let runner: FakeRunner;
  let wsBase = '';
  const tok: Record<string, string> = {};
  const uid: Record<string, string> = {};
  const socks: Record<string, { ws: WebSocket; events: any[] }> = {};
  const notes = async (who: string) => (await api('/api/v1/notifications', { token: tok[who] })).json;
  const kinds = async (who: string) => (await notes(who)).notifications.map((n: any) => n.kind);
  const board = async () => (await api('/api/v1/projects/stt/tasks', { token: tok.ana })).json.tasks as any[];
  const byCode = async (code: string) => (await board()).find((t) => t.code === code);
  const msgs = async (thread: string, who = 'ana') => (await api(`/api/v1/threads/${thread}/messages`, { token: tok[who] })).json.messages as any[];

  before(async () => {
    app = await buildApp({ dataDir: ':memory:', webDir: null, port: 0, host: '127.0.0.1', allowFileRepos: true });
    await app.fastify.listen({ host: '127.0.0.1', port: 0 });
    const port = (app.fastify.server.address() as { port: number }).port;
    api = client(`http://127.0.0.1:${port}`);
    wsBase = `ws://127.0.0.1:${port}`;
    await api('/api/v1/setup', { body: { email: 'admin@exemple.fr', name: 'Admin', password: PWD } });
    tok.admin = (await api('/api/v1/auth/login', { body: { email: 'admin@exemple.fr', password: PWD } })).json.token;
    uid.admin = (await api('/api/v1/auth/me', { token: tok.admin })).json.user.id;
    for (const [k, role] of [['sup', 'superviseur'], ['ana', 'user'], ['eve', 'user']] as const) {
      uid[k] = (await api('/api/v1/users', { token: tok.admin, body: { email: `${k}@exemple.fr`, name: k[0].toUpperCase() + k.slice(1), role, password: PWD } })).json.user.id;
      tok[k] = (await api('/api/v1/auth/login', { body: { email: `${k}@exemple.fr`, password: PWD } })).json.token;
    }
    const all = (await api('/api/v1/personas', { token: tok.admin })).json.personas;
    for (const id of ['camille', 'lea', 'remi', 'hugo']) {
      const p = all.find((x: any) => x.id === id);
      const budget = id === 'hugo' ? { tokens_per_day: 1000, usd_equiv_per_day: 100, usd_equiv_per_task: 5 } : p.budget;
      await api(`/api/v1/personas/${id}`, { method: 'PUT', token: tok.admin, body: { ...p, provider: 'ollama', model: null, budget } });
    }
    // Le dépôt n'est jamais lu ici : le runner simulé rend les bilans git.
    await api('/api/v1/projects', { token: tok.sup, body: { id: 'stt', name: 'STT', repo_url: 'file:///tmp/stt-notifications.git', members: [uid.ana], personas: ['camille', 'lea', 'remi', 'hugo'] } });
    const join_ = (await api('/api/v1/machines/enrollments', { token: tok.admin, body: {} })).json.token;
    runner = await connectRunner(wsBase, join_, '55555555-5555-4555-8555-555555555555', ['ollama'], 8);
    for (const k of ['admin', 'sup', 'ana', 'eve']) socks[k] = await listen(wsBase, tok[k]);
  });
  after(async () => {
    for (const s of Object.values(socks)) s.ws.close();
    runner?.ws.close();
    await app.close();
  });

  let sujet: any;
  it('RG_36_02 : un sujet confié par le superviseur notifie la seule personne assignée, en direct', async () => {
    sujet = (await api('/api/v1/sujets', { token: tok.sup, body: { project_id: 'stt', title: 'Export CSV', assignee_id: uid.ana } })).json.sujet;
    const n = await notes('ana');
    assert.equal(n.unread, 1);
    assert.deepEqual([n.notifications[0].kind, n.notifications[0].level, n.notifications[0].title], ['sujet.assigne', 'info', 'Nouveau sujet : Export CSV']);
    assert.deepEqual(n.notifications[0].link, { screen: 'accueil', sujet_id: sujet.id });
    assert.equal(n.notifications[0].project_id, 'stt');
    for (const k of ['sup', 'admin', 'eve']) assert.deepEqual(await kinds(k), [], k);
    await sleep(50);
    const live = socks.ana.events.filter((e) => e.type === 'notification.created');
    assert.deepEqual([live.length, live[0].unread, live[0].notification.title], [1, 1, 'Nouveau sujet : Export CSV']);
    // RG_35_01 : un admin ne reçoit pas les notifications des autres, même en direct.
    assert.equal(socks.admin.events.filter((e) => e.type === 'notification.created').length, 0);
    // Un sujet que l'on se donne à soi-même ne notifie personne.
    await api('/api/v1/sujets', { token: tok.ana, body: { project_id: 'stt', title: 'Pour moi' } });
    assert.equal((await notes('ana')).unread, 1);
  });

  let cadrage = '';
  it('RG_35 : un plan proposé notifie la personne qui a fait la demande ; validé, il notifie le créateur du sujet', async () => {
    cadrage = (await api(`/api/v1/sujets/${sujet.id}/cadrage`, { method: 'POST', token: tok.ana })).json.thread.id;
    const q = await runner.start('camille');
    runner.end(q.run_id, '', { structured: { reply: 'Voici le plan.', plan: PLAN } });
    await sleep(150);
    let n = (await notes('ana')).notifications[0];
    assert.deepEqual([n.kind, n.title, n.text], ['plan.a-valider', 'Plan à valider', 'Camille propose 3 tâche(s) : Export CSV.']);
    assert.equal(n.link.thread_id, cadrage);
    assert.match(n.link.plan_id, /^pl-/);
    assert.deepEqual(await kinds('sup'), []);
    await api(`/api/v1/plans/${n.link.plan_id}/decision`, { token: tok.ana, body: { action: 'validate' } });
    n = (await notes('sup')).notifications[0];
    assert.deepEqual([n.kind, n.level, n.title], ['sujet.plan-valide', 'good', 'Sujet en réalisation : Export CSV']);
  });

  let t1: any;
  it('RG_35 : la revue demandée notifie les membres du projet ; la revue approuvée publie une carte « revue prête »', async () => {
    t1 = await runner.start('lea');
    runner.end(t1.run_id, '', { structured: report('T1'), git: FakeRunner.git({ branch: t1.workspace.branch, commits: 2, files: ['src/export.rs', 'tests/export.rs'] }) });
    const r2 = await runner.start('remi');
    for (const k of ['ana', 'sup']) {
      const n = (await notes(k)).notifications[0];
      assert.deepEqual([n.kind, n.title, n.text], ['tache.revue', 'Revue demandée : T1 · Tâche T1', 'Léa a terminé ; Rémi relit avant fusion.'], k);
    }
    // Ni l'admin, qui n'est pas membre, ni un compte hors du projet.
    assert.deepEqual(await kinds('admin'), []);
    assert.deepEqual(await kinds('eve'), []);
    // Pas encore de carte : Rémi relit d'abord.
    assert.equal((await msgs(cadrage)).filter((m) => m.meta?.cards).length, 0);
    runner.end(r2.run_id, '', { structured: report('T2', 'done', { verdict: 'approved', findings: [] }) });
    await sleep(150);
    const card = (await msgs(cadrage)).filter((m) => m.meta?.cards).at(-1);
    const c = card.meta.cards[0];
    assert.deepEqual([card.from_kind, c.kind, c.title], ['system', 'revue', 'Revue prête : T1 · Tâche T1']);
    assert.equal(c.text, 'Léa a terminé ; Rémi a approuvé. Valide la revue : le superviseur du projet ou un admin fusionne ensuite la branche.');
    assert.deepEqual(c.fields, [
      ['Branche', t1.workspace.branch],
      ['Commits', '2'],
      ['Fichiers', 'src/export.rs, tests/export.rs'],
    ]);
    assert.deepEqual(
      c.actions.map((a: any) => [a.act, a.arg]),
      [
        ['open-doc', { project_id: 'stt', branch: t1.workspace.branch, path: 'src/export.rs' }],
        ['merge', { task_id: (await byCode('T1')).id }],
        ['goto', 'taches'],
      ],
    );
    assert.deepEqual(card.answers, {});
    await runner.start('camille', 'Rapport de fin de tâche T1').then((x) => runner.end(x.run_id, 'ok'));
    await runner.start('camille', 'Rapport de fin de tâche T2').then((x) => runner.end(x.run_id, 'ok'));
  });

  it('RG_34_08 : un membre valide la revue depuis la carte, une seule fois ; le superviseur apprend que la fusion l’attend', async () => {
    const card = (await msgs(cadrage)).filter((m) => m.meta?.cards?.[0]?.kind === 'revue').at(-1);
    // Une action qui ne fait que naviguer ne s'enregistre pas ; un compte qui ne lit pas le fil ne répond pas.
    assert.equal((await api(`/api/v1/messages/${card.id}/cards/0`, { token: tok.ana, body: { action: 2 } })).status, 400);
    assert.equal((await api(`/api/v1/messages/${card.id}/cards/0`, { token: tok.eve, body: { action: 1 } })).status, 404);
    const r = await api(`/api/v1/messages/${card.id}/cards/0`, { token: tok.ana, body: { action: 1 } });
    assert.equal(r.status, 200, JSON.stringify(r.json));
    assert.deepEqual([r.json.answer.label, r.json.answer.by_name, r.json.answer.note], ['Valider la revue', 'Ana', 'Revue validée par Ana : la fusion attend le superviseur du projet.']);
    assert.equal(r.json.message.answers[0].by_id, uid.ana);
    assert.equal((await byCode('T1')).merge_state, 'revue-validee');
    const again = await api(`/api/v1/messages/${card.id}/cards/0`, { token: tok.ana, body: { action: 1 } });
    assert.deepEqual([again.status, again.json.error], [409, 'answered']);
    // La réponse se voit dans le fil, avec qui et quand.
    const seen = (await msgs(cadrage)).find((m) => m.id === card.id);
    assert.deepEqual([seen.answers[0].action, typeof seen.answers[0].at], [1, 'number']);
    await sleep(50);
    assert.ok(socks.ana.events.some((e) => e.type === 'card.answered' && e.message_id === card.id && e.answer.by_id === uid.ana));
    const n = (await notes('sup')).notifications[0];
    assert.deepEqual([n.kind, n.title], ['fusion.a-faire', 'Fusion à faire : T1 · Tâche T1']);
  });

  it('RG_35 : la fusion notifie les membres et publie une carte « livrable » ; un échec notifie et publie une carte « échec »', async () => {
    const id = (await byCode('T1')).id;
    await api(`/api/v1/tasks/${id}/merge`, { token: tok.sup, body: {} });
    const m = await runner.mergeRequest();
    runner.mergeResult(m.req_id, 'merged', { head: 'cafe1234beef' });
    await sleep(150);
    for (const k of ['ana', 'sup']) {
      const n = (await notes(k)).notifications[0];
      assert.deepEqual([n.kind, n.level, n.title, n.text], ['fusion', 'good', `Fusion : ${t1.workspace.branch}`, 'T1 · Tâche T1, fusionnée dans main par Sup.'], k);
      assert.deepEqual(n.link, { screen: 'projet', tab: 'worktrees', task_id: id });
    }
    const liv = (await msgs(cadrage)).filter((x) => x.meta?.cards?.[0]?.kind === 'livrable').at(-1).meta.cards[0];
    assert.equal(liv.title, 'Livré : T1 · Tâche T1');
    assert.deepEqual(liv.fields[0], ['Commit', 'cafe1234beef']);
    assert.deepEqual(liv.actions[0], { label: 'Voir le livrable', act: 'open-doc', arg: { project_id: 'stt', branch: 'main', path: 'src/export.rs' } });

    // T3 échoue.
    const t3 = await runner.start('hugo');
    runner.end(t3.run_id, '', { status: 'error' });
    await sleep(150);
    for (const k of ['ana', 'sup']) {
      const n = (await notes(k)).notifications[0];
      assert.deepEqual([n.kind, n.level, n.title, n.text], ['tache.echec', 'bad', 'Échec : T3 · Tâche T3', 'échec simulé'], k);
    }
    const ech = (await msgs(cadrage)).filter((x) => x.meta?.cards?.[0]?.kind === 'echec').at(-1).meta.cards[0];
    assert.deepEqual([ech.title, ech.fields[0], ech.actions[0].arg], ['Échec : T3 · Tâche T3', ['Persona', 'Hugo'], 'taches']);
  });

  it('RG_34_07 : la carte de décision d’une persona est gardée nettoyée ; y répondre écrit dans le fil et relance la persona', async () => {
    await api(`/api/v1/threads/${cadrage}/messages`, { token: tok.ana, body: { text: 'Et pour la suite ?' } });
    const q = await runner.start('camille', 'Et pour la suite ?');
    const block = JSON.stringify({ kind: 'decision', title: 'Format des dates ?', text: 'Deux choix.', actions: [{ label: 'ISO', act: 'choose', arg: 'Dates ISO 8601.' }, { label: 'Fusionner', act: 'merge', arg: {} }, { label: 'Locales', act: 'choose', arg: 'Dates à la française.' }] });
    runner.end(q.run_id, '', { structured: { reply: `Une question.\n\n\`\`\`card\n${block}\n\`\`\`\n\n\`\`\`card\n{cassé\n\`\`\``, plan: null } });
    await sleep(150);
    const m = (await msgs(cadrage)).filter((x) => x.from_kind === 'persona').at(-1);
    assert.match(m.text, /```card/);
    assert.deepEqual(
      m.meta.cards.map((c: any) => c && c.actions.map((a: any) => a.label)),
      [['ISO', 'Locales'], null],
    );
    const r = await api(`/api/v1/messages/${m.id}/cards/0`, { token: tok.ana, body: { action: 1 } });
    assert.equal(r.status, 200, JSON.stringify(r.json));
    const user = (await msgs(cadrage)).filter((x) => x.from_kind === 'user').at(-1);
    assert.equal(user.text, 'Dates à la française.');
    const next = await runner.start('camille', 'Dates à la française.');
    runner.end(next.run_id, '', { structured: { reply: 'Noté.', plan: null } });
    assert.equal((await api(`/api/v1/messages/${m.id}/cards/0`, { token: tok.ana, body: { action: 0 } })).status, 409);
    assert.equal((await api(`/api/v1/messages/${m.id}/cards/1`, { token: tok.ana, body: { action: 0 } })).status, 404, 'carte illisible');
    await sleep(100);
  });

  it('RG_35_05 / RG_26_12 : budget du jour d’une persona, à 80 % puis 100 %, une fois par seuil, pour les comptes qui la voient', async () => {
    // Hugo : 1 000 tokens par jour. Sa tâche T3 en a déjà consommé 150.
    await api('/api/v1/projects/stt/threads', { token: tok.ana, body: { persona_id: 'hugo' } }).then(async (r) => {
      const th = r.json.thread.id;
      await api(`/api/v1/threads/${th}/messages`, { token: tok.ana, body: { text: 'Une analyse rapide.' } });
      let s = await runner.start('hugo', 'Une analyse rapide.');
      runner.end(s.run_id, 'Voilà.', { usage: { input: 500, output: 200 } }); // 850 / 1 000
      await sleep(150);
      for (const k of ['admin', 'sup', 'ana']) {
        const n = (await notes(k)).notifications[0];
        assert.deepEqual([n.kind, n.level, n.title], ['budget', 'warn', 'Budget du jour de Hugo à 85 %'], k);
        assert.deepEqual(n.link, { screen: 'consommation', persona_id: 'hugo' });
      }
      assert.deepEqual(await kinds('eve'), [], 'Hugo n’est dans aucun projet d’Eve');
      await api(`/api/v1/threads/${th}/messages`, { token: tok.ana, body: { text: 'Encore.' } });
      s = await runner.start('hugo', 'Encore.');
      runner.end(s.run_id, 'Voilà.', { usage: { input: 100, output: 100 } }); // 1 050
      await sleep(150);
      assert.deepEqual(((await notes('admin')).notifications[0]).title, 'Budget du jour de Hugo atteint');
      await api(`/api/v1/threads/${th}/messages`, { token: tok.ana, body: { text: 'Toujours.' } });
      s = await runner.start('hugo', 'Toujours.');
      runner.end(s.run_id, 'Voilà.');
      await sleep(150);
      assert.equal((await kinds('admin')).filter((k: string) => k === 'budget').length, 2, 'une seule fois par seuil');
    });
  });

  it('RG_35_02 / RG_35_06 : lecture propre au compte, quarante dans le panneau, 200 et 30 jours au plus', async () => {
    const before = await notes('ana');
    assert.ok(before.unread > 1);
    const first = before.notifications[0];
    assert.equal((await api(`/api/v1/notifications/${first.id}/read`, { token: tok.sup, body: {} })).status, 404, 'pas la sienne');
    const r = await api(`/api/v1/notifications/${first.id}/read`, { token: tok.ana, body: {} });
    assert.equal(r.json.unread, before.unread - 1);
    assert.equal((await notes('ana')).notifications[0].read_at !== null, true);
    await sleep(50);
    assert.ok(socks.ana.events.some((e) => e.type === 'notification.read' && e.ids[0] === first.id));
    assert.equal((await api('/api/v1/notifications/read-all', { token: tok.ana, body: {} })).json.unread, 0);
    assert.ok((await notes('sup')).unread > 0, 'la lecture d’Ana ne touche pas celle de Sup');

    for (let i = 0; i < 230; i++) app.notifications.notify([uid.eve], { kind: 'essai', level: 'info', title: `Essai ${i}`, link: { screen: 'accueil' } });
    const eve = await notes('eve');
    assert.deepEqual([eve.notifications.length, eve.unread, eve.notifications[0].title], [40, 200, 'Essai 229']);
    app.db.prepare('UPDATE notifications SET created_at = created_at - ? WHERE user_id = ? AND title IN (?, ?)').run(31 * 86_400_000, uid.eve, 'Essai 229', 'Essai 228');
    assert.equal(app.notifications.purge(), 2);
    assert.equal((await notes('eve')).unread, 198);
    // Un compte désactivé ne reçoit plus rien.
    await api(`/api/v1/users/${uid.eve}`, { method: 'PATCH', token: tok.admin, body: { status: 'desactive' } });
    assert.deepEqual(app.notifications.notify([uid.eve], { kind: 'essai', level: 'info', title: 'Après', link: { screen: 'accueil' } }), []);
  });
});

describe('RG_35_05 : machine hors ligne après trois battements manqués, puis de retour', () => {
  let app: App;
  let api: ReturnType<typeof client>;
  let wsBase = '';
  let admin = '';
  let join_ = '';
  const UUID = '66666666-6666-4666-8666-666666666666';

  before(async () => {
    app = await buildApp({ dataDir: ':memory:', webDir: null, port: 0, host: '127.0.0.1', heartbeatSeconds: 0.2 });
    await app.fastify.listen({ host: '127.0.0.1', port: 0 });
    const port = (app.fastify.server.address() as { port: number }).port;
    api = client(`http://127.0.0.1:${port}`);
    wsBase = `ws://127.0.0.1:${port}`;
    await api('/api/v1/setup', { body: { email: 'admin@exemple.fr', name: 'Admin', password: PWD } });
    admin = (await api('/api/v1/auth/login', { body: { email: 'admin@exemple.fr', password: PWD } })).json.token;
    join_ = (await api('/api/v1/machines/enrollments', { token: admin, body: {} })).json.token;
  });
  after(async () => {
    await app.close();
  });

  const titles = async () => (await api('/api/v1/notifications', { token: admin })).json.notifications.map((n: any) => n.title);

  it('une coupure plus courte que le délai ne dit rien ; plus longue, les admins sont prévenus, puis du retour', async () => {
    let r = await connectRunner(wsBase, join_, UUID);
    const machineToken = r.machineToken!;
    // Coupure de 200 ms, délai de 600 ms (trois battements de 200 ms) : rien.
    r.ws.close();
    await sleep(200);
    r = await connectRunner(wsBase, machineToken, UUID);
    await sleep(700);
    assert.deepEqual(await titles(), []);
    r.ws.close();
    await sleep(900);
    assert.deepEqual(await titles(), ['runner-6666 est hors ligne']);
    r = await connectRunner(wsBase, machineToken, UUID);
    assert.deepEqual(await titles(), ['runner-6666 est de retour en ligne', 'runner-6666 est hors ligne']);
    // Le runner bat : il reste en ligne bien au-delà du délai.
    await sleep(900);
    assert.equal(app.hub.isOnline(UUID), true);
    r.ws.close();
  });

  it('une connexion ouverte mais muette depuis trois battements est fermée et signalée', async () => {
    const enroll = (await api('/api/v1/machines/enrollments', { token: admin, body: {} })).json.token;
    const r = await connectRunner(wsBase, enroll, '77777777-7777-4777-8777-777777777777');
    if ((r as any).beat) clearInterval((r as any).beat); // runner figé : il ne bat plus
    const closed = new Promise<number>((res) => r.ws.once('close', (code) => res(code)));
    app.hub.runners.get('77777777-7777-4777-8777-777777777777')!.lastSeen -= 10_000;
    app.presence.sweep();
    assert.equal(await closed, 4408);
    assert.equal((await titles())[0], 'runner-7777 est hors ligne');
  });
});

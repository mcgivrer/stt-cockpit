// Lot W7, personas : fiches validées entre elles (prénoms, alias, relecteur), versions et historique (RG_30_14), prompt au
// nom de la persona avec ses consignes, archivage (RG_30_13, RG_30_15), configuration par défaut (RG_30_02), import et
// export YAML au format du pack (RG_30_03), catalogue de l'éditeur (RG_30_04, RG_30_07).
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { type App, buildApp } from '../src/app.ts';
import { client, PWD } from './helpers.ts';

let app: App;
let api: ReturnType<typeof client>;
let tok = '';
let userTok = '';

const zoe = {
  id: 'zoe', name: 'Zoé', aliases: ['data'], role: 'développeuse', version: 1, provider: 'claude', model: 'sonnet',
  effort: 'medium', effort_bounds: ['low', 'high'], access: 'write', paths: ['src/data/'], placement: {},
  prompt: 'prompts/developpeuse.md', review_by: 'remi', budget: { tokens_per_day: 1000000, usd_equiv_per_day: 10, usd_equiv_per_task: 2 },
  icone: { id: 'data', couleur: 'violet' },
};

describe('lot W7 : personas', () => {
  before(async () => {
    app = await buildApp({ dataDir: ':memory:', webDir: null, port: 0, host: '127.0.0.1' });
    await app.fastify.listen({ host: '127.0.0.1', port: 0 });
    api = client(`http://127.0.0.1:${(app.fastify.server.address() as { port: number }).port}`);
    await api('/api/v1/setup', { body: { email: 'admin@exemple.fr', name: 'Admin', password: PWD } });
    tok = (await api('/api/v1/auth/login', { body: { email: 'admin@exemple.fr', password: PWD } })).json.token;
    await api('/api/v1/users', { token: tok, body: { email: 'ana@exemple.fr', name: 'Ana', role: 'user', password: PWD } });
    userTok = (await api('/api/v1/auth/login', { body: { email: 'ana@exemple.fr', password: PWD } })).json.token;
  });
  after(async () => {
    await app.close();
  });

  it('catalogue de l’éditeur : modèles de rôle du pack, prompts, réserve de prénoms ; réservé aux admins', async () => {
    assert.equal((await api('/api/v1/personas/catalog', { token: userTok })).status, 403);
    const c = (await api('/api/v1/personas/catalog', { token: tok })).json;
    assert.equal(c.templates.length, 8);
    assert.ok(c.prompts._commun && c.prompts['prompts/developpeuse.md']);
    assert.ok(c.prenoms.length > 20 && c.prenoms.includes('Adèle'));
  });

  it('création : fiche validée, puis entre fiches (prénom, alias, relecteur)', async () => {
    const post = (body: unknown) => api('/api/v1/personas', { token: tok, body });
    assert.match((await post({ ...zoe, name: 'Léa' })).json.message, /@lea est déjà pris par Léa/);
    assert.match((await post({ ...zoe, aliases: ['CP'] })).json.message, /@cp est déjà pris par Camille/);
    assert.match((await post({ ...zoe, review_by: 'zoe' })).json.message, /ne se relit pas/);
    assert.match((await post({ ...zoe, review_by: 'personne' })).json.message, /review_by : personne/);
    assert.match((await post({ ...zoe, paths: [] })).json.message, /paths/);
    assert.match((await post({ ...zoe, paths: ['../etc/'] })).json.message, /doit rester dans le dépôt/);
    assert.match((await post({ ...zoe, prompt: 'prompts/inconnu.md' })).json.message, /absent du pack/);
    assert.match((await post({ ...zoe, consignes: 'x'.repeat(4001) })).json.message, /consignes/);
    const r = await post({ ...zoe, version: 7 });
    assert.equal(r.status, 201);
    assert.equal(r.json.persona.version, 1, 'une fiche nouvelle commence en version 1');
    assert.equal((await post(zoe)).status, 409);
  });

  it('RG_30_14 : version suivante si ce que reçoit le CLI change ; fiche remplacée gardée dans l’historique', async () => {
    const put = (body: unknown) => api('/api/v1/personas/zoe', { method: 'PUT', token: tok, body });
    let p = (await put({ ...zoe, effort: 'high', version: 99 })).json.persona;
    assert.deepEqual([p.version, p.effort], [1, 'high'], 'effort seul : même version, même session');
    p = (await put({ ...p, consignes: 'Écris les tests avant le code.' })).json.persona;
    assert.equal(p.version, 2, 'consignes : nouvelle version');
    p = (await put({ ...p, model: 'opus' })).json.persona;
    assert.equal(p.version, 3);
    assert.equal((await put(p)).json.persona.version, 3, 'rien ne change : rien d’enregistré');
    const h = (await api('/api/v1/personas/zoe/history', { token: tok })).json.history;
    assert.deepEqual(h.map((x: any) => x.version), [2, 1, 1]);
    assert.ok(h.every((x: any) => x.replaced_by && x.name === 'Zoé'));
    // Aperçu : prompt au nom de la persona, consignes à la fin ; version qu'aurait la fiche.
    const pv = (await api('/api/v1/personas/preview', { token: tok, body: { ...p, name: 'Zoé', role: 'experte data', consignes: 'Toujours des tests.' } })).json;
    assert.deepEqual(pv.problems, []);
    assert.equal(pv.version, 4);
    assert.match(pv.prompt, /^# Zoé, experte data$/m);
    assert.ok(!/^# Léa/m.test(pv.prompt), 'le titre du prompt du pack ne garde pas le prénom d’origine');
    assert.match(pv.prompt, /## Consignes propres\n\nToujours des tests\.\n$/);
    assert.match(pv.prompt, /^# Règles communes/);
    // Règles communes sans nom en dur : le DP est l'humain du fil ou le superviseur, la cheffe de projet vient du tableau.
    assert.ok(!/Frédéric|de Camille|\[Tâche/.test(pv.prompt), 'pas de nom ni d’en-tête périmé dans les règles communes');
    assert.match(pv.prompt, /Le DP \(directeur de projet\), c'est la personne qui t'écrit dans le fil/);
    assert.match(pv.prompt, /Le message commence par `# Tâche T12 · titre`/);
    assert.match(pv.prompt, /^\| Zoé \| zoe \| Développeuse \|$/m, 'tableau de l’équipe tiré des personas actives');
    assert.match(pv.prompt, /^\| Camille \| camille \| Cheffe de projet \|$/m);
  });

  it('archivage : jamais la seule cheffe de projet ; attend la fin des exécutions (RG_30_13, RG_30_15)', async () => {
    const act = (id: string, a: string) => api(`/api/v1/personas/${id}/${a}`, { token: tok, body: {} });
    const r = await act('camille', 'archive');
    assert.deepEqual([r.status, r.json.error], [409, 'last_lead']);
    const camille = (await api('/api/v1/personas', { token: tok })).json.personas.find((p: any) => p.id === 'camille');
    assert.match((await api('/api/v1/personas/camille', { method: 'PUT', token: tok, body: { ...camille, role: 'architecte' } })).json.message, /seule cheffe de projet/);
    // Une exécution en file pour Zoé (aucun runner) : l'archivage attend.
    const t = (await api('/api/v1/threads', { token: tok, body: { persona_id: 'zoe' } })).json.thread;
    const m = await api(`/api/v1/threads/${t.id}/messages`, { token: tok, body: { text: 'Bonjour' } });
    assert.equal(m.status, 201);
    const b = await act('zoe', 'archive');
    assert.deepEqual([b.status, b.json.error], [409, 'busy']);
    await api(`/api/v1/runs/${m.json.runs[0].id}/cancel`, { token: tok, body: {} });
    const ok = await act('zoe', 'archive');
    assert.equal(ok.json.persona.status, 'archived');
    assert.ok(!(await api('/api/v1/personas', { token: tok })).json.personas.some((p: any) => p.id === 'zoe'));
    // Archivée, son prénom reste pris (RG_30_08).
    assert.match((await api('/api/v1/personas', { token: tok, body: { ...zoe, id: 'zoe2' } })).json.message, /@zoe est déjà pris/);
    assert.equal((await act('zoe', 'restore')).json.persona.status, 'active');
  });

  it('export YAML au format du pack, réimportable ; import analysé puis appliqué, tout ou rien (RG_30_03)', async () => {
    assert.equal((await api('/api/v1/personas/export', { token: userTok })).status, 403);
    const res = await fetch(`http://127.0.0.1:${(app.fastify.server.address() as { port: number }).port}/api/v1/personas/export`, { headers: { authorization: `Bearer ${tok}` } });
    assert.match(res.headers.get('content-type') ?? '', /yaml/);
    const text = await res.text();
    assert.equal(text.split(/^---$/m).length, 9);
    assert.match(text, /^id: zoe$/m);
    assert.ok(!/^status:/m.test(text));
    const imp = (yaml: string, apply = false) => api('/api/v1/personas/import', { token: tok, body: { yaml, apply } });
    assert.equal((await imp(text)).json.rows.filter((r: any) => r.kind === 'modification').length, 9);
    assert.match((await imp('id: [')).json.message, /YAML illisible/);
    const two = `id: malik\nname: Malik\nrole: développeur\nprovider: codex\nmodel: null\neffort: medium\neffort_bounds: [low, xhigh]\naccess: write\npaths: [src/]\nplacement: {}\nprompt: prompts/developpeuse.md\nbudget: {tokens_per_day: 1000000, usd_equiv_per_day: 10, usd_equiv_per_task: 2}\n---\nid: bad\nname: B\n`;
    const a = (await imp(two, true)).json;
    assert.equal(a.applied, false, 'une fiche invalide : rien n’est appliqué');
    assert.deepEqual(a.rows.map((r: any) => r.kind), ['ajout', 'erreur']);
    assert.ok(!(await api('/api/v1/personas', { token: tok })).json.personas.some((p: any) => p.id === 'malik'));
    const ok = (await imp(`personas:\n  - ${two.split('---')[0].trim().replace(/\n/g, '\n    ')}`, true)).json;
    assert.deepEqual([ok.applied, ok.rows[0].kind], [true, 'ajout']);
    assert.equal((await api('/api/v1/personas', { token: tok })).json.personas.find((p: any) => p.id === 'malik').version, 1);
  });

  it('RG_30_02 : configuration par défaut, en ajoutant les manquantes ou en remplaçant tout', async () => {
    const hugo = (await api('/api/v1/personas', { token: tok })).json.personas.find((p: any) => p.id === 'hugo');
    await api('/api/v1/personas/hugo', { method: 'PUT', token: tok, body: { ...hugo, model: 'sonnet' } });
    await api('/api/v1/personas/oscar/archive', { token: tok, body: {} });
    const add = (await api('/api/v1/personas/restore', { token: tok, body: { mode: 'add' } })).json;
    assert.deepEqual([add.added, add.replaced, add.archived], [['oscar'], [], []]);
    const rep = (await api('/api/v1/personas/restore', { token: tok, body: { mode: 'replace' } })).json;
    assert.deepEqual(rep.replaced, ['hugo']);
    assert.deepEqual(rep.archived.sort(), ['malik', 'zoe']);
    const all = (await api('/api/v1/personas?archived=1', { token: tok })).json.personas;
    const h = all.find((p: any) => p.id === 'hugo');
    assert.deepEqual([h.model, h.version], ['opus', 3], 'réglages par défaut, version suivante');
    assert.equal(all.filter((p: any) => p.status === 'active').length, 8);
    assert.equal(all.length, 10, 'rien n’est supprimé');
    assert.equal((await api('/api/v1/personas/restore', { token: tok, body: { mode: 'tout' } })).status, 400);
  });
});

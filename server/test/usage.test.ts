// Lot W8, consommation : tableau de bord par projet ou sur tous les projets visibles, ce que chacun voit (RG_28_04),
// équivalent coût rapporté ou calculé d'après pricing.yaml (RG_26_02, RG_26_03), budgets du jour (RG_26_12) et temps
// humain actif mesuré par battements (RG_26_05).
import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { type App, buildApp } from '../src/app.ts';
import { client, connectRunner, type FakeRunner, PWD, sleep } from './helpers.ts';

let app: App;
let api: ReturnType<typeof client>;
let runner: FakeRunner;
const tok: Record<string, string> = {};
const uid: Record<string, string> = {};
const A = '99999999-9999-4999-8999-999999999999';

// Pack de test : les tarifs de Codex (1 $ l'entrée, 0,1 $ le cache, 4 $ la sortie, par million) et de mistral-5-0-nano renseignés.
const pack = mkdtempSync(join(tmpdir(), 'stt-usage-pack-'));
cpSync(join(import.meta.dirname, '..', '..', 'pack'), pack, { recursive: true });
writeFileSync(join(pack, 'config', 'pricing.yaml'), 'currency: USD\nmodels:\n  codex/gpt-5.6: { input: 1, cached_input: 0.1, cache_write: null, output: 4 }\n  vibe/mistral-5-0-nano: { input: 0.1, cached_input: null, cache_write: null, output: 0.3 }\n');

async function say(who: string, project: string, persona: string, o: { usage?: Record<string, number>; cost?: number | null; ms?: number } = {}) {
  const t = (await api(`/api/v1/projects/${project}/threads`, { token: tok[who], body: { persona_id: persona } })).json.thread;
  const m = (await api(`/api/v1/threads/${t.id}/messages`, { token: tok[who], body: { text: `@${persona} bonjour` } })).json;
  const start = await runner.start(persona);
  runner.end(start.run_id, 'Bonjour', o);
  await sleep(80);
  return m;
}

describe('lot W8 : consommation', () => {
  before(async () => {
    app = await buildApp({ dataDir: ':memory:', webDir: null, port: 0, host: '127.0.0.1', packDir: pack });
    await app.fastify.listen({ host: '127.0.0.1', port: 0 });
    const port = (app.fastify.server.address() as { port: number }).port;
    api = client(`http://127.0.0.1:${port}`);
    await api('/api/v1/setup', { body: { email: 'admin@exemple.fr', name: 'Admin', password: PWD } });
    tok.admin = (await api('/api/v1/auth/login', { body: { email: 'admin@exemple.fr', password: PWD } })).json.token;
    for (const [k, role] of [['sup', 'superviseur'], ['ana', 'user'], ['bob', 'user']]) {
      uid[k] = (await api('/api/v1/users', { token: tok.admin, body: { email: `${k}@exemple.fr`, name: k, role, password: PWD } })).json.user.id;
      tok[k] = (await api('/api/v1/auth/login', { body: { email: `${k}@exemple.fr`, password: PWD } })).json.token;
    }
    await api('/api/v1/projects', { token: tok.sup, body: { id: 'p1', name: 'P1', repo_url: 'https://git.exemple.fr/p1.git', members: [uid.ana, uid.bob], personas: ['camille', 'lea'] } });
    await api('/api/v1/projects', { token: tok.sup, body: { id: 'p2', name: 'P2', repo_url: 'https://git.exemple.fr/p2.git', members: [uid.bob], personas: ['camille', 'lea', 'oscar'] } });
    const e = (await api('/api/v1/machines/enrollments', { token: tok.admin, body: {} })).json;
    runner = await connectRunner(`ws://127.0.0.1:${port}`, e.token, A, ['claude', 'codex', 'vibe'], 4);
  });
  after(async () => {
    runner?.ws.close();
    await app.close();
  });

  it('RG_26_02, RG_26_03 : coût rapporté par le CLI, sinon calculé d’après pricing.yaml, sinon inconnu', async () => {
    // Léa est sur Codex (gpt-5.6) : 1 000 000 d'entrée dont 200 000 en cache, 100 000 de sortie, sans coût rapporté.
    await say('ana', 'p1', 'lea', { usage: { input: 1_000_000, cached_input: 200_000, output: 100_000 }, cost: null, ms: 60_000 });
    await say('ana', 'p1', 'camille', { usage: { input: 10_000, output: 2_000 }, cost: 0.5, ms: 5_000 }); // Claude : coût rapporté
    await say('bob', 'p1', 'camille', { usage: { input: 20_000, output: 0 }, cost: null }); // Claude/opus sans tarif : inconnu
    await say('bob', 'p2', 'lea', { usage: { input: 5_000, output: 5_000 } });
    const runs = (await api('/api/v1/usage/board?scope=p1&days=7', { token: tok.admin })).json.rows;
    const lea = runs.find((r: any) => r.persona === 'lea');
    assert.equal(lea.t, 1_100_000);
    assert.equal(lea.cached, 200_000);
    assert.ok(Math.abs(lea.c - (0.8 * 1 + 0.2 * 0.1 + 0.1 * 4)) < 1e-9, `coût calculé : ${lea.c}`);
    assert.equal(lea.priced, 1);
    const cam = runs.filter((r: any) => r.persona === 'camille');
    assert.deepEqual(cam.map((r: any) => r.priced).sort(), [0, 1], 'sans tarif ni coût rapporté : compté sans prix');
  });

  it('RG_28_04 : un projet ou tous ceux qu’on voit ; les autres comptes ne sont nommés que pour un admin', async () => {
    const board = (who: string, scope: string) => api(`/api/v1/usage/board?scope=${scope}&days=7`, { token: tok[who] });
    assert.equal((await board('ana', 'p2')).status, 404, 'projet non visible');
    const ana = (await board('ana', 'all')).json;
    assert.deepEqual(ana.projects, ['p1']);
    assert.equal(ana.rows.reduce((a: number, r: any) => a + r.runs, 0), 3, 'totaux de l’équipe sur ses projets');
    assert.deepEqual([...new Set(ana.rows.map((r: any) => r.user))].sort(), [null, uid.ana].sort(), 'sa part, et les autres sans nom');
    const sup = (await board('sup', 'all')).json;
    assert.deepEqual(sup.projects.sort(), ['p1', 'p2']);
    assert.ok(sup.rows.every((r: any) => r.user === null), 'un superviseur voit les totaux de ses projets, pas chaque compte');
    const adm = (await board('admin', 'all')).json;
    assert.deepEqual([...new Set(adm.rows.map((r: any) => r.user))].sort(), [uid.ana, uid.bob].sort(), 'un admin : tout, par utilisateur');
    assert.equal(adm.rows.reduce((a: number, r: any) => a + r.runs, 0), 4);
    assert.ok(adm.rows.every((r: any) => r.machine === A && /^\d{4}-\d{2}-\d{2}$/.test(r.k)));
  });

  it('RG_26_12 : budget du jour de chaque persona, toutes exécutions confondues', async () => {
    const b = (await api('/api/v1/usage/board?scope=p1', { token: tok.ana })).json.budgets;
    assert.equal(b.lea.tokens, 1_110_000, 'p1 et p2 comptent : le budget est celui de la fiche');
    assert.equal(b.lea.tokens_per_day > 0, true);
    assert.ok(Math.abs(b.lea.ratio - Math.max(1_110_000 / b.lea.tokens_per_day, b.lea.usd / b.lea.usd_equiv_per_day)) < 1e-9);
    assert.equal(b.hugo.tokens, 0);
  });

  it('RG_26_05 : temps humain actif par battements, 15 s au plus chacun, sans double compte', async () => {
    assert.equal((await api('/api/v1/usage/heartbeat', { token: tok.ana, body: { project_id: 'p2' } })).status, 404);
    assert.equal((await api('/api/v1/usage/heartbeat', { token: tok.ana, body: { project_id: 'p1' } })).json.counted_ms, 15_000);
    assert.equal((await api('/api/v1/usage/heartbeat', { token: tok.ana, body: { project_id: 'p1' } })).json.counted_ms, 0, 'second onglet : ignoré');
    await api('/api/v1/usage/heartbeat', { token: tok.bob, body: { project_id: 'p1' } });
    const ana = (await api('/api/v1/usage/board?scope=p1', { token: tok.ana })).json.human;
    assert.deepEqual(ana.map((h: any) => [h.user, h.ms]).sort(), [[null, 15_000], [uid.ana, 15_000]].sort());
    const adm = (await api('/api/v1/usage/board?scope=all', { token: tok.admin })).json.human;
    assert.equal(adm.find((h: any) => h.user === uid.bob).ms, 15_000);
  });

  it('RG_26_04 : 0 $ pour des tokens, c’est un abonnement ; l’équivalent API vient des tarifs s’il y en a', async () => {
    // Oscar (Vibe, mistral-5-0-nano) couvert par l'abonnement : 100 000 d'entrée, 10 000 de sortie, 0 $ déclaré.
    await say('bob', 'p2', 'oscar', { usage: { input: 100_000, output: 10_000 }, cost: 0 });
    // Camille (Claude/opus, sans tarif) à 0 $ : au forfait, sans équivalent connu.
    await say('bob', 'p2', 'camille', { usage: { input: 1_000, output: 100 }, cost: 0 });
    const rows = (await api('/api/v1/usage/board?scope=p2&days=1', { token: tok.admin })).json.rows;
    const oscar = rows.find((r: any) => r.persona === 'oscar');
    assert.deepEqual([oscar.flat, oscar.priced], [1, 1]);
    assert.ok(Math.abs(oscar.c - 0.013) < 1e-9, `équivalent API : ${oscar.c}`);
    const cam = rows.filter((r: any) => r.persona === 'camille' && r.flat);
    assert.deepEqual([cam.length, cam[0].priced, cam[0].c], [1, 0, 0]);
  });
});

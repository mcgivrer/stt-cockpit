import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { WebSocket } from 'ws';
import { type App, buildApp } from '../src/app.ts';
import { PROTOCOL_VERSION } from '../src/protocol.ts';

let app: App;
let base: string;
let wsBase: string;

const api = async (path: string, init: { method?: string; token?: string; body?: unknown; origin?: string } = {}) => {
  const res = await fetch(base + path, {
    method: init.method ?? (init.body ? 'POST' : 'GET'),
    headers: {
      'content-type': 'application/json',
      ...(init.token ? { authorization: `Bearer ${init.token}` } : {}),
      ...(init.origin ? { origin: init.origin } : {}),
    },
    body: init.body ? JSON.stringify(init.body) : undefined,
  });
  const text = await res.text();
  return { status: res.status, headers: res.headers, json: text ? JSON.parse(text) : null };
};

const nextMessage = (ws: WebSocket, pred: (m: any) => boolean, ms = 5000): Promise<any> =>
  new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('délai dépassé')), ms);
    const on = (raw: Buffer) => {
      const m = JSON.parse(raw.toString());
      if (pred(m)) {
        clearTimeout(t);
        ws.off('message', on);
        resolve(m);
      }
    };
    ws.on('message', on);
  });

const open = (url: string, headers: Record<string, string> = {}): Promise<WebSocket> =>
  new Promise((resolve, reject) => {
    const ws = new WebSocket(url, { headers });
    ws.once('open', () => resolve(ws));
    ws.once('error', reject);
  });

const helloFor = (uuid: string, harnesses = [{ provider: 'ollama', ok: true, version: '1', models: [], error: null }]) => ({
  type: 'hello',
  protocol: PROTOCOL_VERSION,
  uuid,
  name: 'atelier',
  version: '0.1.0',
  os: 'linux',
  arch: 'x86_64',
  labels: ['linux'],
  slots: 1,
  harnesses,
  git: '2.43.0',
});

describe('serveur STT Cockpit', () => {
  before(async () => {
    app = await buildApp({ dataDir: ':memory:', webDir: null, port: 0, host: '127.0.0.1' });
    await app.fastify.listen({ host: '127.0.0.1', port: 0 });
    const addr = app.fastify.server.address() as { port: number };
    base = `http://127.0.0.1:${addr.port}`;
    wsBase = `ws://127.0.0.1:${addr.port}`;
  });
  after(async () => {
    await app.close();
  });

  let adminToken = '';
  let userToken = '';

  it('annonce un serveur à initialiser, puis refuse un second setup', async () => {
    assert.equal((await api('/api/v1/info')).json.setup_required, true);
    assert.equal((await api('/api/v1/setup', { body: { email: 'fred@exemple.fr', name: 'Frédéric', password: 'court' } })).status, 400);
    const ok = await api('/api/v1/setup', { body: { email: 'fred@exemple.fr', name: 'Frédéric', password: 'Un-mot-de-passe-solide-42' } });
    assert.equal(ok.status, 201);
    assert.equal((await api('/api/v1/setup', { body: { email: 'x@exemple.fr', name: 'X', password: 'Un-mot-de-passe-solide-42' } })).status, 409);
    assert.equal((await api('/api/v1/info')).json.setup_required, false);
  });

  it('authentifie, protège les routes et applique les rôles', async () => {
    assert.equal((await api('/api/v1/personas')).status, 401);
    assert.equal((await api('/api/v1/auth/login', { body: { email: 'fred@exemple.fr', password: 'mauvais' } })).status, 401);
    adminToken = (await api('/api/v1/auth/login', { body: { email: 'fred@exemple.fr', password: 'Un-mot-de-passe-solide-42' } })).json.token;
    assert.ok(adminToken.startsWith('stts_'));
    const created = await api('/api/v1/users', { token: adminToken, body: { email: 'sarah@exemple.fr', name: 'Sarah', role: 'user', password: 'Sarah-motdepasse-17' } });
    assert.equal(created.status, 201);
    userToken = (await api('/api/v1/auth/login', { body: { email: 'sarah@exemple.fr', password: 'Sarah-motdepasse-17' } })).json.token;
    assert.equal((await api('/api/v1/users', { token: userToken })).status, 403);
    assert.equal((await api('/api/v1/machines/enrollments', { token: userToken, body: {} })).status, 403);
    assert.equal((await api('/api/v1/usage', { token: userToken })).status, 403);
  });

  it('charge les 8 personas du pack, dont Oscar sur Mistral Vibe', async () => {
    const { json } = await api('/api/v1/personas', { token: userToken });
    assert.equal(json.personas.length, 8);
    const oscar = json.personas.find((p: any) => p.id === 'oscar');
    assert.equal(oscar.provider, 'vibe');
    assert.equal(oscar.model, 'mistral-5-0-nano');
  });

  it("accepte les origines Tauri et refuse les autres (CORS)", async () => {
    const ok = await api('/api/v1/info', { origin: 'tauri://localhost' });
    assert.equal(ok.headers.get('access-control-allow-origin'), 'tauri://localhost');
    const ko = await api('/api/v1/info', { origin: 'https://evil.example' });
    assert.equal(ko.headers.get('access-control-allow-origin'), null);
    const pre = await fetch(base + '/api/v1/personas', { method: 'OPTIONS', headers: { origin: 'tauri://localhost', 'access-control-request-method': 'GET', 'access-control-request-headers': 'authorization' } });
    assert.equal(pre.status, 204);
  });

  it("met en file une demande sans machine, puis l'exécute dès qu'un runner arrive", async () => {
    const thread = (await api('/api/v1/threads', { token: userToken, body: {} })).json.thread;
    // Un runner de test déclare le harness « ollama » : on bascule Léa dessus pour tester le circuit complet.
    const lea = (await api('/api/v1/personas', { token: adminToken })).json.personas.find((p: any) => p.id === 'lea');
    assert.equal((await api('/api/v1/personas/lea', { method: 'PUT', token: adminToken, body: { ...lea, provider: 'ollama', model: null } })).json.persona.version, lea.version + 1);

    const posted = await api(`/api/v1/threads/${thread.id}/messages`, { token: userToken, body: { text: '@lea!high écris le test du parseur' } });
    assert.equal(posted.status, 201);
    assert.equal(posted.json.runs.length, 1);
    assert.equal(posted.json.runs[0].status, 'queued');
    assert.equal(posted.json.runs[0].effort, 'high');
    const runId = posted.json.runs[0].id;

    // Effort hors bornes : refusé, aucune exécution.
    const refused = await api(`/api/v1/threads/${thread.id}/messages`, { token: userToken, body: { text: '@lea!max fais tout' } });
    assert.equal(refused.json.runs.length, 0);
    assert.match(refused.json.errors[0], /hors des bornes/);

    // Un jeton d'enrôlement, une seule utilisation.
    const enroll = (await api('/api/v1/machines/enrollments', { token: adminToken, body: { label: 'atelier' } })).json.token;
    const uuid = '0193f4c2-7a1e-7c4b-9d2e-5b1a8f0e3c71';
    const bad = await open(`${wsBase}/ws/runner`, { authorization: 'Bearer sttj_nimportequoi' });
    const rej = nextMessage(bad, (m) => m.type === 'reject');
    bad.send(JSON.stringify(helloFor(uuid)));
    assert.match((await rej).reason, /Jeton d'enrôlement/);

    const runner = await open(`${wsBase}/ws/runner`, { authorization: `Bearer ${enroll}` });
    const welcome = nextMessage(runner, (m) => m.type === 'welcome');
    const start = nextMessage(runner, (m) => m.type === 'run.start');
    runner.send(JSON.stringify(helloFor(uuid)));
    const w = await welcome;
    assert.ok(w.machine_token.startsWith('sttm_'));
    const job = await start;
    assert.equal(job.run_id, runId);
    assert.equal(job.provider, 'ollama');
    assert.equal(job.effort, 'high');
    assert.equal(job.session_id, null);
    assert.match(job.system_prompt, /Règles communes/);

    // Le client reçoit le flux.
    const client = await open(`${wsBase}/ws/client?token=${userToken}`);
    const ended = nextMessage(client, (m) => m.type === 'message.created' && m.message.from_kind === 'persona');
    runner.send(JSON.stringify({ type: 'run.event', run_id: runId, seq: 1, kind: 'text', data: 'Je lis le parseur…' }));
    runner.send(JSON.stringify({
      type: 'run.ended', run_id: runId, status: 'done', session_id: 'sess-1', text: 'Test écrit.',
      usage: { input: 1200, cached_input: 0, cache_write: 0, output: 300, reasoning: 0 }, wall_ms: 4200, cost_usd: 0.02, error: null,
    }));
    const msg = (await ended).message;
    assert.equal(msg.from_id, 'lea');
    assert.equal(msg.text, 'Test écrit.');
    assert.equal(msg.meta.tokens, 1500);

    const detail = await api(`/api/v1/runs/${runId}`, { token: userToken });
    assert.equal(detail.json.run.status, 'done');
    assert.equal(detail.json.events.length, 1);

    // Deuxième demande : la session du fournisseur est reprise.
    const second = nextMessage(runner, (m) => m.type === 'run.start');
    await api(`/api/v1/threads/${thread.id}/messages`, { token: userToken, body: { text: '@lea encore un test' } });
    const secondRun = await second;
    assert.equal(secondRun.session_id, 'sess-1');
    runner.send(JSON.stringify({
      type: 'run.ended', run_id: secondRun.run_id, status: 'done', session_id: 'sess-1', text: 'Encore un.',
      usage: { input: 10, cached_input: 0, cache_write: 0, output: 5, reasoning: 0 }, wall_ms: 10, cost_usd: null, error: null,
    }));

    // Un autre fil avec la même persona ouvre sa propre session de CLI : les contextes ne se mélangent pas.
    const other = (await api('/api/v1/threads', { token: userToken, body: { persona_id: 'lea' } })).json.thread;
    const third = nextMessage(runner, (m) => m.type === 'run.start');
    await api(`/api/v1/threads/${other.id}/messages`, { token: userToken, body: { text: 'un autre sujet' } });
    assert.equal((await third).session_id, null);

    // Chute du runner : la demande repart en file au lieu de disparaître.
    runner.close();
    await new Promise((r) => setTimeout(r, 200));
    const queued = app.db.prepare("SELECT COUNT(*) AS n FROM runs WHERE status = 'queued'").get() as { n: number };
    assert.equal(queued.n, 1);
    client.close();
  });

  it('refuse un runner dont la machine ne porte pas le harness demandé', async () => {
    const thread = (await api('/api/v1/threads', { token: userToken, body: { persona_id: 'oscar' } })).json.thread;
    const posted = await api(`/api/v1/threads/${thread.id}/messages`, { token: userToken, body: { text: 'Un parcours de briefing, s’il te plaît.' } });
    assert.equal(posted.json.runs[0].provider, 'vibe');
    assert.equal(posted.json.runs[0].status, 'queued');
    // Aucune machine ne déclare « vibe » : la demande reste en file.
    assert.equal(app.hub.runners.size, 0);
  });
});

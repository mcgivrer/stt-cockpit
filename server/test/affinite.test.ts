// Affinité de session : une session de CLI vit sur le disque de la machine qui l'a créée.
// Le tour suivant y retourne (en attendant qu'elle se libère), et repart à neuf ailleurs si elle a disparu.
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { WebSocket } from 'ws';
import { type App, buildApp } from '../src/app.ts';
import { PROTOCOL_VERSION } from '../src/protocol.ts';

let app: App;
let base: string;
let wsBase: string;

const api = async (path: string, init: { method?: string; token?: string; body?: unknown } = {}) => {
  const res = await fetch(base + path, {
    method: init.method ?? (init.body ? 'POST' : 'GET'),
    headers: { 'content-type': 'application/json', ...(init.token ? { authorization: `Bearer ${init.token}` } : {}) },
    body: init.body ? JSON.stringify(init.body) : undefined,
  });
  const text = await res.text();
  return { status: res.status, json: text ? JSON.parse(text) : null };
};

/** Runner simulé : garde tous les messages reçus pour qu'on puisse les attendre sans en perdre. */
class FakeRunner {
  inbox: any[] = [];
  waiters: Array<{ pred: (m: any) => boolean; resolve: (m: any) => void }> = [];
  ws: WebSocket;
  uuid: string;
  constructor(ws: WebSocket, uuid: string) {
    this.ws = ws;
    this.uuid = uuid;
    ws.on('message', (raw) => {
      const m = JSON.parse(raw.toString());
      const w = this.waiters.find((x) => x.pred(m));
      if (w) {
        this.waiters.splice(this.waiters.indexOf(w), 1);
        w.resolve(m);
      } else this.inbox.push(m);
    });
  }
  next(pred: (m: any) => boolean, ms = 4000): Promise<any> {
    const i = this.inbox.findIndex(pred);
    if (i >= 0) return Promise.resolve(this.inbox.splice(i, 1)[0]);
    return new Promise((resolve, reject) => {
      const w = { pred, resolve };
      this.waiters.push(w);
      setTimeout(() => {
        const k = this.waiters.indexOf(w);
        if (k >= 0) {
          this.waiters.splice(k, 1);
          reject(new Error(`délai dépassé (${this.uuid})`));
        }
      }, ms);
    });
  }
  starts(): any[] {
    return this.inbox.filter((m) => m.type === 'run.start');
  }
  end(runId: string, sessionId: string) {
    this.ws.send(JSON.stringify({
      type: 'run.ended', run_id: runId, status: 'done', session_id: sessionId, text: 'ok',
      usage: { input: 10, cached_input: 0, cache_write: 0, output: 5, reasoning: 0 }, wall_ms: 10, cost_usd: null, error: null,
    }));
  }
}

const connect = async (token: string, uuid: string, name: string): Promise<FakeRunner> => {
  const ws = new WebSocket(`${wsBase}/ws/runner`, { headers: { authorization: `Bearer ${token}` } });
  await new Promise((r, j) => { ws.once('open', r); ws.once('error', j); });
  const runner = new FakeRunner(ws, uuid);
  ws.send(JSON.stringify({
    type: 'hello', protocol: PROTOCOL_VERSION, uuid, name, version: '0.1.0', os: 'linux', arch: 'x86_64', labels: [], slots: 1,
    harnesses: [{ provider: 'ollama', ok: true, version: '1', models: [], error: null }], git: '2.43.0',
  }));
  await runner.next((m) => m.type === 'welcome');
  return runner;
};

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe('affinité de session entre machines', () => {
  before(async () => {
    app = await buildApp({ dataDir: ':memory:', webDir: null, port: 0, host: '127.0.0.1' });
    await app.fastify.listen({ host: '127.0.0.1', port: 0 });
    const port = (app.fastify.server.address() as { port: number }).port;
    base = `http://127.0.0.1:${port}`;
    wsBase = `ws://127.0.0.1:${port}`;
  });
  after(async () => {
    await app.close();
  });

  it('renvoie le tour suivant à la machine qui détient la session, sinon repart à neuf', async () => {
    await api('/api/v1/setup', { body: { email: 'f@exemple.fr', name: 'F', password: 'Un-mot-de-passe-solide-42' } });
    const token = (await api('/api/v1/auth/login', { body: { email: 'f@exemple.fr', password: 'Un-mot-de-passe-solide-42' } })).json.token;
    const all = (await api('/api/v1/personas', { token })).json.personas;
    const put = (id: string, patch: object) => {
      const p = all.find((x: any) => x.id === id);
      return api(`/api/v1/personas/${id}`, { method: 'PUT', token, body: { ...p, provider: 'ollama', model: null, ...patch } });
    };
    assert.equal((await put('lea', {})).status, 200);

    const join = async () => (await api('/api/v1/machines/enrollments', { token, body: { label: 'x' } })).json.token;
    const a = await connect(await join(), '11111111-1111-4111-8111-111111111111', 'a');
    const b = await connect(await join(), '22222222-2222-4222-8222-222222222222', 'b');
    const thread = (await api('/api/v1/threads', { token, body: {} })).json.thread;
    const say = (text: string) => api(`/api/v1/threads/${thread.id}/messages`, { token, body: { text } });

    // Tour 1 : n'importe quelle machine.
    await say('@lea premier tour');
    // Attente sur les deux boîtes sans poser d'attente qui avalerait un message plus tard.
    let first: { m: any; home: FakeRunner; other: FakeRunner } | null = null;
    for (let i = 0; i < 100 && !first; i++) {
      const sa = a.starts()[0];
      const sb = b.starts()[0];
      if (sa) first = { m: await a.next((m) => m === sa), home: a, other: b };
      else if (sb) first = { m: await b.next((m) => m === sb), home: b, other: a };
      else await sleep(20);
    }
    assert.ok(first, 'aucune machine n’a reçu le premier tour');
    const { home, other } = first;
    assert.equal(first.m.session_id, null);
    home.end(first.m.run_id, 's-lea-1');
    await sleep(100);

    // La machine de la session est occupée (Hugo y est épinglé) : le tour 2 de Léa attend au lieu d'aller ailleurs.
    assert.equal((await put('hugo', { placement: { machine: home.uuid } })).status, 200);
    await say('@hugo occupe la machine');
    const hugoRun = await home.next((m) => m.type === 'run.start' && m.persona_id === 'hugo');
    await say('@lea deuxième tour');
    await sleep(300);
    assert.equal(other.starts().length, 0, "le tour repris ne doit pas partir sur l'autre machine");
    const queued = app.db.prepare("SELECT COUNT(*) AS n FROM runs WHERE persona_id = 'lea' AND status = 'queued'").get() as { n: number };
    assert.equal(queued.n, 1);

    // Dès qu'elle se libère, le tour 2 y part avec la session.
    home.end(hugoRun.run_id, 's-hugo-1');
    const second = await home.next((m) => m.type === 'run.start' && m.persona_id === 'lea');
    assert.equal(second.session_id, 's-lea-1');
    home.end(second.run_id, 's-lea-1');
    await sleep(100);

    // La machine disparaît : le tour 3 part ailleurs, sur une nouvelle session.
    home.ws.close();
    await sleep(200);
    await say('@lea troisième tour');
    const third = await other.next((m) => m.type === 'run.start' && m.persona_id === 'lea');
    assert.equal(third.session_id, null);
    other.end(third.run_id, 's-lea-2');
    await sleep(100);
    const row = app.db.prepare("SELECT session_id, machine_uuid FROM persona_sessions WHERE persona_id = 'lea'").get() as any;
    assert.deepEqual({ ...row }, { session_id: 's-lea-2', machine_uuid: other.uuid });
    other.ws.close();
  });
});

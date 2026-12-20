// Routage selon les modèles annoncés (RG_30_16, placement des personas RG_22_12) : une machine qui annonce ses modèles
// sans celui de la persona ne la reçoit pas ; une exécution en file dit ce qu'elle attend.
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { type App, buildApp } from '../src/app.ts';
import { modelAnnounced } from '../src/runs.ts';
import { client, connectRunner, type FakeRunner, PWD, sleep } from './helpers.ts';

let app: App;
let api: ReturnType<typeof client>;
let ws = '';
let tok = '';
const runners: FakeRunner[] = [];
const A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const C = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';

const runOf = (persona: string) => app.db.prepare('SELECT * FROM runs WHERE persona_id = ? ORDER BY created_at DESC LIMIT 1').get(persona) as any;
async function until<T>(fn: () => T | null | undefined | false, ms = 3000): Promise<T> {
  const end = Date.now() + ms;
  for (;;) {
    const v = fn();
    if (v) return v;
    if (Date.now() > end) throw new Error('délai dépassé');
    await sleep(30);
  }
}

describe('routage selon les modèles annoncés', () => {
  it('modèle annoncé : nom exact, alias segment du nom complet, ou machine qui n’annonce rien', () => {
    assert.ok(modelAnnounced([], 'mistral-large-4-0'), 'rien d’annoncé : on ne sait pas, on laisse partir');
    assert.ok(modelAnnounced(['mistral-5-0-nano'], null), 'défaut du CLI');
    assert.ok(modelAnnounced(['mistral-5-0-nano', 'devstral-small'], 'devstral-small'));
    assert.ok(!modelAnnounced(['mistral-5-0-nano'], 'mistral-large-4-0'));
    assert.ok(modelAnnounced(['opus', 'sonnet', 'haiku'], 'claude-opus-4-1'), 'alias de Claude Code');
    assert.ok(modelAnnounced(['opus'], 'OPUS'));
    assert.ok(!modelAnnounced(['nano'], 'mistral-5-0-nanox'), 'un segment entier, pas un bout de mot');
  });

  before(async () => {
    app = await buildApp({ dataDir: ':memory:', webDir: null, port: 0, host: '127.0.0.1' });
    await app.fastify.listen({ host: '127.0.0.1', port: 0 });
    const port = (app.fastify.server.address() as { port: number }).port;
    api = client(`http://127.0.0.1:${port}`);
    ws = `ws://127.0.0.1:${port}`;
    await api('/api/v1/setup', { body: { email: 'fred@exemple.fr', name: 'Fred', password: PWD } });
    tok = (await api('/api/v1/auth/login', { body: { email: 'fred@exemple.fr', password: PWD } })).json.token;
    const oscar = (await api('/api/v1/personas', { token: tok })).json.personas.find((p: any) => p.id === 'oscar');
    const put = await api('/api/v1/personas/oscar', { method: 'PUT', token: tok, body: { ...oscar, provider: 'vibe', model: 'mistral-large-4-0' } });
    assert.equal(put.status, 200, JSON.stringify(put.json));
  });
  after(async () => {
    for (const r of runners) r.ws.close();
    await app.close();
  });

  const enroll = async () => (await api('/api/v1/machines/enrollments', { token: tok, body: {} })).json.token;

  it('sans machine, puis sans le modèle : en file, avec la raison ; part sur la machine qui l’annonce', async () => {
    const t = (await api('/api/v1/threads', { token: tok, body: { persona_id: 'oscar' } })).json.thread;
    await api(`/api/v1/threads/${t.id}/messages`, { token: tok, body: { text: '@oscar un avis sur ce parcours ?' } });
    assert.equal(runOf('oscar').waiting, 'aucune machine en ligne');

    // Machine A : son abonnement Vibe ne donne que mistral-5-0-nano.
    runners.push(await connectRunner(ws, await enroll(), A, ['vibe'], 2, '2.43.0', { models: { vibe: ['mistral-5-0-nano'] } }));
    const waiting = await until(() => /n'annonce le modèle mistral-large-4-0/.test(runOf('oscar').waiting ?? '') && runOf('oscar').waiting);
    assert.match(waiting, /stt-runner --models vibe=/);
    assert.equal(runOf('oscar').status, 'queued');
    assert.equal(runners[0].inbox.filter((m) => m.type === 'run.start').length, 0, 'rien n’est parti sur A');

    // Machine B annonce le modèle : l'exécution y part, la raison s'efface.
    runners.push(await connectRunner(ws, await enroll(), B, ['vibe'], 2, '2.43.0', { models: { vibe: ['mistral-large-4-0', 'devstral-small'] } }));
    const start = await runners[1].start('oscar');
    assert.equal(start.model, 'mistral-large-4-0');
    const run = runOf('oscar');
    assert.equal(run.machine_uuid, B);
    assert.equal(run.waiting, null);
    runners[1].end(start.run_id, 'Voilà.');
  });

  it('une machine qui n’annonce pas ses modèles reste éligible ; toutes occupées : la raison le dit', async () => {
    runners[1].ws.close();
    await until(() => !app.hub.runners.has(B));
    // C : Vibe sans liste de modèles déclarée, un seul créneau.
    runners.push(await connectRunner(ws, await enroll(), C, ['vibe'], 1, '2.43.0'));
    const t = (await api('/api/v1/threads', { token: tok, body: { persona_id: 'oscar' } })).json.thread;
    await api(`/api/v1/threads/${t.id}/messages`, { token: tok, body: { text: '@oscar premier' } });
    const first = await runners[2].start('oscar', 'premier');
    const t2 = (await api('/api/v1/threads', { token: tok, body: { persona_id: 'oscar' } })).json.thread;
    await api(`/api/v1/threads/${t2.id}/messages`, { token: tok, body: { text: '@oscar second' } });
    assert.equal(await until(() => runOf('oscar').waiting), 'toutes les machines qui peuvent la prendre sont occupées');
    runners[2].end(first.run_id, 'Fait.');
    await runners[2].start('oscar', 'second');
    assert.equal(runOf('oscar').waiting, null);
  });
});

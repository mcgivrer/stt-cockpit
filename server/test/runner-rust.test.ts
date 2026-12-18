// Test de bout en bout : le vrai binaire Rust (adaptateur factice) se connecte au vrai serveur, s'enrôle et exécute un run.
// Prérequis : `cargo build -p stt-runner`. Le test est ignoré si le binaire est absent.
import assert from 'node:assert/strict';
import { type ChildProcess, spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { type App, buildApp } from '../src/app.ts';

const bin = new URL('../../target/debug/stt-runner', import.meta.url).pathname;
let app: App;
let base: string;
let child: ChildProcess | null = null;

const api = async (path: string, init: { method?: string; token?: string; body?: unknown } = {}) => {
  const res = await fetch(base + path, {
    method: init.method ?? (init.body ? 'POST' : 'GET'),
    headers: { 'content-type': 'application/json', ...(init.token ? { authorization: `Bearer ${init.token}` } : {}) },
    body: init.body ? JSON.stringify(init.body) : undefined,
  });
  const text = await res.text();
  return { status: res.status, json: text ? JSON.parse(text) : null };
};
const until = async <T>(fn: () => Promise<T | null | false>, ms = 8000): Promise<T> => {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > end) throw new Error('délai dépassé');
    await new Promise((r) => setTimeout(r, 100));
  }
};

describe('runner Rust <-> serveur', { skip: !existsSync(bin) }, () => {
  before(async () => {
    app = await buildApp({ dataDir: ':memory:', webDir: null, port: 0, host: '127.0.0.1' });
    await app.fastify.listen({ host: '127.0.0.1', port: 0 });
    base = `http://127.0.0.1:${(app.fastify.server.address() as { port: number }).port}`;
  });
  after(async () => {
    if (child) {
      const exited = new Promise((r) => child!.once('exit', r));
      child.kill('SIGTERM');
      await exited;
    }
    await app.close();
  });

  it("s'enrôle, exécute un run factice et garde la session au tour suivant", async () => {
    await api('/api/v1/setup', { body: { email: 'f@exemple.fr', name: 'F', password: 'Un-mot-de-passe-solide-42' } });
    const token = (await api('/api/v1/auth/login', { body: { email: 'f@exemple.fr', password: 'Un-mot-de-passe-solide-42' } })).json.token;
    const lea = (await api('/api/v1/personas', { token })).json.personas.find((p: any) => p.id === 'lea');
    await api('/api/v1/personas/lea', { method: 'PUT', token, body: { ...lea, provider: 'ollama', model: null } });
    const joinToken = (await api('/api/v1/machines/enrollments', { token, body: { label: 'e2e' } })).json.token;

    const dir = mkdtempSync(join_(tmpdir()));
    const cfg = join_(dir, 'runner.toml');
    child = spawn(bin, ['--config', cfg, '--server', base, '--join-token', joinToken, '--name', 'rust-e2e', '--mock'], { stdio: 'inherit' });

    await until(async () => (await api('/api/v1/machines', { token })).json.machines?.find((m: any) => m.name === 'rust-e2e' && m.online));
    assert.match(readFileSync(cfg, 'utf8'), /machine_token = "sttm_/); // jeton de machine écrit, jeton d'enrôlement effacé
    assert.doesNotMatch(readFileSync(cfg, 'utf8'), /join_token = "sttj_/);

    const thread = (await api('/api/v1/threads', { token, body: {} })).json.thread;
    await api(`/api/v1/threads/${thread.id}/messages`, { token, body: { text: '@lea premier tour' } });
    const first = await until(async () => (await api(`/api/v1/threads/${thread.id}/messages`, { token })).json.messages?.find((m: any) => m.from_kind === 'persona'));
    assert.match(first.text, /Réponse simulée de lea/);

    await api(`/api/v1/threads/${thread.id}/messages`, { token, body: { text: '@lea second tour' } });
    const msgs = await until(async () => {
      const m = (await api(`/api/v1/threads/${thread.id}/messages`, { token })).json.messages.filter((x: any) => x.from_kind === 'persona');
      return m.length >= 2 ? m : null;
    });
    assert.equal(msgs.length, 2);
  });
});

const join_ = join;

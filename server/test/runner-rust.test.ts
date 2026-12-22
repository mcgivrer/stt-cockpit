// Test de bout en bout : le vrai binaire Rust (adaptateur factice) se connecte au vrai serveur, s'enrôle et exécute un run.
// Prérequis : `cargo build -p stt-runner`. Le test est ignoré si le binaire est absent.
import assert from 'node:assert/strict';
import { type ChildProcess, execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { type App, buildApp } from '../src/app.ts';

const bin = new URL('../../target/debug/stt-runner', import.meta.url).pathname;
let app: App;
let base: string;
let child: ChildProcess | null = null;
let token = '';
let dir = '';
// Sortie du runner (son journal), gardée pour les vérifications et recopiée dans la sortie du test.
let logs = '';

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
    app = await buildApp({ dataDir: ':memory:', webDir: null, port: 0, host: '127.0.0.1', allowFileRepos: true });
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
    token = (await api('/api/v1/auth/login', { body: { email: 'f@exemple.fr', password: 'Un-mot-de-passe-solide-42' } })).json.token;
    const lea = (await api('/api/v1/personas', { token })).json.personas.find((p: any) => p.id === 'lea');
    await api('/api/v1/personas/lea', { method: 'PUT', token, body: { ...lea, provider: 'ollama', model: null } });
    const joinToken = (await api('/api/v1/machines/enrollments', { token, body: { label: 'e2e' } })).json.token;

    dir = mkdtempSync(join_(tmpdir(), 'stt-runner-'));
    const cfg = join_(dir, 'runner.toml');
    // Dossier du runner : ~/.stt-cockpit/runners/<nom>, avec un HOME de test (et lancé ailleurs, pour vérifier que le
    // répertoire courant n'y est pour rien).
    child = spawn(bin, ['--config', cfg, '--server', base, '--join-token', joinToken, '--name', 'rust-e2e', '--mock'], {
      stdio: ['ignore', 'pipe', 'inherit'],
      cwd: tmpdir(),
      env: { ...process.env, HOME: dir, USERPROFILE: dir },
    });
    child.stdout!.on('data', (d: Buffer) => {
      logs += d.toString();
      process.stdout.write(d);
    });

    const m = await until(async () => (await api('/api/v1/machines', { token })).json.machines?.find((x: any) => x.name === 'rust-e2e' && x.online));
    // Le runner annonce son dossier, sans le nom du compte de la machine : les projets sont dans <workdir>/<projet>.
    assert.equal(m.workdir, '~/.stt-cockpit/runners/rust-e2e');
    assert.match(readFileSync(cfg, 'utf8'), /machine_token = "sttm_/); // jeton de machine écrit, jeton d'enrôlement effacé
    assert.doesNotMatch(readFileSync(cfg, 'utf8'), /join_token = "sttj_/);
    // Dossier du runner choisi au premier démarrage et gardé dans la configuration.
    assert.ok(readFileSync(cfg, 'utf8').includes(`workdir = "${join_(dir, '.stt-cockpit', 'runners', 'rust-e2e')}"`), readFileSync(cfg, 'utf8'));
    assert.ok(existsSync(join_(dir, '.stt-cockpit', 'runners', 'rust-e2e', '_hors-projet')));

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

  it('S3 : une tâche écrit sur sa branche, le runner commite, pousse et fusionne dans le dépôt', async () => {
    const git = (cwd: string, ...a: string[]) => execFileSync('git', ['-c', 'user.name=T', '-c', 'user.email=t@t', ...a], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    const origin = join_(dir, 'origin.git');
    mkdirSync(origin);
    git(origin, 'init', '--quiet', '--bare', '-b', 'main');
    const seed = join_(dir, 'seed');
    mkdirSync(join_(seed, 'src'), { recursive: true });
    git(seed, 'init', '--quiet', '-b', 'main');
    writeFileSync(join_(seed, 'src', 'lib.rs'), '// départ\n');
    git(seed, 'add', '-A');
    git(seed, 'commit', '--quiet', '-m', 'départ');
    git(seed, 'push', '--quiet', origin, 'main');

    const all = (await api('/api/v1/personas', { token })).json.personas;
    const camille = all.find((p: any) => p.id === 'camille');
    await api('/api/v1/personas/camille', { method: 'PUT', token, body: { ...camille, provider: 'ollama', model: null } });
    assert.equal((await api('/api/v1/projects', { token, body: { id: 'e2e', name: 'E2E', repo_url: `file://${origin}`, personas: ['camille', 'lea'] } })).status, 201);
    const th = (await api('/api/v1/projects/e2e/threads', { token, body: { persona_id: 'camille' } })).json.thread;
    const plan = {
      lot: { id: 'L1', title: 'Essai', goal: 'Un fichier livré.', is_new: true },
      summary: 'Une tâche.',
      tasks: [{ id: 'T1', title: 'Premier fichier', brief: 'Écris un fichier.', acceptance: ['Fichier présent'], assignee: 'lea', effort: 'medium', depends_on: [], estimate_human_h: 1, needs_review: false }],
      risks: [],
      questions_for_dp: [],
    };
    await api(`/api/v1/threads/${th.id}/messages`, { token, body: { text: `Voici le plan.\nMOCK-PLAN: ${JSON.stringify(plan)}` } });
    const proposed = await until(async () => (await api('/api/v1/projects/e2e/plans', { token })).json.plans?.find((p: any) => p.status === 'proposee'));
    assert.equal((await api(`/api/v1/plans/${proposed.id}/decision`, { token, body: { action: 'validate' } })).status, 200);

    // Sans relecteur, la fusion attend l'autorisation du DP (RG_33_14), puis le runner la fait après la vérification du dépôt.
    const asked = await until(async () => (await api('/api/v1/projects/e2e/tasks', { token })).json.tasks.find((t: any) => t.code === 'T1' && t.merge_state === 'a-autoriser'), 30_000);
    assert.equal((await api(`/api/v1/tasks/${asked.id}/merge`, { token, body: {} })).status, 200);
    const t1 = await until(async () => (await api('/api/v1/projects/e2e/tasks', { token })).json.tasks.find((t: any) => t.code === 'T1' && t.merge_state === 'fusionnee'), 30_000);
    assert.equal(t1.status, 'terminee');
    assert.equal(t1.branch, 'persona/lea/t1-premier-fichier');
    assert.equal(t1.commits, 1);
    assert.match(t1.files[0], /^src\/mock-[a-z0-9]+\.txt$/);
    const files = execFileSync('git', ['--git-dir', origin, 'ls-tree', '-r', '--name-only', 'main'], { encoding: 'utf8' });
    assert.ok(files.includes(t1.files[0]), files);
    const log = execFileSync('git', ['--git-dir', origin, 'log', '--topo-order', '--format=%an <%ae>%n%B', '-3', 'main'], { encoding: 'utf8' });
    assert.match(log, /Léa <lea@personas\.stt>\nT1 · Premier fichier\n\nCo-authored-by: F <f@exemple\.fr>/);
    assert.match(log, /Fusion de T1 · Premier fichier \(persona\/lea\/t1-premier-fichier\)/);
    // Le worktree de la tâche est nettoyé ; l'explorateur voit le fichier dans la branche principale.
    const pdir = join_(dir, '.stt-cockpit', 'runners', 'rust-e2e', 'e2e');
    assert.ok(existsSync(join_(pdir, 'repo.git', 'HEAD')), 'clone nu du projet dans le dossier du runner');
    await until(async () => !existsSync(join_(pdir, 'wt', t1.wt_key)));
    const tree = (await api('/api/v1/projects/e2e/repo/tree?path=src', { token })).json;
    assert.ok(tree.entries.some((e: any) => `src/${e.name}` === t1.files[0]), JSON.stringify(tree));

    // Journal du runner : demandes et réponses horodatées, sans courriel de l'utilisateur ni chemin du compte.
    assert.match(logs, /\d{4}-\d\d-\d\d \d\d:\d\d:\d\d\.\d{3} [+-]\d\d:\d\d .*→ demande [\w-]{8} : persona lea · ollama/);
    assert.match(logs, /← réponse [\w-]{8} : done en [\d.]+ s · tokens .*branche persona\/lea\/t1-premier-fichier, 1 commit\(s\)/);
    assert.match(logs, /│ @lea premier tour/);
    assert.match(logs, /→ fusion [\w-]{8} : projet e2e · persona\/lea\/t1-premier-fichier dans main/);
    assert.match(logs, /← fusion [\w-]{8} : merged/);
    assert.ok(!logs.includes('f@exemple.fr'), 'courriel de l’utilisateur masqué');
    assert.ok(!logs.includes(dir), 'dossier du compte masqué');
    assert.ok(!/\x1b\[/.test(logs), 'pas de couleurs hors terminal');
  });

  it('RG_33_16 : nouveau projet, le runner fait le premier commit du dépôt vide et crée la branche principale', async () => {
    const vide = join_(dir, 'vide.git');
    mkdirSync(vide);
    execFileSync('git', ['init', '--quiet', '--bare'], { cwd: vide });
    const r = await api('/api/v1/projects', {
      token,
      body: { id: 'neuf', name: 'Neuf', description: 'Un projet parti de rien.', repo_url: `file://${vide}`, personas: ['camille', 'lea'], repo_init: { stack: 'rust' } },
    });
    assert.equal(r.status, 201);
    const p = await until(async () => {
      const x = (await api('/api/v1/projects/neuf', { token })).json.project;
      return x.repo_state === 'pret' || x.repo_state === 'echec' ? x : null;
    }, 30_000);
    assert.equal(p.repo_state, 'pret', p.repo_note);
    const tree = execFileSync('git', ['--git-dir', vide, 'ls-tree', '-r', 'main'], { encoding: 'utf8' });
    for (const f of ['README.md', 'AGENTS.md', 'CLAUDE.md', '.gitignore', '.stt/check', '.stt/check.cmd']) assert.ok(tree.includes(`\t${f}\n`), `${f} : ${tree}`);
    assert.match(tree, /^100755 blob \w+\t\.stt\/check$/m);
    assert.match(execFileSync('git', ['--git-dir', vide, 'show', 'main:README.md'], { encoding: 'utf8' }), /^# Neuf\n\nUn projet parti de rien\./);
    assert.match(execFileSync('git', ['--git-dir', vide, 'log', '-1', '--format=%an %s', 'main'], { encoding: 'utf8' }), /^F Initialisation de Neuf par STT Cockpit/);
    // Le dépôt est lisible par l'explorateur, et le premier sujet attend le superviseur.
    assert.ok((await api('/api/v1/projects/neuf/repo/branches', { token })).json.branches.some((b: any) => b.name === 'main'));
    assert.ok((await api('/api/v1/sujets?project=neuf', { token })).json.sujets.some((x: any) => x.title === 'Cadrer le projet'));
    assert.match(logs, /→ initialisation [\w-]{8} : projet neuf · 6 fichier\(s\) · branche main/);
    assert.match(logs, /← initialisation [\w-]{8} : initialized/);
    assert.ok(!logs.includes('f@exemple.fr'), 'courriel de l’utilisateur masqué');
  });

  it('un nouveau code d’enrôlement passe devant le jeton de machine d’un enrôlement précédent', async () => {
    // Configuration d'un runner enrôlé ailleurs (autre cockpit, base remise à zéro) : son jeton est inconnu ici.
    const other = mkdtempSync(join_(tmpdir(), 'stt-runner-ancien-'));
    const cfg = join_(other, 'runner.toml');
    writeFileSync(cfg, `server_url = "http://127.0.0.1:9"\nuuid = "9b2f7c1e-4d5a-4f6b-8c7d-0e1f2a3b4c5d"\nmachine_token = "sttm_ancien"\n`);
    const code = (await api('/api/v1/machines/enrollments', { token, body: { label: 're-enrolement' } })).json.token;
    const again = spawn(bin, ['--config', cfg, '--server', base, '--join-token', code, '--name', 'portable', '--mock'], {
      stdio: 'inherit',
      cwd: other,
      env: { ...process.env, HOME: other, USERPROFILE: other },
    });
    try {
      const m = await until(async () => (await api('/api/v1/machines', { token })).json.machines?.find((x: any) => x.name === 'portable' && x.online));
      assert.equal(m.uuid, '9b2f7c1e-4d5a-4f6b-8c7d-0e1f2a3b4c5d', 'la machine garde son identité');
      assert.doesNotMatch(readFileSync(cfg, 'utf8'), /sttm_ancien/);
    } finally {
      const exited = new Promise((r) => again.once('exit', r));
      again.kill('SIGTERM');
      await exited;
    }
  });
});

const join_ = join;

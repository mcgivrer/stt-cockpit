/* Dépôts git de démonstration des projets du cockpit STT : arbres de fichiers, branches de travail des personas,
   worktrees et commits. Les fiches et prompts des personas viennent du pack (data.js). */
window.STT_REPOS = function (D, dumpYaml) {
'use strict';
const day = n => Date.now() - n * 86400e3 - Math.round(n * 3.7e6);
const sha = s => { let h = 2166136261; for (const c of s) h = Math.imul(h ^ c.charCodeAt(0), 16777619); return ((h >>> 0).toString(16) + 'a3f9c1e7').slice(0, 7); };
const commit = (msg, author, ago, files) => ({ sha: sha(msg + ago), msg, author, at: day(ago), files });

/* ---------------- STT Cockpit ---------------- */
const ACCESS = { lecture: 'read-only', docs: 'docs-only', ecriture: 'write' };
const personaFiles = {};
for (const p of D.personas.filter(x => x.isDefault)) {
  personaFiles[`personas/${p.id}.yaml`] = dumpYaml({ id: p.id, name: p.prenom, aliases: p.aliases, role: p.role.toLowerCase(), version: 1, provider: p.engine,
    model: p.model === 'défaut' ? null : p.model, effort: p.effort, effort_bounds: [p.min, p.max], access: ACCESS[p.access], paths: p.paths,
    placement: p.placement.mode === 'labels' ? { labels: p.placement.labels } : {}, prompt: `prompts/${p.roleKey}.md`, review_by: p.reviewer || null,
    budget: { tokens_per_day: p.budget.tok, usd_equiv_per_day: p.budget.usdDay, usd_equiv_per_task: p.budget.usdTask }, icone: { id: p.icon, couleur: p.color } });
}
const promptFiles = Object.fromEntries(Object.entries(D.prompts).map(([k, v]) => [`prompts/${k}.md`, v]));

const cockpitMain = Object.assign({
'README.md': `# STT Cockpit

Cockpit de pilotage du projet STT : une équipe de personas IA (Claude Code, Codex, Antigravity)
pilotées en headless par des runners Rust installés sur les machines de l'équipe.

## Arborescence

| Dossier | Contenu | Rempli par |
| --- | --- | --- |
| \`cockpit/\` | serveur Node/TypeScript et interface Vue 3 sans build | Léa, Malik |
| \`runner/\` | runner Rust : WSS sortant, enrôlement, tampon, mises à jour | Malik, Léa |
| \`personas/\` | fiches YAML des personas | admin du cockpit |
| \`prompts/\` | prompts de rôle | admin du cockpit |
| \`docs/adr/\` | décisions d'architecture | Hugo |
| \`docs/ux/\` | parcours et libellés | Oscar |
| \`docs/maquettes/\` | maquettes HTML | Inès |
| \`docs/securite/\` | revues de sécurité | Yann |
| \`docs/revues/\` | revues de code | Rémi |

Chaque persona travaille dans son worktree, sur une branche \`persona/<id>/<tâche>\`.
Rien n'arrive sur \`main\` sans revue croisée.

## Démarrer

\`\`\`sh
cd cockpit && npm ci && npm run dev
cd runner && cargo run -- enroll --cockpit http://localhost:8080 --token <jeton>
\`\`\`
`,
'cockpit/package.json': `{
  "name": "stt-cockpit",
  "version": "0.4.0",
  "private": true,
  "type": "module",
  "scripts": {
    "dev": "tsx watch src/server.ts",
    "test": "vitest run",
    "build": "tsc -p ."
  },
  "dependencies": {
    "ajv": "^8.17.1",
    "better-sqlite3": "^11.7.0",
    "fastify": "^5.2.0",
    "ws": "^8.18.0",
    "yaml": "^2.6.1"
  },
  "devDependencies": {
    "tsx": "^4.19.2",
    "typescript": "^5.7.2",
    "vitest": "^2.1.8"
  }
}
`,
'cockpit/src/server.ts': `import Fastify from 'fastify';
import { openDb } from './db.js';
import { Dispatcher } from './dispatcher.js';
import { RunnerHub } from './runners.js';

const app = Fastify({ logger: true });
const db = openDb(process.env.STT_DB ?? 'cockpit.sqlite');
const hub = new RunnerHub(db);
const dispatcher = new Dispatcher(db, hub);

// flux des événements vers l'interface (SSE)
app.get('/api/events', (req, reply) => {
  reply.raw.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store' });
  const off = dispatcher.subscribe(ev => reply.raw.write(\`data: \${JSON.stringify(ev)}\\n\\n\`));
  req.raw.on('close', off);
});

// message d'un utilisateur à une persona, dans le fil d'un projet
app.post('/api/projects/:project/threads/:thread/messages', async (req) => {
  const { project, thread } = req.params as { project: string; thread: string };
  return dispatcher.post(project, thread, req.body as { text: string; user: string });
});

hub.listen(app);
await app.listen({ port: Number(process.env.PORT ?? 8080), host: '0.0.0.0' });
`,
'cockpit/src/dispatcher.ts': `import type { Db } from './db.js';
import type { RunnerHub, Machine } from './runners.js';
import { parseMentions } from './mentions.js';

/** Une file par persona : une seule exécution à la fois, les suivantes attendent. */
export class Dispatcher {
  private queues = new Map<string, Promise<unknown>>();
  constructor(private db: Db, private hub: RunnerHub) {}

  post(project: string, thread: string, msg: { text: string; user: string }) {
    const team = this.db.projectTeam(project);
    const target = parseMentions(msg.text, team)[0] ?? this.db.threadPersona(thread);
    if (!team.includes(target)) throw new Error(\`\${target} n'est pas dans l'équipe du projet\`);
    const run = () => this.execute(project, target, thread, msg);
    const next = (this.queues.get(target) ?? Promise.resolve()).then(run, run);
    this.queues.set(target, next);
    return { queued: true, persona: target };
  }

  private async execute(project: string, persona: string, thread: string, msg: { text: string }) {
    const p = this.db.persona(persona);
    const machine: Machine | undefined = this.hub.pick(p.provider, p.placement);
    if (!machine) return this.db.note(thread, 'en attente d’une machine');
    const worktree = \`.worktrees/\${persona}\`;
    return this.hub.run(machine, { project, persona: p, worktree, prompt: msg.text });
  }

  subscribe(fn: (ev: unknown) => void) { return this.hub.on('event', fn); }
}
`,
'cockpit/src/adapters/claude.ts': `import { spawn } from 'node:child_process';
import type { Persona, RunEvent } from '../types.js';

/** Claude Code en headless : flux JSON, session reprise, effort et prompt de rôle. */
export function claudeArgs(p: Persona, session: string, resume: boolean): string[] {
  return [
    '-p', '--output-format', 'stream-json', '--verbose',
    resume ? '--resume' : '--session-id', session,
    '--model', p.model ?? 'sonnet',
    '--effort', p.effort,
    '--append-system-prompt-file', p.promptFile,
    '--permission-mode', p.access === 'write' ? 'acceptEdits' : 'dontAsk',
  ];
}

export function runClaude(p: Persona, cwd: string, prompt: string, onEvent: (e: RunEvent) => void) {
  const child = spawn('claude', [...claudeArgs(p, p.session, p.hasSession), prompt], { cwd });
  child.stdout.setEncoding('utf8').on('data', chunk => {
    for (const line of chunk.split('\\n').filter(Boolean)) onEvent(JSON.parse(line));
  });
  return () => child.kill('SIGINT');   // fin de tour propre ; SIGTERM seul sortirait en 143
}
`,
'cockpit/src/adapters/codex.ts': `import { spawn } from 'node:child_process';
import type { Persona, Usage } from '../types.js';

/** Codex en headless : JSONL, reprise par identifiant de session. */
export function codexArgs(p: Persona, session?: string): string[] {
  const base = ['exec', '--json', '-m', p.model ?? 'gpt-5.6', '-c', \`model_reasoning_effort=\${p.effort}\`];
  return session ? [...base, 'resume', session] : base;
}

export function readUsage(ev: { type: string; usage?: Usage }): Usage | null {
  // turn.completed porte l'usage de la session : cumulatif d'un tour à l'autre
  return ev.type === 'turn.completed' && ev.usage ? ev.usage : null;
}

export function runCodex(p: Persona, cwd: string, prompt: string) {
  return spawn('codex', [...codexArgs(p, p.session), prompt], { cwd });
}
`,
'runner/Cargo.toml': `[package]
name = "stt-runner"
version = "0.4.0"
edition = "2021"

[dependencies]
tokio = { version = "1", features = ["full"] }
tokio-tungstenite = { version = "0.24", features = ["rustls-tls-native-roots"] }
serde = { version = "1", features = ["derive"] }
serde_json = "1"
rusqlite = { version = "0.32", features = ["bundled"] }
uuid = { version = "1", features = ["v7"] }
tracing = "0.1"
`,
'runner/src/main.rs': `mod buffer;
mod enroll;

use std::time::Duration;
use tokio::time::sleep;

/// Le runner ouvre une connexion WSS sortante vers le cockpit et n'écoute aucun port.
#[tokio::main]
async fn main() -> anyhow::Result<()> {
    let cfg = enroll::load_or_enroll().await?;
    let mut backoff = Duration::from_secs(1);
    loop {
        match connect_and_serve(&cfg).await {
            Ok(()) => backoff = Duration::from_secs(1),
            Err(e) => {
                tracing::warn!(error = %e, "connexion perdue, nouvel essai dans {:?}", backoff);
                sleep(backoff).await;
                backoff = (backoff * 2).min(Duration::from_secs(60));
            }
        }
    }
}

async fn connect_and_serve(cfg: &enroll::Config) -> anyhow::Result<()> {
    let (ws, _) = tokio_tungstenite::connect_async(&cfg.cockpit_wss).await?;
    buffer::replay_pending(&cfg.db, &ws).await?;   // événements tamponnés pendant la coupure
    serve(ws, cfg).await
}
`,
'runner/src/enroll.rs': `use uuid::Uuid;

/// Enrôlement : jeton à usage unique, clé ed25519 générée localement, UUID v7 attribué par le cockpit.
pub struct Config { pub machine: Uuid, pub cockpit_wss: String, pub db: std::path::PathBuf }

pub async fn load_or_enroll() -> anyhow::Result<Config> {
    if let Some(cfg) = Config::load()? { return Ok(cfg); }
    let token = std::env::var("STT_ENROLL_TOKEN")?;
    let key = ed25519::SigningKey::generate(&mut rand::rngs::OsRng);
    let reply = post_enrollment(&token, key.verifying_key()).await?;
    let cfg = Config { machine: reply.uuid, cockpit_wss: reply.wss, db: data_dir()?.join("buffer.sqlite") };
    cfg.save(&key)?;
    Ok(cfg)
}
`,
'runner/src/buffer.rs': `use rusqlite::Connection;

/// Tampon local : chaque événement est écrit avant envoi, puis rejoué dans l'ordre à la reconnexion.
pub fn open(path: &std::path::Path) -> rusqlite::Result<Connection> {
    let db = Connection::open(path)?;
    db.execute_batch("CREATE TABLE IF NOT EXISTS pending (seq INTEGER PRIMARY KEY, body TEXT NOT NULL);")?;
    Ok(db)
}
`,
'docs/adr/0007-protocole-runner.md': `# ADR 0007 : protocole entre le runner et le cockpit

- Statut : acceptée
- Auteur : Hugo (persona architecte), revue : Rémi

## Contexte

Les runners tournent sur des machines derrière des NAT. Le cockpit ne doit jamais ouvrir de connexion vers eux.

## Options étudiées

1. HTTP en sondage périodique : simple, mais latence et charge inutiles.
2. WebSocket sécurisé sortant, messages typés JSON : temps réel, une seule connexion.
3. gRPC bidirectionnel : performant, mais outillage plus lourd côté interface.

## Décision

Option 2. Chaque message porte un type, un numéro de séquence et l'UUID de la machine.
Le runner signe sa poignée de main avec sa clé ed25519 ; les événements sont tamponnés localement
et rejoués dans l'ordre après une coupure.

## Conséquences

- Aucun port entrant sur les machines.
- Le cockpit doit dédoublonner par (machine, séquence).
`,
'docs/architecture/runner.md': `# Runner Rust

\`\`\`mermaid
flowchart LR
  CLI[CLI headless] -->|stdout JSON| R[Runner]
  R -->|WSS sortant| C[Cockpit]
  R --> B[(Tampon SQLite)]
  C -->|tâches, mises à jour| R
\`\`\`

Une cible par système et architecture : Linux, macOS et Windows, en x86_64 et arm64.
`,
'docs/ux/parcours-connexion.md': `# Parcours : connexion et inscription

1. La personne arrive sur la connexion : e-mail et mot de passe, ou Google, ou GitHub.
2. Sans compte, « S'enregistrer » : nom, e-mail, mot de passe saisi deux fois, jauge de solidité.
3. La demande attend la validation d'un admin, sauf si les inscriptions sont ouvertes.

Critères : un seul message d'erreur générique en cas d'échec ; niveau du mot de passe écrit, pas seulement coloré.
`,
'docs/maquettes/02-equipe.html': `<!doctype html>
<html lang="fr">
<head><meta charset="utf-8"><title>Maquette · Équipe</title><link rel="stylesheet" href="cockpit.css"></head>
<body>
  <div class="app">
    <aside class="side"><!-- navigation : Équipe, Tâches, Consommation --></aside>
    <main>
      <section class="team"><!-- personas actives et leur état --></section>
      <section class="chat"><!-- fil privé, traces d'outils, zone de saisie multiligne --></section>
    </main>
  </div>
</body>
</html>
`,
'docs/securite/revue-enrolement.md': `# Revue de sécurité : enrôlement des runners

Auteur : Yann (persona cybersécurité)

| Menace (STRIDE) | Constat | Gravité | Mesure |
| --- | --- | --- | --- |
| Usurpation | Jeton d'enrôlement rejoué | haute | usage unique, validité 15 min |
| Altération | Binaire de mise à jour modifié | haute | signature ed25519 vérifiée avant bascule |
| Fuite | Clé privée lisible par d'autres comptes | moyenne | fichier 0600, propriétaire du service |
`,
}, personaFiles, promptFiles);

const cockpitCommits = [
  commit('docs(securite): revue de l’enrôlement', 'Yann', 6, ['docs/securite/revue-enrolement.md']),
  commit('feat(runner): tampon SQLite et rejeu', 'Léa', 5, ['runner/src/buffer.rs', 'runner/src/main.rs']),
  commit('feat(runner): enrôlement ed25519 et UUID v7', 'Malik', 7, ['runner/src/enroll.rs']),
  commit('feat(runner): squelette tokio et WSS sortant', 'Léa', 8, ['runner/Cargo.toml', 'runner/src/main.rs']),
  commit('docs(adr): 0007 protocole runner ↔ cockpit', 'Hugo', 9, ['docs/adr/0007-protocole-runner.md', 'docs/architecture/runner.md']),
  commit('docs(ux): parcours de connexion', 'Oscar', 10, ['docs/ux/parcours-connexion.md', 'docs/maquettes/02-equipe.html']),
  commit('chore: pack des personas et prompts', 'Frédéric D.', 12, Object.keys(personaFiles).concat(Object.keys(promptFiles))),
  commit('chore: amorce du dépôt', 'Frédéric D.', 13, ['README.md', 'cockpit/package.json', 'cockpit/src/server.ts']),
].sort((a, b) => b.at - a.at);

const cockpitBranches = {
  main: { base: null, files: {}, deleted: [], commits: cockpitCommits },
  'persona/malik/t-106-maj-signees': { base: 'main', task: 't-106', persona: 'malik',
    files: {
      'runner/Cargo.toml': cockpitMain['runner/Cargo.toml'].replace('tracing = "0.1"\n', 'tracing = "0.1"\ned25519-dalek = "2"\nself-replace = "1"\nsha2 = "0.10"\n').replace('version = "0.4.0"', 'version = "0.4.1"'),
      'runner/src/update.rs': `use ed25519_dalek::{Signature, Verifier, VerifyingKey};

/// Mise à jour du runner : téléchargement, vérification de signature, drain, bascule, période probatoire.
pub async fn apply(release: Release, key: &VerifyingKey) -> anyhow::Result<()> {
    let bytes = download(&release.url).await?;
    let sig = Signature::from_slice(&release.signature)?;
    key.verify(&bytes, &sig)?;                       // binaire refusé si la signature ne correspond pas
    drain_running_jobs().await;                      // les exécutions en cours se terminent
    keep_previous("runner.prev")?;                   // retour arrière possible
    self_replace::self_replace(write_temp(&bytes)?)?;
    schedule_probation(release.probation_minutes);   // échec au démarrage : retour à runner.prev
    Ok(())
}
`,
      'runner/src/main.rs': cockpitMain['runner/src/main.rs'].replace('mod buffer;\nmod enroll;', 'mod buffer;\nmod enroll;\nmod update;'),
    }, deleted: [],
    commits: [commit('feat(runner): bascule et période probatoire', 'Malik', .2, ['runner/src/update.rs']), commit('feat(runner): vérification de signature ed25519', 'Malik', 1, ['runner/src/update.rs', 'runner/Cargo.toml']), commit('chore(runner): module update', 'Malik', 2, ['runner/src/main.rs'])] },
  'persona/lea/t-107-codex-delta': { base: 'main', task: 't-107', persona: 'lea',
    files: {
      'cockpit/src/adapters/codex.ts': cockpitMain['cockpit/src/adapters/codex.ts'].replace(`export function readUsage(ev: { type: string; usage?: Usage }): Usage | null {
  // turn.completed porte l'usage de la session : cumulatif d'un tour à l'autre
  return ev.type === 'turn.completed' && ev.usage ? ev.usage : null;
}`, `const last = new Map<string, Usage>();

/** turn.completed porte l'usage cumulé de la session : on renvoie le delta de ce tour. */
export function readUsage(session: string, ev: { type: string; usage?: Usage }): Usage | null {
  if (ev.type !== 'turn.completed' || !ev.usage) return null;
  const prev = last.get(session) ?? { input_tokens: 0, output_tokens: 0 };
  last.set(session, ev.usage);
  return {
    input_tokens: ev.usage.input_tokens - prev.input_tokens,
    output_tokens: ev.usage.output_tokens - prev.output_tokens,
  };
}`),
      'cockpit/test/codex-delta.test.ts': `import { describe, expect, it } from 'vitest';
import { readUsage } from '../src/adapters/codex.js';

describe('usage Codex en delta', () => {
  it('soustrait le cumul du tour précédent', () => {
    readUsage('s1', { type: 'turn.completed', usage: { input_tokens: 1000, output_tokens: 200 } });
    const d = readUsage('s1', { type: 'turn.completed', usage: { input_tokens: 1600, output_tokens: 350 } });
    expect(d).toEqual({ input_tokens: 600, output_tokens: 150 });
  });
});
`,
    }, deleted: [],
    commits: [commit('test(codex): usage en delta entre deux tours', 'Léa', 1, ['cockpit/test/codex-delta.test.ts']), commit('fix(codex): usage normalisé en delta par session', 'Léa', 1.3, ['cockpit/src/adapters/codex.ts'])] },
  'persona/nora/t-108-runner-aarch64': { base: 'main', task: 't-108', persona: 'nora', files: {}, deleted: [], commits: [] },
  'persona/hugo/t-101-adr-0007': { base: 'main', task: 't-101', persona: 'hugo', merged: true, files: {}, deleted: [], commits: [] },
};
const cockpitWorktrees = [
  { persona: 'malik', branch: 'persona/malik/t-106-maj-signees', task: 't-106', machine: 'atelier', path: '.worktrees/malik-t-106', state: 'modifie', dirty: ['runner/src/update.rs'], pr: null },
  { persona: 'lea', branch: 'persona/lea/t-107-codex-delta', task: 't-107', machine: 'atelier', path: '.worktrees/lea-t-107', state: 'revue', dirty: [], pr: 12 },
  { persona: 'nora', branch: 'persona/nora/t-108-runner-aarch64', task: 't-108', machine: 'labo-iot', path: '.worktrees/nora-t-108', state: 'propre', dirty: [], pr: null },
];

/* ---------------- autres projets ---------------- */
const small = (readme, files, commits, branches, worktrees) => ({ main: Object.assign({ 'README.md': readme }, files), branches: Object.assign({ main: { base: null, files: {}, deleted: [], commits } }, branches), worktrees });
const missions = small(`# STT · missions M2

Deuxième arc de missions du jeu Space Travel & Transport : briefings, dialogues radio et interface de mission.
`, {
  'src/missions/m2-briefing.js': `/* Mission M2 : livrer un module de survie à la station de Kepler-442 avant la fenêtre de lancement. */
export const M2 = {
  id: 'M2', titre: 'Fenêtre de Kepler', fenetre: { ouverture: 'J+3', fermeture: 'J+5' },
  objectifs: ['amarrer la navette cargo', 'transférer le module', 'repartir avant la tempête solaire'],
};
`,
  'docs/specs/SPEC-011-missions-M2.md': `# SPEC-011 : missions M2

Trois missions enchaînées ; chaque briefing tient sur un écran et se lit en moins de 40 secondes.
`,
  'docs/maquettes/briefing.html': `<!doctype html><html lang="fr"><head><meta charset="utf-8"><title>Maquette · briefing</title></head>
<body><main class="briefing"><!-- carte du système, objectifs, compte à rebours de la fenêtre --></main></body></html>
`,
}, [commit('docs(spec): SPEC-011 missions M2', 'Camille', 4, ['docs/specs/SPEC-011-missions-M2.md']), commit('feat(missions): briefing M2', 'Léa', 3, ['src/missions/m2-briefing.js']), commit('docs(maquettes): briefing de mission', 'Inès', 2, ['docs/maquettes/briefing.html'])].sort((a, b) => b.at - a.at),
{ 'persona/ines/m2-briefing-ui': { base: 'main', persona: 'ines', task: null, files: { 'docs/maquettes/briefing.html': `<!doctype html><html lang="fr"><head><meta charset="utf-8"><title>Maquette · briefing</title></head>
<body><main class="briefing">
  <header>Mission M2 · Fenêtre de Kepler</header>
  <section class="carte"><!-- système de Kepler-442, trajectoire de la navette --></section>
  <ol class="objectifs"><li>Amarrer la navette cargo</li><li>Transférer le module</li><li>Repartir avant la tempête</li></ol>
  <footer class="fenetre">Fenêtre : J+3 → J+5</footer>
</main></body></html>
` }, deleted: [], commits: [commit('feat(maquettes): briefing détaillé', 'Inès', .5, ['docs/maquettes/briefing.html'])] } },
[{ persona: 'ines', branch: 'persona/ines/m2-briefing-ui', task: null, machine: 'poste-ui', path: '.worktrees/ines-m2', state: 'revue', dirty: [], pr: 3 }]);

const telemetry = small(`# Télémétrie du labo

Collecte des capteurs du labo IoT par MQTT et export vers le cockpit.
`, {
  'firmware/src/main.c': `#include "mqtt.h"
#include "sensors.h"

/* Publie une mesure toutes les 10 s ; garde 64 mesures en mémoire si le broker est injoignable. */
int main(void) {
  sensors_init();
  mqtt_connect("labo-iot.local", 8883);
  for (;;) { publish_or_buffer(sensors_read()); sleep_s(10); }
}
`,
  'iot/mqtt.md': `# MQTT du labo

Sujet : \`labo/<capteur>/mesure\`. QoS 1. TLS mutuel avec certificats par appareil.
`,
}, [commit('feat(firmware): publication MQTT avec tampon', 'Nora', 3, ['firmware/src/main.c']), commit('docs(iot): sujets et QoS MQTT', 'Nora', 4, ['iot/mqtt.md'])].sort((a, b) => b.at - a.at),
{ 'persona/nora/export-csv': { base: 'main', persona: 'nora', task: null, files: { 'iot/export-csv.md': `# Export CSV de la télémétrie

Colonnes : horodatage ISO 8601, capteur, valeur, unité. Un fichier par jour.
` }, deleted: [], commits: [commit('docs(iot): format de l’export CSV', 'Nora', .4, ['iot/export-csv.md'])] } },
[{ persona: 'nora', branch: 'persona/nora/export-csv', task: null, machine: 'labo-iot', path: '.worktrees/nora-export', state: 'modifie', dirty: ['iot/export-csv.md'], pr: null }]);

const solaros = small(`# Prototype SolarOS

Exploration d'un système d'exploitation de bord. Projet archivé : les décisions sont dans docs/.
`, { 'docs/bilan.md': `# Bilan\n\nPrototype abandonné au profit du cockpit STT.\n` }, [commit('docs: bilan et archivage', 'Paul Lemoine', 40, ['docs/bilan.md'])], {}, []);

return {
  'stt-cockpit': { main: cockpitMain, branches: cockpitBranches, worktrees: cockpitWorktrees },
  'stt-missions': missions,
  'telemetrie-labo': telemetry,
  'solaros': solaros,
};
};

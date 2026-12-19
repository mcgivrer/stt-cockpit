# STT Cockpit

Cockpit multi-personas pour piloter des agents de code en mode headless, sur **un parc de machines**.
Chaque machine fait tourner un **runner** (Rust) qui exploite les harnesses qui y sont installés ; un **serveur** (Node/TypeScript) distribue les demandes ; les clients sont l'interface web et l'**application Tauri**.

Harnesses pris en charge : **Claude Code**, **Codex**, **Antigravity (agy)**, **Mistral Vibe** ; Ollama est prévu (lot 6).

```
 Web / Tauri ──REST + WS──►  serveur  ◄──WebSocket──  runner (machine A) ── claude, codex
 (clients)     /api/v1       Node 22      /ws/runner   runner (machine B) ── agy, vibe
```

## Contenu du dépôt

| Dossier | Rôle | État |
|---|---|---|
| `server/` | API REST, WebSocket clients et runners, SQLite, répartiteur ; projets et sujets (lot S1) | fonctionnel, testé |
| `runner/` | Agent Rust d'une machine, adaptateurs par CLI, banc de contrat | fonctionnel ; contrat hors ligne validé sur Claude Code, Codex, Vibe |
| `desktop/` | Application Tauri 2 : client d'un serveur distant ou local | écrite, **non compilée** (voir ci-dessous) |
| `pack/` | Personas, prompts, schémas, config des fournisseurs | repris de la spécification |
| `web/` | Prototype d'interface (données simulées) | à brancher sur l'API |
| `docs/` | Architecture, protocole, décisions (ADR) | |

## Démarrer

Prérequis : Node ≥ 22.18, Rust stable.

```sh
npm install
npm test                               # serveur : 36 tests (runner Rust compris s'il est compilé)
npm run server                         # http://127.0.0.1:7420 ; premier lancement : créer l'admin (POST /api/v1/setup)

cargo build -p stt-runner
cargo test                             # 30 tests : commandes, lecture des flux, rejeu des flux réels, git (worktrees, fusion)
```

Vérifier que les CLI installés sur une machine respectent toujours le contrat des adaptateurs :

```sh
stt-runner contract              # hors ligne, gratuit
stt-runner contract --live       # scénarios réels avec les comptes de la machine (quelques centimes)
```

Voir `docs/tests-de-contrat.md`.

Ajouter une machine : dans le cockpit, créer un jeton d'enrôlement (`POST /api/v1/machines/enrollments`, rôle admin), puis sur la machine :

```sh
stt-runner --server https://cockpit.exemple.fr --join-token sttj_… --name atelier
stt-runner --probe        # liste les harnesses détectés sur cette machine
```

Une machine qui doit travailler sur les projets a besoin de `git` (version annoncée au serveur) et d'un accès au dépôt de chaque projet (clé SSH ou gestionnaire d'identifiants git). Les dépôts vont sous `stt-projets/` dans le dossier de travail du runner (`workdir` dans sa configuration, sinon le répertoire courant).

Le runner écrit son jeton de machine (`sttm_…`) dans `~/.config/stt-runner/config.toml` (droits 0600 ; sous Windows `%APPDATA%\stt-runner\config.toml`) et efface le jeton d'enrôlement.

## Application Tauri

`desktop/` demande WebKitGTK sous Linux (`libwebkit2gtk-4.1-dev`) ; elle est donc hors du workspace Cargo racine. Pour la lancer : `cd desktop/src-tauri && cargo tauri dev` (outil `tauri-cli` 2). Elle n'a pas pu être compilée dans l'environnement qui a produit ce dépôt : première vérification à faire sur une machine de bureau.

## Sécurité

- Jetons Bearer (pas de cookies) ; mots de passe hachés en scrypt ; rôles `user`, `superviseur`, `admin`.
- Le serveur écoute sur 127.0.0.1 par défaut ; l'exposer derrière un proxy TLS.
- CORS : seules les origines Tauri et `STT_CORS_ORIGINS` sont acceptées.
- Dépôts : https ou ssh. `STT_ALLOW_FILE_REPOS=1` accepte aussi `file:///…`, seulement quand serveur et runners partagent le disque (tests, poste unique).
- Les agents tournent avec les droits du runner : un harness en écriture agit sur le disque de la machine. Restreindre l'accès (`read-only`, `docs-only`, `write`) par persona.

Voir `docs/architecture.md`, `docs/api.md`, `docs/lots-serveur.md` (avancement de l'extension du serveur) et `docs/adr/`.

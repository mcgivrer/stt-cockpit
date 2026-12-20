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
| `desktop/` | Application Tauri 2 : client d'un serveur distant, ou serveur embarqué (Node en sidecar) ouvert au réseau local | compilée et vérifiée sous Linux ; Windows et macOS à vérifier |
| `pack/` | Personas, prompts, schémas, config des fournisseurs | repris de la spécification |
| `web/` | Interface du cockpit, bibliothèques et polices embarquées dans `web/vendor` (`npm run vendor:web`). Servie par le serveur, elle travaille sur ses données (mode serveur) ; ouverte ailleurs, ou avec `?demo`, c'est la démo du prototype | lot W en cours : tous les écrans branchés sauf les releases des runners |
| `crates/stt-net/` | Réseau local partagé par le runner et l'application : TLS épinglé, code d'enrôlement, mDNS, pare-feu | testé |
| `docs/` | Architecture, protocole, décisions (ADR) ; avancement illustré dans `docs/avancement.md` | |

## Démarrer

Prérequis : Node ≥ 22.18, Rust stable.

```sh
npm install
npm test                               # serveur : 92 tests (runner Rust compris s'il est compilé)
npm run server                         # http://127.0.0.1:7420 ; au premier lancement, la page crée le compte admin

cargo build -p stt-runner
cargo test                             # runner et stt-net : commandes, flux réels, git (worktrees, fusion), TLS épinglé, mDNS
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
stt-runner --discover --join-token stt1.sttj_….<empreinte>   # serveur embarqué : trouvé par mDNS, certificat épinglé
stt-runner discover       # serveurs annoncés sur le réseau local
stt-runner --probe        # liste les harnesses détectés sur cette machine, et les modèles annoncés
stt-runner --models vibe=mistral-5-0-nano,mistral-medium-3.5,devstral-small   # modèles accessibles ici
```

Les modèles accessibles dépendent du compte et de l'abonnement de chaque machine : avec Mistral Vibe, le modèle par défaut (`mistral-large-4-0`) demande un abonnement supérieur. `--models <fournisseur>=<modèles>` les déclare (gardés dans la configuration, section `[models]` ; `vibe=` rend la main à l'adaptateur), le runner les annonce au cockpit, et l'éditeur des personas ne propose qu'eux (RG_30_16). Sans déclaration, Vibe n'annonce rien et une persona garde le modèle actif de la machine ; Claude Code annonce `opus`, `sonnet` et `haiku`.

Une machine qui doit travailler sur les projets a besoin de `git` (version annoncée au serveur) et d'un accès au dépôt de chaque projet (clé SSH ou gestionnaire d'identifiants git). Les dépôts vont sous `stt-projets/` dans le dossier de travail du runner (`workdir` dans sa configuration, sinon le répertoire courant).

Le runner écrit son jeton de machine (`sttm_…`) dans `~/.config/stt-runner/config.toml` (droits 0600 ; sous Windows `%APPDATA%\stt-runner\config.toml`) et efface le jeton d'enrôlement.

## Application Tauri

`desktop/` demande WebKitGTK sous Linux (`libwebkit2gtk-4.1-dev`) ; elle est donc hors du workspace Cargo racine.

```sh
npm run desktop:prepare                  # serveur regroupé + Node embarqué pour cette machine
cd desktop/src-tauri && cargo tauri dev  # ou cargo tauri build (outil tauri-cli 2)
```

Elle lance le serveur elle-même (Node en sidecar), peut l'ouvrir au réseau local en HTTPS avec un certificat épinglé par les runners, l'annonce en mDNS et demande au système l'ouverture du pare-feu. Une icône dans la barre d'état dit qu'elle tourne et ce qui s'y passe (tâches en cours, runner hors ligne) ; son menu ouvre un runner ou une tâche, et fermer la fenêtre la laisse dans la barre. Elle se met à jour seule (canaux stable et canary, installation quand on la quitte). Une version se publie en poussant une étiquette `app-v<version>` ; secrets à remplir et procédure dans `docs/desktop.md`.

Variables du serveur pour le réseau local (posées par l'application, utilisables à la main) : `STT_LAN_PORT` (écoute HTTPS, absente par défaut), `STT_LAN_HOST` (`0.0.0.0`), `STT_TLS_CERT` et `STT_TLS_KEY` (PEM), `STT_STOP_ON_STDIN_CLOSE=1` (arrêt quand l'entrée standard se ferme).

## Sécurité

- Jetons Bearer (pas de cookies) ; mots de passe hachés en scrypt ; rôles `user`, `superviseur`, `admin`.
- Le serveur écoute sur 127.0.0.1 par défaut ; l'exposer derrière un proxy TLS, ou ouvrir l'écoute réseau local (`STT_LAN_PORT`, HTTPS avec certificat épinglé).
- CORS : seules les origines Tauri et `STT_CORS_ORIGINS` sont acceptées.
- Dépôts : https ou ssh. `STT_ALLOW_FILE_REPOS=1` accepte aussi `file:///…`, seulement quand serveur et runners partagent le disque (tests, poste unique).
- Les agents tournent avec les droits du runner : un harness en écriture agit sur le disque de la machine. Restreindre l'accès (`read-only`, `docs-only`, `write`) par persona.

Voir `docs/avancement.md` (étapes réalisées et restantes, avec captures et liens vers la spec), `docs/architecture.md`, `docs/api.md`, `docs/desktop.md`, `docs/lots-serveur.md` (décisions de chaque lot) et `docs/adr/`.

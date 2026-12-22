# STT Cockpit

Cockpit multi-personas pour piloter des agents de code en mode headless, sur **un parc de machines**.
Chaque machine fait tourner un **runner** (Rust) qui exploite les harnesses qui y sont installés ; un **serveur** (Node/TypeScript) distribue les demandes ; les clients sont l'interface web et l'**application Tauri**.

Harnesses pris en charge : **Claude Code**, **Codex**, **Antigravity (agy)**, **Mistral Vibe** ; Ollama est prévu (lot 6).

```mermaid
flowchart LR
  subgraph clients["Clients"]
    web["Interface web"]
    app["Application Tauri"]
  end
  subgraph srv["Serveur · Node 22"]
    api["REST /api/v1<br/>WS /ws/client"]
    ws["WS /ws/runner"]
    rep["Répartiteur"]
    db[("SQLite")]
    git[("Miroirs git")]
  end
  subgraph ma["Machine A"]
    ra["runner Rust"]
    ra --> cc["claude"]
    ra --> cx["codex"]
  end
  subgraph mb["Machine B"]
    rb["runner Rust"]
    rb --> ag["agy"]
    rb --> vb["vibe"]
  end
  web -- "REST + WS" --> api
  app -- "REST + WS" --> api
  api --- rep
  rep --- ws
  api --- db
  rep --- git
  ws -- "WebSocket ouvert par le runner" --- ra
  ws -- "WebSocket ouvert par le runner" --- rb
```

Les runners se connectent au serveur : une machine n'ouvre aucun port. Chaque runner annonce les CLI qui marchent chez lui, ses modèles et ses slots ; le répartiteur place chaque exécution sur une machine éligible.

## Contenu du dépôt

| Dossier | Rôle | État |
|---|---|---|
| `server/` | API REST, WebSocket clients et runners, SQLite, répartiteur ; projets et sujets (lot S1) | fonctionnel, testé |
| `runner/` | Agent Rust d'une machine, adaptateurs par CLI, banc de contrat, mise à jour par lui-même (binaires signés) | fonctionnel ; contrat hors ligne validé sur Claude Code, Codex, Vibe |
| `desktop/` | Application Tauri 2 : client d'un serveur distant, ou serveur embarqué (Node en sidecar) ouvert au réseau local | compilée et vérifiée sous Linux ; Windows et macOS à vérifier |
| `pack/` | Personas, prompts, schémas, config des fournisseurs | repris de la spécification |
| `web/` | Interface du cockpit, bibliothèques et polices embarquées dans `web/vendor` (`npm run vendor:web`). Servie par le serveur, elle travaille sur ses données (mode serveur) ; ouverte ailleurs, ou avec `?demo`, c'est la démo du prototype | tous les écrans branchés (lot W) |
| `crates/stt-net/` | Réseau local partagé par le runner et l'application : TLS épinglé, code d'enrôlement, mDNS, pare-feu | testé |
| `docs/` | Architecture, protocole, décisions (ADR) ; avancement illustré dans `docs/avancement.md` | |

## Fonctionnement

### Deux façons de faire tourner le serveur

```mermaid
flowchart TB
  subgraph heberge["Serveur hébergé"]
    proxy["Proxy TLS · 443"] --> s1["Serveur Node<br/>127.0.0.1:7420"]
  end
  subgraph poste["Poste du DP · application de bureau"]
    win["Fenêtre de l'application"] -- "HTTP 127.0.0.1:7420" --> s2["Serveur embarqué<br/>Node en sidecar"]
    s2 -. "annonce mDNS<br/>_stt-cockpit._tcp" .-> lan(("Réseau local"))
  end
  r1["Runners distants"] -- "WSS" --> proxy
  r2["Runners du réseau local"] -- "WSS 7443, certificat épinglé" --> s2
  nav["Navigateurs"] -- "HTTPS" --> proxy
```

Le même serveur, la même API et la même interface dans les deux cas. Embarqué, il n'ouvre le port 7443 qu'aux réseaux privés, et s'arrête avec l'application.

### D'une demande à une tâche terminée

```mermaid
sequenceDiagram
  autonumber
  actor DP as DP (toi)
  participant S as Serveur
  participant Ca as Camille, cheffe de projet
  participant R as Runner
  participant P as Persona (CLI)
  participant Re as Rémi, relecteur
  DP->>S: message dans le fil du projet
  S->>Ca: demande et état du projet
  Ca-->>S: plan de tâches (sortie structurée)
  S-->>DP: plan à valider
  DP->>S: validation
  S->>R: run.start : brief, worktree, effort, budget
  R->>P: commande du CLI, en mode headless
  P-->>R: flux, rapport de fin de tâche
  R-->>S: run.ended : usage, coût, bilan git
  S->>Re: revue de la branche
  Re-->>S: revue favorable
  S-->>DP: tâche à valider, prête à fusionner
  DP->>S: fusion dans la branche principale
  S->>Ca: fin de tâche
  Ca-->>DP: compte rendu : résultat, avancement, consommation
```

### Cycle de vie d'une tâche

```mermaid
stateDiagram-v2
  state "à faire" as a_faire
  state "prête" as prete
  state "en cours" as en_cours
  state "en revue" as en_revue
  state "terminée" as terminee
  state "bloquée" as bloquee
  state "échec" as echec
  state "annulée" as annulee
  [*] --> a_faire: plan validé, dépendances en attente
  [*] --> prete: plan validé, sans dépendance
  a_faire --> prete: dépendances terminées
  prete --> en_cours: répartiteur (persona libre, slot libre)
  en_cours --> en_revue: rapport, code modifié
  en_cours --> terminee: rapport, sans code
  en_cours --> bloquee: question ouverte
  en_cours --> echec: échec de l'exécution
  en_cours --> annulee: annulation
  en_revue --> terminee: revue favorable, validée et fusionnée
  en_revue --> prete: corrections demandées
  bloquee --> a_faire: relance
  echec --> a_faire: relance, éventuellement réassignée
  annulee --> a_faire: relance
  terminee --> [*]
```

Une tâche qui modifie du code passe toujours par une revue avant d'être terminée (RG_25_08).

### Enrôlement d'une machine

```mermaid
sequenceDiagram
  actor A as Admin
  participant S as Serveur
  participant M as Machine
  A->>S: créer un code d'enrôlement (écran Machines)
  S-->>A: stt1.jeton.empreinte, à usage unique
  A->>M: stt-runner --discover --join-token stt1.…
  M->>M: cherche le serveur en mDNS
  M->>S: WSS, certificat vérifié contre l'empreinte du code
  M->>S: hello : jeton, UUID, CLI, modèles, slots
  S-->>M: welcome : jeton de machine
  M->>M: garde le jeton de machine, efface le jeton d'enrôlement
  S-->>A: la machine apparaît, en ligne
```

## Démarrer

Prérequis : Node ≥ 22.18 (le serveur exécute ses `.ts` directement ; `nvm use` lit `.nvmrc`, et `npm install` s'arrête net sur un Node plus ancien), Rust stable. Sur Debian, Ubuntu (WSL compris) ou macOS, un script installe ce qui manque, puis les dépendances npm et les crates :

```sh
bash scripts/install-deps.sh           # Node (nvm), npm ci, Rust (rustup), cargo fetch
bash scripts/install-deps.sh --check   # puis npm test, tsc et cargo test
bash scripts/install-deps.sh --all     # avec l'application de bureau (WebKitGTK, Node embarqué) et les tests de l'interface (Playwright)
```

Ou à la main :

```sh
npm install
npm test                               # serveur : 158 tests (runner Rust compris s'il est compilé)
npm run server                         # http://127.0.0.1:7420 ; au premier lancement, la page crée le compte admin

cargo build -p stt-runner
cargo test                             # runner et stt-net : commandes, flux réels, git (worktrees, fusion), TLS épinglé, mDNS

npm run build:all                      # tout recompiler : runner (release), puis l'application de bureau et son paquet
npm run build:all -- --install         # et remplacer le stt-runner du PATH par celui qui vient d'être compilé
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

Une machine qui doit travailler sur les projets a besoin de `git` (version annoncée au serveur) et d'un accès au dépôt de chaque projet (clé SSH ou gestionnaire d'identifiants git). Chaque runner a son dossier, au même endroit sur toutes les machines : `~/.stt-cockpit/runners/<nom du runner>/`, avec un dossier par projet (`<projet>/repo.git` et ses worktrees) et `_hors-projet` pour les fils sans projet. Il est choisi au premier démarrage, gardé dans la configuration (`workdir`), et `--workdir <dossier>` le change ; le répertoire d'où l'on lance le runner n'y est pour rien.

Le journal du runner (sa sortie) montre chaque demande du cockpit et chaque réponse, horodatées à l'heure locale : persona, moteur, modèle, projet et branche, le texte de la demande, puis le statut, la durée, les tokens, le coût, le bilan git et le texte de la réponse ; les fusions aussi. Avant d'écrire, il masque le nom et le courriel de l'utilisateur derrière la tâche, toute adresse de courriel, les identifiants et jetons reconnaissables (adresses `https://nom:jeton@…`, `Bearer`, `sk-…`, `ghp_…`, `sttm_…`, clés privées, `password=…`) et le dossier personnel des chemins (`~`). Le prompt système des personas n'y figure pas. Les longs textes sont abrégés à 4 000 caractères, début et fin gardés (`journal_max` dans la configuration, 0 pour tout garder) ; `RUST_LOG=journal=info` n'affiche que ce journal.

Le runner écrit son jeton de machine (`sttm_…`) dans `~/.config/stt-runner/config.toml` (droits 0600 ; sous Windows `%APPDATA%\stt-runner\config.toml`) et efface le jeton d'enrôlement.

### Mise à jour des runners

Les runners se mettent à jour seuls depuis l'écran Releases des runners. Une étiquette `runner-v<version>` fait construire et signer (ed25519) les six binaires par la CI ; l'admin importe la release dans le cockpit, qui la propose aux machines selon leur canal (stable ou canary) et la politique de mise à jour. Chaque runner vérifie la signature avec les clés qu'il embarque, attend la fin de ses exécutions, installe le binaire en gardant l'ancien (`stt-runner.prev`) et se relance ; sans connexion au cockpit dans les 2 minutes, il revient seul à l'ancienne version. Mise en place de la clé de signature et procédure : `docs/runner-releases.md`.

## Application Tauri

`desktop/` demande WebKitGTK sous Linux (`libwebkit2gtk-4.1-dev`) ; elle est donc hors du workspace Cargo racine.

```sh
bash scripts/install-deps.sh --desktop  # Debian, Ubuntu, WSL ou macOS : prérequis, dépendances, Node embarqué
npm run desktop:dev                      # l'application en développement
npm run desktop:build                    # paquet .deb
```

Ailleurs : `npm run desktop:prepare` (serveur regroupé et Node embarqué pour cette machine), puis `npx tauri dev` ou `npx tauri build`. Détails, WSL compris, dans `docs/desktop.md`.

Elle lance le serveur elle-même (Node en sidecar), peut l'ouvrir au réseau local en HTTPS avec un certificat épinglé par les runners, l'annonce en mDNS et demande au système l'ouverture du pare-feu. Une icône dans la barre d'état dit qu'elle tourne et ce qui s'y passe (tâches en cours, runner hors ligne) ; son menu ouvre un runner ou une tâche, et fermer la fenêtre la laisse dans la barre. Elle se met à jour seule (canaux stable et canary, installation quand on la quitte). Une version se publie en poussant une étiquette `app-v<version>` ; secrets à remplir et procédure dans `docs/desktop.md`.

Variables du serveur pour le réseau local (posées par l'application, utilisables à la main) : `STT_LAN_PORT` (écoute HTTPS, absente par défaut), `STT_LAN_HOST` (`0.0.0.0`), `STT_TLS_CERT` et `STT_TLS_KEY` (PEM), `STT_STOP_ON_STDIN_CLOSE=1` (arrêt quand l'entrée standard se ferme).

## Sécurité

- Jetons Bearer (pas de cookies) ; mots de passe hachés en scrypt ; rôles `user`, `superviseur`, `admin`.
- Le serveur écoute sur 127.0.0.1 par défaut ; l'exposer derrière un proxy TLS, ou ouvrir l'écoute réseau local (`STT_LAN_PORT`, HTTPS avec certificat épinglé).
- CORS : seules les origines Tauri et `STT_CORS_ORIGINS` sont acceptées.
- SSO Google (OpenID Connect, PKCE) et GitHub (OAuth, organisations) : réglés dans Utilisateurs et accès, testés avant activation. Derrière un proxy, `STT_PUBLIC_URL` donne l'adresse de retour à déclarer chez le fournisseur. Le mot de passe peut être réservé aux admins.
- Second facteur TOTP (RG_29_15) : chacun l'active dans Mon compte (QR code, dix codes de secours) ; un réglage l'exige des admins. Appareil perdu : un admin le retire, ou `node server/src/main.ts --reset-2fa <e-mail>` sur la machine du serveur.
- Secrets gardés en base (second facteur, puis SSO) : scellés en AES-256-GCM avec `STT_MASTER_KEY` (`openssl rand -base64 32`), sinon avec `master.key`, créé dans le dossier des données. Garder ce fichier avec les sauvegardes de la base.
- Connexion (RG_29_03) : après 5 échecs, par compte et par adresse IP, un délai de 30 s qui double à chaque échec, jusqu'à 15 min. Derrière un proxy inverse, `STT_TRUST_PROXY=1` : sinon tous les clients ont l'adresse du proxy, et les échecs de l'un retardent les autres.
- Journal d'audit (RG_28_10), lu par les admins seuls (Configuration › Journal d’audit, `GET /api/v1/audit`) : comptes, invitations, personas, projets et leur équipe, machines, releases, réglages, fusions, fils privés lus par un admin, exports. Qui, quand, depuis quelle adresse, avant et après ; jamais de mot de passe, de jeton ni de lien d'accès.
- Dépôts : https ou ssh. `STT_ALLOW_FILE_REPOS=1` accepte aussi `file:///…`, seulement quand serveur et runners partagent le disque (tests, poste unique).
- Les agents tournent avec les droits du runner : un harness en écriture agit sur le disque de la machine. Restreindre l'accès (`read-only`, `docs-only`, `write`) par persona.

Voir `docs/avancement.md` (étapes réalisées et points ouverts, avec captures et liens vers la spec), `docs/architecture.md`, `docs/api.md`, `docs/desktop.md`, `docs/runner-releases.md`, `docs/lots-serveur.md` (décisions de chaque lot) et `docs/adr/`.

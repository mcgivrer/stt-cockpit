# Harness multi-personas : spécification

Dec 17, 2026 · @Frédéric Delorme

## Vision et périmètre

Le harness fait travailler une équipe de personas IA nommées. Chacune a son rôle, son modèle, son niveau d’effort et sa propre session. Tu leur parles dans un chat avec `@Nom`, et Camille, la cheffe de projet, découpe et distribue le travail.

**Principes**

- `RG_20_01` Une persona, c’est une identité stable (nom, rôle, prompt) posée sur un moteur interchangeable (fournisseur, modèle, effort).
- `RG_20_02` Chaque runner pilote les CLI agentiques en mode headless (`claude`, `codex`, `agy`, vibe pour Mistral Vibe). Il réutilise tes abonnements et les outils de chaque CLI au lieu de les recoder.
- `RG_20_03` Le cockpit STT est le plan de contrôle : chaque message, tâche, exécution, token et minute y est tracé. Sur chaque machine, un runner Rust mis à jour automatiquement lance les CLI et rend compte.
- `RG_20_04` Tu restes décideur (DP) : tu valides le plan de Camille avant le dispatch, ainsi que les fusions.
- `RG_20_05` Chaque fin de tâche produit un rapport structuré. Le serveur prévient aussitôt Camille, qui te rend compte de l’avancement et de la consommation, selon la règle déjà en place sur STT.

**Hors périmètre du MVP**

- La messagerie directe entre agents : les passages de relais transitent par le cockpit pour rester tracés.
- Les appels API facturés au token : ils arrivent au lot 6, avec l’adaptateur Ollama/API.

Les comptes, les rôles, l’authentification, la configuration des personas et l’identification des machines sont décrits dans l’onglet Comptes, personas et machines.

## Codes des règles

Chaque règle de cette spec porte un code `RG_XX_YY` : XX est la fonction, YY le rang de la règle dans cette fonction. Le registre est commun avec la [spec des écrans](ecrans/index.html), qui porte les codes 00 (règles transverses) et 01 à 19 (un par écran), plus 37 pour les écrans de l’application de bureau, 38 pour celui du journal d’audit et 39 pour celui des prompts. Un code attribué ne change plus : une règle retirée libère son code, une règle ajoutée prend le numéro suivant.

| Code | Fonction | Où |
| --- | --- | --- |
| `RG_20` | Principes du harness | Vision et périmètre |
| `RG_21` | Personas, modèles et effort | Personas : modèle et effort |
| `RG_22` | Runners : enrôlement, connexion et placement | Runners distants |
| `RG_23` | Cibles et mises à jour des runners | Cibles de compilation, Mises à jour automatiques |
| `RG_24` | Adaptateurs CLI | Adaptateurs CLI |
| `RG_25` | Orchestration et cycle de vie des tâches | Orchestration par la cheffe de projet |
| `RG_26` | Suivi des consommations | Suivi de la consommation |
| `RG_27` | Sécurité et isolation | Sécurité et garde-fous |
| `RG_28` à `RG_32` | Rôles, authentification, personas configurables, machines, plusieurs utilisateurs | Onglet Comptes, personas et machines |
| `RG_33` | Projets et dépôts git | Projets et dépôts git |
| `RG_34` | Contenus enrichis, visionneuse et cartes | Conversation enrichie, visionneuse et cartes |
| `RG_35` | Notifications | Notifications |
| `RG_36` | Sujets, accueil et cadrage | Sujets, accueil et cadrage |
| `RG_37` | Application de bureau, serveur embarqué et réseau local | Serveur embarqué et réseau local |

## Architecture d’ensemble

Le cockpit décide et trace, les runners exécutent. Aucun runner ne reçoit de connexion entrante : chacun ouvre lui-même son canal vers le cockpit.

![Le cockpit décide et trace, les runners exécutent sur chaque machine](schemas/architecture.webp)

*Le cockpit décide et trace, les runners exécutent sur chaque machine (architecture · cockpit, 3 runners, 8 personas)*

Les noms de machines sont un exemple de placement. Une persona suit le runner qui détient sa session.

Le serveur tourne sur une machine hébergée, ou dans l’application de bureau du DP (serveur embarqué, `RG_37`). Les runners s’y connectent de la même façon ; seul le poste qui embarque le serveur ouvre un port entrant, 7443, au réseau local.

**Parcours d’un message**

1. Tu écris `@Léa corrige le test d’intégration` dans le cockpit.
2. Le routeur identifie Léa et rattache le message à son fil, et à une tâche s’il y en a une.
3. L’orchestrateur envoie `run.start` au runner qui détient la session de Léa, avec la fiche résolue, le modèle, l’effort et le budget.
4. Le runner reprend la session Codex dans le worktree de Léa et relaie le flux JSON sous forme d’événements numérotés.
5. Le cockpit affiche la réponse en direct, enregistre l’usage et les durées, puis met à jour les compteurs.

## Personas : modèle et effort

Chaque persona est décrite par une fiche YAML versionnée dans le dépôt du cockpit. Le modèle et l’effort sont fixés par persona, puis ajustables par tâche ou par message, toujours dans les bornes de la fiche.

```yaml
id: lea                    # utilisé pour @lea, les branches et les fichiers
name: Léa
role: développeuse
version: 1                 # une nouvelle version de prompt ouvre une nouvelle session
provider: codex            # claude | codex | agy | vibe | ollama
model: gpt-5.6             # null = modèle par défaut du CLI
effort: medium             # échelle harness : low | medium | high | xhigh | max
effort_bounds: [low, high] # ce que Camille peut choisir par tâche
access: write              # read-only | docs-only | write
paths: [src/, tests/]      # périmètre d'écriture dans le worktree
placement:
  labels: [linux]          # ou machine: <uuid>, ou {} pour n'importe laquelle
prompt: prompts/developpeuse.md
review_by: remi
budget:
  tokens_per_day: 5000000
  usd_equiv_per_day: 30
  usd_equiv_per_task: 4
```

`RG_21_01` **Ordre de priorité de l’effort** : le message (`@Léa!high …`) l’emporte sur la tâche (choisie par Camille dans `effort_bounds`), qui l’emporte sur la fiche. Le runner enregistre l’effort demandé et l’effort réellement appliqué.

`RG_21_02` **Normalisation de l’effort** : le harness parle une seule échelle, que chaque adaptateur traduit. Claude Code et Antigravity acceptent les niveaux selon le modèle. L’adaptateur ramène donc au niveau supporté le plus proche et le signale. Pour Mistral Vibe, les niveaux de réflexion dépendent du modèle : un effort élevé impose high, seul niveau accepté partout, et en dessous le modèle garde son réglage. L’effort fixe aussi un plafond de tours, et l’effort est borné à high.

| Effort harness | Claude Code `--effort` | Codex `model_reasoning_effort` | Antigravity `--effort` | Ollama `think` | Mistral Vibe réflexion et tours |
| --- | --- | --- | --- | --- | --- |
| low | low | low | low | false | réglage du modèle, 8 tours |
| medium | medium | medium | medium | true | réglage du modèle, 20 tours |
| high | high | high | high | true | high, 40 tours |
| xhigh | xhigh | xhigh | xhigh | true | high (plafond), 40 tours |
| max | max | xhigh (plafond) | max | true | high (plafond), 40 tours |

**L’équipe proposée** : les noms sont modifiables. La règle de revue croisée veut qu’un livrable soit relu par un modèle d’un autre fournisseur que son auteur.

| Nom | Rôle | Fournisseur | Modèle | Effort | Accès |
| --- | --- | --- | --- | --- | --- |
| Camille | Cheffe de projet | claude | opus | high | lecture + outils de tâches |
| Hugo | Architecte | claude | opus | xhigh | écrit `docs/adr/` |
| Léa | Développeuse | codex | gpt-5.6 | medium | écriture (worktree) |
| Nora | Experte IoT | agy | Gemini (slug via `agy models`) | high | écrit `firmware/`, `iot/` |
| Yann | Expert cybersécurité | claude | opus | high | lecture seule |
| Rémi | Reviewer | claude, ou codex si l’auteur est sur claude | opus / gpt-5.6 | high | lecture seule |
| Inès | Experte UI | agy | Gemini (slug via `agy models`) | medium | écrit `ui/` |
| Oscar | Expert UX | claude | sonnet | medium | écrit `docs/ux/` |

`RG_21_03` Sur Antigravity, un modèle inconnu fait échouer la commande au lieu de basculer sur un autre. Le runner vérifie donc les slugs avec `agy models` à son démarrage et remonte la liste au cockpit.

## Runners distants et mises à jour automatiques

Sur chaque machine, un binaire Rust unique sert de harness local. Il se connecte au cockpit, lance les CLI, garde les sessions et se met à jour seul à partir de releases signées. La machine n’a besoin ni de Node ni de Python. En effet, Claude Code s’installe en binaire natif, Codex CLI est écrit en Rust et Antigravity CLI est un binaire Go. Mistral Vibe est un paquet Python, installé par son propre installeur : cela ne change rien pour le runner, qui ne fait que le lancer.

| Cockpit STT (Node/TypeScript) | Runner (Rust) |
| --- | --- |
| Registre des personas, plan et orchestration | Adaptateurs CLI, lancement et arrêt des processus |
| Tableaux de consommation, budgets, alertes | Mesure locale : tokens, durées, CPU du processus |
| Releases des runners, politique de déploiement | Mise à jour automatique, retour arrière |
| Journal central | Tampon local SQLite quand la connexion tombe |

### Enrôlement

1. `RG_22_01` Dans le cockpit, « Ajouter un runner » génère un jeton à usage unique valable 1 heure et la commande d’installation pour la cible choisie.
2. `RG_22_02` `runner enroll --cockpit <url> --token <jeton>` génère une paire de clés ed25519 sur la machine. Seule la clé publique part au cockpit.
3. `RG_22_03` À chaque connexion, le runner signe un défi envoyé par le cockpit. Révoquer un runner revient à supprimer sa clé côté cockpit.
4. `RG_22_04` Les connexions aux abonnements restent sur la machine et le cockpit ne voit jamais ces secrets. `claude setup-token` génère un jeton longue durée pour les scripts. `agy` exige une première connexion interactive.

### Connexion et protocole

- `RG_22_05` Le runner ouvre une WebSocket TLS sortante : port 443 vers un cockpit hébergé, port 7443 vers un serveur embarqué, dont il épingle le certificat (RG\_37\_04). Il n’y a aucun port entrant à ouvrir, et il fonctionne derrière un NAT.
- `RG_22_06` Les messages sont en JSON, typés et versionnés (`protocol: 1`). Le cockpit accepte la version courante et la précédente, ce qui permet de le mettre à jour avant les runners.
- `RG_22_07` Le cockpit envoie `run.start` (avec le schéma de sortie et le worktree à préparer), `run.cancel`, `merge.request`, `worktree.remove`, `config.push`, `drain` et `update.offer`. Le runner n’exécute que ces commandes typées et des commandes git typées, jamais un shell arbitraire venu du cockpit. Seule exception : la vérification avant fusion, `.stt/check`, qui vient du dépôt lui-même, comme une CI. Protocole en version 2 ; un runner d’une autre version est refusé avec la consigne de se mettre à jour.
- `RG_22_08` Le runner envoie `hello`, avec sa version, son OS, son architecture, ses labels, ses slots libres et ses CLI (version, authentification, modèles disponibles).
- `RG_22_09` Il envoie aussi un `heartbeat` toutes les 15 s, des `run.event` numérotés (texte, outils, usage), `run.ended` (rapport, usage, durées) et `update.status`.
- `RG_22_10` Hors ligne, les exécutions en cours vont au bout. Les événements sont mis en tampon dans un SQLite local puis rejoués à la reconnexion grâce à leur numéro de séquence, donc aucune consommation n’est perdue.
- `RG_22_11` Le cockpit marque un runner hors ligne après 3 heartbeats manqués.

### Placement des personas

- `RG_22_12` Une persona est placée sur une machine précise désignée par son UUID, sur n’importe quelle machine, ou sur des labels (`linux`, `iot`, `gpu`). Nora peut ainsi tourner sur la machine où le matériel IoT est branché.
- `RG_22_13` Les sessions des CLI vivent sur le disque de la machine, donc une persona reste attachée au runner qui détient sa session. Si ce runner est occupé, la demande attend qu’il se libère ; s’il a disparu, elle part sur un autre runner avec une nouvelle session.
- `RG_22_14` Déplacer une persona ouvre une nouvelle session, amorcée par une fiche de passation que la persona rédige elle-même.
- `RG_22_15` Chaque runner annonce un nombre de slots, c’est-à-dire d’exécutions parallèles. Le dispatcher en tient compte, ainsi que des quotas de chaque abonnement.

### Cibles de compilation

`RG_23_01` Une version est construite par OS et architecture. Sous Linux, la cible musl produit un binaire statique qui ne dépend pas de la glibc installée.

| Cible Rust | Machines visées |
| --- | --- |
| `x86_64-unknown-linux-musl` | Serveurs et PC Linux |
| `aarch64-unknown-linux-musl` | Linux ARM 64 bits (cartes, serveurs ARM) |
| `x86_64-apple-darwin` | Mac Intel |
| `aarch64-apple-darwin` | Mac Apple Silicon |
| `x86_64-pc-windows-msvc` | PC Windows |
| `aarch64-pc-windows-msvc` | Windows ARM |

La CI construit ces cibles en matrice. Les cibles Linux passent par `cargo-zigbuild` ou `cross`, les cibles macOS et Windows par des machines de build natives.

### Mises à jour automatiques

1. `RG_23_02` La CI publie une release : une archive par cible, son SHA-256 et un `manifest.json` signé (version, protocole minimal, URL et empreinte par cible).
2. `RG_23_03` Le cockpit importe la release dans un canal, `canary` puis `stable`. Il vérifie d’abord sa signature et ne garde que le manifeste ; les runners téléchargent leur binaire à l’adresse qu’il indique. Un admin promeut une version de canary en stable à la main. Une version candidate (rc) ne se promeut pas : on publie la version finale. Un runner peut être épinglé sur une version.
3. `RG_23_04` À réception de `update.offer`, le runner passe en drain : il n’accepte plus d’exécution et laisse finir les exécutions en cours, 30 minutes au plus, puis arrête proprement celles qui restent. Il télécharge ensuite l’archive de sa cible.
4. `RG_23_05` Il vérifie l’empreinte et la signature avec la clé publique embarquée dans le binaire. Un cockpit compromis ne peut donc pas pousser un binaire non signé.
5. `RG_23_06` Il remplace son exécutable de façon atomique en gardant l’ancien (`runner.prev`), puis se relance lui-même : dans le même processus sous Linux et macOS, sans conflit avec systemd ou launchd, et dans un nouveau processus sous Windows. Avant de basculer, il lance le nouveau binaire, qui doit annoncer la version attendue.
6. `RG_23_07` La nouvelle version démarre en probation. Si son `hello` n’a pas abouti au bout de 2 minutes, ou après plus de 3 démarrages, elle restaure `runner.prev`. Le cockpit affiche le résultat et peut forcer un retour en arrière. Une version quittée, sur échec ou par retour en arrière, n’est plus proposée d’office à cette machine ; une mise à jour demandée à la main la force.

`RG_23_08` Le binaire embarque deux clés publiques, la courante et la suivante, pour permettre la rotation de la clé de signature. La signature est en ed25519, sur le manifeste octet pour octet ; la clé privée ne vit que dans un secret de la CI et sur le poste du DP. Crates retenues : `tokio`, `tokio-tungstenite`, `serde`, `sysinfo`, `ring` (déjà tirée par rustls) pour la signature et `ureq` pour le téléchargement. Le remplacement se fait par renommage, sans `self-replace`.

`RG_23_09` Les versions des CLI eux-mêmes (claude, codex, agy, vibe) remontent dans `hello`. Chaque adaptateur déclare la plus ancienne version validée par le banc de contrat : en dessous, le runner n’annonce pas le CLI et donne la commande de mise à jour. Leur mise à jour à distance arrive au lot 6.

`RG_23_10` **Politique de mise à jour**, réglée par un admin : automatique ou non ; fenêtre immédiate, en heures creuses (22 h à 6 h, heure du serveur) ou manuelle ; durée de la probation, 5, 10 ou 30 minutes. « Déployer maintenant » ignore la fenêtre. Une machine en cours de mise à jour ne reçoit ni exécution ni fusion ; une mise à jour sans nouvelles depuis 45 minutes est tenue pour échouée.

## Serveur embarqué et réseau local

Le cockpit peut tourner sur le poste du DP, dans l’application de bureau : aucun serveur à héberger, et les runners du réseau local s’y connectent comme à un cockpit hébergé. Le serveur, son API et l’interface sont les mêmes dans les deux cas.

![Le poste du DP porte le cockpit, les runners du réseau local s’y connectent](schemas/serveur-embarque.webp)

*Le poste du DP porte le cockpit, les runners du réseau local s’y connectent (serveur embarqué · poste du DP et réseau local)*

Seul le poste qui embarque le serveur ouvre des ports, et seulement aux réseaux privés ; les runners n’ouvrent rien sur leur machine.

**Règles**

- `RG_37_01` Le même serveur tourne de deux façons : hébergé sur une machine, derrière un proxy TLS (port 443), ou embarqué dans l’application de bureau. L’application peut aussi se connecter à un serveur distant sans rien lancer.
- `RG_37_02` L’application embarque son serveur : Node 22 en sidecar (archive vérifiée par SHA-256 à la construction), serveur regroupé en un seul fichier, interface et pack. Les données (base, dépôts miroirs, certificat, journal) restent dans le dossier de données de l’application.
- `RG_37_03` Deux écoutes, une seule instance : HTTP sur 127.0.0.1:7420 pour la fenêtre de l’application, HTTPS sur le port 7443 du réseau local pour les runners et les autres postes. Rien ne sort de la machine en clair.
- `RG_37_04` Le certificat est créé au premier démarrage sur le réseau local, puis réutilisé. Le code d’enrôlement `stt1.<jeton>.<empreinte>` porte son empreinte SHA-256, et le runner n’accepte que ce certificat. Supprimer le certificat oblige à réenrôler les machines.
- `RG_37_05` Le serveur s’annonce en mDNS (`_stt-cockpit._tcp`, avec protocole, empreinte et version). Avec `--discover`, le runner retient le serveur dont l’empreinte correspond, au démarrage et après chaque coupure : un changement d’adresse IP ne demande rien.
- `RG_37_06` L’application demande l’ouverture du pare-feu au système, jamais pour un réseau public : règles posées par l’installeur sous Windows (profils Privé et Domaine), invite « Réseau local » sous macOS, polkit sous Linux sur un clic. Elle lit l’état du pare-feu sans élévation.
- `RG_37_07` Le serveur s’arrête avec l’application, même si elle plante : il surveille son entrée standard et s’arrête proprement quand elle se ferme. Aucun processus orphelin ne garde les ports.
- `RG_37_08` Seule la page d’accueil locale de l’application peut démarrer ou arrêter le serveur et toucher au pare-feu. Les pages servies par un serveur, embarqué ou distant, n’y ont pas accès.
- `RG_37_09` L’interface fonctionne hors ligne : ses bibliothèques (Vue, marked, DOMPurify, js-yaml, Mermaid, Temml, three.js) et ses polices sont livrées avec elle, versions figées et empreintes dans un manifeste. Un test refuse toute ressource chargée d’Internet.

### Enrôlement et découverte d’un runner

![Le runner ne se connecte qu’au serveur dont le code donne l’empreinte](schemas/enrolement-decouverte.webp)

*Le runner ne se connecte qu’au serveur dont le code donne l’empreinte (enrôlement et découverte · 8 messages)*

Le code passe de l’admin à la machine par un canal de confiance (copie à la main, messagerie interne) : c’est lui qui transporte l’empreinte, pas le réseau.

Ensuite, le runner se reconnecte avec son jeton de machine, et relance la découverte si l’adresse du serveur change.

### Mise à jour de l’application de bureau

`RG_37_10` Décidé le 19 décembre 2026 : le module de mise à jour de Tauri, alimenté par les publications GitHub du dépôt (un fichier latest.json par canal), avec des paquets signés et deux canaux, `stable` et `canary`, comme pour les runners (`RG_23_03`). Le paquet entier est remplacé : Node, serveur, interface et pack gardent la version de l’application, et les données comme le certificat ne bougent pas. Chaque canal a une release fixe qui porte son manifeste (app-stable, app-canary) ; une version se publie en poussant une étiquette app-v\<version>.

- `RG_37_11` La mise à jour se télécharge en arrière-plan et s’installe quand on quitte l’application (fermer la fenêtre la laisse dans la barre d’état, RG\_37\_58), jamais pendant des exécutions : le serveur s’arrête d’abord proprement (RG\_37\_07).
- `RG_37_12` Avant d’appliquer une migration, le serveur copie la base dans sauvegardes/, à côté d’elle, et garde les cinq copies les plus récentes. Une base plus récente que le serveur est refusée, avec un message qui le dit.
- `RG_37_13` Pendant une transition, le serveur accepte le protocole courant et le précédent (`RG_22_06`), et une nouvelle version de l’application déclenche la mise à jour des runners (`RG_23_04`).
- Formats : installeur NSIS sous Windows (élévation à chaque mise à jour, l’installation étant pour tous), archive `.app` signée et notarisée sous macOS ; sous Linux, l’AppImage, ou le paquet `.deb` (ou .rpm) installé avec l’accord de l’administrateur.

`RG_37_14` L’application et les runners sont signés : Developer ID et notarisation sous macOS, Authenticode sous Windows. La clé qui signe les mises à jour reste hors du dépôt, dans les secrets de la CI.

`RG_37_54` Une seule instance de l’application tourne : une seconde ouverture remet la fenêtre au premier plan, au lieu de lancer un second serveur embarqué qui se disputerait les ports et installerait une seconde fois la mise à jour.

### Icône de la barre d’état

Demandée et décidée le 20 décembre 2026 (lot D3) : l’application reste dans la barre d’état du système quand on ferme sa fenêtre, avec une icône qui change selon l’état.

`RG_37_55` Une icône dans la barre d’état dit que l’application tourne, et son état d’un coup d’œil : logo gris au repos, logo en couleurs avec une pastille du nombre de tâches de l’utilisateur en cours (1 à 9, puis 9+), point rouge quand un runner rattaché à l’utilisateur est hors ligne. L’info-bulle le dit en toutes lettres.

- `RG_37_56` Son menu donne le nom de l’utilisateur, puis « Mes runners » (les machines qui lui sont rattachées, avec leur état : en ligne, occupé n/m, hors ligne) et « Runners sur mes tâches » (chaque tâche de l’utilisateur en cours, avec le runner qui la fait tourner), huit entrées par section au plus, puis « Afficher STT Cockpit » et « Quitter STT Cockpit ». Personne de connecté : seulement ces deux dernières.
- `RG_37_57` Choisir une entrée remontre la fenêtre et y ouvre la tâche, dans le kanban de son projet, ou la fiche du runner. La fiche est visible de l’utilisateur pour ses runners et ceux qui font tourner ses tâches ; la gestion du parc reste aux admins, dans Machines.
- `RG_37_58` Fermer la fenêtre la cache : l’application et le serveur embarqué continuent, et les runners du réseau local gardent leur serveur. On quitte par « Quitter », qui devient « Quitter et installer la version X » quand une mise à jour attend. Sans hôte de barre d’état (GNOME sans l’extension AppIndicator), fermer la fenêtre quitte l’application.
- `RG_37_59` Seule la page du serveur choisi dans l’application, affichée dans la fenêtre principale, alimente la barre ; l’application ne garde ni jeton ni session de l’utilisateur. Quand la fenêtre change de page, la barre repasse à « non connecté » jusqu’au prochain envoi.

| Système | Où et comment |
| --- | --- |
| Windows | Zone de notification ; clic gauche : la fenêtre, clic droit : le menu |
| macOS | Barre des menus, icône en couleurs ; le clic ouvre le menu, l’icône du Dock remontre la fenêtre |
| Linux | Protocole StatusNotifierItem par D-Bus, sans bibliothèque à installer : KDE, Xfce, Cinnamon, Budgie, GNOME avec l’extension AppIndicator |

## Adaptateurs CLI (dans le runner)

Chaque CLI a son adaptateur Rust. Tous implémentent le même trait, et le reste du runner ignore quel fournisseur tourne derrière une persona.

```rust
#[async_trait]
pub trait CliAdapter: Send + Sync {
    fn provider(&self) -> Provider;                 // Claude, Codex, Agy, Vibe, Ollama
    async fn probe(&self) -> Probe;                 // version, authentification, modèles
    async fn run(&self, req: RunRequest, events: EventSink) -> Result<RunOutcome>;
    async fn cancel(&self, run: RunId) -> Result<()>;
}

pub struct RunOutcome {
    pub provider_session_id: String,
    pub text: String,
    pub report: Option<TaskReport>, // sortie structurée, validée par schéma
    pub usage: Usage,               // delta de cette exécution, jamais un cumul
    pub timing: Timing,             // wall_ms, api_ms, cpu_ms
}
```

| CLI | Premier tour | Tours suivants | Modèle et effort | Prompt de persona | Ce que la sortie remonte |
| --- | --- | --- | --- | --- | --- |
| Claude Code | `claude -p --output-format stream-json --verbose --session-id <uuid>`, prompt sur l’entrée standard | `claude -p --resume <uuid>` | `--model opus --effort high` | `--append-system-prompt-file prompts/<persona>.md` | Message `result` : `session_id`, `usage`, `total_cost_usd` et coût par modèle |
| Codex | `codex exec --json -m gpt-5.6 -C <worktree> --skip-git-repo-check -`, prompt sur l’entrée standard | `codex exec --json … resume <SESSION_ID> -` | `-m <modèle> -c model_reasoning_effort=<niveau>` | `AGENTS.md` du worktree et préambule au premier tour | JSONL : `thread.started` (id), `item.completed`, `turn.completed` avec l’usage du tour |
| Antigravity | `agy -p --output-format stream-json` | `agy -p --conversation <id>` | `--model <slug> --effort <niveau>` | Aucun drapeau documenté : `AGENTS.md` du répertoire et préambule | `init`, `step_update`, `result` : `conversation_id`, `status`, `duration_seconds`, `usage` |
| Mistral Vibe | `vibe --prompt-file <fichier> --output streaming --workdir <worktree> --trust --auto-approve --session-id <uuid>` | `vibe --resume <uuid> --prompt-file <fichier> …` | `--model` et `--thinking high` en effort élevé (nouvelle session seulement), `--max-turns`, `--max-price` | `--system-prompt-file` à chaque tour, `AGENTS.md` lu grâce à `--trust` | Une entrée d’historique par ligne (`sessionId`, texte en blocs, appels d’outils) ; usage et coût dans `export.json` |
| Ollama (lot 6) | `POST /api/chat`, historique tenu par le runner | Même appel avec l’historique | `model`, `think` | Message `system` | `prompt_eval_count`, `eval_count`, durées en nanosecondes |

**Règles communes aux adaptateurs**

- `RG_24_01` **Sortie structurée** : la réponse de Camille dans un fil de projet (`{reply, plan}`, `plan` à null quand elle pose des questions) et chaque rapport de fin de tâche suivent un schéma JSON. Claude Code le prend en ligne avec `--json-schema` et le rend dans `structured_output` ; Codex le prend en fichier avec `--output-schema`, en mode strict. Vibe 3.2.7 n’a pas d’option équivalente et Antigravity n’est pas encore validé : leur réponse se termine par un bloc JSON, que le cockpit lit. Le cockpit revalide toujours l’objet contre les schémas du pack, et n’affiche jamais l’objet brut dans le fil.
- `RG_24_02` **Identifiant de session** : pour Claude et Mistral Vibe, le runner choisit l’UUID d’avance avec `--session-id`. Pour Codex, il lit l’id dans `thread.started`, et pour Antigravity le `conversation_id`.
- `RG_24_03` **Cumul ou delta** : le banc de contrat tranche CLI par CLI. Claude Code et Mistral Vibe rapportent l’usage de l’exécution seule (vérifié en direct). Codex, à la reprise, y ajoute le total restauré du fil. Le runner garde sur disque le cumul par session et ne remonte que la différence pour les CLI cumulatifs. Un CLI non vérifié est traité par exécution : au pire, on surcompte.
- `RG_24_04` **Budget** : Claude a `--max-budget-usd`. Pour les autres, le runner suit l’usage dans le flux et arrête le processus en cas de dépassement.
- `RG_24_05` **Arrêt propre** : le runner envoie d’abord SIGINT, qui termine le tour, puis SIGTERM. Avec SIGTERM seul, Claude Code sort en code 143 et laisse le tour inachevé.
- `RG_24_06` **Changement de prompt** : Claude enregistre le prompt système au premier tour et le réutilise jusqu’à la compaction. Quand la fiche d’une persona change de version, le runner ouvre donc une nouvelle session.
- `RG_24_07` **Mode abonnement** : `--bare` ignore la connexion abonnement et exige une clé API, à éviter ici. Sans `--bare`, `claude -p` exécute les hooks et serveurs MCP du projet, même dans un dossier non approuvé. Le runner n’opère donc que dans des dépôts autorisés.
- `RG_24_08` **Codex** : `codex exec resume` reprend le répertoire de travail et les droits de sandbox de la session. Pour les changer, `-C` ou `--sandbox` se placent avant `resume`.
- `RG_24_09` **Tests de contrat** : chaque adaptateur est testé sur des sorties enregistrées (fichiers JSONL), une série par version de CLI supportée.
- `RG_24_10` **Mistral Vibe** (contrat validé en direct sur la 3.2.7) : le runner lance `vibe --prompt-file … --output streaming --workdir <worktree> --trust`, avec `--auto-approve` car personne ne valide les outils en headless. Les droits viennent de la liste `--enabled-tools` du niveau d’accès : un outil hors liste reste proposé au modèle, mais son appel est refusé. Vibe 3.x n’a plus d’outil de recherche, l’agent cherche avec `bash` : une persona en lecture seule lit des fichiers sans pouvoir chercher. Le prompt de persona passe par `--system-prompt-file` à chaque tour. L’usage et le coût de l’exécution sont lus dans `export.json` (`--output-dir`). Les modèles accessibles dépendent du compte de chaque machine (abonnement, catalogue Mistral) ; Oscar utilise `mistral-5-0-nano`. `MISTRAL_API_KEY` doit exister sur la machine.
- `RG_24_11` **Banc de contrat** : `stt-runner contract` confronte chaque adaptateur au CLI installé sur la machine. Hors ligne, il vérifie que les commandes passent, avec une clé invalide et sans rien facturer. En direct (`--live`), il vérifie persona, reprise, nature de l’usage, lecture seule, écriture et annulation. Les flux réels enregistrés sont rejoués par les tests du runner. Versions validées : Claude Code 2.1.346 et Mistral Vibe 3.2.7 en direct, Codex 0.179.0 hors ligne.
- `RG_24_12` **Git en lecture** : une persona en lecture seule sous Claude Code a les commandes git qui lisent (`status`, `log`, `diff`, `show`, `ls-files`, `blame`, `rev-parse`, `rev-list`, `merge-base`, `shortlog`, `branch -a`, `branch -r`, `branch --list`, `worktree list`), et aucune qui écrit : ni `commit`, ni `merge`, ni `push`, ni `checkout`. Codex en lecture seule les avait déjà ; Mistral Vibe en lecture seule n’a pas d’outil shell.

## Orchestration par la cheffe de projet

Camille transforme une demande en plan de tâches, tu le valides, et le dispatcher l’exécute sur les runners. Chaque fin de tâche remonte à Camille, puis à toi.

1. `RG_25_01` Un message sans mention, ou adressé à `@Camille`, lui parvient avec l’état du projet : lots ouverts, tâches, équipe disponible, budgets restants.
2. `RG_25_02` Camille répond par un plan conforme à `plan.schema.json`. Chaque tâche y porte un titre, un brief, des critères d’acceptation, une persona, un effort, des dépendances et une estimation de charge humaine équivalente. Le plan arrive en sortie structurée (RG\_24\_01) ; un plan non conforme, ou dont une tâche sort de l’équipe, est signalé dans le fil sans rien créer.
3. `RG_25_03` Le plan s’affiche dans le cockpit. Tu le valides, l’amendes ou le refuses, et ton temps de réponse est mesuré.
4. `RG_25_04` Le dispatcher lance les tâches dont les dépendances sont terminées. Il en lance une seule à la fois par persona, car une session reste séquentielle, dans la limite des slots et des quotas.
5. `RG_25_05` Chaque exécution reçoit un brief : la tâche, ses critères, les décisions d’architecture et les fichiers concernés, et la consigne de rendre un rapport.
6. `RG_25_06` À la fin, la persona rend un rapport conforme à `report.schema.json`, en sortie structurée (RG\_24\_01). Le runner l’envoie avec l’usage, les durées et le bilan git de l’exécution ; le cockpit l’enregistre et prévient aussitôt Camille. Sans rapport conforme, la tâche est bloquée.
7. `RG_25_07` Camille te rend un compte court par tâche terminée : résultat, avancement du lot et consommation (tokens, équivalent coût, temps machine, temps humain).
8. `RG_25_08` Une tâche qui modifie du code passe par Rémi avant d’être terminée. Une revue négative la renvoie à son auteur avec les corrections demandées.

![Une tâche n’est terminée qu’après relecture](schemas/cycle-de-vie-tache.webp)

*Une tâche n’est terminée qu’après relecture (cycle de vie d’une tâche · 9 états)*

`RG_25_09` Une tâche bloquée attend ta réponse puis reprend. Une tâche échouée repart de l’état « prête », éventuellement réassignée.

**Rapport de fin de tâche**

| Champ | Contenu |
| --- | --- |
| `status` | `done`, `partial`, `blocked` ou `failed` |
| `summary` | Cinq phrases au plus |
| `files_changed` | Chemins modifiés dans le worktree |
| `tests` | Commandes lancées et résultat |
| `decisions` | Choix faits en cours de route, à valider ou à consigner en ADR |
| `open_questions` | Questions qui attendent ta réponse |
| `handoffs` | Messages pour d’autres personas : `{to, message}` |
| `next_steps` | Suite proposée |

`RG_25_10` **Passages de relais** : un `handoff` devient un message tracé dans le fil de la persona visée. S’il demande du travail dans le périmètre d’un lot validé, Camille en fait une tâche qui part directement. Sinon, la tâche attend ta validation.

`RG_25_11` **Conversation directe** : tu peux toujours parler à une persona hors plan (`@Yann, regarde l'authentification`). La conversation reprend sa session, et chaque demande devient une tâche du lot « Demandes directes » du projet, visible dans son kanban, où sa consommation est imputée (`RG_33_13`). Si le travail relève d’un lot de plan, `/tâche` l’y rattache.

`RG_25_12` **Mode automatique** (plus tard) : un plan peut partir sans validation sous des seuils que tu fixes, par exemple un effort au plus `medium` et un budget de lot plafonné.

`RG_25_13` **Lancement des tâches** : réglé par projet. Automatique, une tâche part dès que ses dépendances sont terminées et que sa persona est libre. Piloté, aucune ne part d’elle-même : la cheffe de projet ou un humain la lance. Une tâche remise au backlog ne part plus d’elle-même, même en automatique.

`RG_25_14` **Déplacements de la cheffe de projet** : par sa réponse (`moves`), elle lance, remet au backlog ou annule des tâches, et demande la fusion d’une branche relue (RG\_25\_16). Le serveur applique ce qui est permis, refuse le reste avec la raison, et écrit le bilan dans le fil.

`RG_25_15` **Lancement piloté** : la cheffe de projet est sollicitée à la validation du plan et à chaque fin de tâche, avec le kanban du projet et la consigne des déplacements.

`RG_25_16` **Fusion demandée par la cheffe de projet** : pour une tâche en revue que sa persona relectrice a approuvée, ou qu’un humain a validée, elle demande la fusion ; la demande va au DP (RG\_33\_14). Elle ne pousse jamais elle-même, et ne redemande pas une fusion refusée. Elle lit git dans sa copie du dépôt (RG\_24\_12).

## Projets et dépôts git

Toute l’activité de l’équipe se passe dans un projet : fils, plans, tâches et livrables. Chaque projet a un dépôt git, et tout ce que produisent les personas y est commité. Les écrans 03 à 06 de la spec des écrans en donnent l’interface.

- `RG_33_01` Un projet a un identifiant unique (minuscules, chiffres, tirets), un nom, un dépôt git en https ou ssh, une branche principale, un superviseur, des membres et une équipe de personas.
- `RG_33_02` Visibilité : un admin voit tous les projets, un superviseur ceux qu’il supervise ou dont il est membre, un utilisateur ceux dont il est membre. Le serveur applique ce filtre à toute requête, fils et tâches compris.
- `RG_33_03` Un superviseur crée des projets, gère et archive les siens. Un admin fait de même pour tous, et lui seul supprime un projet, une fois archivé. La suppression retire le projet du cockpit sans toucher au dépôt distant.
- `RG_33_04` Seules les personas de l’équipe du projet répondent dans ses fils et reçoivent ses tâches ; une mention hors équipe est refusée.
- `RG_33_05` Une tâche qui démarre crée la branche `persona/<persona>/<tâche>-<titre>` depuis la branche principale, et un worktree sur la machine qui l’exécute.
- `RG_33_06` Le livrable est commité sur cette branche, dans le dossier du rôle : sources pour le code, `docs/adr/`, `docs/ux/`, `docs/maquettes/`, `docs/securite/`, `docs/revues/`, `docs/plans/`. L’auteur du commit est la persona ; le compte qui a demandé la tâche figure en co-auteur. Le runner commite et pousse après chaque exécution, même interrompue. Une modification hors du périmètre `paths` de la persona est annulée et signalée dans le fil de la tâche.
- `RG_33_07` Une tâche avec relecteur passe en revue et ouvre une demande de fusion ; le relecteur lit sa branche. Après son verdict favorable, la revue est validée (RG\_33\_12) et le superviseur du projet ou un admin fusionne ; la tâche passe à fait et les worktrees de la tâche et de ses revues sont nettoyés. Une tâche sans relecteur qui a commité demande sa fusion au DP (RG\_33\_14), pour que les tâches qui en dépendent partent d’une branche principale qui la contient.
- `RG_33_08` Une fusion en conflit, ou dont la vérification du dépôt (`.stt/check`) échoue, est refusée et rien n’est poussé. Une tâche de résolution est proposée à la persona auteur : même branche, même worktree, la branche principale déjà fusionnée dedans. Une fois la résolution faite, la fusion repart après une nouvelle autorisation du DP (RG\_33\_14).
- `RG_33_09` Le cockpit garde un clone de chaque dépôt pour l’explorateur, en lecture seule. Les identifiants du dépôt restent côté cockpit et runners.
- `RG_33_10` Un projet archivé est en lecture seule : aucune exécution, fils et tâches figés. Il peut être restauré.
- `RG_33_11` Toute tâche lancée appartient au projet où son plan a été validé, ou au projet du fil qui l’a demandée, et n’en change pas. Elle figure dans le kanban du projet, ouvert par l’onglet Tâches du projet ou par l’entrée Tâches de la navigation, avec sa branche, son worktree et sa demande de fusion.
- `RG_33_12` Valider la revue d’une tâche fusionne sa branche quand le geste vient du superviseur du projet ou d’un admin ; venant d’un autre membre, la revue validée attend la fusion du superviseur.
- `RG_33_13` Toute demande envoyée directement à une persona du projet, hors plan, crée une tâche dans le lot « Demandes directes » de ce projet : « en cours » à l’envoi, « terminée » à la réponse, « échec » ou « annulée » si l’exécution échoue ou est arrêtée. Tokens et temps machine de l’exécution y sont imputés ; la tâche n’a ni estimation ni branche, et son détail rouvre le fil d’origine. Les messages à la cheffe de projet n’en créent pas : elle répond par un plan.
- `RG_33_14` Toute fusion dans la branche principale attend l’autorisation du DP, c’est-à-dire du superviseur du projet ou d’un admin : tâche sans relecteur, demande de la cheffe de projet, fusion qui repart après une résolution. Le DP est prévenu, et autorise depuis la fiche de la tâche ou la carte du fil. Ses gestes directs (valider et fusionner, fusionner, relancer la fusion) valent autorisation, après une confirmation qui nomme la branche et sa cible. L’attente est mesurée comme une décision (RG\_26\_09).
- `RG_33_15` Le DP refuse une fusion demandée, avec une raison facultative : la branche reste en revue, la raison va dans le fil de la tâche et au journal d’audit. Il peut ensuite la fusionner, la renvoyer en reprise ou clore la tâche ; close sans fusion, la tâche porte « non fusionnée » et se fusionne encore depuis sa fiche.

## Suivi de la consommation

Chaque exécution porte trois compteurs : les tokens, le temps machine et le temps humain, plus un équivalent coût. Le cockpit les agrège par persona, tâche, lot, runner et jour.

### Tokens

`RG_26_01` Le runner traduit l’usage de chaque CLI dans un format unique et ne remonte que des deltas.

| Champ harness | Claude Code | Codex | Antigravity | Mistral Vibe |
| --- | --- | --- | --- | --- |
| `input` | `input_tokens` + champs de cache | `input_tokens` | `input_tokens` | `input_tokens` d’`export.json`, cache compris |
| `cached_input` | `cache_read_input_tokens` | `cached_input_tokens` | `cache_read_tokens` | `cached_input_tokens` |
| `cache_write` | `cache_creation_input_tokens` | `cache_write_input_tokens` | non fourni | non fourni |
| `output` | `output_tokens` | `output_tokens` | `output_tokens` | `output_tokens` |
| `reasoning` | compris dans `output` | `reasoning_output_tokens` | `thinking_tokens` | compris dans `output`, non détaillé |

Les conventions diffèrent. Chez OpenAI, le cache et le raisonnement sont déjà inclus dans l’entrée et la sortie. Chez Anthropic, `input_tokens` exclut le cache. Le harness définit `input` comme l’entrée totale, cache compris. Les tests de contrat fixent la convention d’Antigravity.

### Équivalent coût

- `RG_26_02` Claude Code fournit `total_cost_usd`, une estimation côté client qui peut différer de la facture. Le cockpit l’enregistre avec `cost_source: reported`.
- `RG_26_03` Pour les autres, le cockpit calcule le coût à partir de `config/pricing.yaml` (prix par million de tokens, par modèle), avec `cost_source: computed`.
- `RG_26_04` Avec un abonnement, le vrai coût reste le forfait. L’équivalent API sert à comparer les personas et à régler l’effort. Un CLI qui déclare 0 $ pour des tokens consommés est au forfait (cost\_source: forfait) : l’équivalent API est calculé d’après config/pricing.yaml si le modèle y a un tarif, sinon l’écran dit « abonnement » plutôt que 0 $.

### Temps machine

| Mesure | Définition | Source |
| --- | --- | --- |
| `queue_ms` | De l’état « prête » au démarrage | Cockpit |
| `wall_ms` | Du lancement du processus à sa fin, horloge monotone | Runner |
| `api_ms` | Temps passé côté modèle, quand le CLI le fournit | Claude Code, Antigravity (`duration_seconds`) |
| `cpu_ms` | CPU consommé par l’arbre de processus : le CLI et les commandes qu’il lance | Runner (`sysinfo`) |

Le temps machine cumulé d’un lot, comparé à son temps écoulé, montre le parallélisme réellement obtenu.

### Temps humain

`RG_26_05` Le temps humain est mesuré, sauf le temps passé hors de l’outil, que chacun déclare. Les mesures restent des estimations et l’interface les présente comme telles.

| Type | Mesure | Ce qu’il montre |
| --- | --- | --- |
| `active` | Battement du cockpit toutes les 15 s, si l’onglet est visible et qu’il y a eu une saisie ou un clic dans les 60 s ; 15 s au plus par battement, un battement en double ignoré. Imputé au projet et au lot de ce qui est au premier plan : la fiche d’une tâche, son fil d’exécution, ou le fil où un plan attend une décision. Le temps passé sur un plan avant sa validation va au lot qu’elle crée | Ton temps de pilotage |
| `review` | Part du temps actif passée sur un plan qui attend une décision, ou sur la fiche d’une tâche dont la revue ou la fusion attend un humain | Ton temps de contrôle |
| `decision_wait` | De la demande à ta réponse : un plan proposé jusqu’à sa validation ou son refus, une carte à choix d’une persona jusqu’à ta réponse, une tâche livrée en revue jusqu’au renvoi ou à la validation. Une question écrite sans carte ne se mesure pas | Le temps où les agents t’attendent |
| `manual` | Saisie par chacun, de 1 min à 12 h, sur l’un des 90 derniers jours, avec un libellé (réunion, essai sur banc), un projet et un lot facultatif | Le travail hors outil |

`RG_26_06` Camille ajoute à chaque tâche une `estimate_human_h`, la charge qu’elle aurait demandée à un humain. Tu peux la corriger.

### Indicateurs du cockpit

- `RG_26_07` Tokens et équivalent coût par persona, par lot et par jour, avec le taux de cache (`cached_input` ÷ `input`).
- `RG_26_08` Temps machine cumulé et temps écoulé par lot, de la première exécution à la dernière fin, ou jusqu’à maintenant si le lot n’est pas fini.
- `RG_26_09` Temps humain par type, et attente de décision moyenne, en tout, par sorte de demande et par lot.
- `RG_26_10` Levier par lot : charge humaine estimée ÷ temps humain du lot (actif, revue comprise, et hors outil). Il est présenté comme une estimation, et n’est pas mesuré sans estimation ou sous une minute de temps humain.
- `RG_26_11` Taux de reprise : tâches renvoyées par la revue (relecteur ou humain) ou relancées après un échec, sur les tâches lancées au moins une fois. Une tâche de résolution de conflit n’est pas une reprise.
- `RG_26_12` Budget consommé par persona face au plafond de sa fiche, sur le jour du serveur, en tokens ou en équivalent dollars, la plus haute des deux parts. Une alerte part à 80 %, puis à 100 %.

## Modèle de données et API

Le cockpit tourne sur Node/TypeScript avec Fastify, `ws` pour le canal des runners, SQLite via `better-sqlite3`, et `ajv` pour valider les schémas. Les tâches et les lots sont les mêmes entités que le kanban et le burndown de STT.

| Table | Colonnes clés | Rôle |
| --- | --- | --- |
| `personas` | name, version, yaml\_hash, provider, model, effort, placement | Fiches chargées depuis le dépôt |
| `runners` | id, name, public\_key, os, arch, version, channel, pinned\_version, labels, slots, last\_seen, status | Parc de machines |
| `releases` | version, channel, min\_protocol, manifest\_sig, published\_at | Versions disponibles des runners |
| `runner_updates` | runner\_id, from\_version, to\_version, started\_at, ended\_at, outcome | Historique des mises à jour et retours arrière |
| `sessions` | persona, runner\_id, provider, provider\_session\_id, prompt\_version, opened\_at, closed\_at, handoff\_summary | Sessions des CLI |
| `projects` | id, name, repo\_url, main\_branch, supervisor\_id, members, personas, status | Projets et leurs dépôts |
| `worktrees` | project\_id, persona, task\_id, branch, runner\_id, path, state, pr | Branches et worktrees des personas |
| `sujets` | id, project\_id, title, description, priority, assignee\_id, created\_by, thread\_id, closed\_at, abandoned\_at, created\_at | Sujets confiés et leur fil de cadrage |
| `sujet_events` | sujet\_id, at, by, what | Historique d’un sujet |
| `lots`, `tasks` | id, project\_id, lot\_id, title, brief, acceptance, assignee, effort, deps, status, estimate\_human\_h, origin (plan ou direct), thread\_id ; sujet\_id sur le lot | Plan et kanban |
| `runs` | id, task\_id, persona, runner\_id, session\_id, model, effort\_requested, effort\_applied, queue\_ms, wall\_ms, api\_ms, cpu\_ms, exit\_code, status | Une ligne par exécution |
| `usage` | run\_id, input, cached\_input, cache\_write, output, reasoning, cost\_usd, cost\_source, raw | Consommation normalisée, avec la donnée brute |
| `human_time` | kind, persona, task\_id, started\_at, ended\_at, ms, source | Temps humain |
| `messages` | channel, author, recipients, body, task\_id, run\_id, ts | Fils de discussion |
| `events` | seq, runner\_id, ts, type, payload | Journal en ajout seul, rejouable |
| `notifications` | id, audience, level, title, body, link, project\_id, created\_at, read\_by | Notifications et leur lecture par compte |

| Méthode | Chemin | Usage |
| --- | --- | --- |
| GET | `/api/personas` | Équipe, état, conso du jour |
| PATCH | `/api/personas/:name` | Modèle, effort, placement : écrit une nouvelle version de fiche |
| POST | `/api/messages` | `{to: ["lea"] ou "all", body}` |
| POST | `/api/plans/:id/approve` | Validation du plan, éventuellement amendé |
| POST | `/api/tasks/:id/retry`, `/api/tasks/:id/cancel` | Relance et arrêt |
| GET | `/api/usage?group=persona\|task\|lot\|runner\|day&from=&to=` | Agrégats de consommation |
| POST | `/api/human-time/beat` | `{focus: {persona, task, view}, active}` |
| GET, DELETE | `/api/runners`, `/api/runners/:id` | Parc, révocation |
| POST | `/api/runners/enroll-token` | Jeton d’enrôlement à usage unique |
| POST | `/api/releases`, `/api/rollouts`, `/api/runners/:id/pin` | Import d’une release, déploiement, épinglage |
| GET | `/api/events` | Flux SSE : `message.delta`, `run.*`, `task.status`, `report.created`, `runner.status`, `update.status` |
| WS | `/runner` | Canal des runners, protocole décrit plus haut |
| GET, POST | `/api/projects` | Projets visibles par le compte, création |
| PATCH, DELETE | `/api/projects/:id` | Gestion, archivage ; suppression par un admin d’un projet archivé |
| GET | `/api/projects/:id/tree?branch=` | Arborescence et fichiers d’une branche, différences avec la principale |
| POST | `/api/projects/:id/merge` | Fusion d’une branche de persona après revue |
| GET, POST | `/api/notifications` | Notifications du compte, marquage comme lues |
| GET | `/api/projects/:id/tasks` | Kanban du projet : tâches par état et par lot, avec branche, worktree et demande de fusion |
| GET | `/api/sujets` | Sujets visibles par le compte, filtrables par projet, personne assignée et état |
| POST | `/api/sujets` | Crée un sujet ; l’assigner à un autre est réservé au superviseur du projet et aux admins |
| PATCH | `/api/sujets/:id` | Modifie, réassigne, clôt, abandonne ou rouvre un sujet |
| POST | `/api/sujets/:id/cadrage` | Ouvre ou reprend le fil de cadrage avec la cheffe de projet ; réservé à la personne assignée |

## Interface dans le cockpit STT

Une page « Accueil » ouvre chaque session sur les sujets en cours de la personne connectée. Une page « Équipe » du cockpit, en Vue 3 sans build, réunit le chat, l’équipe et la consommation. Une page « Runners » gère le parc. Les tâches restent celles du kanban existant.

- **Colonne gauche, l’équipe** : pour chaque persona, son état (libre, en cours, attend ta réponse, hors ligne), son runner, sa conso du jour, et son modèle et son effort modifiables en un clic.
- **Centre, les fils** : un fil « Réunion » et un fil par persona, avec réponses en direct et autocomplétion de `@`. Les rapports de fin de tâche s’affichent en cartes repliables.
- **Colonne droite, le plan** : le plan de Camille, éditable avant validation, la file d’attente par persona et les questions qui t’attendent, des plus anciennes aux plus récentes.
- **Bandeau du haut, les compteurs** : tokens, équivalent coût, temps machine et temps humain du jour et du lot, avec les alertes de budget.
- **Page Runners** : le parc (OS, architecture, version, canal, état, dernière connexion), le jeton d’enrôlement, les releases, le déploiement canari puis stable, l’épinglage et le retour arrière.

| Commande | Effet |
| --- | --- |
| `@Léa message` | Message à une persona |
| `@Léa!high message` | Même chose, avec un effort ponctuel |
| `@all message` | Réunion : les personas répondent en parallèle et Camille synthétise. Coûteux, à réserver aux arbitrages |
| `/plan` | Demande un plan à Camille pour le fil en cours |
| `/tâche` | Rattache la conversation à un lot |
| `/stop @Léa` | Arrête l’exécution en cours |
| `/new @Léa` | Ouvre une nouvelle session, amorcée par une fiche de passation |

## Conversation enrichie, visionneuse et cartes

Les personas répondent en Markdown enrichi ; le cockpit l’affiche rendu, ouvre les documents produits dans une visionneuse et porte les décisions dans des cartes. L’écran 08 de la spec des écrans en donne l’interface.

- `RG_34_01` Formats rendus : Markdown GFM, blocs `mermaid` (flowchart, gantt, sequenceDiagram), formules entre `$$` rendues en MathML par Temml, SVG, et blocs `html` de tableau de bord.
- `RG_34_02` Le contenu des personas est traité comme non fiable. DOMPurify retire scripts, styles en ligne, formulaires, iframes et gestionnaires d’événements ; seuls restent les liens https, ouverts dans un nouvel onglet, et les images https ou data.
- `RG_34_03` Le rendu vit dans une racine fantôme (shadow DOM) : les styles de la page et ceux du contenu ne se mélangent pas. Les tableaux de bord s’appuient sur un kit de classes fourni par le cockpit : `dash`, `kpis`, `kpi`, `card`, `grid2`, `board`, `col`, `item`, `tag`.
- `RG_34_04` Mermaid tourne en mode strict ; un diagramme invalide affiche l’erreur et sa source. Mermaid et Temml ne se chargent qu’au premier besoin.
- `RG_34_05` Un message rendu de plus de 500 px est replié à 440 px, avec « Tout afficher » et « Ouvrir dans la visionneuse ».
- `RG_34_06` La visionneuse ouvre un fichier du dépôt du projet, désigné par son chemin et sa branche, ou un message. Elle passe du rendu à la source, en plein écran ou vers l’explorateur. Elle est mémorisée par utilisateur, ne s’ouvre que pour le projet courant et prend tout l’écran sur téléphone.
- `RG_34_07` Le cockpit publie des cartes de revue prête, d’échec et de livrable. Une persona publie une carte de décision par un bloc `card` en JSON.
- `RG_34_08` Les actions de carte forment une liste fermée : `choose` (répondre) et `goto` (page du cockpit) pour les personas, plus `open-doc` et `merge` pour le cockpit. Quatre boutons au plus, une seule réponse par carte ; la carte affiche qui a agi et quand.
- `RG_34_09` Le prompt commun décrit ces formats aux personas ; les blocs ne comptent pas dans la limite de longueur des réponses.

## Notifications

Une notification remonte ce qui demande une action ou signale un incident, à son seul public. L’écran 09 de la spec des écrans en donne l’interface.

| Événement | Public | Niveau |
| --- | --- | --- |
| Plan à valider | Auteur de la demande | Information |
| Revue demandée, livrable terminé | Membres du projet | Information, succès |
| Revue validée par un membre, fusion à faire | Superviseur du projet | Information |
| Tâche de plan terminée sans fusion | Membres du projet | Succès |
| Fusion d’une branche | Membres du projet | Succès |
| Échec d’une tâche | Membres du projet ; pour une demande directe, la personne qui l’a faite | Incident |
| Budget du jour d’une persona à 80 %, puis 100 % | Admins et comptes des projets actifs dont la persona est dans l’équipe | Alerte, puis incident |
| Machine hors ligne, puis de retour | Admins | Incident, puis succès |
| Inscription ou demande d’inscription | Admins | Information |
| Release de runner publiée ou retirée | Les autres admins | Succès |
| Mise à jour d’un runner échouée, ou retour seul en arrière | Admins | Incident |
| Retour en arrière demandé depuis le cockpit | Admins | Alerte |
| Sujet assigné ou réassigné | Personne assignée | Information |
| Plan d’un sujet validé | Créateur du sujet, s’il n’en est pas l’assigné | Succès |

- `RG_35_01` Chaque événement du tableau crée une notification pour son seul public ; un compte ne reçoit jamais celle d’un projet qu’il ne voit pas.
- `RG_35_02` La lecture est propre à chaque compte. La cloche affiche le nombre de non lues ; le panneau montre les quarante plus récentes.
- `RG_35_03` Un clic marque la notification lue, bascule sur son projet et ouvre l’écran et l’onglet concernés.
- `RG_35_04` Une alerte éphémère accompagne l’arrivée d’une notification, sauf si le compte l’a coupée dans Mon compte.
- `RG_35_05` Une seule notification de budget par seuil, par persona et par jour. Une machine est signalée hors ligne après 3 battements manqués, soit 45 s ; une connexion ouverte mais muette aussi longtemps est fermée et signalée de même. Son retour n’est signalé que si son absence l’a été.
- `RG_35_06` Les notifications sont transmises en direct par le flux SSE et conservées 30 jours, 200 au plus par compte.

## Sujets, accueil et cadrage

Un sujet porte un besoin confié à une personne, du premier échange avec la cheffe de projet jusqu’à la livraison de son lot. Chaque session s’ouvre sur l’Accueil, qui liste les sujets en cours de la personne connectée. L’écran 19 de la spec des écrans en donne l’interface.

| État | Condition | Ce que l’Accueil propose à la personne assignée |
| --- | --- | --- |
| À cadrer | Fil de cadrage vide | Cadrer avec la cheffe de projet |
| En cadrage | Fil commencé, aucun plan validé | Répondre à la cheffe de projet, ou valider le plan proposé |
| En réalisation | Un plan validé ou un lot rattaché | Suivre l’avancement avec la cheffe de projet |
| Clos ou abandonné | Posé à la main | Rouvrir depuis le détail |

- `RG_36_01` Un sujet est un besoin confié à une personne dans un projet : titre, description, priorité (haute, normale ou basse), personne assignée et créateur. Il ne s’exécute pas : il se cadre avec la cheffe de projet, puis se réalise par les lots des plans validés.
- `RG_36_02` Tout membre d’un projet actif crée un sujet pour lui-même. Le superviseur du projet et les admins peuvent l’assigner à un membre du projet, qui reçoit une notification.
- `RG_36_03` Un sujet est visible de la personne assignée, de son créateur, du superviseur du projet et des admins ; jamais d’un compte qui ne voit pas le projet.
- `RG_36_04` L’Accueil est la page d’arrivée de tous les rôles après la connexion. Il liste par défaut les sujets ouverts assignés au compte, tous projets confondus, filtrables par projet, par état et par texte. Le superviseur filtre aussi par personne, parmi les membres des projets qu’il supervise ; l’admin parmi tous les comptes actifs.
- `RG_36_05` L’état se déduit des données : à cadrer tant que le fil de cadrage est vide, en cadrage dès qu’il a commencé, en réalisation dès qu’un plan est validé ou qu’un lot est rattaché. Seuls « clos » et « abandonné » se posent à la main.
- `RG_36_06` Un clic de la personne assignée ouvre le fil de cadrage du sujet : un fil privé avec la cheffe de projet du projet, distinct de son fil privé habituel. Au premier clic, le cockpit y pose la fiche du sujet et la cheffe de projet ouvre le cadrage. Sans cheffe de projet active dans le projet, le cadrage est refusé avec un message.
- `RG_36_07` La cheffe de projet cadre avant de découper : tant que le périmètre, le critère de fin ou une contrainte importante manquent, elle pose au plus trois questions, au besoin avec une carte de choix, et ne propose pas de plan. Une fois le besoin clair, elle propose un plan dont l’objectif est le titre du sujet.
- `RG_36_08` Le plan validé dans le fil d’un sujet forme un lot « Sujet · titre » rattaché au sujet ; ses tâches suivent le cycle habituel dans le kanban du projet. Plusieurs plans peuvent se succéder sur un même sujet. Le créateur, s’il n’est pas l’assigné, est notifié de la validation.
- `RG_36_09` Réassigner un sujet est réservé au superviseur du projet et aux admins. Le lot et ses tâches restent rattachés ; le fil de cadrage reste privé à l’ancien assigné, et le nouveau ouvre le sien.
- `RG_36_10` La personne assignée, le créateur, le superviseur ou un admin clôt un sujet. Avec des tâches ouvertes, une confirmation est demandée et les tâches restent dans le kanban. Un sujet sans plan validé peut être abandonné ; tout sujet fermé peut être rouvert. Chaque changement est inscrit à l’historique du sujet.
- `RG_36_11` L’Accueil place en tête ce qui attend la personne (sujet à cadrer, plan à valider, question de la cheffe de projet restée sans réponse), puis trie par état, priorité et activité la plus récente.

## Sécurité et garde-fous

Les runners exécutent du code sur de vraies machines. La fiche fixe les droits, chaque CLI les applique, le runner vérifie après coup, et toute action irréversible passe par toi.

| Accès | Claude Code | Codex | Antigravity | Mistral Vibe |
| --- | --- | --- | --- | --- |
| `read-only` | `--disallowedTools "Edit,Write,NotebookEdit"` et `--permission-mode dontAsk` | `--sandbox read-only` | `--sandbox`, règles `permissions.allow` en lecture seule | `--enabled-tools` read\_file, todo : pas de recherche, qui passe par bash |
| `docs-only` | `--permission-mode acceptEdits`, puis contrôle des chemins | `--sandbox workspace-write`, puis contrôle des chemins | `--sandbox`, puis contrôle des chemins | read\_file, write\_file, edit, todo, puis contrôle des chemins |
| `write` | `--permission-mode acceptEdits` et `--allowedTools` pour les commandes de build et de test | `--sandbox workspace-write` | `--sandbox` et `permissions.allow` pour les commandes utiles | read\_file, write\_file, edit, bash, todo, dans le worktree (`--trust`) |

- `RG_27_01` **Contrôle après exécution** : le runner compare le `git diff` au périmètre `paths` de la fiche. Un fichier hors périmètre annule le résultat et signale la tâche.
- `RG_27_02` **Worktrees** : chaque persona qui écrit a son worktree et sa branche (`persona/lea/<tâche>`). La fusion passe par la revue de Rémi, puis par toi.
- `RG_27_03` **Modes sans garde-fou** : `--dangerously-skip-permissions` et `danger-full-access` sont interdits, sauf sur une machine ou un conteneur jetable.
- `RG_27_04` **Commandes du cockpit** : le runner n’accepte que des commandes typées et ne travaille que dans les dépôts déclarés dans sa configuration locale. Le cockpit ne peut pas lui faire exécuter un shell arbitraire.
- `RG_27_05` **Mises à jour** : elles sont vérifiées par signature. La clé privée reste hors du cockpit, dans la CI ou hors ligne.
- `RG_27_06` **Secrets** : les connexions aux abonnements, les clés API et les jetons Git restent sur la machine du runner. Le runner masque les motifs de secrets dans les journaux avant envoi.
- `RG_27_07` **Budgets** : des plafonds par persona et par tâche. Le runner coupe l’exécution en cas de dépassement.
- `RG_27_08` **Portes humaines** : validation du plan, fusion, push vers un dépôt partagé, déploiement, et toute commande hors de la liste autorisée.
- `RG_27_09` **Révocation** : supprimer un runner dans le cockpit coupe sa connexion et invalide sa clé.

## Feuille de route

Le MVP complet, lots 0 à 5 avec les lots 0b et 0c, représente environ 13,5 jours de travail assisté, et chaque lot livre quelque chose d’utilisable. Les efforts sont des estimations à confirmer au premier lot. Le coût désigne la consommation des abonnements pendant le développement et l’usage.

| Lot | Contenu | Effort estimé | Coût | Valeur obtenue |
| --- | --- | --- | --- | --- |
| 0 · Socle cockpit | Serveur Fastify, fiches YAML validées, SQLite, SSE, chat `@Nom` en local | 1 j | Faible | Tu parles déjà à chaque persona |
| 0b · Comptes et configuration | Mot de passe et rôles, SSO Google et GitHub, page Personas avec proposition de prénom, machines par UUID et rattachement | 2,5 j | Faible | Plusieurs utilisateurs, et une équipe configurable sans toucher au YAML |
| 0c · Projets et conversation | Projets et rôle Superviseur, dépôt git par projet, worktrees, explorateur, rendu enrichi, visionneuse, cartes, notifications, accueil et sujets à cadrer | 3 j | Faible | Chaque livrable versionné dans son projet, et des décisions prises dans le fil |
| 1 · Runner v0 | Enrôlement, WebSocket, adaptateur Claude, sessions, mesure des tokens et du temps machine. Linux x86\_64 seulement | 2 j | Moyen | Des personas sur une machine distante, avec une conso tracée |
| 2 · Multi-CLI | Adaptateurs Codex, Antigravity et Mistral Vibe, normalisation de l’effort, tests de contrat | 1 j | Faible | Modèle et effort au choix pour chaque persona |
| 3 · Orchestration | Plan de Camille, validation, dispatcher multi-runners, rapports, relais, worktrees, revue croisée | 1,5 j | Moyen, car Camille consomme à chaque tour | Une équipe autonome sous ton contrôle |
| 4 · Distribution | CI sur 6 cibles, manifeste signé, mise à jour avec drain, probation et retour arrière, page Runners | 1,5 j | Faible | Un parc maintenu sans intervention |
| 5 · Mesure fine | Temps humain, tableaux et indicateurs, budgets et alertes | 1 j | Faible | Un pilotage par la donnée, avec le levier mesuré |
| 6 · Options | Adaptateur Ollama/API, mise à jour des CLI à distance, mode automatique | 1 à 2 j | Variable | Un coût réduit pour les personas qui ne codent pas |
| D · Serveur embarqué | Application de bureau avec Node embarqué, écoute HTTPS sur le réseau local, certificat épinglé, découverte mDNS, pare-feu, interface hors ligne. Fait, vérifié sous Linux | 1,5 j | Faible | Un cockpit sans serveur à héberger : le poste du DP suffit |
| D2 · Mise à jour de l’application | Publications GitHub (option A retenue), paquets signés, canaux stable et canary, installation quand on quitte l’application, copie de la base, instance unique. Fait et vérifié sous Linux ; runners mis à jour avec le lot 4 | 2 j | Signature Apple 99 $/an et certificat Windows | Une application et un parc à jour sans réinstallation |
| D3 · Barre d’état | Icône d’état dans la barre du système, menu des runners de l’utilisateur et des runners sur ses tâches, ouverture de la tâche ou du runner, fermer la fenêtre la cache. Fait et vérifié sous Linux | 0,5 j | Faible | Voir d’un coup d’œil si ses tâches tournent et si un runner est tombé, sans ouvrir le cockpit |

État au 21 décembre 2026 : les lots 0 à 5 sont livrés, par les lots S1 à S5 et W1 à W9 du serveur, puis par le journal d’audit, les indicateurs, le second facteur et le SSO. Restent la première publication signée des runners et de l’application, la validation en direct des contrats de Codex et d’Antigravity, et le lot 6.

## Risques et questions ouvertes

Le risque principal est l’évolution rapide des CLI : Google a remplacé Gemini CLI par Antigravity CLI en 2026. Le harness s’en protège en isolant chaque adaptateur derrière des tests de contrat.

| Risque | Parade |
| --- | --- |
| Un CLI change de format ou de drapeaux | Adaptateurs isolés, tests de contrat par version, alerte de version dès le `hello` |
| Quotas d’abonnement atteints quand plusieurs agents tournent | Slots plafonnés, effort choisi par tâche, suivi par persona, file d’attente |
| Sessions longues qui dérivent ou gonflent | Compaction native des CLI, puis nouvelle session avec fiche de passation |
| Conflits Git entre personas | Worktrees, périmètres `paths`, fusion après revue |
| Orchestration coûteuse, car Camille relit tout | Rapports courts et structurés, Camille en effort `high` plutôt que `max` |
| Une mise à jour casse une partie d’un parc hétérogène | Canari, probation de 2 minutes, `runner.prev`, épinglage |
| Un cockpit compromis prend la main sur les runners | Commandes typées, dépôts autorisés en local, signatures vérifiées par les runners |
| Mesure du temps humain approximative | Présentée comme une estimation, avec une saisie manuelle possible |

**Questions ouvertes**

- [ ] Le runner fait-il office de harness, avec un seul binaire par machine comme proposé ici ? L’autre option, piloter un harness Node séparé sur chaque machine, ajoute un runtime et une pièce à maintenir.
- [ ] Les noms des personas te conviennent-ils ?
- [ ] Par quelles cibles commencer ? La proposition est Linux x86\_64 et aarch64, puis macOS et Windows.
- [x] Pour les mises à jour, faut-il garder le canari suivi de 24 h par défaut, ou valider chaque release à la main ? À la main : un admin promeut chaque version en stable (RG\_23\_03).
- [ ] Où le cockpit tourne-t-il : sur un serveur hébergé (VPN, ou domaine public avec TLS), ou embarqué dans l’application de bureau pour un parc sur un même réseau local ?
- [x] Faut-il signer les binaires et l’application de bureau sous macOS et Windows (notarisation, Authenticode) ? La mise à jour automatique de l’application l’exige sous macOS.
- [ ] Les conditions d’usage de chaque abonnement couvrent-elles un usage automatisé ? C’est à vérifier fournisseur par fournisseur.
- [ ] Quels plafonds de budget fixer pour chaque persona ?
- [x] Mise à jour de l’application de bureau (RG\_37\_10) : publications GitHub (option A), distribution par le cockpit (B) ou simple notification (C) ? Quand installer : à la fermeture, ou au bout de quelques jours même si l’application reste ouverte ?

## Sources

Les drapeaux et formats cités ont été relevés dans la documentation le 17 décembre 2026.

- [Claude Code, CLI reference](https://code.claude.com/docs/en/cli-reference)
- [Claude Code, Run Claude Code programmatically](https://code.claude.com/docs/en/headless)
- [Claude Code, Agent teams](https://code.claude.com/docs/en/agent-teams)
- [Codex, Non-interactive mode](https://developers.openai.com/codex/noninteractive)
- [Codex, Developer commands](https://learn.chatgpt.com/docs/developer-commands?surface=cli)
- [Codex, Sample configuration](https://developers.openai.com/codex/config-sample)
- [Codex, format JSON de codex exec (PR 4525)](https://github.com/openai/codex/pull/4525)
- [OpenAI Agents SDK, TokenUsage de Codex](https://openai.github.io/openai-agents-python/beta/v1/ref/codex/usage/)
- [Antigravity CLI, Headless mode](https://antigravity.google/docs/cli/headless)
- [Google for Developers, Transitioning Gemini CLI to Antigravity CLI](https://developers.googleblog.com/an-important-update-transitioning-gemini-cli-to-antigravity-cli/)
- [The New Stack, Gemini CLI vs. Antigravity](https://thenewstack.io/gemini-cli-antigravity-replacement/)
- [Mistral Vibe, Quickstart et mode programmatique](https://docs.mistral.ai/mistral-vibe/terminal/quickstart)
- [Mistral Vibe, dépôt GitHub](https://github.com/mistralai/mistral-vibe)
- [Mistral Vibe, mode programmatique (programmatic-mode.md)](https://github.com/mistralai/mistral-vibe/blob/main/docs/programmatic-mode.md)
- [Codex, événements de codex exec --json (exec\_events.rs)](https://github.com/openai/codex/blob/main/codex-rs/exec/src/exec_events.rs)
- [Tauri 2, plugin de mise à jour (updater)](https://v2.tauri.app/plugin/updater/)

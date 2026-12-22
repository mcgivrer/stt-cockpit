# Architecture

## Réseau de runners

Le cockpit orchestre des agents répartis sur plusieurs machines. Le serveur ne lance jamais d'agent : il file les demandes, choisit une machine et suit l'exécution. Chaque runner n'annonce que les harnesses qui répondent à `--version`.

**Enrôlement** : un admin crée un jeton `sttj_…` à usage unique. Le runner le présente à sa première connexion et reçoit un jeton `sttm_…` persistant, stocké haché côté serveur. Les connexions suivantes utilisent ce jeton ; l'admin peut révoquer la machine.

**Répartition** (`server/src/runs.ts`) : machine en ligne, harness `ok`, créneau libre, règles de réservation et de placement (étiquettes, machine imposée) ; à égalité, la moins chargée. Sans machine éligible, la demande reste en file et repart dès qu'un runner se connecte. Si un runner tombe en cours de run, la demande est remise en file.

**Affinité de session** : une session de CLI vit sur le disque de la machine qui l'a créée. Le serveur note cette machine avec la session (`persona_sessions.machine_uuid`). Le tour suivant y retourne ; si elle est occupée, il attend qu'elle se libère. Si elle a disparu ou n'est plus éligible, le tour part sur une autre machine avec une nouvelle session : le CLI perd le contexte, mais le fil du cockpit garde l'historique.

**Modèles par machine (limite connue)** : les modèles accessibles dépendent du compte de chaque machine (abonnement, catalogue du fournisseur). Le répartiteur ne le sait pas encore : une demande peut partir sur une machine dont le compte ne couvre pas le modèle de la persona, et échouer (« requires a plan upgrade »). Lot prévu : le runner annonce les modèles accessibles (lus dans l'export de Vibe), le serveur en tient compte et repasse la demande à une autre machine en cas de refus.

**Sessions** : une session de CLI par fil, conservée par (persona, compte, fil, version de la fiche, fournisseur). Une nouvelle version de la fiche ouvre une nouvelle session, car le prompt système n'est lu qu'au premier tour.

**Réseau local et serveur embarqué (lot D)** : le serveur peut ouvrir une seconde écoute, en HTTPS, pour le réseau local (`STT_LAN_PORT`). L'application de bureau l'embarque (Node en sidecar), crée son certificat, l'annonce en mDNS (`_stt-cockpit._tcp`) et demande l'ouverture du pare-feu. Le code d'enrôlement `stt1.<jeton>.<empreinte>` transmet l'empreinte du certificat : le runner l'épingle et ne se connecte qu'à ce serveur ; avec `--discover`, il le retrouve sur le réseau. Voir `docs/desktop.md`.

## Projets et sujets

Un projet (RG_33) réunit un dépôt, un superviseur, des membres et une équipe de personas ; le serveur filtre chaque requête et chaque événement selon qui voit le projet. Ses fils sont privés (un compte et une persona), commun (fil de réunion) ou de cadrage (sujet). Un sujet (RG_36) est un besoin confié à un membre ; son état se déduit des données (à cadrer, en cadrage, en réalisation) sauf « clos » et « abandonné ». Avancement des lots : `docs/lots-serveur.md`.

## Dépôts, worktrees et fusion (lot S3)

Le runner tient un clone nu de chaque projet (`~/.stt-cockpit/runners/<nom du runner>/<projet>/repo.git`) et un worktree par tâche ou par fil (`…/wt/<clé>`) ; les exécutions hors projet travaillent dans `…/<nom du runner>/_hors-projet`. Toute exécution dans un fil de projet travaille dans un worktree ; une machine sans git ne reçoit donc pas ces exécutions.

- **Mode `branch`** : tâche de plan d'une persona qui écrit. Branche `persona/<persona>/<tâche>-<titre>` créée depuis la branche principale (RG_33_05). Après l'exécution, le runner annule ce qui sort du périmètre `paths` de la persona, commite (auteur : la persona, co-auteur : le compte qui a lancé la tâche, RG_33_06) et pousse.
- **Mode `read`** : copie détachée, sans commit. Une revue lit la branche de la tâche relue ; les autres exécutions (fils privés, cadrage, réunion, persona en lecture seule) lisent la branche principale, dans un worktree propre au fil.
- **Nouveau projet** (v4) : `repo.init` part vers la machine la moins chargée qui a git. Le runner vérifie que le dépôt distant n'a aucune référence, commite les fichiers reçus (gabarits de `pack/templates/projet`) et pousse la branche principale, sans forcer (RG_33_16).
- **Fusion** : `merge.request` part vers la machine du worktree (ou une autre qui a git). Le runner fusionne sans avance rapide dans un worktree détaché, lance `.stt/check` (script du dépôt, s'il existe), puis pousse la branche principale. Conflit ou vérification en échec : rien n'est poussé, et le serveur crée une tâche de résolution pour la persona auteur, sur la même branche, la branche principale déjà fusionnée dans le worktree (RG_33_08). Après la fusion, `worktree.remove` nettoie le worktree de la tâche et ceux de ses revues.
- **Revue** (RG_33_07, RG_33_12) : la tâche relue reste « en revue » avec une demande de fusion ouverte. Le verdict du relecteur l'approuve ; un membre valide alors la revue, et le superviseur ou un admin fusionne (directement si c'est lui qui valide). Une tâche sans relecteur qui a commité est fusionnée d'office.
- **Explorateur** (RG_33_09) : le serveur garde un clone miroir de chaque dépôt (`<données>/repos/<projet>.git`), mis à jour au plus toutes les 30 s et après chaque fusion. Il sert l'arbre, les fichiers et le diff des branches de tâches. Les identifiants du dépôt sont ceux du compte qui fait tourner le serveur, et ceux de chaque machine pour les runners.
- **Commandes** : uniquement des commandes git typées, jamais de shell venu du cockpit (RG_22_07). Seule exception, `.stt/check`, qui vient du dépôt lui-même, comme une CI.

## Sortie structurée (lot S2b)

Le serveur passe un schéma de sortie aux exécutions qui en attendent une : `{reply, plan}` pour la cheffe de projet dans un fil de projet, le rapport de fin de tâche pour une tâche. Claude Code (`--json-schema`) et Codex (`--output-schema`, mode strict) le suivent nativement ; pour Vibe et Antigravity, le serveur lit le dernier bloc ```json de la réponse. L'objet est toujours revalidé par les schémas du pack. Le fil n'affiche pas l'objet brut : la réponse de la cheffe de projet, ou le résumé du rapport.

## Protocole v4 (WebSocket `/ws/runner`, JSON)

| Sens | Messages |
|---|---|
| runner → serveur | `hello` (avec la version de `git` ; depuis v3 la cible `target`, la version gardée `prev_version`, `updates` et le dossier du runner `workdir`), `heartbeat`, `run.event`, `run.ended` (avec `structured` et `git`), `merge.result`, `update.status` (v3 : `draining`, `downloading`, `installing`, `probation`, `done`, `failed`, `rolled_back`), `repo.init.result` (v4 : `initialized`, `not_empty`, `error`) |
| serveur → runner | `welcome`, `reject`, `run.start` (avec `output_schema` et `workspace`), `run.cancel`, `merge.request`, `worktree.remove`, `update.offer` et `update.rollback` (v3, avec le drain et son délai), `repo.init` (v4 : premier commit d'un nouveau projet, fichiers fournis) |

Authentification : en-tête `Authorization: Bearer <jeton>` à l'ouverture. En `wss://` vers un serveur au certificat auto-signé, le runner n'accepte que l'empreinte enregistrée (`server_fingerprint`). Premier message : `hello` (10 s maximum). Le serveur accepte les protocoles 2 à 4 (RG_22_06) : un runner v2 travaille, mais ne se met pas à jour seul ; un runner v3 se met à jour, mais n'initialise pas de dépôt. Un runner d'une autre version est rejeté, avec la consigne de mettre à jour le runner ou le serveur.

Mise à jour des runners (lot S5) : manifeste signé ed25519, drain, bascule avec `runner.prev`, relance, période probatoire et retour arrière ; voir [runner-releases.md](runner-releases.md).

## Clients

REST sous `/api/v1` et WebSocket `/ws/client?token=…` (événements `message.created`, `run.updated`, `run.event`, `machine.updated`, `persona.updated`, `project.updated`, `project.deleted`, `sujet.updated`, `plan.updated`, `task.updated`). L'application Tauri et le navigateur utilisent la même API. L'application ouvre l'interface servie par le serveur (distant, ou embarqué sur 127.0.0.1) ; ses propres commandes (serveur embarqué, pare-feu) ne sont accessibles qu'à sa page d'accueil locale.

## Harnesses

| Fournisseur | Commande headless | Prompt de persona | Effort |
|---|---|---|---|
| claude | `claude -p --output-format stream-json` | `--append-system-prompt-file` | `--effort` |
| codex | `codex exec --json` | préambule du premier tour | `model_reasoning_effort` |
| agy | `agy -p … --output-format stream-json` | préambule du premier tour | `--effort` |
| vibe | `vibe --prompt … --output streaming` | `--system-prompt-file` | `--thinking` (nouvelle session) |

Le banc `stt-runner contract` vérifie ces commandes sur les CLI installés (voir `docs/tests-de-contrat.md`). Le runner garde, sur disque, le cumul d'usage de chaque session, pour les CLI qui rapportent un total à la reprise.

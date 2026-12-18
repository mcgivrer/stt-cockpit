# Architecture

## Réseau de runners

Le cockpit orchestre des agents répartis sur plusieurs machines. Le serveur ne lance jamais d'agent : il file les demandes, choisit une machine et suit l'exécution. Chaque runner n'annonce que les harnesses qui répondent à `--version`.

**Enrôlement** : un admin crée un jeton `sttj_…` à usage unique. Le runner le présente à sa première connexion et reçoit un jeton `sttm_…` persistant, stocké haché côté serveur. Les connexions suivantes utilisent ce jeton ; l'admin peut révoquer la machine.

**Répartition** (`server/src/runs.ts`) : machine en ligne, harness `ok`, créneau libre, règles de réservation et de placement (étiquettes, machine imposée) ; à égalité, la moins chargée. Sans machine éligible, la demande reste en file et repart dès qu'un runner se connecte. Si un runner tombe en cours de run, la demande est remise en file.

**Affinité de session** : une session de CLI vit sur le disque de la machine qui l'a créée. Le serveur note cette machine avec la session (`persona_sessions.machine_uuid`). Le tour suivant y retourne ; si elle est occupée, il attend qu'elle se libère. Si elle a disparu ou n'est plus éligible, le tour part sur une autre machine avec une nouvelle session : le CLI perd le contexte, mais le fil du cockpit garde l'historique.

**Modèles par machine (limite connue)** : les modèles accessibles dépendent du compte de chaque machine (abonnement, catalogue du fournisseur). Le répartiteur ne le sait pas encore : une demande peut partir sur une machine dont le compte ne couvre pas le modèle de la persona, et échouer (« requires a plan upgrade »). Lot prévu : le runner annonce les modèles accessibles (lus dans l'export de Vibe), le serveur en tient compte et repasse la demande à une autre machine en cas de refus.

**Sessions** : une session de CLI par fil, conservée par (persona, compte, fil, version de la fiche, fournisseur). Une nouvelle version de la fiche ouvre une nouvelle session, car le prompt système n'est lu qu'au premier tour.

## Projets et sujets

Un projet (RG_33) réunit un dépôt, un superviseur, des membres et une équipe de personas ; le serveur filtre chaque requête et chaque événement selon qui voit le projet. Ses fils sont privés (un compte et une persona), commun (fil de réunion) ou de cadrage (sujet). Un sujet (RG_36) est un besoin confié à un membre ; son état se déduit des données (à cadrer, en cadrage, en réalisation) sauf « clos » et « abandonné ». Avancement des lots : `docs/lots-serveur.md`.

## Protocole v1 (WebSocket `/ws/runner`, JSON)

| Sens | Messages |
|---|---|
| runner → serveur | `hello`, `heartbeat`, `run.event`, `run.ended` |
| serveur → runner | `welcome`, `reject`, `run.start`, `run.cancel` |

Authentification : en-tête `Authorization: Bearer <jeton>` à l'ouverture. Premier message : `hello` (10 s maximum). Un runner d'une autre version de protocole est rejeté.

## Clients

REST sous `/api/v1` et WebSocket `/ws/client?token=…` (événements `message.created`, `run.updated`, `run.event`, `machine.updated`, `persona.updated`). L'application Tauri et le navigateur utilisent la même API.

## Harnesses

| Fournisseur | Commande headless | Prompt de persona | Effort |
|---|---|---|---|
| claude | `claude -p --output-format stream-json` | `--append-system-prompt-file` | `--effort` |
| codex | `codex exec --json` | préambule du premier tour | `model_reasoning_effort` |
| agy | `agy -p … --output-format stream-json` | préambule du premier tour | `--effort` |
| vibe | `vibe --prompt … --output streaming` | `--system-prompt-file` | `--thinking` (nouvelle session) |

Le banc `stt-runner contract` vérifie ces commandes sur les CLI installés (voir `docs/tests-de-contrat.md`). Le runner garde, sur disque, le cumul d'usage de chaque session, pour les CLI qui rapportent un total à la reprise.

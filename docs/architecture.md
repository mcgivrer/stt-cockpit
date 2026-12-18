# Architecture

## Réseau de runners

Le cockpit orchestre des agents répartis sur plusieurs machines. Le serveur ne lance jamais d'agent : il file les demandes, choisit une machine et suit l'exécution. Chaque runner n'annonce que les harnesses qui répondent à `--version`.

**Enrôlement** : un admin crée un jeton `sttj_…` à usage unique. Le runner le présente à sa première connexion et reçoit un jeton `sttm_…` persistant, stocké haché côté serveur. Les connexions suivantes utilisent ce jeton ; l'admin peut révoquer la machine.

**Répartition** (`server/src/runs.ts`) : machine en ligne, harness `ok`, créneau libre, règles de réservation et de placement (étiquettes, machine imposée) ; à égalité, la moins chargée. Sans machine éligible, la demande reste en file et repart dès qu'un runner se connecte. Si un runner tombe en cours de run, la demande est remise en file.

**Sessions** : une session fournisseur est conservée par (persona, utilisateur, version de la fiche, fournisseur). Une nouvelle version de la fiche ouvre une nouvelle session, car le prompt système n'est lu qu'au premier tour.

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
| vibe | `vibe --prompt … --output streaming` | préambule du premier tour | plafond `--max-turns` / `--max-price` |

Le format du flux de Mistral Vibe (identifiant de session, usage) reste à fixer par des tests de contrat contre le vrai CLI ; l'analyseur actuel est volontairement tolérant.

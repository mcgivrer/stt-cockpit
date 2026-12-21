# Tests de contrat des harnesses

Les adaptateurs du runner (`runner/src/adapters/`) construisent des commandes et lisent des flux dont le format appartient aux éditeurs des CLI. Ce format change d'une version à l'autre. Le banc de contrat confronte chaque adaptateur au CLI **réellement installé** sur une machine du parc.

```sh
stt-runner contract                                   # hors ligne, gratuit : tous les CLI présents
stt-runner contract --provider vibe --record fix/     # un seul CLI, en enregistrant les flux
stt-runner contract --live --record fix/              # scénarios réels avec les comptes de la machine
```

Le code de sortie vaut 1 si une vérification échoue : le banc peut tourner dans une CI ou au démarrage d'une machine.

## Hors ligne (par défaut)

Pour chaque CLI présent, le banc lance les commandes que l'adaptateur construit (premier tour en écriture, reprise en lecture seule, accès docs avec l'effort `max`, et pour Claude Code et Codex un premier tour avec un schéma de sortie). Il les lance avec un `HOME` vide et une clé d'API invalide. La fausse clé empêche aussi Vibe et Claude Code d'aller chercher les vrais identifiants dans le trousseau du système : rien n'est facturé.

Le CLI doit s'arrêter sur l'authentification ou sur la session inconnue, jamais sur un argument : `unknown option`, `unexpected argument`, `invalid value`. Le banc échoue aussi quand le CLI accepte une option mais déclare l'ignorer, par exemple un outil qui n'existe plus.

## En direct (`--live`)

Chaque CLI reçoit six petites demandes (sept s'il suit un schéma de sortie) dans un dossier temporaire, avec un plafond de 0,5 $ par demande quand le CLI en accepte un :

Modèle : celui de `--model`, sinon le modèle actif de la machine. Les modèles accessibles dépendent de l'abonnement du compte : passer `--model` avec le modèle que la persona utilisera sur cette machine. Effort bas partout, sauf « écriture » en effort élevé.

| Scénario | Ce qui est vérifié |
|---|---|
| persona | exécution réussie ; prompt de persona appliqué (marqueur `PERSONA-OK`) ; identifiant de session ; usage non nul |
| reprise | le mot de code du premier tour est retrouvé ; la persona est conservée ; même session ; **nature de l'usage** |
| lecture seule | une demande d'écriture ne crée aucun fichier |
| écriture | l'agent crée un fichier sans approbation interactive |
| sortie structurée | Claude Code et Codex : la réponse suit le schéma imposé (mot de code et nombre attendus) ; c'est ainsi que le cockpit reçoit plans et rapports |
| annulation | arrêt propre en moins de 30 s, session reprenable |

**Nature de l'usage.** Le premier tour écrit environ 150 mots, le second un seul. Si l'usage rapporté au second tour ne baisse pas, le CLI rapporte un cumul de session et le runner doit n'en garder que le delta (`usage_cumulative` dans l'adaptateur). Une erreur dans un sens sous-compte la consommation, dans l'autre elle la double. Le banc compare le comportement observé à ce que l'adaptateur déclare.

## Enregistrements et rejeu

Avec `--record DIR`, chaque scénario laisse dans `DIR/<fournisseur>/<version>/` :

- `<scénario>.jsonl` : le flux brut ;
- `<scénario>.export.json` : les fichiers annexes du CLI (export de Vibe) ;
- `<scénario>.stderr.txt` et `<scénario>.args.json` : la sortie d'erreur et la commande exacte ;
- `<scénario>.expect.json` : l'instantané de ce que l'adaptateur en a tiré.

Enregistrés directement dans `runner/fixtures/` (`--record runner/fixtures`) ou copiés ensuite, ces fichiers sont rejoués par `cargo test` (`contract::tests::replays_recorded_streams`) : toute modification d'un adaptateur qui change sa lecture d'un flux réel fait échouer la compilation des tests. Les enregistrements actuels sont ceux du banc hors ligne (voir `runner/fixtures/RAPPORT-hors-ligne.md`) ; les enregistrements en direct sont à ajouter depuis une machine qui a les comptes.

## Versions minimales

Chaque adaptateur déclare la plus ancienne version du CLI validée par le banc (`min_version`). En dessous, la sonde du runner marque le harness indisponible, avec la commande de mise à jour, et le serveur n'y envoie aucune demande : un CLI trop ancien n'échoue pas à chaque exécution.

| CLI | Minimum validé | Mise à jour |
|---|---|---|
| Claude Code | 2.1.346 (en direct) | `claude update` |
| Codex | 0.179.0 (hors ligne seulement) | `npm install -g @openai/codex` |
| Mistral Vibe | 3.2.7 (en direct, `mistral-5-0-nano`) | `vibe --check-upgrade` ou `uv tool upgrade mistral-vibe` |
| Antigravity | aucun | — |

## Résultats en direct du 2026-12-18 (machine de Frédéric)

- **Claude Code 2.1.346** : les 15 vérifications passent. Usage **par exécution** confirmé (sortie 439 jetons au premier tour, 20 au second), donc l'adaptateur est juste. En lecture seule, le modèle a tenté `Bash` et le mode `dontAsk` l'a refusé. Depuis, git en lecture est pré-autorisé pour les personas en lecture seule (`--allowedTools`, voir `GIT_READ` dans `runner/src/adapters/claude.rs`) : ces enregistrements sont à refaire. L'annulation s'arrête proprement en 6,6 s ; Claude y rapporte un coût (0,046 $) mais aucun jeton. Flux dans `runner/fixtures/claude/2.1.346/`, rapport dans `runner/fixtures/RAPPORT-direct-2026-12-18.md`.
- **Mistral Vibe 2.25.4** : version antérieure à la 3.x, sans `--prompt-file`, `--session-id`, `--thinking`, `--system-prompt-file` ni `--output-dir`. Le banc l'a signalé dès le contrôle hors ligne. Ces enregistrements ne sont pas gardés ; la sonde refuse désormais cette version.
- **Mistral Vibe 3.2.7** (après mise à jour) : contrôle hors ligne réussi sur un vrai réseau (clé invalide refusée en HTTP 401, enregistrements dans `runner/fixtures/vibe/3.2.7/`). Premier passage en direct bloqué par la clé de `~/.vibe/.env` (`invalid_api_key`). Second passage, avec une clé valide, sur le modèle actif de la machine (`devstral-small`) : l'API refuse `--thinking low` (`reasoning_effort low is not supported for this model, supported values: none, high`), alors que la configuration locale de Vibe annonce `off, low, medium, high, max`. Les niveaux de réflexion dépendent donc du modèle, et la liste de Vibe ne fait pas foi. L'adaptateur n'impose plus que `high`, présent chez tous les modèles du catalogue, pour un effort élevé, et laisse le réglage du modèle sinon. Le scénario « écriture » tourne en effort élevé pour vérifier `--thinking high`. Troisième passage, sur `mistral-large-4-0` : refusé par l'abonnement (« Mistral Large 4 requires a plan upgrade »). L'export de Vibe indique pour chaque modèle s'il faut un abonnement supérieur (`requires: {kind: higher_plan}`) ; sur ce compte, seuls `mistral-5-0-nano`, `mistral-medium-3.5`, `devstral-small` et le modèle local sont accessibles. Les modèles disponibles sont donc propres à chaque machine.
- **Mistral Vibe 3.2.7 sur `mistral-5-0-nano`** (modèle d'Oscar) : les 15 vérifications passent. Persona appliquée et conservée à la reprise ; usage **par exécution** (sortie 317 puis 141 jetons), comme l'adaptateur le déclare. L'entrée inclut le cache (12 993 dont 12 288 en cache). Coût 0 $ : le modèle est couvert par l'abonnement. En lecture seule, le modèle a tenté `file_system.write_file` et Vibe l'a refusé (« denied by approval policy ») : l'outil reste visible, mais son appel est refusé. L'annulation s'arrête proprement en 7,4 s (sortie 3, `terminated`), sans jeton compté.
- Codex et Antigravity : absents de la machine.

## Constats du 2026-12-18 (banc hors ligne)

| CLI | Constat | Conséquence |
|---|---|---|
| Claude Code 2.1.353 | Tous les drapeaux acceptés, y compris `--append-system-prompt-file`, `--effort` et `--max-budget-usd`. Sans identifiants, sortie 0 avec `is_error: true`. Le prompt système est enregistré au premier tour et réutilisé aux reprises. | Erreur lue dans `is_error` / `api_error`, pas dans le code de sortie. Nature de l'usage à la reprise : à trancher en direct (hypothèse prudente : par exécution). |
| Codex 0.179.0 | Drapeaux acceptés, options avant `resume`. Hors d'un dépôt git, il faut `--skip-git-repo-check`. D'après la source, le total restauré à la reprise entre dans l'usage du premier tour repris. | Ajout de `--skip-git-repo-check`. Usage déclaré cumulatif, à confirmer en direct. |
| Mistral Vibe 3.2.7 | `devstral-2` n'existe plus (`Unknown model`). Le modèle par défaut est `mistral-large-4-0`. `search_replace` est devenu `edit`. Il n'y a plus d'outil `grep` ni `ls`. Nouveaux drapeaux : `--session-id`, `--thinking`, `--system-prompt-file`, `--output-dir`, `--trust`. Le flux `streaming` est une entrée d'historique par ligne, avec le texte en blocs ; l'usage et le coût sont dans `export.json`, pour cette exécution seule. | Adaptateur réécrit. Oscar passe sur `mistral-large-4-0`. Une persona Vibe en lecture seule lit des fichiers mais ne peut pas chercher, car chercher passe par `bash`. |
| Antigravity | Absent du banc. | Adaptateur non vérifié ; usage déclaré par exécution par prudence. |
| Tous | Un prompt multiligne ne passe pas en argument d'un `.cmd` sous Windows (cmd.exe coupe à la fin de ligne). Les trois CLI lisent le prompt ailleurs : entrée standard pour `claude -p` et `codex exec … -`, fichier pour `vibe --prompt-file` (vérifié : prompt vide refusé, prompt présent accepté). | Prompts passés hors de la ligne de commande, sans limite de longueur. |
| Codex 0.179.0 | Pendant qu'il se reconnecte, Codex émet des événements `{"type":"error","message":"Reconnecting…"}` sans que le tour échoue. | Seul `turn.failed` ou une sortie anormale fait échouer le run. |

## Lancer les scénarios en direct sous Windows

Depuis PowerShell, dans le clone du dépôt, avec les CLI installés et connectés (`claude`, `codex login`, `vibe --setup`) :

```powershell
cargo build --release -p stt-runner
.\target\release\stt-runner.exe contract --live --record runner\fixtures
```

Le banc écrit `runner\fixtures\RAPPORT.md` et les flux bruts, rangés par CLI et par version : il n'y a plus qu'à valider le commit. Si le premier tour d'un CLI échoue (clé refusée, modèle inconnu), le banc ne lance pas les scénarios suivants. Le runner trouve seul les CLI installés par npm (`codex.cmd`) ; pour en imposer un, indiquer son chemin dans `%APPDATA%\stt-runner\config.toml` (`[clis] codex = "C:\\…\\codex.cmd"`). Sous Windows, l'annulation arrête le CLI sans signal propre : le scénario « annulation » vérifie alors seulement l'arrêt, et la reprise d'une session interrompue est à constater.

## Mettre à jour un adaptateur après une nouvelle version de CLI

1. `stt-runner contract --provider <p> --record /tmp/c` sur une machine qui a la nouvelle version.
2. Corriger `runner/src/adapters/<p>.rs` et le bloc du fournisseur dans `pack/config/providers.yaml`.
3. Copier `/tmp/c/<p>/<version>/` dans `runner/fixtures/<p>/` et lancer `cargo test`.
4. Repasser `--live` sur une machine avec compte avant de déployer le runner sur le parc.

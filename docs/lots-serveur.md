# Extension du serveur : lots

Décision du 2026-12-19 : étendre d'abord le serveur aux objets du prototype (projets, sujets, plans, tâches, git, notifications), puis brancher l'interface écran par écran. La spec (tab « Harness multi-personas ») fait foi pour les règles ; ce fichier dit où en est leur mise en œuvre. Vue d'ensemble illustrée, avec captures et liens vers la spec : [avancement.md](avancement.md).

| Lot | Contenu | Règles | État |
|---|---|---|---|
| S1 | Projets, équipe de personas, membres ; sujets, fil de cadrage avec la cheffe de projet ; fils rattachés à un projet ; fil de réunion | RG_33_01 à 04, RG_33_10, RG_36_01 à 06, RG_36_09, RG_36_10 | fait |
| S2 | Plans (proposés par la cheffe de projet, validés), lots, tâches, kanban, dépendances ; demandes directes devenues tâches ; état « en réalisation » d'un sujet | RG_25_xx, RG_33_11, RG_33_13, RG_36_05 (réalisation), RG_36_07, RG_36_08, RG_36_10 (tâches ouvertes) | fait |
| S2b | Sortie structurée native des harnesses pour les plans et rapports (protocole runner v2, `output_schema` par exécution) ; bloc JSON en repli | RG_25_02, RG_25_06 | fait |
| Nouveau projet | Dépôt vide initialisé par un runner : premier commit (README, `.gitignore`, consignes des agents, `.stt/check`), état du dépôt, relance, sujet « Cadrer le projet » ; protocole runner v4 (`repo.init`) | RG_33_16 à 19, RG_03_24, RG_04_16 | fait |
| S3 | Worktrees et branches par tâche, livrables commités, revue et fusion, tâches de résolution, clone en lecture seule pour l'explorateur ; protocole runner v2 (`workspace`, `merge.request`, `worktree.remove`) | RG_33_05 à 09, RG_33_12 | fait |
| S4 | Notifications (assignation, plan à valider, plan validé, revue, fusion, échec, budget, machines hors ligne), lecture par compte, envoi en direct ; cartes de décision des personas et cartes du cockpit (revue prête, échec, livrable) dans les fils, réponse unique | RG_35_01 à 06 (côté serveur), RG_36_02 et RG_36_08 (notifications), RG_34_07 à 09, RG_26_12 | fait |
| S5 | Releases des runners : publication signée par la CI, import dans le cockpit, canaux stable et canary, épinglage, politique de mise à jour, drain, mise à jour du runner par lui-même, période probatoire, retour arrière ; protocole runner v3 (`update.offer`, `update.rollback`, `update.status`) | RG_23_01 à 08, RG_15_xx | fait (chaîne vérifiée sous Linux ; workflow à lancer une première fois avec le secret) |
| D | Serveur embarqué dans l'application de bureau : Node en sidecar, écoute sur le réseau local, ouverture des ports demandée à l'OS, annonce mDNS (`stt-runner --discover`), TLS auto-signé épinglé (empreinte dans le jeton d'enrôlement), interface hors ligne (`web/vendor`) | RG_37_01 à 09 | fait (Linux vérifié ; Windows et macOS à vérifier) |
| D2 | Mise à jour automatique de l'application : publications GitHub (`latest.json` par canal), paquets signés, installation quand on quitte l'application, copie de la base, signature Apple et Windows, instance unique | RG_37_10 à 14, RG_37_54 | fait (chaîne vérifiée sous Linux ; workflow à lancer une première fois avec les secrets) |
| D3 | Icône de la barre d'état : état d'un coup d'œil (repos, tâches en cours, runner hors ligne), menu des runners de l'utilisateur et des runners sur ses tâches, ouverture de la tâche ou du runner, fermer = cacher, Quitter | RG_37_55 à 59 | fait (vérifié sous Linux avec un hôte StatusNotifier ; Windows et macOS par la CI) |
| W | Branchement du prototype sur l'API, écran par écran : W1 connexion (premier compte admin, session reprise, déconnexion), accueil et sujets, notifications ; puis fils de l'équipe (W2), projets, tâches, personas, machines, consommation, comptes, releases des runners (W9) | RG_30_13, RG_25_01 (réunion), RG_21_01, RG_25_03, RG_25_08, RG_25_09, RG_33_07, RG_33_12, RG_37_57 | fait : W1 à W9, tous les écrans sont branchés |

Les points d'accroche laissés par S1 (`Sujets.attachedLots()`, `Sujets.openTasks()`) sont branchés par S2 sur les tables `lots` et `tasks`.

## Décisions prises en S1

- **Une session de CLI par fil.** Les sessions étaient gardées par (persona, compte). Avec les projets, une persona aurait mêlé les contextes de deux dépôts, et le fil de cadrage (« distinct du fil privé habituel », RG_36_06) aurait partagé la session du fil privé. Clé : (persona, compte, fil, version de la fiche, fournisseur).
- **Fils.** `direct` : fil privé d'un compte avec une persona de l'équipe, un seul par couple ; `reunion` : fil commun du projet, un seul, lu et écrit par tous ses membres ; `cadrage` : fil privé de la personne assignée à un sujet, avec la cheffe de projet. Les fils hors projet (avant S1) restent pour compatibilité.
- **Mention refusée.** Une mention hors équipe (RG_33_04) ou inconnue ne fait pas répondre la persona du fil à la place : seul un message sans mention lui revient.
- **Cheffe de projet** : la persona de l'équipe dont le rôle est « cheffe de projet ».
- **Corps vide.** Un `POST` sans corps est accepté même avec `content-type: application/json` (clients Tauri et navigateur).

## Décisions prises en S2

- **Plans et rapports extraits du dernier bloc ```json de la réponse**, validés contre `pack/schemas/plan.schema.json` et `report.schema.json`. Un plan non conforme ou dont une tâche sort de l'équipe est signalé dans le fil, sans rien créer. Depuis S2b, ce bloc sert de repli aux CLI sans sortie structurée.
- **La cheffe de projet reçoit l'état du projet** (équipe et bornes d'effort, relecteurs, lots ouverts, schéma du plan) dans chaque message d'un fil du projet, sauf ses demandes internes (comptes rendus de tâche).
- **Validation** (RG_25_03) : la personne du fil, le superviseur du projet ou un admin ; le plan peut être amendé (`plan` dans le corps), revalidé contre le schéma et l'équipe (dépendances absentes, doublons, cycles). Le temps de réponse est mesuré. Un plan issu d'un cadrage forme le lot « Sujet · titre » et fait passer le sujet en réalisation.
- **Dispatcher** (RG_25_04) : une tâche est prête quand ses dépendances sont terminées ; une persona n'a qu'une tâche de plan en cours à la fois, tous projets confondus. L'effort demandé est ramené dans les bornes de la persona.
- **Revue** (RG_25_08) : une tâche dont `needs_review` est vrai passe « en revue » à la fin ; la tâche confiée au relecteur de sa persona (`review_by`) qui en dépend démarre alors. Verdict `approved` : la tâche relue est terminée. `changes_requested` : elle repart dans son fil avec les remarques, et la tâche de revue revient « à faire ».
- **Rapport manquant ou non conforme** (RG_25_09) : la tâche est bloquée ; le superviseur, un admin ou la personne qui a validé le plan la relance, éventuellement sur une autre persona de l'équipe.
- **Compte rendu** (RG_25_06, RG_25_07) : chaque rapport part à la cheffe de projet dans le fil d'origine du plan, avec l'avancement du lot.
- **Fil par tâche.** Une tâche s'exécute dans un fil `tache` qui lui est propre : une relance ou une correction reprend la même session de CLI.
- **Demandes directes** (RG_33_13) : un message à une persona autre que la cheffe de projet, dans un fil privé du projet, crée une tâche du lot « Demandes directes » (codes D1, D2…), en cours le temps de l'exécution, avec sa consommation.
- **Sujets** : clore un sujet aux tâches ouvertes demande `confirm` ; un sujet dont un plan a été validé ne s'abandonne plus.

## Décisions prises en S2b et S3

- **Sortie structurée** : Claude Code (`--json-schema`, en ligne) et Codex (`--output-schema`, fichier, mode strict) reçoivent le schéma ; Vibe 3.2.7 n'a pas d'option équivalente et Antigravity n'est pas encore validé : le serveur lit leur bloc JSON. Le serveur revalide toujours l'objet. La cheffe de projet répond par `{reply, plan}` : `plan` vaut null quand elle pose des questions, ce qui laisse la conversation libre.
- **Une exécution de projet a toujours un worktree.** Branche pour une tâche de plan d'une persona qui écrit ; sinon copie de lecture, de la branche relue (revue) ou de la branche principale (fil). La clé du worktree est stable par tâche ou par fil, car la session de Claude Code est rattachée au dossier. Les demandes directes n'ont pas de branche (RG_33_13) : leurs modifications restent dans la copie du fil, non commitées.
- **Périmètre `paths`** : appliqué au commit. Une modification hors périmètre est annulée et signalée dans le fil de la tâche ; lors d'une résolution, les fichiers venus de la branche principale ne comptent pas.
- **Commit et poussée après chaque exécution**, même en échec ou interrompue (message suffixé) : le travail ne reste jamais seulement sur une machine, et une reprise sur une autre machine repart de la branche poussée. Une poussée refusée ou des conflits non résolus bloquent la tâche.
- **Fusion d'office sans relecteur** : la règle RG_33_07 ne parle que des tâches relues. Une tâche sans relecteur qui a commité (ADR, documentation) est fusionnée dès son rapport « done », après la vérification du dépôt, sinon les tâches qui en dépendent partiraient d'une branche principale qui ne la contient pas.
- **Revue en deux temps** (RG_33_12) : le verdict du relecteur (persona) approuve ; un humain valide ensuite la revue. Le superviseur ou un admin qui valide fusionne aussitôt ; un autre membre fait passer la demande en « revue validée », en attente du superviseur. Sans relecteur persona, un membre peut valider directement.
- **Vérification avant fusion** : `.stt/check` (script sh, ou `.stt/check.cmd` sous Windows) dans le dépôt. Rien n'est poussé si elle échoue. C'est la seule commande non git que le runner lance pour le cockpit, et elle vient du dépôt.
- **Résolution** (RG_33_08) : tâche `<code>-R<n>` pour la persona auteur, même branche et même worktree, la branche principale déjà fusionnée dedans (conflits laissés à résoudre, signalés dans le prompt). Une fois faite, la fusion repart d'elle-même. Une erreur technique de fusion (dépôt injoignable) attend le superviseur, qui relance par `POST /tasks/:id/merge`.
- **Fusion en attente** : sans machine qui a git, la fusion attend ; elle repart à la connexion d'un runner, y compris si la machine qui la faisait a disparu.
- **Dépôts locaux** : `STT_ALLOW_FILE_REPOS=1` accepte `file:///…` pour les tests et le poste unique (serveur embarqué, lot D).
- **Protocole v2** : un runner v1 est refusé avec la consigne de se mettre à jour.

## Décisions prises pour le git de la cheffe de projet et les fusions

Lot livré par la PR #11, complétée à la demande du DP (2026-12-22) : toute fusion attend son autorisation.

- **Constat** :
  - Claude Code en lecture seule tourne en mode `dontAsk`, qui refuse toute commande shell non pré-autorisée. Le banc de contrat du 18 décembre l'avait vu : « le modèle a tenté Bash et le mode dontAsk l'a refusé ». La cheffe de projet et les relecteurs ne pouvaient donc pas lancer git du tout. Leur copie du dépôt est un worktree dont le dépôt vit hors de leur dossier : les commandes git n'y sont pas tenues pour sûres d'office.
  - « Clore à la main », donc aussi glisser une tâche vers « Terminé », passe la tâche Terminée sans fusionner sa branche, et la carte ne le montrait pas.
- **Git en lecture** pour les personas en lecture seule sous Claude Code : `--allowedTools` avec `git status`, `log`, `diff`, `show`, `ls-files`, `blame`, `rev-parse`, `rev-list`, `merge-base`, `shortlog`, `branch -a`, `branch -r`, `branch --list`, `worktree list`.
  - Aucune écriture : ni `commit`, ni `merge`, ni `push`, ni `checkout`. `log` et `diff` acceptent `--output`, qui écrirait un fichier dans la copie de lecture, sans toucher au dépôt.
  - Codex en lecture seule lisait déjà git (bac à sable en lecture). Vibe en lecture seule n'a pas d'outil shell : pas de git.
- **Toute fusion attend l'autorisation du DP** (demandé par le DP), c'est-à-dire du superviseur du projet ou d'un admin. Rien n'envoie une fusion à une machine sans son geste.
  - Trois chemins fusionnaient sans lui ; ils demandent maintenant son autorisation (état `a-autoriser`) :
    - une tâche sans relecteur qui a commité, auparavant fusionnée d'office ;
    - la demande de la cheffe de projet ;
    - la fusion qui repart après une résolution de conflit ou de vérification : la branche a changé.
  - Le DP est prévenu (notification « Fusion à autoriser », qui dit qui demande et pourquoi), et une carte du fil qui suit la tâche propose « Autoriser la fusion ».
  - Dans la fiche : « Autoriser la fusion », ou « Refuser la fusion » avec une raison facultative. Une fusion refusée (état `refusee`) laisse la branche en revue ; la raison va dans le fil et le journal d'audit (`tache.fusion-refusee`). Le DP peut ensuite la fusionner, la renvoyer en reprise ou la clore.
  - Les gestes directs du DP (« Valider et fusionner », « Fusionner », « Relancer la fusion », et la carte de revue qui fusionne) valent autorisation, mais passent par une confirmation qui nomme la branche et sa cible.
  - L'attente du DP est mesurée comme une décision « fusion » (RG_26_09), avec les plans, les questions et les revues (migration 21 : `merge_asked_at`, et le type `fusion` dans `decisions`).
  - Conséquence : une tâche sans relecteur reste « En revue » jusqu'à l'autorisation, et les tâches qui en dépendent attendent aussi.
- **La cheffe de projet demande la fusion** (`moves`, `to: "fusionnee"`) de la branche d'une tâche en revue que sa persona relectrice a approuvée, ou qu'un humain a validée.
  - Sa demande passe par le DP. Une fois autorisée, la fusion suit le chemin habituel : le runner, la vérification du dépôt, une tâche de résolution en cas de conflit. Elle ne pousse jamais elle-même, et ne redemande pas une fusion refusée.
  - Avant l'approbation de la revue, c'est refusé avec la raison.
  - Le fil, la notification et le journal d'audit disent « à la demande de Camille (cheffe de projet), autorisée par … » (colonne `merged_by_persona`, migration 20).
  - Son contexte montre, pour chaque tâche en revue, où en est la fusion (dont « en attente de l'autorisation du DP » et un refus avec sa raison), et la branche avec ses commits.
- **Clore sans fusionner** reste possible.
  - La confirmation le dit (« Sa branche … ne sera pas fusionnée ») et le bouton devient « Clore sans fusionner ».
  - Une tâche terminée dont la branche a des commits non fusionnés porte le badge « non fusionnée ». Sa fiche propose « Fusionner » au superviseur et aux admins (`POST /tasks/:id/merge`, désormais aussi pour une tâche terminée).
- **À faire sur une machine qui a Claude Code** : repasser le banc (`stt-runner contract --provider claude`), puisque l'adaptateur change.
- **Nouvelles règles**, numérotées à la suite (portées dans la spec le 2026-12-22) :
  - `RG_24_12` : git en lecture pour les personas en lecture seule sous Claude Code, sans aucune commande qui écrit ;
  - `RG_33_14` : toute fusion dans la branche principale attend l'autorisation du DP (superviseur du projet ou admin) ; ses gestes directs la valent, après confirmation. Remplace la fusion d'office de `RG_33_07` et la fusion qui repart d'elle-même de `RG_33_08` ;
  - `RG_33_15` : le DP refuse une fusion demandée, avec une raison facultative ; la branche reste en revue ;
  - `RG_25_16` : la cheffe de projet demande la fusion d'une branche relue et approuvée ; la demande va au DP ;
  - `RG_10_30` : badge « non fusionnée » et « Fusionner » dans la fiche d'une tâche close sans fusion ; « Clore sans fusionner » le dit ;
  - `RG_10_31` : « Autoriser la fusion » et « Refuser la fusion » dans la fiche, badges « fusion à autoriser » et « fusion refusée » ;
  - `RG_10_32`, ajoutée par la spec : toute fusion lancée directement par le DP passe par une confirmation qui nomme la branche et sa cible.

## Décisions prises pour le nouveau projet

Demandé par le DP (2026-12-22) : initialiser un projet depuis le cockpit sans qu'un dépôt existe en amont. Choix du DP : un dépôt vide fourni (créé à la main sur la forge, sans README ni licence), que le cockpit initialise ; premier commit avec README et `.gitignore`, consignes des agents, vérification `.stt/check`, et un sujet « Cadrer le projet ».

- **Création** : le formulaire propose « Dépôt existant » (par défaut) ou « Nouveau dépôt vide », avec une pile (Node.js et TypeScript, Java avec Maven ou Gradle, Rust, Python, autre). L'API prend `repo_init: {stack}`.
- **Premier commit par un runner** (protocole 4, `repo.init`) : le serveur envoie les fichiers remplis ; le runner vérifie par `git ls-remote` que le dépôt n'a aucune référence, commite au nom du superviseur (`Initialisation de <projet> par STT Cockpit`), et pousse la branche principale sans `--force`. Les chemins de fichiers sont contrôlés des deux côtés (relatifs, sans `..` ni `.git`). `.stt/check` est exécutable dans l'index de git, même depuis un runner Windows.
- **Gabarits** dans `pack/templates/projet/` : `LISEZMOI.md` (README), `AGENTS.md` (Codex, Mistral Vibe, Antigravity), `CLAUDE.md` (qui importe `AGENTS.md`), `.gitignore` commun et par pile, `.stt/check` et `.stt/check.cmd` par pile. Une vérification ne fait rien tant que le fichier de construction de la pile n'existe pas, pour que les premières fusions passent.
- **Machine** : la moins chargée parmi celles qui ont git et parlent le protocole 4 ; un runner en protocole 3 travaille toujours, mais ne reçoit pas d'initialisation. Sans machine, le premier commit attend ; il est repris si la machine part en route.
- **Avant le premier commit** : les tâches ne partent pas, l'explorateur n'a rien à lire (409 `repo_not_ready`), et les personas répondent sans copie du dépôt.
- **Échec** : un dépôt qui avait déjà une référence n'est jamais touché ; le superviseur ou un admin relance, ou garde le dépôt tel quel (il a sa propre histoire, donc pas de sujet de cadrage). Les deux gestes vont au journal d'audit, comme le premier commit réussi.
- **Démo du prototype** : la même création fait le premier commit dans le dépôt de démonstration et ouvre le sujet de cadrage.
- **Nouvelles règles**, numérotées à la suite (à porter dans la spec) :
  - `RG_33_16` : un projet peut partir d'un dépôt vide : le superviseur en donne l'adresse et la pile, et une machine du parc y fait le premier commit (README, `.gitignore` de la pile, `AGENTS.md`, `CLAUDE.md`, `.stt/check`) puis crée la branche principale. Un dépôt qui a déjà une référence n'est jamais modifié ;
  - `RG_33_17` : tant que le premier commit n'est pas fait, le projet attend une machine qui sait le faire ; aucune tâche ne part, l'explorateur n'a rien à lire et les personas répondent sans copie du dépôt ;
  - `RG_33_18` : si le premier commit échoue, le superviseur du projet ou un admin le relance, ou garde le dépôt tel quel ; la raison de l'échec est montrée et notifiée au superviseur ;
  - `RG_33_19` : une fois le premier commit fait, le sujet « Cadrer le projet » est confié au superviseur, en priorité haute, à cadrer avec la cheffe de projet ;
  - `RG_03_24` : la carte d'un projet dont le dépôt attend ou a manqué son premier commit le dit par un badge ;
  - `RG_04_16` : l'écran du projet montre où en est le premier commit, et, après un échec, « Relancer le premier commit » et « Garder le dépôt tel quel ».

## Décisions prises pour les prompts versionnés

Demandé par le DP (2026-12-22) : sur sa demande, la cheffe de projet met à jour les prompts des personas ; une nouvelle version est créée, et une version précédente se rétablit.

- **Ce qui se modifie** (choix du DP : tout, règles communes comprises) :
  - les règles communes, ajoutées avant le prompt de chaque persona ;
  - le prompt de rôle d'une persona : à sa première modification, il devient propre à la persona (`prompt_text` dans la fiche, à la place du fichier du pack) ;
  - les consignes propres d'une persona.
- **La cheffe de projet propose, sur demande seulement** :
  - nouveau champ `prompt_changes` de sa sortie structurée (ou d'un bloc JSON), 3 propositions au plus : `{target: "commun" | id de persona, part: "regles" | "role" | "consignes", text: le texte complet, summary}` ;
  - seulement en réponse au message d'un humain : une exécution lancée par le serveur (compte rendu de tâche, lancement piloté) ne propose rien, et le fil le dit (colonne `runs.human`) ;
  - quand le message parle de prompt, de consigne ou de règle, son contexte reçoit les règles communes en service et le prompt des personas nommées (toute l'équipe si aucune ne l'est), pour proposer un texte complet ;
  - chaque proposition est vérifiée : cible et partie cohérentes, persona active, texte non vide (sauf des consignes vides, qui les retirent), longueur, texte différent de celui en service. Le fil donne le bilan, avec la raison des refus ;
  - une nouvelle proposition pour la même cible remplace celle qui attendait.
- **Un admin valide ou refuse** (choix du DP : les admins seulement, puisque les personas servent à tous les projets) :
  - les admins sont prévenus (« Prompt à valider ») ; une carte dans le fil de la demande propose « Valider la version », après confirmation ;
  - l'écran Prompts (Configuration › Personas › Prompts) montre la proposition et son diff ligne à ligne, avec « Valider la version » et « Refuser » (raison facultative, écrite dans le fil) ;
  - une proposition dont le texte en service a changé entre-temps ne se valide pas (409 `stale`) : la cheffe de projet doit la refaire sur le nouveau texte ;
  - valider crée une nouvelle version : celle de la fiche pour une persona, qui ouvre une nouvelle session (RG_30_14) ; une version des règles communes, après laquelle toutes les personas ouvrent une nouvelle session (les sessions gardées sont oubliées).
- **Versions** : chaque version garde le texte tel que le moteur le reçoit (prompt de rôle et consignes, ou règles communes), sa date, son auteur et sa raison : « proposée par Camille à la demande de …, validée par … », « fiche modifiée », « rétablie depuis la version … ». Une modification dans l'éditeur de la fiche en crée une aussi. Les fiches d'avant ce lot ont leur version en service notée à la première modification ; la version 0 des règles communes est celle du pack.
- **Rétablir** une version précédente (admins) en crée une nouvelle, qui reprend son texte : rien n'est effacé. Pour une persona, le prompt du pack revient si la version rétablie l'utilisait et qu'il n'a pas changé depuis ; sinon son texte devient le prompt propre.
- **Écran Prompts** (RG_39), réservé aux admins, avec le nombre de propositions à valider dans le menu : les règles communes et chaque persona, la proposition en attente et son diff, le texte en service, les versions (différences avec la version en service, « Rétablir ») et les propositions tranchées. Il s'ouvre sur la cible qui a une proposition. « Ouvrir le fil » ne sert qu'aux demandes de l'admin lui-même ; pour celles d'un autre compte, l'écran dit dans quel fil elle a été faite, sans l'ouvrir (lire le fil privé d'un autre reste un geste tracé, RG_07_12).
- **Journal d'audit** : `prompt.valide`, `prompt.refuse`, `prompt.retabli` (famille « Prompts »).
- Migration 22 : `prompt_versions`, `prompt_proposals`, `runs.human`. Schéma de fiche : `prompt_text`, 20 000 caractères au plus.
- **Nouvelles règles**, numérotées à la suite (portées dans la spec le 2026-12-22) :
  - `RG_30_18` : sur demande d'un humain, la cheffe de projet propose une nouvelle version des règles communes, du prompt de rôle ou des consignes d'une persona ;
  - `RG_30_19` : un admin valide (nouvelle version, nouvelle session) ou refuse ; une proposition périmée ne se valide pas ;
  - `RG_30_20` : chaque version du prompt est gardée, avec son texte, son auteur et sa raison ;
  - `RG_30_21` : rétablir une version en crée une nouvelle ;
  - `RG_39_01` à `RG_39_13` : l'écran Prompts, détaillé repère par repère dans la spec des écrans (accès réservé aux admins, cible ouverte d'abord, fil privé non ouvert, diff, validation et refus, proposition périmée, versions et rétablissement).

## Décisions prises pour la démo du prototype

Demandé par le DP (2026-12-22) : mettre à jour le prototype installable avec les derniers changements. La démo hors serveur montre désormais les fusions autorisées et les prompts versionnés ; aucune règle nouvelle.

- **Fusions** (RG_33_14, RG_33_15, RG_25_16) : l'état de la demande vient de la tâche de la démo (`mergeAsk`, `mergeRefused`), affiché comme `merge_state` côté serveur. Une tâche d'une persona en écriture sans relecteur passe en revue avec « fusion à autoriser » ; une persona en lecture seule n'en demande pas. Autoriser, refuser avec une raison (écrite dans le fil de la tâche), fusionner, clore sans fusionner : mêmes libellés et mêmes confirmations qu'en mode serveur. Une fusion faite ailleurs ferme les cartes de fusion de la branche dans le fil Réunion.
- **Exemple** : T-107, relue et approuvée par Rémi, dont Camille demande la fusion (notification et carte dans le fil Réunion).
- **Prompts** (RG_30_18 à RG_30_21, RG_39) : l'écran Prompts sert aussi la démo, avec les mêmes réponses que le serveur produites dans le navigateur (`promptVers`, `promptProps`). Les personas de la démo reçoivent les règles communes et le prompt de rôle en service ; l'éditeur de fiche note une version à chaque enregistrement. La démo ne fait pas proposer de version par Camille : l'exemple (consignes de Rémi, à la demande de Frédéric D.) est fourni, avec deux versions des règles communes et un refus.
- **Diff** : un texte vide n'a aucune ligne ; des consignes ajoutées à une persona qui n'en avait pas ne montrent plus « −1 » (aussi en mode serveur).
- **Démo déjà ouverte** : elle reçoit ces exemples à sa prochaine ouverture, sans perdre ses données.
- **Application installable** (PWA) : construite depuis `web/` (et non plus depuis une copie du prototype), le service worker ne met jamais en cache `/api/` ni `/ws/`. Hors serveur, la détection du serveur laisse une requête 404 dans la console.

## Décisions prises pour la visionneuse et les panneaux repliables

Demandé par le DP (2026-12-22), lot sans changement côté serveur.

- **Onglets de la visionneuse** (choix du DP : tous les documents du fil, sans fermeture) :
  - les boutons de nom de fichier deviennent de vrais onglets, comme dans un éditeur : l'onglet actif se fond dans le document, avec un liseré de la couleur d'accent ;
  - motif ARIA des onglets : `tablist`, `tab` avec `aria-selected`, `tabpanel` relié à l'onglet actif, un seul onglet dans l'ordre de tabulation ;
  - au clavier, les flèches, Début et Fin changent d'onglet, et le focus suit ;
  - la barre d'onglets est toujours là, même avec un seul document. Un message ouvert dans la visionneuse, ou un document ouvert d'ailleurs, y a aussi son onglet ;
  - deux fichiers du même nom se distinguent par leur dossier, ou par leur branche s'ils ont aussi le même dossier.
- **Visionneuse repliable** : un bouton à gauche de son en-tête la replie.
  - Repliée, elle laisse à droite du fil une bande de 48 px : le bouton pour la déplier, la persona, le nom du document affiché à la verticale et le nombre d'onglets. Toute la bande la déplie.
  - Le fil s'élargit. Entre 901 et 1 440 px, la liste de l'équipe revient.
  - Ouvrir un autre document la déplie. Le plein écran se quitte en la repliant.
  - Sur téléphone, où elle occupe tout l'écran, elle se replie en pastille flottante au-dessus du composer.
- **Menu de gauche repliable** (choix du DP : rail d'icônes) : un bouton dans son en-tête, à droite du logo.
  - Replié, le menu devient un rail de 64 px : les icônes seules, une infobulle sur chacune, et les compteurs en pastille, sauf celui des machines (« en ligne / enrôlées »). Les libellés restent lus par les lecteurs d'écran.
  - L'encart du lot et le pied du menu disparaissent ; en mode serveur, un point montre l'état de la connexion.
  - Sur téléphone, le menu reste un tiroir, sans ce bouton.
- **État gardé dans le navigateur**, comme les autres préférences d'affichage : le menu replié l'est encore au rechargement. La visionneuse repliée l'est pour son utilisateur, et le reste jusqu'au prochain document ouvert.
- **Commandes** (Ctrl K) : « Replier ou déplier le menu » (le tiroir sur téléphone), et « Replier la visionneuse » ou « Déplier la visionneuse » quand une visionneuse est ouverte.
- **Nouvelles règles**, numérotées à la suite (portées dans la spec le 2026-12-22) :
  - `RG_08_22` : les documents du fil en onglets, au clavier ;
  - `RG_08_23` : visionneuse repliée en bande, en pastille sur téléphone ;
  - `RG_19_26` : menu de gauche replié en rail d'icônes, gardé dans le navigateur ;
  - ajoutées par la spec : `RG_08_24` (motif ARIA des onglets), `RG_08_25` (état replié gardé par utilisateur, replier quitte le plein écran) et `RG_19_27` (libellés du rail lus par les lecteurs d'écran).

## Décisions prises pour le kanban piloté

- **Numéro de tâche** : chaque carte affiche « lot/tâche » (`L1/T3`), et la fiche le met dans son titre. C'est aussi la référence qu'utilise la cheffe de projet. Dans le prototype hors serveur, les tâches d'un plan sont numérotées `P1/T1`, les autres par leur identifiant.
- **Lancement des tâches, réglé par projet** (Gérer le projet) :
  - **automatique**, par défaut, comme avant : une tâche part dès que ses dépendances sont terminées et que sa persona est libre ;
  - **piloté** : aucune tâche ne part d'elle-même. La cheffe de projet est sollicitée à la validation du plan et à chaque fin de tâche ; les humains lancent en glissant.
- **Glisser-déposer** :
  - vers « En cours » : lance la tâche si ses dépendances sont terminées et sa persona dans l'équipe. Elle part tout de suite, ou après la tâche en cours de sa persona (une seule à la fois), et la note le dit. Une tâche en échec, bloquée ou annulée repart : c'est une relance (RG_26_11) ;
  - vers « À faire » : backlog. Une tâche en cours s'arrête proprement, après confirmation : son travail reste sur sa branche, et elle repartira dans le même fil. Au backlog, une tâche ne part plus d'elle-même, même en automatique ;
  - vers « Bloqué ou annulé » : annulation, après confirmation ;
  - vers « Terminé » : clôture à la main, après confirmation, réservée au superviseur et aux admins ;
  - vers « En revue » : jamais, la revue suit une exécution. Une tâche en revue ne revient pas au backlog : elle se renvoie avec les corrections (« Demander une reprise »).
- **Qui déplace** : comme pour annuler, le superviseur, un admin, ou la personne qui a validé le plan. Les colonnes permises sont en pointillé pendant le glisser, les autres estompées. La fiche a les mêmes gestes (« Lancer », « Remettre au backlog ») pour le clavier et le tactile.
- **La cheffe de projet** déplace des tâches par sa réponse : `moves`, dans sa sortie structurée ou dans un bloc JSON, avec `{task: "L1/T3", to: en-cours | a-faire | annulee, reason}`. Elle ne clôt pas une tâche. Le serveur applique ce qui est permis, refuse le reste avec la raison, et écrit le bilan dans le fil (« Déplacements demandés par Camille »). Le compte rendu de fin de tâche lui donne désormais le kanban du projet et la consigne des déplacements, dans les deux modes.
- **Nouvelles règles**, numérotées à la suite (portées dans la spec le 2026-12-22) :
  - `RG_10_25` : numéro de la tâche sur sa carte et dans sa fiche ;
  - `RG_10_26` : glisser-déposer entre colonnes, permis selon le statut et le compte ;
  - `RG_10_27` : « À faire » est le backlog ;
  - `RG_10_28` : « En revue » ne se dépose pas, « Terminé » vaut clôture à la main ;
  - `RG_10_29` : les mêmes gestes dans la fiche ;
  - `RG_25_13` : lancement automatique ou piloté, par projet ;
  - `RG_25_14` : déplacements de la cheffe de projet, appliqués et rapportés dans le fil ;
  - `RG_25_15` : en piloté, la cheffe de projet est sollicitée à la validation du plan et à chaque fin de tâche.

## Écarts entre la spec et le code

Relevés à la régénération de la spec du 2026-12-21, laissés tels quels dans la spec : ils demandent une décision.

- **Session web** (RG_29_10 à RG_29_12, RG_01_06) : la spec demande un cookie `HttpOnly`, `Secure`, `SameSite=Lax` et un jeton CSRF. Le serveur utilise un jeton porteur dans l'en-tête `Authorization`, gardé par le navigateur, parce que les vues web de l'application de bureau n'ont pas l'origine du serveur. Sans cookie, il n'y a pas de requête forgée à craindre ; en revanche, un script injecté dans la page pourrait lire le jeton, ce qu'un cookie `HttpOnly` empêche.
- **Budget dépassé** (RG_11_17) : la spec coupe les exécutions d'une persona au-delà de 100 % de son budget du jour. Le serveur alerte à 80 % et à 100 %, mais ne coupe rien.
- **Mot de passe d'un compte SSO** (écran 17, états particuliers) : la spec propose « Définir un mot de passe » à un compte sans mot de passe. Le bouton n'apparaît pas, et rien ne permet encore d'en définir un.

## Décisions prises pour le SSO

- **Flux** (RG_01_11 à RG_01_14) : Google en OpenID Connect, flux code avec PKCE (S256), `state` et `nonce` vérifiés au retour ; GitHub en OAuth 2.0, flux code avec `state`. Le navigateur revient sur le serveur (`/api/v1/auth/sso/<fournisseur>/callback`), qui échange le code, puis le renvoie sur `#sso/<code>` : ce code de 2 minutes, à usage unique, s'échange contre le résultat. Aucun jeton de session ne passe dans une adresse, et le code quitte l'adresse dès l'ouverture.
- **Jeton d'identité Google** : reçu directement du point d'échange en TLS. OpenID Connect Core (3.1.3.7, point 6) admet alors la validation du serveur TLS à la place de la vérification de signature. Émetteur, audience, expiration et nonce sont vérifiés ; `email_verified` est exigé, et `hd` est comparé aux domaines autorisés.
- **GitHub** : l'e-mail retenu est l'adresse principale vérifiée, lue sur `/user/emails`. L'appartenance à une organisation autorisée (`/user/memberships/orgs`, portée `read:org`) est vérifiée à chaque connexion (RG_16_21).
- **Quel compte** : l'identité déjà liée (sub Google, identifiant numérique GitHub). Sinon le compte de cette adresse, vérifiée par le fournisseur, auquel elle est liée à cette occasion (RG_17_17), avec audit. Sinon une invitation en cours : le compte est créé au rôle de l'invitation, sans mot de passe, et l'invitation consommée (RG_29_06). Sinon la création automatique, si elle est active, au rôle par défaut (RG_16_23 à RG_16_25 ; choisir Admin demande une confirmation). Sinon refus, avec la raison. Un compte suspendu est refusé.
- **Second facteur** : un compte qui l'a passe par son code après Google ou GitHub, comme après le mot de passe.
- **Réglages** (RG_16_13 à RG_16_22) : identifiant et secret client par fournisseur. Le secret est scellé par le coffre (RG_29_08) et jamais réaffiché : l'écran dit seulement « défini ». Changer l'un ou l'autre coupe le fournisseur et demande un nouveau test : un aller-retour réel chez le fournisseur, sans connexion (RG_16_16). L'adresse de retour à déclarer chez le fournisseur est affichée (`STT_PUBLIC_URL` derrière un proxy, sinon l'adresse de la requête). Les domaines et les organisations se règlent par fournisseur.
- **Mot de passe** : il se coupe pour les utilisateurs seulement si un SSO est actif (RG_16_14) ; les admins le gardent comme accès de secours (RG_29_09), replié sur l'écran de connexion. Le dernier SSO coupé le rouvre à tous.
- **Application de bureau** : Google refuse les vues web intégrées pour OAuth. Le SSO passe donc par un navigateur ; dans l’application, la connexion se fait par mot de passe (et second facteur). Les réglages du SSO le disent.
- **Tests** : `STT_SSO_ENDPOINTS` remplace les adresses des fournisseurs par un fournisseur simulé, dans les tests du serveur et l'e2e `sso.py`.

## Décisions prises pour le second facteur

- **TOTP** (RG_29_15) : RFC 6238, SHA-1, 6 chiffres, pas de 30 s, la norme que lisent Aegis, Google Authenticator, 1Password ou Bitwarden. Décalage d'horloge admis : un pas avant ou après. Un code ne se rejoue pas : le dernier pas utilisé est gardé. Pas de SMS ni de courriel (pas de SMTP, et ces canaux sont plus faibles).
- **Pour qui** (choix pris sans attendre le DP, à revoir en relecture) : chaque compte peut l'activer. Le réglage « Second facteur obligatoire pour les admins » est coupé par défaut, pour ne pas fermer le poste unique de l'application de bureau. Seul un admin qui a le sien peut l'activer, pour ne pas fermer la porte à tout le monde. Une fois actif, un admin sans second facteur perd les routes réservées aux admins (403 `mfa_required`), garde le reste, et un bandeau l'envoie dans Mon compte l'activer. Un admin ne désactive pas le sien tant que le réglage l'exige.
- **Mise en place** : depuis Mon compte, QR code (bibliothèque `qrcode-generator`, MIT, livrée avec l'interface dans `web/vendor/`, chargée seulement à l'ouverture) et clé en clair, puis un code de l'application qui prouve qu'elle a le secret. Ensuite, dix codes de secours (`xxxxx-xxxxx`, sans caractère ambigu), montrés une seule fois, à copier ou télécharger ; le serveur n'en garde que le condensat. On en régénère avec un code ; les anciens ne servent plus.
- **Connexion en deux temps** : un mot de passe bon ne donne pas de session, mais un jeton `sttm_` de 5 minutes et 5 essais, que seul le code complète. Le délai de RG_29_03 court sur le compte et l'adresse pendant les essais de code, et n'est remis à zéro qu'une fois le code donné : repasser par le mot de passe ne rouvre pas les essais. Désactiver et régénérer les codes ont le même délai, par compte.
- **Secret au repos** (RG_29_08) : scellé en AES-256-GCM par un coffre (`server/src/secrets.ts`), qui servira aussi aux secrets du SSO. Clé de `STT_MASTER_KEY` (32 octets en base64 ou hexadécimal), sinon d'un fichier `master.key` créé dans le dossier des données (0600) : une copie de la base seule ne livre pas les secrets. Base restaurée sans sa clé : les codes de l'application ne passent plus, les codes de secours (des condensats) si.
- **Appareil perdu** : un admin retire le second facteur d'un autre compte depuis Utilisateurs et accès. Seul admin, sans téléphone ni code de secours : `node server/src/main.ts --reset-2fa <e-mail>` sur la machine du serveur. Les deux sont inscrits au journal d'audit, comme l'activation, la désactivation, les nouveaux codes et chaque connexion avec un code de secours.
- **Mot de passe réinitialisé** (RG_29_05) : le second facteur reste en place ; un lien de réinitialisation ne suffit pas à prendre un compte.

## Décisions prises pour les indicateurs

- **Temps humain par lot** (RG_26_05) : le battement dit aussi ce qui est au premier plan. C'est la fiche d'une tâche ouverte dans Tâches, ou, dans Équipe, le fil d'exécution d'une tâche ou le fil où un plan attend une décision. Le temps va au lot de la tâche ou du plan. Le temps passé sur un plan avant sa validation est gardé à part, puis reporté sur le lot que la validation crée ; un plan refusé le laisse au projet, sans lot. Ailleurs, le temps reste au projet, sans lot. Migration 16 : le temps humain d'avant est repris, sans lot.
- **Revue** (`review`) : la part du temps actif passée sur un plan qui attend une décision, ou sur la fiche d'une tâche dont la revue attend un humain (ou une fusion après une revue validée). Comptée dans le temps actif, pas en plus.
- **Attente de décision** (`decision_wait`, RG_26_09) : mesurée à la réponse, de la demande à la décision. Il y a trois sortes de demandes. Plan : de sa proposition à sa validation ou à son refus ; les plans déjà tranchés sont repris par la migration. Question d'une persona : une carte à choix, de son message à la réponse ; une question écrite sans carte ne se mesure pas. Revue : de la fin de la tâche, quand sa revue attend un humain, au renvoi ou à la validation. L'écran donne la moyenne sur la période, en tout et par sorte, et par lot.
- **Temps hors outil** (`manual`) : saisi par chacun, de 1 minute à 12 heures, sur l'un des 90 derniers jours, avec un libellé (réunion, essai sur banc), un projet et un lot facultatif. Chacun voit et retire les siennes ; un admin peut retirer celles des autres. Les autres comptes n'en voient que le total. Il compte dans le temps humain et dans le levier du lot.
- **Par lot** (RG_26_08, RG_26_10, RG_26_11) : lots de plan des 90 derniers jours ou encore ouverts, 40 au plus, sur toute leur durée et toute l'équipe ; la période de l'écran ne s'y applique pas. Charge estimée : la somme des `estimate_human_h` des tâches (une tâche estimée à 0 h ne compte pas). Levier : charge estimée ÷ temps humain du lot (actif, revue comprise, et hors outil), présenté comme une estimation et non mesuré sous une minute. Temps écoulé : de la première exécution à la dernière fin, ou jusqu'à maintenant si le lot n'est pas fini. Taux de reprise : tâches renvoyées par la revue (relecteur ou humain) ou relancées après un échec, sur les tâches lancées au moins une fois ; une tâche de résolution de conflit n'est pas une reprise.
- **Nouvelles règles de l'écran Consommation**, numérotées à la suite (portées dans la spec le 2026-12-21) : `RG_11_21` temps humain par type (actif dont revue, hors outil) et attente de décision moyenne par sorte ; `RG_11_22` saisie du temps hors outil, la sienne seulement, 1 min à 12 h sur 90 jours ; `RG_11_23` tableau par lot : tâches, charge estimée, temps humain, levier, temps machine et écoulé, reprises, attente de décision ; `RG_11_24` levier présenté comme une estimation, non mesuré sans estimation ou sous une minute de temps humain.

## Décisions prises pour le journal d'audit

- **Livraison** (choix du DP, 2026-12-21) : ce lot est le premier livré par une pull request ; chaque lot suivant aussi, sur sa branche `lot/<sujet>`. Le DP relit et fusionne ; plus de poussée directe sur `main` (consigne ajoutée à `CLAUDE.md`).
- **Ce qui est inscrit** : les actions que la spec envoie à l'audit (RG_03_21, RG_03_23, RG_04_13, RG_05_14, RG_07_12, RG_11_03, RG_12_04, RG_12_08, RG_12_28, RG_13_30, RG_15_05, RG_15_19, RG_15_22, RG_16_02, RG_16_04, RG_16_24 pour le réglage d'enrôlement, RG_17_21), et ce qui touche à la sécurité d'un compte sans y être nommé : création, mot de passe changé ou réinitialisé, lien de réinitialisation, sessions fermées, invitation relancée, révoquée ou acceptée, code d'enrôlement, machine modifiée ou révoquée, mise à jour et retour arrière demandés, publication et politique des releases. La liste complète est dans l'[API](api.md#journal-daudit-rg_28_10). Seules les actions réussies sont inscrites : un refus (400, 403, 409) ne laisse rien.
- **Pas inscrit** : les connexions et leurs échecs (le délai de RG_29_03 les freine déjà, et ils rempliraient le journal), les messages et exécutions, les gestes du cockpit lui-même (mise à jour faite d'office par la politique, fusion relancée seule) sauf la fusion réussie, inscrite au nom de qui l'a lancée.
- **Ce qu'une entrée garde** : l'heure, l'auteur (id et nom au moment de l'action : l'entrée survit à un changement de nom), l'adresse IP (derrière un proxy, `STT_TRUST_PROXY=1`), l'action, la cible (genre, id, libellé), une note, et l'état avant et après réduit aux champs qui changent ; une création ou une suppression garde l'état entier. Les comptes y figurent par leur nom, pas par leur id. Jamais de mot de passe, de jeton, de lien, de code d'enrôlement ni de condensat : les champs sont choisis route par route, et un filtre retire en plus tout champ au nom de secret. Un texte long (consignes d'une persona) n'y laisse que sa longueur. Le courriel n'y entre qu'à la création d'un compte et dans une invitation, où il est l'identifiant.
- **Fils privés lus par un admin** (RG_07_12) : inscrit la première fois, puis au plus une fois par heure et par fil, pour qu'un rafraîchissement ne remplisse pas le journal. Le fil de réunion d'un projet n'est pas privé.
- **Export de consommation** (RG_11_03) : la copie CSV se fait dans le navigateur, sur des données déjà affichées ; l'écran la déclare au serveur (`POST /usage/export`), qui l'inscrit. C'est une trace, pas une barrière.
- **Inscrit par la route** : une route déclare son action (`audit.route(garde, {...})`), l'état d'avant est lu une fois le compte vérifié, l'entrée est écrite à l'envoi d'une réponse 2xx. Une erreur du journal ne fait jamais échouer l'action. Table `audit_log`, migration 15, sans clé étrangère : rien n'efface une entrée, pas de purge pour l'instant.
- **Écran** : Configuration › Journal d’audit, admins seuls, en mode serveur (le prototype hors serveur n'a pas de journal et le dit). Filtres par famille d'actions, auteur et texte, 50 entrées par page, détail avant → après dans la ligne (replié au-delà de deux champs), nouvelles entrées en direct (`audit.created`, aux admins), copie CSV des entrées affichées.

## Décisions prises après W9

- **Dossier du runner** (demandé par le DP, 2026-12-20) : un chemin standard, le même d'une machine à l'autre, `~/.stt-cockpit/runners/<nom du runner>/<projet>` (clone nu `repo.git`, worktrees `wt/`, `fusion/`), au lieu de `stt-projets/` sous le répertoire d'où le runner était lancé. Le dossier du projet porte son identifiant, stable, et non son nom affiché. Les exécutions hors projet travaillent dans `_hors-projet`, qu'aucun identifiant de projet ne peut prendre. Le dossier est choisi au premier démarrage d'après le nom du runner (`--name`, sinon le nom de la machine ; caractères hors `[A-Za-z0-9._-]` remplacés par `-`) et gardé dans la configuration (`workdir`) : renommer le runner ne déplace pas ses projets. `--workdir` le change. Les anciens dossiers `stt-projets/` peuvent être supprimés : les branches sont sur le dépôt distant, et le runner reclone ce qu'il lui faut.
- **Chemin local des projets** (demandé par le DP) : le runner annonce son dossier dans `hello` (`workdir`, avec `~` à la place du dossier personnel, pour ne pas exposer le nom du compte). Le cockpit montre le chemin du projet sur chaque machine, `<workdir>/<projet>`, dans le formulaire de création (il suit l'identifiant saisi), dans la vue d'ensemble du projet, et celui de chaque worktree dans l'onglet Worktrees. Champ facultatif ajouté au protocole 3, qui n'a pas encore été publié : pas de nouvelle version de protocole ; un runner qui ne l'annonce pas est signalé « à mettre à jour ».
- **Icône de l'application de bureau** (signalé par le DP) : l'icône provisoire (deux carrés) est remplacée par le logo du cockpit dans toutes les tailles (Linux, `.ico`, `.icns`) ; la fenêtre la porte (vérifié sous X11 : `_NET_WM_ICON` en 256 × 256). Sous WSL, l'application passe GTK en X11 pour que WSLg affiche cette icône, et coupe le rendu DMA-BUF de WebKitGTK.
- **Planète de l'écran de connexion** (demandé par le DP) : la planète est entière et bien visible, entre le logo et le titre, mesurés dans la page. Avant, son centre sortait du cadre. Glisser sur elle la fait tourner sur son axe et l'incline, avec de l'inertie ; au doigt, seul le glissement horizontal la tourne, la page défile toujours. La rotation lente reprend ensuite, et l'inclinaison revient au repos après quelques secondes. Sans animation (`prefers-reduced-motion`), elle tourne au fil du geste, sans élan.
- **Prompt commun sans nom en dur** : `_commun.md` ne nomme plus Frédéric ni Camille. Le DP est la personne qui écrit dans le fil ou le superviseur du projet ; la cheffe ou le chef de projet se lit dans le tableau de l'équipe, tiré des personas actives. L'en-tête d'une tâche décrit est celui qu'envoie vraiment le cockpit (`# Tâche T12 · titre`), et le commit et la poussée sont faits par le cockpit.
- **Délai après des échecs de connexion** (RG_29_03) : à partir du 5e échec, par compte et par adresse IP, 30 s doublées à chaque échec, 15 min au plus. Pendant le délai, le serveur répond 429 sans vérifier le mot de passe, ni calcul coûteux, ni indice ; le 5e échec l'annonce déjà. Une connexion réussie remet le compte et l'adresse à zéro ; un compteur sans échec depuis une heure est oublié. En mémoire : un redémarrage efface les compteurs. `STT_TRUST_PROXY=1` derrière un proxy inverse.
- **Routage selon les modèles** (RG_30_16, RG_22_12) : une machine qui annonce sa liste de modèles pour un moteur, sans celui de la persona, ne reçoit pas ses exécutions (abonnement Vibe trop juste, par exemple). Une machine qui n'annonce rien reste éligible : on ne sait pas. Un alias annoncé vaut pour le nom complet qui le contient comme segment (`opus` pour `claude-opus-4-1`). Une exécution en file dit ce qu'elle attend (`waiting`, migration 14), affiché sous l'en-tête du fil.
- **Une commande pour tout recompiler** : `npm run build:all` (runner en release, serveur regroupé, Node embarqué, paquet de l'application selon le système ; `--install` remplace le `stt-runner` du PATH). `desktop:dev` et `desktop:build` refont le serveur regroupé, qui restait sinon celui d'avant la mise à jour du dépôt (runner en protocole 3 refusé par un serveur embarqué en protocole 2).
- **Ré-enrôlement** : un code `--join-token` remplace le jeton de machine d'un enrôlement précédent ; la machine garde son identité.
- **Journal du runner** (demandé par le DP) : chaque demande (`run.start`) et chaque réponse (`run.ended`), les fusions et les arrêts, à l'heure locale, sous la cible `journal`. Masqués : la personne derrière la tâche (nom, prénom seul, courriel), toute adresse de courriel, les secrets reconnaissables et le dossier personnel des chemins. Le masquage ne peut pas deviner un nom d'utilisateur que le runner ne connaît pas, cité librement dans une demande. Pas de prompt système ni de flux d'exécution : seulement la demande et la réponse, abrégées au-delà de `journal_max` (4 000 caractères).

## Décisions prises en S5 et W9

Mode d'emploi : [runner-releases.md](runner-releases.md).

- **Publication par import depuis GitHub** (choix du DP) : la CI construit et signe sur une étiquette `runner-v<version>` (`.github/workflows/runner.yml`) ; le cockpit télécharge le manifeste et sa signature, les vérifie, et ne garde qu'eux. Les runners téléchargent leur binaire chez GitHub. Adresse réglable (`STT_RUNNER_RELEASES_URL`).
- **Signature** (RG_23_02, RG_23_05, RG_23_08) : ed25519 sur le manifeste, octet pour octet (format 1 : version, protocole, date, et par cible l'adresse, la taille et le SHA-256), dans `manifest.json.sig`. Les clés publiques (courante, puis suivante) sont dans `pack/config/runner-release-keys.txt` : embarquées par le runner à la compilation, lues par le serveur. La clé privée n'existe que dans le secret `RUNNER_SIGNING_KEY` et sur le poste du DP ; `scripts/runner-release.mjs keygen` refuse de l'écrire dans le dépôt. Crates : `ring` (déjà tirée par rustls) plutôt que `ed25519-dalek`, `ureq` pour le téléchargement.
- **Le runner se relance lui-même** (choix du DP), au lieu de passer par le gestionnaire de service (RG_23_06) : `exec` sous Linux et macOS (même processus, donc sans conflit avec systemd ou launchd), nouveau processus sous Windows. Remplacement par renommage (`stt-runner.prev`), sans `self-replace`. Avant de basculer, le nouveau binaire est lancé avec `--version` et doit annoncer la version attendue.
- **Période probatoire** (RG_23_07) : retour seul à `stt-runner.prev` sans connexion sous 2 minutes ou après plus de 3 démarrages ; sa durée (5, 10 ou 30 min) est un réglage de la politique. Une version quittée (échec ou retour arrière) n'est plus proposée d'office à la machine ; *Mettre à jour* la force.
- **Promotion à la main** (choix du DP) : pas de passage automatique en stable après 24 h (RG_23_03). Une rc ne se promeut pas, car sa signature porte son numéro et le cockpit ne signe rien : on publie la version finale.
- **Politique de mise à jour** (réglage `releases.policy`) : automatique ou non, fenêtre immédiate, en heures creuses (22 h à 6 h, heure du serveur) ou manuelle, drain (30 minutes au plus, puis arrêt propre des exécutions restantes), durée de la période probatoire. *Déployer maintenant* ignore la fenêtre. Une machine en cours de mise à jour ne reçoit ni exécution ni fusion ; une mise à jour sans nouvelles depuis 45 minutes est tenue pour échouée.
- **Protocole runner v3** : `hello` annonce la cible, la version gardée en `.prev` et si le runner sait se mettre à jour (`updates`) ; nouveaux messages `update.offer`, `update.rollback` et `update.status`. Le serveur accepte encore le protocole 2 (RG_22_06) : ces runners se réinstallent une fois à la main, l'écran le dit.
- **Cible annoncée** : celle des releases. Un runner compilé depuis les sources avec la glibc annonce la cible musl, dont le binaire statique tourne sur toute distribution ; un runner Windows compilé avec MinGW annonce la cible MSVC.
- **Notifications** : publication et retrait aux autres admins (l'auteur voit le résultat à l'écran), échec d'une mise à jour ou retour seul en arrière aux admins (`release.echec`), retour arrière demandé depuis le cockpit en simple avertissement (`release.retour`).
- **Pas encore fait** : signature Apple et Microsoft des binaires du runner. Le journal d'audit des publications, promotions et retours arrière est fait depuis (voir [journal d'audit](#décisions-prises-pour-le-journal-daudit)).

## Décisions prises en W8

- **Mistral Vibe** (après W8, à la demande du DP) :
  - Modèles : Vibe n'annonce plus d'office `mistral-large-4-0`, que l'abonnement de Frédéric refuse ; chaque machine déclare ses modèles (`stt-runner --models vibe=…`, section `[models]` de sa configuration), annoncés au cockpit à la connexion. Sans déclaration, rien n'est annoncé et la persona garde le modèle actif de Vibe.
  - Coût : un CLI qui déclare 0 $ pour des tokens consommés est au forfait d'un abonnement (`cost_source: forfait`, RG_26_04). L'équivalent API est calculé d'après `pricing.yaml` si le modèle y a un tarif, sinon l'écran dit « abonnement » au lieu de 0,00 $. Cet équivalent compte aussi dans le budget du jour en dollars.
  - Couleur : Vibe passe au jaune de Mistral (`#ffd800`, `#d9a800` en thème clair), loin de l'orange de Claude.

- **Écran Consommation branché**, sur le projet courant ou sur tous les projets visibles (choix du DP) : tokens, équivalent coût, part du cache, temps machine et temps humain actif ; tokens par jour et par moteur sur 30 jours ; par persona avec le budget du jour ; par utilisateur, par projet, par machine. La période (aujourd'hui, 7 ou 30 jours) se choisit sans requête : le serveur renvoie 30 jours locaux d'un coup. L'écran se met à jour à la fin de chaque exécution, et toutes les minutes.
- **Ce que chacun voit** (RG_28_04) : les totaux de l'équipe sur les projets qu'il voit (membre, superviseur, ou tous pour un admin) et sa propre part ; le détail par utilisateur est réservé aux admins. « Tous les projets » d'un admin comprend aussi les fils hors projet.
- **Équivalent coût** (RG_26_02, RG_26_03) : celui que rapporte le CLI (`cost_source: reported`), sinon calculé d'après `config/pricing.yaml` à la fin de l'exécution (`computed` : entrée hors cache, cache lu, cache écrit et sortie à leur prix, à défaut celui de l'entrée), sinon inconnu. Les tarifs du pack sont presque tous vides : l'écran compte les exécutions sans prix et renvoie vers ce fichier, plutôt que d'afficher 0 $.
- **Budgets du jour** (RG_26_12) : ceux de la fiche, toutes exécutions de la persona confondues, sur le jour du serveur, comme les alertes à 80 % et 100 % du lot S4. L'écran ne coupe rien lui-même.
- **Temps humain actif mesuré** (RG_26_05, choix du DP) : un battement toutes les 15 s si l'onglet est visible et qu'il y a eu une saisie ou un clic dans la minute, imputé au projet courant ; le serveur ajoute le temps écoulé depuis le battement précédent du compte, 15 s au plus, et ignore un battement en double (deux onglets). Gardé par compte, projet et heure (migration 11), ramené au jour local de chacun, et présenté comme une estimation. Les types `review`, `decision_wait` et `manual`, le levier (RG_26_10) et le taux de reprise (RG_26_11) sont venus avec le [lot indicateurs](#décisions-prises-pour-les-indicateurs).

## Décisions prises en W7

- **Écrans Personas et éditeur branchés.** Liste du serveur (actives, archivées, par moteur), ajout, modification, duplication, archivage, réactivation, import, export, configuration par défaut. Les modèles de rôle, les prompts et la réserve de prénoms viennent du pack du serveur (`/personas/catalog`), plus de la démo.
- **Version** (RG_30_14) : elle suit ce que reçoit le CLI, comme le dit le schéma de la fiche. Changer le prénom, le rôle, le prompt, les consignes, le moteur ou le modèle donne la version suivante, donc une nouvelle session au message suivant ; changer l'effort, les bornes, l'accès, le placement, le relecteur, le budget ou l'icône garde la version et la session. Chaque enregistrement garde la fiche qu'il remplace (historique, migration 10), visible dans l'éditeur : c'est ce qui tient « chaque enregistrement crée une version ». Le bouton de l'éditeur annonce la version qu'aura la fiche.
- **Consignes propres** : nouveau champ `consignes` du schéma (4 000 caractères), ajouté après le prompt du rôle. Le prompt système met le prompt du rôle au nom de la persona (le titre du pack portait le prénom d'origine : une Zoé créée sur le modèle de développeuse recevait « # Léa, développeuse »), et le tableau de l'équipe des règles communes est tiré des personas actives. L'éditeur montre le prompt assemblé par le serveur, fiche en cours d'édition comprise.
- **Règles entre fiches**, vérifiées par le serveur : prénom, id et alias uniques, casse et accents ignorés, archivées comprises (RG_30_08) ; relecteur : une autre persona active (RG_30_17) ; prompt présent dans le pack ; chemins relatifs au dépôt. Le prénom d'un utilisateur reste un refus de l'éditeur seulement (RG_30_09).
- **Modèles proposés** (RG_30_16) : ceux qu'annoncent les machines éligibles au placement choisi, d'après la sonde du runner, plus « Défaut du CLI ». Codex et Antigravity n'annoncent pas encore leurs modèles : l'éditeur le dit et laisse saisir un nom (« Autre modèle… ») ; un modèle qu'aucune machine éligible n'annonce est signalé, sans bloquer.
- **Cheffe de projet** (RG_30_13) : lu par projet. Plusieurs personas actives peuvent tenir le rôle (« cheffe » ou « chef de projet ») ; chaque projet en a une dans son équipe (W4). La seule cheffe de projet active ne s'archive pas et garde son rôle.
- **Archivage** (RG_30_15) : refusé tant que la persona a une exécution en file ou en cours, avec ce message ; on archive à la fin. La configuration par défaut « Tout remplacer » laisse active une persona qui travaille encore et le dit.
- **Import et export** (RG_30_03) : le serveur lit et écrit le YAML (un document par fiche, sans état) ; l'import s'analyse puis s'applique d'un bloc, rien n'est enregistré si une fiche est invalide. L'export se copie ou se télécharge.

## Décisions prises en W6

- **Écran Machines branché.** Le parc du serveur : système, moteurs d'après la dernière sonde du runner (un moteur indisponible est barré, avec sa raison), labels, version du runner et de git, rattachement, réservation, slots occupés, état, dernière visite d'une machine hors ligne. Le menu ouvre la fiche du runner, la modification (nom, slots, labels), copie l'UUID et révoque. Le canal et la mise à jour des runners viendront avec les releases (S5, W9) : l'écran ne les montre pas encore.
- **Enrôlement depuis l'écran** (RG_31_06) : nom de la machine et rattachement, puis le code et la commande à lancer, avec `--discover` quand le serveur écoute sur le réseau local, `--server <adresse>` sinon ; si la page est ouverte en local (`localhost`), l'écran prévient qu'il faut donner l'adresse du serveur sur le réseau. La fenêtre attend le runner et confirme son arrivée. Le rattachement choisi est gardé avec le jeton (migration 9) et appliqué à la première connexion de la machine.
- **Enrôlement par les utilisateurs** (RG_28_06) : fermé par défaut, ouvert par un admin dans Utilisateurs et accès › Authentification (réglage `user_enroll`, table `settings`). Un utilisateur enrôle alors depuis Mon compte, et la machine lui est toujours rattachée. Renommer, rattacher, réserver et révoquer restent aux admins (RG_28_07). Cela tranche la question ouverte de la spec.
- **Rattachement et réservation** : une machine rattachée n'est pas réservée par défaut (l'autre question ouverte) ; la réservation se coche ensuite, et détacher une machine la lève (RG_31_05). Le serveur valide nom, slots (1 à 64), labels (20 au plus, sans espace) et compte rattaché (actif).
- **Révocation** : la clé du runner ne sert plus, sa connexion est fermée et la machine quitte tous les écrans ouverts (`machine.removed`). Avant de révoquer, l'écran nomme les personas placées sur cette machine.
- **Mon compte › Mes machines** : les machines rattachées au compte, leur état et leurs slots ; la fiche du runner s'ouvre de là comme du menu de l'icône de l'application de bureau, avec les tâches du compte qui y tournent.

## Décisions prises en W5

- **Écrans Utilisateurs et accès, et Mon compte, branchés.** L'admin voit les comptes du serveur (rôle, méthode de connexion, machines, dernière connexion, sessions ouvertes, état) et les invitations en attente ; il change un rôle, suspend, réactive, génère un lien de réinitialisation, ferme les sessions d'un compte, invite, relance ou révoque une invitation.
- **Invitations et liens de réinitialisation** (RG_29_04, RG_29_05, ajouts au serveur, migration 8) : liens à usage unique valables 72 h, dont le serveur ne garde que le condensat ; le lien n'est montré qu'une fois, à sa création (« Relancer » en crée un autre et rend l'ancien inutilisable). Sans SMTP, l'admin le transmet lui-même. Le lien (`#invitation/<jeton>`, `#reinitialisation/<jeton>`) est retiré de l'adresse dès l'ouverture ; la page dit pour qui il est. Un admin déjà connecté qui l'ouvre peut revenir au cockpit sans être déconnecté ; accepter une invitation ouvre la session du nouveau compte.
- **Droits** (RG_28_16) : le serveur valide rôle et état, refuse qu'on retire ses propres droits et garde un admin actif. Suspendre ferme les sessions et les événements en direct du compte, qui revient aussitôt à l'écran de connexion ; changer le rôle ferme ses événements en direct, la page se reconnecte et relit tout avec ses nouveaux droits.
- **Mot de passe** : 12 caractères au minimum côté serveur aussi (RG_29_02, il en demandait 10). Changer le sien ferme ses autres sessions ; « Fermer mes autres sessions » le fait à la demande (RG_29_14).
- **Mon compte** : nom enregistré sur le serveur ; l'e-mail, identifiant de connexion, n'y change pas, et le prototype n'a pas d'équivalent serveur au nom d'utilisateur. Avatar, couleur et préférences d'affichage restent propres au navigateur. L'activité (six mois) vient du serveur, sans l'historique simulé de la démo ; le temps humain, que le serveur ne mesure pas, n'est pas montré.
- **Pas encore** : SSO Google et GitHub, inscriptions libres. La carte Authentification le dit en mode serveur. Le délai après des échecs de connexion (RG_29_03) et le journal d'audit (RG_28_10) sont faits depuis.

## Décisions prises en W4

- **Écrans Projets et Projet branchés** : liste (actifs, archivés), création et gestion (nom, description, dépôt, branche principale, superviseur pour un admin, membres, équipe de personas), archivage, restauration, suppression par un admin ; vue d'ensemble, kanban du projet, worktrees, explorateur du dépôt. Une erreur du serveur s'affiche sous le champ qu'elle concerne (dépôt, identifiant, branche…).
- **Ajouts au serveur** : description d'un projet (migration 7, 200 caractères au plus) ; annuaire des comptes actifs pour les superviseurs (`/users/directory`, sans e-mail), puisque `/users` reste aux admins ; commits du dépôt (`/repo/commits` : toutes les branches, une branche, ou ce qu'elle a d'avance sur la principale) et diff d'une branche (`/repo/diff`) pour l'explorateur.
- **Explorateur par dossier** : le serveur lit son clone dossier par dossier ; l'arborescence se charge à l'ouverture de chaque dossier, les dossiers menant au fichier affiché s'ouvrent d'eux-mêmes. Sur une branche de travail, les fichiers ajoutés ou modifiés sont marqués, et le fichier affiché montre ses différences avec la principale (partie du diff de la branche). « Relire » oublie ce qui a été lu du dépôt.
- **Worktrees** : ceux des tâches en service (ni terminées ni annulées) ; le serveur les retire après la fusion, et ne propose pas de les supprimer à la main. « Explorer » ouvre la branche, « Voir la tâche » sa fiche.
- **Vue d'ensemble** : les livrables par persona viennent de son périmètre (`paths`) et de son accès, plutôt que d'un tableau fixe ; « branches de travail » : celles des tâches qui ont des commits pas encore fusionnés.
- **Création** : le dépôt n'est plus « initialisé » par le cockpit ; il doit exister. Juste après la création, l'interface demande ses branches au serveur et prévient si le serveur ne le joint pas. La cheffe de projet reste exigée dans l'équipe par l'interface, comme dans le prototype ; le serveur refuse seulement le cadrage sans elle.
- **Requêtes sans corps** (GET, DELETE) : plus d'en-tête `content-type`, que le serveur refusait sur un DELETE.

## Décisions prises en W3

- **Kanban et fiches branchés** : lots, tâches, colonnes et filtres viennent du serveur et suivent ses événements ; une tâche d'un lot inconnu (plan tout juste validé) fait relire le kanban du projet. « À faire » dit si la tâche est prête ou ce qu'elle attend ; « Bloqué ou annulé » distingue l'échec, la tâche bloquée et l'annulation. La charge des lots est l'estimation humaine du plan.
- **Fiche d'une tâche** : critères d'acceptation, dépendances, corrections demandées ou raison du blocage, rapport de fin de tâche (tests, questions ouvertes), branche, worktree, état de la fusion et sa note (conflits, sortie de la vérification), diff de la branche (`/tasks/:id/diff`), historique tiré des dates de la tâche. Les gestes sont ceux du serveur : relancer (avec une autre persona au besoin, RG_25_09), valider la revue (membre) ou valider et fusionner (superviseur, admin), fusionner une revue validée, relancer une fusion refusée, demander une reprise avec des corrections, annuler, clore à la main (superviseur, admin). « Démarrer » n'existe plus : une tâche prête part d'elle-même.
- **Reprise demandée par un humain** (RG_25_08, ajout au serveur) : `POST /tasks/:id/review {action: "rework", note}`. La tâche repart (même branche, même fil, donc même session) avec les corrections dans son prompt, et sa tâche de revue repassera. Une approbation de la persona relectrice qui arrive après la validation humaine ne la défait plus.
- **Fil d'exécution d'une tâche** : il s'ouvre depuis la fiche (« Ouvrir le fil ») dans l'écran Équipe, en lecture seule ; il n'est listé parmi les fils que tant qu'il est ouvert, et ses messages ne sont lus qu'à l'ouverture. Seul le compte qui a lancé la tâche le voit, comme le serveur le veut.
- **Ordre des réponses** : la réponse d'une requête arrive parfois après l'événement qui la suit (fusion déjà refusée, exécution déjà arrêtée) ; l'interface garde la version la plus récente de la tâche (`updated_at`).
- **Dépôt relu dès qu'une branche est poussée** : la fin d'une tâche qui a poussé sa branche marque le clone du serveur à relire, et une référence absente le fait relire une fois ; le diff d'une revue montre donc tout de suite le dernier commit.
- **Barre d'état** : en mode serveur, elle montre les tâches lancées par le compte qui tournent sur une machine (`run_machine`, ajouté aux tâches) ; une tâche choisie s'ouvre dans le kanban.

## Décisions prises en W2

- **Écran Équipe branché** : la liste de l'équipe, les fils (réunion, fils privés, cadrages), les messages, l'envoi, les cartes de décision, les plans et « Attend ta réponse » viennent du serveur. Les fils d'exécution des tâches n'y sont pas : ils s'ouvriront depuis le kanban (W3). Un admin, qui peut lire tous les fils, ne voit ici que les siens et la réunion, comme dans le prototype.
- **Mêmes clés que le prototype** : chaque fil du serveur prend la clé `<projet>/reunion`, `<projet>/<compte>:<persona>` ou `…#<sujet>` pour un cadrage ; les écrans existants s'en servent sans être réécrits. Un fil privé ou la réunion n'est créé sur le serveur qu'au premier message.
- **En direct** : texte de la persona pendant l'exécution (blocs `text` du runner), exécution en file ou en cours dans l'en-tête et dans la liste de l'équipe, arrêt depuis l'en-tête (`POST /runs/:id/cancel`), messages des autres membres en réunion, réponses aux cartes. Un état « en file » arrivé après coup (réponse d'une requête) ne fait pas revivre une exécution finie.
- **Lu et non lu** : jusqu'où chaque fil a été lu est gardé avec l'état de l'interface, dans le navigateur ; un fil vu pour la première fois dans un navigateur est tenu pour lu.
- **Compléments du serveur** : la liste des fils d'un projet donne le nombre de messages, le dernier, et les exécutions en cours (`active_runs`) ; un message sans mention dans un fil de projet sans persona (la réunion) va à la cheffe de projet (RG_30_13, RG_25_01) ; `!high` seul, sans mention accrochée, vaut pour les personas visées et sort du prompt (RG_21_01, comme dans le prototype) ; en réunion, c'est la personne dont le message a produit le plan qui en décide (`requested_by`, RG_25_03) ; `POST /sujets/:id/cadrage` rend le fil complet ; `GET /usage/me` donne « Ma consommation du jour ».
- **Consommation du jour** : exécutions finies du compte depuis minuit, d'après le serveur (tokens, coût, temps machine, nombre d'exécutions). Le temps humain du prototype (frappe dans le composer) n'est pas mesuré par le serveur : la carte montre le nombre d'exécutions à sa place.
- **Visionneuse** : un document désigné par une carte du cockpit (livrable) est lu dans le clone du serveur (`/repo/file`) ; le bouton « Ouvrir dans l'explorateur » attend le branchement de l'écran Projet.

## Décisions prises en W1

- **Deux modes, un seul fichier d'interface.** Servie par un serveur du cockpit (`/api/v1/info` répond), l'interface passe en mode serveur : vrais comptes, données de l'API, événements en direct. Ouverte ailleurs (fichier, artefact) ou avec `?demo` dans l'adresse, c'est la démo du prototype, inchangée. `web/server.js` porte le transport (jeton, requêtes, WebSocket et reconnexion), `web/app.js` le branchement.
- **Rien du serveur n'est gardé dans le navigateur**, sauf le jeton de session et les préférences d'affichage (`stt-cockpit-serveur-v1`) ; la démo garde ses propres données sous sa clé. Après une coupure des événements en direct, l'interface recharge tout, car des événements ont pu se perdre.
- **Écrans pas encore branchés** : en mode serveur, ils montrent un panneau d'attente au lieu des données fictives de la démo.
- **Comptes** : connexion par e-mail et mot de passe. Le serveur n'a encore ni SSO ni inscription libre : ni boutons SSO ni « S'enregistrer » en mode serveur. Serveur vierge : la page crée le premier compte, admin.
- **Correspondances** : les objets du serveur sont traduits dans les formes du prototype (sujets, projets, personas, notifications), pour que les écrans existants les affichent sans être réécrits. L'état d'un sujet, ce qui attend la personne et l'historique viennent du serveur.
- **Barre d'état de l'application de bureau** : en mode serveur, elle montre les runners rattachés au compte ; ses tâches en cours viendront avec le branchement du kanban. Les vérifications de `desktop/e2e` ouvrent la démo (`?demo`) pour garder leurs données.

## Décisions prises en S4

- **Table `notifications`**, une ligne par compte destinataire : la lecture est propre à chaque compte (RG_35_02). Le public est calculé à l'événement ; un compte inactif, ou qui ne voit pas le projet, ne reçoit rien (RG_35_01). Envoi en direct au seul destinataire (`hub.sendTo`), sans la règle « les admins reçoivent tout » des autres événements. Gardées 30 jours, 200 au plus par compte (purge horaire et à chaque ajout).
- **« Membres du projet »** : le superviseur et les membres. Un admin qui n'en fait pas partie ne reçoit pas chaque événement d'un projet ; il garde les siens (budgets, machines).
- **Événements ajoutés au tableau de la spec** : `fusion.a-faire` (la revue validée par un membre attend le superviseur, qui ne lit pas forcément le fil où elle a été validée) et `tache.terminee` pour les tâches de plan terminées sans fusion. Pas de « Terminé » pour une demande directe : elle se suit dans son fil privé, et seul son échec notifie, la personne qui l'a faite.
- **Inscriptions et releases** : aucune notification tant que le serveur n'a ni inscription en libre-service ni releases de runners (lot S5).
- **Budget** (RG_26_12) : après chaque exécution, part du budget du jour de la persona, en tokens ou en équivalent dollars, la plus haute des deux ; seuils 80 % et 100 %, une notification par seuil, par persona et par jour (clé de déduplication). Public : les admins et les comptes des projets actifs dont la persona est dans l'équipe. Le dépassement ne coupe rien : aucune règle de la spec ne le demande.
- **Machines** (RG_35_05) : signalées hors ligne quand elles ne sont pas revenues trois battements après la coupure (45 s par défaut) ; une connexion ouverte mais muette depuis trois battements est fermée (code 4408) et signalée. Retour signalé à la reconnexion, seulement si l'absence l'avait été. Le runner simulé des tests bat désormais comme le vrai.
- **Cartes** : celles des personas sont extraites des blocs ```` ```card ```` à la réception de la réponse et gardées nettoyées dans `meta.cards` (le texte reste tel quel) ; celles du cockpit sont publiées dans le fil qui suit le lot. Une seule réponse par carte, en base (`card_answers`), avec qui, quoi et quand. `choose` écrit le texte au nom de qui répond (préfixé de la mention dans le fil de réunion), ce qui fait répondre la persona ; `merge` valide la revue (membre), ou fusionne directement (superviseur, admin), ou fusionne une revue déjà validée. `goto` et `open-doc` ne font que naviguer et ne s'enregistrent pas.
- **Carte « revue prête »** : quand un humain peut valider, c'est-à-dire après l'approbation de la persona relectrice, ou tout de suite si le plan n'a pas de tâche de revue. La notification « revue demandée » part, elle, dès que la tâche est livrée.
- **Prompt commun** (RG_34_09) : il décrit les formats rendus et les cartes de décision, avec leur liste fermée d'actions. Le cadrage invite la cheffe de projet à poser ses questions avec une carte de choix (RG_36_07).
- **Restent pour le lot W** : la cloche, le panneau et l'alerte éphémère (RG_35_02 à 04) dans l'interface, qui affiche aujourd'hui les notifications simulées du prototype.

## Décisions prises en D

Détail dans `docs/desktop.md`.

- **Node en sidecar** plutôt qu'un exécutable autonome (SEA) : le serveur garde son TypeScript, `node:sqlite` et ses tests ; esbuild en fait un seul `server.mjs` (2,5 Mo), Node est téléchargé et vérifié (SHA-256) par `npm run desktop:prepare`.
- **Deux écoutes, une instance** : HTTP sur 127.0.0.1 pour la fenêtre de l'application, HTTPS sur le réseau local pour les runners et les autres postes. Pas de HTTP en clair hors de la machine.
- **TLS auto-signé épinglé** : certificat créé par l'application, réutilisé ; l'empreinte voyage dans le code d'enrôlement `stt1.<jeton>.<empreinte>`. Code partagé par le runner et l'application dans `crates/stt-net` (vecteur de test commun avec `server/src/lan.ts`).
- **Découverte mDNS** (`_stt-cockpit._tcp`) : le runner lancé avec `--discover` retrouve le serveur au démarrage et après une perte de connexion ; il ne garde que celui dont l'empreinte correspond.
- **Pare-feu** : règles posées par l'installeur Windows (élevé, profils Privé et Domaine), invite système sous macOS, polkit sous Linux à la demande. L'application vérifie l'état sans élévation et ne demande l'autorisation que sur un clic.
- **Arrêt lié à l'application** : le serveur s'arrête quand son entrée standard se ferme (`STT_STOP_ON_STDIN_CLOSE`), y compris si l'application plante.
- **Commandes de l'application réservées à son interface locale** : les pages servies par un serveur n'ont que `core:default`.
- **Hors ligne** : l'interface `web/` embarque ses bibliothèques et ses polices (`web/vendor`, `npm run vendor:web`), aux versions corrigées des failles connues (Vue 3.5.48, js-yaml 4.3.3, marked 18, DOMPurify 3.5.1, Mermaid 13, Temml 0.14, three.js r128). Un test refuse toute ressource externe.
- **Mise à jour de l'application** (décidé le 2026-12-19) : option A, publications GitHub du dépôt ; installation à la fermeture (depuis le lot D3 : quand on quitte l’application, fermer la fenêtre la laissant dans la barre d’état) ; signature Apple et Windows. Voir `docs/desktop.md`.

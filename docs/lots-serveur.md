# Extension du serveur : lots

Décision du 2026-12-19 : étendre d'abord le serveur aux objets du prototype (projets, sujets, plans, tâches, git, notifications), puis brancher l'interface écran par écran. La spec (tab « Harness multi-personas ») fait foi pour les règles ; ce fichier dit où en est leur mise en œuvre.

| Lot | Contenu | Règles | État |
|---|---|---|---|
| S1 | Projets, équipe de personas, membres ; sujets, fil de cadrage avec la cheffe de projet ; fils rattachés à un projet ; fil de réunion | RG_33_01 à 04, RG_33_10, RG_36_01 à 06, RG_36_09, RG_36_10 | fait |
| S2 | Plans (proposés par la cheffe de projet, validés), lots, tâches, kanban, dépendances ; demandes directes devenues tâches ; état « en réalisation » d'un sujet | RG_25_xx, RG_33_11, RG_33_13, RG_36_05 (réalisation), RG_36_07, RG_36_08, RG_36_10 (tâches ouvertes) | fait |
| S2b | Sortie structurée native des harnesses pour les plans et rapports (protocole runner v2, `output_schema` par exécution) à la place de l'extraction du bloc JSON | RG_25_02, RG_25_06 | à faire |
| S3 | Worktrees et branches par tâche, livrables commités, revue et fusion, clone en lecture seule pour l'explorateur ; protocole runner v2 (`worktree.prepare`, `merge`) | RG_33_05 à 09, RG_33_12 | à faire |
| S4 | Notifications (assignation, plan validé, revue), cartes de décision et de revue dans les fils | RG_36_02 (notification), RG_36_08 (notification), cartes | à faire |
| S5 | Releases des runners, déploiement, épinglage | RG_23_xx | à faire |
| W | Branchement du prototype sur l'API, écran par écran (connexion, accueil et sujets, projets, fils, personas, machines, consommation, puis le reste au fil des lots) | — | à faire |

Les points d'accroche laissés par S1 (`Sujets.attachedLots()`, `Sujets.openTasks()`) sont branchés par S2 sur les tables `lots` et `tasks`.

## Décisions prises en S1

- **Une session de CLI par fil.** Les sessions étaient gardées par (persona, compte). Avec les projets, une persona aurait mêlé les contextes de deux dépôts, et le fil de cadrage (« distinct du fil privé habituel », RG_36_06) aurait partagé la session du fil privé. Clé : (persona, compte, fil, version de la fiche, fournisseur).
- **Fils.** `direct` : fil privé d'un compte avec une persona de l'équipe, un seul par couple ; `reunion` : fil commun du projet, un seul, lu et écrit par tous ses membres ; `cadrage` : fil privé de la personne assignée à un sujet, avec la cheffe de projet. Les fils hors projet (avant S1) restent pour compatibilité.
- **Mention refusée.** Une mention hors équipe (RG_33_04) ou inconnue ne fait pas répondre la persona du fil à la place : seul un message sans mention lui revient.
- **Cheffe de projet** : la persona de l'équipe dont le rôle est « cheffe de projet ».
- **Corps vide.** Un `POST` sans corps est accepté même avec `content-type: application/json` (clients Tauri et navigateur).

## Décisions prises en S2

- **Plans et rapports extraits du dernier bloc ```json de la réponse**, validés contre `pack/schemas/plan.schema.json` et `report.schema.json`. Un plan non conforme ou dont une tâche sort de l'équipe est signalé dans le fil, sans rien créer. La sortie structurée native des harnesses viendra en S2b.
- **La cheffe de projet reçoit l'état du projet** (équipe et bornes d'effort, relecteurs, lots ouverts, schéma du plan) dans chaque message d'un fil du projet, sauf ses demandes internes (comptes rendus de tâche).
- **Validation** (RG_25_03) : la personne du fil, le superviseur du projet ou un admin ; le plan peut être amendé (`plan` dans le corps), revalidé contre le schéma et l'équipe (dépendances absentes, doublons, cycles). Le temps de réponse est mesuré. Un plan issu d'un cadrage forme le lot « Sujet · titre » et fait passer le sujet en réalisation.
- **Dispatcher** (RG_25_04) : une tâche est prête quand ses dépendances sont terminées ; une persona n'a qu'une tâche de plan en cours à la fois, tous projets confondus. L'effort demandé est ramené dans les bornes de la persona.
- **Revue** (RG_25_08) : une tâche dont `needs_review` est vrai passe « en revue » à la fin ; la tâche confiée au relecteur de sa persona (`review_by`) qui en dépend démarre alors. Verdict `approved` : la tâche relue est terminée. `changes_requested` : elle repart dans son fil avec les remarques, et la tâche de revue revient « à faire ».
- **Rapport manquant ou non conforme** (RG_25_09) : la tâche est bloquée ; le superviseur, un admin ou la personne qui a validé le plan la relance, éventuellement sur une autre persona de l'équipe.
- **Compte rendu** (RG_25_06, RG_25_07) : chaque rapport part à la cheffe de projet dans le fil d'origine du plan, avec l'avancement du lot.
- **Fil par tâche.** Une tâche s'exécute dans un fil `tache` qui lui est propre : une relance ou une correction reprend la même session de CLI.
- **Demandes directes** (RG_33_13) : un message à une persona autre que la cheffe de projet, dans un fil privé du projet, crée une tâche du lot « Demandes directes » (codes D1, D2…), en cours le temps de l'exécution, avec sa consommation.
- **Sujets** : clore un sujet aux tâches ouvertes demande `confirm` ; un sujet dont un plan a été validé ne s'abandonne plus.

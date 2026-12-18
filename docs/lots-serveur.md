# Extension du serveur : lots

Décision du 2026-12-19 : étendre d'abord le serveur aux objets du prototype (projets, sujets, plans, tâches, git, notifications), puis brancher l'interface écran par écran. La spec (tab « Harness multi-personas ») fait foi pour les règles ; ce fichier dit où en est leur mise en œuvre.

| Lot | Contenu | Règles | État |
|---|---|---|---|
| S1 | Projets, équipe de personas, membres ; sujets, fil de cadrage avec la cheffe de projet ; fils rattachés à un projet ; fil de réunion | RG_33_01 à 04, RG_33_10, RG_36_01 à 06, RG_36_09, RG_36_10 | fait |
| S2 | Plans (proposés par la cheffe de projet, validés), lots, tâches, kanban, dépendances ; demandes directes devenues tâches ; état « en réalisation » d'un sujet | RG_25_xx, RG_33_11, RG_33_13, RG_36_05 (réalisation), RG_36_07, RG_36_08, RG_36_10 (tâches ouvertes) | à faire |
| S3 | Worktrees et branches par tâche, livrables commités, revue et fusion, clone en lecture seule pour l'explorateur ; protocole runner v2 (`worktree.prepare`, `merge`) | RG_33_05 à 09, RG_33_12 | à faire |
| S4 | Notifications (assignation, plan validé, revue), cartes de décision et de revue dans les fils | RG_36_02 (notification), RG_36_08 (notification), cartes | à faire |
| S5 | Releases des runners, déploiement, épinglage | RG_23_xx | à faire |
| W | Branchement du prototype sur l'API, écran par écran (connexion, accueil et sujets, projets, fils, personas, machines, consommation, puis le reste au fil des lots) | — | à faire |

Les points d'accroche laissés par S1 pour S2 : `Sujets.attachedLots()` (état « en réalisation », interdiction d'abandonner) et `Sujets.openTasks()` (confirmation de clôture) renvoient 0 en attendant les tables `lots` et `tasks`.

## Décisions prises en S1

- **Une session de CLI par fil.** Les sessions étaient gardées par (persona, compte). Avec les projets, une persona aurait mêlé les contextes de deux dépôts, et le fil de cadrage (« distinct du fil privé habituel », RG_36_06) aurait partagé la session du fil privé. Clé : (persona, compte, fil, version de la fiche, fournisseur).
- **Fils.** `direct` : fil privé d'un compte avec une persona de l'équipe, un seul par couple ; `reunion` : fil commun du projet, un seul, lu et écrit par tous ses membres ; `cadrage` : fil privé de la personne assignée à un sujet, avec la cheffe de projet. Les fils hors projet (avant S1) restent pour compatibilité.
- **Mention refusée.** Une mention hors équipe (RG_33_04) ou inconnue ne fait pas répondre la persona du fil à la place : seul un message sans mention lui revient.
- **Cheffe de projet** : la persona de l'équipe dont le rôle est « cheffe de projet ».
- **Corps vide.** Un `POST` sans corps est accepté même avec `content-type: application/json` (clients Tauri et navigateur).

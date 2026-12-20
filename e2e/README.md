# Vérifications de bout en bout de l'interface

Scripts lancés à la main, hors `npm test` : ils demandent un navigateur (Playwright et Chromium).

- `interface/w1_connexion_accueil.py` (lot W, étape 1) : lance un serveur du dépôt sur une base vide, puis vérifie dans Chromium le premier compte admin, la connexion et le mauvais mot de passe, l'accueil alimenté par l'API, un sujet confié et sa notification arrivés en direct, la lecture d'une notification, la création d'un sujet, l'ouverture d'un cadrage, la reprise de session au rechargement et la déconnexion. Les captures vont dans le dossier temporaire du système, sous `stt-w1/`.

- `interface/w2_fils_equipe.py` (lot W, étape 2) : même serveur, plus un runner simulé (`interface/outils.py`, il parle le vrai protocole et répond ce que le test lui dicte). Cadrage d'un sujet : fiche en carte, texte de la cheffe de projet en direct, carte de choix répondue, plan proposé, validé, première tâche lancée ; réunion (réponse sans mention, message d'un autre membre en direct) ; fil privé avec effort ponctuel et exécution arrêtée ; consommation du jour ; notification « Plan à valider » qui ouvre le fil ; rechargement. Captures sous `stt-w2/`.
- `interface/w3_taches.py` (lot W, étape 3) : même serveur, runner simulé, et un vrai dépôt git (dépôt nu local) où le test pousse les branches des personas. Kanban d'un lot validé (ce que chaque tâche attend), tâche fusionnée d'office, fil d'exécution en lecture seule, diff d'une branche en revue, reprise demandée, revue validée par une membre puis fusion par la superviseure dans un second navigateur (conflit, tâche de résolution, fusion), échec relancé avec une autre persona, annulation, relance, filtres, rechargement. Captures sous `stt-w3/`.
- `interface/w4_projets.py` (lot W, étape 4) : même serveur, runner simulé et vrai dépôt git. Création d'un projet par une superviseure (annuaire des comptes, cheffe de projet exigée, dépôt refusé par le serveur), vue d'ensemble lue dans le dépôt, explorateur de la branche principale puis de la branche d'une tâche (fichiers marqués, différences, commits d'avance), worktrees, gestion des membres, vue d'une simple membre, archivage, restauration, suppression par un admin vue en direct. Captures sous `stt-w4/`.
- `interface/w5_comptes.py` (lot W, étape 5) : invitation par l'admin, relance, création du compte par le lien dans un autre navigateur, lien déjà servi, rôle changé reçu en direct, suspension qui déconnecte, lien de réinitialisation, Mon compte (nom, mot de passe, autres sessions fermées), invitation révoquée, lien ouvert par un admin connecté. Captures sous `stt-w5/`.
- `interface/w6_machines.py` (lot W, étape 6) : même serveur et runners simulés, enrôlés avec le code que montre l'écran. Enrôlement par l'admin (code, commande `--server`, avertissement pour une page ouverte en local, arrivée du runner), moteurs d'après la sonde (un moteur indisponible barré, avec sa raison), rattachement et réservation, modification refusée puis acceptée, enrôlement ouvert aux utilisateurs (Accès), enrôlement par une utilisatrice depuis Mon compte (machine rattachée à elle, vue en direct par l'admin), fiche du runner, écran Machines fermé aux utilisateurs, révocation vue en direct des deux côtés, runner coupé : hors ligne avec sa dernière visite.
- `interface/w7_personas.py` (lot W, étape 7) : même serveur, un runner simulé qui annonce ses modèles Claude et Vibe. Les 8 fiches du serveur, les modèles Vibe que la machine déclare dans l'éditeur d'Oscar, nouvelle persona depuis un modèle de rôle (prénoms proposés libres, hors prénoms des utilisateurs ; prénom pris refusé), modèles annoncés par la machine éligible et modèle non annoncé signalé, prompt assemblé par le serveur au nom de la persona avec ses consignes, version gardée pour un effort et suivante pour des consignes, historique, duplication, la seule cheffe de projet qui ne s'archive pas, archivage qui attend la fin d'une exécution, réactivation, export (copie et téléchargement), import analysé puis appliqué, « Tout remplacer » qui archive les personas hors du pack.
- `interface/w8_consommation.py` (lot W, étape 8) : même serveur, un runner simulé ; exécutions sur deux projets avec coût rapporté ou sans prix, et une exécution Mistral Vibe au forfait d'un abonnement (0 $ déclaré : « abonnement », pas 0,00 $). Tokens, coût, cache et temps machine du projet, budgets du jour (alerte à 80 %, tous projets confondus), détail par utilisateur pour l'admin, tous les projets, mise à jour en direct à la fin d'une exécution, période, temps humain actif après un battement, et la vue d'une utilisatrice (totaux de son projet et sa part, sans le détail des autres).

```sh
pip install playwright websockets && playwright install chromium
python3 e2e/interface/w1_connexion_accueil.py
python3 e2e/interface/w2_fils_equipe.py
python3 e2e/interface/w3_taches.py
python3 e2e/interface/w4_projets.py
python3 e2e/interface/w5_comptes.py
python3 e2e/interface/w6_machines.py
python3 e2e/interface/w7_personas.py
python3 e2e/interface/w8_consommation.py
```

L'application de bureau a ses propres vérifications dans `desktop/e2e/`.

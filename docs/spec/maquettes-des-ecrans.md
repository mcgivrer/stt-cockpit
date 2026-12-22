# Maquettes des écrans

Les vingt-quatre écrans du cockpit et de son application de bureau, en 1280 pixels de large : maquettes HTML pour six d’entre eux, captures du prototype et de l’application pour les autres, avec des données fictives. Le numéro de chaque écran est celui de sa famille de règles : l’écran 07 porte les règles `RG_07_01` et suivantes ; les écrans 20 à 22, ceux de l’application de bureau, portent la famille RG\_37 de la spec complète, l’écran 23, le journal d’audit, la famille RG\_38, et l’écran 24, les prompts, la famille RG\_39. La [spec des écrans](ecrans/index.html) détaille pour chacun les repères numérotés, les commandes, les règles et les contrôles. Chaque écran affiche son code en petit dans son coin inférieur droit, dans les maquettes comme dans le prototype : `RG_19` pour l’Accueil.

La barre du haut est commune à tous les écrans après la connexion : projet courant, fil d’Ariane, compteurs du jour, loupe de la palette de commandes, sélecteur de thème, cloche des notifications et menu du compte. La palette s’ouvre aussi par Ctrl+K (⌘K sur Mac) et donne toutes les commandes permises au rôle (`RG_00_18`) ; le sélecteur de thème (soleil, lune, écran) règle la même préférence que Mon compte (`RG_00_15`).

## 01 · Connexion

Authentifier la personne par mot de passe, ou par Google ou GitHub quand l’admin a activé le SSO, puis par le code de son application si le compte a un second facteur. Rien du cockpit n’est visible avant la connexion : ni personas, ni machines, ni compteurs.

Route `/login` · rôle : Public · règles `RG_01` · 9 repères · maquette HTML.

![Écran 01, Connexion, avec le code RG_01 dans le coin inférieur droit](ecrans/img/connexion.webp)

Figure 1. Connexion : planète de STT, mot de passe, SSO Google et GitHub, lien S’enregistrer · maquette HTML.

## 02 · Inscription

Permettre à une personne de demander un compte depuis la page de connexion. Le mot de passe est saisi deux fois et sa solidité est évaluée en direct, avec une note sur 100 et un niveau en couleur. Selon le réglage de l’admin, le compte est créé tout de suite ou attend une validation.

Route `/inscription` · rôle : Public · règles `RG_02` · 11 repères · capture du prototype.

![Écran 02, Inscription, avec le code RG_02 dans le coin inférieur droit](ecrans/img/inscription.webp)

Figure 2. Inscription : double saisie du mot de passe, note de solidité et niveau en couleur · capture du prototype.

## 03 · Projets

Lister les projets visibles selon le rôle et y entrer. Toute l’activité de l’équipe — fils, plans, tâches, livrables — se passe dans un projet, et chaque livrable est commité dans son dépôt git. Un superviseur crée, gère et archive ses projets ; seul un admin supprime.

Route `/projets` · rôle : Utilisateur, superviseur et admin · règles `RG_03` · 12 repères · capture du prototype.

![Écran 03, Projets, avec le code RG_03 dans le coin inférieur droit](ecrans/img/projets.webp)

Figure 3. Projets vus par un admin, menu d’actions ouvert sur STT Cockpit · capture du prototype.

## 04 · Projet, vue d’ensemble

Donner l’état d’un projet d’un coup d’œil : avancement, worktrees, branches, commits, équipe, et l’endroit du dépôt où chaque type de livrable est rangé.

Route `/projets/:id` · rôle : Membres du projet, superviseur et admin · règles `RG_04` · 8 repères · capture du prototype.

![Écran 04, Projet, vue d’ensemble, avec le code RG_04 dans le coin inférieur droit](ecrans/img/projet.webp)

Figure 4. Vue d’ensemble de STT Cockpit : onglets Tâches, Worktrees et Explorer, compteurs, dossiers des livrables, équipe, derniers commits · capture du prototype.

## 05 · Worktrees des personas

Suivre où travaille chaque persona : une branche et un worktree par persona et par tâche, sur la machine qui l’exécute. Fusionner après revue.

Route `/projets/:id/worktrees` · rôle : Membres du projet ; fusion par le superviseur ou un admin · règles `RG_05` · 9 repères · capture du prototype.

![Écran 05, Worktrees des personas, avec le code RG_05 dans le coin inférieur droit](ecrans/img/worktrees.webp)

Figure 5. Worktrees de Malik, Léa et Nora, avec la fusion proposée après revue · capture du prototype.

## 06 · Explorateur du dépôt

Parcourir une branche du dépôt du projet, lire un fichier et voir ce que la branche change par rapport à la branche principale, sans quitter le cockpit.

Route `/projets/:id/depot` · rôle : Membres du projet · règles `RG_06` · 7 repères · capture du prototype.

![Écran 06, Explorateur du dépôt, avec le code RG_06 dans le coin inférieur droit](ecrans/img/explorateur.webp)

Figure 6. Explorateur sur la branche de Léa : différences de codex.ts avec main · capture du prototype.

## 07 · Équipe, vue d’un utilisateur

Converser avec les personas de l’équipe du projet courant dans un fil privé, suivre ses exécutions en direct et traiter ce qui attend une réponse. L’écran est le même pour un admin, avec en plus les entrées Machines et Configuration.

Route `/equipe` · rôle : Tous les rôles · règles `RG_07` · 18 repères · maquette HTML.

![Écran 07, Équipe, vue d’un utilisateur, avec le code RG_07 dans le coin inférieur droit](ecrans/img/equipe.webp)

Figure 7. Équipe vue par Sarah : fil privé avec Léa, traces d’outils, zone de saisie multiligne · maquette HTML.

## 08 · Conversation enrichie et visionneuse

Lire dans le fil ce que produisent les personas — Markdown, diagrammes, formules, tableaux de bord — et ouvrir à côté un document du dépôt ou un message, sans quitter la conversation. Les cartes portent les décisions et les revues.

Route `/equipe` · rôle : Membres du projet · règles `RG_08` · 15 repères · capture du prototype.

![Écran 08, Conversation enrichie et visionneuse, avec le code RG_08 dans le coin inférieur droit](ecrans/img/visionneuse.webp)

Figure 8. Fil Réunion : tableau de bord replié, cartes de revue et de décision ; à droite, le point du lot dans la visionneuse, avec les onglets des documents du fil et le bouton qui la replie · capture du prototype.

## 09 · Notifications

Faire remonter ce qui demande une action ou signale un incident, sans aller le chercher : plans à valider, revues, fusions, échecs, budgets, machines, inscriptions et releases.

Toutes les pages · rôle : Tous les rôles · règles `RG_09` · 8 repères · capture du prototype.

![Écran 09, Notifications, avec le code RG_09 dans le coin inférieur droit](ecrans/img/notifications.webp)

Figure 9. Panneau des notifications : fusion, budget et revue non lues, machine hors ligne déjà lue · capture du prototype.

## 10 · Tâches, kanban du projet

Suivre dans le kanban du projet toutes les tâches lancées dans ce projet, lot par lot, de la demande jusqu’à la fusion. Chaque tâche est rattachée au projet de son plan, ou de son fil pour une demande directe à une persona, et à sa branche du dépôt ; sa carte ouvre le détail : brief, persona, consommation, branche, historique et actions. Le même kanban s’ouvre par l’onglet Tâches du projet et par l’entrée Tâches de la navigation.

Route `/projets/:id/taches` · rôle : Tous les rôles · règles `RG_10` · 15 repères · capture du prototype.

![Écran 10, Tâches, kanban du projet, avec le code RG_10 dans le coin inférieur droit](ecrans/img/taches.webp)

Figure 10. Kanban de STT Cockpit : le lot L1 issu du plan et le lot Demandes directes, tâches par état avec leur numéro, leur branche, la demande de fusion ouverte ou la fusion faite ; une carte se glisse d’une colonne à l’autre · capture du prototype.

## 11 · Consommation

Rendre visibles les tokens, l’équivalent coût, le temps machine et le temps humain de l’équipe, par jour, par fournisseur, par persona, par utilisateur et par machine, suivre les budgets du jour de chaque persona, et mesurer chaque lot : levier, reprises, attente de décision.

Route `/consommation` · rôle : Tous les rôles · règles `RG_11` · 11 repères · capture du prototype.

![Écran 11, Consommation, avec le code RG_11 dans le coin inférieur droit](ecrans/img/consommation.webp)

Figure 11. Consommation de l’équipe : jours, fournisseurs, personas et budgets du jour, utilisateurs, machines · capture du prototype.

## 12 · Configuration › Personas

Gérer l’équipe de personas : la consulter, en ajouter autant que voulu, en modifier par versions, les archiver, restaurer la configuration par défaut, et échanger les fiches en YAML au format du pack.

Route `/config/personas` · rôle : Admin · règles `RG_12` · 17 repères · maquette HTML.

![Écran 12, Configuration › Personas, avec le code RG_12 dans le coin inférieur droit](ecrans/img/personas.webp)

Figure 12. Configuration › Personas : la configuration par défaut, plus une persona ajoutée · maquette HTML.

## 13 · Éditeur de persona

Créer une persona ou en publier une nouvelle version. Le formulaire part d’un modèle de rôle, propose un prénom libre et vérifie la fiche avec le même schéma que le pack avant d’enregistrer.

Route `/config/personas/nouvelle` · rôle : Admin · règles `RG_13` · 19 repères · maquette HTML.

![Écran 13, Éditeur de persona, avec le code RG_13 dans le coin inférieur droit](ecrans/img/editeur.webp)

Figure 13. Éditeur de persona : modèle de rôle, prénom proposé, choix de l’icône AgentAI · maquette HTML.

## 14 · Machines

Suivre le parc de runners identifiés par UUID, décider de leur rattachement à un utilisateur et enrôler de nouvelles machines. Par défaut, une machine est partagée.

Route `/machines` · rôle : Admin · règles `RG_14` · 17 repères · maquette HTML.

![Écran 14, Machines, avec le code RG_14 dans le coin inférieur droit](ecrans/img/machines.webp)

Figure 14. Machines : UUID, propriétaire éventuel, panneau d’enrôlement · maquette HTML.

## 15 · Releases des runners

Publier les versions du runner Rust, signées pour six cibles, les promouvoir du canal canary au canal stable, les retirer avec retour arrière, et régler la politique de mise à jour automatique des machines.

Route `/config/releases` · rôle : Admin · règles `RG_15` · 16 repères · capture du prototype.

![Écran 15, Releases des runners, avec le code RG_15 dans le coin inférieur droit](ecrans/img/releases.webp)

Figure 15. Releases des runners : canaux canary et stable, versions publiées, déploiement par machine · capture du prototype.

## 16 · Utilisateurs et accès

Gérer les comptes et leurs rôles, inviter de nouvelles personnes et régler l’authentification : mot de passe, SSO Google, SSO GitHub, création automatique des comptes, second facteur exigé des admins.

Route `/config/acces` · rôle : Admin · règles `RG_16` · 16 repères · maquette HTML.

![Écran 16, Utilisateurs et accès, avec le code RG_16 dans le coin inférieur droit](ecrans/img/acces.webp)

Figure 16. Utilisateurs et accès : trois rôles, moyens de connexion, réglages du SSO · maquette HTML.

## 17 · Mon compte : profil et activité

Donner à chaque personne connectée ses données de compte et le suivi de son activité : consommation semaine par semaine sur six mois, et intensité de ses séances de prompt et de travail sur une grille calendaire, ainsi que la sécurité de son compte : second facteur et sessions.

Route `/compte` · rôle : Tous les rôles · règles `RG_17` · 17 repères · capture du prototype.

![Écran 17, Mon compte : profil et activité, avec le code RG_17 dans le coin inférieur droit](ecrans/img/compte.webp)

Figure 17. Mon compte : profil, consommation semaine par semaine, grille d’intensité des séances · capture du prototype.

## 18 · Mon compte : préférences et thème de saisie

Régler l’affichage pour soi : langue, thème clair, sombre ou système, et thème de la zone de saisie des prompts. Les thèmes fournis se copient pour être modifiés, s’échangent en JSON et s’appliquent tout de suite.

Route `/compte#preferences` · rôle : Tous les rôles · règles `RG_18` · 13 repères · capture du prototype.

![Écran 18, Mon compte : préférences et thème de saisie, avec le code RG_18 dans le coin inférieur droit](ecrans/img/preferences.webp)

Figure 18. Préférences : langue, thème d’affichage, thèmes de saisie copiés et modifiables · capture du prototype.

## 19 · Accueil

Montrer à la personne connectée les sujets en cours qui lui sont assignés, dans tous ses projets, et l’amener à travailler dessus. Un clic sur un sujet ouvre son fil de cadrage avec la cheffe de projet ; le plan validé devient un lot du kanban rattaché au sujet. Le superviseur et l’admin filtrent aussi sur les personnes de leurs projets. Page d’arrivée de tous les rôles après la connexion.

Route `/accueil` · rôle : Utilisateur, superviseur et admin · règles `RG_19` · 16 repères · capture du prototype.

![Écran 19, Accueil, avec le code RG_19 dans le coin inférieur droit](ecrans/img/accueil.webp)

Figure 19. Accueil vu par un admin, filtre « Toute l’équipe » : sujets à cadrer, en cadrage avec un plan à valider, en réalisation avec leur avancement ; dans la barre du haut, la loupe de la palette de commandes (Ctrl+K) et le sélecteur de thème ; en tête du menu de gauche, le bouton qui le replie en rail d’icônes · capture du prototype.

## 20 · Application de bureau

Choisir où tourne le cockpit : lancer le serveur livré avec l’application, l’ouvrir au réseau local, ou se connecter à un serveur distant. Cette page est locale : elle seule peut démarrer le serveur, toucher au pare-feu et régler la mise à jour de l’application.

Application de bureau, page d’accueil locale · rôle : personne qui installe l’application · règles `RG_37` · 11 repères · capture de l’application de bureau.

![Page d’accueil de l’application de bureau : serveur sur cette machine, réseau local, démarrage automatique, serveur distant, mise à jour et mode développement, annotée de 11 repères](ecrans/img/bureau.webp)

Figure 20. Application de bureau au premier lancement : « Démarrer » lance le serveur livré avec l’application, avec ou sans le réseau local ; en dessous, la connexion à un serveur distant, puis la mise à jour (version, canal stable ou canary, vérification automatique) · capture de l’application de bureau.

## 21 · Serveur et réseau local

Montrer l’état du serveur embarqué ouvert au réseau local : adresses, empreinte à transmettre aux runners, annonce mDNS et pare-feu, et demander au système l’ouverture des ports. Le même panneau se rouvre par le menu Serveur (Ctrl+Maj+S).

Application de bureau, menu Serveur · rôle : personne qui installe l’application · règles `RG_37` · 9 repères · capture de l’application de bureau.

![Panneau du serveur embarqué ouvert au réseau local : adresses, empreinte du certificat, annonce mDNS, pare-feu à autoriser, mise à jour prête, annoté de 9 repères](ecrans/img/reseau-local.webp)

Figure 21. Serveur embarqué ouvert au réseau local : adresses HTTPS sur le port 7443, empreinte du certificat à comparer avec le code d’enrôlement, annonce mDNS active, pare-feu ufw à autoriser ; plus bas, une mise à jour prête, installée quand on quitte l’application · capture de l’application de bureau.

## 22 · Barre d’état

Dire d’un coup d’œil que l’application tourne et ce qui s’y passe pour l’utilisateur : ses tâches en cours, un de ses runners hors ligne. Le menu de l’icône ouvre une tâche ou un runner dans la fenêtre, la remontre, ou quitte l’application. Fermer la fenêtre la laisse dans la barre : le serveur embarqué continue de servir les runners.

Application de bureau, icône de la barre d’état du système · rôle : utilisateur de l’application de bureau · règles `RG_37` · 8 repères · capture de l’application de bureau.

![Barre d’état du bureau avec l’icône de STT Cockpit et son menu ouvert : utilisateur, mes runners, runners sur mes tâches, Afficher, Quitter ; à gauche la fiche du runner ouverte depuis le menu et les trois états de l’icône, annotée de 8 repères](ecrans/img/barre-etat.webp)

Figure 22. Icône de la barre d’état en alerte avec deux tâches en cours (un runner de l’utilisateur est hors ligne) et son menu ouvert : choisir « portable-fred » ouvre la fiche du runner dans la fenêtre, à gauche ; en bas, les trois états de l’icône sur barre claire et sombre · capture de l’application de bureau.

## 23 · Journal d’audit

Montrer aux admins les actions sensibles du cockpit : qui, quand, depuis quelle adresse, sur quoi, et ce qui a changé. Mots de passe, jetons et liens d’accès n’y entrent jamais.

Route `/config/audit` · rôle : Admin · règles `RG_38` · 9 repères · capture du cockpit en mode serveur.

![Écran 23, Journal d’audit, avec le code RG_38 dans le coin inférieur droit](ecrans/img/audit.webp)

Figure 23. Journal d’audit : filtres par famille d’actions, auteur et texte, copie en CSV, puis chaque entrée avec son heure, son auteur et son adresse, l’action, la cible et le détail avant → après · capture du cockpit en mode serveur.

## 24 · Prompts

Faire évoluer les prompts de l’équipe sans perdre la main : à la demande d’un humain, la cheffe de projet propose une nouvelle version des règles communes, du prompt de rôle ou des consignes d’une persona ; un admin la valide ou la refuse, et toute version précédente se rétablit.

Route `/config/personas/prompts` · rôle : Admin · règles `RG_39` · 11 repères · capture du cockpit en mode serveur.

![Écran 24, Prompts, avec le code RG_39 dans le coin inférieur droit](ecrans/img/prompts.webp)

Figure 24. Prompts : les règles communes et chaque persona, la proposition de Camille à valider avec ses différences, le prompt en service, puis les versions avec leur raison, les différences d’une version et « Rétablir » · capture du cockpit en mode serveur.

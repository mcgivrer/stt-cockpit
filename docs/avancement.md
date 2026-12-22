# Avancement du cockpit STT

État au 20 décembre 2026. Ce document résume les étapes réalisées et celles qui restent : pour chacune, ce qu'elle apporte, son périmètre, une illustration, et des liens vers les sections de la spécification qui la décrivent.

- **Décisions prises en cours de route** : dans [lots-serveur.md](lots-serveur.md). Elles l'emportent sur la spec jusqu'à sa prochaine régénération.
- **Routes du serveur** : dans [api.md](api.md).

**Lire la spécification :**

- **En Markdown** : [spécification principale](spec/harness-multi-personas.md) (vision, personas, runners, plans, projets, règles `RG_xx`), [comptes, personas et machines](spec/comptes-personas-machines.md), [maquettes des écrans](spec/maquettes-des-ecrans.md).
- **En HTML** : [spec des écrans](spec/ecrans/index.html), avec les repères numérotés, les commandes, les règles et les contrôles de chaque écran. Elle s'ouvre dans un navigateur depuis le dépôt cloné ; GitHub n'en affiche que le source. Les liens « écran HTML » ci-dessous mènent à ses sections.

**D'où viennent les captures :** des vérifications de bout en bout, sur un vrai serveur avec des données de test.

## En bref

| Étape | Ce qu'elle apporte | État |
|---|---|---|
| [Socle](#socle--serveur-runner-client-pack-de-personas) | Serveur, runner Rust, application Tauri, pack de huit personas | fait |
| [Contrats des harnesses](#contrats-des-harnesses) | Les adaptateurs confrontés aux vrais CLI | fait (Codex et Antigravity à valider en direct) |
| [S1 · Projets et sujets](#s1--projets-et-sujets) | Projets, membres, sujets, cadrage, réunion | fait |
| [S2 et S2b · Plans et tâches](#s2-et-s2b--plans-lots-et-tâches) | Plans validés, lots, kanban, sortie structurée | fait |
| [S3 · Git](#s3--branches-worktrees-revue-et-fusion) | Une branche et un worktree par tâche, revue, fusion | fait |
| [S4 · Notifications et cartes](#s4--notifications-et-cartes) | Notifications par compte, cartes de décision | fait |
| [D, D2, D3 · Application de bureau](#d-d2-d3--application-de-bureau) | Serveur embarqué, mise à jour automatique, barre d'état | fait (Linux vérifié) |
| [W1 · Connexion et accueil](#w1--connexion-accueil-et-notifications) | L'interface travaille sur le serveur | fait |
| [W2 · Fils de l'équipe](#w2--fils-de-léquipe) | Cadrage de bout en bout, réunion, cartes | fait |
| [W3 · Tâches](#w3--tâches) | Kanban, fiches, revue et fusion | fait |
| [W4 · Projets](#w4--projets) | Gestion des projets, explorateur du dépôt | fait |
| [W5 · Comptes](#w5--comptes) | Invitations, rôles, suspension, Mon compte | fait |
| [W6 · Machines](#w6--machines) | Parc et enrôlement depuis l'interface | fait |
| [W7 · Personas](#w7--personas) | Liste et éditeur des personas | fait |
| [W8 · Consommation](#w8--consommation) | Tokens, coût, temps, budgets | fait |
| [S5 et W9 · Releases des runners](#s5-et-w9--releases-des-runners) | Mise à jour des runners par eux-mêmes, avec des binaires signés | fait (Linux vérifié ; première release à lancer) |
| [Après W9 · Finitions](#après-w9--finitions) | Dossier et journal du runner, chemin des projets, icône, délai de connexion, routage par modèle, compilation en une commande | fait |

## Étapes réalisées

### Socle : serveur, runner, client, pack de personas

Un serveur Node (TypeScript, Fastify, SQLite) pilote une équipe de personas IA. Des runners Rust, sur un parc de machines, font tourner les CLI en mode headless. Une application Tauri sert de client.

**Scope :**
- harnesses Claude Code, Codex, Antigravity et Mistral Vibe ;
- protocole serveur ↔ runner par WebSocket, en version 2 aujourd'hui ;
- pack de huit personas (`pack/personas`, `pack/prompts`), validé par des schémas JSON.

![Schéma d'architecture : interface, serveur du cockpit, runners et CLI](spec/schemas/architecture.webp)

- **Spec Markdown** : [Architecture d'ensemble](spec/harness-multi-personas.md#architecture-densemble) · [Personas : modèle et effort](spec/harness-multi-personas.md#personas--modèle-et-effort) · [Runners distants](spec/harness-multi-personas.md#runners-distants-et-mises-à-jour-automatiques) · [Connexion et protocole](spec/harness-multi-personas.md#connexion-et-protocole)
- **Spec HTML** : [Déploiement](spec/ecrans/index.html#deploiement) · [Codes des règles](spec/ecrans/index.html#codes)
- **Dans le dépôt** : [architecture.md](architecture.md)

### Contrats des harnesses

Le banc `stt-runner contract` confronte chaque adaptateur au CLI installé sur la machine : hors ligne par défaut, ou en direct avec `--live`. Les flux réels enregistrés sont rejoués par les tests du runner.

**Scope :**
- **Validés en direct** : Claude Code 2.1.346 et Mistral Vibe 3.2.7 (sur `mistral-5-0-nano`).
- **Validé hors ligne** : Codex 0.179.0.
- **Restent à valider en direct** : Codex et Antigravity.
- **Aussi livré** : le runner sous Windows et l'affinité de session (une session de CLI reprise sur la machine qui la détient).

- **Spec Markdown** : [Adaptateurs CLI](spec/harness-multi-personas.md#adaptateurs-cli-dans-le-runner) (règle `RG_24_11`)
- **Dans le dépôt** : [tests-de-contrat.md](tests-de-contrat.md) · [versions minimales](tests-de-contrat.md#versions-minimales)

### S1 · Projets et sujets

Le travail de l'équipe se passe dans des projets : membres, superviseur, équipe de personas, dépôt git. On y crée des sujets, que la personne assignée cadre avec la cheffe de projet dans un fil privé. Le fil de réunion est commun au projet.

**Scope :** RG_33_01 à 04, RG_33_10, RG_36_01 à 06, RG_36_09, RG_36_10.

- **Spec Markdown** : [Projets et dépôts git](spec/harness-multi-personas.md#projets-et-dépôts-git) · [Sujets, accueil et cadrage](spec/harness-multi-personas.md#sujets-accueil-et-cadrage)
- **Décisions** : [S1](lots-serveur.md#décisions-prises-en-s1)

### S2 et S2b · Plans, lots et tâches

La cheffe de projet propose un plan. Une fois validé, il devient un lot de tâches sur le kanban, distribuées aux personas selon leurs dépendances. Une demande directe à une persona devient elle aussi une tâche. Plans et rapports de fin de tâche arrivent dans la sortie structurée native des CLI, avec un bloc JSON en repli.

**Scope :** RG_25_xx, RG_33_11, RG_33_13, RG_36_05, RG_36_07, RG_36_08 ; protocole runner v2 (`output_schema`).

![Cycle de vie d'une tâche, de la demande à la fusion](spec/schemas/cycle-de-vie-tache.webp)

- **Spec Markdown** : [Orchestration par la cheffe de projet](spec/harness-multi-personas.md#orchestration-par-la-cheffe-de-projet)
- **Décisions** : [S2](lots-serveur.md#décisions-prises-en-s2) · [S2b et S3](lots-serveur.md#décisions-prises-en-s2b-et-s3)

### S3 · Branches, worktrees, revue et fusion

Chaque tâche qui écrit a sa branche et son worktree sur la machine qui l'exécute ; le livrable y est commité.

**Scope :**
- la revue par une persona relectrice, puis par un humain ;
- la fusion faite par une machine du parc, avec vérification du dépôt ;
- les tâches de résolution en cas de conflit ;
- un clone en lecture seule pour l'explorateur ;
- les règles RG_33_05 à 09 et RG_33_12.

- **Spec Markdown** : [Projets et dépôts git](spec/harness-multi-personas.md#projets-et-dépôts-git)
- **Dans le dépôt** : [Dépôts, worktrees et fusion](architecture.md#dépôts-worktrees-et-fusion-lot-s3)

### S4 · Notifications et cartes

**Notifications :** chaque compte reçoit les siennes, avec un état lu ou non lu par compte, et envoi en direct. Elles couvrent :
- plan à valider ;
- revue demandée ;
- fusion ;
- échec ;
- budget d'une persona à 80 % puis 100 % ;
- machine hors ligne ;
- sujet confié.

**Cartes de décision :** les personas en posent dans les fils, le cockpit aussi (revue prête, échec, livrable). Chaque carte n'accepte qu'une réponse.

**Scope :** RG_35_01 à 06, RG_34_07 à 09, RG_26_12.

- **Spec Markdown** : [Notifications](spec/harness-multi-personas.md#notifications) · [Conversation enrichie, visionneuse et cartes](spec/harness-multi-personas.md#conversation-enrichie-visionneuse-et-cartes)
- **Décisions** : [S4](lots-serveur.md#décisions-prises-en-s4)

### D, D2, D3 · Application de bureau

**D · Serveur embarqué :** l'application de bureau embarque le serveur et peut l'ouvrir au réseau local :
- autorisation des ports demandée au système ;
- annonce mDNS (`stt-runner --discover`) ;
- certificat auto-signé épinglé par les runners ;
- interface utilisable hors ligne.

**D2 · Mise à jour automatique :** les publications GitHub sont signées et l'installation se fait quand on quitte l'application. La base est copiée avant chaque migration.

**D3 · Barre d'état :** l'icône montre l'état d'un coup d'œil. Son menu donne tes runners et ceux qui travaillent sur tes tâches.

**Scope :** RG_37_01 à 14 et RG_37_54 à 59. Vérifié sous Linux. Reste à faire :
- vérifier sous Windows et macOS ;
- lancer une première fois le workflow de publication avec les secrets.

![Maquette : accueil de l'application de bureau](spec/ecrans/img/bureau.webp)

![Maquette : barre d'état, menu et fiche d'un runner](spec/ecrans/img/barre-etat.webp)

- **Spec Markdown** : [Serveur embarqué et réseau local](spec/harness-multi-personas.md#serveur-embarqué-et-réseau-local) · [Mise à jour de l'application de bureau](spec/harness-multi-personas.md#mise-à-jour-de-lapplication-de-bureau) · [Icône de la barre d'état](spec/harness-multi-personas.md#icône-de-la-barre-détat) · maquettes [20](spec/maquettes-des-ecrans.md#20--application-de-bureau), [21](spec/maquettes-des-ecrans.md#21--serveur-et-réseau-local), [22](spec/maquettes-des-ecrans.md#22--barre-détat)
- **Spec HTML** : [Application de bureau](spec/ecrans/index.html#bureau) · [Serveur et réseau local](spec/ecrans/index.html#reseau-local) · [Barre d'état](spec/ecrans/index.html#barre-etat)
- **Dans le dépôt** : [desktop.md](desktop.md) · décisions [D](lots-serveur.md#décisions-prises-en-d)

### W1 · Connexion, accueil et notifications

Servie par un serveur, l'interface passe en mode serveur : vrais comptes, données de l'API, événements en direct. Ouverte ailleurs, ou avec `?demo` dans l'adresse, c'est la démo du prototype.

**Scope :**
- premier compte admin sur un serveur vierge, session reprise, déconnexion ;
- sujets de l'accueil : création, réassignation, clôture, abandon, réouverture ;
- cloche et notifications en direct.

![Accueil d'Ana et panneau des notifications, sur un vrai serveur](avancement/w1-accueil-notifications.webp)

- **Spec Markdown** : maquettes [01 Connexion](spec/maquettes-des-ecrans.md#01--connexion), [19 Accueil](spec/maquettes-des-ecrans.md#19--accueil), [09 Notifications](spec/maquettes-des-ecrans.md#09--notifications) · [Sujets, accueil et cadrage](spec/harness-multi-personas.md#sujets-accueil-et-cadrage)
- **Spec HTML** : [Connexion](spec/ecrans/index.html#connexion) · [Accueil](spec/ecrans/index.html#accueil) · [Notifications](spec/ecrans/index.html#notifications)
- **Vérification** : `e2e/interface/w1_connexion_accueil.py` (24 contrôles) · décisions [W1](lots-serveur.md#décisions-prises-en-w1)

### W2 · Fils de l'équipe

L'écran Équipe travaille sur le serveur.

**Scope :**
- **Cadrage** : de bout en bout, avec la fiche du sujet en carte, le texte de la persona en direct, la carte de choix répondue, et le plan proposé puis validé depuis le fil.
- **Réunion** : la cheffe de projet répond sans être mentionnée (RG_30_13).
- **Fils privés** : effort ponctuel (`!high`) et arrêt d'une exécution.
- **À côté** : consommation du jour du compte.

![Cadrage d'un sujet : la question de Camille en carte de choix](avancement/w2-cadrage-carte.webp)

![Plan proposé dans le fil, et « Attend ta réponse »](avancement/w2-plan-propose.webp)

- **Spec Markdown** : maquettes [07 Équipe](spec/maquettes-des-ecrans.md#07--équipe-vue-dun-utilisateur), [08 Conversation enrichie](spec/maquettes-des-ecrans.md#08--conversation-enrichie-et-visionneuse) · [Orchestration par la cheffe de projet](spec/harness-multi-personas.md#orchestration-par-la-cheffe-de-projet) · [Conversation enrichie, visionneuse et cartes](spec/harness-multi-personas.md#conversation-enrichie-visionneuse-et-cartes)
- **Spec HTML** : [Équipe](spec/ecrans/index.html#equipe) · [Visionneuse](spec/ecrans/index.html#visionneuse)
- **Vérification** : `e2e/interface/w2_fils_equipe.py` (36 contrôles, runner simulé) · décisions [W2](lots-serveur.md#décisions-prises-en-w2)

### W3 · Tâches

Le kanban et les fiches des tâches viennent du serveur et sont tenus à jour en direct.

**Scope :**
- **Ce que montre une fiche** : critères, dépendances, rapport, branche, diff, historique.
- **Ce qu'on y fait** :
  - relancer, avec une autre persona au besoin ;
  - demander une reprise avec les corrections (RG_25_08) ;
  - valider la revue, puis fusionner (RG_33_12) ;
  - annuler, ou clore à la main.
- **Fil d'exécution d'une tâche** : en lecture seule.
- **Barre d'état** : les tâches du compte en cours sur une machine.

![Kanban d'un lot : ce que chaque tâche attend](avancement/w3-kanban.webp)

![Fiche d'une tâche en revue, avec le diff de sa branche](avancement/w3-fiche-diff.webp)

- **Spec Markdown** : maquette [10 Tâches](spec/maquettes-des-ecrans.md#10--tâches-kanban-du-projet) · [Projets et dépôts git](spec/harness-multi-personas.md#projets-et-dépôts-git)
- **Spec HTML** : [Tâches](spec/ecrans/index.html#taches)
- **Vérification** : `e2e/interface/w3_taches.py` (32 contrôles, vrai dépôt git, deux navigateurs) · décisions [W3](lots-serveur.md#décisions-prises-en-w3)

### W4 · Projets

Les projets se créent et se gèrent depuis l'interface, sans passer par l'API.

**Scope :**
- nom, description, dépôt, membres et équipe de personas ;
- archivage, restauration, suppression par un admin ;
- vue d'ensemble lue dans le dépôt ;
- worktrees en service ;
- explorateur dossier par dossier, avec les fichiers modifiés et leurs différences sur une branche de travail.

![Projets d'une superviseure](avancement/w4-projets.webp)

![Explorateur du dépôt sur la branche d'une tâche : fichiers marqués, commits d'avance](avancement/w4-explorateur.webp)

- **Spec Markdown** : maquettes [03 Projets](spec/maquettes-des-ecrans.md#03--projets), [04 Projet](spec/maquettes-des-ecrans.md#04--projet-vue-densemble), [05 Worktrees](spec/maquettes-des-ecrans.md#05--worktrees-des-personas), [06 Explorateur](spec/maquettes-des-ecrans.md#06--explorateur-du-dépôt) · [Projets et dépôts git](spec/harness-multi-personas.md#projets-et-dépôts-git)
- **Spec HTML** : [Projets](spec/ecrans/index.html#projets) · [Projet](spec/ecrans/index.html#projet) · [Worktrees](spec/ecrans/index.html#worktrees) · [Explorateur](spec/ecrans/index.html#explorateur)
- **Vérification** : `e2e/interface/w4_projets.py` (35 contrôles) · décisions [W4](lots-serveur.md#décisions-prises-en-w4)

### W5 · Comptes

Un admin invite par un lien à usage unique, valable 72 heures, que la personne utilise pour créer son compte.

**Scope :**
- **Admin** :
  - change les rôles, avec effet en direct ;
  - suspend (la personne est déconnectée sur-le-champ) et réactive ;
  - génère un lien de réinitialisation ;
  - ferme les sessions d'un compte.
- **Mon compte** : nom, mot de passe, fermeture de ses autres sessions, activité lue sur le serveur.

![Utilisateurs et accès : comptes et invitation en attente](avancement/w5-acces.webp)

![Mon compte : profil, mot de passe, sessions, activité](avancement/w5-mon-compte.webp)

- **Spec Markdown** : [Rôles et droits](spec/comptes-personas-machines.md#rôles-et-droits) · [Authentification](spec/comptes-personas-machines.md#authentification) · [Sessions web](spec/comptes-personas-machines.md#sessions-web) · maquettes [16](spec/maquettes-des-ecrans.md#16--utilisateurs-et-accès), [17](spec/maquettes-des-ecrans.md#17--mon-compte--profil-et-activité)
- **Spec HTML** : [Utilisateurs et accès](spec/ecrans/index.html#acces) · [Mon compte](spec/ecrans/index.html#compte)
- **Vérification** : `e2e/interface/w5_comptes.py` (37 contrôles, quatre navigateurs) · décisions [W5](lots-serveur.md#décisions-prises-en-w5)

### W6 · Machines

Le parc se monte depuis l'interface : un admin enrôle une machine en deux minutes, sans passer par l'API.

**Scope :**
- **Parc** : état et dernière visite, slots occupés, moteurs d'après la sonde du runner (un moteur indisponible est barré, avec sa raison), labels, version du runner et de git.
- **Enrôlement** : nom et rattachement, puis le code et la commande à lancer (réseau local ou adresse du serveur) ; la fenêtre attend le runner et confirme son arrivée.
- **Admin** :
  - rattache une machine à un compte et la réserve à ce compte ;
  - modifie son nom, ses slots et ses labels, validés par le serveur ;
  - la révoque : elle quitte tous les écrans ouverts, en direct.
- **Enrôlement par les utilisateurs** (RG_28_06) : fermé par défaut ; un admin l'ouvre, et chacun enrôle alors ses machines depuis Mon compte, rattachées à lui.
- **Mes machines** dans Mon compte, et la fiche d'un runner, aussi depuis l'icône de l'application de bureau.

![Machines : deux runners en ligne, moteurs d'après la sonde, rattachement et réservation](avancement/w6-machines.webp)

![Enrôlement : code, commande à lancer, attente du runner](avancement/w6-enrolement.webp)

![Mon compte d'une utilisatrice : ses machines, et l'enrôlement d'une des siennes](avancement/w6-mes-machines.webp)

- **Spec Markdown** : [Machines et runners](spec/comptes-personas-machines.md#machines-et-runners) · [Rattachement à un utilisateur](spec/comptes-personas-machines.md#rattachement-à-un-utilisateur) · [Enrôlement](spec/comptes-personas-machines.md#enrôlement) · [Enrôlement et découverte d'un runner](spec/harness-multi-personas.md#enrôlement-et-découverte-dun-runner) · maquette [14](spec/maquettes-des-ecrans.md#14--machines)
- **Spec HTML** : [Machines](spec/ecrans/index.html#machines) · [Barre d'état](spec/ecrans/index.html#barre-etat)
- **Vérification** : `e2e/interface/w6_machines.py` (37 contrôles, deux navigateurs, deux runners simulés) · décisions [W6](lots-serveur.md#décisions-prises-en-w6)

### W7 · Personas

L'équipe se compose depuis l'interface : un admin ajoute, modifie, duplique ou archive une persona, et la fiche passe par le même schéma que le pack.

**Scope :**
- **Nouvelle persona** : un modèle de rôle (les 8 fiches du pack du serveur), un prénom proposé parmi des prénoms libres, hors prénoms des utilisateurs, et l'id qui en dérive.
- **Moteur et modèle** : les modèles annoncés par les machines éligibles au placement choisi (RG_30_16) ; un modèle qu'aucune n'annonce est signalé.
- **Prompt** : consignes propres à la persona ; le prompt assemblé que recevra le CLI, montré par le serveur, au nom de la persona et avec l'équipe active.
- **Versions** (RG_30_14) : nouvelle version, donc nouvelle session, quand ce que reçoit le CLI change ; l'historique garde chaque fiche remplacée.
- **Archivage** : jamais la seule cheffe de projet ; il attend la fin des exécutions en cours ; réactivation.
- **Import et export YAML** au format du pack, et configuration par défaut : ajouter les manquantes ou tout remplacer, sans rien supprimer.

![Personas : les 8 fiches du pack, plus Zoé, sa copie et Malik, importé](avancement/w7-personas.webp)

![Éditeur : modèle de rôle, prénom proposé, modèles annoncés par la machine éligible](avancement/w7-editeur.webp)

![Prompt assemblé par le serveur, au nom de Zoé, avec ses consignes](avancement/w7-prompt-assemble.webp)

- **Spec Markdown** : [Personas configurables](spec/comptes-personas-machines.md#personas-configurables) · [Créer une persona](spec/comptes-personas-machines.md#créer-une-persona) · [Proposition de prénom](spec/comptes-personas-machines.md#proposition-de-prénom) · [Règles](spec/comptes-personas-machines.md#règles) · [Personas : modèle et effort](spec/harness-multi-personas.md#personas--modèle-et-effort) · maquettes [12](spec/maquettes-des-ecrans.md#12--configuration--personas), [13](spec/maquettes-des-ecrans.md#13--éditeur-de-persona)
- **Spec HTML** : [Personas](spec/ecrans/index.html#personas) · [Éditeur](spec/ecrans/index.html#editeur)
- **Vérification** : `e2e/interface/w7_personas.py` (41 contrôles, un runner simulé qui annonce ses modèles Claude et Vibe) · décisions [W7](lots-serveur.md#décisions-prises-en-w7)

### W8 · Consommation

L'écran Consommation montre ce que coûte l'équipe, sur le projet courant ou sur tous les projets visibles.

**Scope :**
- **Totaux** : tokens et part du cache, équivalent coût (rapporté par le CLI, ou calculé d'après `config/pricing.yaml` ; les exécutions sans prix sont comptées), temps machine, temps humain actif.
- **Détail** : tokens par jour et par moteur sur 30 jours ; par persona avec le budget du jour (alerte à 80 %, coupé à 100 %) ; par utilisateur, par projet et par machine.
- **Ce que chacun voit** (RG_28_04) : les totaux de l'équipe et sa propre part ; le détail par utilisateur est réservé aux admins.
- **Temps humain mesuré** (RG_26_05) : battement toutes les 15 s quand on travaille dans le cockpit, présenté comme une estimation.
- **Mise à jour en direct** à la fin de chaque exécution.

![Consommation d'un projet vue par un admin : coût rapporté et exécution sans prix, budgets du jour, détail par utilisateur](avancement/w8-projet.webp)

![Tous les projets : par projet, temps humain actif](avancement/w8-tous-les-projets.webp)

![Vue d'une utilisatrice : totaux de son projet et sa part, sans le détail des autres](avancement/w8-utilisatrice.webp)

- **Spec Markdown** : [Suivi de la consommation](spec/harness-multi-personas.md#suivi-de-la-consommation) · [Équivalent coût](spec/harness-multi-personas.md#équivalent-coût) · [Temps humain](spec/harness-multi-personas.md#temps-humain) · [Indicateurs du cockpit](spec/harness-multi-personas.md#indicateurs-du-cockpit) · [Rôles et droits](spec/comptes-personas-machines.md#rôles-et-droits) · maquette [11](spec/maquettes-des-ecrans.md#11--consommation)
- **Spec HTML** : [Consommation](spec/ecrans/index.html#consommation)
- **Vérification** : `e2e/interface/w8_consommation.py` (32 contrôles, deux navigateurs, deux projets, une exécution Mistral Vibe au forfait) · décisions [W8](lots-serveur.md#décisions-prises-en-w8)

### S5 et W9 · Releases des runners

Les runners se mettent à jour seuls, avec des binaires signés par la CI. L'écran Releases des runners pilote le déploiement. Mode d'emploi : [runner-releases.md](runner-releases.md).

**Scope :**
- **Publication** : une étiquette `runner-v<version>` lance la CI, qui construit les six cibles et signe le manifeste (ed25519) ; le cockpit importe la release et vérifie la signature avec les clés du pack.
- **Canaux** : stable et canary, épinglage d'une machine, promotion à la main, retrait d'une version.
- **Politique de mise à jour** : automatique ou non, fenêtre immédiate, en heures creuses ou manuelle, drain des exécutions en cours, période probatoire de 5, 10 ou 30 minutes.
- **Sur la machine** : signature, empreinte et version du binaire vérifiées, bascule en gardant `stt-runner.prev`, relance par le runner lui-même, période probatoire, retour arrière seul ou demandé depuis l'écran.
- **Protocole runner v3** ; le cockpit accepte encore le v2, dont les runners se réinstallent une fois à la main.

![Releases des runners : canaux, politique de mise à jour, version publiée et ses six cibles signées](avancement/w9-releases.webp)

![Déploiement par machine : la machine passée en 0.9.0, en période probatoire, peut revenir en 0.8.0](avancement/w9-probatoire.webp)

![Binaire défectueux : refusé avant installation, la machine reste en 0.8.0 et l'écran dit pourquoi](avancement/w9-echec.webp)

- **Spec Markdown** : [Mises à jour automatiques](spec/harness-multi-personas.md#mises-à-jour-automatiques) · [Cibles de compilation](spec/harness-multi-personas.md#cibles-de-compilation) · maquette [15](spec/maquettes-des-ecrans.md#15--releases-des-runners)
- **Spec HTML** : [Releases](spec/ecrans/index.html#releases)
- **Vérification** : `e2e/interface/w9_releases.py` (38 contrôles, avec deux vrais runners compilés et des releases signées servies en local) · décisions [S5 et W9](lots-serveur.md#décisions-prises-en-s5-et-w9)

### Après W9 · Finitions

Retours du DP sur ses premiers essais, et les gains rapides de la liste des points ouverts.

**Scope :**
- **Runner** : un dossier standard, `~/.stt-cockpit/runners/<nom>/<projet>` ; un journal des demandes et des réponses, horodaté, sans nom d'utilisateur ni secret ; un nouveau code d'enrôlement qui remplace l'ancien jeton.
- **Projets** : le chemin du projet sur chaque machine, dans le formulaire de création, la vue d'ensemble et l'onglet Worktrees.
- **Application de bureau** : le logo du cockpit comme icône, sur toutes les plateformes, et sous WSL dans la barre des tâches de Windows ; serveur embarqué refait à chaque compilation.
- **Personas** : prompt commun sans nom en dur ; exécutions placées sur une machine qui annonce le modèle de la persona, et raison affichée quand une exécution attend.
- **Comptes** : délai croissant après 5 échecs de connexion (RG_29_03).
- **Compilation** : `npm run build:all`.

- **Vérification** : tests du serveur (routage, délai de connexion, chemin et journal avec le vrai runner), W1 (délai de connexion), W4 (chemins) · décisions [après W9](lots-serveur.md#décisions-prises-après-w9)

### Journal d'audit

Premier lot livré par une pull request. Les admins voient qui a fait quoi, quand, depuis où, et ce qui a changé.

**Scope :**
- **Inscrit** : comptes et invitations, profil, personas (fiche, archivage, import, export, configuration par défaut), projets et leur équipe, archivage et suppression, fusions, machines (enrôlement, réglages, révocation, canal), releases (publication, promotion, retrait, politique, déploiement), réglages du cockpit, fils privés lus par un admin, export de la consommation.
- **Jamais** : mot de passe, jeton, lien d'accès, code d'enrôlement ; un long texte n'y laisse que sa longueur.
- **Écran** : Configuration › Journal d’audit, filtres par famille, auteur et texte, détail avant → après, entrées en direct, copie CSV.

![Journal d'audit : le profil modifié par Ana arrive en direct, avec son ancien et son nouveau nom ; les réglages changés par l'admin, avant → après](avancement/audit-journal.webp)

![Détail replié au-delà de deux champs : la création d'un projet, ses huit champs, dont le superviseur et les membres par leur nom](avancement/audit-detail.webp)

![Téléphone : une carte par entrée, l'auteur en tête, le détail sur toute la largeur](avancement/audit-telephone.webp)

- **Spec Markdown** : [Journal d’audit](spec/comptes-personas-machines.md#journal-daudit) (RG_28_10, RG_28_20 à RG_28_22) · [Modèle de données](spec/comptes-personas-machines.md#modèle-de-données-et-api-ajoutés) (`audit_log`) · maquette [23](spec/maquettes-des-ecrans.md#23--journal-daudit)
- **Spec HTML** : [Journal d’audit](spec/ecrans/index.html#audit) (RG_38)
- **Vérification** : `server/test/audit.test.ts` (15 tests), fusions et releases inscrites dans leurs tests, `e2e/interface/journal_audit.py` (28 contrôles, deux navigateurs et un téléphone) · décisions [journal d'audit](lots-serveur.md#décisions-prises-pour-le-journal-daudit)

### Indicateurs

L'écran Consommation montre ce que l'équipe humaine passe vraiment, et ce que chaque lot lui rapporte.

**Scope :**
- **Temps humain par type** : actif, dont la revue d'un plan ou d'un livrable, et le temps hors outil saisi à la main (réunion, essai sur banc).
- **Attente de décision** : de la demande (plan, question d'une persona, revue) à la réponse, en moyenne et par sorte.
- **Par lot** : charge estimée, temps humain, levier (RG_26_10), temps machine et temps écoulé (RG_26_08), taux de reprise (RG_26_11), attente de décision.

![Consommation : temps humain par type, attente de décision moyenne, et le lot avec son levier, ses reprises et son attente de décision](avancement/indicateurs-consommation.webp)

![Téléphone : le lot en carte, chaque mesure avec son libellé](avancement/indicateurs-telephone.webp)

- **Spec Markdown** : [Temps humain](spec/harness-multi-personas.md#temps-humain) · [Indicateurs du cockpit](spec/harness-multi-personas.md#indicateurs-du-cockpit) · maquette [11](spec/maquettes-des-ecrans.md#11--consommation)
- **Spec HTML** : [Consommation](spec/ecrans/index.html#consommation) (RG_11_21 à RG_11_24)
- **Vérification** : `server/test/indicateurs.test.ts` (6 tests, migration comprise), `e2e/interface/indicateurs.py` (deux battements réels, plan et livrable relus, saisie hors outil, téléphone) · décisions [indicateurs](lots-serveur.md#décisions-prises-pour-les-indicateurs)

### Second facteur

Un code TOTP en plus du mot de passe, pour chaque compte qui le veut, et exigible des admins.

**Scope :**
- **Mise en place** dans Mon compte : QR code, clé, code de contrôle, dix codes de secours montrés une fois.
- **Connexion en deux temps** : le code de l'application ou un code de secours ; même délai que pour le mot de passe après des échecs.
- **Réglage** « Second facteur obligatoire pour les admins », dans Utilisateurs et accès ; un admin sans lui perd les écrans de configuration jusqu'à l'activer.
- **Appareil perdu** : retiré par un admin, ou en ligne de commande pour le seul admin.
- **Coffre des secrets** : secret scellé en AES-256-GCM (`STT_MASTER_KEY`, sinon `master.key`).

![Mise en place : QR code, clé et code de contrôle](avancement/2fa-mise-en-place.webp)

![Connexion : le second temps, après le mot de passe](avancement/2fa-connexion.webp)

- **Spec Markdown** : [Second facteur](spec/comptes-personas-machines.md#second-facteur) (RG_29_15, RG_29_18 à RG_29_21) · [Secrets](spec/comptes-personas-machines.md#sso-google-et-github) (RG_29_08)
- **Spec HTML** : [Connexion](spec/ecrans/index.html#connexion) (RG_01_19, RG_01_20) · [Utilisateurs et accès](spec/ecrans/index.html#acces) (RG_16_29 à RG_16_32) · [Mon compte](spec/ecrans/index.html#compte) (RG_17_31, RG_17_32)
- **Vérification** : `server/test/mfa.test.ts` (11 tests : vecteurs de la RFC 6238, coffre, connexion, rejeu, codes de secours, réglage, délai, ligne de commande), `e2e/interface/second_facteur.py` (21 contrôles, deux navigateurs et un téléphone) · décisions [second facteur](lots-serveur.md#décisions-prises-pour-le-second-facteur)

### SSO Google et GitHub

Les comptes se connectent avec Google ou GitHub, sous le contrôle de l'admin.

**Scope :**
- **Réglages** dans Utilisateurs et accès :
  - identifiant et secret client, ce dernier scellé et jamais réaffiché ;
  - test réel avant activation ;
  - domaines autorisés (Google), organisations autorisées (GitHub) ;
  - création automatique et rôle par défaut ;
  - mot de passe réservé aux admins.
- **Connexion** : PKCE, nonce et state ; e-mail vérifié exigé ; compte lié, invité, créé ou refusé avec la raison ; second facteur ensuite s'il est actif.
- **Mon compte** et **Utilisateurs et accès** montrent les moyens de connexion de chaque compte.

![Réglages du SSO Google : identifiant, secret défini, adresse de retour, domaine autorisé](avancement/sso-reglages.webp)

![Écran de connexion avec Google, mot de passe réservé aux admins](avancement/sso-connexion.webp)

- **Spec Markdown** : [SSO Google et GitHub](spec/comptes-personas-machines.md#sso-google-et-github) (RG_29_06 à RG_29_09, RG_29_16, RG_29_17)
- **Spec HTML** : [Connexion](spec/ecrans/index.html#connexion) · [Utilisateurs et accès](spec/ecrans/index.html#acces)
- **Vérification** : `server/test/sso.test.ts` (6 tests, fournisseurs Google et GitHub simulés), `e2e/interface/sso.py` (23 contrôles, fournisseur OpenID Connect simulé) · décisions [SSO](lots-serveur.md#décisions-prises-pour-le-sso)

### Kanban piloté

Les tâches se déplacent d'une colonne à l'autre, à la souris, et la cheffe de projet les fait avancer elle-même.

**Scope :**
- **Numéro** « lot/tâche » sur chaque carte et dans la fiche.
- **Glisser-déposer** :
  - « En cours » lance la tâche si ses dépendances sont terminées ;
  - « À faire » la remet au backlog, en arrêtant proprement son exécution ;
  - « Bloqué ou annulé » l'annule ;
  - « Terminé » la clôt à la main ;
  - « En revue » ne se dépose pas.
- **Lancement des tâches** réglé par projet : automatique, ou piloté par la cheffe de projet et les humains.
- **La cheffe de projet** lance, remet au backlog ou annule des tâches par sa réponse ; le bilan est écrit dans le fil.

![Glisser une tâche : colonnes permises en pointillé, « En revue » estompée](avancement/kanban-glisser.webp)

![Lancement piloté : la cheffe de projet a lancé L2/A, L2/B attend](avancement/kanban-pilote.webp)

- **Vérification** : `server/test/kanban.test.ts` (4 tests : refus avec la raison, backlog, lancement piloté, persona occupée), `e2e/interface/kanban_glisser.py` (25 contrôles) · décisions [kanban piloté](lots-serveur.md#décisions-prises-pour-le-kanban-piloté)

### Git de la cheffe de projet et fusions autorisées par le DP

- **Git en lecture** pour la cheffe de projet et les relecteurs sous Claude Code : `status`, `log`, `diff`, `show`, branches.
- **Toute fusion attend le DP** (superviseur du projet ou admin) : tâche sans relecteur, demande de la cheffe de projet, fusion qui repart après une résolution. Il est prévenu, l'autorise ou la refuse depuis la fiche ou la carte du fil ; ses fusions directes sont confirmées d'abord.
- **La cheffe de projet demande la fusion** d'une branche relue et approuvée ; sans approbation, c'est refusé avec la raison.
- **Clore sans fusionner** est dit dans la confirmation. Les tâches terminées dont la branche attend portent le badge « non fusionnée » et se fusionnent depuis leur fiche.
- **Vérification** : `server/test/cp-fusion.test.ts` et `fusion.test.ts`, test de l'adaptateur Claude, `e2e/interface/fusion_cp.py` (21 contrôles) · décisions [git et fusions](lots-serveur.md#décisions-prises-pour-le-git-de-la-cheffe-de-projet-et-les-fusions)

![Fusion à autoriser, dans la fiche de la tâche](avancement/fusion-a-autoriser.webp)

### Visionneuse à onglets et panneaux repliables

- **Onglets** : les documents du fil en vrais onglets dans la visionneuse, au clavier compris.
- **Visionneuse repliable** depuis son en-tête : une bande à droite du fil, ou une pastille sur téléphone.
- **Menu de gauche repliable** depuis son en-tête, en rail d'icônes, gardé au rechargement.

![Visionneuse à onglets, menu replié en rail d'icônes](avancement/visionneuse-onglets.webp)

![Visionneuse repliée en bande à droite du fil](avancement/visionneuse-repliee.webp)

- **Vérification** : `e2e/interface/visionneuse_panneaux.py` (27 contrôles) · décisions [visionneuse et panneaux](lots-serveur.md#décisions-prises-pour-la-visionneuse-et-les-panneaux-repliables) · spec HTML : [Visionneuse](spec/ecrans/index.html#visionneuse)

### Prompts versionnés

- **À la demande du DP**, la cheffe de projet propose une nouvelle version des règles communes, du prompt de rôle ou des consignes d'une persona.
- **Un admin valide ou refuse**, depuis la carte du fil ou l'écran Prompts, qui montre le diff ; valider crée une nouvelle version et une nouvelle session.
- **Chaque version est gardée**, avec son auteur et sa raison, et se rétablit en nouvelle version.

![Écran Prompts : proposition à valider et son diff](avancement/prompts-proposition.webp)

![Versions du prompt de Léa : différences et rétablissement](avancement/prompts-versions.webp)

- **Vérification** : `server/test/prompts.test.ts` (6 tests), `e2e/interface/prompts_versions.py` (25 contrôles) · décisions [prompts versionnés](lots-serveur.md#décisions-prises-pour-les-prompts-versionnés)

### Nouveau projet sans dépôt existant

Un projet part d'un dépôt vide : le superviseur en donne l'adresse et la pile, une machine du parc y fait le premier commit et crée la branche principale, puis le sujet « Cadrer le projet » l'attend sur l'accueil.

- **Premier commit** : README, `.gitignore` de la pile, consignes des agents (`AGENTS.md`, `CLAUDE.md`), `.stt/check` et `.stt/check.cmd`, à partir des gabarits de `pack/templates/projet`. Un dépôt qui a déjà une référence n'est jamais touché.
- **En attendant** : bandeau sur l'écran du projet, badge sur sa carte ; les tâches attendent, les personas répondent sans copie du dépôt. Après un échec : relancer, ou garder le dépôt tel quel.
- **Runner** : protocole 4 (`repo.init`) ; un runner plus ancien travaille toujours, sans initialiser de dépôt.

![Formulaire : nouveau dépôt vide et sa pile](avancement/nouveau-projet-formulaire.webp)

![Le premier commit attend une machine](avancement/nouveau-projet-attente.webp)

![Dépôt initialisé : les fichiers du premier commit dans l'explorateur](avancement/nouveau-projet-initialise.webp)

![Dépôt déjà rempli : rien n'est écrit, relancer ou garder tel quel](avancement/nouveau-projet-echec.webp)

- **Vérification** : `server/test/nouveau-projet.test.ts` (4 tests), le vrai runner sur un vrai dépôt vide (`runner-rust.test.ts`), 3 tests du runner sur de vrais dépôts temporaires, `e2e/interface/nouveau_projet.py` · décisions [nouveau projet](lots-serveur.md#décisions-prises-pour-le-nouveau-projet)

### Prototype hors serveur et application installable

La démo du prototype (ouverte sans serveur : fichier, artefact claude.ai, application installable) montre aussi les fusions autorisées et les prompts versionnés, avec des données fictives tenues dans le navigateur.

- **Fusions** : Rémi a approuvé la revue de T-107 et Camille demande la fusion, qui attend l'admin (fiche ou carte du fil Réunion) ; refus avec une raison, puis « Fusionner » ; une tâche sans relecteur qui commite attend aussi. Chaque fusion directe passe par une confirmation qui nomme la branche et sa cible.
- **Prompts** : l'écran Prompts, les mêmes gestes qu'en mode serveur (valider, refuser, comparer, rétablir), avec une proposition de Camille pour les consignes de Rémi et deux versions des règles communes. Les personas de la démo reçoivent les règles et le prompt en service.
- **Application installable** : construite depuis `web/`, hors ligne après le premier chargement.

![Démo : fusion demandée par Camille, à autoriser](avancement/demo-fusion-a-autoriser.webp)

![Démo : proposition de Camille pour Rémi, à valider](avancement/demo-prompts.webp)

- **Vérification** : `e2e/interface/demo_fusions_prompts.py` (41 contrôles) · décisions [prototype hors serveur](lots-serveur.md#décisions-prises-pour-la-démo-du-prototype)

## Étapes restantes

Toutes les étapes prévues sont faites : chaque écran du prototype travaille sur le serveur. Restent les points ouverts ci-dessous.

## Points ouverts, hors écrans

- **Systèmes** : vérifier l'application de bureau sous Windows et macOS ([limites connues](desktop.md#limites-connues)).
- **Première publication de l'application** : lancer une première fois la publication signée avec les secrets ([publier une version](desktop.md#publier-une-version)).
- **Première release du runner** : créer la clé de signature, la mettre dans le secret `RUNNER_SIGNING_KEY`, commiter la clé publique, pousser `runner-v<version>`, puis réinstaller une fois les runners existants ([mise en place](runner-releases.md#mise-en-place-une-fois)). La cible Windows arm64 est à confirmer au premier passage de la CI.
- **Contrats** : valider Codex et Antigravity en direct, et dérouler le scénario de contrat complet en direct ([tests de contrat](tests-de-contrat.md#en-direct---live)).
- **Routage** : fait pour les machines qui annoncent leurs modèles. Codex, Antigravity, et Vibe sans `stt-runner --models`, n'en annoncent pas encore : leurs machines restent éligibles à tout modèle.
- **Sécurité des comptes** : les inscriptions libres ne sont pas faites ([authentification](spec/comptes-personas-machines.md#authentification), [rôles et droits](spec/comptes-personas-machines.md#rôles-et-droits)).
- **Tarifs** : ceux de `config/pricing.yaml` sont à renseigner pour que l'équivalent coût de Codex, d'Antigravity et des modèles Mistral couverts par l'abonnement soit calculé.

## Vérifier soi-même

```sh
npm test                                   # serveur : tests unitaires et de bout en bout
cd server && npx tsc --noEmit && cd ..     # types
cargo test                                 # runner
python3 e2e/interface/w1_connexion_accueil.py   # puis w2_fils_equipe … w9_releases
```

Les vérifications de l'interface demandent Playwright et Chromium, ainsi que `pip install websockets` à partir de W2 ; le détail est dans [e2e/README.md](../e2e/README.md). Leurs captures vont dans le dossier temporaire du système (`stt-w1/` à `stt-w9/`) ; celles de ce document en viennent.

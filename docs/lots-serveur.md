# Extension du serveur : lots

Décision du 2026-12-19 : étendre d'abord le serveur aux objets du prototype (projets, sujets, plans, tâches, git, notifications), puis brancher l'interface écran par écran. La spec (tab « Harness multi-personas ») fait foi pour les règles ; ce fichier dit où en est leur mise en œuvre. Vue d'ensemble illustrée, avec captures et liens vers la spec : [avancement.md](avancement.md).

| Lot | Contenu | Règles | État |
|---|---|---|---|
| S1 | Projets, équipe de personas, membres ; sujets, fil de cadrage avec la cheffe de projet ; fils rattachés à un projet ; fil de réunion | RG_33_01 à 04, RG_33_10, RG_36_01 à 06, RG_36_09, RG_36_10 | fait |
| S2 | Plans (proposés par la cheffe de projet, validés), lots, tâches, kanban, dépendances ; demandes directes devenues tâches ; état « en réalisation » d'un sujet | RG_25_xx, RG_33_11, RG_33_13, RG_36_05 (réalisation), RG_36_07, RG_36_08, RG_36_10 (tâches ouvertes) | fait |
| S2b | Sortie structurée native des harnesses pour les plans et rapports (protocole runner v2, `output_schema` par exécution) ; bloc JSON en repli | RG_25_02, RG_25_06 | fait |
| S3 | Worktrees et branches par tâche, livrables commités, revue et fusion, tâches de résolution, clone en lecture seule pour l'explorateur ; protocole runner v2 (`workspace`, `merge.request`, `worktree.remove`) | RG_33_05 à 09, RG_33_12 | fait |
| S4 | Notifications (assignation, plan à valider, plan validé, revue, fusion, échec, budget, machines hors ligne), lecture par compte, envoi en direct ; cartes de décision des personas et cartes du cockpit (revue prête, échec, livrable) dans les fils, réponse unique | RG_35_01 à 06 (côté serveur), RG_36_02 et RG_36_08 (notifications), RG_34_07 à 09, RG_26_12 | fait |
| S5 | Releases des runners, déploiement, épinglage | RG_23_xx | à faire |
| D | Serveur embarqué dans l'application de bureau : Node en sidecar, écoute sur le réseau local, ouverture des ports demandée à l'OS, annonce mDNS (`stt-runner --discover`), TLS auto-signé épinglé (empreinte dans le jeton d'enrôlement), interface hors ligne (`web/vendor`) | RG_37_01 à 09 | fait (Linux vérifié ; Windows et macOS à vérifier) |
| D2 | Mise à jour automatique de l'application : publications GitHub (`latest.json` par canal), paquets signés, installation quand on quitte l'application, copie de la base, signature Apple et Windows, instance unique | RG_37_10 à 14, RG_37_54 | fait (chaîne vérifiée sous Linux ; workflow à lancer une première fois avec les secrets) |
| D3 | Icône de la barre d'état : état d'un coup d'œil (repos, tâches en cours, runner hors ligne), menu des runners de l'utilisateur et des runners sur ses tâches, ouverture de la tâche ou du runner, fermer = cacher, Quitter | RG_37_55 à 59 | fait (vérifié sous Linux avec un hôte StatusNotifier ; Windows et macOS par la CI) |
| W | Branchement du prototype sur l'API, écran par écran : W1 connexion (premier compte admin, session reprise, déconnexion), accueil et sujets, notifications ; puis fils de l'équipe (W2), projets, tâches, personas, machines, consommation, comptes | RG_30_13, RG_25_01 (réunion), RG_21_01, RG_25_03, RG_25_08, RG_25_09, RG_33_07, RG_33_12, RG_37_57 | en cours : W1 à W5 faits |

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

## Décisions prises en W5

- **Écrans Utilisateurs et accès, et Mon compte, branchés.** L'admin voit les comptes du serveur (rôle, méthode de connexion, machines, dernière connexion, sessions ouvertes, état) et les invitations en attente ; il change un rôle, suspend, réactive, génère un lien de réinitialisation, ferme les sessions d'un compte, invite, relance ou révoque une invitation.
- **Invitations et liens de réinitialisation** (RG_29_04, RG_29_05, ajouts au serveur, migration 8) : liens à usage unique valables 72 h, dont le serveur ne garde que le condensat ; le lien n'est montré qu'une fois, à sa création (« Relancer » en crée un autre et rend l'ancien inutilisable). Sans SMTP, l'admin le transmet lui-même. Le lien (`#invitation/<jeton>`, `#reinitialisation/<jeton>`) est retiré de l'adresse dès l'ouverture ; la page dit pour qui il est. Un admin déjà connecté qui l'ouvre peut revenir au cockpit sans être déconnecté ; accepter une invitation ouvre la session du nouveau compte.
- **Droits** (RG_28_16) : le serveur valide rôle et état, refuse qu'on retire ses propres droits et garde un admin actif. Suspendre ferme les sessions et les événements en direct du compte, qui revient aussitôt à l'écran de connexion ; changer le rôle ferme ses événements en direct, la page se reconnecte et relit tout avec ses nouveaux droits.
- **Mot de passe** : 12 caractères au minimum côté serveur aussi (RG_29_02, il en demandait 10). Changer le sien ferme ses autres sessions ; « Fermer mes autres sessions » le fait à la demande (RG_29_14).
- **Mon compte** : nom enregistré sur le serveur ; l'e-mail, identifiant de connexion, n'y change pas, et le prototype n'a pas d'équivalent serveur au nom d'utilisateur. Avatar, couleur et préférences d'affichage restent propres au navigateur. L'activité (six mois) vient du serveur, sans l'historique simulé de la démo ; le temps humain, que le serveur ne mesure pas, n'est pas montré.
- **Pas encore** : SSO Google et GitHub, inscriptions libres, délai après des échecs de connexion (RG_29_03), journal d'audit (RG_28_10). La carte Authentification le dit en mode serveur.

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

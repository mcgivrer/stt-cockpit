# Comptes, personas et machines

Le cockpit devient multi-utilisateur. On s’y connecte par mot de passe, ou par Google ou GitHub quand le SSO est activé, avec deux rôles : utilisateur et admin. Les admins configurent autant de personas que voulu depuis une page dédiée, à partir de la configuration par défaut de la spec. Chaque machine est identifiée par un UUID et peut être rattachée à un utilisateur.

## Ce que ce volet change

| Sujet | Onglet principal | Ce volet |
| --- | --- | --- |
| Utilisateurs | Un seul DP, multi-utilisateur hors périmètre | Comptes, rôles utilisateur, superviseur et admin, SSO Google et GitHub |
| Personas | Fiches YAML dans le dépôt | Configurées dans le cockpit et versionnées en base. Le pack YAML devient la configuration par défaut et le format d’import et d’export |
| Machines | Runner désigné par un nom | UUID unique, nom d’affichage libre, rattachement facultatif à un utilisateur |
| Placement | `runner: <nom>` ou labels | `machine: <uuid>`, labels, ou n’importe quelle machine |
| Fils et sessions | Un fil et une session par persona | Un fil privé par utilisateur et par persona, plus des fils partagés |
| DP | Frédéric | L’utilisateur qui a demandé le plan, ou un admin |
| Feuille de route | Lots 0 à 5, environ 8 jours | Un lot « Comptes et configuration » d’environ 2,5 jours, juste après le lot 0 |

## Rôles et droits

Un utilisateur converse avec les personas des projets dont il est membre ; un superviseur fait de même et gère ses projets ; un admin voit tous les projets et configure le cockpit. Le premier compte créé à l’installation est admin. Le rôle appartient au compte du cockpit, jamais au fournisseur SSO.

| Action | Utilisateur | Superviseur | Admin |
| --- | --- | --- | --- |
| `RG_28_01` Converser avec les personas de ses projets (`@Nom`, `@all`) | Oui | Oui | Oui |
| `RG_28_02` Demander un plan à Camille, valider ou refuser ses propres plans | Oui | Oui | Oui |
| `RG_28_03` Valider, arrêter ou relancer les plans et exécutions des autres | Non | Dans ses projets | Oui |
| `RG_28_04` Voir la consommation | La sienne et les totaux de l’équipe | La sienne et les totaux de ses projets | Tout, par utilisateur |
| `RG_28_05` Créer, modifier, archiver une persona, restaurer la configuration par défaut | Non | Non | Oui |
| `RG_28_06` Enrôler une machine | Seulement rattachée à soi, si un admin l’autorise | Seulement rattachée à soi, si un admin l’autorise | Oui |
| `RG_28_07` Rattacher, détacher, renommer une machine | Non | Non | Oui |
| `RG_28_08` Gérer les releases et les déploiements des runners | Non | Non | Oui |
| `RG_28_09` Gérer les comptes, les rôles et le SSO | Non | Non | Oui |
| `RG_28_10` Consulter le journal d’audit | Non | Non | Oui |
| `RG_28_11` Voir un projet, ses fils, ses tâches et son dépôt | S’il en est membre | S’il le supervise ou en est membre | Tous |
| `RG_28_12` Créer un projet | Non | Oui, il en devient superviseur | Oui |
| `RG_28_13` Gérer l’équipe et le dépôt d’un projet, l’archiver ou le restaurer | Non | Ses projets | Tous |
| `RG_28_14` Fusionner une branche de persona après revue | Non | Dans ses projets | Oui |
| `RG_28_15` Supprimer définitivement un projet archivé | Non | Non | Oui |
| `RG_28_17` Créer un sujet pour soi et le cadrer avec la cheffe de projet | Oui | Oui | Oui |
| `RG_28_18` Assigner ou réassigner un sujet à un membre du projet | Non | Ses projets | Oui |
| `RG_28_19` Voir les sujets assignés à d’autres et filtrer l’accueil par personne | Non, sauf ceux qu’il a créés | Ses projets | Oui |

`RG_28_16` Le serveur vérifie le rôle sur chaque route : l’interface masque les actions interdites, mais ne sert pas de contrôle. Le dernier admin actif ne peut pas retirer son propre rôle ni désactiver son compte.

### Journal d’audit

- `RG_28_20` **Ce qui est inscrit** : chaque action réussie qui change un compte, un rôle, une invitation, un réglage, une persona, une machine, une release, un projet ou une fusion, ainsi que l’export de la consommation et la lecture d’un fil privé par un admin, au plus une fois par heure et par fil. Ni les connexions et leurs échecs, ni les messages, ni les exécutions.
- `RG_28_21` **Ce qu’une entrée garde** : l’heure, l’auteur (id et nom au moment de l’action), l’adresse IP, l’action, la cible, une note, et l’état avant et après réduit aux champs qui changent. Jamais de mot de passe, de jeton, de lien, de code ni de condensat : un secret n’y figure que par « défini » et une empreinte, un texte long par sa longueur. Le courriel n’y entre qu’à la création d’un compte et dans une invitation.
- `RG_28_22` **Conservation** : rien n’efface une entrée, et il n’y a pas de purge. L’écran Journal d’audit (écran 23, `RG_38`) les montre aux admins.

## Authentification

La connexion par mot de passe est toujours disponible à l’installation. Un admin active ensuite Google, GitHub ou les deux depuis la page Utilisateurs et accès, et peut alors désactiver le mot de passe pour les utilisateurs.

### Mot de passe

- `RG_29_01` Hachage Argon2id avec les paramètres recommandés par l’OWASP. Aucun mot de passe n’apparaît dans les journaux.
- `RG_29_02` 12 caractères au minimum.
- `RG_29_03` À partir du 5e échec, par compte et par adresse IP, un délai de 30 s s’applique, doublé à chaque nouvel échec, 15 min au plus. Pendant ce délai, le serveur répond sans vérifier le mot de passe ni donner d’indice. Une connexion réussie remet le compte et l’adresse à zéro.
- `RG_29_04` Les comptes se créent sur invitation d’un admin : un lien à usage unique, valable 72 h, montré une seule fois à sa création. Le serveur n’en garde que le condensat, et relancer l’invitation rend l’ancien lien inutilisable.
- `RG_29_05` La réinitialisation passe par un lien à usage unique, envoyé par e-mail si un SMTP est configuré, sinon généré par un admin. Le second facteur reste en place : un lien de réinitialisation ne suffit pas à prendre un compte.

### SSO Google et GitHub

|  | Google | GitHub |
| --- | --- | --- |
| Protocole | OpenID Connect, flux code avec PKCE | OAuth 2.0, flux code avec `state` |
| Identité retenue | `sub` du jeton d’identité | Identifiant numérique du compte |
| E-mail | `email`, accepté si `email_verified` | E-mail principal vérifié, via `/user/emails` |
| Restriction possible | Domaines autorisés, via la claim `hd` | Organisations autorisées, portée `read:org` |
| Réglages admin | Client ID, secret, domaines | Client ID, secret, organisations |

- `RG_29_06` **Création des comptes** : par défaut, une première connexion SSO n’aboutit que si son e-mail correspond à une invitation ; le compte est alors créé au rôle de l’invitation, sans mot de passe. L’admin peut activer la création automatique, au rôle par défaut qu’il choisit (Utilisateur à l’installation). Sinon, la connexion est refusée avec sa raison.
- `RG_29_07` **Liaison** : à sa première connexion Google ou GitHub, l’identité se lie au compte qui porte la même adresse, si le fournisseur l’a vérifiée. La liaison est inscrite au journal d’audit, et l’identité liée prime ensuite sur l’adresse. Aucune liaison ne se fait sur un e-mail non vérifié.
- `RG_29_08` **Secrets** : les secrets client et ceux du second facteur sont chiffrés au repos (AES-256-GCM) avec une clé maîtresse fournie par variable d’environnement, sinon tirée d’un fichier créé dans le dossier des données et lisible par le seul compte du serveur. L’interface affiche seulement qu’un secret est défini. Changer l’identifiant ou le secret d’un fournisseur le coupe jusqu’à un nouveau test réussi.
- `RG_29_09` **Accès de secours** : même avec le mot de passe désactivé pour les utilisateurs, les admins gardent une connexion par mot de passe, au cas où le fournisseur SSO serait indisponible.
- `RG_29_16` **Retour au cockpit** : le serveur échange lui-même le code du fournisseur, puis renvoie le navigateur au cockpit avec un code à usage unique valable 2 minutes, qui s’échange contre la session ou contre l’étape du second facteur. Aucun jeton de session ne passe dans une adresse.
- `RG_29_17` **Application de bureau** : Google refuse OAuth dans une vue web intégrée. Le SSO se fait donc dans un navigateur ; dans l’application, la connexion passe par le mot de passe et, s’il est actif, par le second facteur.

### Sessions web

- `RG_29_10` Cookie de session `HttpOnly`, `Secure`, `SameSite=Lax`. L’identifiant est aléatoire et seul son condensat est stocké côté serveur.
- `RG_29_11` Durée de 12 h prolongée à chaque activité, ou 30 jours avec « Rester connecté ».
- `RG_29_12` Un jeton CSRF protège toutes les requêtes qui modifient quelque chose.
- `RG_29_13` Les API et le flux SSE exigent une session valide. Le canal `/runner` reste authentifié à part, par la clé de la machine.
- `RG_29_14` Chacun peut fermer toutes ses sessions depuis son profil, et un admin peut révoquer celles d’un utilisateur.

### Second facteur

- `RG_29_15` **TOTP** : chaque compte peut activer un second facteur TOTP (RFC 6238 : SHA-1, 6 chiffres, pas de 30 s), lu par toute application d’authentification. Il se met en place depuis Mon compte : QR code ou clé, puis un code qui prouve que l’application a le secret. Un pas de décalage d’horloge est admis, et un code ne se rejoue pas. Ni SMS ni courriel.
- `RG_29_18` **Codes de secours** : dix codes à usage unique, montrés une seule fois, à copier ou télécharger ; le serveur n’en garde que le condensat. En régénérer demande un code et rend les anciens inutilisables.
- `RG_29_19` **Connexion en deux temps** : un mot de passe juste, ou un retour de Google ou de GitHub, n’ouvre pas de session mais une étape de 5 minutes et 5 essais, que seul le code complète. Le délai de `RG_29_03` s’applique aussi aux codes, et ne revient à zéro qu’une fois le code accepté.
- `RG_29_20` **Obligatoire pour les admins** : un réglage, coupé par défaut, l’exige des admins ; seul un admin qui a le sien peut l’activer. Un admin sans second facteur perd alors les actions réservées aux admins jusqu’à ce qu’il active le sien, et un admin ne désactive pas le sien tant que le réglage l’exige.
- `RG_29_21` **Appareil perdu** : un admin retire le second facteur d’un autre compte. Le seul admin, sans application ni code de secours, le retire par une commande lancée sur la machine du serveur. L’activation, la désactivation, les nouveaux codes, le retrait et chaque connexion par un code de secours sont inscrits au journal d’audit.

## Personas configurables

La page Configuration › Personas permet aux admins de définir autant de personas que voulu. À la première installation, le cockpit charge la configuration par défaut : les 8 personas de la spec.

### Configuration par défaut

- `RG_30_01` Elle vient du pack (`personas/*.yaml` et `prompts/`), embarqué dans le cockpit.
- `RG_30_02` « Restaurer la configuration par défaut » propose deux modes : ajouter les personas manquantes, ou tout remplacer. En remplacement, les personas existantes sont archivées, jamais supprimées.
- `RG_30_03` L’import et l’export se font en YAML au format du pack, validés par `persona.schema.json`.

### Créer une persona

1. `RG_30_04` L’admin choisit un modèle de rôle : l’un des 8 rôles de la spec, ou « Personnalisé ». Le modèle préremplit le moteur, l’effort et ses bornes, l’accès, les chemins, le relecteur, le budget et le prompt.
2. `RG_30_05` Le cockpit propose un prénom et trois alternatives. Un bouton en propose d’autres.
3. `RG_30_06` L’admin ajuste, voit l’aperçu de la mention `@prénom` et de l’id, puis enregistre. La fiche passe par le même schéma que le pack.

### Proposition de prénom

- `RG_30_07` Le cockpit puise dans une liste variée et mixte de prénoms, `config/prenoms.yaml`.
- `RG_30_08` Il écarte les prénoms et alias déjà pris, sans tenir compte de la casse ni des accents.
- `RG_30_09` Il écarte aussi les prénoms des utilisateurs du cockpit, pour qu’on ne confonde pas un humain et une persona dans un fil.
- `RG_30_10` Il évite si possible deux personas à la même initiale, ce qui rend l’autocomplétion de `@` plus rapide.
- `RG_30_11` L’id dérive du prénom, sans accents ni espaces (`Léa` devient `lea`). En cas de collision, un suffixe numérique s’ajoute.

### Règles

- `RG_30_12` Plusieurs personas peuvent partager un rôle, par exemple deux développeurs : Léa sur Codex et Malik sur Claude. Camille répartit alors les tâches selon la charge et le moteur.
- `RG_30_13` Une seule persona active tient le rôle de chef de projet. C’est elle qui reçoit les messages sans mention.
- `RG_30_14` Chaque enregistrement crée une version. Un changement de prompt ouvre une nouvelle session au message suivant.
- `RG_30_15` On archive au lieu de supprimer. Une persona archivée quitte le chat et le dispatch, mais son historique et sa consommation restent. L’archivage attend la fin d’une exécution en cours.
- `RG_30_16` Le formulaire ne propose que les modèles annoncés par au moins une machine éligible au placement choisi.
- `RG_30_17` Le relecteur doit être une autre persona active. Le formulaire signale une revue non croisée, quand le relecteur et l’auteur utilisent le même fournisseur.

### Prompts versionnés

Le prompt qu’une persona reçoit se compose des règles communes à toute l’équipe, de son prompt de rôle et de ses consignes propres. Chacune de ces parties évolue par versions, proposées par la cheffe de projet et validées par un admin, dans l’écran Prompts (`RG_39`).

- `RG_30_18` Sur demande d’un humain seulement, la cheffe de projet propose une nouvelle version des règles communes, du prompt de rôle ou des consignes propres d’une persona : le texte complet et ce qui change. Une exécution lancée par le serveur, comme un compte rendu de tâche, ne propose rien. Le prompt de rôle modifié devient propre à la persona, à la place du fichier du pack.
- `RG_30_19` Un admin valide la proposition ou la refuse, avec une raison facultative ; les personas servent à tous les projets, aucun autre rôle ne tranche. Valider crée une nouvelle version : la persona, ou toute l’équipe pour les règles communes, ouvre une nouvelle session au message suivant. Une proposition dont le texte en service a changé depuis ne se valide pas.
- `RG_30_20` Chaque version du prompt est gardée avec le texte que le moteur reçoit, sa date, son auteur et sa raison. Une modification dans l’éditeur de la fiche en crée une aussi. La version 0 des règles communes est celle du pack.
- `RG_30_21` Rétablir une version précédente crée une nouvelle version, qui reprend son texte : rien n’est effacé.

## Machines et runners

Chaque machine porte un UUID unique. Le runner le génère à son premier démarrage et le conserve dans son répertoire de données. Par défaut, une machine n’est rattachée à personne : elle est partagée et exécute le travail de tous les utilisateurs.

- `RG_31_01` L’UUID est un UUID v7, triable par date de création. Le nom n’est qu’un libellé, que l’admin peut changer sans effet sur l’identité.
- `RG_31_02` L’UUID et la clé publique sont liés à l’enrôlement. Une machine réinstallée sans son répertoire de données revient avec un nouvel UUID, à rattacher de nouveau.
- `RG_31_03` Le placement d’une persona vise une machine par son UUID, des labels, ou n’importe quelle machine. L’interface affiche le nom et les 8 premiers caractères de l’UUID.

### Rattachement à un utilisateur

|  | Machine partagée (défaut) | Machine rattachée |
| --- | --- | --- |
| Propriétaire | Aucun | Un utilisateur |
| Qui peut y faire travailler les personas | Tout le monde | Tout le monde, ou seulement le propriétaire si la machine est réservée |
| Abonnements des CLI | Ceux connectés sur la machine, imputés à l’équipe | Ceux du propriétaire, imputés à son nom |
| Qui voit ses journaux détaillés | Les admins | Les admins et le propriétaire |
| Qui peut l’enrôler | Un admin | Un admin, ou le propriétaire si les admins l’autorisent |

- `RG_31_04` Quand une persona placée sur une machine réservée reçoit un message d’un autre utilisateur, le dispatcher cherche une autre machine éligible. S’il n’en trouve pas, le message attend et l’utilisateur en est prévenu.
- `RG_31_05` Détacher une machine la rend partagée aussitôt. Les exécutions en cours vont au bout.

### Enrôlement

1. `RG_31_06` Un admin génère un jeton d’enrôlement et choisit, en option, l’utilisateur à qui rattacher la machine. Par défaut, aucun.
2. `RG_31_07` Sur la machine, `runner enroll --cockpit <url> --token <jeton>` lit ou génère l’UUID, génère la paire de clés, puis envoie l’UUID et la clé publique.
3. `RG_31_08` Le cockpit enregistre la machine sous cet UUID. Il refuse un UUID déjà connu qui se présente avec une autre clé, ce qui empêche une machine d’en usurper une autre.
4. `RG_31_09` Avec un serveur embarqué dans l’application de bureau, le jeton est remis sous la forme d’un code `stt1.<jeton>.<empreinte>`. Sur la machine, `stt-runner --discover --join-token <code>` trouve le serveur sur le réseau local et n’accepte que le certificat de cette empreinte (RG\_37\_04, RG\_37\_05).

## Plusieurs utilisateurs

Tous les utilisateurs parlent aux mêmes personas, mais chacun dans ses propres fils. Une conversation de Sarah avec Léa ne se mélange donc pas au contexte de celle de Paul.

- `RG_32_01` **Fils privés** : un fil par utilisateur et par persona, avec sa propre session CLI. Un admin peut le consulter, et chaque consultation est inscrite au journal d’audit.
- `RG_32_02` **Fils partagés** : le fil « Réunion » et un fil par lot, visibles par les membres du projet.
- `RG_32_03` **Tâches** : leur session d’exécution appartient à la persona et au lot, indépendamment des fils de conversation.
- `RG_32_04` **Plans** : un plan revient à l’utilisateur qui l’a demandé. Lui ou un admin le valide. Camille rend compte à cet utilisateur, avec une copie dans le fil du lot. Le « DP » de l’onglet principal désigne désormais cet utilisateur.
- `RG_32_05` **Consommation** : chaque exécution est imputée à l’utilisateur à son origine, auteur du message ou valideur du plan. Le temps humain est mesuré par utilisateur.
- `RG_32_06` **File d’attente** : une session ne traite qu’un message à la fois, mais plusieurs sessions d’une même persona tournent en parallèle, dans la limite des slots. Les tâches de lots validés passent avant les conversations, puis l’ordre d’arrivée s’applique.

## Modèle de données et API ajoutés

Ces tables complètent celles de l’onglet principal, où `runners` devient `machines`. Les tables `runs`, `messages` et `human_time` reçoivent une colonne `user_id`.

| Table | Colonnes clés | Rôle |
| --- | --- | --- |
| `users` | id (UUID), email, display\_name, role (`user`, supervisor, `admin`), status (`invited`, `active`, `disabled`), password\_hash, mfa\_secret (scellé), mfa\_enabled\_at, mfa\_last\_step, created\_at, last\_login\_at | Comptes |
| `identities` | user\_id, provider (`password`, `google`, `github`), subject, email, email\_verified, linked\_at, last\_login\_at | Moyens de connexion liés à un compte |
| `mfa_recovery` | user\_id, code\_hash, created\_at, used\_at | Codes de secours du second facteur |
| `invitations` | email, role, token\_hash, expires\_at, invited\_by | Invitations en attente |
| `web_sessions` | id\_hash, user\_id, expires\_at, ip, user\_agent, remember | Sessions du navigateur |
| `auth_settings` | password\_enabled, google\_enabled, google\_client\_id, google\_secret\_enc, google\_domains, github\_enabled, github\_client\_id, github\_secret\_enc, github\_orgs, auto\_provision, default\_role, users\_can\_enroll, require\_2fa\_admins | Réglages d’authentification |
| `personas`, `persona_versions` | id, current\_version, status (`active`, `archived`) ; persona\_id, version, yaml, created\_by, created\_at | Personas configurées et leur historique |
| `machines` | id (UUID), name, owner\_user\_id, reserved\_to\_owner, public\_key, os, arch, version, channel, labels, slots, last\_seen, status | Parc de machines |
| `threads` | id, kind (`private`, `meeting`, `lot`), project\_id, persona\_id, user\_id, lot\_id | Fils de conversation |
| `audit_log` | at, actor\_id, actor\_name, ip, action, target\_kind, target\_id, target\_label, note, before, after | Trace des actions sensibles, jamais purgée |

| Méthode | Chemin | Rôle requis | Usage |
| --- | --- | --- | --- |
| POST | `/auth/login`, `/auth/logout` | Aucun | Connexion par mot de passe, déconnexion |
| POST | `/auth/login/2fa` | Aucun | Second temps de la connexion : code de l’application ou code de secours |
| POST | `/auth/sso/:fournisseur/start` | Aucun, admin pour un test | Adresse de Google ou de GitHub, avec `state`, PKCE et `nonce` |
| GET | `/auth/sso/:fournisseur/callback` | Aucun | Retour du fournisseur, puis renvoi au cockpit avec un code de 2 minutes |
| POST | `/auth/sso/exchange` | Aucun | Code de retour échangé contre la session ou l’étape du second facteur |
| GET, PATCH | `/api/me` | Utilisateur | Profil, mot de passe, comptes liés, sessions |
| GET, POST | `/auth/2fa`, `/auth/2fa/setup`, `/enable`, `/disable`, `/recovery` | Utilisateur | Second facteur de son compte et codes de secours |
| GET | `/api/personas/suggest-name?role=` | Admin | Un prénom proposé et trois alternatives |
| POST, PUT | `/api/personas`, `/api/personas/:id` | Admin | Création, nouvelle version |
| POST | `/api/personas/:id/archive` | Admin | Archivage |
| POST | `/api/personas/defaults` | Admin | Restaurer la configuration par défaut (`add-missing` ou `replace`) |
| GET, POST | `/api/personas/export`, `/api/personas/import` | Admin | YAML au format du pack |
| PATCH | `/api/machines/:uuid` | Admin | Nom, labels, rattachement, réservation |
| POST | `/api/machines/enroll-token` | Admin, ou utilisateur autorisé | Jeton d’enrôlement, propriétaire en option |
| GET, POST, PATCH | `/api/users`, `/api/users/:id`, `/api/invitations` | Admin | Comptes, rôles, invitations, désactivation |
| POST | `/api/users/:id/2fa/reset` | Admin | Retirer le second facteur d’un compte |
| GET, PUT | `/api/settings/auth` | Admin | Mot de passe, SSO, création automatique des comptes, second facteur exigé des admins |
| GET | `/api/audit` | Admin | Journal d’audit, filtré par famille d’actions, auteur et texte |

## Maquettes des écrans

Les vingt-quatre écrans du cockpit et de son application de bureau, avec leur capture, sont dans l’onglet Maquettes des écrans. La [spec des écrans](ecrans/index.html) en détaille les repères et les règles codées de `RG_00` à `RG_19`, plus RG\_37 pour l’application de bureau, RG\_38 pour le journal d’audit et RG\_39 pour les prompts.

## Questions ouvertes

- [ ] Faut-il un serveur d’e-mail (SMTP) pour les invitations et les réinitialisations, ou les liens générés par un admin suffisent-ils ?
- [x] Les fils privés doivent-ils rester consultables par les admins, avec trace dans l’audit, ou leur être fermés ? Consultables : chaque lecture par un admin est inscrite au journal d’audit, au plus une fois par heure et par fil (RG\_28\_20).
- [x] Les utilisateurs peuvent-ils enrôler leurs propres machines dès l’installation, ou seulement après autorisation d’un admin, comme proposé ici ? Après autorisation : fermé par défaut, un admin l’ouvre dans Utilisateurs et accès.
- [x] Une machine rattachée doit-elle être réservée à son propriétaire par défaut ? Non : la réservation se coche ensuite, et détacher la machine la lève.
- [x] Le second facteur TOTP doit-il être obligatoire pour les admins dès le premier lot ? Non : chaque compte peut l’activer, et un réglage coupé par défaut l’exige des admins (RG\_29\_20).

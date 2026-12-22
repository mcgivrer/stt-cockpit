# API du serveur (v1)

REST sous `/api/v1`, JSON, jeton `Authorization: Bearer stts_…` obtenu par `POST /auth/login`. Les erreurs ont la forme `{"error": "<code>", "message": "<phrase en français>"}`.

## Comptes

| Méthode | Chemin | Droits | Usage |
|---|---|---|---|
| GET | `/info` | public | nom, version, protocole, `setup_required` ; `sso` : moyens de connexion ouverts (`google`, `github`, `password_users`), rien d'autre ; `lan` : `{port, urls, fingerprint}` quand l'écoute réseau local tourne, sinon null |
| POST | `/setup` | public, une fois | premier compte (admin) |
| POST | `/auth/login`, `/auth/logout` · GET `/auth/me` | — | session. Mot de passe coupé pour les utilisateurs (RG_01_03) : 403 `password_disabled`, les admins gardent le leur (RG_29_09). `/auth/me` donne aussi `has_password` et `identities` (comptes Google ou GitHub liés). Avec un second facteur (RG_29_15), un mot de passe bon renvoie `{mfa_required: true, mfa_token, expires_at}` au lieu d'une session : le jeton `sttm_…` vaut 5 minutes et 5 essais. `/auth/me` donne aussi `mfa` (`enabled`, `enabled_at`, `recovery_left`). RG_29_03 : après 5 échecs, par compte et par adresse IP, un délai de 30 s qui double à chaque échec (15 min au plus) ; le 5e échec l'annonce (401 avec `retry_after`, en secondes), puis 429 `too_many_attempts` avec l'en-tête `Retry-After` tant qu'il court, sans vérifier le mot de passe. Derrière un proxy inverse, `STT_TRUST_PROXY=1` prend l'adresse du client dans `X-Forwarded-For` |
| PATCH | `/auth/me` | connecté | `{name}` : son nom |
| POST | `/auth/password` | connecté | `{current, password}` : nouveau mot de passe (12 caractères au moins, RG_29_02) ; ses autres sessions sont fermées (`closed`) |
| POST | `/auth/sessions/close-others` | connecté | ferme ses autres sessions (RG_29_14) ; `closed` |
| POST | `/auth/login/2fa` | public | second temps de la connexion (RG_29_15) : `{mfa_token, code}` (code de l'application à 6 chiffres, ou code de secours) → `{token, user, mfa_used: totp \| recovery, recovery_left}`. Un code de l'application ne se rejoue pas ; un code de secours ne sert qu'une fois. 401 `bad_code` (avec `retry_after` au 5e échec), `mfa_expired` (jeton inconnu, expiré ou épuisé) ; 429 pendant le délai de RG_29_03, qui court sur le compte et l'adresse et n'est remis à zéro qu'une fois le code donné |
| GET | `/auth/2fa` | connecté | `mfa` (état du second facteur), `required` (exigé pour ce compte : admin, et réglage `require_2fa_admins`) |
| POST | `/auth/2fa/setup` | connecté | premier temps de la mise en place : `secret` (base32, 32 caractères), `uri` (`otpauth://totp/…`, pour le QR code), `expires_at` (15 min) ; 409 `mfa_enabled` s'il est déjà actif |
| POST | `/auth/2fa/enable` | connecté | `{code}` : le code de l'application active le second facteur → `recovery_codes` (dix, montrés une seule fois), `mfa` ; 400 `bad_code`, 410 `mfa_expired` |
| POST | `/auth/2fa/disable` | connecté | `{password, code}` (code de l'application ou de secours) → `mfa` ; 409 `mfa_required` pour un admin quand le réglage l'exige |
| POST | `/auth/2fa/recovery` | connecté | `{code}` → dix nouveaux `recovery_codes` ; les anciens ne servent plus |
| POST | `/users/:id/2fa/reset` | admin | retire le second facteur d'un autre compte (appareil perdu) ; pas le sien (400 `self`) |
| GET · POST | `/users` | admin | comptes : `role`, `status` (`actif`, `suspendu`), `last_login_at`, `has_password`, `sessions` (ouvertes) ; création directe avec mot de passe |
| PATCH | `/users/:id` | admin | `{role?, status?}` ; personne ne retire ses propres droits, et le cockpit garde un admin actif (RG_28_16). Suspendre ferme les sessions et les événements en direct du compte (code 4401) ; changer le rôle ferme ses événements en direct (code 4000) : la page se reconnecte avec ses nouveaux droits |
| POST | `/users/:id/sessions/revoke` | admin | ferme les sessions d'un autre compte (RG_29_14) |
| POST | `/users/:id/reset-link` | admin | lien de réinitialisation du mot de passe (RG_29_05) : `token` (`sttr_…`), montré une seule fois, valable 72 h, à usage unique |
| GET · POST | `/invitations` | admin | invitations en attente ; `{email, role}` : nouvelle invitation (RG_29_04), `token` (`stti_…`) montré une seule fois, 72 h, à usage unique ; elle remplace celle qui attendait pour le même e-mail |
| POST · DELETE | `/invitations/:id/renew` · `/invitations/:id` | admin | relance (nouveau lien, l'ancien ne sert plus) ; révocation |
| GET · POST | `/links/:token` | public | ce qu'ouvre un lien (`kind` : `invitation` ou `reinit`, `email`, `role`, `name`, `expires_at`) ; son usage : invitation `{name, password}` → compte créé et session ouverte (`token`, `user`) ; réinitialisation `{password}` → nouveau mot de passe, toutes les sessions du compte fermées. 404 lien inconnu, 410 `used_link` ou `expired_link` |
| GET · PATCH | `/settings/sso` | admin | SSO Google et GitHub (écran 16) : pour chacun `enabled`, `client_id`, `secret_set` (le secret n'est jamais renvoyé), `domains` (Google) ou `orgs` (GitHub), `tested` (un test a réussi avec ces identifiant et secret), `redirect_uri` (à déclarer chez le fournisseur) ; `password_users`, `auto_create`, `default_role`. PATCH : `{google?: {client_id?, secret?, domains?, enabled?}, github?: {client_id?, secret?, orgs?, enabled?}, password_users?, auto_create?, default_role?}`. Changer l'identifiant ou le secret coupe le fournisseur et demande un nouveau test ; 409 `not_tested`, `not_configured`, `no_sso` (couper le mot de passe sans SSO actif, RG_16_14). Le dernier SSO coupé rouvre le mot de passe à tous |
| POST | `/auth/sso/:provider/start` | public ; admin pour `test` | `{mode: login \| test}` → `{url}` : l'adresse du fournisseur, avec `state` (10 min, à usage unique), PKCE et `nonce` pour Google, `read:org` pour GitHub si des organisations sont exigées. `test` essaie les réglages sans connexion (RG_16_16) |
| GET | `/auth/sso/:provider/callback` | navigateur | retour du fournisseur : échange du code, identité vérifiée, compte retrouvé, lié, créé ou refusé ; redirige vers `<cockpit>/#sso/<code>` |
| POST | `/auth/sso/exchange` | public | `{code}` (2 min, à usage unique) → `{kind: session, token, user, how}` (`how` : `lie`, `liaison`, `invitation`, `creation`), `{kind: mfa, mfa_token}` (second facteur attendu, à donner à `/auth/login/2fa`), `{kind: test, email, name}`, ou `{kind: error, message}` ; 410 `sso_expired` |
| GET | `/users/directory` | superviseur, admin | annuaire des comptes actifs (`id`, `name`, `role`, sans e-mail) : pour choisir les membres et le superviseur d'un projet |

## Journal d'audit (RG_28_10)

| Méthode | Chemin | Droits | Usage |
|---|---|---|---|
| GET | `/audit?action=&actor=&q=&before=&limit=` | admin | entrées les plus récentes d'abord, 50 par page (`limit` : 200 au plus) ; `next` : l'`id` à passer en `before` pour la page suivante, `null` à la fin. Filtres : `action` exacte (`compte.modifie`) ou famille terminée par un point (`persona.`), `actor` (id du compte), `q` (texte cherché dans l'auteur, la cible, la note et les valeurs). `actors` : les auteurs présents au journal, pour le filtre de l'écran |

Une entrée : `id`, `at`, `actor_id`, `actor_name` (le nom au moment de l'action ; `null` pour un lien d'invitation ou de réinitialisation utilisé sans compte connecté, sauf quand le compte est connu), `action`, `target_kind`, `target_id`, `target_label`, `before`, `after` (les seuls champs qui changent ; l'état entier pour une création ou une suppression), `note`, `ip`. Seules les actions réussies (2xx) sont inscrites. Jamais de mot de passe, de jeton, de lien d'accès, de code d'enrôlement ni de condensat ; un texte de plus de 160 caractères (consignes d'une persona) n'y laisse que sa longueur ; les comptes y figurent par leur nom.

| Famille | Actions |
|---|---|
| `compte.` | `premier_admin`, `cree` (aussi par création automatique SSO, RG_16_24), `sso_lie` (Google ou GitHub lié à un compte existant à sa connexion), `modifie` (rôle, état ; RG_16_04), `sessions_fermees`, `lien_reinit`, `mdp_reinitialise`, `mdp_change` ; second facteur (RG_29_15) : `2fa_active`, `2fa_desactive`, `2fa_codes` (nouveaux codes de secours), `2fa_secours` (connexion avec un code de secours), `2fa_reinit` (retiré par un admin, ou en ligne de commande) |
| `profil.` | `modifie` (RG_17_21) |
| `invitation.` | `creee` (RG_16_02), `renouvelee`, `revoquee`, `acceptee` |
| `persona.`, `personas.` | `persona.creee`, `persona.modifiee` (RG_13_30), `persona.archivee` (RG_12_28), `persona.restauree` ; `personas.exportees` (RG_12_08), `personas.importees` (import appliqué, pas l'aperçu), `personas.par_defaut` (RG_12_04) |
| `projet.` | `cree`, `modifie` (équipe comprise, RG_04_13), `archive`, `restaure` (RG_03_21), `supprime` (RG_03_23, avec l'état du projet) |
| `tache.` | `fusionnee` : branche fusionnée par le runner (RG_05_14), au nom de qui a lancé la fusion, ou sans auteur pour une fusion d'office |
| `machine.` | `code_enrolement` (jamais le code), `modifiee`, `revoquee`, `canal` (canal, épinglage ; RG_15_22), `mise_a_jour`, `retour_arriere` |
| `release.` | `publiee`, `promue` (RG_15_05), `retiree` (RG_15_19), `politique`, `deploiement` |
| `reglages.` | `modifies` (enrôlement par les utilisateurs, second facteur exigé), `sso` (mot de passe, fournisseurs, domaines, organisations, création automatique ; un secret n'y figure que par « définie · » et une empreinte de sa version scellée), `sso_teste` |
| `fil.` | `consulte` : un admin lit le fil privé d'un autre compte (RG_07_12), au plus une fois par heure et par fil |
| `consommation.` | `exportee` : « Copier en CSV » de l'écran Consommation (RG_11_03) |

## Personas et machines

| Méthode | Chemin | Droits | Usage |
|---|---|---|---|
| GET | `/personas` | connecté | fiches actives (`?archived=1` : toutes, avec `status`) |
| POST · PUT | `/personas` · `/personas/:id` | admin | création (version 1), enregistrement. Validées par `persona.schema.json`, puis entre fiches : prénom, id et alias uniques, casse et accents ignorés, archivées comprises (RG_30_08) ; relecteur : une autre persona active (RG_30_17) ; prompt présent dans le pack ; chemins relatifs au dépôt. La version suit ce que reçoit le CLI : suivante si le prénom, le rôle, le prompt, les consignes, le moteur ou le modèle changent, ce qui ouvre une nouvelle session (RG_30_14) ; la fiche remplacée va dans l'historique. La seule cheffe de projet active garde son rôle |
| POST | `/personas/:id/archive` · `/personas/:id/restore` | admin | archivage : refusé (409) pour la seule cheffe de projet active (`last_lead`, RG_30_13) et tant que la persona a des exécutions en file ou en cours (`busy`, RG_30_15) ; réactivation |
| GET | `/personas/:id/history` | admin | fiches remplacées, de la plus récente : `version`, `name`, `replaced_at`, `replaced_by` |
| GET | `/prompts` | admin | RG_30_18 : `common` (`version`, `text` en service), `personas` (`id`, `name`, `role`, `version`, `own_role`, `role_text`, `consignes`), `proposals` (en attente, puis les 30 dernières tranchées : `target`, `part`, `text`, `base`, `summary`, `status`, `proposed_by`, `requested_by`, `decided_by`, `note`, `version`…) |
| POST | `/prompts/proposals/:id` | admin | RG_30_19 : `{action: "validate" \| "refuse", note?}`. 409 `state` si déjà tranchée, 409 `stale` si le texte en service a changé depuis la proposition |
| GET | `/prompts/:target/versions` | admin | RG_30_20 : `target` vaut `commun` ou l'id d'une persona ; `current` et `versions` (`version`, `text`, `role_path`, `role_override`, `consignes`, `note`, `by_user`, `created_at`) ; la version 0 des règles communes est celle du pack |
| POST | `/prompts/:target/versions/:version/restore` | admin | RG_30_21 : nouvelle version qui reprend le texte de `version` ; 409 si c'est déjà la version en service |
| GET | `/personas/catalog` | admin | ce que propose l'éditeur : `templates` (fiches du pack, modèles de rôle, RG_30_04), `prompts` (`_commun` et `prompts/<rôle>.md`), `prenoms` (`config/prenoms.yaml`, RG_30_07) |
| POST | `/personas/preview` | admin | fiche en cours d'édition → `problems`, `prompt` (le prompt système que recevra le CLI : règles communes avec l'équipe active, prompt du rôle au nom de la persona, consignes), `version` qu'aurait la fiche enregistrée |
| GET | `/personas/export` | admin | fiches actives (`?archived=1` : toutes) au format du pack, un document YAML par fiche, sans état (`application/yaml`) |
| POST | `/personas/import` | admin | `{yaml, apply}` : documents YAML, chacun une fiche, une liste ou `{personas: [...]}` → `rows` (`id`, `name`, `kind` : `ajout`, `modification` ou `erreur`, `errors`), `applied`. Rien n'est enregistré si une fiche est invalide (RG_30_03) |
| POST | `/personas/restore` | admin | `{mode: add \| replace}` (RG_30_02) : `add` remet les fiches du pack manquantes ou archivées ; `replace` remet aussi les autres à leurs réglages par défaut et archive les personas hors du pack, sauf celles qui travaillent encore → `added`, `replaced`, `archived`, `busy` |
| GET | `/machines` | connecté | parc : `name`, `os`, `arch`, `version`, `labels`, `harnesses` (dernière sonde du runner : `provider`, `ok`, `version`, `models`, `error`), `git`, `owner_id`, `reserved`, `slots`, `running`, `online`, `last_seen` ; releases (lot S5) : `channel` (`stable`, `canary`), `pinned_version`, `target` (cible des releases annoncée par le runner), `protocol`, `updates` (le runner sait se mettre à jour), `prev_version` (gardée en `.prev`), `update` (dernière mise à jour : `phase`, `version`, `from`, `at`, `error`, `until`), `blocked_version` (version quittée, plus proposée d'office) ; `workdir` : dossier du runner sur sa machine (`~/.stt-cockpit/runners/<nom>`, `~` pour le dossier personnel), un projet y est dans `<workdir>/<projet>` ; `null` pour un runner qui ne l'annonce pas |
| POST | `/machines/enrollments` | admin, ou tout compte si `user_enroll` (RG_28_06) | `{label?, owner_id?}` → jeton d'enrôlement `sttj_…` à usage unique, `code`, `expires_at`, `owner_id` ; avec l'écoute réseau local, `code` vaut `stt1.<jeton>.<empreinte>` et la réponse donne `fingerprint` (`sha256:…`) et `urls`. Un admin choisit le rattachement (`owner_id`, compte actif, ou rien : partagée) ; un utilisateur enrôle toujours une machine rattachée à lui. La machine reçoit ce rattachement à sa première connexion |
| PATCH | `/machines/:uuid` | admin (RG_28_07) | `name` (64 caractères, lettres, chiffres, espace, `._-`), `slots` (entier de 1 à 64), `labels` (20 au plus, 32 caractères, sans espace), `owner_id` (compte actif ou `null`), `reserved`. Une machine partagée n'est réservée à personne : détacher lève la réservation |
| DELETE | `/machines/:uuid` | admin | révocation : la clé du runner ne sert plus, sa connexion est fermée (4001), la machine quitte le cockpit (`machine.removed`) |
| GET · PATCH | `/settings` | connecté · admin | réglages du cockpit : `user_enroll` (les utilisateurs enrôlent leurs machines, rattachées à eux ; non par défaut) ; `require_2fa_admins` (RG_29_15, non par défaut ; seul un admin qui a le sien peut l'activer, 409 `mfa_required` sinon). Quand il est actif, un admin sans second facteur reçoit 403 `mfa_required` sur les routes réservées aux admins, et garde le reste, Mon compte compris |

## Releases des runners (lot S5, RG_23, écran 15)

Admins seulement. Mode d'emploi : [runner-releases.md](runner-releases.md).

| Méthode | Chemin | Usage |
|---|---|---|
| GET | `/releases` | `channels` (`stable`, `canary` : version ou `null`), `policy`, `keys` (nombre de clés publiques), `releases_url`, `targets` (les six cibles), `releases` : `version`, `channel`, `status` (`active`, `remplacee`, `retiree`), `notes`, `protocol`, `created_at`, `created_by`, `promoted_at`, `targets` (`target`, `url`, `sha256`, `size`), `machines` |
| POST | `/releases` | `{version, channel?, notes?}` → 201 `{release}`. Le serveur télécharge `<releases_url>/runner-v<version>/manifest.json` et `.sig`, vérifie la signature avec les clés du pack (et `STT_RUNNER_RELEASE_KEYS`), la version, le protocole et les six cibles ; la version passe en tête du canal (défaut `canary` ; une rc ne va pas en stable ; plus récente que la tête du canal). 400 `bad_signature`, `invalid`, `protocol` (protocole hors de ceux du serveur), `targets` (cible manquante) ; 404 `not_found` si la release n'existe pas ; 409 `exists`, `no_keys` |
| POST | `/releases/promote` | la version canary passe en stable, mêmes binaires → `{release}` ; 409 `rc` pour une rc, `state` sans canary |
| POST | `/releases/:version/yank` | retire la version ; son canal revient à la précédente, les machines qui l'ont reviennent en arrière ou reçoivent celle du canal → `{release, channels}` |
| PATCH | `/releases/policy` | `auto`, `window` (`immediat`, `creuses`, `manuel`), `drain`, `probation_min` (5, 10, 30) → `{policy}` |
| POST | `/releases/channels/:channel/deploy` | propose tout de suite la version du canal à ses machines en retard, hors fenêtre → `{offered}` |
| PATCH | `/machines/:uuid/release` | `channel`, `pinned_version` (version non retirée, ou `null`) → `{machine}` |
| POST | `/machines/:uuid/update` | propose à la machine sa version visée → `{machine}` ; 409 `not_possible` avec la raison (hors ligne, protocole 2, sans clé, pas de binaire pour sa cible, déjà à jour) ou `busy` |
| POST | `/machines/:uuid/rollback` | la machine reprend sa version gardée en `.prev` → `{machine}` ; 409 `offline`, `no_prev`, `busy` |

## Projets (lot S1)

| Méthode | Chemin | Droits | Usage |
|---|---|---|---|
| GET | `/projects` | connecté | projets visibles (RG_33_02) |
| POST | `/projects` | superviseur, admin | `{id, name, description?, repo_url, main_branch?, members?, personas?, supervisor_id? (admin), repo_init?}` ; `description` : 200 caractères au plus. `repo_init: {stack}` (`node`, `java-maven`, `java-gradle`, `rust`, `python`, `autre`) : le dépôt est vide, une machine y fera le premier commit (RG_33_16) ; le projet porte alors `repo_state` (`a-initialiser`, `en-cours`, `echec`, puis `pret`), `repo_stack` et `repo_note` |
| POST | `/projects/:id/repo/init` | superviseur du projet, admin | après un échec du premier commit : `{action: "retry"}` le relance, `{action: "keep"}` garde le dépôt tel quel (RG_33_18) ; 409 si rien n'a échoué |
| GET | `/projects/:id` | qui voit le projet | projet, `people` (noms des membres), `team` (fiches), `lead` |
| PATCH | `/projects/:id` | superviseur du projet, admin | champs, `members`, `personas`, `status: archive \| actif`, `launch_mode: auto \| pilote` (lancement des tâches) ; `supervisor_id` : admin |
| DELETE | `/projects/:id` | admin, projet archivé | retire le projet du cockpit, sans toucher au dépôt |
| GET | `/projects/:id/threads` | qui voit le projet | ses fils privés et cadrages, le fil de réunion ; pour chacun `messages` (nombre), `last_at` et `active_runs` (exécutions en file ou en cours : `id`, `persona_id`, `user_id`, `status`, `effort`, `task_id`, `created_at`, `started_at`) |
| POST | `/projects/:id/threads` | membre, projet actif | `{persona_id}` : fil privé (retrouvé s'il existe) ; `{kind: "reunion"}` : fil commun |

## Sujets (lot S1)

| Méthode | Chemin | Droits | Usage |
|---|---|---|---|
| GET | `/sujets` | connecté | `?project=&assignee=<id>\|all&state=ouverts\|tous\|a-cadrer\|cadrage\|realisation\|clos\|abandonne&q=` ; par défaut les sujets ouverts du compte, ce qui l'attend en tête |
| POST | `/sujets` | membre d'un projet actif | `{project_id, title, description?, priority?, assignee_id?}` ; assigner à un autre : superviseur, admin |
| GET | `/sujets/:id` | assigné, créateur, superviseur, admin | sujet (état déduit, `waiting`, `cadrage_thread_id`) et historique |
| PATCH | `/sujets/:id` | idem | champs ; `assignee_id` : superviseur, admin ; `action: close \| abandon \| reopen` (`confirm` si des tâches restent ouvertes) |
| POST | `/sujets/:id/cadrage` | personne assignée | ouvre le fil de cadrage avec la cheffe de projet (201) ou le retrouve (200) : `thread` (le fil complet), `started`, `run_id` |

## Plans, lots et tâches (lot S2)

| Méthode | Chemin | Droits | Usage |
|---|---|---|---|
| GET | `/projects/:id/tasks` | qui voit le projet | kanban : `lots` et `tasks` (statut, dépendances, persona, fil, `usage`) |
| GET | `/projects/:id/plans` | qui voit le projet | plans proposés, validés, refusés |
| GET | `/plans/:id` | qui voit le projet | plan et son contenu (`data`) |
| POST | `/plans/:id/decision` | personne du fil (en réunion : celle dont le message a produit le plan, `requested_by`), superviseur, admin | `{action: validate \| refuse, plan?}` ; `plan` : version amendée, revalidée ; 409 si le plan est déjà décidé |
| GET | `/tasks/:id` | qui voit le projet | tâche |
| POST | `/tasks/:id/retry` | superviseur, admin, personne qui a validé le plan (ou fait la demande directe) | tâche de plan en échec, bloquée ou annulée ; `{assignee?}` : autre persona de l'équipe |
| POST | `/tasks/:id/cancel` | idem | annule la tâche et son exécution en cours |
| POST | `/tasks/:id/close` | superviseur, admin | clôture à la main une tâche qui n'est pas en cours |
| POST | `/tasks/:id/move` | comme `cancel` ; `terminee` : comme `close` | glisser-déposer du kanban, `{to}` : `en-cours` lance une tâche de plan dont les dépendances sont terminées (elle part tout de suite, ou après la tâche en cours de sa persona) ; `a-faire` la remet au backlog, en arrêtant proprement son exécution ; `annulee` l'annule ; `terminee` la clôt à la main. Réponse `{task, note}`, la note dit ce qui s'est passé. 409 avec la raison : dépendance pas terminée (`T2 attend T1 (en cours).`), tâche en revue, terminée, persona hors de l'équipe, demande directe ; `en-revue` ne se dépose pas |
| POST | `/tasks/:id/review` | membre, superviseur, admin | `{action: "validate"}` (RG_33_12) : valide la revue ; venant du superviseur ou d'un admin, la branche part en fusion, sinon elle attend le superviseur. `{action: "rework", note}` (RG_25_08) : renvoie une tâche de plan en revue, pas encore partie en fusion, à son autrice avec les corrections ; elle repart sur sa branche et dans son fil, et sa tâche de revue repassera |
| POST | `/tasks/:id/merge` | superviseur, admin | RG_33_14 : `{action?: "authorize"}` (par défaut) autorise ou lance la fusion : branche en revue, fusion demandée (`a-autoriser`) ou refusée, relance après un conflit, une vérification ou une erreur, branche d'une tâche close sans fusion. `{action: "refuse", note?}` refuse une fusion demandée (409 si aucune n'attend) |
| GET | `/tasks/:id/diff` | qui voit le projet | diff de la branche depuis son point de départ : `files` (`status`, `path`), `patch` (200 Ko au plus), `truncated` |

Chaque tâche renvoyée par l'API ou par l'événement `task.updated` porte aussi `usage` (exécutions finies : `runs`, `tokens`, `machine_ms`, `cost_usd`) et `run_machine` (machine de l'exécution en cours, sinon null).

Statuts d'une tâche : `a-faire`, `prete`, `en-cours`, `en-revue` (travail livré, en attente de revue ou de fusion), `terminee`, `bloquee`, `echec`, `annulee`. Origine : `plan` ou `direct`.

Champs git d'une tâche (lot S3) : `branch`, `wt_key`, `wt_machine`, `head`, `commits`, `files`, `merge_state` (`ouverte`, `revue-approuvee`, `revue-validee`, `a-fusionner`, `en-cours`, `fusionnee`, `conflit`, `tests-ko`, `erreur`), `merge_note` (conflits ou sortie de la vérification), `review_ok_by`, `merged_by`, `merged_at`, `resolves` (tâche de résolution : la tâche d'origine).

## Explorateur du dépôt (lot S3, RG_33_09)

Lecture seule, depuis le clone du cockpit (mis à jour au plus toutes les 30 s). 503 `repo_unavailable` si le dépôt est injoignable depuis le serveur.

| Méthode | Chemin | Droits | Usage |
|---|---|---|---|
| GET | `/projects/:id/repo/branches` | qui voit le projet | branches, du plus récent commit au plus ancien ; 409 `repo_not_ready` tant que le dépôt attend son premier commit, comme les autres routes `/repo/` |
| GET | `/projects/:id/repo/tree` | idem | `?ref=` (défaut : branche principale) `&path=` : entrées `dir`, `file`, `link`, `submodule` |
| GET | `/projects/:id/repo/file` | idem | `?ref=&path=` : contenu (1 Mo au plus, `truncated`), `binary` sans contenu |
| GET | `/projects/:id/repo/commits` | idem | `?ref=&ahead=1&since=<ms>&limit=` (500 au plus, 30 par défaut) : `sha`, `branch` (sans `ref` : toutes les branches, et la branche par laquelle le commit est atteint), `author`, `at`, `subject`, `files` ; `ahead=1` : seulement les commits de la branche absents de la principale |
| GET | `/projects/:id/repo/diff` | idem | `?ref=` : diff de la branche depuis son départ de la principale, comme celui d'une tâche (`files`, `patch`, `truncated`) |

Une branche absente du clone le fait relire une fois (une tâche vient peut-être de la pousser) ; la fin d'une tâche qui a poussé sa branche le marque aussi à relire.

## Fils et exécutions

| Méthode | Chemin | Usage |
|---|---|---|
| GET, POST | `/threads/:id/messages` | lecture ; envoi (`@nom`, `@nom!effort`, ou `!effort` seul pour les personas visées sans effort propre, retiré du prompt) ; sans mention, la persona du fil répond, ou la cheffe de projet dans la réunion (RG_30_13) ; refusé (409) dans un projet archivé |
| GET · POST `/runs/:id/cancel` | `/runs/:id` | détail et événements d'une exécution, annulation. En file, `waiting` dit ce qu'elle attend : aucune machine en ligne, aucune qui a le moteur, aucune qui annonce le modèle de la persona, aucune avec git, placement, réservation, machines occupées, ou la machine qui garde sa session |
| POST | `/usage/export` | `{scope, days, rows}` : l'écran Consommation déclare un « Copier en CSV », inscrit au journal d'audit (RG_11_03) ; la copie se fait dans le navigateur, sur des données déjà affichées |
| GET | `/usage/board?scope=&days=&tz=` | tableau de bord de l'écran Consommation (lot W8) : `scope` un projet visible ou `all` (les projets visibles ; pour un admin, aussi les fils hors projet), `days` (30 par défaut, 90 au plus), `tz` (décalage du navigateur). Renvoie `projects`, `rows` (par jour local, persona, moteur, machine, compte et projet : `t` tokens, `input`, `cached`, `c` équivalent coût, `priced` exécutions dont le coût est connu, `ms` temps machine, `runs`), `human` (temps humain actif par jour, compte et projet) et `budgets` (budget du jour de chaque persona active, toutes exécutions confondues : `tokens`, `usd`, plafonds, `ratio`). Lot indicateurs : `human` porte aussi `lot` et `kind` (`active`, `review`) ; `manual` (temps hors outil par jour, compte, projet et lot) ; `decisions` (attentes de décision par jour de la réponse, compte, projet et `kind` : `plan`, `question`, `revue` ; `n`, `wait_ms`) ; `lots` (lots de plan du périmètre des 90 derniers jours ou encore ouverts, 40 au plus, sur toute leur durée et toute l'équipe : `tasks`, `done`, `open`, `estimate_h` et `estimated`, `human_ms` dont `review_ms` et `manual_ms`, `lever` (RG_26_10, null sans estimation ou sous une minute), `machine_ms`, `elapsed_ms` (RG_26_08), `reworked` sur `started` avec `reworks` et `retries` (RG_26_11), `decisions`, `wait_ms`). Les autres comptes n'y sont nommés que pour un admin (`user` null, RG_28_04) |
| POST | `/usage/heartbeat` | battement du temps humain actif (RG_26_05) : `{project_id, task_id?, plan_id?, review?}` (projet visible, ou null ; la tâche ou le plan au premier plan, et s'il s'agit de sa revue) ; le serveur ajoute le temps écoulé depuis le battement précédent du compte, 15 s au plus, au projet, au lot de la tâche ou du plan (un plan pas encore validé garde son temps, reporté sur son lot à la validation), en temps actif ou de revue, et ignore un battement en double (`counted_ms`) |
| GET · POST | `/usage/manual` | temps hors outil (RG_26_05, `manual`) : les saisies du compte sur les 90 derniers jours (`?all=1` : de tous, pour un admin) ; `{project_id?, lot_id?, day, minutes, label}` → 201 `{entry}`. 1 minute à 12 heures en minutes entières, `day` (`AAAA-MM-JJ`) dans les 90 derniers jours, `label` (120 caractères), projet visible, lot de plan du projet |
| DELETE | `/usage/manual/:id` | retire une saisie : la sienne, ou n'importe laquelle pour un admin |
| GET | `/usage?days=` | consommation agrégée (superviseur, admin) |
| GET | `/usage/me/days?since=&tz=` | activité du compte par jour local (`tz` : décalage du navigateur en minutes, comme `getTimezoneOffset`) : `days` → `{p, t, m}` (prompts, tokens, temps machine), six mois au plus |
| GET | `/usage/me?since=` | consommation du compte connecté depuis `since` (ms ; 24 h par défaut, un an au plus) : `runs`, `tokens`, `machine_ms`, `cost_usd` |
| POST | `/messages/:id/cards/:n` | `{action}` : répond à la carte `n` du message par son action de rang `action` (lot S4, RG_34_08) ; 409 `answered` si la carte a déjà sa réponse, 400 pour une action qui ne fait que naviguer |

Un message de persona peut porter des cartes de décision (bloc ```` ```card ```` en JSON) : `meta.cards` les donne nettoyées, dans l'ordre des blocs, `null` pour un bloc illisible. Le cockpit publie aussi ses cartes (`from_kind: system`) : revue prête, échec, livrable, dans le fil qui suit le lot (celui du plan validé, ou le fil de la demande directe), avec `meta.task_id`. Une carte : `kind` (`decision`, `alerte`, `info`, `revue`, `tache`, `livrable`, `echec`), `level`, `title`, `text`, `fields` (`[libellé, valeur]`, six au plus), `actions` (quatre au plus : `{label, act, arg, primary?}`). Actions : `choose` (`arg` : texte écrit dans le fil au nom de qui répond ; la persona répond), `goto` (`arg` : `accueil`, `equipe`, `taches`, `consommation`, `projet`, `projets` ou `compte`) ; pour le cockpit seulement, `open-doc` (`arg` : `{project_id, branch, path}`) et `merge` (`arg` : `{task_id}` : valide la revue, ou fusionne une revue déjà validée). Seules `choose` et `merge` comptent comme réponse : `answers` donne, par rang de carte, `{action, label, by_id, by_name, note, at}`.

## Notifications (lot S4, RG_35)

| Méthode | Chemin | Usage |
|---|---|---|
| GET | `/notifications` | les quarante plus récentes du compte (`kind`, `level` : `info`, `good`, `warn`, `bad`, `title`, `text`, `project_id`, `link`, `created_at`, `read_at`) et `unread` |
| POST | `/notifications/:id/read` | marque lue une notification du compte ; renvoie `unread` ; 404 si elle n'est pas la sienne |
| POST | `/notifications/read-all` | marque tout lu |

`link` dit où mener : `screen` (`accueil`, `equipe`, `taches`, `projet`, `consommation`, `machines`…), et selon le cas `tab`, `thread_id`, `task_id`, `plan_id`, `sujet_id`, `machine_uuid`, `persona_id`. Gardées 30 jours, 200 au plus par compte.

| Événement (`kind`) | Public | Niveau |
|---|---|---|
| `plan.a-valider` : plan proposé | personne qui a fait la demande | info |
| `tache.revue` : revue demandée | membres du projet (superviseur et membres) | info |
| `tache.terminee` : tâche de plan terminée sans fusion | membres du projet | good |
| `fusion` : branche fusionnée | membres du projet | good |
| `fusion.a-faire` : revue validée par un membre, fusion attendue | superviseur du projet | info |
| `tache.echec` : tâche en échec ou bloquée | membres du projet ; demande directe : la personne qui l'a faite | bad |
| `budget` : budget du jour d'une persona à 80 %, puis 100 % | admins et comptes des projets actifs dont elle est dans l'équipe | warn, puis bad |
| `machine.hors-ligne`, `machine.retour` | admins | bad, good |
| `sujet.assigne` : sujet confié ou réassigné par quelqu'un d'autre | personne assignée | info |
| `sujet.plan-valide` : plan d'un sujet validé | créateur du sujet, s'il n'en est pas l'assigné | good |
| `release.publiee`, `release.retiree` : version du runner publiée, retirée | admins, sauf l'auteur | good, warn |
| `release.echec` : mise à jour échouée, ou retour seul en arrière | admins | bad |
| `release.retour` : retour arrière demandé depuis le cockpit, fait | admins | warn |

## Événements (`/ws/client?token=…`)

`message.created`, `run.updated`, `run.event`, `machine.updated`, `machine.removed` (`uuid`), `persona.updated`, `project.updated`, `project.deleted`, `sujet.updated`, `plan.updated`, `task.updated`, `card.answered` (`message_id`, `card`, `answer`), `release.updated` (versions, canaux ou politique changés ; admins), `audit.created` (`entry` : une entrée du journal d'audit ; admins). Chaque événement ne part qu'aux comptes concernés (propriétaire du fil, membres du projet pour le fil de réunion et le projet, assigné, créateur et superviseur pour un sujet) ; les admins reçoivent tout.

`notification.created` (`notification`, `unread`) et `notification.read` (`ids` ou `"all"`, `unread`) ne partent qu'au compte destinataire, admins compris (RG_35_01).

# API du serveur (v1)

REST sous `/api/v1`, JSON, jeton `Authorization: Bearer stts_…` obtenu par `POST /auth/login`. Les erreurs ont la forme `{"error": "<code>", "message": "<phrase en français>"}`.

## Comptes

| Méthode | Chemin | Droits | Usage |
|---|---|---|---|
| GET | `/info` | public | nom, version, protocole, `setup_required` ; `lan` : `{port, urls, fingerprint}` quand l'écoute réseau local tourne, sinon null |
| POST | `/setup` | public, une fois | premier compte (admin) |
| POST | `/auth/login`, `/auth/logout` · GET `/auth/me` | — | session |
| GET, POST · PATCH `/users/:id` | `/users` | admin | comptes, rôles (`user`, `superviseur`, `admin`), statut |

## Personas et machines

| Méthode | Chemin | Droits | Usage |
|---|---|---|---|
| GET | `/personas` | connecté | fiches actives (`?archived=1` : toutes) |
| POST · PUT `/personas/:id` · POST `/personas/:id/archive` | `/personas` | admin | création, nouvelle version, archivage |
| GET | `/machines` | connecté | parc, harnesses, état en ligne |
| POST | `/machines/enrollments` | admin | jeton d'enrôlement `sttj_…` à usage unique, `expires_at` ; avec l'écoute réseau local : `code` (`stt1.<jeton>.<empreinte>`, à donner au runner), `fingerprint` (`sha256:…`), `urls` |
| PATCH, DELETE | `/machines/:uuid` | admin | réglages, révocation |

## Projets (lot S1)

| Méthode | Chemin | Droits | Usage |
|---|---|---|---|
| GET | `/projects` | connecté | projets visibles (RG_33_02) |
| POST | `/projects` | superviseur, admin | `{id, name, repo_url, main_branch?, members?, personas?, supervisor_id? (admin)}` |
| GET | `/projects/:id` | qui voit le projet | projet, `people` (noms des membres), `team` (fiches), `lead` |
| PATCH | `/projects/:id` | superviseur du projet, admin | champs, `members`, `personas`, `status: archive \| actif` ; `supervisor_id` : admin |
| DELETE | `/projects/:id` | admin, projet archivé | retire le projet du cockpit, sans toucher au dépôt |
| GET | `/projects/:id/threads` | qui voit le projet | ses fils privés et cadrages, le fil de réunion |
| POST | `/projects/:id/threads` | membre, projet actif | `{persona_id}` : fil privé (retrouvé s'il existe) ; `{kind: "reunion"}` : fil commun |

## Sujets (lot S1)

| Méthode | Chemin | Droits | Usage |
|---|---|---|---|
| GET | `/sujets` | connecté | `?project=&assignee=<id>\|all&state=ouverts\|tous\|a-cadrer\|cadrage\|realisation\|clos\|abandonne&q=` ; par défaut les sujets ouverts du compte, ce qui l'attend en tête |
| POST | `/sujets` | membre d'un projet actif | `{project_id, title, description?, priority?, assignee_id?}` ; assigner à un autre : superviseur, admin |
| GET | `/sujets/:id` | assigné, créateur, superviseur, admin | sujet (état déduit, `waiting`, `cadrage_thread_id`) et historique |
| PATCH | `/sujets/:id` | idem | champs ; `assignee_id` : superviseur, admin ; `action: close \| abandon \| reopen` (`confirm` si des tâches restent ouvertes) |
| POST | `/sujets/:id/cadrage` | personne assignée | ouvre le fil de cadrage avec la cheffe de projet (201) ou le retrouve (200) |

## Plans, lots et tâches (lot S2)

| Méthode | Chemin | Droits | Usage |
|---|---|---|---|
| GET | `/projects/:id/tasks` | qui voit le projet | kanban : `lots` et `tasks` (statut, dépendances, persona, fil, `usage`) |
| GET | `/projects/:id/plans` | qui voit le projet | plans proposés, validés, refusés |
| GET | `/plans/:id` | qui voit le projet | plan et son contenu (`data`) |
| POST | `/plans/:id/decision` | personne du fil, superviseur, admin | `{action: validate \| refuse, plan?}` ; `plan` : version amendée, revalidée ; 409 si le plan est déjà décidé |
| GET | `/tasks/:id` | qui voit le projet | tâche |
| POST | `/tasks/:id/retry` | superviseur, admin, personne qui a validé le plan (ou fait la demande directe) | tâche de plan en échec, bloquée ou annulée ; `{assignee?}` : autre persona de l'équipe |
| POST | `/tasks/:id/cancel` | idem | annule la tâche et son exécution en cours |
| POST | `/tasks/:id/close` | superviseur, admin | clôture à la main une tâche qui n'est pas en cours |
| POST | `/tasks/:id/review` | membre, superviseur, admin | `{action: "validate"}` (RG_33_12) : valide la revue ; venant du superviseur ou d'un admin, la branche part en fusion, sinon elle attend le superviseur |
| POST | `/tasks/:id/merge` | superviseur, admin | fusionne une branche en revue, ou relance une fusion refusée (conflit, vérification, erreur) |
| GET | `/tasks/:id/diff` | qui voit le projet | diff de la branche depuis son point de départ : `files` (`status`, `path`), `patch` (200 Ko au plus), `truncated` |

Statuts d'une tâche : `a-faire`, `prete`, `en-cours`, `en-revue` (travail livré, en attente de revue ou de fusion), `terminee`, `bloquee`, `echec`, `annulee`. Origine : `plan` ou `direct`.

Champs git d'une tâche (lot S3) : `branch`, `wt_key`, `wt_machine`, `head`, `commits`, `files`, `merge_state` (`ouverte`, `revue-approuvee`, `revue-validee`, `a-fusionner`, `en-cours`, `fusionnee`, `conflit`, `tests-ko`, `erreur`), `merge_note` (conflits ou sortie de la vérification), `review_ok_by`, `merged_by`, `merged_at`, `resolves` (tâche de résolution : la tâche d'origine).

## Explorateur du dépôt (lot S3, RG_33_09)

Lecture seule, depuis le clone du cockpit (mis à jour au plus toutes les 30 s). 503 `repo_unavailable` si le dépôt est injoignable depuis le serveur.

| Méthode | Chemin | Droits | Usage |
|---|---|---|---|
| GET | `/projects/:id/repo/branches` | qui voit le projet | branches, du plus récent commit au plus ancien |
| GET | `/projects/:id/repo/tree` | idem | `?ref=` (défaut : branche principale) `&path=` : entrées `dir`, `file`, `link`, `submodule` |
| GET | `/projects/:id/repo/file` | idem | `?ref=&path=` : contenu (1 Mo au plus, `truncated`), `binary` sans contenu |

## Fils et exécutions

| Méthode | Chemin | Usage |
|---|---|---|
| GET, POST | `/threads/:id/messages` | lecture ; envoi (`@nom`, `@nom!effort`) ; refusé (409) dans un projet archivé |
| GET · POST `/runs/:id/cancel` | `/runs/:id` | détail et événements d'une exécution, annulation |
| GET | `/usage?days=` | consommation agrégée (superviseur, admin) |

## Événements (`/ws/client?token=…`)

`message.created`, `run.updated`, `run.event`, `machine.updated`, `persona.updated`, `project.updated`, `project.deleted`, `sujet.updated`, `plan.updated`, `task.updated`. Chaque événement ne part qu'aux comptes concernés (propriétaire du fil, membres du projet pour le fil de réunion et le projet, assigné, créateur et superviseur pour un sujet) ; les admins reçoivent tout.

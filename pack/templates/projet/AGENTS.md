# Consignes des agents · {{nom}}

{{description}}

Ce dépôt est piloté par STT Cockpit : une équipe de personas (cheffe de projet, architecte, développeuses, relecteur…)
y travaille sous la supervision d'un humain, le DP, qui autorise chaque fusion.

## Langue

- Messages, documentation et commentaires en français ; noms et identifiants du code en anglais.

## Travail

- Chaque tâche se fait dans son worktree, sur sa branche `persona/…` : ne pousse jamais sur `{{branche}}`.
- Reste dans le périmètre de la tâche. Un commit par étape cohérente, avec un message clair qui cite le numéro de la
  tâche (par exemple `L1/T3`).
- Ne commite jamais de secret : clé, jeton, mot de passe, fichier `.env`.

## Livraison

- Une autre persona relit le travail ; la fusion dans `{{branche}}` attend ensuite l'autorisation du DP.
- `.stt/check` doit passer : le cockpit le lance avant chaque fusion et refuse celle qui échoue. Tiens-le à jour quand
  la pile évolue (tests, construction).

## Pile

- {{pile}}.

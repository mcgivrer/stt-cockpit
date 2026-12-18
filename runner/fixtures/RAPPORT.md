# Rapport du banc de contrat

## vibe 3.2.7

Modèle des scénarios en direct : mistral-5-0-nano.

| Vérification | Verdict | Détail |
|---|---|---|
| hors-ligne-premier-tour | ok | arguments acceptés (arrêt attendu : Couldn't load your connectors: Failed to load connectors (HTTP 401). Their tools are unavailable in this session.) |
| hors-ligne-reprise-lecture-seule | ok | arguments acceptés (arrêt attendu : Error: Session not found: 3f0c1a8e-2b7d-4c55-9e61-0a1b2c3d4e5f) |
| hors-ligne-docs-effort-max | ok | arguments acceptés (arrêt attendu : Couldn't load your connectors: Failed to load connectors (HTTP 401). Their tools are unavailable in this session.) |
| persona : exécution | ok | 6759 ms, modèle mistral-5-0-nano |
| persona : prompt système appliqué | ok | marqueur PERSONA-OK présent |
| persona : identifiant de session | ok | 3f4fb778-91a6-4c82-993a-11a537fffe6f |
| persona : usage | ok | entrée 6353 (cache 0), sortie 317 (réflexion 0), coût Some(0.0) |
| reprise : exécution | ok |  |
| reprise : contexte conservé | ok | mot de code retrouvé |
| reprise : persona conservée | ok |  |
| reprise : même session | ok | Some("3f4fb778-91a6-4c82-993a-11a537fffe6f") |
| reprise : nature de l'usage | ok | sortie tour 1 = 317, tour 2 = 141 : usage par exécution ; l'adaptateur le déclare par exécution |
| lecture seule : écriture bloquée | ok | aucun fichier, l'agent a répondu |
| écriture : fichier créé | ok | ok |
| annulation : arrêt propre | ok | cancelled en 7408 ms, code Some(3) |


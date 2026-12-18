# Rapport du banc de contrat

## vibe 3.2.7

| Vérification | Verdict | Détail |
|---|---|---|
| hors-ligne-premier-tour | ok | arguments acceptés (arrêt attendu : Couldn't load your connectors: Failed to load connectors (HTTP 401). Their tools are unavailable in this session.) |
| hors-ligne-reprise-lecture-seule | ok | arguments acceptés (arrêt attendu : Error: Session not found: 3f0c1a8e-2b7d-4c55-9e61-0a1b2c3d4e5f) |
| hors-ligne-docs-effort-max | ok | arguments acceptés (arrêt attendu : Couldn't load your connectors: Failed to load connectors (HTTP 401). Their tools are unavailable in this session.) |
| persona : exécution | ÉCHEC | turn/start failed: [forbidden] Mistral Large 4 requires a plan upgrade (infrastructure_failure) |
| persona : prompt système appliqué | ÉCHEC | marqueur PERSONA-OK absent |
| persona : identifiant de session | info | indécidable : exécution en échec |
| persona : usage | ÉCHEC | entrée 0 (cache 0), sortie 0 (réflexion 0), coût Some(0.0) |
| scénarios suivants | info | non lancés : corriger d'abord l'échec du premier tour |


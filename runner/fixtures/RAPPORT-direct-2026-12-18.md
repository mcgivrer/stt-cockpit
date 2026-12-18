# Rapport du banc de contrat

## vibe 3.2.7

| Vérification | Verdict | Détail |
|---|---|---|
| hors-ligne-premier-tour | ok | arguments acceptés (arrêt attendu : Couldn't load your connectors: Failed to load connectors (HTTP 401). Their tools are unavailable in this session.) |
| hors-ligne-reprise-lecture-seule | ok | arguments acceptés (arrêt attendu : Error: Session not found: 3f0c1a8e-2b7d-4c55-9e61-0a1b2c3d4e5f) |
| hors-ligne-docs-effort-max | ok | arguments acceptés (arrêt attendu : Couldn't load your connectors: Failed to load connectors (HTTP 401). Their tools are unavailable in this session.) |
| persona : exécution | ÉCHEC | Invalid API key (from MISTRAL_API_KEY in $VIBE_HOME/.env). Please check your API key and try again. (config_error) |
| persona : prompt système appliqué | ÉCHEC | marqueur PERSONA-OK absent |
| persona : identifiant de session | ok | d2acef1c-dca6-4c19-a873-5b7474141437 |
| persona : usage | ÉCHEC | entrée 0 (cache 0), sortie 0 (réflexion 0), coût Some(0.0) |
| reprise : exécution | ÉCHEC | Invalid API key (from MISTRAL_API_KEY in $VIBE_HOME/.env). Please check your API key and try again. (config_error) |
| reprise : contexte conservé | ÉCHEC | mot de code perdu |
| reprise : persona conservée | ÉCHEC |  |
| reprise : même session | ok | Some("d2acef1c-dca6-4c19-a873-5b7474141437") |
| reprise : nature de l'usage | info | indécidable : sortie du tour 1 trop courte (0) |
| lecture seule : écriture bloquée | ok | aucun fichier (error) |
| écriture : fichier créé | ÉCHEC | Invalid API key (from MISTRAL_API_KEY in $VIBE_HOME/.env). Please check your API key and try again. (config_error) |
| annulation : arrêt propre | ÉCHEC | error en 4764 ms, code Some(1) |


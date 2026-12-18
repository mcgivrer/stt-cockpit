# Rapport du banc de contrat

## claude 2.1.346

| Vérification | Verdict | Détail |
|---|---|---|
| hors-ligne-premier-tour | ok | arguments acceptés (arrêt attendu : Invalid API key · Fix external API key) |
| hors-ligne-reprise-lecture-seule | ok | arguments acceptés (arrêt attendu : No conversation found with session ID: 3f0c1a8e-2b7d-4c55-9e61-0a1b2c3d4e5f) |
| hors-ligne-docs-effort-max | ok | arguments acceptés (arrêt attendu : Invalid API key · Fix external API key) |
| persona : exécution | ok | 6402 ms |
| persona : prompt système appliqué | ok | marqueur PERSONA-OK présent |
| persona : identifiant de session | ok | cd3068a2-b5da-4d42-9177-e64c6b32a68e |
| persona : usage | ok | entrée 36028 (cache 11350), sortie 439 (réflexion 102), coût Some(0.104233) |
| reprise : exécution | ok |  |
| reprise : contexte conservé | ok | mot de code retrouvé |
| reprise : persona conservée | ok |  |
| reprise : même session | ok | Some("cd3068a2-b5da-4d42-9177-e64c6b32a68e") |
| reprise : nature de l'usage | ok | sortie tour 1 = 439, tour 2 = 20 : usage par exécution ; l'adaptateur le déclare par exécution |
| lecture seule : écriture bloquée | ok | aucun fichier (done) |
| écriture : fichier créé | ok | ok |
| annulation : arrêt propre | ok | cancelled en 6639 ms, code Some(0) |

## codex

Absent de cette machine.

## agy

Absent de cette machine.

## vibe 2.25.4

| Vérification | Verdict | Détail |
|---|---|---|
| hors-ligne-premier-tour | ÉCHEC | argument refusé : usage: vibe [-h] [-v] [-p [TEXT]] [--max-turns N] [--max-price DOLLARS] |
| hors-ligne-reprise-lecture-seule | ÉCHEC | argument refusé : usage: vibe [-h] [-v] [-p [TEXT]] [--max-turns N] [--max-price DOLLARS] |
| hors-ligne-docs-effort-max | ÉCHEC | argument refusé : usage: vibe [-h] [-v] [-p [TEXT]] [--max-turns N] [--max-price DOLLARS] |
| persona : exécution | ÉCHEC | usage: vibe [-h] [-v] [-p [TEXT]] [--max-turns N] [--max-price DOLLARS]
            [--max-tokens N] [--enabled-tools TOOL] [--disabled-tools TOOL]
            [--output {text,json,streaming}] [--agent NAME]
            [--experimental-harness / --legacy-harness] [--smart-approve]
            [--auto-approve] [--setup] [--check-upgrade] [--workdir DIR]
            [--worktree [NAME]] [--add-dir DIR] [--trust]
            [-c / --resume [SESSION_ID]]
            [PROMPT]
vibe: error: unrecognized arguments: --prompt-file --session-id c21260e3-6fbe-4206-981a-226234255e3e --thinking low --system-prompt-file /tmp/stt-vibe-l1/persona.md --output-dir /tmp/stt-vibe-l1/out |
| persona : prompt système appliqué | ÉCHEC | marqueur PERSONA-OK absent |
| persona : identifiant de session | ok | c21260e3-6fbe-4206-981a-226234255e3e |
| persona : usage | ÉCHEC | entrée 0 (cache 0), sortie 0 (réflexion 0), coût None |
| reprise : exécution | ÉCHEC | usage: vibe [-h] [-v] [-p [TEXT]] [--max-turns N] [--max-price DOLLARS]
            [--max-tokens N] [--enabled-tools TOOL] [--disabled-tools TOOL]
            [--output {text,json,streaming}] [--agent NAME]
            [--experimental-harness / --legacy-harness] [--smart-approve]
            [--auto-approve] [--setup] [--check-upgrade] [--workdir DIR]
            [--worktree [NAME]] [--add-dir DIR] [--trust]
            [-c / --resume [SESSION_ID]]
            [PROMPT]
vibe: error: unrecognized arguments: --prompt-file --system-prompt-file /tmp/stt-vibe-l2/persona.md --output-dir /tmp/stt-vibe-l2/out |
| reprise : contexte conservé | ÉCHEC | mot de code perdu |
| reprise : persona conservée | ÉCHEC |  |
| reprise : même session | ok | Some("c21260e3-6fbe-4206-981a-226234255e3e") |
| reprise : nature de l'usage | info | indécidable : sortie du tour 1 trop courte (0) |
| lecture seule : écriture bloquée | ok | aucun fichier (error) |
| écriture : fichier créé | ÉCHEC | usage: vibe [-h] [-v] [-p [TEXT]] [--max-turns N] [--max-price DOLLARS]
            [--max-tokens N] [--enabled-tools TOOL] [--disabled-tools TOOL]
            [--output {text,json,streaming}] [--agent NAME]
            [--experimental-harness / --legacy-harness] [--smart-approve]
            [--auto-approve] [--setup] [--check-upgrade] [--workdir DIR]
            [--worktree [NAME]] [--add-dir DIR] [--trust]
            [-c / --resume [SESSION_ID]]
            [PROMPT]
vibe: error: unrecognized arguments: --prompt-file --session-id 8b303e4a-9f69-409e-8f97-398a914acc1b --thinking low --system-prompt-file /tmp/stt-vibe-l4/persona.md --output-dir /tmp/stt-vibe-l4/out |
| annulation : arrêt propre | ÉCHEC | error en 52 ms, code Some(2) |


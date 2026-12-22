# Gabarits d'un nouveau projet

Fichiers du premier commit qu'un runner pousse dans le dépôt vide d'un nouveau projet (RG_33_16). Le serveur remplace
`{{nom}}`, `{{description}}`, `{{branche}}`, `{{pile}}` et `{{verification}}`, puis envoie les fichiers au runner.

| Fichier du gabarit | Dans le dépôt |
|---|---|
| `LISEZMOI.md` | `README.md` |
| `AGENTS.md` | `AGENTS.md` : consignes des agents (Codex, Mistral Vibe, Antigravity les lisent) |
| `CLAUDE.md` | `CLAUDE.md` : Claude Code, qui importe `AGENTS.md` |
| `gitignore/commun.gitignore` puis `gitignore/<pile>.gitignore` | `.gitignore` |
| `check/<pile>.sh` | `.stt/check` (exécutable), lancé avant chaque fusion |
| `check/<pile>.cmd` | `.stt/check.cmd`, sa version pour les runners Windows |

Piles : `node`, `java-maven`, `java-gradle`, `rust`, `python`, `autre`. Une vérification ne fait rien tant que le
projet n'a pas son fichier de construction (`package.json`, `pom.xml`…), pour que les premières fusions passent.

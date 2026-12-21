# STT Cockpit — consignes pour les agents

- Langue : français (code en anglais, commentaires et messages utilisateur en français).
- Serveur : Node 22.18+, TypeScript exécuté nativement (`.ts` dans les imports, `erasableSyntaxOnly`). Pas d'étape de build.
- Vérifier avant de rendre la main : `npm test` (racine), `cd server && npx tsc --noEmit`, `cargo test`.
- Livraison : une branche et une pull request vers `main` par lot (`lot/<sujet>`), avec les vérifications faites et des captures pour ce qui se voit. Jamais de poussée directe sur `main` : le DP relit et fusionne.
- Le protocole serveur/runner est écrit deux fois : `server/src/protocol.ts` et `runner/src/protocol.rs`. Toute modification touche les deux et `PROTOCOL_VERSION`.
- Un nouveau harness = un adaptateur dans `runner/src/adapters/`, un bloc dans `pack/config/providers.yaml`, l'enum `provider` des schémas du pack et `server/src/protocol.ts`.
- Toute modification d'adaptateur passe par `stt-runner contract` (voir `docs/tests-de-contrat.md`) ; les flux réels enregistrés vont dans `runner/fixtures/`.
- `desktop/` n'est pas dans le workspace Cargo racine (dépend de WebKitGTK).
- Git côté runner (`runner/src/git.rs`) : commandes typées uniquement, jamais de shell venu du serveur ; tout nouveau cas est testé sur de vrais dépôts temporaires.

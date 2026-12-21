# Releases des runners (lot S5)

Les runners se mettent à jour seuls, depuis le cockpit, avec des binaires signés publiés par la CI. Ce document dit comment mettre la chaîne en place une fois, puis comment publier et déployer une version. Les règles viennent de la spec ([Mises à jour automatiques](spec/harness-multi-personas.md#mises-à-jour-automatiques), écran [15](spec/maquettes-des-ecrans.md#15--releases-des-runners)) ; les choix faits en S5 sont dans [lots-serveur.md](lots-serveur.md#décisions-prises-en-s5-et-w9).

```mermaid
sequenceDiagram
    autonumber
    participant DP as DP (admin)
    participant GH as GitHub (CI)
    participant C as Cockpit
    participant R as Runner
    DP->>GH: étiquette runner-v0.5.0
    GH->>GH: tests, six cibles, manifest.json signé ed25519
    GH-->>GH: release runner-v0.5.0
    DP->>C: Publier une version (0.5.0, canal)
    C->>GH: manifest.json et .sig
    C->>C: signature vérifiée avec les clés du pack
    C->>R: update.offer (version, manifeste, signature)
    R->>R: signature vérifiée avec ses clés embarquées
    R->>R: drain : plus de nouvelle exécution, les autres finissent (30 min au plus)
    R->>GH: binaire de sa cible
    R->>R: taille, SHA-256, « --version » du nouveau binaire
    R->>R: runner → runner.prev, nouveau binaire en place, relance
    R->>C: hello 0.5.0, période probatoire
    alt pas de connexion sous 2 min, ou plus de 3 démarrages
        R->>R: retour à runner.prev
        R->>C: rolled_back
    else période probatoire passée
        R->>C: done
    end
```

## Mise en place, une fois

1. **Créer la clé de signature**, sur ton poste :

   ```sh
   node scripts/runner-release.mjs keygen
   ```

   La clé privée va dans `~/.config/stt-release/runner-release.key` (droits 0600). Le script refuse un chemin dans le dépôt et n'écrase rien. Il affiche la clé publique.

2. **Donner la clé privée à la CI** : copie le contenu du fichier dans le secret `RUNNER_SIGNING_KEY` du dépôt GitHub (`gh secret set RUNNER_SIGNING_KEY < ~/.config/stt-release/runner-release.key`), puis garde le fichier hors ligne. Elle ne passe jamais par le dépôt ni par une conversation.

3. **Publier la clé publique** : ajoute la ligne affichée dans `pack/config/runner-release-keys.txt`, puis commite. Le runner l'embarque à la compilation ; le cockpit la lit dans son pack. Sans clé, le cockpit refuse toute publication et le runner toute mise à jour.

4. **Réinstaller une fois les runners existants**, à la main, avec un binaire de la première release. Les runners d'avant le lot S5 parlent le protocole 2 et n'ont pas de clé embarquée : l'écran le signale (« runner trop ancien pour se mettre à jour seul »). Le cockpit accepte encore le protocole 2 (RG_22_06).

## Publier une version

1. **Pousser une étiquette** : `git tag runner-v0.5.0 && git push origin runner-v0.5.0`. Une rc (`runner-v0.6.0-rc.1`) devient une préversion GitHub, à publier en canary.

   Le workflow [`runner.yml`](../.github/workflows/runner.yml) :
   - vérifie la version, le secret et la présence d'une clé publique ;
   - lance les tests du runner ;
   - construit les six cibles (Linux musl en x86_64 et aarch64, avec `cargo zigbuild` ; macOS et Windows en x86_64 et arm64) ;
   - vérifie la version annoncée par chaque binaire que la machine de construction peut lancer ;
   - signe le manifeste, revérifie la signature avec les clés du dépôt, puis crée la release.

   Lancé à la main (*Run workflow*), il construit seulement : rien n'est signé ni publié.

2. **Importer la release dans le cockpit** : écran *Releases des runners*, *Publier une version*. Indique la version, le canal et des notes. Le cockpit télécharge `manifest.json` et `manifest.json.sig` de `runner-v<version>`, vérifie la signature et la présence des six cibles, puis enregistre la version en tête du canal.

3. **Déployer** : les machines du canal la reçoivent selon la politique de mise à jour. *Déployer maintenant* la pousse tout de suite, quelle que soit la fenêtre.

## Canaux, épinglage, promotion

- **Deux canaux**, `stable` (par défaut) et `canary`. Une machine en canary reçoit la plus récente des deux versions.
- **Épinglage** : une machine épinglée garde sa version, quel que soit le canal.
- **Promotion à la main** : *Promouvoir en stable* fait passer en stable la version canary, avec les mêmes binaires signés. Une rc ne se promeut pas : sa signature porte son numéro, et le cockpit ne signe rien. On publie la version finale (nouvelle étiquette), puis on la promeut.
- **Retrait** : *Retirer la version* la rend indisponible. Son canal revient à la version précédente ; les machines qui l'ont reviennent à leur `runner.prev`, ou reçoivent la version du canal.

## Politique de mise à jour

| Réglage | Valeurs | Effet |
|---|---|---|
| Mises à jour automatiques | oui (défaut), non | Coupées : chaque machine se met à jour par son bouton *Mettre à jour* |
| Fenêtre | immédiate (défaut), heures creuses, manuelle | Heures creuses : de 22 h à 6 h, heure du serveur ; le cockpit vérifie toutes les minutes |
| Drain avant bascule | oui (défaut), non | Le runner refuse les nouvelles exécutions et attend la fin des siennes, 30 min au plus, puis arrête proprement les restantes |
| Période probatoire | 5, 10 (défaut), 30 min | Temps pendant lequel la nouvelle version peut encore revenir seule à la précédente |

Pendant une mise à jour, la machine ne reçoit ni exécution ni fusion.

## Sur la machine

- **Vérifications avant installation** : signature du manifeste avec les clés embarquées (la courante et la suivante), taille et SHA-256 du binaire, puis le nouveau binaire est lancé avec `--version` et doit annoncer la version attendue. Un binaire d'une autre cible ou abîmé n'est donc jamais installé.
- **Bascule** : l'exécutable devient `stt-runner.prev`, le nouveau prend sa place, puis le runner se relance lui-même avec les mêmes arguments, sans le code d'enrôlement (`exec` sous Linux et macOS : même processus, donc compatible avec systemd ou launchd ; sous Windows, il lance le nouveau et s'arrête). L'état est gardé dans `update.json`, à côté de la configuration.
- **Période probatoire** : sans connexion au cockpit sous 2 minutes, ou après plus de 3 démarrages, le runner reprend `stt-runner.prev`. Une version quittée ainsi n'est plus proposée d'office à cette machine.
- **Cible annoncée** : celle des releases. Un runner compilé depuis les sources avec la glibc annonce la cible musl, dont le binaire statique tourne sur toute distribution Linux ; compilé avec MinGW sous Windows, il annonce la cible MSVC.

## Rotation de la clé

1. Crée la clé suivante (`keygen --out …`) et ajoute sa clé publique en **deuxième** ligne de `pack/config/runner-release-keys.txt`.
2. Publie une version avec l'ancienne clé : les runners embarquent maintenant les deux.
3. Remplace le secret `RUNNER_SIGNING_KEY` par la nouvelle clé, puis retire l'ancienne ligne du fichier.

## Variables

| Variable | Où | Rôle |
|---|---|---|
| `RUNNER_SIGNING_KEY` | CI | Clé privée PEM, secret du dépôt |
| `STT_RUNNER_RELEASES_URL` | serveur | Adresse des releases (défaut `https://github.com/mcgivrer/stt-cockpit/releases/download`) |
| `STT_RUNNER_RELEASE_KEYS` | serveur | Clés publiques en plus de celles du pack, séparées par des virgules |
| `STT_RUNNER_VERSION` | compilation du runner | Version annoncée (la CI y met celle de l'étiquette) |
| `STT_RELEASE_PUBKEYS` | compilation du runner | Clés publiques embarquées en plus du pack : dépôt dérivé, tests de bout en bout |
| `STT_RUNNER_HELLO_DEADLINE_S` | runner | Délai de connexion de la période probatoire (défaut 120 s) |

## Vérifier

```sh
cargo test -p stt-runner                     # signature, bascule, période probatoire, relance
npm test                                     # releases côté serveur (server/test/releases.test.ts)
python3 e2e/interface/w9_releases.py         # bout en bout, avec de vrais runners compilés
```

Le test de bout en bout crée une clé de test, compile deux runners qui l'embarquent (0.8.0 et 0.9.0), signe leurs releases avec `scripts/runner-release.mjs` et les sert en local. Il vérifie ensuite tout le cycle : mise à jour, période probatoire, retour arrière depuis l'écran, binaire défectueux refusé, version retirée, rc non promouvable.

## Limites connues

- Les binaires macOS et Windows ne sont pas signés par Apple ni Microsoft : Gatekeeper et SmartScreen peuvent bloquer leur première exécution à la main. La mise à jour par le runner n'est pas concernée.
- La cible `aarch64-pc-windows-msvc` demande clang sur la machine de construction (crate `ring`) : à confirmer au premier passage de la CI.
- La promotion automatique en stable après 24 h sans erreur (RG_23_03) n'est pas faite : promotion à la main, choix du DP.
- Publications, promotions, retraits, politique, déploiements, canal et épinglage des machines, mises à jour et retours arrière demandés depuis l'écran sont inscrits au journal d'audit (RG_15_05, RG_15_19, RG_15_22 ; [API](api.md#journal-daudit-rg_28_10)). Une mise à jour faite d'office par la politique ne l'est pas : c'est le cockpit qui agit, pas un compte.

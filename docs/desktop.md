# Application de bureau et serveur embarqué (lot D)

L'application Tauri (`desktop/`) sert de deux façons :

- **client d'un serveur distant** : elle vérifie l'adresse (`/api/v1/info`), puis la fenêtre affiche l'interface servie par ce serveur ;
- **serveur embarqué** : elle lance elle-même le serveur, avec le Node qu'elle livre, et peut l'ouvrir aux runners du réseau local.

## Ce que contient l'application

| Élément | Où | Produit par |
|---|---|---|
| Node 22 (sidecar `stt-node`) | à côté de l'exécutable | `npm run desktop:prepare` → `desktop/src-tauri/binaries/stt-node-<cible>` |
| Serveur regroupé `server/server.mjs` (esbuild, 2,5 Mo) | ressources | `scripts/bundle-server.mjs` |
| Interface `web/`, pack `pack/` | ressources | copiés par le même script |
| Licence de Node | ressources | `NODE-LICENSE.txt` |

Préparer puis construire :

```sh
npm install
npm run desktop:prepare                            # Node officiel de la version courante, SHA-256 vérifiée
npm run desktop:prepare -- --target aarch64-apple-darwin
npm run desktop:prepare -- --node /usr/bin/node    # hors ligne : copie d'un Node local (22.18 ou plus)
cd desktop/src-tauri && cargo tauri build
```

Le script télécharge l'archive de `nodejs.org/dist/v<version>/`, vérifie sa somme dans `SHASUMS256.txt` et n'en garde que l'exécutable. Cibles connues : Windows x64/arm64, macOS x64/arm64, Linux x64/arm64. `binaries/` et `resources/` ne sont pas versionnés.

## Démarrage du serveur embarqué

La page d'accueil (`desktop/ui/index.html`) propose « Serveur sur cette machine » quand Node et le serveur regroupé sont présents. Options, mémorisées : **Ouvrir au réseau local** et **Démarrer au lancement de l'application**.

L'application lance `stt-node server.mjs` avec :

| Variable | Valeur |
|---|---|
| `STT_HOST`, `STT_PORT` | `127.0.0.1`, 7420 (un port libre si 7420 est pris) : la fenêtre ouvre le cockpit en local |
| `STT_DATA_DIR` | dossier de données de l'application (base, dépôts miroirs, `tls/`, `server.log`) |
| `STT_WEB_DIR`, `STT_PACK_DIR` | ressources de l'application |
| `STT_LAN_PORT`, `STT_LAN_HOST` | 7443, `0.0.0.0` (réseau local seulement) |
| `STT_TLS_CERT`, `STT_TLS_KEY` | certificat de l'application (réseau local seulement) |
| `STT_STOP_ON_STDIN_CLOSE` | `1` : le serveur s'arrête proprement quand l'application ferme son entrée standard |

L'entrée standard reste ouverte tant que l'application tourne. Qu'elle s'arrête ou plante, le tube se ferme et le serveur s'arrête : aucun processus orphelin ne garde les ports. À l'arrêt, l'application attend 5 s puis force l'arrêt.

Le serveur écoute toujours en HTTP sur la boucle locale (la fenêtre de l'application) ; l'écoute réseau local est une seconde écoute HTTPS de la même instance (mêmes routes, mêmes WebSocket).

En développement, « Développement : lancer le serveur d'un dépôt » lance `node server/src/main.ts` d'un dépôt cloné, avec le Node du système et les mêmes options.

## Réseau local

**Certificat** : créé au premier démarrage réseau local (`stt-net::tls`, rcgen, ECDSA P-256), dans `<données>/tls/`, puis réutilisé : son empreinte SHA-256 est celle qu'épinglent les runners. Le supprimer oblige à réenrôler les machines.

**Enrôlement** : `POST /api/v1/machines/enrollments` renvoie, quand l'écoute réseau local tourne, un code `stt1.<jeton>.<empreinte en base64url>`, l'empreinte affichée (`sha256:…`) et les adresses. Sur la machine du runner :

```sh
stt-runner --discover --join-token stt1.sttj_….Dw8P…   # trouve le serveur par mDNS, vérifie l'empreinte
stt-runner --server https://192.168.1.20:7443 --join-token stt1.…
stt-runner discover                                     # liste les serveurs annoncés sur le réseau local
```

Le runner enregistre l'empreinte dans sa configuration (`server_fingerprint`) et n'accepte, en `wss://`, que ce certificat. Avec `--discover`, il cherche à nouveau le serveur au démarrage et après une perte de connexion : un changement d'adresse IP ne demande rien.

**Annonce mDNS** : service `_stt-cockpit._tcp.local.`, enregistrements TXT `v` (protocole), `fp` (empreinte), `ver` (version). Si l'annonce échoue, le serveur tourne quand même : on donne l'adresse aux runners.

## Pare-feu et autorisations du système

| OS | Ce qui se passe |
|---|---|
| Windows | L'installeur (NSIS, installation pour tous les utilisateurs) pose deux règles, profils Privé et Domaine : « STT Cockpit » (TCP 7443, programme `stt-node.exe`) et « STT Cockpit mDNS » (UDP 5353, programme `stt-cockpit.exe`) ; la désinstallation les retire (`desktop/src-tauri/windows/hooks.nsh`). Le bouton « Autoriser sur le pare-feu » les repose (UAC) si elles manquent. Jamais sur un réseau public. |
| macOS | Au premier démarrage réseau local, macOS demande l'accès au « Réseau local » (texte de `Info.plist`, `NSLocalNetworkUsageDescription`, service `_stt-cockpit._tcp` déclaré) ; le pare-feu applicatif, s'il est actif, demande ensuite l'autorisation des connexions entrantes. Signature : `macos/entitlements.plist` donne au Node embarqué le JIT exigé par V8 sous runtime renforcé. |
| Linux | ufw ou firewalld actif : « Autoriser sur le pare-feu » passe par polkit (`pkexec`) et ouvre TCP 7443 et UDP 5353. Sans pare-feu actif, rien à faire. Le paquet .deb recommande `pkexec`. |

La page « Serveur et réseau local » (menu **Serveur**, `Ctrl+Maj+S`) montre à tout moment : adresses, empreinte (bouton Copier), état de l'annonce mDNS et du pare-feu.

## Sécurité

- Les commandes de l'application (démarrer, arrêter, pare-feu) ne sont ouvertes qu'à son interface locale (`capabilities/default.json`, permissions générées par `build.rs`). Les pages servies par un serveur, embarqué ou distant, n'ont que `core:default` (`capabilities/remote.json`) : une page ne peut ni arrêter le serveur ni demander l'ouverture du pare-feu.
- Le serveur embarqué n'écoute en clair que sur 127.0.0.1. Sur le réseau local, il ne parle que TLS (1.2 minimum).
- L'épinglage remplace l'autorité de certification : le code d'enrôlement transporte l'empreinte par le canal de confiance (l'admin le copie sur la machine).

## Vérifications

- `cargo test` dans `desktop/src-tauri` : chemins, certificat réutilisé, et un bout à bout (serveur regroupé lancé avec l'environnement de l'application, HTTPS épinglé, arrêt par l'entrée standard). Ce dernier est ignoré sans `npm run desktop:prepare` préalable ; relancer le script après toute modification du serveur.
- `server/test/bundle.test.ts` : le serveur regroupé démarre sans le dépôt, sert l'interface et le pack, répond en HTTPS, s'arrête quand son entrée standard se ferme.
- `server/test/runner-tls.test.ts` : le vrai runner se connecte en `wss://` avec la bonne empreinte et refuse une autre.
- Parcours réel dans la fenêtre (WebDriver, Linux, sous Xvfb) : vérifié le 2026-12-19 avec `tauri-driver` et `WebKitWebDriver` : démarrage réseau local, empreinte servie identique à l'empreinte affichée, ouverture du cockpit, refus des commandes depuis la page du serveur, arrêt du serveur avec l'application.

## Interface hors ligne

L'interface `web/` ne charge rien d'Internet : Vue, marked, DOMPurify, js-yaml, Mermaid, Temml, three.js et les polices (Inter, JetBrains Mono, IBM Plex Mono, Fira Code, Atkinson Hyperlegible, Source Serif 4) sont dans `web/vendor/`, avec leurs licences et un `manifest.json` (versions, SHA-256). Les versions sont figées dans `package.json`, donc suivies par Dependabot.

```sh
npm run vendor:web               # recopie depuis node_modules après une mise à jour de version
npm run vendor:web -- --check    # vérifie que web/vendor correspond à node_modules
```

`server/test/web.test.ts` refuse toute adresse externe chargée par `web/` et vérifie `web/vendor`.

## Mise à jour de l'application (lot D2)

Décidé le 2026-12-19 : publications GitHub du dépôt, installation à la fermeture, signature Apple et Windows.

**Dans l'application** (`desktop/src-tauri/src/updates.rs`) :

- Module officiel `tauri-plugin-updater`. Chaque canal a une release fixe qui porte son manifeste : `app-stable` et `app-canary` (`…/releases/download/app-<canal>/latest.json`). Leur adresse ne change jamais, et les releases des runners ne peuvent pas les masquer.
- Vérification 20 s après le lancement, puis toutes les six heures (option « Vérifier automatiquement »), ou sur « Vérifier maintenant ». Le paquet trouvé est téléchargé en arrière-plan, sa signature vérifiée, puis gardé dans `<données>/mises-a-jour/`.
- **Installation à la fermeture** de l'application, après l'arrêt propre du serveur embarqué, sans relance. Windows : l'installeur NSIS prend le relais (élévation UAC, l'installation étant pour tous les utilisateurs) ; macOS : l'archive `.app` remplace l'application ; Linux : l'AppImage est remplacée, et un paquet `.deb` ou `.rpm` est installé avec l'accord de l'administrateur (`pkexec`).
- Canal et option dans la section « Mise à jour » de la page d'accueil et du panneau « Serveur et réseau local » ; le menu **Serveur → Mise à jour…** annonce une version prête. Journal des installations : `<données>/mise-a-jour.log`.
- Une seule instance de l'application (`tauri-plugin-single-instance`) : une seconde ouverture remet la fenêtre au premier plan, au lieu de lancer un second serveur embarqué et une seconde installation.
- Sans clé publique (construction de développement), la mise à jour est désactivée et la page le dit. `STT_UPDATE_ENDPOINT` remplace l'adresse du manifeste (miroir interne, essais ; `{canal}` y est remplacé) : les paquets restent vérifiés avec la clé de l'application.

**Côté serveur** : avant d'appliquer une migration, le serveur copie la base (`VACUUM INTO`) dans `sauvegardes/` à côté d'elle et garde les cinq copies les plus récentes ; une base plus récente que le serveur est refusée avec un message clair (`server/test/sauvegarde.test.ts`).

## Publier une version

Le workflow `.github/workflows/application.yml` fait tout à partir d'une étiquette :

```sh
git tag app-v0.2.0 && git push origin app-v0.2.0          # stable : canaux stable et canary
git tag app-v0.3.0-rc.1 && git push origin app-v0.3.0-rc.1  # préversion : canal canary seulement
```

Étapes : tests (`npm test`, `tsc`, `cargo test`) ; construction sur cinq cibles (Linux x86_64 et arm64 en AppImage et `.deb`, macOS arm64 et x86_64 en `.app` et `.dmg`, Windows x86_64 en NSIS), avec le Node officiel vérifié par SHA-256 ; signatures ; release `app-v<version>` avec des noms de paquets sans espace ; `latest.json` (`scripts/updater-manifest.mjs`, testé dans `server/test/publication.test.ts`) déposé dans `app-stable` et/ou `app-canary`. Lancé à la main (« Run workflow »), il construit sans rien publier : paquets en artefacts, pour essayer.

**À faire une fois, dans les réglages du dépôt (Settings → Secrets and variables → Actions)** :

| Nom | Type | Contenu | Obligatoire |
|---|---|---|---|
| `TAURI_SIGNING_PRIVATE_KEY` | secret | clé privée des mises à jour (contenu du fichier) | oui |
| `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` | secret | son mot de passe | oui, si la clé en a un |
| `TAURI_UPDATER_PUBKEY` | **variable** | clé publique (contenu du fichier `.pub`), injectée dans l'application | oui |
| `APPLE_CERTIFICATE` | secret | certificat « Developer ID Application » exporté en `.p12`, encodé en base64 | pour signer sous macOS |
| `APPLE_CERTIFICATE_PASSWORD` | secret | mot de passe du `.p12` | idem |
| `APPLE_SIGNING_IDENTITY` | secret | `Developer ID Application: Nom (TEAMID)` | idem |
| `APPLE_ID`, `APPLE_PASSWORD`, `APPLE_TEAM_ID` | secrets | compte Apple, mot de passe d'application (appleid.apple.com), identifiant d'équipe : notarisation | idem |
| `WINDOWS_CERTIFICATE` | secret | certificat de signature de code `.pfx`, encodé en base64 | pour signer sous Windows |
| `WINDOWS_CERTIFICATE_PASSWORD` | secret | mot de passe du `.pfx` | idem |

Générer la clé des mises à jour, sur ton poste, jamais dans le dépôt :

```sh
npx tauri signer generate -w ~/.tauri/stt-cockpit.key   # demande un mot de passe
base64 -i certificat.p12 | pbcopy                        # macOS : certificat Apple pour APPLE_CERTIFICATE
[Convert]::ToBase64String([IO.File]::ReadAllBytes("cert.pfx")) | Set-Clipboard   # Windows (PowerShell)
```

Sans les clés de mise à jour, le workflow s'arrête dès le début avec un message. Sans certificat Apple ou Windows, il construit quand même et l'annonce : l'application n'est alors pas signée pour ce système (Gatekeeper bloque sous macOS, SmartScreen avertit sous Windows). **Perdre la clé privée des mises à jour, c'est ne plus pouvoir mettre à jour les installations existantes** : la garder dans un coffre, avec son mot de passe.

**Vérifié ici** (Linux, 2026-12-20, clé jetable) : deux AppImage 0.1.0 et 0.1.1 construites et signées comme en CI, manifeste généré par le script et servi localement ; la 0.1.0 trouve la 0.1.1, la télécharge, vérifie sa signature et l'installe à la fermeture (fenêtre fermée comme par un clic sur la croix) : l'AppImage est remplacée, droits d'exécution compris ; une seconde ouverture rend la main à la première. Le workflow lui-même passe `actionlint` mais n'a pas encore tourné sur GitHub.

## Limites connues

- Windows et macOS : construits et vérifiés seulement sur le papier ici ; première vérification à faire sur ces machines (règles du pare-feu posées par l'installeur, invite « Réseau local » de macOS, signature, mise à jour par NSIS et par archive `.app`).
- Protocole runner : le serveur accepte aujourd'hui la seule version courante. La règle « courante et précédente pendant une transition » (RG_37_13) s'appliquera au prochain changement de protocole, avec la mise à jour des runners (lot S5).

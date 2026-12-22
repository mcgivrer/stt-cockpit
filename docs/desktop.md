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

## Poste de construction Linux, WSL compris

Sur Debian ou Ubuntu (22.04 ou plus récent), et sous Windows dans WSL 2 avec Ubuntu :

```sh
bash scripts/install-deps.sh --desktop         # prérequis, dépendances npm et cargo, Node embarqué
bash scripts/install-deps.sh --build-desktop   # et le paquet .deb
```

`scripts/setup-desktop-linux.sh` (et son `--build`) reste un raccourci de ces deux commandes. Le même script prépare un Mac (outils en ligne de commande de Xcode, nvm, rustup).

Le serveur embarqué est un regroupement (`resources/server/server.mjs`) : après une mise à jour du dépôt, il faut le refaire, sinon l'application garde l'ancien serveur et refuse les runners récents (« Protocole 3 non pris en charge (serveur : 2) »). `npm run desktop:dev`, `desktop:build` et `build:all` le refont d'eux-mêmes.

Le script n'installe que ce qui manque, et peut se relancer :

- **Paquets système** (sudo) : WebKitGTK 4.1, compilateur, `libayatana-appindicator3-dev` (le paquet `.deb` déclare cette dépendance pour l'icône de la barre d'état), `patchelf` et `xdg-utils` pour l'AppImage.
- **Node** : la version de `.nvmrc` avec nvm, à côté du Node du système, qui reste en place.
- **Rust** : stable, avec rustup.

Il lance ensuite `npm ci`, `cargo fetch` (workspace racine et application) et `npm run desktop:prepare`. Sans accès à nodejs.org, le sidecar prend une copie du Node local. Ensuite :

```sh
npm run desktop:dev      # application en développement ; refait d'abord le serveur regroupé
npm run desktop:build    # paquet du système (.deb sous Linux), sans les artefacts de mise à jour (desktop/src-tauri/tauri.local.json)
npm run build:all        # runner et application d'un coup (--runner, --desktop, --install)
```

Sous WSL :

- **Dépôt** : le cloner dans WSL (`~/…`) plutôt que sur le disque Windows (`/mnt/c/…`), où npm et cargo sont bien plus lents.
- **Fenêtre** : elle s'ouvre sous Windows grâce à WSLg. Sous WSL, l'application passe d'elle-même GTK en X11 (`GDK_BACKEND=x11`) : WSLg montre alors son icône dans la barre des tâches de Windows, alors qu'en Wayland il la cherche dans un fichier `.desktop`, absent en développement. Elle désactive aussi le rendu DMA-BUF de WebKitGTK (`WEBKIT_DISABLE_DMABUF_RENDERER=1`), qui laisse sinon la fenêtre blanche avec certains pilotes. Ces variables, posées à la main, priment.
- **Barre d'état** : WSLg n'a pas d'hôte pour l'icône, donc fermer la fenêtre quitte l'application.
- **Réseau local** : les runners des autres machines ne joignent le serveur embarqué qu'en réseau miroir (`networkingMode=mirrored` dans `%UserProfile%\.wslconfig`).

L'installeur Windows (NSIS) se construit sous Windows, pas dans WSL : prérequis Build Tools C++ de Visual Studio, Rust MSVC, Node 22 ; la CI le fait à chaque publication.

## Icônes

Le logo du cockpit (planète, orbite, lune), le même que l'interface web et la barre d'état, sur une tuile sombre aux coins arrondis : `desktop/src-tauri/icons/` en 32, 48, 64, 128, 256 et 512 pixels (Linux, fenêtre, AppImage, paquet `.deb` qui les installe dans `hicolor`), `icon.ico` (Windows, 16 à 256) et `icon.icns` (macOS, 16 à 1024). Chaque taille est dessinée à sa résolution par `scripts/icones-application.py` (cairocffi et Pillow) ; les fichiers sont versionnés. La fenêtre prend la 256 (première image PNG de `bundle.icon`).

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

- Les commandes de l'application (démarrer, arrêter, pare-feu, mise à jour) ne sont ouvertes qu'à son interface locale (`capabilities/default.json`, permissions générées par `build.rs`). Les pages servies par un serveur, embarqué ou distant, n'ont que `core:default` et `tray_update` (`capabilities/remote.json`, adresses `http://*:*` et `https://*:*`) : une page ne peut ni arrêter le serveur ni demander l'ouverture du pare-feu. `tray_update` vérifie en plus l'origine de la page (voir la barre d'état).
- Avant le lot D3, `remote.json` déclarait `http://*` et `https://*` : ces motifs ne couvrent que le port par défaut, donc la page du serveur embarqué (port 7420) n'avait en réalité aucun accès, pas même `core:default`. Corrigé avec la barre d'état, qui en a besoin.
- Le serveur embarqué n'écoute en clair que sur 127.0.0.1. Sur le réseau local, il ne parle que TLS (1.2 minimum).
- L'épinglage remplace l'autorité de certification : le code d'enrôlement transporte l'empreinte par le canal de confiance (l'admin le copie sur la machine).

## Vérifications

- `cargo test` dans `desktop/src-tauri` : chemins, certificat réutilisé, et un bout à bout (serveur regroupé lancé avec l'environnement de l'application, HTTPS épinglé, arrêt par l'entrée standard). Ce dernier est ignoré sans `npm run desktop:prepare` préalable ; relancer le script après toute modification du serveur.
- `server/test/bundle.test.ts` : le serveur regroupé démarre sans le dépôt, sert l'interface et le pack, répond en HTTPS, s'arrête quand son entrée standard se ferme.
- `server/test/runner-tls.test.ts` : le vrai runner se connecte en `wss://` avec la bonne empreinte et refuse une autre.
- Parcours réel dans la fenêtre (WebDriver, Linux, sous Xvfb) : vérifié le 2026-12-19 avec `tauri-driver` et `WebKitWebDriver` : démarrage réseau local, empreinte servie identique à l'empreinte affichée, ouverture du cockpit, refus des commandes depuis la page du serveur, arrêt du serveur avec l'application.
- Barre d'état (lot D3) : vérifiée le 2026-12-20 sous Linux, voir plus bas.

## Interface hors ligne

L'interface `web/` ne charge rien d'Internet : Vue, marked, DOMPurify, js-yaml, Mermaid, Temml, three.js et les polices (Inter, JetBrains Mono, IBM Plex Mono, Fira Code, Atkinson Hyperlegible, Source Serif 4) sont dans `web/vendor/`, avec leurs licences et un `manifest.json` (versions, SHA-256). Les versions sont figées dans `package.json`, donc suivies par Dependabot.

```sh
npm run vendor:web               # recopie depuis node_modules après une mise à jour de version
npm run vendor:web -- --check    # vérifie que web/vendor correspond à node_modules
```

`server/test/web.test.ts` refuse toute adresse externe chargée par `web/` et vérifie `web/vendor`.

## Mise à jour de l'application (lot D2)

Décidé le 2026-12-19 : publications GitHub du dépôt, installation à la fermeture, signature Apple et Windows. Depuis le lot D3, fermer la fenêtre la laisse dans la barre d'état : l'installation se fait quand on quitte l'application.

**Dans l'application** (`desktop/src-tauri/src/updates.rs`) :

- Module officiel `tauri-plugin-updater`. Chaque canal a une release fixe qui porte son manifeste : `app-stable` et `app-canary` (`…/releases/download/app-<canal>/latest.json`). Leur adresse ne change jamais, et les releases des runners ne peuvent pas les masquer.
- Vérification 20 s après le lancement, puis toutes les six heures (option « Vérifier automatiquement »), ou sur « Vérifier maintenant ». Le paquet trouvé est téléchargé en arrière-plan, sa signature vérifiée, puis gardé dans `<données>/mises-a-jour/`.
- **Installation quand on quitte** l'application (« Quitter » dans le menu de l'icône ou de l'application ; fermer la fenêtre ne fait que la cacher, sauf sans barre d'état), après l'arrêt propre du serveur embarqué, sans relance. « Quitter » devient « Quitter et installer la version X » dans le menu de l'icône. Windows : l'installeur NSIS prend le relais (élévation UAC, l'installation étant pour tous les utilisateurs) ; macOS : l'archive `.app` remplace l'application ; Linux : l'AppImage est remplacée, et un paquet `.deb` ou `.rpm` est installé avec l'accord de l'administrateur (`pkexec`).
- Canal et option dans la section « Mise à jour » de la page d'accueil et du panneau « Serveur et réseau local » ; le menu **Serveur → Mise à jour…** annonce une version prête. Journal des installations : `<données>/mise-a-jour.log`.
- Une seule instance de l'application (`tauri-plugin-single-instance`, RG_37_54) : une seconde ouverture remet la fenêtre au premier plan, même cachée dans la barre d'état, au lieu de lancer un second serveur embarqué et une seconde installation.
- Sans clé publique (construction de développement), la mise à jour est désactivée et la page le dit. `STT_UPDATE_ENDPOINT` remplace l'adresse du manifeste (miroir interne, essais ; `{canal}` y est remplacé) : les paquets restent vérifiés avec la clé de l'application.

**Côté serveur** : avant d'appliquer une migration, le serveur copie la base (`VACUUM INTO`) dans `sauvegardes/` à côté d'elle et garde les cinq copies les plus récentes ; une base plus récente que le serveur est refusée avec un message clair (`server/test/sauvegarde.test.ts`).

## Icône de la barre d'état (lot D3)

Demandé le 2026-12-20 ; décidé le même jour : fermer la fenêtre la laisse dans la barre, icône qui change selon l'état. Règles RG_37_55 à RG_37_59, code dans `desktop/src-tauri/src/tray.rs`.

**L'icône** dit que l'application tourne, et son état d'un coup d'œil (RG_37_55) :

| Icône | État |
| --- | --- |
| logo gris | au repos : aucune tâche de l'utilisateur ne tourne, ou personne n'est connecté |
| logo en couleurs, pastille verte N | N tâches de l'utilisateur en cours (1 à 9, puis « 9+ ») |
| point rouge (et pastille s'il y a des tâches) | un runner rattaché à l'utilisateur est hors ligne |

L'info-bulle le dit en toutes lettres (« STT Cockpit — 2 tâches en cours · 1 runner hors ligne »). Les 22 icônes (64 × 64) sont dans `desktop/src-tauri/icons/barre/`, faites par `scripts/icones-barre.py` (cairocffi) à partir du logo du cockpit.

**Le menu** (RG_37_56) : le nom de l'utilisateur ; **Mes runners**, les machines qui lui sont rattachées, avec leur état (● en ligne, occupé n/m, ○ hors ligne) ; **Runners sur mes tâches**, chaque tâche de l'utilisateur en cours avec le runner qui la fait tourner ; puis **Afficher STT Cockpit** et **Quitter STT Cockpit**. Huit entrées par section, puis « … et N autres ». Personne de connecté : « Non connecté », Afficher et Quitter.

**Choisir une entrée** (RG_37_57) remontre la fenêtre et ouvre la tâche dans le kanban de son projet, ou la fiche du runner (état, slots, système, version, rattachement, mes tâches sur ce runner). La fiche est visible de l'utilisateur pour ses runners et ceux qui font tourner ses tâches ; « Gérer dans Machines » reste réservé aux admins. Un clic gauche sur l'icône remontre la fenêtre (Windows, Linux) ; sous macOS, le clic ouvre le menu, comme les autres icônes de la barre des menus, et l'icône du Dock remontre la fenêtre.

**Fermer la fenêtre la cache** (RG_37_58) : l'application et le serveur embarqué continuent, les runners du réseau local gardent leur serveur. On quitte par « Quitter » (menu de l'icône, ou menu de l'application) ; c'est à ce moment que s'installe une mise à jour prête. Une seconde ouverture de l'application remontre aussi la fenêtre.

**D'où viennent les données** (RG_37_59) : de la page du cockpit, la seule à connaître l'utilisateur connecté. Elle appelle `tray_update` à chaque changement (jamais deux fois la même chose), et écoute `stt://ouvrir` pour les entrées choisies. L'application n'accepte `tray_update` que de la fenêtre principale, quand elle montre le serveur choisi dans l'application (`open_server`), et ne garde ni jeton ni session. Quand la fenêtre change de page (déconnexion, autre adresse), la barre repasse à « non connecté » jusqu'au prochain envoi. Les identifiants sont filtrés, les textes nettoyés et raccourcis, 200 entrées au plus par section.

Dans le prototype (`web/app.js`), `traySnapshot` lit les machines rattachées à l'utilisateur et ses tâches en cours (`runnerOfTask` : l'exécution en direct de la persona, sinon la machine notée sur la tâche). En mode serveur (lot W, l'interface servie par le serveur du cockpit), `traySnapshot` donne les runners rattachés au compte et les tâches lancées par le compte qui tournent sur une machine (`run_machine` de la tâche, ou l'exécution suivie en direct), venus de l'API. Une tâche choisie s'ouvre dans le kanban ; un runner choisi mène à l'écran Machines, dont la fiche arrive avec son branchement. Le reste du pont ne change pas.

**Selon le système** :

- Windows : zone de notification ; clic gauche = fenêtre, clic droit = menu.
- macOS : barre des menus, icône en couleurs (pas en modèle monochrome, pour garder l'état) ; le Dock reste.
- Linux : protocole StatusNotifierItem par D-Bus (`linux-ksni`, sans bibliothèque à installer) : KDE, Xfce, Cinnamon, Budgie, et GNOME avec l'extension AppIndicator (installée d'office sous Ubuntu). L'application vérifie toutes les 15 s qu'un hôte de barre d'état est là ; sans hôte (GNOME sans l'extension), fermer la fenêtre quitte l'application, sinon elle tournerait sans rien de visible.

**Vérifié ici** (Linux, 2026-12-20, sous Xvfb, avec un hôte StatusNotifier minimal écrit pour le test) : icône enregistrée, info-bulle et pixels de l'icône « alerte, 2 tâches » conformes, menu lu par dbusmenu dans l'ordre attendu ; clic sur une tâche → kanban ouvert sur la tâche ; clic sur un runner → fiche ouverte ; fermer → fenêtre cachée, application et serveur en marche ; « Afficher » et clic sur l'icône → fenêtre remontrée ; une page d'une autre origine est refusée et la barre repasse à « non connecté » ; retour au cockpit → barre à jour ; « Quitter » → application et serveur arrêtés. Sans hôte : fermer quitte. Le pont côté page est vérifié à part dans Chromium (faux `__TAURI__`). Windows et macOS ne sont pas testés ici : la CI les construit.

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

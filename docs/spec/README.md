# Spécification du cockpit STT

Copie dans le dépôt des spécifications rédigées avec Claude. Les originaux vivants sont le document « Harness multi-personas : spécification » (trois onglets) et la page « spec des écrans » ; cette copie est régénérée quand ils changent.

| Fichier | Contenu |
|---|---|
| [harness-multi-personas.md](harness-multi-personas.md) | Spécification principale : vision, personas, runners et harnesses, plans et tâches, projets, règles `RG_xx` |
| [comptes-personas-machines.md](comptes-personas-machines.md) | Comptes, rôles et SSO, fiches de persona, parc de machines |
| [maquettes-des-ecrans.md](maquettes-des-ecrans.md) | Les vingt-deux écrans, dont les trois de l'application de bureau (accueil local, serveur et réseau local, barre d'état), avec leurs maquettes |
| [schemas/](schemas/) | Schémas de la spécification principale (rendus des dessins du document) : architecture, serveur embarqué, enrôlement et découverte, cycle de vie d'une tâche |
| [ecrans/index.html](ecrans/index.html) | Spec des écrans (page HTML autonome) : repères numérotés, commandes, règles et contrôles de chaque écran |

Export du 2026-12-20 : onglet principal en révision 169, comptes en révision 82, maquettes en révision 23, spec des écrans en version `1797762157-2d8f` (serveur embarqué de l’application de bureau, règles `RG_37`, interface hors ligne, mise à jour automatique, barre d’état).

L'avancement de la mise en œuvre est suivi dans [../lots-serveur.md](../lots-serveur.md) ; les décisions prises en cours de route y sont consignées et l'emportent sur cette copie jusqu'à sa prochaine régénération.

Les maquettes sont des captures en 1280 pixels de large, avec des données fictives. La page HTML s'ouvre directement dans un navigateur ; ses liens vers le prototype mènent à `web/` à la racine du dépôt.

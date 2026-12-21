# Spécification du cockpit STT

Copie dans le dépôt des spécifications rédigées avec Claude. Les originaux vivants sont le document « Harness multi-personas : spécification » (trois onglets) et la page « spec des écrans » ; cette copie est régénérée quand ils changent.

| Fichier | Contenu |
|---|---|
| [harness-multi-personas.md](harness-multi-personas.md) | Spécification principale : vision, personas, runners et harnesses, plans et tâches, projets, règles `RG_xx` |
| [comptes-personas-machines.md](comptes-personas-machines.md) | Comptes, rôles et SSO, fiches de persona, parc de machines |
| [maquettes-des-ecrans.md](maquettes-des-ecrans.md) | Les vingt-trois écrans, dont les trois de l'application de bureau (accueil local, serveur et réseau local, barre d'état) et le journal d'audit, avec leurs maquettes |
| [schemas/](schemas/) | Schémas de la spécification principale (rendus des dessins du document) : architecture, serveur embarqué, enrôlement et découverte, cycle de vie d'une tâche |
| [ecrans/index.html](ecrans/index.html) | Spec des écrans (page HTML autonome) : repères numérotés, commandes, règles et contrôles de chaque écran |

Export du 2026-12-21 : onglet principal en révision 186, comptes en révision 96, maquettes en révision 32, spec des écrans en version `1797884369-fd66`. Cette régénération reporte les décisions des lots W1 à W9, S5, du journal d’audit, des indicateurs, du second facteur et du SSO : règles `RG_28_20` à `RG_28_22`, `RG_29_16` à `RG_29_21`, `RG_23_10`, `RG_01_19` à `RG_01_22`, `RG_11_21` à `RG_11_24`, `RG_16_29` à `RG_16_32`, `RG_17_31`, `RG_17_32`, et l’écran 23, Journal d’audit (`RG_38`). Les écarts encore ouverts entre la spec et le code sont listés dans [../lots-serveur.md](../lots-serveur.md#écarts-entre-la-spec-et-le-code).

L'avancement de la mise en œuvre est suivi dans [../lots-serveur.md](../lots-serveur.md) ; les décisions prises en cours de route y sont consignées et l'emportent sur cette copie jusqu'à sa prochaine régénération.

Les maquettes sont des captures en 1280 pixels de large, avec des données fictives. La page HTML s'ouvre directement dans un navigateur ; ses liens vers le prototype mènent à `web/` à la racine du dépôt.

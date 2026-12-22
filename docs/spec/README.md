# Spécification du cockpit STT

Copie dans le dépôt des spécifications rédigées avec Claude. Les originaux vivants sont le document « Harness multi-personas : spécification » (trois onglets) et la page « spec des écrans » ; cette copie est régénérée quand ils changent.

| Fichier | Contenu |
|---|---|
| [harness-multi-personas.md](harness-multi-personas.md) | Spécification principale : vision, personas, runners et harnesses, plans et tâches, projets, règles `RG_xx` |
| [comptes-personas-machines.md](comptes-personas-machines.md) | Comptes, rôles et SSO, fiches de persona, parc de machines |
| [maquettes-des-ecrans.md](maquettes-des-ecrans.md) | Les vingt-quatre écrans, dont les trois de l'application de bureau (accueil local, serveur et réseau local, barre d'état), le journal d'audit et les prompts, avec leurs maquettes |
| [schemas/](schemas/) | Schémas de la spécification principale (rendus des dessins du document) : architecture, serveur embarqué, enrôlement et découverte, cycle de vie d'une tâche |
| [ecrans/index.html](ecrans/index.html) | Spec des écrans (page HTML autonome) : repères numérotés, commandes, règles et contrôles de chaque écran |

Export du 2026-12-22 : onglet principal en révision 191, comptes en révision 99, maquettes en révision 37, spec des écrans en version `1797905176-c6e4`. Cette régénération reporte les décisions du kanban piloté, des fusions autorisées par le DP, de la visionneuse et des panneaux repliables, et des prompts versionnés : règles `RG_24_12`, `RG_25_13` à `RG_25_16`, `RG_33_14`, `RG_33_15` (avec `RG_33_07` et `RG_33_08` reformulées : plus de fusion d’office), `RG_30_18` à `RG_30_21`, `RG_10_25` à `RG_10_32`, `RG_08_22` à `RG_08_25`, `RG_19_26`, `RG_19_27`, et l’écran 24, Prompts (`RG_39`). Les captures de la visionneuse, du kanban et de l’Accueil sont refaites ; les autres écrans gardent les leurs, sans le bouton qui replie le menu. Les écarts encore ouverts entre la spec et le code sont listés dans [../lots-serveur.md](../lots-serveur.md#écarts-entre-la-spec-et-le-code).

L'avancement de la mise en œuvre est suivi dans [../lots-serveur.md](../lots-serveur.md) ; les décisions prises en cours de route y sont consignées et l'emportent sur cette copie jusqu'à sa prochaine régénération.

Les maquettes sont des captures en 1280 pixels de large, avec des données fictives. La page HTML s'ouvre directement dans un navigateur ; ses liens vers le prototype mènent à `web/` à la racine du dépôt.

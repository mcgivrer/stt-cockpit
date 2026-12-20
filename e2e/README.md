# Vérifications de bout en bout de l'interface

Scripts lancés à la main, hors `npm test` : ils demandent un navigateur (Playwright et Chromium).

- `interface/w1_connexion_accueil.py` (lot W, étape 1) : lance un serveur du dépôt sur une base vide, puis vérifie dans Chromium le premier compte admin, la connexion et le mauvais mot de passe, l'accueil alimenté par l'API, un sujet confié et sa notification arrivés en direct, la lecture d'une notification, la création d'un sujet, l'ouverture d'un cadrage, la reprise de session au rechargement et la déconnexion. Les captures vont dans le dossier temporaire du système, sous `stt-w1/`.

```sh
pip install playwright && playwright install chromium
python3 e2e/interface/w1_connexion_accueil.py
```

L'application de bureau a ses propres vérifications dans `desktop/e2e/`.

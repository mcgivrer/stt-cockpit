# Vérifications de bout en bout de l'application de bureau (Linux)

Scripts lancés à la main, hors `npm test` et `cargo test` : ils demandent un affichage, une session D-Bus et WebDriver.

- `barre_web.py` : le pont de la barre d'état côté page (`web/app.js`), dans Chromium avec un faux `window.__TAURI__`. Demande Playwright (`pip install playwright && playwright install chromium`).
- `barre_e2e.py` : l'icône de la barre d'état dans la vraie application. `sni.py` joue l'hôte de la barre (le panneau du bureau) : il enregistre l'icône, lit son info-bulle, ses pixels et son menu (dbusmenu), et clique les entrées. `fermer.py` ferme une fenêtre comme le gestionnaire de fenêtres. Demande `tauri-driver`, `WebKitWebDriver`, Xvfb, `dbus-run-session`, et `pip install jeepney python-xlib pillow`.

```sh
python3 desktop/e2e/barre_web.py

cd desktop/src-tauri && npx tauri build --debug --no-bundle --ci && cd ../..
Xvfb :81 -screen 0 1400x900x24 &
export DISPLAY=:81 XDG_DATA_HOME=$(mktemp -d) XDG_CONFIG_HOME=$(mktemp -d) XDG_CACHE_HOME=$(mktemp -d)
dbus-run-session -- python3 desktop/e2e/barre_e2e.py "$PWD/desktop/src-tauri/target/debug/stt-cockpit"
dbus-run-session -- python3 desktop/e2e/barre_e2e.py "$PWD/desktop/src-tauri/target/debug/stt-cockpit" --sans-hote
```

Le second parcours lance le serveur du dépôt (Node 22.18 ou plus) dans la fenêtre, ouvre la démo du prototype (`?demo`, pour ses runners et ses tâches fictifs) et s'y connecte en admin, puis vérifie l'icône, le menu, l'ouverture d'une tâche et d'un runner, la fenêtre cachée à la fermeture, le refus d'une autre origine, et « Quitter ». Avec `--sans-hote`, il vérifie que fermer la fenêtre quitte l'application quand aucun hôte n'affiche l'icône.

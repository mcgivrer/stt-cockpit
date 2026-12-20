# Barre d'état de l'application de bureau, de bout en bout sous Linux (Xvfb, session D-Bus, hôte StatusNotifier).
# Usage (voir README.md) : python3 barre_e2e.py <binaire> [--sans-hote]
import io
import json
import os
import subprocess
import sys
import time
import urllib.request

from PIL import Image
from Xlib import display

sys.path.insert(0, os.path.dirname(__file__))
from sni import Item, Watcher

APP = sys.argv[1]
NO_HOST = '--sans-hote' in sys.argv
REPO = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
W = 'http://127.0.0.1:4444'
ICONS = REPO + '/desktop/src-tauri/icons/barre/'


def call(method, path, body=None, timeout=60):
    req = urllib.request.Request(W + path, method=method, data=None if body is None else json.dumps(body).encode(), headers={'Content-Type': 'application/json'})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return json.loads(r.read() or b'{}').get('value')


def until(fn, t=30, what=''):
    end = time.time() + t
    while time.time() < end:
        try:
            v = fn()
            if v:
                return v
        except Exception:
            pass
        time.sleep(0.3)
    raise SystemExit('délai dépassé : ' + what)


ok = True


def check(cond, label):
    global ok
    print(('OK   ' if cond else 'ÉCHEC ') + label, flush=True)
    ok = ok and bool(cond)


def app_alive():
    return subprocess.run(['pgrep', '-x', os.path.basename(APP)], capture_output=True).returncode == 0


def server_up():
    try:
        return urllib.request.urlopen('http://127.0.0.1:7420/api/v1/info', timeout=3).status == 200
    except Exception:
        return False


def window_state(title='STT Cockpit'):
    """'visible', 'cachee' ou None (pas de fenêtre)."""
    d = display.Display()
    def walk(w):
        yield w
        for c in w.query_tree().children:
            yield from walk(c)
    found = None
    for w in walk(d.screen().root):
        try:
            if w.get_wm_name() == title:
                found = 'visible' if w.get_attributes().map_state == 2 else found or 'cachee'
        except Exception:
            continue
    d.close()
    return found


def close_window():
    subprocess.run([sys.executable, os.path.join(os.path.dirname(__file__), 'fermer.py'), 'STT Cockpit'], check=True, capture_output=True)


def argb(png):
    im = Image.open(ICONS + png + '.png').convert('RGBA')
    return bytes(b for px in im.get_flattened_data() for b in (px[3], px[0], px[1], px[2]))


watcher = None if NO_HOST else Watcher()
driver = subprocess.Popen(['tauri-driver'], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
until(lambda: urllib.request.urlopen(W + '/status', timeout=2), 20, 'tauri-driver')
S = '/session/' + call('POST', '/session', {'capabilities': {'alwaysMatch': {'tauri:options': {'application': APP}}}})['sessionId']


def js(src):
    return call('POST', S + '/execute/async', {'script': 'const done = arguments[arguments.length-1];' + src, 'args': []})


try:
    until(lambda: js("done(!!document.querySelector('#embedded'))"), 30, 'page locale')
    r = js(f"""const t = window.__TAURI__.core;
      t.invoke('start_embedded', {{ lan: false, projectDir: {json.dumps(REPO)} }})
       .then(i => t.invoke('open_server', {{ url: i.url }})).then(i => done(i.url), e => done('ERREUR ' + e));""")
    check(r == 'http://127.0.0.1:7420', 'serveur du dépôt démarré et ouvert dans la fenêtre principale')
    until(lambda: call('GET', S + '/url').startswith('http://127.0.0.1:7420'), 30, 'navigation vers le cockpit')
    # Servie par le serveur, l'interface passe en mode serveur (lot W) ; `?demo` garde les données de la démo, dont ce
    # parcours a besoin (runner hors ligne, tâches en cours), sur la même origine.
    call('POST', S + '/url', {'url': 'http://127.0.0.1:7420/?demo=1#accueil'})
    until(lambda: js("const b=[...document.querySelectorAll('button')].find(x=>x.textContent.includes('Entrer en admin')); if(b){b.click(); done(true)} else done(false)"), 30, 'connexion de démonstration')
    time.sleep(1.5)

    if NO_HOST:
        check(window_state() == 'visible', 'fenêtre visible')
        close_window()
        until(lambda: not app_alive(), 15, 'fin de l’application')
        check(True, 'sans hôte de barre d’état, fermer la fenêtre quitte l’application')
        until(lambda: not server_up(), 10, 'arrêt du serveur')
        check(True, 'serveur embarqué arrêté avec elle')
        raise SystemExit(0 if ok else 1)

    check(watcher.registered.wait(10), 'icône enregistrée auprès de l’hôte de la barre d’état')
    item = Item(*watcher.items[0])
    tip = until(lambda: (lambda t: t if 'tâche' in t else None)(item.prop('ToolTip')[3]), 15, 'info-bulle')
    check(tip == 'STT Cockpit — 2 tâches en cours · 1 runner hors ligne', f'info-bulle : « {tip} »')
    pix = item.prop('IconPixmap')
    check(pix and pix[0][0] == 64 and bytes(pix[0][2]) == argb('alerte-2'), 'icône « alerte, 2 tâches » (pixels identiques au fichier)')
    menu = item.menu()
    labels = [(l.replace('__', '_'), e) for _, l, e, k in menu if k != 'separator']
    for l, e in labels:
        print(f"       {'   ' if e else '(grisé) '}{l}")
    want = ['Frédéric D.', 'Mes runners', '○ portable-fred — hors ligne', 'Runners sur mes tâches', '▸ atelier — Mises à jour signées et rollback runner.prev', '▸ labo-iot — Export CSV de la télémétrie', 'Afficher STT Cockpit', 'Quitter STT Cockpit']
    check([l for l, _ in labels] == want, 'menu : mes runners, runners sur mes tâches, Afficher, Quitter')
    check(sum(1 for _, _, _, k in menu if k == 'separator') == 3, 'trois séparateurs')

    item.click('▸ labo-iot')
    until(lambda: js("done(location.hash === '#taches' && document.body.innerText.includes('Un fichier par jour'))"), 10, 'ouverture de la tâche')
    check(True, 'clic sur « labo-iot — Export CSV… » : la tâche s’ouvre dans la fenêtre')
    js("document.dispatchEvent(new KeyboardEvent('keydown', {key: 'Escape'})); [...document.querySelectorAll('.modal header button')].forEach(b => b.click()); done(true)")
    item.click('○ portable-fred')
    until(lambda: js("done(!!document.querySelector('[role=dialog][aria-label=\"Runner portable-fred\"]'))"), 10, 'fiche du runner')
    check(True, 'clic sur « portable-fred » : la fiche du runner s’ouvre')

    close_window()
    time.sleep(1.5)
    check(window_state() == 'cachee' and app_alive() and server_up(), 'fermer la fenêtre la cache : l’application et le serveur embarqué tournent')
    item.click('Afficher STT Cockpit')
    until(lambda: window_state() == 'visible', 10, 'fenêtre remontrée')
    check(True, '« Afficher STT Cockpit » remontre la fenêtre')
    close_window(); time.sleep(1)
    item.activate()
    until(lambda: window_state() == 'visible', 10, 'clic gauche')
    check(True, 'un clic sur l’icône remontre aussi la fenêtre')

    # Une autre origine ne peut pas écrire dans la barre (RG_37_19).
    other = subprocess.Popen([sys.executable, '-m', 'http.server', '8799', '--bind', '127.0.0.1', '--directory', '/tmp'], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    time.sleep(1)
    call('POST', S + '/url', {'url': 'http://127.0.0.1:8799/'})
    time.sleep(1)
    r = js("window.__TAURI__.core.invoke('tray_update', { snapshot: { user: 'Intrus', runners: [], tasks: [{ id: 'x', title: 'piège', runner: 'ailleurs' }] } }).then(() => done('ACCEPTÉ'), e => done(String(e)))")
    check(r != 'ACCEPTÉ', f'page d’une autre origine refusée ({r})')
    tip = until(lambda: (lambda t: t if 'non connecté' in t else None)(item.prop('ToolTip')[3]), 10, 'remise à zéro')
    check('Intrus' not in json.dumps(item.menu(), ensure_ascii=False), 'barre remise à « non connecté » quand la fenêtre change de page, rien de l’intrus')
    other.terminate()
    call('POST', S + '/url', {'url': 'http://127.0.0.1:7420/?demo=1#accueil'})
    tip = until(lambda: (lambda t: t if 'tâche' in t else None)(item.prop('ToolTip')[3]), 15, 'retour au cockpit')
    check(tip.startswith('STT Cockpit — 2 tâches'), 'retour au cockpit : la page alimente de nouveau la barre')

    item.click('Quitter STT Cockpit')
    until(lambda: not app_alive(), 15, 'fin de l’application')
    check(True, '« Quitter » termine l’application')
    until(lambda: not server_up(), 10, 'arrêt du serveur')
    check(True, 'serveur embarqué arrêté avec elle')
finally:
    try:
        call('DELETE', S, timeout=5)
    except Exception:
        pass
    driver.terminate()
sys.exit(0 if ok else 1)

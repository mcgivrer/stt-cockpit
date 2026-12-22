# Lot W, étape 1 : connexion, accueil et notifications branchés sur un vrai serveur (Chromium, Playwright).
# Usage : python3 e2e/interface/w1_connexion_accueil.py (Node 22.18+, pip install playwright, playwright install chromium).
import json
import os
import shutil
import subprocess
import sys
import tempfile
import time
import urllib.request
from pathlib import Path
from playwright.sync_api import sync_playwright

REPO = Path(__file__).resolve().parents[2]
PORT = 7533
BASE = f'http://127.0.0.1:{PORT}'
OUT = Path(tempfile.gettempdir()) / 'stt-w1'; OUT.mkdir(exist_ok=True)
PWD = 'Orbite-lune-42-Cockpit'
data = tempfile.mkdtemp(prefix='stt-w1-')
srv = subprocess.Popen(['node', 'server/src/main.ts'], cwd=REPO, env={**os.environ, 'STT_PORT': str(PORT), 'STT_DATA_DIR': data, 'STT_ALLOW_FILE_REPOS': '1'},
                       stdout=open(OUT / 'serveur.log', 'w'), stderr=subprocess.STDOUT)
ok = True
def check(cond, label):
    global ok
    print(('OK   ' if cond else 'ÉCHEC ') + label, flush=True)
    ok = ok and bool(cond)
def api(path, token=None, body=None, method=None):
    req = urllib.request.Request(BASE + '/api/v1' + path, method=method or ('POST' if body is not None else 'GET'),
                                 data=None if body is None else json.dumps(body).encode(), headers={'content-type': 'application/json', **({'authorization': 'Bearer ' + token} if token else {})})
    with urllib.request.urlopen(req, timeout=10) as r:
        t = r.read(); return json.loads(t) if t else None
def until(fn, t=10):
    end = time.time() + t
    while time.time() < end:
        try:
            v = fn()
            if v: return v
        except Exception:
            pass
        time.sleep(0.2)
    return None

errors = []
try:
    until(lambda: api('/info'), 20)
    with sync_playwright() as pw:
        b = pw.chromium.launch()
        ctx = b.new_context(viewport={'width': 1280, 'height': 860}, color_scheme='dark')
        pg = ctx.new_page()
        pg.on('pageerror', lambda e: errors.append(str(e)))
        pg.on('console', lambda m: m.type == 'error' and errors.append(m.text))
        pg.goto(BASE + '/'); pg.wait_for_timeout(800)
        check(pg.get_by_role('heading', name='Premier démarrage').count() == 1, 'serveur vierge : formulaire du premier compte admin')
        check(pg.get_by_text('Entrer en admin').count() == 0, 'pas de comptes de démo en mode serveur')
        pg.screenshot(path=str(OUT / '1-premier-demarrage.png'))
        pg.fill('#su-name', 'Frédéric D.'); pg.fill('#su-email', 'fred@exemple.fr'); pg.fill('#su-pwd', PWD); pg.fill('#su-pwd2', PWD)
        pg.get_by_role('button', name='Créer le compte admin').click()
        # Premier compte : hachage du mot de passe et première connexion du direct, lents sur une petite machine.
        check(until(lambda: pg.get_by_role('heading', name='Bonjour Frédéric').count() == 1, 30), 'compte admin créé, connecté, accueil affiché')
        check(pg.locator('.srv-live.en-ligne').count() == 1 or until(lambda: pg.locator('.srv-live.en-ligne').count() == 1), 'événements en direct : « en direct »')

        # Équipe et projet créés par l'API (les écrans Projets et Utilisateurs ne sont pas encore branchés).
        adm = api('/auth/login', body={'email': 'fred@exemple.fr', 'password': PWD})['token']
        ids = {}
        for k, role in [('sarah', 'superviseur'), ('ana', 'user')]:
            ids[k] = api('/users', adm, {'email': f'{k}@exemple.fr', 'name': {'sarah': 'Sarah Martin', 'ana': 'Ana Lopez'}[k], 'role': role, 'password': PWD})['user']['id']
        sarah = api('/auth/login', body={'email': 'sarah@exemple.fr', 'password': PWD})['token']
        api('/projects', sarah, {'id': 'stt', 'name': 'STT Cockpit', 'repo_url': 'file:///tmp/stt-w1.git', 'members': [ids['ana']], 'personas': ['camille', 'hugo', 'lea', 'remi']})
        api('/sujets', sarah, {'project_id': 'stt', 'title': 'Export CSV de la consommation', 'description': 'Un fichier par mois, par personne et par persona.', 'priority': 'haute', 'assignee_id': ids['ana']})

        # Ana se connecte dans un autre navigateur.
        ctx2 = b.new_context(viewport={'width': 1280, 'height': 860}, color_scheme='dark')
        p2 = ctx2.new_page()
        p2.on('pageerror', lambda e: errors.append('ana: ' + str(e)))
        p2.on('console', lambda m: m.type == 'error' and errors.append('ana: ' + m.text))
        p2.goto(BASE + '/'); p2.wait_for_timeout(600)
        p2.fill('#lg-email', 'ana@exemple.fr'); p2.fill('#lg-pwd', 'mauvais')
        p2.get_by_role('button', name='Se connecter').click()
        check(until(lambda: 'Identifiant ou mot de passe incorrect' in p2.locator('form').inner_text()), 'mauvais mot de passe : refusé')
        p2.fill('#lg-pwd', PWD); p2.get_by_role('button', name='Se connecter').click()
        check(until(lambda: p2.get_by_role('heading', name='Bonjour Ana').count() == 1, 30), 'Ana connectée')
        check(until(lambda: p2.get_by_text('Export CSV de la consommation').count() > 0), 'son sujet, venu du serveur, est à l’accueil')
        check(p2.locator('.bell .nb').inner_text() == '1', 'la cloche compte 1 non lue (sujet confié)')
        until(lambda: p2.locator('.srv-live.en-ligne').count() == 1)

        # En direct : Sarah lui confie un deuxième sujet.
        api('/sujets', sarah, {'project_id': 'stt', 'title': 'Alertes de budget par persona', 'assignee_id': ids['ana']})
        check(until(lambda: p2.get_by_text('Alertes de budget par persona').count() > 0), 'nouveau sujet affiché en direct, sans recharger')
        check(until(lambda: p2.locator('.bell .nb').inner_text() == '2'), 'cloche à 2 en direct')
        check(until(lambda: p2.locator('.toast', has_text='Nouveau sujet : Alertes de budget').count() == 1), 'alerte éphémère à l’arrivée (RG_35_04)')
        p2.screenshot(path=str(OUT / '2-accueil-ana.png'))
        p2.locator('.bell').click(); p2.wait_for_timeout(300)
        p2.screenshot(path=str(OUT / '3-notifications.png'))
        p2.locator('.nf', has_text='Nouveau sujet : Export CSV').click(); p2.wait_for_timeout(600)
        check(p2.get_by_role('dialog').filter(has_text='Export CSV de la consommation').count() == 1, 'clic sur la notification : le détail du sujet s’ouvre (RG_35_03)')
        check('Sujet créé et assigné à Ana Lopez' in p2.get_by_role('dialog').inner_text() or 'sujet créé et assigné à Ana Lopez' in p2.get_by_role('dialog').inner_text(), 'historique venu du serveur')
        n = api('/notifications', api('/auth/login', body={'email': 'ana@exemple.fr', 'password': PWD})['token'])
        check(n['unread'] == 1, f'notification lue sur le serveur (non lues : {n["unread"]})')
        p2.keyboard.press('Escape'); p2.wait_for_timeout(200)
        for btn in p2.locator('.modal header button').all(): btn.click()

        # Création d'un sujet par Ana, puis cadrage.
        p2.get_by_role('button', name='Nouveau sujet').click(); p2.wait_for_timeout(300)
        dlg = p2.get_by_role('dialog')
        p2.fill('#nsj-t', 'Thème clair du composer')
        dlg.get_by_role('button', name='Créer', exact=True).click()
        check(until(lambda: p2.get_by_text('Thème clair du composer').count() > 0), 'sujet créé depuis l’accueil, enregistré sur le serveur')
        tok_ana = api('/auth/login', body={'email': 'ana@exemple.fr', 'password': PWD})['token']
        mine = [s['title'] for s in api('/sujets', tok_ana)['sujets']]
        check('Thème clair du composer' in mine, 'le serveur l’a bien')
        p2.locator('.sj-cta', has_text='Cadrer avec Camille').first.click()
        check(until(lambda: p2.evaluate('location.hash') == '#equipe' and p2.locator('.sj-bar').count() == 1), 'cadrer : le fil de cadrage s’ouvre dans l’écran Équipe (W2)')
        check(until(lambda: p2.locator('.chat .card-h .badge', has_text='en file').count() == 1), 'sans runner, la demande à la cheffe de projet attend en file')
        p2.screenshot(path=str(OUT / '4-equipe-cadrage.png'))
        st = {s['title']: s['state'] for s in api('/sujets?state=tous', tok_ana)['sujets']}
        check(st.get('Export CSV de la consommation') == 'cadrage' or st.get('Alertes de budget par persona') == 'cadrage' or st.get('Thème clair du composer') == 'cadrage', f'sujet en cadrage côté serveur : {st}')
        p2.goto(BASE + '/#accueil'); p2.wait_for_timeout(800)
        check(p2.get_by_role('heading', name='Bonjour Ana').count() == 1, 'rechargement : la session est reprise')
        check(p2.get_by_text('En cadrage').count() > 0, 'l’accueil montre l’état venu du serveur')

        # Admin : déconnexion.
        pg.goto(BASE + '/#accueil'); pg.wait_for_timeout(800)
        pg.locator('.userchip').click(); pg.get_by_role('menuitem', name='Se déconnecter').click()
        check(until(lambda: pg.get_by_role('button', name='Se connecter').count() == 1), 'déconnexion : retour à la connexion')
        pg.goto(BASE + '/#accueil'); pg.wait_for_timeout(800)
        check(pg.get_by_role('button', name='Se connecter').count() == 1, 'après rechargement, toujours déconnecté (jeton oublié)')
        pg.screenshot(path=str(OUT / '5-connexion.png'))

        # RG_29_03 : après 5 échecs, un délai croissant, annoncé ; pendant le délai, même un bon mot de passe est refusé.
        form = pg.locator('form')
        for i in range(5):
            pg.fill('#lg-email', 'fred@exemple.fr'); pg.fill('#lg-pwd', f'mauvais-{i}')
            pg.get_by_role('button', name='Se connecter').click()
            until(lambda: 'incorrect' in form.inner_text() and not pg.get_by_role('button', name='Se connecter').is_disabled())
        check(until(lambda: 'Trop d’échecs : prochain essai dans 30 s.' in form.inner_text().replace("'", '’')), '5e échec : le délai est annoncé')
        pg.fill('#lg-pwd', PWD); pg.get_by_role('button', name='Se connecter').click()
        check(until(lambda: 'réessaie dans' in form.inner_text()), 'pendant le délai : bon mot de passe refusé, délai rappelé')
        check(pg.get_by_role('button', name='Se connecter').count() == 1, 'toujours sur l’écran de connexion')
        b.close()
finally:
    srv.terminate()
    shutil.rmtree(data, ignore_errors=True)
errors = [e for e in errors if 'status of 401' not in e and 'status of 429' not in e]  # les tentatives refusées
check(not errors, 'aucune erreur dans les pages' + ('' if not errors else ' : ' + ' | '.join(errors[:4])))
sys.exit(0 if ok else 1)

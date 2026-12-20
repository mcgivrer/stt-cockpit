# Pont de la barre d'état côté page (prototype) : un faux window.__TAURI__ enregistre les appels.
import json
import sys
from pathlib import Path
from playwright.sync_api import sync_playwright

WEB = (Path(__file__).resolve().parents[2] / 'web' / 'index.html').as_uri()
OUT = Path('/tmp/stt-barre'); OUT.mkdir(exist_ok=True)
FAKE = """
window.__calls = []; window.__listeners = {};
window.__TAURI__ = {
  core: { invoke: (cmd, args) => { window.__calls.push({ cmd, args: JSON.parse(JSON.stringify(args)) }); return Promise.resolve(null); } },
  event: { listen: (name, cb) => { window.__listeners[name] = cb; return Promise.resolve(() => {}); } },
};
"""
ok = True
def check(cond, label):
    global ok
    print(('OK   ' if cond else 'ÉCHEC ') + label)
    ok = ok and bool(cond)

errors = []
with sync_playwright() as pw:
    b = pw.chromium.launch()
    pg = b.new_page(viewport={'width': 1280, 'height': 820})
    pg.on('pageerror', lambda e: errors.append(str(e)))
    pg.on('console', lambda m: m.type == 'error' and errors.append(m.text))
    pg.add_init_script(FAKE)
    pg.goto(WEB); pg.wait_for_timeout(700)
    calls = pg.evaluate('window.__calls')
    check(calls and calls[-1]['cmd'] == 'tray_update' and calls[-1]['args']['snapshot']['user'] is None, 'page de connexion : la barre reçoit « personne de connecté »')
    pg.get_by_role('button', name='Entrer en admin').click(); pg.wait_for_timeout(600)
    snap = pg.evaluate('window.__calls.filter(c => c.cmd === "tray_update").at(-1).args.snapshot')
    print('     ', json.dumps(snap, ensure_ascii=False))
    check(snap['user'] == 'Frédéric D.', 'utilisateur connecté transmis')
    check([r['name'] for r in snap['runners']] == ['portable-fred'] and snap['runners'][0]['online'] is False, 'mes runners : portable-fred, hors ligne')
    check(sorted((t['id'], t['runner']) for t in snap['tasks']) == [('l-301', 'labo-iot'), ('t-106', 'atelier')], 'runners sur mes tâches : t-106 sur atelier, l-301 sur labo-iot')
    n = pg.evaluate('window.__calls.length')
    pg.wait_for_timeout(800)
    check(pg.evaluate('window.__calls.length') == n, 'aucun envoi tant que rien ne change')

    # Entrée « tâche » choisie dans le menu de l'icône.
    pg.evaluate('window.__listeners["stt://ouvrir"]({ payload: { kind: "tache", id: "l-301" } })'); pg.wait_for_timeout(600)
    check(pg.evaluate('location.hash') == '#taches', 'la tâche s’ouvre dans Tâches')
    body = pg.locator('body').inner_text()
    check('Télémétrie' in body or 'telemetrie' in body.lower(), 'projet de la tâche sélectionné (Télémétrie labo)')
    check(pg.get_by_text('Un fichier par jour : horodatage, capteur, valeur, unité.').count() > 0, 'le détail de la tâche l-301 est ouvert')
    pg.screenshot(path=str(OUT / 'tache.png'))

    # Entrée « runner ».
    pg.keyboard.press('Escape'); pg.wait_for_timeout(200)
    pg.evaluate('window.__listeners["stt://ouvrir"]({ payload: { kind: "runner", id: "0194027e-91c5-7b30-b6d8-1e2f3a4c5d96" } })'); pg.wait_for_timeout(400)
    dlg = pg.get_by_role('dialog', name='Runner portable-fred')
    check(dlg.count() == 1, 'la fiche du runner portable-fred s’ouvre')
    check('hors ligne' in dlg.inner_text() and 'Relance stt-runner' in dlg.inner_text(), 'la fiche dit qu’il est hors ligne et quoi faire')
    dlg.screenshot(path=str(OUT / 'runner.png'))
    pg.get_by_role('button', name='Fermer').last.click(); pg.wait_for_timeout(200)
    pg.evaluate('window.__listeners["stt://ouvrir"]({ payload: { kind: "runner", id: "0193f4c2-7a1e-7c4b-9d2e-5b1a8f0e3c71" } })'); pg.wait_for_timeout(400)
    dlg = pg.get_by_role('dialog', name='Runner atelier')
    check(dlg.count() == 1 and 'Mises à jour signées' in dlg.inner_text(), 'fiche d’atelier : ma tâche t-106 y est listée')
    dlg.screenshot(path=str(OUT / 'runner-atelier.png'))
    dlg.get_by_role('button', name='Mises à jour signées').click(); pg.wait_for_timeout(500)
    check(pg.get_by_role('dialog', name='Runner atelier').count() == 0 and pg.get_by_text('Téléchargement, vérification de signature, drain').count() > 0, 'depuis la fiche, la tâche s’ouvre dans le kanban')

    # Inconnus : rien ne casse.
    pg.evaluate('window.__listeners["stt://ouvrir"]({ payload: { kind: "tache", id: "nexiste-pas" } })'); pg.wait_for_timeout(300)
    check('n’est plus visible' in pg.locator('body').inner_text(), 'tâche inconnue : un message, pas d’erreur')

    # Déconnexion : la barre l'apprend.
    pg.evaluate('localStorage.clear()')
    sw = pg.evaluate('document.documentElement.scrollWidth')
    b.close()
check(not errors, 'aucune erreur dans la page' + ('' if not errors else ' : ' + ' | '.join(errors[:3])))
sys.exit(0 if ok else 1)

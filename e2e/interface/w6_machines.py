# Lot W, étape 6 : machines branchées sur un vrai serveur (Chromium, Playwright). Enrôlement depuis l'écran (code, commande,
# arrivée du runner), rattachement et réservation (RG_28_07), modification validée, enrôlement par un utilisateur quand un
# admin l'autorise (RG_28_06) depuis Mon compte, fiche du runner, révocation et perte de connexion vues en direct.
# Usage : python3 e2e/interface/w6_machines.py (Node 22.18+, pip install playwright websockets, playwright install chromium).
import sys

from playwright.sync_api import sync_playwright

from outils import FakeRunner, Verif, until

V = Verif('w6', 7538)
check, api = V.check, V.api
PWD = 'Orbite-lune-42-Cockpit'
A = '11111111-1111-4111-8111-111111111111'
B = '22222222-2222-4222-8222-222222222222'

errors = []
runners = []
try:
    until(lambda: api('/info'), 20)
    api('/setup', body={'email': 'fred@exemple.fr', 'name': 'Frédéric D.', 'password': PWD})
    adm = V.login('fred@exemple.fr', PWD)
    api('/users', adm, {'email': 'ana@exemple.fr', 'name': 'Ana L.', 'role': 'user', 'password': PWD})

    with sync_playwright() as pw:
        b = pw.chromium.launch()
        def ctx_page(who):
            p = b.new_context(viewport={'width': 1360, 'height': 900}, color_scheme='dark').new_page()
            p.on('pageerror', lambda e: errors.append(f'{who}: {e}'))
            p.on('console', lambda m: m.type == 'error' and 'Failed to load resource' not in m.text and errors.append(f'{who}: {m.text}'))
            return p
        def login(p, email, hash_):
            p.goto(V.base + '/'); p.wait_for_timeout(500)
            p.fill('#lg-email', email); p.fill('#lg-pwd', PWD); p.get_by_role('button', name='Se connecter').click()
            until(lambda: p.locator('.srv-live.en-ligne').count() == 1)
            p.goto(V.base + '/#' + hash_); p.wait_for_timeout(600)

        f = ctx_page('fred')
        login(f, 'fred@exemple.fr', 'machines')
        check(until(lambda: f.get_by_role('heading', name='Machines').count() == 1 and f.locator('.srv-pending').count() == 0), 'écran Machines branché')
        check(f.get_by_text('Aucune machine enrôlée').count() == 1, 'parc vide au départ')

        # 1. Enrôlement depuis l'écran : code, commande, arrivée du runner.
        f.get_by_role('button', name='Enrôler une machine').click()
        dlg = f.get_by_role('dialog')
        dlg.locator('#en-name').fill('atelier')
        check(dlg.locator('#en-owner option').count() == 3, 'rattachement au choix : partagée ou un compte')
        dlg.get_by_role('button', name='Créer le code d’enrôlement').click()
        check(until(lambda: dlg.locator('.codebox').count() == 2), 'code et commande affichés')
        code = dlg.locator('.codebox').first.inner_text().strip()
        cmd = dlg.locator('.codebox').nth(1).inner_text().strip()
        check(cmd == f'stt-runner --server {V.base} --join-token {code} --name atelier', 'commande à lancer : ' + cmd)
        check(dlg.get_by_text('que seule cette machine joint').count() == 1, 'page ouverte en local : prévenu de changer l’adresse')
        check(dlg.get_by_text('En attente de la connexion du runner').count() == 1, 'en attente du runner')
        f.screenshot(path=str(V.out / '2-enrolement.png'))
        runners.append(FakeRunner(V.base, code, A, ['claude', 'vibe'], slots=2, name='atelier', down=['codex']))
        check(until(lambda: dlg.get_by_text('atelier est enrôlée').count() == 1), 'le runner arrive : machine enrôlée')
        dlg.get_by_role('button', name='Terminé').click()
        rows = f.locator('table.t tbody tr')
        row = rows.filter(has_text='atelier')
        check(until(lambda: row.locator('.badge', has_text='en ligne').count() == 1), 'ligne de la machine, en ligne')
        check(row.locator('.prov', has_text='Claude').count() == 1 and row.locator('.prov', has_text='Codex').count() == 1, 'moteurs d’après la sonde du runner')
        check('commande introuvable' in (row.locator('.prov', has_text='Codex').get_attribute('title') or ''), 'moteur indisponible signalé, avec sa raison')
        check(f.locator('.stat', has_text='En ligne').inner_text().endswith('1 / 1'), 'compteur : 1 machine en ligne sur 1')
        check(f.locator('.stat', has_text='Slots').locator('b').inner_text() == '0 / 2', 'slots occupés : 0 sur 2')
        check(f.locator('nav a[href="#machines"] .count').inner_text() == '1 / 1', 'menu : machines en ligne sur enrôlées')

        # 2. Rattachement et réservation (RG_28_07).
        check(row.locator('.toggle').is_disabled(), 'machine partagée : pas de réservation possible')
        row.locator('select').select_option(label='Ana L.')
        check(until(lambda: f.locator('.toast', has_text='atelier rattachée à Ana L.').count() >= 1), 'rattachée à Ana')
        row.locator('.toggle').click()
        check(until(lambda: next(m for m in api('/machines', adm)['machines'] if m['uuid'] == A)['reserved']), 'réservée à Ana, côté serveur')

        # 3. Modification validée : le serveur refuse, la fenêtre le dit.
        row.get_by_role('button', name='Actions pour atelier').click()
        f.get_by_role('menuitem', name='Modifier le nom, les slots, les labels').click()
        ed = f.get_by_role('dialog')
        ed.locator('#me-slots').fill('0'); ed.get_by_role('button', name='Enregistrer').click()
        check(until(lambda: ed.locator('.err').count() == 1), 'slots hors bornes refusés : ' + (ed.locator('.err').inner_text() if ed.locator('.err').count() else ''))
        ed.locator('#me-name').fill('Atelier GPU'); ed.locator('#me-slots').fill('3'); ed.locator('#me-labels').fill('gpu, linux')
        ed.get_by_role('button', name='Enregistrer').click()
        row = rows.filter(has_text='Atelier GPU')
        check(until(lambda: row.count() == 1 and row.locator('.badge', has_text='gpu').count() == 1 and '/ 3' in row.inner_text()), 'renommée, 3 slots, labels gpu et linux')

        # 4. Un admin autorise l'enrôlement par les utilisateurs (Accès > Authentification).
        f.goto(V.base + '/#acces'); f.wait_for_timeout(600)
        tg = f.get_by_role('button', name='Les utilisateurs enrôlent leurs machines')
        check(tg.get_attribute('aria-pressed') == 'false', 'enrôlement par les utilisateurs : fermé par défaut')
        tg.click()
        check(until(lambda: api('/settings', adm)['settings']['user_enroll'] is True), 'ouvert, côté serveur')
        f.goto(V.base + '/#machines'); f.wait_for_timeout(500)

        # 5. Ana : ses machines dans Mon compte, et l'enrôlement d'une des siennes.
        a = ctx_page('ana')
        login(a, 'ana@exemple.fr', 'compte')
        sec = a.locator('section', has=a.get_by_role('heading', name='Mes machines'))
        check(until(lambda: sec.locator('.acct-machine', has_text='Atelier GPU').count() == 1), 'Mon compte : la machine rattachée à Ana')
        check('réservée à toi' in sec.locator('.acct-machine').first.inner_text(), 'réservation affichée')
        sec.get_by_role('button', name='Enrôler une de mes machines').click()
        dlg = a.get_by_role('dialog')
        check(dlg.locator('#en-owner').count() == 0 and dlg.get_by_text('rattachée à toi').count() == 1, 'utilisateur : la machine sera la sienne')
        dlg.locator('#en-name').fill('portable-ana')
        dlg.get_by_role('button', name='Créer le code d’enrôlement').click()
        check(until(lambda: dlg.locator('.codebox').count() == 2), 'code d’enrôlement d’Ana')
        code_b = dlg.locator('.codebox').first.inner_text().strip()
        runners.append(FakeRunner(V.base, code_b, B, ['claude'], slots=1, name='portable-ana'))
        check(until(lambda: dlg.get_by_text('portable-ana est enrôlée').count() == 1), 'le portable d’Ana arrive')
        dlg.get_by_role('button', name='Terminé').click()
        check(until(lambda: sec.locator('.acct-machine').count() == 2), 'Mon compte : deux machines')
        check(until(lambda: rows.filter(has_text='portable-ana').locator('select').input_value() != ''), 'côté admin : le portable arrive en direct, rattaché à Ana')
        a.screenshot(path=str(V.out / '3-mes-machines.png'))

        # 6. Fiche du runner depuis Mon compte.
        sec.locator('.acct-machine', has_text='Atelier GPU').click()
        card = a.get_by_role('dialog')
        check(until(lambda: card.filter(has_text='Runner Atelier GPU').count() == 1), 'fiche du runner')
        txt = card.inner_text()
        check('linux · x86_64' in txt and '0 / 3 slots occupés' in txt and 'réservé à Ana' in txt, 'fiche : système, slots, réservation')
        check(card.get_by_role('button', name='Gérer dans Machines').count() == 0, 'pas de gestion pour un utilisateur')
        card.get_by_role('button', name='Fermer', exact=True).last.click()
        a.goto(V.base + '/#machines'); a.wait_for_timeout(600)
        check(a.get_by_role('heading', name='Machines').count() == 0, 'l’écran Machines reste aux admins')
        a.goto(V.base + '/#compte'); a.wait_for_timeout(600)

        # 7. Révocation : la machine quitte le cockpit, partout en direct.
        f.screenshot(path=str(V.out / '1-machines.png'))
        rows.filter(has_text='portable-ana').get_by_role('button', name='Actions pour portable-ana').click()
        f.get_by_role('menuitem', name='Révoquer').click()
        f.locator('.modal', has_text='La clé du runner est révoquée').get_by_role('button', name='Révoquer').click()
        check(until(lambda: rows.filter(has_text='portable-ana').count() == 0), 'révoquée : la ligne disparaît')
        check(until(lambda: sec.locator('.acct-machine').count() == 1), 'chez Ana aussi, en direct')

        # 8. Perte de connexion : hors ligne, avec la dernière visite.
        runners[0].close()
        row = rows.filter(has_text='Atelier GPU')
        check(until(lambda: row.locator('.badge', has_text='hors ligne').count() == 1 and 'vue ' in row.inner_text(), 15), 'runner coupé : hors ligne, vu il y a peu')
        check(until(lambda: sec.locator('.acct-machine', has_text='hors ligne').count() == 1), 'Ana le voit aussi')
        b.close()
finally:
    for r in runners:
        r.close()
    V.stop()
check(not errors, 'aucune erreur dans les pages' + ('' if not errors else ' : ' + ' | '.join(errors[:4])))
sys.exit(0 if V.ok else 1)

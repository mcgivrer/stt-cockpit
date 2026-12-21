# Lot W, étape 8 : consommation branchée sur un vrai serveur (Chromium, Playwright). Tokens, équivalent coût (rapporté
# ou sans prix), cache et temps machine du projet ou de tous les projets visibles, budgets du jour (RG_26_12), détail par
# utilisateur réservé aux admins (RG_28_04), mise à jour en direct, temps humain actif mesuré par battements (RG_26_05).
# Usage : python3 e2e/interface/w8_consommation.py (Node 22.18+, pip install playwright websockets, playwright install chromium).
import sys

from playwright.sync_api import sync_playwright

from outils import FakeRunner, Verif, until

V = Verif('w8', 7540)
check, api = V.check, V.api
PWD = 'Orbite-lune-42-Cockpit'
A = '44444444-4444-4444-8444-444444444444'

errors = []
runner = None
quiet = lambda pg: until(lambda: pg.locator('.toast').count() == 0, 8)
try:
    until(lambda: api('/info'), 20)
    api('/setup', body={'email': 'fred@exemple.fr', 'name': 'Frédéric D.', 'password': PWD})
    adm = V.login('fred@exemple.fr', PWD)
    ids = {'fred': V.api('/auth/me', adm)['user']['id']}
    for k, name, role in [('sarah', 'Sarah K.', 'superviseur'), ('ana', 'Ana L.', 'user')]:
        ids[k] = api('/users', adm, {'email': f'{k}@exemple.fr', 'name': name, 'role': role, 'password': PWD})['user']['id']
    sarah, ana = V.login('sarah@exemple.fr', PWD), V.login('ana@exemple.fr', PWD)
    api('/projects', sarah, {'id': 'stt', 'name': 'Atelier STT', 'repo_url': 'https://git.exemple.fr/stt.git', 'members': [ids['ana']], 'personas': ['camille', 'lea']})
    api('/projects', sarah, {'id': 'iot', 'name': 'Banc IoT', 'repo_url': 'https://git.exemple.fr/iot.git', 'members': [], 'personas': ['camille', 'nora', 'oscar']})
    enr = api('/machines/enrollments', adm, {'label': 'atelier'})
    runner = FakeRunner(V.base, enr['code'], A, ['claude', 'codex', 'agy', 'vibe'], slots=4, name='atelier', models={'vibe': ['mistral-5-0-nano']})
    # Camille : budget du jour abaissé à 400 000 tokens, pour voir l'alerte à 80 %.
    cam = next(p for p in api('/personas', adm)['personas'] if p['id'] == 'camille')
    cam['budget']['tokens_per_day'] = 400000
    api('/personas/camille', adm, cam, method='PUT')

    def ask(tok, project, persona, **end):
        t = api(f'/projects/{project}/threads', tok, {'persona_id': persona})['thread']
        api(f"/threads/{t['id']}/messages", tok, {'text': f'@{persona} un point ?'})
        run = runner.start(persona)
        runner.end(run['run_id'], 'Voilà.', **end)

    # Léa (Codex) sans coût rapporté ni tarif ; Camille (Claude) avec coût rapporté, sur les deux projets.
    ask(ana, 'stt', 'lea', usage={'input': 400000, 'cached_input': 100000, 'output': 50000}, cost=None, ms=90000)
    ask(ana, 'stt', 'camille', usage={'input': 20000, 'output': 5000}, cost=0.42, ms=12000)
    ask(adm, 'iot', 'camille', usage={'input': 300000, 'output': 20000}, cost=1.5, ms=30000)
    until(lambda: sum(r['runs'] for r in api('/usage/board?scope=all', adm)['rows']) == 3)

    with sync_playwright() as pw:
        b = pw.chromium.launch()
        def ctx_page(who):
            p = b.new_context(viewport={'width': 1360, 'height': 900}, color_scheme='dark').new_page()
            p.on('pageerror', lambda e: errors.append(f'{who}: {e}'))
            p.on('console', lambda m: m.type == 'error' and 'Failed to load resource' not in m.text and errors.append(f'{who}: {m.text}'))
            return p
        def login(p, email):
            p.goto(V.base + '/'); p.wait_for_timeout(500)
            p.fill('#lg-email', email); p.fill('#lg-pwd', PWD); p.get_by_role('button', name='Se connecter').click()
            until(lambda: p.locator('.srv-live.en-ligne').count() == 1)
            p.goto(V.base + '/#consommation'); p.wait_for_timeout(800)
        stat = lambda p, label: p.locator('.stat', has_text=label)

        f = ctx_page('fred')
        login(f, 'fred@exemple.fr')
        check(until(lambda: f.get_by_role('heading', name='Consommation').count() == 1 and f.locator('.srv-pending').count() == 0), 'écran Consommation branché')
        check(f.get_by_text('Projet Atelier STT.').count() == 1, 'projet courant : Atelier STT')
        tok = stat(f, 'Tokens')
        check(until(lambda: tok.locator('b').inner_text() == '475,0 k'), 'tokens du projet : ' + tok.locator('b').inner_text())
        check('cache 24 %' in tok.inner_text() and 'dont les miens 0' in tok.inner_text(), 'cache lu (100 k sur 420 k) ; rien de Frédéric sur ce projet')
        cost = stat(f, 'Équivalent coût')
        check(cost.locator('b').inner_text() == '0,42 $' and '1 sans prix' in cost.inner_text(), 'coût rapporté, et une exécution sans prix signalée')
        check(stat(f, 'Temps machine').locator('b').inner_text() == '2 min' and '2 exécutions' in stat(f, 'Temps machine').inner_text(), 'temps machine : 102 s, 2 exécutions')
        rows = f.locator('.prow')
        check(rows.first.locator('b').first.inner_text() == 'Léa', 'personas triées par tokens : Léa d’abord')
        camille = rows.filter(has_text='Camille')
        check('budget du jour 86 % · alerte' in camille.inner_text(), 'budget du jour de Camille, tous projets confondus : 86 %, alerte')
        check('budget du jour 9 %' in rows.filter(has_text='Léa').inner_text(), 'budget du jour de Léa : 9 %')
        check('sans prix' in rows.filter(has_text='Léa').inner_text() and '0,42 $' in camille.inner_text(), 'Léa : sans prix ; Camille : coût rapporté')
        users = f.locator('table.t:not(.lots-t) tbody tr')
        check(users.count() == 1 and 'Ana L.' in users.first.inner_text() and '475,0 k' in users.first.inner_text(), 'admin : détail par utilisateur')
        check(f.locator('.dbars .dcol').count() == 30 and f.locator('.dcol').last.locator('i.pv-codex').count() == 1, '30 jours, barres par moteur')
        quiet(f)
        f.screenshot(path=str(V.out / '1-projet.png'))

        # Tous les projets.
        f.get_by_role('button', name='Tous les projets').click()
        check(until(lambda: tok.locator('b').inner_text() == '795,0 k'), 'tous les projets : 795 k')
        check(f.get_by_text('Tous les projets que tu vois (2).').count() == 1, 'deux projets visibles')
        proj = f.locator('section.card', has=f.get_by_role('heading', name='Par projet'))
        check(proj.locator('.between').count() == 2 and 'Atelier STT' in proj.inner_text() and 'Banc IoT' in proj.inner_text(), 'par projet : ' + proj.inner_text().replace(chr(10), ' | '))
        check('dont les miens 320,0 k' in tok.inner_text(), 'ma part : 320 k')
        check(f.locator('table.t:not(.lots-t) tbody tr').count() == 2, 'deux utilisateurs')
        check(f.locator('.prow', has_text='Nora').count() == 1, 'équipes des projets du périmètre, même sans exécution')

        # En direct : une exécution qui se termine met l'écran à jour.
        ask(ana, 'stt', 'lea', usage={'input': 100000, 'output': 5000}, cost=None, ms=20000)
        check(until(lambda: tok.locator('b').inner_text() == '900,0 k', 10), 'une exécution de plus, vue en direct : 900 k')

        # Période : aujourd'hui seulement, tout est d'aujourd'hui.
        f.get_by_role('button', name='Aujourd’hui').click()
        check(tok.locator('b').inner_text() == '900,0 k' and 'aujourd’hui' in tok.inner_text(), 'période : aujourd’hui')

        # Mistral Vibe sous abonnement : 0 $ déclaré pour des tokens (RG_26_04), sans tarif dans le pack.
        ask(adm, 'iot', 'oscar', usage={'input': 8000, 'output': 2000}, cost=0, ms=6000)
        check(until(lambda: tok.locator('b').inner_text() == '910,0 k', 10), 'exécution Vibe comptée : 910 k')
        oscar = f.locator('.prow', has_text='Oscar')
        check('abonnement' in oscar.inner_text() and oscar.locator('.prov.vibe').count() == 1, 'Oscar : couvert par l’abonnement, pas 0,00 $')
        check('1 au forfait (abonnement) · 3 sans prix' in cost.inner_text(), 'coût : l’exécution au forfait est dite telle quelle')
        check(f.locator('.dcol').last.locator('i.pv-vibe').count() == 1, 'barre Vibe dans le graphique')

        # Temps humain actif : un clic, puis le battement suivant (15 s).
        f.locator('h1').click()
        f.keyboard.press('Shift')
        check(until(lambda: any(h['user'] == ids['fred'] and h['ms'] > 0 for h in api('/usage/board?scope=all', adm)['human']), 25), 'battement reçu par le serveur')
        f.get_by_role('button', name='Atelier STT').click()
        f.wait_for_timeout(300)
        f.get_by_role('button', name='Tous les projets').click()
        hum = stat(f, 'Temps humain')
        check(until(lambda: hum.locator('b').inner_text() in ('15 s', '30 s') and 'estimation' in hum.inner_text() and 'hors outil 0 s' in hum.inner_text()), 'temps humain actif : ' + hum.locator('b').inner_text())
        quiet(f)
        f.screenshot(path=str(V.out / '2-tous-les-projets.png'))

        # Ana, utilisatrice : les totaux de l'équipe et sa part, pas le détail des autres (RG_28_04).
        a = ctx_page('ana')
        login(a, 'ana@exemple.fr')
        atok = stat(a, 'Tokens')
        check(until(lambda: atok.locator('b').inner_text() == '580,0 k'), 'Ana : totaux de l’équipe sur son projet, 580 k')
        check('dont les miens 580,0 k' in atok.inner_text(), 'Ana : sa part')
        check(a.locator('table.t:not(.lots-t)').count() == 0 and a.get_by_text('Le détail des autres utilisateurs est réservé aux admins').count() == 1, 'pas de détail par utilisateur')
        a.get_by_role('button', name='Tous les projets').click()
        check(until(lambda: a.get_by_text('Tous les projets que tu vois (1).').count() == 1) and atok.locator('b').inner_text() == '580,0 k', 'Ana ne voit que son projet')
        check(a.locator('.prow').count() == 2 and a.locator('.prow', has_text='Nora').count() == 0, 'seulement l’équipe de son projet')
        quiet(a)
        a.screenshot(path=str(V.out / '3-utilisatrice.png'))
        b.close()
finally:
    if runner:
        runner.close()
    V.stop()
check(not errors, 'aucune erreur dans les pages' + ('' if not errors else ' : ' + ' | '.join(errors[:4])))
sys.exit(0 if V.ok else 1)

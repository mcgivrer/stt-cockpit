# Lot « indicateurs » (Chromium, Playwright, runner simulé) : le temps humain imputé à ce qui est au premier plan (plan
# relu dans son fil, livrable relu dans sa fiche), les attentes de décision (question d'une persona, plan, revue), la
# saisie hors outil, et par lot la charge estimée, le levier, les temps machine et écoulé, le taux de reprise.
# Usage : python3 e2e/interface/indicateurs.py (Node 22.18+, pip install playwright websockets, playwright install chromium).
# Deux battements réels de 15 s : un peu plus d'une minute.
import json
import sys

from playwright.sync_api import sync_playwright

from outils import FakeRunner, Verif, until

V = Verif('indicateurs', 7611)
check, api = V.check, V.api
PWD = 'Orbite-lune-42-Cockpit'
UUID = '61616161-6161-4161-8161-616161616161'
CARD = {'kind': 'decision', 'title': 'Format des mesures', 'text': 'Un tableau par lot ?', 'actions': [{'label': 'Par lot', 'act': 'choose', 'arg': 'Par lot, sur toute sa durée.'}]}


def task(i, who, title, est, review=False):
    return {'id': i, 'title': title, 'brief': f'Brief de {title}.', 'acceptance': [f'{title} : fait'], 'assignee': who, 'effort': 'medium',
            'depends_on': [], 'estimate_human_h': est, 'needs_review': review}


PLAN = {'lot': {'id': 'L1', 'title': 'Mesures du levier', 'goal': 'Mesurer.', 'is_new': True}, 'summary': 'Deux tâches.', 'risks': [], 'questions_for_dp': [],
        'tasks': [task('T1', 'hugo', 'ADR des mesures', 2, True), task('T2', 'yann', 'Revue de sécurité des mesures', 1.5)]}

errors = []
runner = None
try:
    until(lambda: api('/info'), 20)
    api('/setup', body={'email': 'fred@exemple.fr', 'name': 'Frédéric D.', 'password': PWD})
    adm = V.login('fred@exemple.fr', PWD)
    ana_id = api('/users', adm, {'email': 'ana@exemple.fr', 'name': 'Ana Lopez', 'role': 'user', 'password': PWD})['user']['id']
    ana = V.login('ana@exemple.fr', PWD)
    api('/projects', adm, {'id': 'stt', 'name': 'STT Cockpit', 'repo_url': 'https://exemple.fr/stt.git', 'members': [ana_id], 'personas': ['camille', 'hugo', 'yann']})
    providers = sorted({p['provider'] for p in api('/personas', adm)['personas']})
    runner = FakeRunner(V.base, api('/machines/enrollments', adm, {})['token'], UUID, providers)
    runner.auto.append((lambda m: m['persona_id'] == 'camille' and 'Rapport de fin de tâche' in m['prompt'],
                        lambda m: (json.dumps({'reply': 'Noté.', 'plan': None}), {'reply': 'Noté.', 'plan': None})))
    api('/sujets', ana, {'project_id': 'stt', 'title': 'Mesures du levier'})
    board = lambda: api('/usage/board?scope=stt&days=30', adm)

    with sync_playwright() as pw:
        b = pw.chromium.launch()
        def page(email, hash_='accueil', **kw):
            ctx = b.new_context(viewport=kw.pop('viewport', {'width': 1440, 'height': 1000}), color_scheme='dark', **kw)
            p = ctx.new_page()
            p.on('pageerror', lambda e: errors.append(f'{email}: {e}'))
            p.on('console', lambda m: m.type == 'error' and 'Failed to load resource' not in m.text and errors.append(f'{email}: {m.text}'))
            p.goto(V.base + '/'); p.wait_for_timeout(500)
            p.fill('#lg-email', email); p.fill('#lg-pwd', PWD); p.get_by_role('button', name='Se connecter').click()
            until(lambda: p.locator('.srv-live.en-ligne').count() == 1)
            if hash_ != 'accueil':
                p.goto(V.base + '/#' + hash_); p.wait_for_timeout(700)
            return p
        def dwell(p, where):
            """Un battement de 15 s, avec un clic pour que le cockpit compte l'utilisatrice active."""
            p.locator(where).first.click(position={'x': 5, 'y': 5})
            p.wait_for_timeout(16_500)

        p = page('ana@exemple.fr')
        chat = p.locator('.chat')
        # 1. Cadrage : Camille pose une question sur une carte, Ana répond, puis le plan arrive ; Ana le relit 15 s.
        p.locator('.sj-cta', has_text='Cadrer avec Camille').first.click()
        st = runner.start('camille', 'Ouvre le cadrage')
        runner.lead(st['run_id'], 'Une question d’abord.\n\n```card\n' + json.dumps(CARD, ensure_ascii=False) + '\n```')
        until(lambda: chat.locator('.mcard', has_text='Format des mesures').count() == 1)
        chat.locator('.mcard', has_text='Format des mesures').get_by_role('button', name='Par lot').click()
        st = runner.start('camille', 'Par lot, sur toute sa durée')
        runner.lead(st['run_id'], 'Voici le découpage.', PLAN)
        check(until(lambda: chat.locator('.plan', has_text='Plan · Mesures du levier').count() == 1), 'plan proposé dans le fil de cadrage')
        dwell(p, '.chat .plan')
        chat.get_by_role('button', name='Valider et distribuer').click()
        check(until(lambda: chat.locator('.msg', has_text='Plan validé par Ana Lopez').count() == 1), 'plan validé')
        lot = until(lambda: next((l for l in board()['lots'] if l['code'] == 'L1'), None))
        # Un battement compte au plus 15 s : le temps écoulé depuis le précédent, à quelques millisecondes près.
        check(lot and lot['review_ms'] >= 14_000, 'la relecture du plan, faite avant sa validation, compte pour son lot (revue)')
        kinds = sorted({d['kind'] for d in board()['decisions']})
        check(kinds == ['plan', 'question'], 'attentes de décision : la question de Camille et le plan')

        # 2. T1 en revue : Ana la relit dans sa fiche, la renvoie ; T2 échoue, puis est relancée.
        t1 = runner.start('hugo', 'ADR des mesures'); runner.report(t1['run_id'], 'T1')
        t2 = runner.start('yann', 'Revue de sécurité'); runner.report(t2['run_id'], 'T2', status='failed')
        p.goto(V.base + '/#taches'); p.wait_for_timeout(700)
        modal = p.get_by_role('dialog')
        until(lambda: p.locator('.tcard', has_text='ADR des mesures').count() == 1)
        p.locator('.tcard', has_text='ADR des mesures').click()
        check(until(lambda: modal.get_by_role('button', name='Demander une reprise').count() == 1), 'fiche de T1 en revue')
        before_review = next(l for l in board()['lots'] if l['code'] == 'L1')['review_ms']
        dwell(p, '[role="dialog"] header')
        modal.get_by_role('button', name='Demander une reprise').click()
        modal.locator('textarea').fill('Ajoute le calcul du levier.')
        modal.get_by_role('button', name='Envoyer en reprise').click()
        check(until(lambda: p.locator('.toast', has_text='avec tes corrections').count() == 1), 'T1 renvoyée en reprise')
        again = runner.start('hugo', 'Ajoute le calcul du levier'); runner.report(again['run_id'], 'T1')
        tid = until(lambda: next((t['id'] for t in api('/projects/stt/tasks', ana)['tasks'] if t['code'] == 'T1' and t['status'] == 'en-revue'), None))
        api(f'/tasks/{tid}/review', ana, {'action': 'validate'})
        t2id = next(t['id'] for t in api('/projects/stt/tasks', ana)['tasks'] if t['code'] == 'T2')
        api(f'/tasks/{t2id}/retry', adm, {})
        t2b = runner.start('yann', 'Revue de sécurité'); runner.report(t2b['run_id'], 'T2')
        lot = until(lambda: next((l for l in board()['lots'] if l['code'] == 'L1' and l['done'] == 2), None))
        check(lot and lot['review_ms'] >= before_review + 14_000, 'la relecture de T1 dans sa fiche s’ajoute au temps de revue du lot')
        check(lot and [lot['reworked'], lot['started'], lot['reworks'], lot['retries']] == [2, 2, 1, 1], 'reprises : T1 renvoyée, T2 relancée')

        # 3. Temps hors outil, depuis l'écran Consommation.
        p.goto(V.base + '/#consommation'); p.wait_for_timeout(1000)
        p.get_by_role('button', name='Ajouter', exact=True).click()
        dlg = p.get_by_role('dialog')
        dlg.locator('#hm-l').fill('Réunion de lancement')
        dlg.get_by_label('Heures').fill('0'); dlg.get_by_label('Minutes').fill('45')
        dlg.locator('#hm-lot').select_option(label='L1 · Sujet · Mesures du levier')
        dlg.get_by_role('button', name='Ajouter', exact=True).click()
        check(until(lambda: p.locator('.toast', has_text='Temps hors outil ajouté').count() == 1), 'temps hors outil ajouté')
        check(until(lambda: p.locator('.manual-row', has_text='Réunion de lancement').locator('.mono', has_text='45 min').count() == 1), 'dans « Mon temps hors outil »')

        # 4. L'écran : temps humain par type, attente de décision, et le lot.
        stat = lambda name: p.locator('.stat', has=p.locator('small', has_text=name))
        check(until(lambda: 'hors outil 45 min' in stat('Temps humain').inner_text()), 'carte Temps humain : actif, revue, hors outil')
        check(until(lambda: 'moyenne sur 4 décisions' in stat('Attente de décision').inner_text()), 'carte Attente de décision : quatre décisions')
        check(all(k in stat('Attente de décision').inner_text() for k in ('plans', 'questions', 'revues')), 'par type : plans, questions, revues')
        row = p.locator('table.lots-t tbody tr', has_text='Mesures du levier')
        check(until(lambda: row.count() == 1 and row.locator('td[data-l="Tâches"]').inner_text().strip() == '2 / 2'), 'par lot : 2 tâches sur 2')
        check(row.locator('td[data-l="Charge estimée"]').inner_text().strip() == '3,5 h', 'charge estimée 3,5 h')
        check(row.locator('td[data-l="Levier"]').inner_text().strip().startswith('×'), 'levier mesuré : ' + row.locator('td[data-l="Levier"]').inner_text().strip())
        check('100 %' in row.locator('td[data-l="Reprises"]').inner_text() and '2 / 2' in row.locator('td[data-l="Reprises"]').inner_text(), 'reprises : 100 %, 2 / 2')
        check('hors outil 45 min' in row.locator('td[data-l="Temps humain"]').inner_text(), 'temps humain du lot avec le hors outil')
        p.wait_for_timeout(4500)  # les alertes éphémères s'en vont
        p.evaluate('document.querySelector(".content").scrollTo(0, 0)'); p.wait_for_timeout(200)
        p.screenshot(path=str(V.out / '1-consommation.png'))
        p.evaluate('(() => { const c = document.querySelector(".content"), l = document.querySelector(".lots-card"); c.scrollTo(0, l.offsetTop - 20); })()'); p.wait_for_timeout(200)
        p.screenshot(path=str(V.out / '2-par-lot.png'))

        # 5. Retirer sa saisie.
        p.get_by_role('button', name='Retirer Réunion de lancement').click()
        check(until(lambda: p.locator('.manual-row').count() == 0 and 'hors outil 0 s' in stat('Temps humain').inner_text()), 'saisie retirée, totaux à jour')

        # Téléphone : le tableau par lot en cartes.
        m = page('fred@exemple.fr', 'consommation', viewport={'width': 390, 'height': 844}, is_mobile=True, has_touch=True)
        until(lambda: m.locator('table.lots-t tbody tr', has_text='Mesures du levier').count() == 1)
        check(m.evaluate('document.documentElement.scrollWidth <= window.innerWidth + 1'), 'téléphone : pas de défilement horizontal')
        m.locator('table.lots-t').scroll_into_view_if_needed(); m.wait_for_timeout(300)
        m.screenshot(path=str(V.out / '3-telephone.png'))
        b.close()
finally:
    if runner:
        runner.close()
    V.stop()
check(not errors, 'aucune erreur dans les pages' + ('' if not errors else ' : ' + ' | '.join(errors[:4])))
sys.exit(0 if V.ok else 1)

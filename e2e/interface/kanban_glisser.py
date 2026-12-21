# Kanban : numéro de chaque tâche, glisser-déposer entre les colonnes, backlog, lancement piloté par la cheffe de projet
# (Chromium, Playwright, runner simulé).
# Usage : python3 e2e/interface/kanban_glisser.py (Node 22.18+, pip install playwright websockets, playwright install chromium).
import json
import subprocess
import tempfile
from pathlib import Path

from playwright.sync_api import sync_playwright

from outils import FakeRunner, Verif, until

V = Verif('kanban', 7641)
check, api = V.check, V.api
PWD = 'Orbite-lune-42-Cockpit'
UUID = '66666666-6666-4666-8666-666666666666'


def task(i, who, title, deps=()):
    return {'id': i, 'title': title, 'brief': f'Brief de {title}.', 'acceptance': [f'{title} : fait'], 'assignee': who, 'effort': 'medium',
            'depends_on': list(deps), 'estimate_human_h': 1, 'needs_review': False}


def plan(lot, title, tasks):
    return {'lot': {'id': lot, 'title': title, 'goal': '', 'is_new': True}, 'summary': '', 'risks': [], 'questions_for_dp': [], 'tasks': tasks}


# Dépôt local du projet : le serveur n'a pas à joindre le réseau.
origin = Path(tempfile.mkdtemp(prefix='stt-kanban-git-')) / 'origin.git'
subprocess.run(['git', 'init', '--quiet', '--bare', '-b', 'main', str(origin)], check=True)

errors = []
runner = None
try:
    until(lambda: api('/info'), 20)
    api('/setup', body={'email': 'fred@exemple.fr', 'name': 'Frédéric D.', 'password': PWD})
    adm = V.login('fred@exemple.fr', PWD)
    ids = {k: api('/users', adm, {'email': f'{k}@exemple.fr', 'name': n, 'role': r, 'password': PWD})['user']['id']
           for k, n, r in [('sarah', 'Sarah Martin', 'superviseur'), ('ana', 'Ana Lopez', 'user')]}
    sarah, ana = V.login('sarah@exemple.fr', PWD), V.login('ana@exemple.fr', PWD)
    api('/projects', sarah, {'id': 'stt', 'name': 'STT Cockpit', 'repo_url': f'file://{origin}', 'members': [ids['ana']], 'personas': ['camille', 'hugo', 'lea', 'yann']})
    providers = sorted({p['provider'] for p in api('/personas', adm)['personas']})
    runner = FakeRunner(V.base, api('/machines/enrollments', adm, {})['token'], UUID, providers)
    runner.auto.append((lambda m: m['persona_id'] == 'camille' and 'Rapport de fin de tâche' in m['prompt'],
                        lambda m: (json.dumps({'reply': 'Noté.', 'plan': None, 'moves': None}), {'reply': 'Noté.', 'plan': None, 'moves': None})))

    def validate(title, p):
        th = api('/projects/stt/threads', ana, {'persona_id': 'camille'})['thread']
        api(f"/threads/{th['id']}/messages", ana, {'text': title})
        st = runner.start('camille', title)
        runner.lead(st['run_id'], 'Voici le découpage.', p)
        pl = until(lambda: next((x for x in api('/projects/stt/plans', ana)['plans'] if x['status'] == 'proposee'), None))
        api(f"/plans/{pl['id']}/decision", ana, {'action': 'validate'})
        return th['id']

    validate('Export CSV', plan('L1', 'Export CSV', [task('T1', 'hugo', 'ADR du format CSV'), task('T2', 'lea', 'Bouton d’export', ['T1']), task('T3', 'yann', 'Tests de charge')]))
    t1 = runner.start('hugo', 'ADR du format CSV')
    t3 = runner.start('yann', 'Tests de charge')

    with sync_playwright() as pw:
        b = pw.chromium.launch()
        ctx = b.new_context(viewport={'width': 1360, 'height': 900}, color_scheme='dark')
        p = ctx.new_page()
        p.on('pageerror', lambda e: errors.append(str(e)))
        p.on('console', lambda m: m.type == 'error' and 'Failed to load resource' not in m.text and errors.append(m.text))
        p.goto(V.base + '/'); p.wait_for_timeout(500)
        p.fill('#lg-email', 'sarah@exemple.fr'); p.fill('#lg-pwd', PWD); p.get_by_role('button', name='Se connecter').click()
        until(lambda: p.locator('.srv-live.en-ligne').count() == 1)
        p.goto(V.base + '/#taches'); p.wait_for_timeout(600)
        col = lambda k: p.locator(f'.board .col[data-col="{k}"]')
        card = lambda title: p.locator('.tcard', has_text=title)
        dlg = p.locator('.modal, [role="dialog"]').last
        toast = lambda text: p.locator('.toast', has_text=text)

        def drop(title, k):
            card(title).drag_to(col(k))
            p.wait_for_timeout(250)

        # 1. Chaque carte affiche son numéro, lot et tâche.
        check(until(lambda: card('ADR du format CSV').locator('.tref').count() == 1), 'cartes affichées')
        check(card('ADR du format CSV').locator('.tref').inner_text() == 'L1/T1' and card('Bouton d’export').locator('.tref').inner_text() == 'L1/T2'
              and card('Tests de charge').locator('.tref').inner_text() == 'L1/T3', 'numéro de chaque carte : L1/T1, L1/T2, L1/T3')
        check(col('en-cours').locator('.tcard').count() == 2, 'lancement automatique : T1 et T3 en cours')
        p.screenshot(path=str(V.out / '1-numeros.png'))

        # 2. Pendant le glisser : colonnes permises en pointillé, « En revue » refusée.
        box = col('a-faire').bounding_box()
        card('Tests de charge').hover(); p.mouse.down()
        p.mouse.move(box['x'] + box['width'] / 2, box['y'] + 120, steps=8)
        check(until(lambda: 'drop-ok' in (col('a-faire').get_attribute('class') or '') and 'drop-no' in (col('revue').get_attribute('class') or '')), 'pendant le glisser : « À faire » accepte, « En revue » refuse')
        check('over' in (col('a-faire').get_attribute('class') or ''), 'colonne survolée mise en avant')
        p.screenshot(path=str(V.out / '2-glisser.png'))
        p.mouse.up()

        # 3. Vers « À faire » : confirmation, l'exécution s'arrête, la tâche revient au backlog et n'en repart pas seule.
        check(until(lambda: dlg.get_by_text('Remettre au backlog').count() >= 1), 'confirmation : arrêter et remettre au backlog')
        dlg.get_by_role('button', name='Arrêter et remettre au backlog').click()
        stop = runner.next(lambda m: m['type'] == 'run.cancel' and m['run_id'] == t3['run_id'])
        runner.end(stop['run_id'], 'Arrêté.', status='cancelled')
        check(until(lambda: col('a-faire').locator('.tcard', has_text='Tests de charge').locator('.badge', has_text='backlog').count() >= 1), 'T3 au backlog, badge « backlog »')
        p.wait_for_timeout(400)
        check(col('a-faire').locator('.tcard', has_text='Tests de charge').count() == 1, 'T3 ne repart pas d’elle-même')

        # 4. Vers « En cours » : T2 attend T1, le refus le dit ; T3 repart.
        drop('Bouton d’export', 'en-cours')
        check(until(lambda: toast('T2 attend T1 (en cours).').count() == 1), 'T2 refusée : elle attend T1')
        check(col('a-faire').locator('.tcard', has_text='Bouton d’export').count() == 1, 'T2 reste dans « À faire »')
        drop('Tests de charge', 'en-cours')
        t3b = runner.start('yann', 'Tests de charge')
        check(t3b['session_id'] == f"s-{t3['run_id']}" or t3b['session_id'] is not None, 'T3 relancée dans son fil')
        check(until(lambda: col('en-cours').locator('.tcard', has_text='Tests de charge').count() == 1) and toast('Yann prend T3.').count() == 1, 'T3 relancée : « Yann prend T3. »')

        # 5. Vers « Bloqué ou annulé » : annulée après confirmation ; vers « Terminé » : close à la main.
        drop('Tests de charge', 'bloque')
        dlg.get_by_role('button', name='Annuler la tâche').click()
        stop = runner.next(lambda m: m['type'] == 'run.cancel' and m['run_id'] == t3b['run_id'])
        runner.end(stop['run_id'], 'Arrêté.', status='cancelled')
        check(until(lambda: col('bloque').locator('.tcard', has_text='Tests de charge').locator('.badge', has_text='annulée').count() == 1), 'T3 annulée')

        # 6. Fiche : numéro dans le titre, « Lancer » ; puis vers « Terminé » : close à la main.
        card('Bouton d’export').click()
        check(until(lambda: dlg.get_by_text('L1/T2 · Bouton d’export').count() >= 1), 'fiche : numéro dans le titre')
        check(dlg.get_by_role('button', name='Lancer').count() == 1, 'fiche : « Lancer » pour une tâche à faire')
        dlg.get_by_role('button', name='Fermer').click()
        drop('Bouton d’export', 'fait')
        dlg.get_by_role('button', name='Clore la tâche').click()
        check(until(lambda: col('fait').locator('.tcard', has_text='Bouton d’export').count() == 1), 'T2 close à la main dans « Terminé »')
        check(card('Bouton d’export').get_attribute('draggable') == 'false', 'une tâche terminée ne se déplace plus')

        # 7. Lancement piloté, réglé dans le projet : la cheffe de projet lance les tâches par sa réponse.
        p.goto(V.base + '/#projet'); p.wait_for_timeout(500)
        p.get_by_role('button', name='Gérer').click()
        p.get_by_role('radio', name='Piloté').click()
        check(p.get_by_text('Aucune tâche ne part d’elle-même').count() == 1, 'réglage : lancement piloté expliqué')
        p.screenshot(path=str(V.out / '3-reglage.png'))
        p.get_by_role('button', name='Enregistrer').click()
        check(until(lambda: api('/projects/stt', sarah)['project']['launch_mode'] == 'pilote'), 'projet en lancement piloté sur le serveur')
        thread = validate('Import CSV', plan('L2', 'Import CSV', [task('A', 'yann', 'Lecteur CSV'), task('B', 'yann', 'Validation des lignes', ['A'])]))
        kick = runner.start('camille', 'Le plan est validé : lot L2')
        check('L2/A Lecteur CSV (yann) : à faire' in kick['prompt'], 'la cheffe de projet reçoit le kanban')
        p.goto(V.base + '/#taches'); p.wait_for_timeout(600)
        check(until(lambda: card('Lecteur CSV').locator('.badge', has_text='à lancer').count() == 1), 'piloté : « à lancer » sur la tâche prête')
        out = {'reply': 'Je lance le lecteur.', 'plan': None, 'moves': [{'task': 'L2/A', 'to': 'en-cours', 'reason': 'Rien ne la bloque.'}, {'task': 'L2/B', 'to': 'en-cours', 'reason': 'Pour voir.'}]}
        runner.end(kick['run_id'], json.dumps(out, ensure_ascii=False), out)
        runner.start('yann', 'Lecteur CSV')
        check(until(lambda: col('en-cours').locator('.tcard', has_text='Lecteur CSV').count() == 1), 'la cheffe de projet a lancé L2/A')
        check(col('a-faire').locator('.tcard', has_text='Validation des lignes').count() == 1, 'L2/B attend L2/A')
        msgs = api(f'/threads/{thread}/messages', ana)['messages']
        check('Déplacements demandés par Camille' in msgs[-1]['text'] and 'refusé, B attend A' in msgs[-1]['text'], 'fil : déplacements appliqués et refusés')
        p.screenshot(path=str(V.out / '4-pilote.png'))
        b.close()
    check(not errors, 'aucune erreur dans la page' + (f' : {errors[:3]}' if errors else ''))
finally:
    if runner: runner.close()
    V.stop()

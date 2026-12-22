# Fusions autorisées par le DP (RG_33_14) : la cheffe de projet demande la fusion d'une branche relue et approuvée, Sarah
# (superviseure, donc DP) l'autorise depuis la fiche ; une tâche sans relecteur attend aussi son autorisation, qu'elle
# refuse avec une raison ; une tâche close à la main garde sa branche « non fusionnée », qui se fusionne depuis sa fiche
# après confirmation (Chromium, Playwright, runner simulé).
# Usage : python3 e2e/interface/fusion_cp.py (Node 22.18+, git, pip install playwright websockets, playwright install chromium).
import json
import subprocess
import tempfile
from pathlib import Path

from playwright.sync_api import sync_playwright

from outils import FakeRunner, Verif, until

V = Verif('fusion-cp', 7651)
check, api = V.check, V.api
PWD = 'Orbite-lune-42-Cockpit'
UUID = '88888888-8888-4888-8888-888888888888'
origin = Path(tempfile.mkdtemp(prefix='stt-fusion-git-')) / 'origin.git'
subprocess.run(['git', 'init', '--quiet', '--bare', '-b', 'main', str(origin)], check=True)


def task(i, who, title, deps=(), review=False):
    return {'id': i, 'title': title, 'brief': f'Brief de {title}.', 'acceptance': [f'{title} : fait'], 'assignee': who, 'effort': 'medium',
            'depends_on': list(deps), 'estimate_human_h': 1, 'needs_review': review}


PLAN = {'lot': {'id': 'L1', 'title': 'Export CSV', 'goal': '', 'is_new': True}, 'summary': '', 'risks': [], 'questions_for_dp': [],
        'tasks': [task('T1', 'lea', 'Bouton d’export', review=True), task('R1', 'remi', 'Relire le bouton', ['T1']),
                  task('T2', 'lea', 'Doc de l’export', ['R1'], True), task('T3', 'lea', 'Script de migration', ['R1'])]}
MOVES = {'reply': 'La revue de Rémi est bonne : je demande la fusion de T1.', 'plan': None,
         'moves': [{'task': 'L1/T1', 'to': 'fusionnee', 'reason': 'Revue approuvée par Rémi.'}]}
NONE = {'reply': 'Noté.', 'plan': None, 'moves': None}

errors = []
runner = None
try:
    until(lambda: api('/info'), 20)
    api('/setup', body={'email': 'fred@exemple.fr', 'name': 'Frédéric D.', 'password': PWD})
    adm = V.login('fred@exemple.fr', PWD)
    api('/users', adm, {'email': 'sarah@exemple.fr', 'name': 'Sarah Martin', 'role': 'superviseur', 'password': PWD})
    sarah = V.login('sarah@exemple.fr', PWD)
    api('/projects', sarah, {'id': 'stt', 'name': 'STT Cockpit', 'repo_url': f'file://{origin}', 'members': [], 'personas': ['camille', 'lea', 'remi']})
    providers = sorted({p['provider'] for p in api('/personas', adm)['personas']})
    runner = FakeRunner(V.base, api('/machines/enrollments', adm, {})['token'], UUID, providers)
    runner.auto.append((lambda m: m['persona_id'] == 'camille' and 'Rapport de fin de tâche R1' in m['prompt'], lambda m: (json.dumps(MOVES, ensure_ascii=False), MOVES)))
    runner.auto.append((lambda m: m['persona_id'] == 'camille' and 'Rapport de fin de tâche' in m['prompt'], lambda m: (json.dumps(NONE), NONE)))

    th = api('/projects/stt/threads', sarah, {'persona_id': 'camille'})['thread']
    api(f"/threads/{th['id']}/messages", sarah, {'text': 'Export CSV'})
    runner.lead(runner.start('camille', 'Export CSV')['run_id'], 'Voici le découpage.', PLAN)
    pl = until(lambda: next((x for x in api('/projects/stt/plans', sarah)['plans'] if x['status'] == 'proposee'), None))
    api(f"/plans/{pl['id']}/decision", sarah, {'action': 'validate'})
    tasks = lambda: {t['code']: t for t in api('/projects/stt/tasks', sarah)['tasks']}

    # T1 livrée sur sa branche, relue et approuvée par Rémi ; Camille demande la fusion, qui attend le DP.
    t1 = runner.start('lea', 'Bouton d’export')
    runner.report(t1['run_id'], 'T1', FakeRunner.git(t1['workspace']['branch'], ['web/export.js']))
    r1 = runner.start('remi', 'Relire le bouton')
    runner.report(r1['run_id'], 'R1', review={'verdict': 'approved', 'findings': []})
    check(until(lambda: tasks()['T1']['merge_state'] == 'a-autoriser'), 'Camille demande la fusion de T1 : elle attend le DP')
    check(any('L1/T1 → Fusion : autorisation de fusionner' in x['text'] for x in api(f"/threads/{th['id']}/messages", sarah)['messages']),
          'fil du plan : la demande de Camille, transmise au DP')
    # T2 livrée, en revue sans relecteur dans le plan ; T3 livrée sans relecteur : sa fusion attend aussi le DP.
    t2 = runner.start('lea', 'Doc de l’export')
    runner.report(t2['run_id'], 'T2', FakeRunner.git(t2['workspace']['branch'], ['docs/export.md']))
    t3 = runner.start('lea', 'Script de migration')
    runner.report(t3['run_id'], 'T3', FakeRunner.git(t3['workspace']['branch'], ['scripts/migrer.sh']))
    check(until(lambda: tasks()['T3']['merge_state'] == 'a-autoriser'), 'T3 sans relecteur : sa fusion attend le DP')
    notes = [n for n in api('/notifications', sarah)['notifications'] if n['kind'] == 'fusion.a-autoriser']
    check(len(notes) == 2 and any(n['text'].startswith('Camille demande la fusion, après la revue approuvée de Rémi') for n in notes),
          'Sarah, superviseure, est prévenue des deux demandes')
    check(not any(m['type'] == 'merge.request' for m in runner.inbox), 'aucune fusion n’est partie sans le DP')

    with sync_playwright() as pw:
        b = pw.chromium.launch()
        p = b.new_context(viewport={'width': 1360, 'height': 900}, color_scheme='dark').new_page()
        p.on('pageerror', lambda e: errors.append(str(e)))
        p.on('console', lambda m: m.type == 'error' and 'Failed to load resource' not in m.text and errors.append(m.text))
        p.goto(V.base + '/'); p.wait_for_timeout(500)
        p.fill('#lg-email', 'sarah@exemple.fr'); p.fill('#lg-pwd', PWD); p.get_by_role('button', name='Se connecter').click()
        until(lambda: p.locator('.srv-live.en-ligne').count() == 1)
        p.goto(V.base + '/#taches'); p.wait_for_timeout(600)
        col = lambda k: p.locator(f'.board .col[data-col="{k}"]')
        card = lambda title: p.locator('.tcard', has_text=title)
        modal = p.locator('[role="dialog"]').first
        top = p.locator('[role="dialog"]').last

        check(until(lambda: col('revue').locator('.tcard', has_text='Bouton d’export').locator('.badge', has_text='fusion à autoriser').count() == 1), 'T1 en revue : « fusion à autoriser »')

        # T1 : Sarah autorise depuis la fiche ; la fusion part vers le runner.
        card('Bouton d’export').click()
        check(until(lambda: modal.get_by_text('Camille demande la fusion : elle attend l’autorisation du superviseur du projet ou d’un admin, donc la tienne.').count() == 1),
              'fiche : qui demande, et qui autorise')
        p.screenshot(path=str(V.out / '1-fusion-a-autoriser.png'))
        modal.get_by_role('button', name='Autoriser la fusion').click()
        m = runner.merge_request()
        check(m['branch'] == t1['workspace']['branch'], 'autorisée : la fusion de T1 part vers le runner')
        runner.merge_result(m['req_id'], 'merged', head='beef001')
        modal.get_by_role('button', name='Fermer').click()
        check(until(lambda: col('fait').locator('.tcard', has_text='Bouton d’export').locator('.badge', has_text='fusionnée').count() == 1), 'T1 terminée, « fusionnée »')
        t = tasks()['T1']
        check(t['merged_by_persona'] == 'camille' and any('à la demande de Camille (cheffe de projet), autorisée par Sarah Martin' in x['text'] for x in api(f"/threads/{t['thread_id']}/messages", sarah)['messages']),
              'fil de la tâche : demandée par Camille, autorisée par Sarah')

        # T3 : Sarah refuse, avec une raison ; la branche reste en revue.
        card('Script de migration').click()
        modal.get_by_role('button', name='Refuser la fusion').click()
        p.fill('#tk-refuse', 'Attends la revue de sécurité.')
        modal.get_by_role('button', name='Confirmer le refus').click()
        check(until(lambda: modal.locator('.srv-note', has_text='Raison du refus : Attends la revue de sécurité.').count() == 1), 'fiche : la raison du refus')
        check(modal.get_by_role('button', name='Fusionner', exact=True).count() == 1, 'fiche : Sarah pourra la fusionner plus tard')
        p.screenshot(path=str(V.out / '2-fusion-refusee.png'))
        modal.get_by_role('button', name='Fermer').click()
        check(until(lambda: col('revue').locator('.tcard', has_text='Script de migration').locator('.badge', has_text='fusion refusée').count() == 1), 'T3 en revue, « fusion refusée »')
        check(not any(m['type'] == 'merge.request' for m in runner.inbox), 'refusée : rien n’est parti')

        # T2 glissée vers « Terminé » : la confirmation dit que la branche ne sera pas fusionnée.
        card('Doc de l’export').drag_to(col('fait'), target_position={'x': 60, 'y': 60})
        check(until(lambda: top.get_by_text('ne sera pas fusionnée').count() == 1), 'confirmation : la branche ne sera pas fusionnée')
        top.get_by_role('button', name='Clore sans fusionner').click()
        check(until(lambda: col('fait').locator('.tcard', has_text='Doc de l’export').locator('.badge', has_text='non fusionnée').count() == 1), 'T2 close, badge « non fusionnée »')

        # Fiche : « Fusionner », confirmé d'abord ; la fusion passe par le runner, puis la carte dit « fusionnée ».
        card('Doc de l’export').click()
        check(until(lambda: modal.locator('.badge', has_text='non fusionnée').count() >= 1), 'fiche : « non fusionnée »')
        modal.get_by_role('button', name='Fusionner', exact=True).click()
        check(until(lambda: top.get_by_text(f"La branche {t2['workspace']['branch']} (1 commit) sera fusionnée dans main").count() == 1), 'Fusionner : confirmation, avec la branche et sa cible')
        p.screenshot(path=str(V.out / '3-confirmer-fusion.png'))
        top.get_by_role('button', name='Fusionner', exact=True).click()
        m2 = runner.merge_request()
        check(m2['branch'] == t2['workspace']['branch'], 'confirmée : la fusion de T2 part vers le runner')
        runner.merge_result(m2['req_id'], 'merged', head='beef002')
        modal.get_by_role('button', name='Fermer').click()
        check(until(lambda: card('Doc de l’export').locator('.badge', has_text='non fusionnée').count() == 0
                    and card('Doc de l’export').locator('.badge', has_text='fusionnée').count() == 1), 'T2 fusionnée depuis sa fiche')
        p.screenshot(path=str(V.out / '4-fusionnees.png'))
        b.close()
    check(not errors, 'aucune erreur dans la page' + (f' : {errors[:3]}' if errors else ''))
finally:
    if runner: runner.close()
    V.stop()

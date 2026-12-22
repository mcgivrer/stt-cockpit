# Lot W, étape 3 : kanban et fiches des tâches branchés sur un vrai serveur, avec un runner simulé et un vrai dépôt git
# (Chromium, Playwright). Lot validé, tâches qui s'enchaînent, diff d'une branche, reprise demandée, revue validée par
# une membre puis fusion par le superviseur (avec un conflit résolu), échec relancé avec une autre persona, annulation,
# fil d'exécution d'une tâche.
# Usage : python3 e2e/interface/w3_taches.py (Node 22.18+, git, pip install playwright websockets, playwright install chromium).
import json
import subprocess
import sys
import tempfile
from pathlib import Path

from playwright.sync_api import sync_playwright

from outils import FakeRunner, Verif, until

V = Verif('w3', 7535)
check, api = V.check, V.api
PWD = 'Orbite-lune-42-Cockpit'
UUID = '55555555-5555-4555-8555-555555555555'

# Dépôt du projet : un dépôt nu, et un clone pour y pousser les branches des personas.
git_dir = Path(tempfile.mkdtemp(prefix='stt-w3-git-'))
origin, work = git_dir / 'origin.git', git_dir / 'work'
def git(cwd, *args):
    subprocess.run(['git', '-c', 'user.name=Test', '-c', 'user.email=t@exemple.fr', *args], cwd=cwd, check=True, capture_output=True)
git(git_dir, 'init', '--quiet', '--bare', '-b', 'main', str(origin))
git(git_dir, 'clone', '--quiet', str(origin), str(work))
(work / 'README.md').write_text('# STT Cockpit\n')
git(work, 'checkout', '--quiet', '-b', 'main'); git(work, 'add', '-A'); git(work, 'commit', '--quiet', '-m', 'départ'); git(work, 'push', '--quiet', 'origin', 'main')
def push_branch(branch, path, text):
    git(work, 'checkout', '--quiet', '-B', branch, 'origin/main')
    (work / path).parent.mkdir(parents=True, exist_ok=True)
    (work / path).write_text(text)
    git(work, 'add', '-A'); git(work, 'commit', '--quiet', '-m', f'feat: {path}'); git(work, 'push', '--quiet', '--force', 'origin', branch)


def task(i, who, title, deps=(), review=False):
    return {'id': i, 'title': title, 'brief': f'Brief de {title}.', 'acceptance': [f'{title} : fait', 'Tests verts'], 'assignee': who, 'effort': 'medium',
            'depends_on': list(deps), 'estimate_human_h': 1.5, 'needs_review': review}


PLAN = {'lot': {'id': 'L1', 'title': 'Export CSV', 'goal': 'Un CSV par mois.', 'is_new': True}, 'summary': 'Quatre tâches.', 'risks': [], 'questions_for_dp': [],
        'tasks': [task('T1', 'hugo', 'ADR du format CSV'), task('T2', 'lea', 'Bouton d’export', ['T1'], True), task('T3', 'remi', 'Relire le bouton', ['T2']),
                  task('T4', 'hugo', 'Doc utilisateur de l’export', ['T2'])]}

errors = []
runner = None
try:
    until(lambda: api('/info'), 20)
    api('/setup', body={'email': 'fred@exemple.fr', 'name': 'Frédéric D.', 'password': PWD})
    adm = V.login('fred@exemple.fr', PWD)
    ids = {k: api('/users', adm, {'email': f'{k}@exemple.fr', 'name': n, 'role': r, 'password': PWD})['user']['id']
           for k, n, r in [('sarah', 'Sarah Martin', 'superviseur'), ('ana', 'Ana Lopez', 'user')]}
    sarah, ana = V.login('sarah@exemple.fr', PWD), V.login('ana@exemple.fr', PWD)
    api('/projects', sarah, {'id': 'stt', 'name': 'STT Cockpit', 'repo_url': f'file://{origin}', 'members': [ids['ana']], 'personas': ['camille', 'hugo', 'lea', 'remi']})
    providers = sorted({p['provider'] for p in api('/personas', adm)['personas']})
    runner = FakeRunner(V.base, api('/machines/enrollments', adm, {})['token'], UUID, providers)
    # Comptes rendus de la cheffe de projet après chaque tâche : rendus d'office.
    runner.auto.append((lambda m: m['persona_id'] == 'camille' and 'Rapport de fin de tâche' in m['prompt'],
                        lambda m: (json.dumps({'reply': 'Compte rendu noté.', 'plan': None}), {'reply': 'Compte rendu noté.', 'plan': None})))

    # Le plan est cadré et validé par l'API (l'écran Équipe est vérifié par W2).
    sid = api('/sujets', ana, {'project_id': 'stt', 'title': 'Export CSV de la consommation'})['sujet']['id']
    api(f'/sujets/{sid}/cadrage', ana, {})
    st = runner.start('camille', 'Ouvre le cadrage')
    runner.lead(st['run_id'], 'Voici le découpage.', PLAN)
    plan = until(lambda: next((p for p in api('/projects/stt/plans', ana)['plans'] if p['status'] == 'proposee'), None))
    api(f"/plans/{plan['id']}/decision", ana, {'action': 'validate'})
    t1 = runner.start('hugo', 'ADR du format CSV')

    with sync_playwright() as pw:
        b = pw.chromium.launch()
        def page(email):
            ctx = b.new_context(viewport={'width': 1360, 'height': 900}, color_scheme='dark')
            p = ctx.new_page()
            p.on('pageerror', lambda e: errors.append(f'{email}: {e}'))
            p.on('console', lambda m: m.type == 'error' and errors.append(f'{email}: {m.text}'))
            p.goto(V.base + '/'); p.wait_for_timeout(500)
            p.fill('#lg-email', email); p.fill('#lg-pwd', PWD); p.get_by_role('button', name='Se connecter').click()
            until(lambda: p.locator('.srv-live.en-ligne').count() == 1)
            p.goto(V.base + '/#taches'); p.wait_for_timeout(600)
            return p
        p = page('ana@exemple.fr')
        col = lambda name: p.locator('.board .col', has=p.locator('header', has_text=name))
        card = lambda title: p.locator('.tcard', has_text=title)
        modal = p.get_by_role('dialog')

        # 1. Kanban : le lot du sujet, ses tâches, ce qu'elles attendent.
        check(until(lambda: p.locator('.card.lot', has_text='Sujet · Export CSV de la consommation').count() == 1), 'kanban : le lot du sujet')
        check(col('En cours').locator('.tcard', has_text='ADR du format CSV').count() == 1, 'T1 en cours, chez Hugo')
        check(card('Bouton d’export').locator('.badge', has_text='attend T1').count() == 1, 'T2 attend T1')
        check(p.locator('.side .nav a[href="#taches"] .count').inner_text() == '4', 'barre latérale : 4 tâches ouvertes')
        p.screenshot(path=str(V.out / '1-kanban.png'))

        # 2. T1 livrée avec un commit, sans relecteur : sa fusion attend l'autorisation du DP (RG_33_14). Sarah, superviseure,
        #    l'autorise ; la branche est fusionnée et la suite démarre, en direct.
        push_branch(t1['workspace']['branch'], 'docs/adr/0003-format-csv.md', '# ADR 0003\n\nUn fichier par mois.\n')
        runner.report(t1['run_id'], 'T1', FakeRunner.git(t1['workspace']['branch'], ['docs/adr/0003-format-csv.md']))
        check(until(lambda: col('En revue').locator('.tcard', has_text='ADR du format CSV').locator('.badge', has_text='fusion à autoriser').count() == 1), 'T1 livrée : sa fusion attend le DP')
        tk1 = next(t for t in api('/projects/stt/tasks', sarah)['tasks'] if t['code'] == 'T1')
        api(f"/tasks/{tk1['id']}/merge", sarah, {})
        m = runner.merge_request(); runner.merge_result(m['req_id'], 'merged', head='beef001')
        check(until(lambda: col('Terminé').locator('.tcard', has_text='ADR du format CSV').locator('.badge', has_text='fusionnée').count() == 1), 'T1 terminée, branche fusionnée (en direct)')
        t2 = runner.start('lea', 'Bouton d’export')
        check(until(lambda: col('En cours').locator('.tcard', has_text='Bouton d’export').count() == 1), 'T2 démarre chez Léa')

        # 3. Fil d'exécution de T1 depuis sa fiche : lecture seule.
        card('ADR du format CSV').click()
        check(until(lambda: modal.get_by_text('Critères d’acceptation').count() == 1 and modal.get_by_text('Tests verts').count() == 1), 'fiche : critères d’acceptation')
        check(modal.get_by_text('T1 : livré.').count() == 1 and modal.get_by_text('cargo test').count() == 1, 'fiche : rapport de fin de tâche')
        check(modal.locator('.badge', has_text='fusionnée').count() >= 1 and modal.get_by_text('persona/hugo/').count() == 1, 'fiche : branche et fusion')
        modal.get_by_role('button', name='Ouvrir le fil').click()
        check(until(lambda: p.evaluate('location.hash') == '#equipe' and p.locator('.chat .meta', has_text='Fil d’exécution · T1').count() == 1), 'fil d’exécution de T1 ouvert dans Équipe')
        check(until(lambda: p.locator('.chat .msg', has_text='Rapport').count() >= 1 or p.locator('.chat .msg').count() >= 1), 'avec ses messages')
        check(p.locator('#composer').count() == 0 and p.locator('.composer-off').count() == 1, 'en lecture seule')
        p.get_by_role('button', name='Voir la tâche').click()
        check(until(lambda: p.evaluate('location.hash') == '#taches' and modal.filter(has_text='ADR du format CSV').count() == 1), '« Voir la tâche » rouvre la fiche')
        modal.get_by_role('button', name='Fermer').click()

        # 4. T2 livrée, relue par Rémi : diff de la branche, puis reprise demandée par Ana.
        push_branch(t2['workspace']['branch'], 'web/export.js', 'export function csv() {\n  return "mois;tokens";\n}\n')
        runner.report(t2['run_id'], 'T2', FakeRunner.git(t2['workspace']['branch'], ['web/export.js']))
        r3 = runner.start('remi', 'Relire le bouton')
        runner.report(r3['run_id'], 'T3', review={'verdict': 'approved', 'findings': []})
        check(until(lambda: col('En revue').locator('.tcard', has_text='Bouton d’export').locator('.badge', has_text='relue, à valider').count() == 1), 'T2 en revue, relue par Rémi')
        card('Bouton d’export').click()
        modal.get_by_role('button', name='Voir les changements').click()
        check(until(lambda: modal.locator('.srv-diff .badge', has_text='A web/export.js').count() == 1), 'diff : le fichier ajouté')
        check(modal.locator('.srv-diff .ln.add', has_text='return "mois;tokens";').count() == 1, 'diff : ses lignes')
        p.screenshot(path=str(V.out / '2-fiche-diff.png'))
        modal.get_by_role('button', name='Demander une reprise').click()
        p.fill('#tk-rework', 'Ajoute la colonne persona.')
        modal.get_by_role('button', name='Envoyer en reprise').click()
        again = runner.start('lea', 'Ajoute la colonne persona')
        check('Reprise demandée par Ana Lopez' in again['prompt'] and again['workspace']['branch'] == t2['workspace']['branch'], 'reprise : Léa repart sur sa branche avec les corrections')
        check(until(lambda: modal.locator('.badge', has_text='en cours').count() >= 1 and modal.get_by_text('Corrections demandées').count() == 1), 'fiche : en cours, corrections affichées')
        push_branch(t2['workspace']['branch'], 'web/export.js', 'export function csv() {\n  return "mois;persona;tokens";\n}\n')
        runner.report(again['run_id'], 'T2', FakeRunner.git(t2['workspace']['branch'], ['web/export.js'], commits=2))
        r3 = runner.start('remi', 'Relire le bouton')
        runner.report(r3['run_id'], 'T3', review={'verdict': 'approved', 'findings': []})

        # 5. Ana, membre, valide la revue ; la fusion attend Sarah, superviseure.
        check(until(lambda: modal.locator('.badge', has_text='relue, à valider').count() == 1 and modal.get_by_role('button', name='Valider la revue').count() == 1), 'relue de nouveau : Ana peut valider la revue')
        check(modal.get_by_role('button', name='Valider et fusionner').count() == 0, 'mais pas fusionner (membre)')
        modal.get_by_role('button', name='Valider la revue').click()
        check(until(lambda: p.locator('.toast', has_text='le superviseur du projet fusionnera').count() == 1), 'revue validée, fusion attendue')
        check(until(lambda: modal.locator('.badge', has_text='revue validée, fusion attendue').count() == 1), 'fiche : fusion attendue')
        modal.get_by_role('button', name='Fermer').click()

        s = page('sarah@exemple.fr')
        s.locator('.tcard', has_text='Bouton d’export').click()
        smodal = s.get_by_role('dialog')
        smodal.get_by_role('button', name='Fusionner', exact=True).click()
        conf = s.locator('[role="dialog"]').last
        check(until(lambda: conf.get_by_text('sera fusionnée dans main').count() == 1), 'Sarah : la fusion est confirmée avant de partir')
        conf.get_by_role('button', name='Fusionner', exact=True).click()
        m = runner.merge_request(); runner.merge_result(m['req_id'], 'conflict', conflicts=['web/export.js'])
        check(until(lambda: smodal.locator('.badge', has_text='conflit').count() >= 1 and smodal.locator('.srv-note', has_text='web/export.js').count() == 1), 'Sarah : conflit, et les fichiers en cause')
        res = runner.start('lea', 'Résoudre')
        check(until(lambda: s.locator('.tcard', has_text='T2-R1').count() == 1 or s.locator('.tcard', has_text='Résoudre').count() == 1), 'la tâche de résolution apparaît au kanban')
        runner.report(res['run_id'], 'T2-R1', FakeRunner.git(t2['workspace']['branch'], ['web/export.js'], commits=3))
        # La branche a changé : sa fusion attend de nouveau l'autorisation de Sarah.
        check(until(lambda: smodal.get_by_role('button', name='Autoriser la fusion').count() == 1), 'résolution faite : Sarah autorise la nouvelle fusion')
        smodal.get_by_role('button', name='Autoriser la fusion').click()
        m = runner.merge_request(); runner.merge_result(m['req_id'], 'merged', head='beef002')
        check(until(lambda: smodal.locator('.badge', has_text='terminée').count() >= 1), 'T2 fusionnée par Sarah, terminée')
        s.screenshot(path=str(V.out / '3-sarah-fusion.png'))
        s.context.close()

        # 6. T4 échoue ; Ana la relance avec Léa, l'annule en cours, puis la relance encore.
        t4 = runner.start('hugo', 'Doc utilisateur')
        runner.end(t4['run_id'], '', status='error')
        check(until(lambda: col('Bloqué ou annulé').locator('.tcard', has_text='Doc utilisateur').locator('.badge', has_text='échec').count() == 1), 'T4 en échec')
        card('Doc utilisateur').click()
        p.select_option('#tk-retry', 'lea')
        modal.get_by_role('button', name='Relancer').click()
        t4b = runner.start('lea', 'Doc utilisateur')
        check(until(lambda: col('En cours').locator('.tcard', has_text='Doc utilisateur').locator('.t2', has_text='Léa').count() == 1), 'relancée avec Léa')
        modal.get_by_role('button', name='Annuler la tâche').click()
        p.locator('.modal', has_text='passe en Annulée').get_by_role('button', name='Annuler la tâche').click()
        check(until(lambda: col('Bloqué ou annulé').locator('.tcard', has_text='Doc utilisateur').locator('.badge', has_text='annulée').count() == 1), 'annulée : l’exécution est arrêtée')
        modal.get_by_role('button', name='Relancer').click()
        t4c = runner.start('lea', 'Doc utilisateur')
        runner.report(t4c['run_id'], 'T4')
        check(until(lambda: col('Terminé').locator('.tcard', has_text='Doc utilisateur').count() == 1), 'relancée encore : terminée')

        # 7. Filtres et rechargement.
        modal.get_by_role('button', name='Fermer').click()
        p.select_option('.toolbar select[aria-label="Persona"]', 'lea')
        check(p.locator('.tcard').count() == 3, 'filtre Léa : ses trois tâches (T2, résolution, T4)')
        p.select_option('.toolbar select[aria-label="Persona"]', '')
        p.reload(); p.wait_for_timeout(1200)
        check(until(lambda: col('Terminé').locator('.tcard').count() == 5), 'rechargement : cinq tâches terminées, venues du serveur')
        p.screenshot(path=str(V.out / '4-kanban-fin.png'))
        b.close()
finally:
    if runner:
        runner.close()
    V.stop()
    import shutil
    shutil.rmtree(git_dir, ignore_errors=True)
check(not errors, 'aucune erreur dans les pages' + ('' if not errors else ' : ' + ' | '.join(errors[:4])))
sys.exit(0 if V.ok else 1)

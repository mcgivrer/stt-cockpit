# Lot W, étape 4 : projets branchés sur un vrai serveur (Chromium, Playwright), avec un vrai dépôt git et un runner simulé.
# Création d'un projet par une superviseure (erreurs du serveur sous les champs), vue d'ensemble, explorateur du dépôt
# (arborescence par dossier, branche d'une tâche, diff d'un fichier, commits), worktrees, gestion des membres,
# archivage et restauration, suppression par un admin, vue d'une simple membre.
# Usage : python3 e2e/interface/w4_projets.py (Node 22.18+, git, pip install playwright websockets, playwright install chromium).
import json
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

from playwright.sync_api import sync_playwright

from outils import FakeRunner, Verif, until

V = Verif('w4', 7536)
check, api = V.check, V.api
PWD = 'Orbite-lune-42-Cockpit'

git_dir = Path(tempfile.mkdtemp(prefix='stt-w4-git-'))
origin, work = git_dir / 'origin.git', git_dir / 'work'
def git(cwd, *args):
    subprocess.run(['git', '-c', 'user.name=Sarah Martin', '-c', 'user.email=sarah@exemple.fr', *args], cwd=cwd, check=True, capture_output=True)
git(git_dir, 'init', '--quiet', '--bare', '-b', 'main', str(origin))
git(git_dir, 'clone', '--quiet', str(origin), str(work))
for path, text in [('README.md', '# STT Cockpit\n'), ('docs/adr/0001-runners.md', '# ADR 0001\n\nDes runners en Rust.\n'), ('src/export.rs', 'pub fn csv() -> &\'static str {\n    "mois;tokens"\n}\n')]:
    (work / path).parent.mkdir(parents=True, exist_ok=True); (work / path).write_text(text)
git(work, 'checkout', '--quiet', '-b', 'main'); git(work, 'add', '-A'); git(work, 'commit', '--quiet', '-m', 'Amorce du dépôt'); git(work, 'push', '--quiet', 'origin', 'main')

PLAN = {'lot': {'id': 'L1', 'title': 'Export', 'goal': 'Un CSV.', 'is_new': True}, 'summary': 'Une tâche.', 'risks': [], 'questions_for_dp': [],
        'tasks': [{'id': 'T1', 'title': 'Colonne persona dans l’export', 'brief': 'Ajoute la colonne.', 'acceptance': ['Colonne présente'], 'assignee': 'lea',
                   'effort': 'medium', 'depends_on': [], 'estimate_human_h': 1, 'needs_review': False}]}

errors = []
runner = None
try:
    until(lambda: api('/info'), 20)
    api('/setup', body={'email': 'fred@exemple.fr', 'name': 'Frédéric D.', 'password': PWD})
    adm = V.login('fred@exemple.fr', PWD)
    ids = {k: api('/users', adm, {'email': f'{k}@exemple.fr', 'name': n, 'role': r, 'password': PWD})['user']['id']
           for k, n, r in [('sarah', 'Sarah Martin', 'superviseur'), ('ana', 'Ana Lopez', 'user'), ('bob', 'Bob Diallo', 'user')]}
    providers = sorted({p['provider'] for p in api('/personas', adm)['personas']})
    runner = FakeRunner(V.base, api('/machines/enrollments', adm, {})['token'], '66666666-6666-4666-8666-666666666666', providers)

    with sync_playwright() as pw:
        b = pw.chromium.launch()
        def page(email, hash_='projets'):
            ctx = b.new_context(viewport={'width': 1360, 'height': 900}, color_scheme='dark')
            p = ctx.new_page()
            p.on('pageerror', lambda e: errors.append(f'{email}: {e}'))
            p.on('console', lambda m: m.type == 'error' and errors.append(f'{email}: {m.text}'))
            p.goto(V.base + '/'); p.wait_for_timeout(500)
            p.fill('#lg-email', email); p.fill('#lg-pwd', PWD); p.get_by_role('button', name='Se connecter').click()
            until(lambda: p.locator('.srv-live.en-ligne').count() == 1)
            p.goto(V.base + '/#' + hash_); p.wait_for_timeout(600)
            return p
        s = page('sarah@exemple.fr')
        dlg = s.get_by_role('dialog')

        # 1. Création par la superviseure : contrôles de l'interface, puis erreur du serveur sous le bon champ.
        check(s.get_by_text('Aucun projet actif visible').count() == 1, 'aucun projet au départ')
        s.get_by_role('button', name='Nouveau projet').click()
        s.fill('#pf-name', 'STT Cockpit')
        check(s.input_value('#pf-id') == 'stt-cockpit', 'identifiant tiré du nom')
        pdir = dlg.locator('.pdir', has_text='runner-e2e')
        check(until(lambda: pdir.locator('.path').inner_text() == '~/.stt-cockpit/runners/runner-e2e/stt-cockpit'), 'chemin du projet sur la machine, à côté du dépôt')
        s.fill('#pf-desc', 'Le cockpit qui pilote les personas.')
        s.fill('#pf-repo', 'ftp://exemple.fr/stt.git')
        check(until(lambda: dlg.get_by_role('button', name='Ana Lopez').count() == 1 or dlg.locator('.chip', has_text='Ana').count() == 1), 'annuaire du serveur : les comptes à ajouter')
        dlg.locator('.chip', has_text='Ana').click()
        dlg.locator('.chip', has_text='Camille').click()
        dlg.get_by_role('button', name='Créer le projet').click()
        check(until(lambda: dlg.get_by_text('L’équipe doit compter une cheffe').count() == 1), 'sans cheffe de projet : refusé avant l’envoi')
        dlg.locator('.chip', has_text='Camille').click()
        dlg.get_by_role('button', name='Créer le projet').click()
        check(until(lambda: dlg.locator('.err', has_text='Dépôt invalide').count() == 1), 'dépôt refusé par le serveur, message sous le champ')
        s.fill('#pf-repo', f'file://{origin}')
        dlg.get_by_role('button', name='Créer le projet').click()
        check(until(lambda: s.locator('.toast', has_text='Projet STT Cockpit créé').count() == 1), 'projet créé sur le serveur')
        card = s.locator('article.pcard', has_text='STT Cockpit')
        check(until(lambda: card.count() == 1 and card.get_by_text('Le cockpit qui pilote les personas.').count() == 1), 'sa carte, avec sa description')
        p_srv = api('/projects/stt-cockpit', V.login('sarah@exemple.fr', PWD))['project']
        check(p_srv['supervisor_id'] == ids['sarah'] and ids['ana'] in p_srv['members'] and 'camille' in p_srv['personas'], 'superviseure, membres et équipe enregistrés')
        s.screenshot(path=str(V.out / '1-projets.png'))

        # 2. Vue d'ensemble : équipe et commits lus dans le dépôt par le serveur.
        card.get_by_role('button', name='Ouvrir').click()
        check(until(lambda: s.evaluate('location.hash') == '#projet' and s.get_by_role('heading', name='STT Cockpit').count() == 1), 'projet ouvert')
        check(until(lambda: s.locator('.commit', has_text='Amorce du dépôt').count() == 1), 'derniers commits, lus dans le dépôt')
        check(s.locator('.stat', has_text='Commits sur 7 jours').locator('b').inner_text() == '1', 'commits sur 7 jours')
        check(s.locator('table.t td', has_text='Léa').count() >= 1, 'les personas et leur périmètre')
        check(s.locator('.pdir', has_text='runner-e2e').locator('.path').inner_text() == '~/.stt-cockpit/runners/runner-e2e/stt-cockpit', 'vue d’ensemble : le dossier du projet sur la machine')

        # 3. Explorateur de main : dossiers lus à la demande, fichier affiché.
        s.get_by_role('tab', name='Explorer le dépôt').click()
        tree = s.locator('.tree')
        check(until(lambda: tree.locator('.trow', has_text='README.md').count() == 1 and tree.locator('.trow.dir', has_text='docs').count() == 1), 'arborescence de main')
        check(until(lambda: s.locator('.viewer .code', has_text='# STT Cockpit').count() == 1), 'README affiché')
        tree.locator('.trow.dir', has_text='docs').click()
        tree.locator('.trow.dir', has_text='adr').click()
        tree.locator('.trow', has_text='0001-runners.md').click()
        check(until(lambda: s.locator('.viewer .code', has_text='Des runners en Rust.').count() == 1), 'dossiers ouverts à la demande, fichier lu')

        # 4. Une tâche de Léa pousse sa branche ; sa fusion reste en attente.
        ana = V.login('ana@exemple.fr', PWD)
        sid = api('/sujets', ana, {'project_id': 'stt-cockpit', 'title': 'Colonne persona'})['sujet']['id']
        api(f'/sujets/{sid}/cadrage', ana, {})
        st = runner.start('camille', 'Ouvre le cadrage')
        runner.lead(st['run_id'], 'Découpage.', PLAN)
        plan = until(lambda: next((x for x in api('/projects/stt-cockpit/plans', ana)['plans'] if x['status'] == 'proposee'), None))
        api(f"/plans/{plan['id']}/decision", ana, {'action': 'validate'})
        t1 = runner.start('lea', 'Colonne persona')
        branch = t1['workspace']['branch']
        git(work, 'checkout', '--quiet', '-b', branch)
        (work / 'src/export.rs').write_text('pub fn csv() -> &\'static str {\n    "mois;persona;tokens"\n}\n')
        (work / 'docs/export.md').write_text('# Export\n\nUne ligne par mois et par persona.\n')
        git(work, 'add', '-A'); git(work, 'commit', '--quiet', '-m', 'feat(T1): colonne persona'); git(work, 'push', '--quiet', 'origin', branch)
        runner.report(t1['run_id'], 'T1', FakeRunner.git(branch, ['src/export.rs', 'docs/export.md']))
        # Le DP (ici un admin) autorise la fusion (RG_33_14) ; elle part, sans réponse : le worktree reste en service.
        tk = until(lambda: next((t for t in api('/projects/stt-cockpit/tasks', adm)['tasks'] if t['code'] == 'T1' and t['merge_state'] == 'a-autoriser'), None))
        api(f"/tasks/{tk['id']}/merge", adm, {})
        runner.merge_request()

        # 5. Worktrees : la tâche, sa branche, son dernier commit ; « Explorer » ouvre la branche dans l'explorateur.
        s.get_by_role('button', name='Relire').click()
        s.get_by_role('tab', name='Worktrees · 1').click()
        row = s.locator('table.t tbody tr', has_text='Léa')
        check(until(lambda: row.count() == 1 and row.get_by_text('feat(T1): colonne persona').count() == 1), 'worktree de Léa, avec le dernier commit de sa branche')
        check(row.get_by_text('~/.stt-cockpit/runners/runner-e2e/stt-cockpit/wt/').count() == 1, 'dossier du worktree sur la machine')
        check(row.locator('.badge', has_text='fusion en cours').count() == 1, 'état de la fusion')
        s.screenshot(path=str(V.out / '2-worktrees.png'))
        row.get_by_role('button', name='Explorer').click()
        check(until(lambda: s.locator('select[aria-label="Branche"]').input_value() == branch), 'explorateur sur la branche de la tâche')
        check(until(lambda: tree.locator('.trow', has_text='export.rs').locator('.fst', has_text='M').count() == 1), 'fichier modifié marqué M')
        check(until(lambda: s.locator('.viewer .ln.add', has_text='"mois;persona;tokens"').count() == 1), 'différences avec main sur le fichier')
        check(s.locator('.commit', has_text='feat(T1): colonne persona').count() == 1 and s.get_by_text('absents de main').count() == 1, 'commits de la branche absents de main')
        tree.locator('.trow.dir', has_text='docs').click() if tree.locator('.trow', has_text='export.md').count() == 0 else None
        check(until(lambda: tree.locator('.trow', has_text='export.md').locator('.fst', has_text='A').count() == 1), 'fichier ajouté marqué A')
        s.locator('.toggle[aria-label="Différences avec la branche principale"]').click()
        check(until(lambda: s.locator('.viewer .ln .n').count() > 0), 'sans les différences : le fichier entier, numéroté')
        s.screenshot(path=str(V.out / '3-explorateur.png'))

        # 6. Gérer : description et membres modifiés.
        s.get_by_role('button', name='Gérer').click()
        s.fill('#pf-desc', 'Le cockpit des personas, et ses runners.')
        dlg.locator('.chip', has_text='Bob').click()
        dlg.get_by_role('button', name='Enregistrer').click()
        check(until(lambda: s.locator('.sub', has_text='Le cockpit des personas, et ses runners.').count() == 1), 'description modifiée')
        check(ids['bob'] in api('/projects/stt-cockpit', V.login('sarah@exemple.fr', PWD))['project']['members'], 'Bob ajouté aux membres sur le serveur')

        # 7. Une simple membre : le projet sans « Gérer » ni « Nouveau projet ».
        a = page('ana@exemple.fr')
        check(until(lambda: a.locator('article.pcard', has_text='STT Cockpit').count() == 1), 'Ana voit le projet dont elle est membre')
        check(a.get_by_role('button', name='Gérer').count() == 0 and a.get_by_role('button', name='Nouveau projet').count() == 0, 'sans les gestes de gestion')
        a.context.close()

        # 8. Archiver, restaurer ; un admin supprime un projet archivé.
        s.goto(V.base + '/#projets'); s.wait_for_timeout(500)
        s.get_by_role('button', name='Actions pour STT Cockpit').click()
        s.get_by_role('menuitem', name='Archiver le projet').click() if s.get_by_role('menuitem', name='Archiver le projet').count() else s.get_by_role('button', name='Archiver le projet').click()
        s.locator('.modal', has_text='lecture seule').get_by_role('button', name='Archiver').click()
        check(until(lambda: s.locator('.toast', has_text='STT Cockpit archivé').count() == 1), 'archivé')
        s.locator('.chip', has_text='Archivés').click()
        check(until(lambda: s.locator('article.pcard', has_text='STT Cockpit').locator('.badge', has_text='archivé').count() == 1), 'dans les archivés')
        check(api('/projects/stt-cockpit', V.login('sarah@exemple.fr', PWD))['project']['status'] == 'archive', 'archivé sur le serveur')
        s.get_by_role('button', name='Actions pour STT Cockpit').click()
        s.get_by_role('button', name='Restaurer le projet').click()
        check(until(lambda: s.locator('.toast', has_text='STT Cockpit restauré').count() == 1), 'restauré')
        api('/projects/stt-cockpit', V.login('sarah@exemple.fr', PWD), {'status': 'archive'}, 'PATCH')
        f = page('fred@exemple.fr')
        f.locator('.chip', has_text='Archivés').click()
        f.get_by_role('button', name='Actions pour STT Cockpit').click()
        f.get_by_role('button', name='Supprimer définitivement').click()
        f.fill('#del-id', 'stt-cockpit')
        f.get_by_role('dialog').get_by_role('button', name='Supprimer définitivement').click()
        check(until(lambda: f.locator('.toast', has_text='supprimé définitivement').count() == 1), 'supprimé par l’admin')
        check(until(lambda: s.locator('article.pcard', has_text='STT Cockpit').count() == 0), 'disparu aussi chez la superviseure, en direct')
        check(len(api('/projects', adm)['projects']) == 0, 'plus aucun projet sur le serveur')
        b.close()
finally:
    if runner:
        runner.close()
    V.stop()
    shutil.rmtree(git_dir, ignore_errors=True)
# Le refus attendu du dépôt invalide (400) est la seule erreur de requête admise.
expected = 'sarah@exemple.fr: Failed to load resource: the server responded with a status of 400 (Bad Request)'
if expected in errors:
    errors.remove(expected)
check(not errors, 'aucune erreur dans les pages' + ('' if not errors else ' : ' + ' | '.join(errors[:4])))
sys.exit(0 if V.ok else 1)

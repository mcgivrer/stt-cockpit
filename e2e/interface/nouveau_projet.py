# Nouveau projet sans dépôt existant (RG_33_16 à RG_33_19), sur un vrai serveur (Chromium, Playwright) avec un vrai dépôt
# vide et un runner simulé qui pousse le premier commit comme le ferait le vrai. Formulaire « Nouveau dépôt vide » et pile,
# attente d'une machine, premier commit en cours puis fait (explorateur, sujet « Cadrer le projet », notification), dépôt
# qui n'était pas vide (relancer, garder tel quel), et la même création dans la démo hors serveur.
# Usage : python3 e2e/interface/nouveau_projet.py (Node 22.18+, git, pip install playwright websockets, playwright install chromium).
import subprocess
import tempfile
from pathlib import Path

from playwright.sync_api import sync_playwright

from outils import FakeRunner, Verif, until

V = Verif('nouveau-projet', 7662)
check, api = V.check, V.api
PWD = 'Orbite-lune-42-Cockpit'

tmp = Path(tempfile.mkdtemp(prefix='stt-nouveau-'))
vide = tmp / 'vide.git'
subprocess.run(['git', 'init', '--quiet', '--bare', str(vide)], check=True)


def push_first_commit(m):
    """Ce que fait le vrai runner : les fichiers reçus, un commit, la branche principale poussée."""
    work = tmp / ('init-' + m['project_id'])
    subprocess.run(['git', 'init', '--quiet', str(work)], check=True)
    g = lambda *a: subprocess.run(['git', '-c', f"user.name={m['author']['name']}", '-c', f"user.email={m['author']['email']}", *a], cwd=work, check=True, capture_output=True, text=True).stdout
    g('symbolic-ref', 'HEAD', f"refs/heads/{m['main_branch']}")
    for f in m['files']:
        (work / f['path']).parent.mkdir(parents=True, exist_ok=True)
        (work / f['path']).write_bytes(f['content'].encode())
        g('add', *(['--chmod=+x'] if f['executable'] else []), '--', f['path'])
    g('commit', '--quiet', '-m', m['message'])
    g('push', '--quiet', m['repo_url'], f"HEAD:refs/heads/{m['main_branch']}")
    return g('rev-parse', 'HEAD').strip()


errors = []
runner = None
try:
    until(lambda: api('/info'), 20)
    api('/setup', body={'email': 'fred@exemple.fr', 'name': 'Frédéric D.', 'password': PWD})
    adm = V.login('fred@exemple.fr', PWD)
    ids = {k: api('/users', adm, {'email': f'{k}@exemple.fr', 'name': n, 'role': r, 'password': PWD})['user']['id']
           for k, n, r in [('sarah', 'Sarah Martin', 'superviseur'), ('ana', 'Ana Lopez', 'user')]}
    providers = sorted({p['provider'] for p in api('/personas', adm)['personas']})
    join_token = api('/machines/enrollments', adm, {})['token']

    with sync_playwright() as pw:
        b = pw.chromium.launch()
        ctx = b.new_context(viewport={'width': 1360, 'height': 900}, color_scheme='dark')
        s = ctx.new_page()
        s.on('pageerror', lambda e: errors.append(str(e)))
        s.on('console', lambda m: m.type == 'error' and errors.append(m.text))
        s.goto(V.base + '/'); s.wait_for_timeout(500)
        s.fill('#lg-email', 'sarah@exemple.fr'); s.fill('#lg-pwd', PWD); s.get_by_role('button', name='Se connecter').click()
        until(lambda: s.locator('.srv-live.en-ligne').count() == 1)
        s.goto(V.base + '/#projets'); s.wait_for_timeout(600)
        dlg = s.get_by_role('dialog')

        # 1. Formulaire : « Dépôt existant » par défaut ; « Nouveau dépôt vide » ajoute la pile et explique le premier commit.
        s.get_by_role('button', name='Nouveau projet').click()
        check(dlg.get_by_role('radio', name='Dépôt existant').get_attribute('aria-checked') == 'true', 'formulaire : dépôt existant par défaut')
        check(s.locator('#pf-stack').count() == 0, 'dépôt existant : pas de choix de pile')
        dlg.get_by_role('radio', name='Nouveau dépôt vide').click()
        check(s.locator('#pf-stack').count() == 1 and 'Rust' in s.locator('#pf-stack').inner_text(), 'nouveau dépôt : choix de la pile')
        check('sans README ni licence' in dlg.inner_text() and 'Cadrer le projet' in dlg.inner_text(), 'nouveau dépôt : ce que fera le premier commit')
        check(dlg.get_by_text('Adresse du dépôt vide').count() == 1, 'nouveau dépôt : le champ demande l’adresse du dépôt vide')
        s.fill('#pf-name', 'Fret orbital')
        s.fill('#pf-desc', 'Suivi des cargaisons entre stations.')
        s.fill('#pf-repo', f'file://{vide}')
        s.select_option('#pf-stack', 'rust')
        until(lambda: dlg.locator('.chip', has_text='Ana').count() == 1)
        dlg.locator('.chip', has_text='Ana').click()
        # la capture montre le choix du dépôt, l'adresse et la pile
        dlg.get_by_role('radio', name='Dépôt existant').evaluate("e => (e.closest('[role=radiogroup]') || e).scrollIntoView({block: 'start'})")
        s.wait_for_timeout(200)
        s.screenshot(path=str(V.out / '1-formulaire-nouveau-depot.png'))
        dlg.get_by_role('button', name='Créer le projet').click()
        check(until(lambda: s.get_by_text('le premier commit attend une machine du parc').count() >= 1), 'création : le premier commit attend une machine (aucune en ligne)')

        # 2. Écran du projet : bandeau d'attente, explorateur sans objet, badge dans la liste des projets.
        s.goto(V.base + '/#projets'); s.wait_for_timeout(500)
        card = s.locator('.pcard', has_text='Fret orbital')
        check(until(lambda: 'dépôt à initialiser' in card.inner_text()), 'liste : badge « dépôt à initialiser »')
        card.get_by_role('button', name='Ouvrir').click(); s.wait_for_timeout(600)
        banner = s.locator('.repo-init')
        check(until(lambda: banner.count() == 1 and 'Le premier commit attend une machine' in banner.inner_text()), 'projet : bandeau « attend une machine »')
        check('Rust' in banner.inner_text() and 'les personas répondent déjà' in banner.inner_text(), 'bandeau : pile et ce qui marche déjà')
        s.get_by_role('tab', name='Vue d’ensemble').click(); s.wait_for_timeout(300)
        check(s.get_by_text('le dépôt attend son premier commit').count() == 1 and s.get_by_text('Lecture du dépôt…').count() == 0,
              'vue d’ensemble : « Derniers commits » dit qu’il n’y en a pas encore, sans lecture sans fin')
        s.get_by_role('tab', name='Explorer le dépôt').click(); s.wait_for_timeout(300)
        check(s.get_by_text('Le dépôt attend son premier commit').count() == 1, 'explorateur : rien à lire avant le premier commit')
        s.screenshot(path=str(V.out / '2-attente-machine.png'))

        # 3. Une machine arrive : premier commit en cours, puis fait ; l'explorateur montre les fichiers des gabarits.
        runner = FakeRunner(V.base, join_token, '77777777-7777-4777-8777-777777777777', providers)
        m = runner.repo_init()
        check(m['project_id'] == 'fret-orbital' and m['author']['name'] == 'Sarah Martin', 'runner : premier commit demandé, au nom de la superviseure')
        check(until(lambda: 'Premier commit en cours' in banner.inner_text() and 'runner-e2e' in banner.inner_text()), 'bandeau : premier commit en cours sur runner-e2e')
        head = push_first_commit(m)
        runner.repo_init_result(m['req_id'], 'initialized', head)
        check(until(lambda: banner.count() == 0), 'premier commit fait : le bandeau disparaît')
        tree = s.locator('.explorer')
        check(until(lambda: all(f in tree.inner_text() for f in ['AGENTS.md', 'CLAUDE.md', 'README.md', '.stt'])), 'explorateur : README, AGENTS.md, CLAUDE.md, .stt')
        check(until(lambda: 'Fret orbital' in s.locator('.explorer').inner_text()), 'explorateur : le README porte le nom du projet')
        s.screenshot(path=str(V.out / '3-depot-initialise.png'))
        s.goto(V.base + '/#accueil'); s.wait_for_timeout(800)
        check(until(lambda: s.get_by_text('Cadrer le projet').count() >= 1), 'accueil : le sujet « Cadrer le projet » attend la superviseure')
        s.locator('.bell, [aria-label^="Notifications"]').first.click(); s.wait_for_timeout(300)
        check(s.get_by_text('Dépôt de Fret orbital initialisé').count() >= 1, 'notification : dépôt initialisé')
        s.keyboard.press('Escape')

        # 4. Un dépôt qui n'est pas vide n'est pas touché ; « Garder le dépôt tel quel » le rend utilisable.
        r = api('/projects', V.login('sarah@exemple.fr', PWD), {'id': 'fret-bis', 'name': 'Fret bis', 'repo_url': f'file://{vide}', 'personas': ['camille', 'lea'], 'repo_init': {'stack': 'node'}})
        m2 = runner.repo_init()
        runner.repo_init_result(m2['req_id'], 'not_empty', None, 'le dépôt contient déjà : refs/heads/main')
        s.goto(V.base + '/#projets'); s.wait_for_timeout(500)
        s.locator('.pcard', has_text='Fret bis').get_by_role('button', name='Ouvrir').click(); s.wait_for_timeout(600)
        check(until(lambda: banner.count() == 1 and 'n’a pas pu se faire' in banner.inner_text() and 'refs/heads/main' in banner.inner_text()), 'dépôt non vide : bandeau d’échec avec la raison')
        check(banner.get_by_role('button', name='Relancer le premier commit').count() == 1 and banner.get_by_role('button', name='Garder le dépôt tel quel').count() == 1, 'échec : relancer ou garder tel quel')
        s.screenshot(path=str(V.out / '4-depot-non-vide.png'))
        banner.get_by_role('button', name='Garder le dépôt tel quel').click()
        check(until(lambda: banner.count() == 0), 'dépôt gardé tel quel : le bandeau disparaît')
        s.get_by_role('tab', name='Explorer le dépôt').click()
        check(until(lambda: 'AGENTS.md' in s.locator('.explorer').inner_text()), 'dépôt gardé : son contenu s’explore')

        # 5. Démo hors serveur : la même création fait le premier commit et le sujet de cadrage.
        d = ctx.new_page()
        d.on('pageerror', lambda e: errors.append('démo : ' + str(e)))
        d.goto(V.base + '/?demo'); d.evaluate('localStorage.clear()'); d.reload(); d.wait_for_timeout(700)
        d.get_by_role('button', name='Entrer en admin').click(); d.wait_for_timeout(500)
        d.goto(V.base + '/?demo#projets'); d.wait_for_timeout(600)
        d.get_by_role('button', name='Nouveau projet').click()
        dd = d.get_by_role('dialog')
        dd.get_by_role('radio', name='Nouveau dépôt vide').click()
        d.fill('#pf-name', 'Station démo'); d.fill('#pf-repo', 'https://git.exemple.fr/equipe/station.git'); d.select_option('#pf-stack', 'python')
        dd.get_by_role('button', name='Créer le projet').click()
        check(until(lambda: d.get_by_text('premier commit fait').count() >= 1), 'démo : premier commit fait')
        d.goto(V.base + '/?demo#accueil'); d.wait_for_timeout(700)
        check(until(lambda: d.get_by_text('Cadrer le projet').count() >= 1), 'démo : sujet « Cadrer le projet »')
        b.close()
    check(not errors, 'aucune erreur dans la console' + (' : ' + ' | '.join(errors[:3]) if errors else ''))
finally:
    if runner:
        runner.close()
    V.stop()

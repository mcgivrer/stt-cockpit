# Lot W, étape 2 : fils de l'équipe branchés sur un vrai serveur, avec un runner simulé (Chromium, Playwright).
# Cadrage d'un sujet jusqu'au plan validé, carte de choix, réunion, fil privé, exécution arrêtée, consommation du jour.
# Usage : python3 e2e/interface/w2_fils_equipe.py (Node 22.18+, pip install playwright websockets, playwright install chromium).
import sys

from playwright.sync_api import sync_playwright

from outils import FakeRunner, Verif, until

V = Verif('w2', 7534)
check, api = V.check, V.api
PWD = 'Orbite-lune-42-Cockpit'
CARD = {'kind': 'decision', 'title': 'Découpage de l’export', 'text': 'Un fichier par mois, ou un seul fichier ?',
        'actions': [{'label': 'Un fichier par mois', 'act': 'choose', 'arg': 'Un fichier par mois, par personne et par persona.', 'primary': True},
                    {'label': 'Un seul fichier', 'act': 'choose', 'arg': 'Un seul fichier pour toute la période.'}]}


def task(i, who, deps=()):
    return {'id': i, 'title': {'T1': 'Requête d’agrégation mensuelle', 'T2': 'Bouton d’export dans Consommation'}[i], 'brief': 'Brief.', 'acceptance': ['Fait'],
            'assignee': who, 'effort': 'medium', 'depends_on': list(deps), 'estimate_human_h': 1.5, 'needs_review': False}


PLAN = {'lot': {'id': 'L1', 'title': 'Export CSV de la consommation', 'goal': 'Un CSV par mois.', 'is_new': True}, 'summary': 'Deux tâches.',
        'tasks': [task('T1', 'hugo'), task('T2', 'lea', ['T1'])], 'risks': [], 'questions_for_dp': []}

errors = []
runner = None
try:
    until(lambda: api('/info'), 20)
    api('/setup', body={'email': 'fred@exemple.fr', 'name': 'Frédéric D.', 'password': PWD})
    adm = V.login('fred@exemple.fr', PWD)
    ids = {k: api('/users', adm, {'email': f'{k}@exemple.fr', 'name': n, 'role': r, 'password': PWD})['user']['id']
           for k, n, r in [('sarah', 'Sarah Martin', 'superviseur'), ('ana', 'Ana Lopez', 'user')]}
    sarah = V.login('sarah@exemple.fr', PWD)
    api('/projects', sarah, {'id': 'stt', 'name': 'STT Cockpit', 'repo_url': 'file:///tmp/stt-w2.git', 'members': [ids['ana']], 'personas': ['camille', 'hugo', 'lea', 'remi']})
    api('/sujets', sarah, {'project_id': 'stt', 'title': 'Export CSV de la consommation', 'description': 'Un fichier par mois, par personne et par persona.',
                           'priority': 'haute', 'assignee_id': ids['ana']})
    providers = sorted({p['provider'] for p in api('/personas', adm)['personas']})
    runner = FakeRunner(V.base, api('/machines/enrollments', adm, {})['token'], '44444444-4444-4444-8444-444444444444', providers)

    with sync_playwright() as pw:
        b = pw.chromium.launch()
        ctx = b.new_context(viewport={'width': 1360, 'height': 900}, color_scheme='dark')
        p = ctx.new_page()
        p.on('pageerror', lambda e: errors.append(str(e)))
        p.on('console', lambda m: m.type == 'error' and errors.append(m.text))
        p.goto(V.base + '/'); p.wait_for_timeout(600)
        p.fill('#lg-email', 'ana@exemple.fr'); p.fill('#lg-pwd', PWD); p.get_by_role('button', name='Se connecter').click()
        until(lambda: p.get_by_role('heading', name='Bonjour Ana').count() == 1)
        until(lambda: p.locator('.srv-live.en-ligne').count() == 1)
        chat = p.locator('.chat')
        last = lambda: chat.locator('.msg').last

        # 1. Cadrage : la fiche du sujet, la cheffe de projet qui écrit en direct, sa carte de choix.
        p.locator('.sj-cta', has_text='Cadrer avec Camille').first.click()
        check(until(lambda: p.evaluate('location.hash') == '#equipe' and p.locator('.sj-bar').count() == 1), 'cadrer : l’écran Équipe ouvre le fil de cadrage du sujet')
        check(until(lambda: chat.locator('.mcard', has_text='Sujet à cadrer : Export CSV de la consommation').count() == 1), 'la fiche du sujet, en carte')
        st = runner.start('camille', 'Ouvre le cadrage')
        runner.text(st['run_id'], 'Je lis le sujet et l’état du projet…')
        check(until(lambda: 'Je lis le sujet' in last().inner_text()), 'texte de la persona en direct, pendant l’exécution')
        check(chat.locator('.card-h .badge', has_text='en cours').count() == 1, 'en-tête : exécution en cours')
        check(p.locator('.team-list .pr', has_text='Camille').locator('.badge', has_text='en cours').count() == 1, 'équipe : Camille en cours')
        runner.lead(st['run_id'], 'Avant de découper, une question sur le format.\n\n```card\n' + __import__('json').dumps(CARD, ensure_ascii=False) + '\n```')
        check(until(lambda: chat.locator('.mcard', has_text='Découpage de l’export').count() == 1), 'réponse de Camille avec sa carte de choix')
        check(chat.locator('.card-h .badge', has_text='en cours').count() == 0, 'exécution finie : plus de badge')
        check(chat.locator('.msg', has_text='Avant de découper').count() == 1 and chat.locator('.msg', has_text='```card').count() == 0, 'texte rendu, bloc card retiré')
        p.screenshot(path=str(V.out / '1-cadrage-carte.png'))

        # 2. Choix par la carte : réponse enregistrée sur le serveur, message écrit au nom d'Ana, Camille propose un plan.
        chat.locator('.mcard', has_text='Découpage').get_by_role('button', name='Un fichier par mois').click()
        check(until(lambda: chat.locator('.mc-done', has_text='Ana a choisi : Un fichier par mois').count() == 1), 'carte répondue (RG_34_08)')
        check(until(lambda: chat.locator('.msg.me', has_text='Un fichier par mois, par personne').count() == 1), 'le choix est écrit dans le fil au nom d’Ana')
        st = runner.start('camille', 'Un fichier par mois')
        runner.lead(st['run_id'], 'Merci, le besoin est cadré. Voici le découpage.', PLAN)
        check(until(lambda: chat.locator('.plan', has_text='Plan · Export CSV de la consommation').count() == 1), 'plan proposé affiché dans le fil')
        check(chat.locator('.plan .task').count() == 2, 'ses deux tâches')
        check(until(lambda: p.locator('.side-panel', has_text='valider le plan « Export CSV de la consommation »').count() == 1), '« Attend ta réponse » : le plan')
        check(until(lambda: p.locator('.toast', has_text='Plan à valider').count() == 1), 'notification « Plan à valider » en direct')
        p.screenshot(path=str(V.out / '2-plan-propose.png'))

        # 3. Validation : le lot part au kanban, la première tâche s'exécute, le sujet passe en réalisation.
        chat.get_by_role('button', name='Valider et distribuer').click()
        check(until(lambda: chat.locator('.msg', has_text='Plan validé par Ana Lopez').count() == 1), 'plan validé sur le serveur')
        hugo = runner.start('hugo')
        check(hugo['workspace'] is not None, 'la tâche T1 part chez Hugo, dans un worktree')
        check(until(lambda: chat.locator('.plan .task', has_text='Requête d’agrégation').locator('.badge', has_text='en cours').count() == 1), 'T1 en cours dans le bloc du plan')
        check(until(lambda: p.locator('.sj-bar .badge', has_text='En réalisation').count() == 1), 'sujet en réalisation')
        check(p.locator('.side-panel', has_text='Rien en attente').count() == 1, '« Attend ta réponse » vidé')

        # 4. Réunion : sans mention, la cheffe de projet répond (RG_30_13) ; un message de Sarah arrive en direct.
        p.locator('.side-panel .thr', has_text='Réunion').click()
        p.fill('#composer', 'Point d’avancement ?'); p.press('#composer', 'Enter')
        check(until(lambda: chat.locator('.msg.me', has_text='Point d’avancement ?').count() == 1), 'message envoyé en réunion')
        st = runner.start('camille', 'Point d’avancement')
        runner.lead(st['run_id'], 'T1 est en cours chez Hugo ; T2 attend sa livraison.')
        check(until(lambda: last().locator('.who-line', has_text='Camille').count() == 1 and chat.locator('.msg', has_text='T1 est en cours chez Hugo').count() == 1), 'Camille répond en réunion sans être mentionnée')
        reunion = next(t for t in api('/projects/stt/threads', sarah)['threads'] if t['kind'] == 'reunion')
        api(f"/threads/{reunion['id']}/messages", sarah, {'text': '@lea tu pourras relire T1 ?'})
        check(until(lambda: chat.locator('.msg', has_text='tu pourras relire T1').locator('.who-line', has_text='Sarah').count() == 1), 'message de Sarah en direct, signé')
        st = runner.start('lea', 'relire T1')
        runner.end(st['run_id'], 'Oui, dès que T1 est livrée.')
        check(until(lambda: chat.locator('.msg', has_text='dès que T1 est livrée').locator('.who-line', has_text='Léa').count() == 1), 'réponse de Léa en réunion')
        p.screenshot(path=str(V.out / '3-reunion.png'))

        # 5. Fil privé avec Léa : effort ponctuel, exécution arrêtée depuis l'en-tête.
        p.locator('.team-list .pr', has_text='Léa').click()
        check(until(lambda: chat.locator('.card-h h3', has_text='Léa').count() == 1), 'fil privé avec Léa')
        p.fill('#composer', 'Relis le README !high'); p.press('#composer', 'Enter')
        st = runner.start('lea', 'Relis le README')
        check(st['effort'] == 'high' and '!high' not in st['prompt'], f"effort ponctuel appliqué ({st['effort']}), retiré du prompt")
        check(until(lambda: chat.locator('.card-h .badge', has_text='en cours').count() == 1), 'exécution en cours dans le fil privé')
        chat.get_by_title('Arrêter l’exécution').click()
        check(until(lambda: chat.locator('.msg', has_text='Exécution interrompue').count() == 1), 'arrêtée : le runner a interrompu, le fil le dit')
        check(chat.locator('.card-h .badge', has_text='en cours').count() == 0, 'plus d’exécution en cours')
        check(until(lambda: int(p.locator('.kpis div', has_text='Exécutions').locator('b').inner_text()) == 4), 'Ma consommation du jour : les 4 exécutions finies d’Ana, d’après le serveur')
        check(p.locator('.kpis div', has_text='Tokens').locator('b').inner_text() not in ('0', ''), 'et leurs tokens')

        # 6. Notification « Plan à valider » : ouvre le fil où il a été proposé.
        p.goto(V.base + '/#accueil'); p.wait_for_timeout(600)
        p.locator('.bell').click(); p.locator('.nf', has_text='Plan à valider').click()
        check(until(lambda: p.evaluate('location.hash') == '#equipe' and p.locator('.sj-bar').count() == 1), 'clic sur « Plan à valider » : le fil de cadrage s’ouvre')
        check(until(lambda: chat.locator('.plan', has_text='Distribution en cours').count() == 1), 'avec son plan, déjà validé')

        # 7. Rechargement : tout revient du serveur, les fils lus le restent.
        p.reload(); p.wait_for_timeout(1200)
        check(until(lambda: chat.locator('.plan', has_text='Plan · Export CSV').count() == 1), 'rechargement : fil de cadrage, plan et messages reviennent du serveur')
        check(chat.locator('.mc-done', has_text='Ana a choisi').count() == 1, 'la réponse à la carte aussi')
        check(p.locator('.side-panel .thr.unread').count() == 0, 'aucun fil marqué non lu')
        p.screenshot(path=str(V.out / '4-apres-rechargement.png'))
        b.close()
finally:
    if runner:
        runner.close()
    V.stop()
check(not errors, 'aucune erreur dans les pages' + ('' if not errors else ' : ' + ' | '.join(errors[:4])))
sys.exit(0 if V.ok else 1)

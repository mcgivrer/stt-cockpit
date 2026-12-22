# Journal d'audit (RG_28_10), branché sur un vrai serveur (Chromium, Playwright). Les actions faites par l'API et par
# l'écran s'y inscrivent ; l'admin le lit, le filtre (famille d'actions, auteur, texte), ouvre le détail avant → après,
# voit arriver une entrée en direct, charge les entrées plus anciennes et le copie en CSV. Une utilisatrice n'y a pas
# accès. Aucun secret (mot de passe, lien d'invitation, code d'enrôlement) dans la page ni dans la copie.
# Usage : python3 e2e/interface/journal_audit.py (Node 22.18+, pip install playwright, playwright install chromium).
import sys

from playwright.sync_api import sync_playwright

from outils import Verif, until

V = Verif('audit', 7601)
check, api = V.check, V.api
PWD = 'Orbite-lune-42-Cockpit'

errors = []
try:
    until(lambda: api('/info'), 20)
    api('/setup', body={'email': 'fred@exemple.fr', 'name': 'Frédéric D.', 'password': PWD})
    fred = V.login('fred@exemple.fr', PWD)
    ana_id = api('/users', fred, {'email': 'ana@exemple.fr', 'name': 'Ana Lopez', 'role': 'user', 'password': PWD})['user']['id']
    api(f'/users/{ana_id}', fred, {'role': 'superviseur'}, 'PATCH')
    api(f'/users/{ana_id}', fred, {'role': 'user'}, 'PATCH')
    inv = api('/invitations', fred, {'email': 'bob@exemple.fr', 'role': 'user'})
    enr = api('/machines/enrollments', fred, {'label': 'portable-labo'})
    api('/projects', fred, {'id': 'demo-audit', 'name': 'Démo audit', 'repo_url': 'https://exemple.fr/demo.git', 'members': [ana_id], 'personas': ['camille', 'lea']})
    ana = V.login('ana@exemple.fr', PWD)
    thread = api('/threads', ana, {'persona_id': 'lea'})['thread']
    api(f'/threads/{thread["id"]}/messages', fred)
    api('/auth/sessions/close-others', ana, {})
    # Assez d'entrées pour une deuxième page (50 par page).
    for i in range(60):
        api('/settings', fred, {'user_enroll': i % 2 == 0}, 'PATCH')
    secrets = [PWD, inv['token'], enr['token'], enr['code']]

    with sync_playwright() as pw:
        b = pw.chromium.launch()
        def ctx_page(who, **kw):
            c = b.new_context(viewport=kw.pop('viewport', {'width': 1400, 'height': 900}), color_scheme='dark', **kw)
            p = c.new_page()
            p.on('pageerror', lambda e: errors.append(f'{who}: {e}'))
            p.on('console', lambda m: m.type == 'error' and 'Failed to load resource' not in m.text and errors.append(f'{who}: {m.text}'))
            return p
        def login(p, email, pwd, hash_):
            p.goto(V.base + '/'); p.wait_for_timeout(500)
            p.fill('#lg-email', email); p.fill('#lg-pwd', pwd); p.get_by_role('button', name='Se connecter').click()
            until(lambda: p.locator('.srv-live.en-ligne').count() == 1)
            p.goto(V.base + '/#' + hash_); p.wait_for_timeout(700)

        f = ctx_page('fred', permissions=['clipboard-read', 'clipboard-write'])
        login(f, 'fred@exemple.fr', PWD, 'audit')
        rows = f.locator('table.audit-t tbody tr')
        # le menu et l'écran arrivent après la reprise de la session : on les attend, au lieu d'un délai fixe
        check(until(lambda: f.locator('nav a[href="#audit"]', has_text='Journal d’audit').count() == 1), 'menu Configuration : Journal d’audit')
        check(until(lambda: f.locator('.rgcode').inner_text() == 'RG_38'), 'code de l’écran 23 dans le coin : RG_38')
        check(until(lambda: rows.count() == 50), 'les 50 entrées les plus récentes')
        check(f.get_by_role('button', name='Entrées plus anciennes').count() == 1, 'des entrées plus anciennes à charger')
        f.get_by_role('button', name='Entrées plus anciennes').click()
        check(until(lambda: rows.count() > 50 and rows.filter(has_text='Premier admin').count() == 1), 'deuxième page, jusqu’au premier admin')
        check(f.get_by_role('button', name='Entrées plus anciennes').count() == 0, 'plus rien à charger')
        page_text = f.locator('body').inner_text()
        check(not any(s in page_text for s in secrets), 'ni mot de passe, ni lien d’invitation, ni code d’enrôlement dans la page')

        # Filtres : famille d'actions, auteur, texte.
        f.select_option('select[aria-label="Famille d’actions"]', 'compte.')
        check(until(lambda: 0 < rows.count() < 10 and rows.locator('.badge', has_text='Réglages modifiés').count() == 0), 'famille Comptes : les comptes seuls')
        changed = rows.filter(has_text='Compte modifié').first
        check(changed.get_by_text('compte.modifie').count() == 1, 'le code de l’action sous son libellé')
        diff = changed.locator('.audit-diff')
        check(until(lambda: diff.count() == 1 and diff.locator('dt').inner_text() == 'rôle'), 'un seul champ : le détail dans la ligne, « rôle »')
        check(diff.locator('del').inner_text() == 'superviseur' and diff.locator('ins').inner_text() == 'user', 'avant → après : superviseur → user')
        f.screenshot(path=str(V.out / '2-filtre-comptes.png'))
        f.select_option('select[aria-label="Famille d’actions"]', '')
        f.select_option('select[aria-label="Auteur"]', label='Ana Lopez')
        check(until(lambda: rows.count() == 1 and rows.first.get_by_text('Sessions fermées').count() == 1), 'auteur Ana : la seule action d’Ana')
        f.select_option('select[aria-label="Auteur"]', '')
        f.fill('input[aria-label="Rechercher dans le journal"]', 'portable-labo')
        check(until(lambda: rows.count() == 1 and rows.first.get_by_text('Code d’enrôlement').count() == 1), 'recherche : le code d’enrôlement de portable-labo')
        f.get_by_role('button', name='Effacer les filtres').click()
        f.select_option('select[aria-label="Famille d’actions"]', 'projet.')
        proj = rows.filter(has_text='Projet créé')
        check(until(lambda: proj.count() == 1 and proj.locator('.audit-diff').count() == 0), 'plus de deux champs : le détail se replie')
        # Neuf champs depuis le kanban piloté : le mode de lancement des tâches s'y ajoute.
        proj.get_by_role('button', name='9 champs à la création').click()
        check(until(lambda: proj.locator('.audit-diff dt').count() == 9 and proj.locator('.audit-diff', has_text='superviseur').count() == 1
                    and proj.locator('.audit-diff', has_text='lancement des tâches').count() == 1), 'création d’un projet : ses neuf champs, dont le superviseur et le lancement')
        f.screenshot(path=str(V.out / '4-projet-cree.png'))
        f.select_option('select[aria-label="Famille d’actions"]', '')
        f.fill('input[aria-label="Rechercher dans le journal"]', 'Ana Lopez')
        check(until(lambda: rows.filter(has_text='Fil privé consulté').count() == 1), 'RG_07_12 : le fil privé d’Ana lu par l’admin')
        check(rows.filter(has_text='Fil privé consulté').get_by_text('fil de Ana Lopez').count() == 1, 'avec le compte dont c’est le fil')
        f.get_by_role('button', name='Effacer les filtres').click()
        until(lambda: rows.count() == 50)

        # En direct : Ana change son nom ; l'entrée arrive en tête chez l'admin.
        a = ctx_page('ana')
        login(a, 'ana@exemple.fr', PWD, 'compte')
        a.fill('#ac-last', 'Lopez-Diaz'); a.get_by_role('button', name='Enregistrer le profil').click()
        check(until(lambda: rows.first.get_by_text('Profil modifié').count() == 1), 'en direct : le profil modifié arrive en tête')
        check('fresh' in (rows.first.get_attribute('class') or ''), 'nouvelle entrée mise en évidence')
        check(rows.first.locator('ins').inner_text() == 'Ana Lopez-Diaz', 'avec le nouveau nom')
        f.screenshot(path=str(V.out / '1-journal.png'))
        # Ana n'y a pas accès.
        a.goto(V.base + '/#audit'); a.wait_for_timeout(600)
        check(a.get_by_text('Accès réservé aux admins').count() == 1 and a.locator('nav a[href="#audit"]').count() == 0, 'une utilisatrice : ni menu, ni écran')
        # RG_11_03 : « Copier en CSV » de la consommation, inscrit.
        a.goto(V.base + '/#consommation'); a.wait_for_timeout(1200)
        a.context.grant_permissions(['clipboard-read', 'clipboard-write'])
        a.get_by_role('button', name='Copier en CSV').click()
        check(until(lambda: rows.first.get_by_text('Consommation exportée').count() == 1), 'RG_11_03 : l’export de consommation d’Ana arrive au journal')

        # Copie CSV du journal.
        f.get_by_role('button', name='Copier en CSV').first.click()
        check(until(lambda: f.locator('.toast', has_text='Copié').count() >= 1), 'journal copié en CSV')
        csv = f.evaluate('navigator.clipboard.readText()')
        head = csv.splitlines()[0] if csv else ''
        check(head == 'date;auteur;adresse;action;cible;note;avant;apres' and len(csv.splitlines()) >= 51, 'CSV : en-tête et une ligne par entrée affichée')
        check(not any(s in csv for s in secrets), 'aucun secret dans la copie')

        # Téléphone : lignes empilées, libellés des colonnes.
        m = ctx_page('fred-mobile', viewport={'width': 390, 'height': 844}, is_mobile=True, has_touch=True)
        login(m, 'fred@exemple.fr', PWD, 'audit')
        until(lambda: m.locator('table.audit-t tbody tr').count() > 0)
        check(m.evaluate('document.documentElement.scrollWidth <= window.innerWidth + 1'), 'téléphone : pas de défilement horizontal')
        m.screenshot(path=str(V.out / '3-telephone.png'))
        b.close()

    entries = api('/audit?limit=200', fred)['entries']
    actions = {e['action'] for e in entries}
    want = {'compte.premier_admin', 'compte.cree', 'compte.modifie', 'invitation.creee', 'machine.code_enrolement', 'projet.cree', 'fil.consulte', 'reglages.modifies', 'profil.modifie', 'consommation.exportee'}
    check(want <= actions, 'API : toutes les actions du parcours sont au journal' + ('' if want <= actions else f' (manque {sorted(want - actions)})'))
finally:
    V.stop()
check(not errors, 'aucune erreur dans les pages' + ('' if not errors else ' : ' + ' | '.join(errors[:4])))
sys.exit(0 if V.ok else 1)

# Lot W, étape 5 : comptes branchés sur un vrai serveur (Chromium, Playwright). Invitation par un admin et création du
# compte par le lien (RG_29_04), lien déjà servi, rôle changé et pris en compte en direct, suspension qui déconnecte,
# lien de réinitialisation (RG_29_05), Mon compte : nom, mot de passe, fermeture des autres sessions (RG_29_14).
# Usage : python3 e2e/interface/w5_comptes.py (Node 22.18+, pip install playwright, playwright install chromium).
import re
import sys

from playwright.sync_api import sync_playwright

from outils import Verif, until

V = Verif('w5', 7537)
check, api = V.check, V.api
PWD = 'Orbite-lune-42-Cockpit'
NEW = 'Comète-bleue-2027-Ana'

errors = []
try:
    until(lambda: api('/info'), 20)
    api('/setup', body={'email': 'fred@exemple.fr', 'name': 'Frédéric D.', 'password': PWD})

    with sync_playwright() as pw:
        b = pw.chromium.launch()
        def ctx_page(who):
            p = b.new_context(viewport={'width': 1360, 'height': 900}, color_scheme='dark').new_page()
            p.on('pageerror', lambda e: errors.append(f'{who}: {e}'))
            # Les refus attendus du serveur (lien déjà servi, mauvais mot de passe, session fermée) sont des réponses, pas des erreurs.
            p.on('console', lambda m: m.type == 'error' and 'Failed to load resource' not in m.text and errors.append(f'{who}: {m.text}'))
            return p
        def login(p, email, pwd, hash_='accueil'):
            p.goto(V.base + '/'); p.wait_for_timeout(500)
            p.fill('#lg-email', email); p.fill('#lg-pwd', pwd); p.get_by_role('button', name='Se connecter').click()
            until(lambda: p.locator('.srv-live.en-ligne').count() == 1)
            if hash_ != 'accueil':
                p.goto(V.base + '/#' + hash_); p.wait_for_timeout(600)
        f = ctx_page('fred')
        login(f, 'fred@exemple.fr', PWD, 'acces')
        rows = f.locator('table.t tbody tr')
        check(until(lambda: rows.filter(has_text='Frédéric D.').count() == 1), 'Utilisateurs et accès : les comptes du serveur')
        me_row = rows.filter(has_text='(toi)')
        check(me_row.locator('select').is_disabled() and me_row.get_by_role('button', name='Suspendre').count() == 0, 'pas de geste sur son propre compte')

        # 1. Invitation, relance.
        f.fill('input[aria-label="Adresse e-mail"]', 'pas-une-adresse'); f.get_by_role('button', name='Inviter').click()
        check(until(lambda: f.get_by_text('Adresse e-mail invalide.').count() == 1), 'adresse invalide refusée')
        f.fill('input[aria-label="Adresse e-mail"]', 'ana@exemple.fr'); f.select_option('form select[aria-label="Rôle"]', 'superviseur')
        f.get_by_role('button', name='Inviter').click()
        dlg = f.get_by_role('dialog')
        check(until(lambda: dlg.filter(has_text='Invitation créée').count() == 1), 'invitation créée')
        first = dlg.locator('.codebox').inner_text().strip()
        dlg.get_by_role('button', name='Fermer').click()
        check(until(lambda: rows.filter(has_text='ana@exemple.fr').locator('.badge', has_text='Invité').count() == 1), 'ligne de l’invitation, en attente')
        rows.filter(has_text='ana@exemple.fr').get_by_role('button', name='Relancer').click()
        check(until(lambda: dlg.locator('.codebox').count() == 1), 'relance : nouveau lien')
        link = dlg.locator('.codebox').inner_text().strip()
        dlg.get_by_role('button', name='Fermer').click()
        check(link != first and re.search(r'#invitation/stti_', link), 'lien d’invitation à usage unique')
        old_token = first.split('/')[-1]
        try:
            api(f'/links/{old_token}'); check(False, 'l’ancien lien ne sert plus')
        except Exception as e:
            check('404' in str(e), 'l’ancien lien ne sert plus')

        # 2. Ana crée son compte par le lien.
        a = ctx_page('ana')
        a.goto(link); a.wait_for_timeout(800)
        check(until(lambda: a.get_by_role('heading', name='Créer ton compte').count() == 1 and a.get_by_text('ana@exemple.fr').count() >= 1), 'page d’arrivée : pour qui, quel rôle')
        check('stti_' not in a.url, 'le jeton est retiré de l’adresse')
        a.fill('#lk-name', 'Ana Lopez'); a.fill('#lk-pwd', 'court'); a.fill('#lk-pwd2', 'court')
        a.get_by_role('button', name='Créer mon compte').click()
        check(until(lambda: a.get_by_text('12 caractères au moins').count() == 1), 'mot de passe trop court refusé')
        a.fill('#lk-pwd', PWD); a.fill('#lk-pwd2', PWD)
        a.get_by_role('button', name='Créer mon compte').click()
        check(until(lambda: a.get_by_role('heading', name='Bonjour Ana').count() == 1), 'compte créé, Ana connectée')
        check(until(lambda: a.locator('.userchip', has_text='Superviseur').count() == 1), 'avec le rôle de l’invitation')
        x = ctx_page('autre')
        x.goto(link); x.wait_for_timeout(800)
        check(until(lambda: x.get_by_text('Lien inutilisable').count() == 1 and x.get_by_text('déjà servi').count() == 1), 'le lien ne sert qu’une fois')
        x.context.close()

        # 3. L'admin voit le compte, change son rôle : pris en compte en direct chez Ana.
        f.reload(); f.wait_for_timeout(900)
        ana_row = rows.filter(has_text='Ana Lopez')
        check(until(lambda: ana_row.count() == 1 and ana_row.get_by_text('à l’instant').count() == 1), 'Ana dans la liste, dernière connexion à l’instant')
        check(rows.filter(has_text='ana@exemple.fr').locator('.badge', has_text='Invité').count() == 0, 'plus d’invitation en attente')
        ana_row.locator('select').select_option('user')
        check(until(lambda: f.locator('.toast', has_text='Ana Lopez est maintenant utilisateur').count() == 1), 'rôle changé')
        check(until(lambda: a.locator('.userchip', has_text='Utilisateur').count() == 1, 15), 'chez Ana, le nouveau rôle arrive en direct (reconnexion)')

        # 4. Suspension : Ana est déconnectée ; réactivation.
        ana_row.get_by_role('button', name='Suspendre').click()
        f.locator('.modal', has_text='Ses sessions sont fermées').get_by_role('button', name='Suspendre').click()
        check(until(lambda: ana_row.locator('.badge', has_text='Suspendu').count() == 1), 'suspendue')
        check(until(lambda: a.get_by_role('button', name='Se connecter').count() == 1), 'Ana renvoyée à la connexion, sur-le-champ')
        a.fill('#lg-email', 'ana@exemple.fr'); a.fill('#lg-pwd', PWD); a.get_by_role('button', name='Se connecter').click()
        check(until(lambda: a.get_by_text('Identifiant ou mot de passe incorrect').count() == 1), 'connexion refusée pendant la suspension')
        ana_row.get_by_role('button', name='Réactiver').click()
        check(until(lambda: ana_row.locator('.badge', has_text='Actif').count() == 1), 'réactivée')

        # 5. Lien de réinitialisation généré par l'admin.
        ana_row.get_by_role('button', name='Plus d’actions pour Ana Lopez').click()
        f.get_by_role('menuitem', name='Lien de réinitialisation du mot de passe').click()
        check(until(lambda: dlg.filter(has_text='Lien de réinitialisation').count() == 1), 'lien de réinitialisation')
        reset = dlg.locator('.codebox').inner_text().strip()
        dlg.get_by_role('button', name='Fermer').click()
        a.goto(reset); a.wait_for_timeout(800)
        check(until(lambda: a.get_by_role('heading', name='Nouveau mot de passe').count() == 1), 'page de réinitialisation')
        a.fill('#lk-pwd', NEW); a.fill('#lk-pwd2', NEW); a.get_by_role('button', name='Changer le mot de passe').click()
        check(until(lambda: a.input_value('#lg-email') == 'ana@exemple.fr' if a.locator('#lg-email').count() else False), 'retour à la connexion, e-mail rempli')
        a.fill('#lg-pwd', NEW); a.get_by_role('button', name='Se connecter').click()
        check(until(lambda: a.get_by_role('heading', name='Bonjour Ana').count() == 1), 'connexion avec le nouveau mot de passe')

        # 6. Mon compte : nom, mot de passe, autres sessions fermées.
        other = ctx_page('ana-2')
        login(other, 'ana@exemple.fr', NEW)
        a.goto(V.base + '/#compte'); a.wait_for_timeout(800)
        check(a.locator('#ac-user').count() == 0 and a.locator('#ac-mail').get_attribute('readonly') is not None, 'Mon compte : e-mail en lecture seule, pas de nom d’utilisateur')
        a.fill('#ac-last', 'Lopez-Diaz'); a.get_by_role('button', name='Enregistrer le profil').click()
        check(until(lambda: a.locator('.toast', has_text='Profil enregistré').count() == 1), 'nom enregistré')
        check(any(u['name'] == 'Ana Lopez-Diaz' for u in api('/users', V.login('fred@exemple.fr', PWD))['users']), 'sur le serveur')
        a.get_by_role('button', name='Changer de mot de passe').click()
        a.fill('#pw-cur', 'pas-le-bon-mot'); a.fill('#pw-n1', PWD + '-2'); a.fill('#pw-n2', PWD + '-2')
        a.get_by_role('button', name='Changer le mot de passe').click()
        check(until(lambda: a.get_by_text('Mot de passe actuel incorrect.').count() == 1), 'mot de passe actuel vérifié par le serveur')
        a.fill('#pw-cur', NEW); a.get_by_role('button', name='Changer le mot de passe').click()
        check(until(lambda: a.locator('.toast', has_text='1 autre session fermée').count() == 1), 'changé, l’autre session fermée')
        check(until(lambda: other.get_by_role('button', name='Se connecter').count() == 1), 'l’autre navigateur est déconnecté')
        login(other, 'ana@exemple.fr', PWD + '-2')
        a.get_by_role('button', name='Fermer mes autres sessions').click()
        check(until(lambda: a.locator('.toast', has_text='1 autre session fermée').count() >= 1 and other.get_by_role('button', name='Se connecter').count() == 1), 'fermer mes autres sessions')
        check(a.get_by_text('d’après le serveur').count() == 1, 'activité lue sur le serveur, sans historique simulé')
        a.screenshot(path=str(V.out / '3-mon-compte.png'))

        # 7. Invitation révoquée ; lien ouvert par un admin déjà connecté.
        f.fill('input[aria-label="Adresse e-mail"]', 'bob@exemple.fr'); f.get_by_role('button', name='Inviter').click()
        bob_link = dlg.locator('.codebox').inner_text().strip()
        dlg.get_by_role('button', name='Fermer').click()
        f.screenshot(path=str(V.out / '1-acces.png'))
        f.goto(bob_link); f.wait_for_timeout(800)
        check(until(lambda: f.get_by_role('heading', name='Créer ton compte').count() == 1 and f.get_by_text('Connecté en tant que Frédéric D.').count() == 1), 'admin connecté : le lien s’ouvre sans le déconnecter')
        f.get_by_role('button', name='Revenir au cockpit').click()
        f.goto(V.base + '/#acces'); f.wait_for_timeout(800)
        rows.filter(has_text='bob@exemple.fr').get_by_role('button', name='Révoquer').click()
        f.locator('.modal', has_text='Le lien ne sert plus').get_by_role('button', name='Révoquer').click()
        check(until(lambda: rows.filter(has_text='bob@exemple.fr').count() == 0), 'invitation révoquée')
        f.screenshot(path=str(V.out / '2-acces-fin.png'))
        b.close()
finally:
    V.stop()
check(not errors, 'aucune erreur dans les pages' + ('' if not errors else ' : ' + ' | '.join(errors[:4])))
sys.exit(0 if V.ok else 1)

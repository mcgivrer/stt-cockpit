# Second facteur TOTP des comptes (RG_29_15), branché sur un vrai serveur (Chromium, Playwright). Mise en place depuis
# Mon compte (QR code, clé, code de contrôle, dix codes de secours), connexion en deux temps avec le code de
# l'application puis avec un code de secours, réglage qui l'exige des admins (un admin sans second facteur perd les
# écrans de configuration et les retrouve en l'activant), retrait par un admin pour un appareil perdu.
# Usage : python3 e2e/interface/second_facteur.py (Node 22.18+, pip install playwright, playwright install chromium).
import base64
import hashlib
import hmac
import struct
import sys
import time

from playwright.sync_api import sync_playwright

from outils import Verif, until

V = Verif('2fa', 7621)
check, api = V.check, V.api
PWD = 'Orbite-lune-42-Cockpit'


def totp(secret, shift=0):
    """Le code de l'application, comme Aegis ou Google Authenticator (RFC 6238, SHA-1, 6 chiffres, 30 s)."""
    key = base64.b32decode(secret + '=' * (-len(secret) % 8))
    h = hmac.new(key, struct.pack('>Q', int(time.time() // 30) + shift), hashlib.sha1).digest()
    o = h[-1] & 15
    return f'{(struct.unpack(">I", h[o:o + 4])[0] & 0x7fffffff) % 1_000_000:06d}'


errors = []
try:
    until(lambda: api('/info'), 20)
    api('/setup', body={'email': 'fred@exemple.fr', 'name': 'Frédéric D.', 'password': PWD})
    adm = V.login('fred@exemple.fr', PWD)
    api('/users', adm, {'email': 'bob@exemple.fr', 'name': 'Bob Martin', 'role': 'admin', 'password': PWD})

    with sync_playwright() as pw:
        b = pw.chromium.launch()
        def ctx_page(who, **kw):
            c = b.new_context(viewport=kw.pop('viewport', {'width': 1360, 'height': 900}), color_scheme='dark', **kw)
            p = c.new_page()
            p.on('pageerror', lambda e: errors.append(f'{who}: {e}'))
            # Les refus attendus (mauvais code, écran d'admin fermé) sont des réponses du serveur, pas des erreurs.
            p.on('console', lambda m: m.type == 'error' and 'Failed to load resource' not in m.text and errors.append(f'{who}: {m.text}'))
            return p
        def password_step(p, email):
            p.goto(V.base + '/'); p.wait_for_timeout(500)
            p.fill('#lg-email', email); p.fill('#lg-pwd', PWD); p.get_by_role('button', name='Se connecter').click()
        def logout(p):
            p.locator('.userchip').click(); p.get_by_role('menuitem', name='Se déconnecter').click()
            until(lambda: p.get_by_role('button', name='Se connecter').count() == 1)

        # 1. Mise en place depuis Mon compte.
        f = ctx_page('fred', permissions=['clipboard-read', 'clipboard-write'])
        password_step(f, 'fred@exemple.fr')
        until(lambda: f.locator('.srv-live.en-ligne').count() == 1)
        f.goto(V.base + '/#compte'); f.wait_for_timeout(700)
        card = f.locator('.mfa-card')
        check(card.locator('.badge', has_text='inactif').count() == 1, 'Mon compte : second facteur inactif')
        card.get_by_role('button', name='Activer le second facteur').click()
        dlg = f.get_by_role('dialog')
        check(until(lambda: dlg.locator('.mfa-qr svg').count() == 1), 'QR code dessiné (qrcode-generator, livré avec l’interface)')
        secret = dlg.locator('.mfa-secret').inner_text().replace(' ', '')
        check(len(secret) == 32, 'clé de 32 caractères en base32, par groupes de quatre')
        f.screenshot(path=str(V.out / '1-mise-en-place.png'))
        dlg.locator('#mfa-code').fill('000000'); dlg.get_by_role('button', name='Activer').click()
        check(until(lambda: dlg.get_by_text('Code incorrect').count() == 1), 'mauvais code refusé')
        dlg.locator('#mfa-code').fill(totp(secret)); dlg.get_by_role('button', name='Activer').click()
        codes = f.locator('.mfa-codes li')
        check(until(lambda: codes.count() == 10), 'dix codes de secours, montrés une fois')
        recovery = [c.inner_text() for c in codes.all()]
        f.screenshot(path=str(V.out / '2-codes-de-secours.png'))
        f.get_by_role('dialog', name='Tes codes de secours').get_by_role('button', name='Copier', exact=True).click()
        check(until(lambda: recovery[0] in f.evaluate('navigator.clipboard.readText()')), 'codes copiés')
        f.get_by_role('button', name='J’ai mis mes codes de côté').click()
        check(until(lambda: card.locator('.badge', has_text='actif').count() == 1 and '10 codes de secours restants' in card.inner_text()), 'second facteur actif, 10 codes')

        # 2. Connexion en deux temps : le code de l'application, puis un code de secours.
        logout(f)
        password_step(f, 'fred@exemple.fr')
        check(until(lambda: f.get_by_role('heading', name='Second facteur').count() == 1), 'mot de passe bon : le code est demandé')
        f.locator('#lg-code').fill('123456'); f.get_by_role('button', name='Valider').click()
        check(until(lambda: f.get_by_text('Code incorrect.').count() == 1), 'mauvais code refusé')
        f.screenshot(path=str(V.out / '3-connexion-code.png'))
        f.locator('#lg-code').fill(totp(secret, 1)); f.get_by_role('button', name='Valider').click()
        check(until(lambda: f.locator('.srv-live.en-ligne').count() == 1), 'connecté avec le code de l’application')
        logout(f)
        password_step(f, 'fred@exemple.fr')
        f.get_by_role('button', name='Utiliser un code de secours').click()
        f.locator('#lg-code').fill(recovery[0]); f.get_by_role('button', name='Valider').click()
        check(until(lambda: f.locator('.toast', has_text='il t’en reste 9').count() == 1), 'connecté avec un code de secours ; il en reste 9')

        # 3. Exigé des admins : Bob, sans second facteur, perd les écrans de configuration.
        f.goto(V.base + '/#acces'); f.wait_for_timeout(800)
        f.get_by_role('button', name='Second facteur obligatoire pour les admins').click()
        check(until(lambda: f.locator('.toast', has_text='désormais obligatoire').count() == 1), 'réglage activé par Fred, qui a le sien')
        rows = f.locator('table.t tbody tr')
        check(until(lambda: rows.filter(has_text='Frédéric D.').locator('.badge', has_text='2FA').count() == 1 and rows.filter(has_text='Bob Martin').locator('.badge', has_text='sans 2FA').count() == 1), 'comptes : 2FA de Fred, Bob sans')
        bob = ctx_page('bob')
        password_step(bob, 'bob@exemple.fr')
        until(lambda: bob.locator('.srv-live.en-ligne').count() == 1)
        check(until(lambda: bob.locator('.mfa-banner').count() == 1), 'Bob : bandeau « Second facteur obligatoire pour les admins »')
        bob.screenshot(path=str(V.out / '4-obligatoire.png'))
        bob.get_by_role('link', name='L’activer dans Mon compte').click()
        bob.wait_for_timeout(600)
        bob.locator('.mfa-card').get_by_role('button', name='Activer le second facteur').click()
        bdlg = bob.get_by_role('dialog')
        until(lambda: bdlg.locator('.mfa-secret').count() == 1)
        bsecret = bdlg.locator('.mfa-secret').inner_text().replace(' ', '')
        bdlg.locator('#mfa-code').fill(totp(bsecret)); bdlg.get_by_role('button', name='Activer').click()
        until(lambda: bob.locator('.mfa-codes li').count() == 10)
        bob.get_by_role('button', name='J’ai mis mes codes de côté').click()
        bob.goto(V.base + '/#acces'); bob.wait_for_timeout(800)
        check(until(lambda: bob.locator('.mfa-banner').count() == 0 and bob.locator('table.t tbody tr', has_text='Frédéric D.').count() == 1), 'Bob l’active : les écrans de configuration lui reviennent')
        check(bob.locator('.mfa-card').count() == 0 and bob.get_by_role('button', name='Second facteur obligatoire pour les admins').get_attribute('aria-pressed') == 'true', 'réglage visible et actif')

        # 4. Appareil perdu : Fred retire le second facteur de Bob ; le réglage étant actif, Bob devra le remettre.
        f.reload(); f.wait_for_timeout(1000)
        f.goto(V.base + '/#acces'); f.wait_for_timeout(800)
        check(until(lambda: rows.filter(has_text='Bob Martin').locator('.badge', has_text='2FA').count() == 1), 'Bob : 2FA')
        rows.filter(has_text='Bob Martin').get_by_role('button', name='Plus d’actions pour Bob Martin').click()
        f.get_by_role('menuitem', name='Retirer son second facteur').click()
        f.locator('.modal', has_text='appareil perdu').get_by_role('button', name='Retirer le second facteur').click()
        check(until(lambda: f.locator('.toast', has_text='Second facteur de Bob Martin retiré').count() == 1 and rows.filter(has_text='Bob Martin').locator('.badge', has_text='sans 2FA').count() == 1), 'second facteur de Bob retiré')

        # Téléphone : l'étape du code.
        ctx = b.new_context(viewport={'width': 390, 'height': 844}, is_mobile=True, has_touch=True, color_scheme='dark')
        p = ctx.new_page()
        p.on('pageerror', lambda e: errors.append(f'mobile: {e}'))
        password_step(p, 'fred@exemple.fr')
        check(until(lambda: p.locator('#lg-code').count() == 1), 'téléphone : l’étape du code')
        p.locator('#lg-code').scroll_into_view_if_needed(); p.wait_for_timeout(300)
        p.screenshot(path=str(V.out / '5-telephone.png'))
        b.close()

    # Journal d'audit : activations, code de secours, réglage, retrait.
    t = api('/auth/login', body={'email': 'fred@exemple.fr', 'password': PWD})['mfa_token']
    tok = api('/auth/login/2fa', body={'mfa_token': t, 'code': recovery[2]})['token']
    actions = [e['action'] for e in api('/audit?limit=200', tok)['entries']]
    check(actions.count('compte.2fa_active') == 2 and 'compte.2fa_secours' in actions and 'compte.2fa_reinit' in actions and 'reglages.modifies' in actions,
          'journal d’audit : deux activations, un code de secours, le réglage, le retrait')
finally:
    V.stop()
check(not errors, 'aucune erreur dans les pages' + ('' if not errors else ' : ' + ' | '.join(errors[:4])))
sys.exit(0 if V.ok else 1)

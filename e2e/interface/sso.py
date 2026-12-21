# SSO Google (RG_29_06 à RG_29_09, écrans 01 et 16), branché sur un vrai serveur et un fournisseur OpenID Connect simulé
# (Chromium, Playwright). L'admin saisit identifiant et secret, teste la connexion (aller-retour complet chez le
# fournisseur), l'active, restreint au domaine ; une invitée se connecte avec Google et son compte est créé ; une adresse
# sans invitation est refusée avec la raison ; le mot de passe coupé pour les utilisateurs reste aux admins, replié.
# Usage : python3 e2e/interface/sso.py (Node 22.18+, pip install playwright, playwright install chromium).
import base64
import hashlib
import json
import re
import secrets
import sys
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlencode, urlparse

from playwright.sync_api import sync_playwright

from outils import Verif, until

IDP_PORT = 7632
NEXT = {'email': 'fred@exemple.fr', 'name': 'Frédéric D.', 'hd': 'exemple.fr'}
CODES = {}


class Idp(BaseHTTPRequestHandler):
    """Fournisseur OpenID Connect simulé : consentement immédiat pour l'identité NEXT, PKCE vérifié à l'échange."""

    def log_message(self, *a):
        pass

    def do_GET(self):
        u = urlparse(self.path)
        q = {k: v[0] for k, v in parse_qs(u.query).items()}
        if u.path != '/google/auth':
            self.send_response(404); self.end_headers(); return
        code = secrets.token_urlsafe(16)
        CODES[code] = {'challenge': q['code_challenge'], 'nonce': q['nonce'], 'client_id': q['client_id'], 'identity': dict(NEXT)}
        self.send_response(302)
        self.send_header('location', q['redirect_uri'] + '?' + urlencode({'code': code, 'state': q['state']}))
        self.end_headers()

    def do_POST(self):
        form = {k: v[0] for k, v in parse_qs(self.rfile.read(int(self.headers['content-length'])).decode()).items()}
        c = CODES.pop(form.get('code'), None)
        ok = c and form.get('client_secret') == 'secret-g' and base64.urlsafe_b64encode(hashlib.sha256(form['code_verifier'].encode()).digest()).rstrip(b'=').decode() == c['challenge']
        if not ok:
            body = json.dumps({'error': 'invalid_grant'}).encode()
            self.send_response(400)
        else:
            i = c['identity']
            claims = {'iss': 'https://accounts.google.com', 'aud': c['client_id'], 'exp': 9_999_999_999, 'nonce': c['nonce'], 'sub': 'g-' + i['email'], 'email': i['email'],
                      'email_verified': True, 'name': i['name'], **({'hd': i['hd']} if i.get('hd') else {})}
            payload = base64.urlsafe_b64encode(json.dumps(claims).encode()).rstrip(b'=').decode()
            body = json.dumps({'access_token': 'at', 'id_token': f'eyJhbGciOiJSUzI1NiJ9.{payload}.sig'}).encode()
            self.send_response(200)
        self.send_header('content-type', 'application/json'); self.end_headers(); self.wfile.write(body)


idp = ThreadingHTTPServer(('127.0.0.1', IDP_PORT), Idp)
threading.Thread(target=idp.serve_forever, daemon=True).start()
V = Verif('sso', 7631, {'STT_SSO_ENDPOINTS': json.dumps({'google': {'auth': f'http://127.0.0.1:{IDP_PORT}/google/auth', 'token': f'http://127.0.0.1:{IDP_PORT}/google/token'}})})
check, api = V.check, V.api
PWD = 'Orbite-lune-42-Cockpit'

errors = []
try:
    until(lambda: api('/info'), 20)
    api('/setup', body={'email': 'fred@exemple.fr', 'name': 'Frédéric D.', 'password': PWD})
    adm = V.login('fred@exemple.fr', PWD)
    api('/invitations', adm, {'email': 'ana@exemple.fr', 'role': 'superviseur'})

    with sync_playwright() as pw:
        b = pw.chromium.launch()
        def ctx_page(who, **kw):
            c = b.new_context(viewport=kw.pop('viewport', {'width': 1360, 'height': 900}), color_scheme='dark', **kw)
            p = c.new_page()
            p.on('pageerror', lambda e: errors.append(f'{who}: {e}'))
            p.on('console', lambda m: m.type == 'error' and 'Failed to load resource' not in m.text and errors.append(f'{who}: {m.text}'))
            return p

        # 1. L'admin configure Google, teste, active, restreint au domaine.
        f = ctx_page('fred')
        f.goto(V.base + '/'); f.wait_for_timeout(500)
        check(f.get_by_role('button', name='Continuer avec Google').count() == 0, 'sans SSO actif : pas de bouton Google')
        f.fill('#lg-email', 'fred@exemple.fr'); f.fill('#lg-pwd', PWD); f.get_by_role('button', name='Se connecter').click()
        until(lambda: f.locator('.srv-live.en-ligne').count() == 1)
        f.goto(V.base + '/#acces'); f.wait_for_timeout(800)
        g = f.locator('.sso-p').first
        check(until(lambda: g.locator('.badge', has_text='non configuré').count() == 1), 'Google : non configuré')
        check(g.get_by_role('button', name='SSO Google').is_disabled(), 'activation impossible avant un test (RG_16_16)')
        check('/api/v1/auth/sso/google/callback' in g.locator('code').inner_text(), 'adresse de retour à déclarer chez Google')
        f.fill('#sso-id-google', 'client-g'); f.fill('#sso-sec-google', 'secret-g')
        g.get_by_role('button', name='Tester la connexion').click()
        check(until(lambda: f.locator('.toast', has_text='Connexion Google testée avec fred@exemple.fr').count() == 1, 15), 'test : aller-retour chez le fournisseur, retour sur Accès')
        check(f.evaluate('location.hash') == '#acces' and '#sso' not in f.url, 'le code du retour a quitté l’adresse')
        g = f.locator('.sso-p').first
        check(until(lambda: g.locator('.badge', has_text='testé, coupé').count() == 1) and f.locator('#sso-sec-google').get_attribute('placeholder').startswith('défini'), 'secret défini, jamais réaffiché')
        g.get_by_role('button', name='SSO Google').click()
        check(until(lambda: g.locator('.badge', has_text='actif').count() == 1), 'Google activé')
        g.get_by_label('Ajouter un domaine').fill('exemple.fr'); g.get_by_role('button', name='Ajouter').click()
        check(until(lambda: g.locator('.chip', has_text='exemple.fr').count() == 1), 'domaine autorisé : exemple.fr')
        f.wait_for_timeout(4500)  # les alertes éphémères s'en vont
        f.evaluate('(() => { const c = document.querySelector(".content"), g = document.querySelector(".sso-p"); c.scrollTo(0, g.offsetTop - 140); })()'); f.wait_for_timeout(200)
        f.screenshot(path=str(V.out / '1-reglages.png'))

        # 2. L'invitée se connecte avec Google : son compte est créé au rôle de l'invitation.
        NEXT.update({'email': 'ana@exemple.fr', 'name': 'Ana Lopez', 'hd': 'exemple.fr'})
        a = ctx_page('ana')
        a.goto(V.base + '/'); a.wait_for_timeout(500)
        check(a.get_by_role('button', name='Continuer avec Google').count() == 1, 'Google actif : le bouton apparaît')
        a.screenshot(path=str(V.out / '2-connexion.png'))
        a.get_by_role('button', name='Continuer avec Google').click()
        check(until(lambda: a.locator('.toast', has_text='Ton compte est créé, avec Google').count() == 1, 15), 'compte créé à la première connexion Google (invitation)')
        check(until(lambda: a.locator('.srv-live.en-ligne').count() == 1) and a.locator('.userchip', has_text='Ana Lopez').count() == 1, 'Ana connectée')
        a.goto(V.base + '/#compte'); a.wait_for_timeout(700)
        check(a.locator('.badge', has_text='Google').count() >= 1 and a.get_by_role('button', name='Changer de mot de passe').count() == 0, 'Mon compte : méthode Google, pas de mot de passe à changer')

        # 3. Sans invitation : refusé, avec la raison.
        NEXT.update({'email': 'zoe@exemple.fr', 'name': 'Zoé', 'hd': 'exemple.fr'})
        z = ctx_page('zoe')
        z.goto(V.base + '/'); z.wait_for_timeout(500)
        z.get_by_role('button', name='Continuer avec Google').click()
        check(until(lambda: z.get_by_text('Google : Pas de compte pour zoe@exemple.fr : demande une invitation à un admin.').count() == 1, 15), 'sans invitation : refusé avec la raison')
        # Hors domaine : refusé.
        NEXT.update({'email': 'zoe@gmail.com', 'hd': ''})
        z.get_by_role('button', name='Continuer avec Google').click()
        check(until(lambda: z.get_by_text('hors des domaines autorisés').count() == 1, 15), 'hors domaine : refusé')

        # 4. Mot de passe coupé pour les utilisateurs : les admins le gardent, replié.
        f.goto(V.base + '/#acces'); f.wait_for_timeout(800)
        f.get_by_role('button', name='Connexion par mot de passe pour les utilisateurs').click()
        check(until(lambda: f.locator('.toast', has_text='Mot de passe réservé aux admins').count() == 1), 'mot de passe réservé aux admins')
        n = ctx_page('nouveau')
        n.goto(V.base + '/'); n.wait_for_timeout(500)
        check(n.locator('#lg-pwd').count() == 0 and n.get_by_role('button', name='Continuer avec Google').count() == 1, 'écran de connexion : Google, sans mot de passe')
        n.screenshot(path=str(V.out / '3-sans-mot-de-passe.png'))
        n.get_by_role('button', name='Connexion par mot de passe (admins)').click()
        n.fill('#lg-email', 'fred@exemple.fr'); n.fill('#lg-pwd', PWD); n.get_by_role('button', name='Se connecter').click()
        check(until(lambda: n.locator('.srv-live.en-ligne').count() == 1 and n.get_by_role('heading', name='Bonjour Frédéric').count() == 1, 25), 'un admin se connecte toujours par mot de passe (RG_29_09)')
        n.goto(V.base + '/#audit'); n.wait_for_timeout(500)
        rows = n.locator('table.audit-t tbody tr')
        check(until(lambda: rows.filter(has_text='Connexion SSO testée').count() >= 1 and rows.filter(has_text='Connexion et SSO réglés').count() >= 3), 'écran Journal d’audit : actions du SSO nommées')
        for chip in rows.filter(has_text='Connexion et SSO réglés').locator('button.chip').all(): chip.click()
        detail = ' '.join(rows.filter(has_text='Connexion et SSO réglés').all_inner_texts())
        check('Google actif' in detail and not re.search(r'\b(google|github)_[a-z]|password_users|auto_create', detail), 'champs du SSO nommés dans le détail' + ('' if 'Google actif' in detail else ' : ' + detail[:300]))
        b.close()

    actions = [e['action'] for e in api('/audit?limit=200', adm)['entries']]
    check('reglages.sso_teste' in actions and 'invitation.acceptee' in actions and actions.count('reglages.sso') >= 3, 'journal d’audit : test, activation, réglages, invitation acceptée')
    check(not any('secret-g' in json.dumps(e) for e in api('/audit?limit=200', adm)['entries']), 'aucun secret au journal')
finally:
    V.stop()
    idp.shutdown()
check(not errors, 'aucune erreur dans les pages' + ('' if not errors else ' : ' + ' | '.join(errors[:4])))
sys.exit(0 if V.ok else 1)

# Écran de connexion : la planète de STT entière et visible, entre le logo et le titre, et qu'on fait tourner à la souris.
# Trois formats (grand écran, écran court, téléphone) ; WebGL logiciel (SwiftShader) : quelques minutes ici, bien moins
# avec une carte graphique.
# Usage : python3 e2e/interface/connexion_planete.py (Node 22.18+, pip install playwright, playwright install chromium).
import sys

from playwright.sync_api import sync_playwright

from outils import Verif, until

V = Verif('planete', 7595)
check = V.check
errors = []
try:
    until(lambda: V.api('/info'), 20)
    with sync_playwright() as pw:
        b = pw.chromium.launch(args=['--use-gl=swiftshader', '--enable-webgl', '--ignore-gpu-blocklist'])
        for w, h, name in [(1440, 900, 'grand'), (1280, 700, 'court'), (390, 844, 'téléphone')]:
            ctx = b.new_context(viewport={'width': w, 'height': h}, color_scheme='dark')
            p = ctx.new_page()
            p.on('pageerror', lambda e: errors.append(str(e)))
            p.goto(V.base + '/', wait_until='domcontentloaded', timeout=60000)
            p.wait_for_function('window.__sttLoginPlanet', timeout=60000)
            p.wait_for_timeout(600)
            state = lambda: p.evaluate('window.__sttLoginPlanet.state()')
            sky = p.locator('.hero-sky').bounding_box()
            d = state()['disc']
            title = p.locator('.hero h1').bounding_box()['y'] - sky['y']
            brand = p.locator('.hero .brand').bounding_box()
            check(d['x'] - d['r'] >= 0 and d['x'] + d['r'] <= sky['width'] and d['y'] - d['r'] >= 0, f'{name} : planète entière dans le cadre')
            check(d['y'] + d['r'] <= title, f'{name} : au-dessus du titre ({round(d["y"] + d["r"])} ≤ {round(title)})')
            if w >= 640:
                check(d['y'] - d['r'] >= brand['y'] + brand['height'] - sky['y'], f'{name} : sous le logo')
                check(d['r'] >= 100, f'{name} : bien visible (rayon {round(d["r"])} px)')
            else:
                credit = p.locator('.sky-credit').bounding_box()
                crew = p.locator('.hero .crew').bounding_box()
                check(credit['y'] >= crew['y'] + crew['height'], f'{name} : la mention passe sous les icônes de l’équipe')
            cx, cy = sky['x'] + d['x'], sky['y'] + d['y']
            p.mouse.move(cx, cy)
            check(p.evaluate("getComputedStyle(document.querySelector('.hero')).cursor") == 'grab', f'{name} : curseur « main » sur la planète')
            s0 = state()
            p.mouse.down()
            for i in range(1, 9):
                p.mouse.move(cx + i * 12, cy + i * 6)
            s1 = state()
            check(p.evaluate("getComputedStyle(document.querySelector('.hero')).cursor") == 'grabbing', f'{name} : curseur « main fermée » pendant le geste')
            p.mouse.up()
            check(s1['spin'] - s0['spin'] > .3, f'{name} : glisser vers la droite la fait tourner ({round(s1["spin"] - s0["spin"], 2)} rad)')
            check(s1['tilt'] - s0['tilt'] > .1, f'{name} : glisser vers le bas l’incline ({round(s1["tilt"] - s0["tilt"], 2)} rad)')
            # Hors de la planète (coin bas gauche du ciel), le geste ne la prend pas ; la souris n'y montre pas de main.
            p.mouse.move(sky['x'] + 20, sky['y'] + sky['height'] - 20)
            off_cursor = p.evaluate("getComputedStyle(document.querySelector('.hero')).cursor")
            p.mouse.down()
            p.mouse.move(sky['x'] + 220, sky['y'] + sky['height'] - 20)
            grabbed = state()['dragging']
            p.mouse.up()
            check(not grabbed and off_cursor != 'grab', f'{name} : hors de la planète, le geste ne la prend pas')
            p.screenshot(path=str(V.out / f'{name}.png'))
            ctx.close()
        b.close()
    check(not errors, 'aucune erreur JavaScript' + (' : ' + ' | '.join(errors[:3]) if errors else ''))
finally:
    V.stop()
print('\n' + ('TOUT EST OK' if V.ok else 'DES CONTRÔLES ÉCHOUENT') + f' — captures dans {V.out}')
sys.exit(0 if V.ok else 1)

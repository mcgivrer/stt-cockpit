# Visionneuse à onglets et panneaux repliables (Chromium, Playwright, démo du prototype servie par le serveur) :
# les documents du fil en vrais onglets (rôles ARIA, flèches, Début et Fin), la visionneuse repliée en bande puis
# dépliée, le menu de gauche replié en rail d'icônes (infobulles, compteurs, gardé au rechargement), et sur téléphone
# la visionneuse repliée en pastille.
# Usage : python3 e2e/interface/visionneuse_panneaux.py (Node 22.18+, pip install playwright websockets, playwright install chromium).
from playwright.sync_api import sync_playwright

from outils import Verif, until

V = Verif('visionneuse', 7652)
check = V.check
errors = []
try:
    until(lambda: V.api('/info'), 20)
    with sync_playwright() as pw:
        b = pw.chromium.launch()
        ctx = b.new_context(viewport={'width': 1440, 'height': 900}, color_scheme='dark')
        p = ctx.new_page()
        p.on('pageerror', lambda e: errors.append(str(e)))
        p.on('console', lambda m: m.type == 'error' and errors.append(m.text))
        p.goto(V.base + '/?demo'); p.wait_for_timeout(800)
        p.get_by_role('button', name='Entrer en admin').click(); p.wait_for_timeout(600)
        p.goto(V.base + '/?demo#equipe'); p.wait_for_timeout(800)
        p.get_by_role('button', name='# Réunion partagé').click()
        p.get_by_role('button', name='Voir les changements').first.click()

        # 1. Les documents du fil en onglets : un onglet sélectionné, relié au panneau du document.
        tabs = p.get_by_role('tablist', name='Documents du fil').get_by_role('tab')
        check(until(lambda: tabs.count() == 2), 'deux onglets : les documents du fil')
        sel = p.get_by_role('tab', selected=True)
        check(sel.count() == 1 and sel.inner_text().strip() == 'codex.ts', 'onglet sélectionné : le document ouvert')
        panel = p.get_by_role('tabpanel')
        check(panel.get_attribute('aria-labelledby') == sel.get_attribute('id'), 'le panneau du document est relié à son onglet')
        check(tabs.nth(0).get_attribute('tabindex') == '-1' and sel.get_attribute('tabindex') == '0', 'un seul onglet dans l’ordre de tabulation')
        p.screenshot(path=str(V.out / '1-onglets.png'))

        # 2. Au clavier : flèche gauche, puis Fin ; le focus suit l'onglet affiché.
        sel.focus(); p.keyboard.press('ArrowLeft')
        check(until(lambda: p.get_by_role('tab', selected=True).inner_text().strip() == 'point-lot-l1.md'), 'flèche gauche : onglet précédent affiché')
        check(until(lambda: p.locator('.dv-t b').inner_text() == 'docs/suivi/point-lot-l1.md'), 'son document s’affiche')
        check(p.evaluate('document.activeElement.getAttribute("role")') == 'tab' and 'point-lot-l1.md' in p.evaluate('document.activeElement.textContent'), 'le focus suit l’onglet')
        p.keyboard.press('End')
        check(until(lambda: p.get_by_role('tab', selected=True).inner_text().strip() == 'codex.ts'), 'Fin : dernier onglet')
        tabs.nth(0).click()
        check(until(lambda: p.get_by_role('tab', selected=True).inner_text().strip() == 'point-lot-l1.md'), 'clic : l’onglet s’affiche')

        # 3. Visionneuse repliée : une bande avec le bouton pour la déplier ; le fil et la liste de l'équipe reprennent la place.
        chat_w = p.locator('.chat').bounding_box()['width']
        p.get_by_role('button', name='Replier la visionneuse').click()
        strip = p.locator('.dviewer.min')
        check(until(lambda: strip.count() == 1 and strip.bounding_box()['width'] <= 50), 'repliée : une bande de moins de 50 px')
        check(strip.locator('.vt').inner_text() == 'point-lot-l1.md' and strip.locator('.badge').inner_text() == '2', 'la bande nomme le document affiché, et le nombre d’onglets')
        check(p.locator('.chat').bounding_box()['width'] > chat_w + 150 and p.locator('.team-list').is_visible(), 'le fil s’élargit, la liste de l’équipe revient')
        p.screenshot(path=str(V.out / '2-visionneuse-repliee.png'))
        p.get_by_role('button', name='Déplier la visionneuse').click()
        check(until(lambda: p.get_by_role('tab', selected=True).count() == 1 and p.locator('.dviewer.min').count() == 0), 'dépliée : les onglets reviennent, sur le même document')

        # 4. Menu de gauche replié en rail d'icônes : infobulles, compteurs, navigation ; gardé au rechargement.
        side = p.locator('aside.side')
        wide = side.bounding_box()['width']
        p.get_by_role('button', name='Replier le menu').click()
        check(until(lambda: side.bounding_box()['width'] == 64), f'menu replié : rail de 64 px (au lieu de {wide:.0f})')
        taches = side.get_by_role('link', name='Tâches')
        check(taches.get_attribute('title') == 'Tâches' and taches.locator('.nl').bounding_box()['width'] <= 1, 'rail : libellé masqué, infobulle, nom gardé pour les lecteurs d’écran')
        check(taches.locator('.count').is_visible() and side.locator('.count.wide').is_hidden(), 'rail : les compteurs en pastille')
        check(side.locator('.foot').is_hidden() and side.locator('.lotbox').is_hidden(), 'rail : ni l’encart du lot ni le pied')
        p.screenshot(path=str(V.out / '3-rail.png'))
        taches.click()
        check(until(lambda: p.evaluate('location.hash') == '#taches'), 'rail : l’icône Tâches mène au kanban')
        p.reload(); p.wait_for_timeout(1000)
        check(until(lambda: p.locator('aside.side').bounding_box()['width'] == 64), 'rail gardé au rechargement')
        p.get_by_role('button', name='Déplier le menu').click()
        check(until(lambda: p.locator('aside.side').bounding_box()['width'] == wide), 'menu déplié')

        # 5. Thème clair : les onglets restent lisibles.
        p.goto(V.base + '/?demo#equipe'); p.wait_for_timeout(600)
        p.evaluate("document.documentElement.dataset.ui = 'light'")
        until(lambda: p.locator('.dv-tab').count() == 2)
        p.screenshot(path=str(V.out / '4-onglets-clair.png'))
        p.evaluate("delete document.documentElement.dataset.ui")

        # 6. Commandes (Ctrl K) : replier le menu et la visionneuse.
        p.keyboard.press('Control+k')
        p.fill('#cmdk-input', 'replier la visionneuse')
        p.keyboard.press('Enter')
        check(until(lambda: p.locator('.dviewer.min').count() == 1), 'commande : replier la visionneuse')
        p.keyboard.press('Control+k')
        p.fill('#cmdk-input', 'déplier la visionneuse')
        p.keyboard.press('Enter')
        check(until(lambda: p.locator('.dviewer.min').count() == 0), 'commande : déplier la visionneuse')

        # 7. Téléphone : pas de rail ; la visionneuse repliée devient une pastille qui la rouvre.
        m = b.new_context(viewport={'width': 390, 'height': 844}, color_scheme='dark', is_mobile=True, has_touch=True).new_page()
        m.on('pageerror', lambda e: errors.append(str(e)))
        m.goto(V.base + '/?demo'); m.wait_for_timeout(800)
        m.get_by_role('button', name='Entrer en admin').click(); m.wait_for_timeout(600)
        m.goto(V.base + '/?demo#equipe'); m.wait_for_timeout(800)
        check(m.locator('.side-fold').is_hidden(), 'téléphone : le menu reste un tiroir, sans bouton de repli')
        m.locator('select[aria-label="Changer de fil"]').select_option(label='# Réunion')
        m.get_by_role('button', name='Voir les changements').first.click()
        check(until(lambda: m.locator('.dviewer').bounding_box()['width'] == 390), 'téléphone : la visionneuse en plein écran')
        m.get_by_role('button', name='Replier la visionneuse').click()
        pill = m.locator('.dviewer.min')
        check(until(lambda: pill.count() == 1 and pill.bounding_box()['height'] < 60), 'téléphone : repliée en pastille')
        m.screenshot(path=str(V.out / '5-telephone.png'))
        m.get_by_role('button', name='Déplier la visionneuse').click()
        check(until(lambda: m.locator('.dviewer').bounding_box()['width'] == 390), 'téléphone : la pastille rouvre la visionneuse')
        b.close()
    check(not errors, 'aucune erreur dans la page' + (f' : {errors[:3]}' if errors else ''))
finally:
    V.stop()

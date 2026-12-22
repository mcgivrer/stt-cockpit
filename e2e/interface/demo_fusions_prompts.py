# Démo du prototype, hors serveur : fusions autorisées par le DP et prompts versionnés (Chromium, Playwright, démo
# servie par le serveur). Une fusion demandée par Camille attend l'admin ; refusée avec sa raison, puis fusionnée après
# confirmation ; autorisée depuis la carte du fil Réunion. L'écran Prompts montre la proposition pour Rémi et son diff ;
# refusée, puis validée depuis la carte du fil ; les règles communes ont leurs versions, et une ancienne se rétablit.
# Usage : python3 e2e/interface/demo_fusions_prompts.py (Node 22.18+, pip install playwright websockets, playwright install chromium).
import re

from playwright.sync_api import sync_playwright

from outils import Verif, until

V = Verif('demo-fusions-prompts', 7655)
check = V.check
errors = []


def fresh(p, hash_='accueil'):
    """Démo neuve : stockage vidé, entrée en admin (Frédéric D.)."""
    p.goto(V.base + '/?demo'); p.evaluate('localStorage.clear()'); p.reload(); p.wait_for_timeout(700)
    p.get_by_role('button', name='Entrer en admin').click(); p.wait_for_timeout(500)
    p.goto(V.base + '/?demo#' + hash_); p.wait_for_timeout(700)


def fiche(p, ref):
    p.locator('.tcard', has_text=ref).first.click()
    return p.get_by_role('dialog')


try:
    until(lambda: V.api('/info'), 20)
    with sync_playwright() as pw:
        b = pw.chromium.launch()
        ctx = b.new_context(viewport={'width': 1440, 'height': 900}, color_scheme='dark')
        p = ctx.new_page()
        p.on('pageerror', lambda e: errors.append(str(e)))
        p.on('console', lambda m: m.type == 'error' and errors.append(m.text))

        # 1. Kanban : la tâche relue et approuvée attend l'autorisation du DP, demandée par Camille.
        fresh(p, 'taches')
        card = p.locator('.tcard', has_text='T-107')
        check(until(lambda: card.count() == 1), 'la carte T-107 est au kanban')
        check('fusion à autoriser' in card.inner_text(), 'carte : badge « fusion à autoriser »')
        d = fiche(p, 'T-107')
        check(until(lambda: 'Camille demande la fusion' in d.inner_text()), 'fiche : Camille demande la fusion, le DP autorise')
        check('Rémi a approuvé la revue' in d.inner_text(), 'fiche : la raison de la demande')
        check(d.get_by_role('button', name='Autoriser la fusion').count() == 1 and d.get_by_role('button', name='Refuser la fusion').count() == 1,
              'fiche : « Autoriser la fusion » et « Refuser la fusion »')
        p.screenshot(path=str(V.out / '1-fusion-a-autoriser.png'))

        # 2. Refus avec une raison : la branche reste en revue, la raison s'affiche et va dans le fil de Léa.
        d.get_by_role('button', name='Refuser la fusion').click()
        p.fill('#tk-refuse', 'Attendre la release 0.4.1 avant de fusionner.')
        d.get_by_role('button', name='Confirmer le refus').click()
        check(until(lambda: 'fusion refusée' in d.inner_text()), 'refus : badge « fusion refusée »')
        check('Raison du refus : Attendre la release 0.4.1' in d.inner_text(), 'refus : la raison dans la fiche')
        check(d.get_by_role('button', name='Fusionner').count() == 1, 'refus : « Fusionner » reste possible')

        # 3. « Fusionner » passe par une confirmation qui nomme la branche et sa cible ; la tâche est alors terminée.
        d.get_by_role('button', name='Fusionner').click()
        check(until(lambda: 'persona/lea/t-107-codex-delta (2 commits) sera fusionnée dans main' in p.inner_text('body')), 'confirmation : branche, commits et cible')
        p.get_by_role('button', name='Fusionner', exact=True).last.click()
        check(until(lambda: 'terminée' in d.inner_text() and 'Fusionnée dans la branche principale' in d.inner_text()), 'après confirmation : tâche terminée, branche fusionnée')
        d.get_by_role('button', name='Ouvrir le fil').click(); p.wait_for_timeout(600)
        check(until(lambda: 'refusée par Frédéric D. : Attendre la release 0.4.1' in p.inner_text('.msgs')), 'le refus et sa raison sont dans le fil de Léa')

        # 4. Depuis la carte du fil Réunion : « Autoriser la fusion », confirmé, close la carte et termine la tâche.
        fresh(p, 'equipe')
        p.get_by_role('button', name='# Réunion partagé').click(); p.wait_for_timeout(800)
        c = p.locator('.mcard', has_text='Fusion à autoriser : Adaptateur Codex')
        check(until(lambda: c.count() == 1), 'Réunion : carte « Fusion à autoriser » de Camille')
        c.get_by_role('button', name='Autoriser la fusion').click()
        check(until(lambda: 'sera fusionnée dans main' in p.inner_text('body')), 'carte : confirmation avant la fusion')
        p.get_by_role('button', name='Autoriser la fusion').last.click()
        check(until(lambda: 'Fusionnée par Frédéric' in c.inner_text()), 'carte close : fusionnée par Frédéric')
        p.goto(V.base + '/?demo#taches'); p.wait_for_timeout(700)
        check(until(lambda: 'fusionnée' in p.locator('.tcard', has_text='T-107').inner_text()), 'kanban : T-107 fusionnée')
        check(until(lambda: p.locator('.col[data-col="fait"] .tcard', has_text='T-107').count() == 1), 'kanban : T-107 en Terminé')

        # 5. Prompts : entrée du menu avec la proposition à valider ; la notification ouvre la proposition pour Rémi.
        fresh(p, 'accueil')
        nav = p.locator('.nav a[href="#prompts"]')
        check(until(lambda: nav.count() == 1 and '1' in nav.inner_text()), 'menu : Prompts, 1 à valider')
        p.locator('.bell, [aria-label^="Notifications"]').first.click(); p.wait_for_timeout(300)
        p.get_by_text('Prompt à valider : Rémi').first.click()
        check(until(lambda: p.locator('.pv-t.on').count() == 1 and 'Rémi' in p.locator('.pv-t.on').inner_text()), 'notification : l’écran Prompts s’ouvre sur Rémi')
        prop = p.locator('.pv-prop')
        check(until(lambda: prop.count() == 1 and 'Rémi · consignes propres' in prop.inner_text()), 'proposition : consignes propres de Rémi')
        check(prop.locator('.pv-add').inner_text() == '+2' and prop.locator('.pv-del').inner_text() == '−0' and 'à la demande de Frédéric D.' in prop.inner_text(), 'proposition : +2 −0 lignes (consignes vides au départ), à la demande de Frédéric D.')
        check(prop.locator('.ln.add').count() == 2 and prop.locator('.ln.del').count() == 0, 'diff : deux lignes ajoutées, aucune retirée')
        p.screenshot(path=str(V.out / '2-prompts-proposition.png'))

        # 6. Refus avec raison : la proposition passe dans les propositions tranchées, la raison va dans le fil.
        prop.get_by_role('button', name='Refuser').click()
        prop.locator('textarea').fill('Une seule consigne à la fois.')
        prop.get_by_role('button', name='Confirmer le refus').click()
        check(until(lambda: p.locator('.pv-prop').count() == 0), 'refus : plus de proposition à valider')
        check(until(lambda: 'refusée' in p.locator('.pv-d').first.inner_text() and 'Une seule consigne' in p.locator('.pv-d').first.inner_text()), 'refus : dans les propositions tranchées, avec sa raison')

        # 7. Validation depuis la carte du fil de la demande : nouvelle version de Rémi, carte close, note dans le fil.
        fresh(p, 'equipe')
        p.locator('.thread-pick, .tl-item, button', has_text='Camille').first.click(); p.wait_for_timeout(700)
        pc = p.locator('.mcard', has_text='Nouvelle version de prompt à valider')
        check(until(lambda: pc.count() == 1), 'fil de Camille : carte « Nouvelle version de prompt à valider »')
        pc.get_by_role('button', name='Valider la version').click()
        check(until(lambda: 'ouvre une nouvelle session' in p.inner_text('body')), 'carte : confirmation avant la validation')
        p.get_by_role('button', name='Valider la version').last.click()
        check(until(lambda: 'Version 2 validée par Frédéric' in pc.inner_text()), 'carte close : version 2 validée')
        check(until(lambda: 'Rémi · consignes propres : version 2 validée par Frédéric D.' in p.inner_text('.msgs')), 'fil : la décision est notée')
        p.goto(V.base + '/?demo#prompts'); p.wait_for_timeout(700)
        p.locator('.pv-t', has_text='Rémi').click(); p.wait_for_timeout(300)
        check(until(lambda: 'version 2 en service' in p.inner_text('.pv-main')), 'Rémi : version 2 en service')
        check('Vérifie que chaque demande de fusion cite la tâche' in p.locator('.pv-text').inner_text(), 'texte en service : les consignes validées')
        vs = p.locator('.pv-v')
        check(until(lambda: vs.count() == 2) and 'proposée par Camille à la demande de Frédéric D., validée par Frédéric D.' in vs.first.inner_text(), 'versions : la nouvelle, avec qui l’a proposée et validée')

        # 8. Règles communes : version 1 en service ; la version 0 (pack) se compare, puis se rétablit en version 2.
        p.locator('.pv-t', has_text='Règles communes').click(); p.wait_for_timeout(300)
        check(until(lambda: 'version 1 en service' in p.inner_text('.pv-main')), 'règles communes : version 1 en service')
        check('Tu cites le numéro de la tâche' in p.locator('.pv-text').inner_text(), 'règles communes : la règle validée')
        v0 = p.locator('.pv-v', has_text='v0')
        v0.get_by_role('button', name='Différences').click()
        check(until(lambda: p.locator('.pv-vd .ln.add').count() == 1 and p.locator('.pv-vd .ln.del').count() == 0), 'version 0 → version en service : la règle ajoutée')
        v0.get_by_role('button', name='Rétablir').click()
        p.get_by_role('button', name='Rétablir').last.click()
        check(until(lambda: 'version 2 en service' in p.inner_text('.pv-main')), 'rétablie : version 2 en service')
        check('Tu cites le numéro de la tâche' not in p.locator('.pv-text').inner_text(), 'rétablie : le texte du pack revient')
        check(until(lambda: 'rétablie depuis la version 0' in p.locator('.pv-v').first.inner_text()), 'versions : « rétablie depuis la version 0 », rien n’est effacé')
        check(p.locator('.pv-v').count() == 3, 'versions : trois versions gardées')
        check('refusée' in p.inner_text('.pv-main') and 'Les commits restent en français' in p.inner_text('.pv-main'), 'propositions tranchées : le refus et sa raison')
        p.screenshot(path=str(V.out / '3-prompts-versions.png'))

        # 9. Un utilisateur sans rôle admin n'a ni l'entrée ni l'écran.
        p.goto(V.base + '/?demo'); p.wait_for_timeout(400)
        p.evaluate("localStorage.clear()"); p.reload(); p.wait_for_timeout(600)
        p.get_by_role('button', name='Entrer en utilisateur').click(); p.wait_for_timeout(500)
        check(p.locator('.nav a[href="#prompts"]').count() == 0, 'utilisateur : pas d’entrée Prompts')
        p.goto(V.base + '/?demo#prompts'); p.wait_for_timeout(500)
        check('Accès refusé' in p.inner_text('body') or 'réservé' in p.inner_text('body').lower(), 'utilisateur : écran Prompts refusé')
        b.close()
    check(not errors, 'aucune erreur dans la console' + (' : ' + ' | '.join(errors[:3]) if errors else ''))
finally:
    V.stop()

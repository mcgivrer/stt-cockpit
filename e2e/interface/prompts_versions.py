# Prompts versionnés (RG_30_18 à RG_30_21, Chromium, Playwright, runner simulé) : Ana demande à Camille de changer le prompt
# de Léa ; Fred, admin, est prévenu, voit la proposition et son diff dans l'écran Prompts, la refuse puis valide la suivante
# depuis la carte du fil ; l'historique des versions montre la nouvelle version, et la version d'origine se rétablit.
# Usage : python3 e2e/interface/prompts_versions.py (Node 22.18+, pip install playwright websockets, playwright install chromium).
import json
from pathlib import Path

from playwright.sync_api import sync_playwright

from outils import REPO, FakeRunner, Verif, until

V = Verif('prompts', 7653)
check, api = V.check, V.api
PWD = 'Orbite-lune-42-Cockpit'
UUID = '99999999-9999-4999-8999-999999999999'
PACK_LEA = (Path(REPO) / 'pack' / 'prompts' / 'developpeuse.md').read_text()


def changes(text, summary):
    out = {'reply': 'Voici ma proposition, à valider par un admin.', 'plan': None, 'moves': None,
           'prompt_changes': [{'target': 'lea', 'part': 'role', 'text': text, 'summary': summary}]}
    return json.dumps(out, ensure_ascii=False), out


errors = []
runner = None
try:
    until(lambda: api('/info'), 20)
    api('/setup', body={'email': 'fred@exemple.fr', 'name': 'Frédéric D.', 'password': PWD})
    fred = V.login('fred@exemple.fr', PWD)
    ana_id = api('/users', fred, {'email': 'ana@exemple.fr', 'name': 'Ana Lopez', 'role': 'user', 'password': PWD})['user']['id']
    ana = V.login('ana@exemple.fr', PWD)
    api('/projects', fred, {'id': 'stt', 'name': 'STT Cockpit', 'repo_url': 'https://exemple.fr/stt.git', 'members': [ana_id], 'personas': ['camille', 'lea']})
    providers = sorted({p['provider'] for p in api('/personas', fred)['personas']})
    runner = FakeRunner(V.base, api('/machines/enrollments', fred, {})['token'], UUID, providers)
    th = api('/projects/stt/threads', ana, {'persona_id': 'camille'})['thread']

    # 1. Première demande d'Ana : Camille propose (elle reçoit le prompt de Léa dans son contexte).
    api(f"/threads/{th['id']}/messages", ana, {'text': 'Camille, ajoute dans le prompt de Léa : toujours écrire un test avant le code.'})
    r = runner.start('camille', 'prompt de Léa')
    check('### Léa (lea) · prompt de rôle en service' in r['prompt'], 'Camille reçoit le prompt en service de Léa')
    runner.end(r['run_id'], *changes(PACK_LEA.rstrip() + '\n\n## Tests\n\nToujours écrire un test avant le code.\n', 'Test avant le code, demandé par Ana.'))
    check(until(lambda: any(p['status'] == 'proposee' for p in api('/prompts', fred)['proposals'])), 'proposition enregistrée, à valider')

    with sync_playwright() as pw:
        b = pw.chromium.launch()
        p = b.new_context(viewport={'width': 1440, 'height': 900}, color_scheme='dark').new_page()
        p.on('pageerror', lambda e: errors.append(str(e)))
        p.on('console', lambda m: m.type == 'error' and 'Failed to load resource' not in m.text and errors.append(m.text))
        p.goto(V.base + '/'); p.wait_for_timeout(500)
        p.fill('#lg-email', 'fred@exemple.fr'); p.fill('#lg-pwd', PWD); p.get_by_role('button', name='Se connecter').click()
        until(lambda: p.locator('.srv-live.en-ligne').count() == 1, 30)
        nav = p.locator('aside.side').get_by_role('link', name='Prompts')
        check(until(lambda: nav.locator('.count').inner_text() == '1'), 'menu : Prompts, 1 à valider')

        # 2. La notification ouvre l'écran Prompts sur Léa, la proposition et son diff.
        p.locator('.bell').click()
        p.locator('.nf', has_text='Prompt à valider : Léa · prompt de rôle').click()
        prop = p.locator('.pv-prop')
        check(until(lambda: p.evaluate('location.hash') == '#prompts' and prop.count() == 1), 'notification : écran Prompts, proposition en vue')
        check(p.locator('.pv-t.on').inner_text().startswith('Léa'), 'la cible est Léa')
        check(prop.get_by_text('Proposée par Camille à la demande de Ana Lopez').count() == 1 and prop.locator('.pv-add').inner_text() == '+3', 'qui propose, à la demande de qui, et combien de lignes')
        check(prop.locator('.ln.add', has_text='Toujours écrire un test avant le code.').count() == 1, 'diff : la ligne ajoutée')
        p.screenshot(path=str(V.out / '1-proposition.png'))

        # 3. Fred refuse, avec une raison ; la raison va dans le fil.
        prop.get_by_role('button', name='Refuser').click()
        p.fill('textarea[id^="pr-"]', 'Formule-le comme une règle de revue.')
        prop.get_by_role('button', name='Confirmer le refus').click()
        check(until(lambda: prop.count() == 0 and p.locator('.pv-d', has_text='refusée').count() == 1), 'refusée : elle passe dans les propositions tranchées')
        msgs = api(f"/threads/{th['id']}/messages", ana)['messages']
        check(msgs[-1]['text'] == 'Proposition refusée par Frédéric D. : Léa · prompt de rôle. Formule-le comme une règle de revue.', 'fil d’Ana : le refus et sa raison')

        check(p.locator('.pv-d').get_by_text('Formule-le comme une règle de revue.', exact=False).count() == 1, 'la raison du refus reste lisible')
        # 4. Deuxième demande, de Fred lui-même (DP et admin) : il valide depuis la carte de son fil, après confirmation.
        fth = api('/projects/stt/threads', fred, {'persona_id': 'camille'})['thread']
        api(f"/threads/{fth['id']}/messages", fred, {'text': 'Camille, reprends le prompt de Léa : chaque correctif vient avec son test.'})
        r = runner.start('camille', 'reprends le prompt de Léa')
        runner.end(r['run_id'], *changes(PACK_LEA.rstrip() + '\n\n## Tests\n\nChaque correctif vient avec le test qui le prouve.\n', 'Un test par correctif.'))
        p.goto(V.base + '/#accueil'); p.wait_for_timeout(300)
        p.goto(V.base + '/#prompts'); p.wait_for_timeout(600)
        check(until(lambda: p.locator('.pv-prop').count() == 1 and p.locator('.pv-t.on').inner_text().startswith('Léa')), 'nouvelle proposition : l’écran s’ouvre sur Léa')
        p.locator('.pv-prop').get_by_role('button', name='Ouvrir le fil').click()
        card = p.locator('.mcard', has_text='Prompt à valider : Léa · prompt de rôle').last
        check(until(lambda: p.evaluate('location.hash') == '#equipe' and card.count() == 1), 'son fil, avec la carte de la proposition')
        card.get_by_role('button', name='Valider la version').click()
        dlg = p.locator('[role="dialog"]').last
        check(until(lambda: dlg.get_by_text('Léa ouvre une nouvelle session au prochain message').count() == 1 or dlg.get_by_text('nouvelle session').count() == 1), 'carte : la validation se confirme')
        dlg.get_by_role('button', name='Valider la version').click()
        check(until(lambda: p.get_by_text('Nouvelle version validée par Frédéric D. : Léa · prompt de rôle, version').count() >= 1), 'fil : nouvelle version validée')
        lea = next(x for x in api('/personas', fred)['personas'] if x['id'] == 'lea')
        check('Chaque correctif vient avec le test qui le prouve.' in (lea.get('prompt_text') or ''), 'Léa a son prompt de rôle propre')

        # 5. Historique : la nouvelle version, les différences avec la version d'origine, et son rétablissement.
        p.goto(V.base + '/#prompts'); p.wait_for_timeout(600)
        p.locator('.pv-t', has_text='Léa').click()
        vers = p.locator('.pv-v')
        check(until(lambda: vers.count() >= 2 and vers.first.locator('.badge', has_text='en service').count() == 1), 'versions : la nouvelle est en service')
        check(vers.first.get_by_text('proposée par Camille à la demande de Frédéric D., validée par Frédéric D. : Un test par correctif.').count() == 1, 'versions : d’où vient la nouvelle')
        old = vers.nth(1)
        old.get_by_role('button', name='Différences').click()
        check(until(lambda: old.locator('.ln.add', has_text='Chaque correctif vient avec le test qui le prouve.').count() == 1), 'différences avec la version en service')
        p.screenshot(path=str(V.out / '2-versions.png'))
        old.get_by_role('button', name='Rétablir').click()
        dlg = p.locator('[role="dialog"]').last
        check(until(lambda: dlg.get_by_text('Rien n’est effacé').count() == 1), 'rétablir : confirmation')
        dlg.get_by_role('button', name='Rétablir').click()
        check(until(lambda: vers.first.get_by_text('rétablie depuis la version').count() == 1), 'rétablie : nouvelle version en tête')
        lea = next(x for x in api('/personas', fred)['personas'] if x['id'] == 'lea')
        check(not lea.get('prompt_text'), 'Léa revient au prompt de rôle du pack')
        p.screenshot(path=str(V.out / '3-retablie.png'))

        # 6. Règles communes : le texte en service, version du pack.
        p.locator('.pv-t', has_text='Règles communes').click()
        check(until(lambda: p.get_by_text('Règles communes · version 0 en service').count() == 1), 'règles communes : version 0, celle du pack')

        # 7. Ana, utilisatrice, n'a pas l'écran.
        a = b.new_context(viewport={'width': 1280, 'height': 860}, color_scheme='dark').new_page()
        a.goto(V.base + '/'); a.wait_for_timeout(500)
        a.fill('#lg-email', 'ana@exemple.fr'); a.fill('#lg-pwd', PWD); a.get_by_role('button', name='Se connecter').click()
        until(lambda: a.locator('.srv-live.en-ligne').count() == 1, 30)
        check(a.locator('aside.side').get_by_role('link', name='Prompts').count() == 0, 'utilisatrice : pas de lien Prompts')
        a.goto(V.base + '/#prompts'); a.wait_for_timeout(500)
        check(a.get_by_text('Accès refusé').count() >= 1 or a.locator('.forbidden').count() >= 1, 'utilisatrice : accès refusé à l’écran')
        b.close()
    check(not errors, 'aucune erreur dans la page' + (f' : {errors[:3]}' if errors else ''))
finally:
    if runner: runner.close()
    V.stop()

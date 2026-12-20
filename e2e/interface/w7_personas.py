# Lot W, étape 7 : personas branchées sur un vrai serveur (Chromium, Playwright). Liste du serveur, création depuis un
# modèle de rôle avec un prénom proposé (RG_30_04 à 11), modèles annoncés par les machines éligibles (RG_30_16), prompt
# assemblé par le serveur, versions et historique (RG_30_14), duplication, archivage (RG_30_13, RG_30_15), export et
# import YAML (RG_30_03), configuration par défaut (RG_30_02).
# Usage : python3 e2e/interface/w7_personas.py (Node 22.18+, pip install playwright websockets, playwright install chromium).
import sys
import unicodedata

from playwright.sync_api import sync_playwright

from outils import FakeRunner, Verif, until

V = Verif('w7', 7539)
check, api = V.check, V.api
PWD = 'Orbite-lune-42-Cockpit'
A = '33333333-3333-4333-8333-333333333333'
norm = lambda s: unicodedata.normalize('NFD', s).encode('ascii', 'ignore').decode().lower()

MALIK = """id: malik
name: Malik
role: développeur
provider: claude
model: sonnet
effort: medium
effort_bounds: [low, high]
access: write
paths: [src/]
placement: {}
prompt: prompts/developpeuse.md
budget: {tokens_per_day: 1000000, usd_equiv_per_day: 10, usd_equiv_per_task: 2}
"""

errors = []
runner = None
# Captures sans les messages éphémères (4,2 s).
quiet = lambda pg: until(lambda: pg.locator('.toast').count() == 0, 8)
try:
    until(lambda: api('/info'), 20)
    api('/setup', body={'email': 'fred@exemple.fr', 'name': 'Frédéric D.', 'password': PWD})
    adm = V.login('fred@exemple.fr', PWD)
    api('/users', adm, {'email': 'adele@exemple.fr', 'name': 'Adèle Roy', 'role': 'user', 'password': PWD})
    enr = api('/machines/enrollments', adm, {'label': 'atelier'})
    runner = FakeRunner(V.base, enr['code'], A, ['claude', 'codex', 'vibe'], slots=2, name='atelier', models={'claude': ['opus', 'sonnet'], 'vibe': ['mistral-5-0-nano', 'devstral-small']})

    with sync_playwright() as pw:
        b = pw.chromium.launch()
        f = b.new_context(viewport={'width': 1360, 'height': 900}, color_scheme='dark', accept_downloads=True).new_page()
        f.on('pageerror', lambda e: errors.append(str(e)))
        f.on('console', lambda m: m.type == 'error' and 'Failed to load resource' not in m.text and errors.append(m.text))
        f.goto(V.base + '/'); f.wait_for_timeout(500)
        f.fill('#lg-email', 'fred@exemple.fr'); f.fill('#lg-pwd', PWD); f.get_by_role('button', name='Se connecter').click()
        until(lambda: f.locator('.srv-live.en-ligne').count() == 1)
        f.goto(V.base + '/#personas'); f.wait_for_timeout(600)
        rows = f.locator('table.t tbody tr')
        check(until(lambda: rows.count() == 8) and f.locator('.srv-pending').count() == 0, 'Personas : les 8 fiches du serveur')
        check(f.locator('.badge.new').count() == 0, 'fiches du pack : pas de marque « ajoutée »')
        check(rows.filter(has_text='Léa').locator('.prov', has_text='Codex').count() == 1, 'moteur de chaque fiche')

        # Oscar (Mistral Vibe) : les modèles que la machine déclare pour Vibe, dont le sien.
        rows.filter(has_text='Oscar').click()
        check(until(lambda: f.get_by_role('heading', name='Modifier Oscar · version 1').count() == 1), 'éditeur d’Oscar')
        msel = f.locator('select[aria-label="Modèle"]')
        vopts = [o.inner_text() for o in msel.locator('option').all()]
        check(msel.input_value() == 'mistral-5-0-nano' and vopts == ['Défaut du CLI', 'mistral-5-0-nano', 'devstral-small', 'Autre modèle…'], 'Vibe : modèles déclarés par la machine : ' + ', '.join(vopts))
        check(f.locator('.checks', has_text='n’annonce le modèle').count() == 0, 'mistral-5-0-nano annoncé : pas d’avertissement')
        f.get_by_role('button', name='Annuler').click()
        until(lambda: rows.count() == 8)

        # 1. Nouvelle persona depuis un modèle de rôle.
        f.get_by_role('button', name='Ajouter une persona').click()
        check(until(lambda: f.get_by_role('heading', name='Nouvelle persona').count() == 1), 'éditeur : nouvelle persona')
        check(f.locator('#ed-tpl option').count() == 9, 'modèles de rôle : les 8 fiches du pack, plus Personnalisé')
        proposed = [f.locator('#ed-name').input_value()] + [c.inner_text().strip() for c in f.locator('.span2 .row .chip').all()[:3]]
        taken = {'camille', 'hugo', 'ines', 'lea', 'nora', 'oscar', 'remi', 'yann', 'adele', 'frederic'}
        check(proposed[0] and not any(norm(n) in taken for n in proposed), 'prénoms proposés libres, hors prénoms des utilisateurs : ' + ', '.join(proposed))
        model_sel = f.locator('select[aria-label="Modèle"]')
        check(f.get_by_text('Aucune machine éligible n’annonce de modèle pour Codex').count() == 1, 'Codex : aucun modèle annoncé, dit tel quel')
        check(f.locator('.checks', has_text='Aucune machine éligible n’annonce le modèle gpt-5.6').count() == 1, 'modèle du modèle de rôle non annoncé : signalé')
        f.locator('.seg[aria-label="Moteur"] button', has_text='Claude').click()
        check(until(lambda: model_sel.input_value() == 'opus'), 'Claude : premier modèle annoncé choisi')
        opts = [o.inner_text() for o in model_sel.locator('option').all()]
        check(opts == ['Défaut du CLI', 'opus', 'sonnet', 'Autre modèle…'], 'RG_30_16 : modèles annoncés par la machine éligible : ' + ', '.join(opts))
        f.fill('#ed-name', 'Camille')
        check(until(lambda: f.locator('.checks', has_text='Prénom déjà pris').count() == 1) and f.get_by_role('button', name='Enregistrer · version 1').is_disabled(), 'prénom pris : enregistrement bloqué')
        f.fill('#ed-name', 'Zoé')
        check(f.locator('.affix', has_text='@zoe').count() == 1, 'id dérivé du prénom : @zoe')
        f.get_by_role('button', name='Modifier le prompt').click()
        f.locator('textarea.prompt-box').fill('Écris les tests avant le code.')
        quiet(f)
        f.get_by_role('heading', name='Nouvelle persona').scroll_into_view_if_needed()
        f.screenshot(path=str(V.out / '2-editeur.png'))
        f.get_by_role('button', name='Voir le prompt assemblé').click()
        box = f.locator('.span2 .codebox')
        check(until(lambda: '# Zoé, développeur' in box.inner_text() and 'Écris les tests avant le code.' in box.inner_text()), 'prompt assemblé par le serveur, au nom de Zoé, consignes comprises')
        check('# Léa' not in box.inner_text(), 'le prompt ne garde pas le prénom de la fiche d’origine')
        box.scroll_into_view_if_needed()
        f.screenshot(path=str(V.out / '4-prompt-assemble.png'))
        f.get_by_role('button', name='Enregistrer · version 1').click()
        check(until(lambda: f.locator('.toast', has_text='Zoé rejoint l’équipe (version 1).').count() >= 1), 'Zoé enregistrée, version 1')
        z = rows.filter(has_text='Zoé')
        check(until(lambda: z.count() == 1 and z.locator('.badge.new').count() == 1 and '@zoe · v1' in z.inner_text()), 'Zoé dans la liste, marquée ajoutée')
        srv = next(p for p in api('/personas', adm)['personas'] if p['id'] == 'zoe')
        check(srv['provider'] == 'claude' and srv['model'] == 'opus' and srv['consignes'] == 'Écris les tests avant le code.' and srv['role'] == 'développeur', 'fiche du serveur : moteur, modèle, consignes, rôle')

        # 2. Versions : l'effort seul garde la version ; les consignes ouvrent la suivante (RG_30_14).
        z.click()
        check(until(lambda: f.get_by_role('heading', name='Modifier Zoé · version 1').count() == 1), 'éditeur de Zoé')
        f.locator('.effort-pick').get_by_role('button', name='high', exact=True).click()
        check(f.get_by_role('button', name='Enregistrer · version 1').count() == 1, 'effort seul : même version annoncée')
        f.get_by_role('button', name='Enregistrer · version 1').click()
        check(until(lambda: f.locator('.toast', has_text='version 1, même session').count() >= 1), 'enregistrée, même session')
        z.click(); until(lambda: f.locator('#ed-name').count() == 1)
        f.get_by_role('button', name='Modifier le prompt').click()
        f.locator('textarea.prompt-box').fill('Écris les tests avant le code. Documente chaque module.')
        check(f.get_by_role('button', name='Enregistrer · version 2').count() == 1, 'consignes changées : version 2 annoncée')
        f.get_by_role('button', name='Enregistrer · version 2').click()
        check(until(lambda: f.locator('.toast', has_text='version 2 : nouvelle session').count() >= 1 and '@zoe · v2' in z.inner_text()), 'version 2, nouvelle session')
        z.click()
        hist = f.locator('.ed-hist > div')
        check(until(lambda: hist.count() == 2) and 'Frédéric D.' in hist.first.inner_text(), 'versions précédentes : deux fiches remplacées, par qui')
        f.get_by_role('button', name='Annuler').click()

        # 3. Duplication, archivage.
        z.get_by_role('button', name='Actions pour Zoé').click()
        f.locator('.menu button', has_text='Dupliquer').click()
        check(until(lambda: f.locator('.toast', has_text='Zoé dupliquée en').count() >= 1 and rows.count() == 10), 'Zoé dupliquée sous un prénom libre')
        rows.filter(has_text='Camille').get_by_role('button', name='Actions pour Camille').click()
        f.locator('.menu button', has_text='Archiver').click()
        check(until(lambda: f.locator('.toast', has_text='cheffe de projet active sans successeur').count() >= 1), 'la seule cheffe de projet ne s’archive pas')
        # Une exécution en cours pour Zoé : l'archivage attend.
        t = api('/threads', adm, {'persona_id': 'zoe'})['thread']
        api(f"/threads/{t['id']}/messages", adm, {'text': 'Bonjour Zoé'})
        run = runner.start('zoe')
        z.get_by_role('button', name='Actions pour Zoé').click()
        f.locator('.menu button', has_text='Archiver').click()
        if f.locator('.modal', has_text='Archiver Zoé').count():
            f.locator('.modal', has_text='Archiver Zoé').get_by_role('button', name='Archiver').click()
        check(until(lambda: f.locator('.toast', has_text='l’archivage attend la fin').count() >= 1), 'exécution en cours : l’archivage attend la fin')
        runner.end(run['run_id'], 'Bonjour !')
        f.wait_for_timeout(500)
        z.get_by_role('button', name='Actions pour Zoé').click()
        f.locator('.menu button', has_text='Archiver').click()
        f.locator('.modal', has_text='Archiver Zoé').get_by_role('button', name='Archiver').click()
        check(until(lambda: z.count() == 0 and f.locator('.chip', has_text='Archivées · 1').count() == 1), 'Zoé archivée')
        f.locator('.chip', has_text='Archivées · 1').click()
        rows.filter(has_text='Zoé').get_by_role('button', name='Actions pour Zoé').click()
        f.locator('.menu button', has_text='Réactiver').click()
        check(until(lambda: f.locator('.toast', has_text='Zoé réactivée.').count() >= 1 and f.locator('.chip', has_text='Archivées · 0').count() == 1), 'Zoé réactivée')
        f.locator('.chip', has_text='Actives').click()

        # 4. Export et import YAML (RG_30_03).
        f.get_by_role('button', name='Exporter YAML').click()
        dlg = f.get_by_role('dialog')
        check(until(lambda: 'id: zoe' in dlg.locator('.codebox').inner_text()), 'export : fiches du serveur au format du pack')
        y = dlg.locator('.codebox').inner_text()
        check('consignes: Écris les tests' in y and 'status:' not in y and y.count('\n---') == 9, 'export : 10 fiches, consignes comprises, sans état')
        with f.expect_download() as d:
            dlg.get_by_role('button', name='Télécharger').click()
        check(d.value.suggested_filename == 'personas.yaml', 'export téléchargeable : personas.yaml')
        dlg.get_by_role('button', name='Fermer').first.click()
        f.get_by_role('button', name='Importer').click()
        dlg = f.get_by_role('dialog')
        dlg.locator('#imp').fill(MALIK + '---\nid: bad\nname: B\n')
        dlg.get_by_role('button', name='Analyser').click()
        check(until(lambda: dlg.get_by_text('ajout').count() == 1 and dlg.locator('.bad').count() == 1), 'analyse : une fiche à ajouter, une invalide')
        check(dlg.get_by_role('button', name='Appliquer').is_disabled(), 'une fiche invalide : rien n’est appliqué')
        dlg.locator('#imp').fill(MALIK)
        dlg.get_by_role('button', name='Analyser').click()
        until(lambda: dlg.locator('.bad').count() == 0 and dlg.get_by_text('ajout').count() == 1)
        dlg.get_by_role('button', name='Appliquer').click()
        check(until(lambda: f.locator('.toast', has_text='1 fiche importée.').count() >= 1 and rows.filter(has_text='Malik').count() == 1), 'import appliqué : Malik')
        quiet(f)
        f.screenshot(path=str(V.out / '1-personas.png'))

        # 5. Configuration par défaut : tout remplacer archive les autres (RG_30_02).
        f.get_by_role('button', name='Restaurer la configuration par défaut').click()
        dlg = f.get_by_role('dialog')
        check(dlg.get_by_text('Zoé').count() >= 1 and dlg.get_by_text('Malik').count() >= 1, 'restauration : les personas hors du pack sont nommées')
        dlg.get_by_role('button', name='Tout remplacer').click()
        check(until(lambda: f.locator('.toast', has_text='3 archivées').count() >= 1 and rows.count() == 8), 'tout remplacer : 3 archivées, les 8 du pack restent')
        check(f.locator('.chip', has_text='Archivées · 3').count() == 1, 'rien n’est supprimé')
        b.close()
finally:
    if runner:
        runner.close()
    V.stop()
check(not errors, 'aucune erreur dans les pages' + ('' if not errors else ' : ' + ' | '.join(errors[:4])))
sys.exit(0 if V.ok else 1)

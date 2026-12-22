# Lot S5 + W, étape 9 : releases des runners, de bout en bout, avec de vrais runners compilés (Chromium, Playwright).
# Clé de test et manifeste signé par scripts/runner-release.mjs, releases servies en local, runner 0.8.0 qui se met à
# jour seul en 0.9.0 (téléchargement, empreinte, bascule, relance, période probatoire), retour arrière demandé depuis
# l'écran, binaire défectueux refusé avant installation, version retirée, rc non promouvable, politique de mise à jour.
# Usage : python3 e2e/interface/w9_releases.py (Node 22.18+, cargo, pip install playwright websockets, playwright install chromium).
# Compile deux runners de test dans target/e2e-w9 (la première fois : quelques minutes).
import http.server
import os
import re
import shutil
import subprocess
import sys
import tempfile
import threading
from functools import partial
from pathlib import Path

from playwright.sync_api import sync_playwright

from outils import PROTOCOL, REPO, Verif, until

PWD = 'Orbite-lune-42-Cockpit'
OLD, NEW, BAD, RC = '0.8.0', '0.9.0', '0.9.1', '1.0.0-rc.1'
LINUX = 'x86_64-unknown-linux-musl'
TARGETS = [LINUX, 'aarch64-unknown-linux-musl', 'x86_64-apple-darwin', 'aarch64-apple-darwin', 'x86_64-pc-windows-msvc', 'aarch64-pc-windows-msvc']
REL_PORT = 7591

work = Path(tempfile.mkdtemp(prefix='stt-w9-'))
node = lambda *a, env=None: subprocess.run(['node', 'scripts/runner-release.mjs', *a], cwd=REPO, env={**os.environ, **(env or {})}, capture_output=True, text=True)

# 1. Clé de test, hors du dépôt, et deux runners qui l'embarquent.
key = work / 'cle' / 'test.key'
out = node('keygen', '--out', str(key))
assert out.returncode == 0, out.stderr
PUB = out.stdout.strip().splitlines()[-1]
refus = node('keygen', '--out', str(REPO / 'pack' / 'test.key'))
target_dir = REPO / 'target' / 'e2e-w9'
bins = {}
for v in (OLD, NEW):
    print(f'compilation du runner {v}…', flush=True)
    b = subprocess.run(['cargo', 'build', '-q', '-p', 'stt-runner', '--target-dir', str(target_dir)], cwd=REPO,
                       env={**os.environ, 'STT_RUNNER_VERSION': v, 'STT_RELEASE_PUBKEYS': PUB}, capture_output=True, text=True)
    assert b.returncode == 0, b.stderr[-3000:]
    bins[v] = work / f'stt-runner-{v}'
    shutil.copy2(target_dir / 'debug' / 'stt-runner', bins[v])

# 2. Releases signées, servies en local comme GitHub : <base>/runner-v<version>/…
www = work / 'www'
def release(version, linux_binary):
    src = work / f'bin-{version}'
    src.mkdir()
    for t in TARGETS:
        dst = src / f"stt-runner-{version}-{t}{'.exe' if 'windows' in t else ''}"
        shutil.copy2(linux_binary, dst) if t == LINUX else dst.write_bytes(f'binaire factice {t}'.encode())
    return node('manifest', '--dir', str(src), '--out', str(www / f'runner-v{version}'), '--version', version, '--base', f'http://127.0.0.1:{REL_PORT}',
                env={'RUNNER_SIGNING_KEY': key.read_text()})
made = [release(NEW, bins[NEW]), release(BAD, bins[NEW]), release(RC, bins[NEW])]
keys = work / 'cles.txt'
keys.write_text(f'# clé de test\n{PUB}\n')
verif = node('verify', '--dir', str(www / f'runner-v{NEW}'), '--keys', str(keys))
class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a):
        pass
httpd = http.server.ThreadingHTTPServer(('127.0.0.1', REL_PORT), partial(Quiet, directory=str(www)))
threading.Thread(target=httpd.serve_forever, daemon=True).start()

V = Verif('w9', 7590, {'STT_RUNNER_RELEASE_KEYS': PUB, 'STT_RUNNER_RELEASES_URL': f'http://127.0.0.1:{REL_PORT}'})
check, api = V.check, V.api
check(refus.returncode != 0 and 'dans le dépôt' in refus.stderr, 'keygen : refuse d’écrire la clé privée dans le dépôt')
check(all(m.returncode == 0 for m in made), 'manifestes signés pour les six cibles : ' + ' | '.join(m.stderr.strip() for m in made if m.returncode))
check(verif.returncode == 0 and 'signature valide, 6 cibles' in verif.stdout, 'verify : signature et empreintes valides')

errors = []
runner = None
run_dir = work / 'machine'
run_dir.mkdir()
exe = run_dir / 'stt-runner'
shutil.copy2(bins[OLD], exe)
version_on_disk = lambda: subprocess.run([str(exe), '--version'], capture_output=True, text=True).stdout.split()[-1]
try:
    until(lambda: api('/info'), 20)
    api('/setup', body={'email': 'fred@exemple.fr', 'name': 'Frédéric D.', 'password': PWD})
    adm = V.login('fred@exemple.fr', PWD)
    check(api('/releases', adm)['keys'] == 1, 'cockpit : une clé publique de release (STT_RUNNER_RELEASE_KEYS)')
    enr = api('/machines/enrollments', adm, {'label': 'atelier'})
    log = open(V.out / 'runner.log', 'w')
    runner = subprocess.Popen([str(exe), '--config', str(run_dir / 'config.toml'), '--server', V.base, '--join-token', enr['code'], '--name', 'atelier'],
                              env={**os.environ, 'NO_PROXY': '127.0.0.1,localhost', 'no_proxy': '127.0.0.1,localhost', 'HOME': str(run_dir)}, stdout=log, stderr=subprocess.STDOUT)
    machine = lambda: next((m for m in api('/machines', adm)['machines'] if m['name'] == 'atelier'), None)
    m = until(lambda: (x := machine()) and x['online'] and x, 30)
    check(m and m['version'] == OLD and m['target'] == LINUX and m['protocol'] == PROTOCOL and m['updates'],
          f"runner {OLD} enrôlé : cible {LINUX} (compilé en glibc, il annonce la cible publiée), protocole {PROTOCOL}, mises à jour possibles")
    uuid = m['uuid']

    with sync_playwright() as pw:
        b = pw.chromium.launch()
        p = b.new_context(viewport={'width': 1440, 'height': 1000}, color_scheme='dark').new_page()
        p.on('pageerror', lambda e: errors.append(str(e)))
        p.on('console', lambda msg: msg.type == 'error' and 'Failed to load resource' not in msg.text and errors.append(msg.text))
        p.goto(V.base + '/'); p.wait_for_timeout(500)
        p.fill('#lg-email', 'fred@exemple.fr'); p.fill('#lg-pwd', PWD); p.get_by_role('button', name='Se connecter').click()
        until(lambda: p.locator('.srv-live.en-ligne').count() == 1)
        p.goto(V.base + '/#releases'); p.wait_for_timeout(800)
        check(until(lambda: p.get_by_role('heading', name='Releases des runners').count() == 1 and p.locator('.srv-pending').count() == 0), 'écran Releases branché')
        check(p.get_by_text('Aucune clé publique de release').count() == 0, 'pas d’alerte de clé : la clé est là')
        check(p.get_by_text('Aucune version publiée').count() == 1, 'aucune version au départ')
        row = p.locator('section.card', has_text='Déploiement par machine').locator('tbody tr', has_text='atelier')
        check(row.locator('.badge', has_text='à jour').count() == 1, 'machine à jour tant que rien n’est publié')

        # 3. Publication depuis l'écran : le cockpit télécharge le manifeste et vérifie sa signature.
        p.get_by_role('button', name='Publier une version').click()
        dlg = p.get_by_role('dialog')
        dlg.locator('#rl-v').fill('0.9.9')
        dlg.get_by_role('button', name='Publier').click()
        check(until(lambda: dlg.locator('.err').count() == 1), 'version absente du dépôt de releases : erreur dans la fenêtre')
        print('     ' + dlg.locator('.err').inner_text())
        dlg.locator('#rl-v').fill(NEW)
        dlg.locator('#rl-c').select_option('stable')
        dlg.locator('#rl-n').fill('Mise à jour automatique des runners.')
        dlg.get_by_role('button', name='Publier').click()
        check(until(lambda: p.locator('.toast', has_text=f'Runner {NEW} publié en stable : signature vérifiée, 6 cibles').count() == 1), f'{NEW} publiée en stable')

        # 4. Politique immédiate : le runner reçoit l'offre, télécharge, vérifie, bascule, se relance et entre en période probatoire.
        m = until(lambda: (x := machine()) and x['version'] == NEW and x['update'] and x['update']['phase'] == 'probation' and x, 60)
        check(m, f'mise à jour poussée : la machine annonce {NEW}, en période probatoire')
        check(runner.poll() is None, 'même processus : le runner s’est relancé sur place (exec)')
        check(version_on_disk() == NEW and (run_dir / 'stt-runner.prev').exists(), f'binaire {NEW} installé, {OLD} gardée en stt-runner.prev')
        check(m and m['prev_version'] == OLD, f'version gardée annoncée au cockpit : {OLD}')
        check(until(lambda: row.locator('.badge', has_text='probatoire').count() == 1), 'écran : machine en période probatoire')
        check(row.get_by_role('button', name=f'Revenir en {OLD}').count() == 1, f'action « Revenir en {OLD} »')
        stable = p.locator('.chan', has_text='Canal stable')
        check(until(lambda: NEW in stable.inner_text() and stable.locator('.badge', has_text='1 / 1 à jour').count() == 1), 'canal stable : version et machines à jour')
        check(until(lambda: p.locator('tbody tr', has_text='Mise à jour automatique').locator('td').nth(6).inner_text() == '1'), 'versions publiées : une machine en ' + NEW)
        check(p.locator('.chan', has_text='Canal canary').locator('.badge', has_text='aucune machine').count() == 1, 'canal canary : aucune machine')
        p.get_by_role('button', name='6 cibles signées').click()
        check(p.locator('.target').count() == 6 and p.get_by_text('manifeste signé ed25519, vérifié').count() == 6, 'six cibles, manifeste signé')
        check(p.locator('.target', has_text='Linux x86_64').count() + p.locator('.target', has_text=LINUX).count() >= 1, 'cible Linux x86_64 détaillée')
        until(lambda: p.locator('.toast').count() == 0, 8)
        p.screenshot(path=str(V.out / '1-releases.png'))
        p.locator('section.card', has_text='Déploiement par machine').scroll_into_view_if_needed()
        p.screenshot(path=str(V.out / '2-probatoire.png'))

        # 5. Retour arrière depuis l'écran : drain, binaire précédent, relance ; la version n'est plus reproposée d'office.
        row.get_by_role('button', name=f'Revenir en {OLD}').click()
        p.get_by_role('dialog').get_by_role('button', name=f'Revenir en {OLD}').click()
        m = until(lambda: (x := machine()) and x['version'] == OLD and x['online'] and x['update'] and x['update']['phase'] == 'rolled_back' and x, 60)
        check(m, f'retour arrière : la machine annonce {OLD}')
        check(version_on_disk() == OLD and runner.poll() is None, f'binaire {OLD} réinstallé, même processus')
        check(m and m['blocked_version'] == NEW, f'{NEW} écartée pour cette machine')
        n = until(lambda: next((x for x in api('/notifications', adm)['notifications'] if 'est revenue' in x['title']), None))
        check(n and n['level'] == 'warn' and 'demandé depuis le cockpit' in n['text'], 'notification : retour arrière demandé, pas un échec')
        check(not any('publié' in x['title'] for x in api('/notifications', adm)['notifications']), 'pas de notification à l’auteur de la publication')
        check(until(lambda: row.locator('.badge', has_text=f'revenue, {NEW} écartée').count() == 1), 'écran : machine revenue, version écartée')
        p.wait_for_timeout(1500)
        check(machine()['version'] == OLD, f'{NEW} pas reproposée d’office')

        # 6. Politique manuelle (écran), puis binaire défectueux : refusé avant installation.
        p.get_by_role('button', name='Manuelle').click()
        check(until(lambda: api('/releases', adm)['policy']['window'] == 'manuel'), 'fenêtre de mise à jour : manuelle, côté serveur')
        api('/releases', adm, {'version': BAD, 'channel': 'stable', 'notes': 'binaire qui annonce une autre version'})
        check(until(lambda: row.locator('.badge', has_text='en retard').count() == 1) and machine()['version'] == OLD, f'{BAD} publiée : machine en retard, rien de poussé (manuel)')
        row.get_by_role('button', name='Mettre à jour').click()
        m = until(lambda: (x := machine()) and x['update'] and x['update']['phase'] == 'failed' and x, 60)
        check(m and f'au lieu de {BAD}' in (m['update'].get('error') or ''), 'binaire défectueux refusé : ' + ((m or {}).get('update') or {}).get('error', '—'))
        check(version_on_disk() == OLD and runner.poll() is None and not (run_dir / '.stt-runner.new').exists(), f'rien installé : toujours {OLD}, fichier téléchargé effacé')
        check(until(lambda: row.locator('.badge', has_text='échec').count() == 1 and row.get_by_text(f'au lieu de {BAD}').count() == 1), 'écran : échec, avec sa raison')
        until(lambda: p.locator('.toast').count() == 0, 8)
        p.locator('section.card', has_text='Déploiement par machine').scroll_into_view_if_needed()
        p.screenshot(path=str(V.out / '3-echec.png'))

        # 7. Retrait de la version : le canal revient à la précédente.
        p.get_by_role('button', name=f'Actions pour {BAD}').click()
        p.get_by_role('menuitem', name='Retirer la version').click()
        p.get_by_role('dialog').get_by_role('button', name='Retirer').click()
        check(until(lambda: api('/releases', adm)['channels']['stable'] == NEW), f'{BAD} retirée : le canal stable revient en {NEW}')
        check(until(lambda: p.locator('tbody tr', has_text=BAD).locator('.badge', has_text='retirée').count() == 1), 'écran : version retirée')

        # 8. Une rc en canary ne se promeut pas en stable.
        api('/releases', adm, {'version': RC, 'channel': 'canary', 'notes': 'candidate'})
        promote = p.get_by_role('button', name='Promouvoir en stable')
        check(until(lambda: RC in p.locator('.chan', has_text='Canal canary').inner_text()) and promote.is_disabled() and 'rc' in (promote.get_attribute('title') or ''),
              'rc en canary : promotion bloquée, avec la raison')
        b.close()
    check(not errors, 'aucune erreur JavaScript' + (' : ' + ' | '.join(errors[:3]) if errors else ''))
finally:
    if runner:
        runner.terminate()
    httpd.shutdown()
    V.stop()
    shutil.rmtree(work, ignore_errors=True)
print('\n' + ('TOUT EST OK' if V.ok else 'DES CONTRÔLES ÉCHOUENT') + f' — captures dans {V.out}')
sys.exit(0 if V.ok else 1)

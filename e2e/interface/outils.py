# Outils des vérifications de l'interface : serveur du dépôt, appels à l'API, attente, et runner simulé.
import asyncio
import json
import os
import re
import subprocess
import tempfile
import threading
import time
import urllib.request
from pathlib import Path

import websockets

REPO = Path(__file__).resolve().parents[2]
PROTOCOL = int(re.search(r'PROTOCOL_VERSION = (\d+)', (REPO / 'server/src/protocol.ts').read_text()).group(1))


class Verif:
    """Compte les contrôles et lance le serveur du dépôt sur un port et un dossier de données à part."""

    def __init__(self, name, port, env=None):
        self.base = f'http://127.0.0.1:{port}'
        self.out = Path(tempfile.gettempdir()) / f'stt-{name}'
        self.out.mkdir(exist_ok=True)
        self.data = tempfile.mkdtemp(prefix=f'stt-{name}-')
        self.ok = True
        self.env = {**os.environ, 'STT_PORT': str(port), 'STT_DATA_DIR': self.data, 'STT_ALLOW_FILE_REPOS': '1', **(env or {})}
        (self.out / 'serveur.log').write_text('')
        self.start()

    def start(self):
        """(Re)lance le serveur sur le même port et les mêmes données."""
        self.srv = subprocess.Popen(['node', 'server/src/main.ts'], cwd=REPO, env=self.env,
                                    stdout=open(self.out / 'serveur.log', 'a'), stderr=subprocess.STDOUT)

    def halt(self):
        """Arrête le serveur sans effacer ses données."""
        self.srv.terminate()
        try:
            self.srv.wait(10)
        except subprocess.TimeoutExpired:
            self.srv.kill()

    def check(self, cond, label):
        print(('OK   ' if cond else 'ÉCHEC ') + label, flush=True)
        self.ok = self.ok and bool(cond)

    def api(self, path, token=None, body=None, method=None):
        req = urllib.request.Request(self.base + '/api/v1' + path, method=method or ('POST' if body is not None else 'GET'),
                                     data=None if body is None else json.dumps(body).encode(),
                                     headers={'content-type': 'application/json', **({'authorization': 'Bearer ' + token} if token else {})})
        with urllib.request.urlopen(req, timeout=10) as r:
            t = r.read()
            return json.loads(t) if t else None

    def login(self, email, pwd):
        return self.api('/auth/login', body={'email': email, 'password': pwd})['token']

    def stop(self):
        import shutil
        self.srv.terminate()
        shutil.rmtree(self.data, ignore_errors=True)


def until(fn, t=10):
    end = time.time() + t
    while time.time() < end:
        try:
            v = fn()
            if v:
                return v
        except Exception:
            pass
        time.sleep(0.2)
    return None


class FakeRunner:
    """Runner simulé : il répond comme le vrai protocole (hello, battements, run.event, run.ended) ; les réponses viennent du test."""

    def __init__(self, base, token, uuid, providers, slots=8, name='runner-e2e', down=(), models=None, workdir=''):
        self.loop = asyncio.new_event_loop()
        threading.Thread(target=self.loop.run_forever, daemon=True).start()
        self.lock = threading.Condition()
        self.inbox = []
        self.running = set()
        self.seq = {}
        # Réponses automatiques : (prédicat sur run.start, fonction qui rend (texte, structured)) ; ces exécutions ne vont pas dans la boîte.
        self.auto = []
        # Dossier du runner, comme l'annonce le vrai (None : runner plus ancien, qui ne l'annonce pas).
        self.workdir = f'~/.stt-cockpit/runners/{name}' if workdir == '' else workdir
        self.run(self._connect(base.replace('http', 'ws') + '/ws/runner', token, uuid, providers, slots, name, down, models or {}))

    def run(self, coro, t=10):
        return asyncio.run_coroutine_threadsafe(coro, self.loop).result(t)

    async def _connect(self, url, token, uuid, providers, slots, name, down, models):
        self.ws = await websockets.connect(url, additional_headers={'authorization': 'Bearer ' + token})
        # `down` : moteurs que la sonde du runner trouve indisponibles.
        # `models` : modèles que la sonde annonce, par moteur (RG_30_16).
        probes = [{'provider': p, 'ok': True, 'version': '1', 'models': models.get(p, []), 'error': None} for p in providers]
        probes += [{'provider': p, 'ok': False, 'version': None, 'models': [], 'error': 'commande introuvable'} for p in down]
        await self.ws.send(json.dumps({'type': 'hello', 'protocol': PROTOCOL, 'uuid': uuid, 'name': name, 'version': '0.1.0', 'os': 'linux', 'arch': 'x86_64',
                                       'labels': [], 'slots': slots, 'harnesses': probes,
                                       'git': '2.43.0', 'workdir': self.workdir}))
        while True:
            m = json.loads(await self.ws.recv())
            if m['type'] == 'welcome':
                break
        self.loop.create_task(self._read())
        self.loop.create_task(self._beat(max(0.2, m['heartbeat_s'] / 2)))

    async def _beat(self, every):
        try:
            while True:
                await asyncio.sleep(every)
                await self.ws.send(json.dumps({'type': 'heartbeat', 'running': sorted(self.running)}))
        except websockets.ConnectionClosed:
            pass

    async def _read(self):
        try:
            await self._read_loop()
        except websockets.ConnectionClosed:
            # Coupé par le serveur (machine révoquée) ou par le test : le runner simulé s'arrête.
            pass

    async def _read_loop(self):
        async for raw in self.ws:
            m = json.loads(raw)
            if m['type'] == 'run.start':
                self.running.add(m['run_id'])
            if m['type'] == 'run.cancel' and m['run_id'] in self.running:
                # Le vrai runner tue le CLI et rend la main : exécution interrompue.
                await self.ws.send(json.dumps(self._ended(m['run_id'], '', 'cancelled')))
            auto = next((f for p, f in self.auto if m['type'] == 'run.start' and p(m)), None)
            if auto:
                text, structured = auto(m)
                await self.ws.send(json.dumps(self._ended(m['run_id'], text, 'done', structured)))
                continue
            with self.lock:
                self.inbox.append(m)
                self.lock.notify_all()

    def next(self, pred, t=10):
        end = time.time() + t
        with self.lock:
            while True:
                for i, m in enumerate(self.inbox):
                    if pred(m):
                        return self.inbox.pop(i)
                left = end - time.time()
                if left <= 0:
                    raise TimeoutError('runner : rien reçu')
                self.lock.wait(left)

    def start(self, persona, match=None, t=10):
        return self.next(lambda m: m['type'] == 'run.start' and m['persona_id'] == persona and (match is None or match in m['prompt']), t)

    def text(self, run_id, text):
        n = self.seq[run_id] = self.seq.get(run_id, 0) + 1
        self.run(self.ws.send(json.dumps({'type': 'run.event', 'run_id': run_id, 'seq': n, 'kind': 'text', 'data': text})))

    def _ended(self, run_id, text, status='done', structured=None, git=None, usage=None, cost=None, ms=4200):
        self.running.discard(run_id)
        return {'type': 'run.ended', 'run_id': run_id, 'status': status, 'session_id': 's-' + run_id, 'text': text,
                'usage': {'input': 1200, 'cached_input': 0, 'cache_write': 0, 'output': 300, 'reasoning': 0, **(usage or {})}, 'wall_ms': ms, 'cost_usd': cost,
                'error': 'échec simulé' if status == 'error' else None, 'structured': structured, 'git': git}

    def end(self, run_id, text, structured=None, status='done', git=None, usage=None, cost=None, ms=4200):
        """Fin d'une exécution ; `usage`, `cost` (coût rapporté par le CLI, None : non rapporté) et `ms` : sa consommation."""
        self.run(self.ws.send(json.dumps(self._ended(run_id, text, status, structured, git, usage, cost, ms))))

    def report(self, run_id, code, git=None, review=None, status='done'):
        """Fin d'une tâche de plan : rapport conforme en sortie structurée, et bilan git de l'exécution."""
        rep = {'task_id': code, 'status': status, 'summary': f'{code} : livré.', 'files_changed': (git or {}).get('files', []),
               'tests': [{'command': 'cargo test', 'result': 'passed', 'details': None}], 'decisions': [], 'open_questions': [], 'handoffs': [], 'next_steps': [], 'review': review}
        self.end(run_id, json.dumps(rep), rep, 'done', git)

    @staticmethod
    def git(branch, files, commits=1, head='abc1234'):
        return {'branch': branch, 'head': head, 'base': 'base000', 'commits': commits, 'files': files, 'committed': True, 'pushed': True, 'rejected': [], 'conflicts': [], 'error': None}

    def merge_request(self, t=10):
        return self.next(lambda m: m['type'] == 'merge.request', t)

    def merge_result(self, req_id, status, head=None, conflicts=(), output=''):
        self.run(self.ws.send(json.dumps({'type': 'merge.result', 'req_id': req_id, 'status': status, 'head': head, 'conflicts': list(conflicts), 'output': output})))

    def repo_init(self, t=10):
        """Premier commit d'un nouveau projet demandé par le serveur (protocole 4)."""
        return self.next(lambda m: m['type'] == 'repo.init', t)

    def repo_init_result(self, req_id, status, head=None, output=''):
        self.run(self.ws.send(json.dumps({'type': 'repo.init.result', 'req_id': req_id, 'status': status, 'head': head, 'output': output})))

    def lead(self, run_id, reply, plan=None):
        """Réponse de la cheffe de projet en sortie structurée native : `reply` montré dans le fil, `plan` enregistré proposé."""
        out = {'reply': reply, 'plan': plan}
        self.end(run_id, json.dumps(out, ensure_ascii=False), out)

    def close(self):
        try:
            self.run(self.ws.close(), 3)
        except Exception:
            pass

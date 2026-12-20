// Outils partagés des tests de bout en bout : client HTTP, runner simulé, comptes.
import { WebSocket } from 'ws';
import { PROTOCOL_VERSION } from '../src/protocol.ts';

export const PWD = 'Un-mot-de-passe-solide-42';

export function client(base: string) {
  return async (path: string, init: { method?: string; token?: string; body?: unknown } = {}) => {
    const res = await fetch(base + path, {
      method: init.method ?? (init.body ? 'POST' : 'GET'),
      headers: { 'content-type': 'application/json', ...(init.token ? { authorization: `Bearer ${init.token}` } : {}) },
      body: init.body ? JSON.stringify(init.body) : undefined,
    });
    const text = await res.text();
    return { status: res.status, json: text ? JSON.parse(text) : null };
  };
}

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Runner simulé : garde tous les messages reçus, pour qu'on puisse les attendre sans en perdre. */
export class FakeRunner {
  ws: WebSocket;
  uuid: string;
  inbox: any[] = [];
  waiters: Array<{ pred: (m: any) => boolean; resolve: (m: any) => void }> = [];
  /** Jeton de machine reçu à l'enrôlement (pour se reconnecter). */
  machineToken: string | null = null;
  /** Exécutions en cours, déclarées à chaque battement comme le ferait le vrai runner (RG_35_05). */
  running = new Set<string>();
  private beat: ReturnType<typeof setInterval> | null = null;
  constructor(ws: WebSocket, uuid: string) {
    this.ws = ws;
    this.uuid = uuid;
    ws.on('close', () => this.beat && clearInterval(this.beat));
    ws.on('message', (raw) => {
      const m = JSON.parse(raw.toString());
      if (m.type === 'run.start') this.running.add(m.run_id);
      if (m.type === 'welcome') {
        this.machineToken = m.machine_token;
        this.beat = setInterval(() => this.ws.readyState === 1 && this.ws.send(JSON.stringify({ type: 'heartbeat', running: [...this.running] })), Math.max(100, (m.heartbeat_s * 1000) / 2));
        this.beat.unref();
      }
      const w = this.waiters.find((x) => x.pred(m));
      if (w) {
        this.waiters.splice(this.waiters.indexOf(w), 1);
        w.resolve(m);
      } else this.inbox.push(m);
    });
  }

  next(pred: (m: any) => boolean, ms = 4000): Promise<any> {
    const i = this.inbox.findIndex(pred);
    if (i >= 0) return Promise.resolve(this.inbox.splice(i, 1)[0]);
    return new Promise((resolve, reject) => {
      const w = { pred, resolve };
      this.waiters.push(w);
      setTimeout(() => {
        const k = this.waiters.indexOf(w);
        if (k >= 0) {
          this.waiters.splice(k, 1);
          reject(new Error(`délai dépassé (${this.uuid})`));
        }
      }, ms);
    });
  }

  /** Prochain run.start d'une persona, dont le prompt contient `match` s'il est donné. */
  start(persona: string, match?: string | RegExp, ms = 4000): Promise<any> {
    const ok = (p: string) => match === undefined || (typeof match === 'string' ? p.includes(match) : match.test(p));
    return this.next((m) => m.type === 'run.start' && m.persona_id === persona && ok(m.prompt), ms);
  }

  starts(): any[] {
    return this.inbox.filter((m) => m.type === 'run.start');
  }

  /** Bilan git simulé d'une exécution en mode branche. */
  static git(o: Partial<Record<string, unknown>> = {}) {
    return { branch: null, head: 'abc123', base: 'base000', commits: 1, files: ['src/a.rs'], committed: true, pushed: true, rejected: [], conflicts: [], error: null, ...o };
  }

  end(
    runId: string,
    text: string,
    opts: { status?: string; session?: string; usage?: Partial<Record<string, number>>; structured?: unknown; git?: unknown; cost?: number | null; ms?: number } = {},
  ) {
    this.running.delete(runId);
    this.ws.send(
      JSON.stringify({
        type: 'run.ended',
        run_id: runId,
        status: opts.status ?? 'done',
        session_id: opts.session ?? `s-${runId}`,
        text,
        usage: { input: 100, cached_input: 0, cache_write: 0, output: 50, reasoning: 0, ...opts.usage },
        wall_ms: opts.ms ?? 1000,
        cost_usd: opts.cost === undefined ? 0.01 : opts.cost,
        error: opts.status === 'error' ? 'échec simulé' : null,
        structured: opts.structured ?? null,
        git: opts.git ?? null,
      }),
    );
  }

  /** Prochaine demande de fusion envoyée à ce runner. */
  mergeRequest(ms = 4000): Promise<any> {
    return this.next((m) => m.type === 'merge.request', ms);
  }

  mergeResult(reqId: string, status: string, o: { head?: string; conflicts?: string[]; output?: string } = {}) {
    this.ws.send(JSON.stringify({ type: 'merge.result', req_id: reqId, status, head: o.head ?? null, conflicts: o.conflicts ?? [], output: o.output ?? '' }));
  }
}

/** Runner simulé connecté ; `token` : jeton d'enrôlement (`sttj_…`) ou jeton de machine pour une reconnexion. */
export async function connectRunner(
  wsBase: string,
  token: string,
  uuid: string,
  providers: string[] = ['ollama'],
  slots = 1,
  git: string | null = '2.43.0',
  /** Lot S5 : ce que le hello annonce de plus (version, cible, clé de release, version gardée, protocole). */
  more: { version?: string; target?: string; updates?: boolean; prev_version?: string | null; protocol?: number; models?: Record<string, string[]> } = {},
): Promise<FakeRunner> {
  const ws = new WebSocket(`${wsBase}/ws/runner`, { headers: { authorization: `Bearer ${token}` } });
  await new Promise((r, j) => {
    ws.once('open', r);
    ws.once('error', j);
  });
  const runner = new FakeRunner(ws, uuid);
  ws.send(
    JSON.stringify({
      type: 'hello',
      protocol: more.protocol ?? PROTOCOL_VERSION,
      uuid,
      name: `runner-${uuid.slice(0, 4)}`,
      version: more.version ?? '0.1.0',
      os: 'linux',
      arch: 'x86_64',
      labels: [],
      slots,
      harnesses: providers.map((provider) => ({ provider, ok: true, version: '1', models: more.models?.[provider] ?? [], error: null })),
      git,
      target: more.target,
      updates: more.updates,
      prev_version: more.prev_version ?? null,
    }),
  );
  await runner.next((m) => m.type === 'welcome');
  return runner;
}

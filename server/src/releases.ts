// Releases des runners (lot S5, RG_23_02 à RG_23_07 ; écran 15, RG_15_01 à RG_15_25).
//
// La CI publie une release signée sur GitHub (runner-v<version> : six binaires, manifest.json et manifest.json.sig).
// Le cockpit l'importe dans un canal après avoir vérifié la signature avec les clés publiques du pack, puis la propose
// aux machines selon la politique de mise à jour : canal ou épinglage de chaque machine, fenêtre, drain, période
// probatoire. Le runner revérifie tout avec ses propres clés : un cockpit compromis ne peut pas pousser un binaire non
// signé (RG_23_05). Une machine qui recule (échec, retour arrière) n'est plus relancée d'office vers cette version.
import { createPublicKey, verify } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { type Db, json, now, parse } from './db.ts';
import type { Hub } from './hub.ts';
import type { MachineRow, Machines } from './machines.ts';
import type { Notifications } from './notifications.ts';
import { Problem } from './projects.ts';
import { PROTOCOL_MIN, PROTOCOL_VERSION, type RunnerToServer } from './protocol.ts';

/** RG_15_16 : Linux, macOS et Windows, en x86_64 et arm64 (RG_23_01). */
export const TARGETS = [
  'x86_64-unknown-linux-musl',
  'aarch64-unknown-linux-musl',
  'x86_64-apple-darwin',
  'aarch64-apple-darwin',
  'x86_64-pc-windows-msvc',
  'aarch64-pc-windows-msvc',
] as const;

export interface Policy {
  /** RG_15_08 : coupé, chaque machine se met à jour à la main. */
  auto: boolean;
  /** RG_15_09 : immédiate, heures creuses (22 h – 6 h, heure du serveur) ou manuelle. */
  window: 'immediat' | 'creuses' | 'manuel';
  /** RG_15_10 : la machine termine ses exécutions avant de changer de binaire. */
  drain: boolean;
  /** RG_15_12 : période probatoire, en minutes. */
  probation_min: 5 | 10 | 30;
}

export const DEFAULT_POLICY: Policy = { auto: true, window: 'immediat', drain: true, probation_min: 10 };
/** Drain : au plus 30 minutes, puis les exécutions restantes sont arrêtées proprement (RG_23_04). */
export const DRAIN_TIMEOUT_S = 1800;
/** Au-delà, une mise à jour sans nouvelles est tenue pour échouée. */
const STALE_MS = DRAIN_TIMEOUT_S * 1000 + 15 * 60_000;
const ACTIVE = ['offered', 'draining', 'downloading', 'installing', 'rollback'];

export interface UpdateState {
  /** offered | draining | downloading | installing | probation | done | failed | rolled_back | rollback */
  phase: string;
  version: string;
  from: string | null;
  at: number;
  error: string | null;
  until: number | null;
  /** Retour arrière demandé depuis le cockpit (RG_15_25), et non tombé en période probatoire. */
  asked?: boolean;
}

interface TargetFile {
  url: string;
  sha256: string;
  size: number;
}

interface Manifest {
  format: number;
  version: string;
  protocol: number;
  targets: Record<string, TargetFile>;
}

export interface ReleaseView {
  version: string;
  channel: 'stable' | 'canary';
  status: 'active' | 'remplacee' | 'retiree';
  notes: string;
  protocol: number;
  created_at: number;
  created_by: string | null;
  promoted_at: number | null;
  targets: Array<{ target: string; url: string; sha256: string; size: number }>;
  machines: number;
}

// ---- versions -----------------------------------------------------------------------------------------------------------

const SEMVER = /^(\d{1,4})\.(\d{1,4})\.(\d{1,4})(?:-rc\.(\d{1,4}))?$/;

/** RG_15_13 : 1.2.3 ou 1.2.3-rc.4. */
export function semver(v: string): [number, number, number, number] | null {
  const m = SEMVER.exec(v);
  return m ? [+m[1], +m[2], +m[3], m[4] === undefined ? Infinity : +m[4]] : null;
}

/** Comparaison de deux versions : une version finale passe après ses rc. */
export function cmpVersion(a: string, b: string): number {
  const x = semver(a), y = semver(b);
  if (!x || !y) return a.localeCompare(b);
  for (let i = 0; i < 4; i++) if (x[i] !== y[i]) return x[i] < y[i] ? -1 : 1;
  return 0;
}

const isRc = (v: string) => /-rc\.\d+$/.test(v);

// ---- signature ----------------------------------------------------------------------------------------------------------

const SPKI_ED25519 = Buffer.from('302a300506032b6570032100', 'hex');

/** Clés publiques ed25519 du pack (RG_23_08), plus `STT_RUNNER_RELEASE_KEYS` (base64, séparées par des virgules). */
export function releaseKeys(packDir: string, extra = process.env.STT_RUNNER_RELEASE_KEYS ?? ''): Buffer[] {
  let text = '';
  try {
    text = readFileSync(join(packDir, 'config', 'runner-release-keys.txt'), 'utf8');
  } catch {
    /* pas de fichier : aucune clé */
  }
  return [...text.split('\n'), ...extra.split(',')]
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith('#'))
    .map((l) => Buffer.from(l, 'base64'))
    .filter((b) => b.length === 32);
}

export function verifySignature(manifest: string, signatureB64: string, keys: Buffer[]): boolean {
  const sig = Buffer.from(signatureB64.trim(), 'base64');
  if (sig.length !== 64) return false;
  return keys.some((k) => {
    try {
      return verify(null, Buffer.from(manifest, 'utf8'), createPublicKey({ key: Buffer.concat([SPKI_ED25519, k]), format: 'der', type: 'spki' }), sig);
    } catch {
      return false;
    }
  });
}

// ---- releases -----------------------------------------------------------------------------------------------------------

export class Releases {
  db: Db;
  hub: Hub;
  machines: Machines;
  notes: Notifications;
  packDir: string;
  /** Adresse des releases : `<base>/runner-v<version>/manifest.json` (GitHub, ou un miroir). */
  baseUrl: string;
  /** Horloge de la fenêtre de mise à jour (remplaçable dans les tests). */
  clock: () => number = now;
  private timer: NodeJS.Timeout;

  constructor(db: Db, hub: Hub, machines: Machines, notes: Notifications, packDir: string, baseUrl: string) {
    this.db = db;
    this.hub = hub;
    this.machines = machines;
    this.notes = notes;
    this.packDir = packDir;
    this.baseUrl = baseUrl.replace(/\/+$/, '');
    // Fenêtre des heures creuses, mises à jour sans nouvelles : un coup d'œil par minute.
    this.timer = setInterval(() => this.tick(), 60_000);
    this.timer.unref();
  }

  stop(): void {
    clearInterval(this.timer);
  }

  keys(): Buffer[] {
    return releaseKeys(this.packDir);
  }

  private setting(key: string): string | null {
    return (this.db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as { value: string } | undefined)?.value ?? null;
  }

  private put(key: string, value: string | null): void {
    if (value === null) this.db.prepare('DELETE FROM settings WHERE key = ?').run(key);
    else this.db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, value);
  }

  policy(): Policy {
    return { ...DEFAULT_POLICY, ...parse<Partial<Policy>>(this.setting('releases.policy'), {}) };
  }

  setPolicy(p: Partial<Policy>): Policy {
    const cur = this.policy();
    if (p.auto !== undefined && typeof p.auto !== 'boolean') throw new Problem(400, 'invalid', 'auto : vrai ou faux.');
    if (p.window !== undefined && !['immediat', 'creuses', 'manuel'].includes(p.window)) throw new Problem(400, 'invalid', 'Fenêtre : immediat, creuses ou manuel.');
    if (p.drain !== undefined && typeof p.drain !== 'boolean') throw new Problem(400, 'invalid', 'drain : vrai ou faux.');
    if (p.probation_min !== undefined && ![5, 10, 30].includes(p.probation_min)) throw new Problem(400, 'invalid', 'Période probatoire : 5, 10 ou 30 minutes.');
    const next: Policy = { auto: p.auto ?? cur.auto, window: p.window ?? cur.window, drain: p.drain ?? cur.drain, probation_min: p.probation_min ?? cur.probation_min };
    this.put('releases.policy', JSON.stringify(next));
    this.changed();
    this.tick();
    return next;
  }

  channels(): { stable: string | null; canary: string | null } {
    return { stable: this.setting('releases.stable'), canary: this.setting('releases.canary') };
  }

  private row(version: string): (Record<string, unknown> & { manifest: string; signature: string; channel: string; status: string }) | null {
    return (this.db.prepare('SELECT * FROM runner_releases WHERE version = ?').get(version) as never) ?? null;
  }

  list(): ReleaseView[] {
    const rows = this.db.prepare('SELECT * FROM runner_releases ORDER BY created_at DESC').all() as Array<Record<string, unknown>>;
    const counts = new Map<string, number>();
    for (const m of this.machines.list()) if (m.version) counts.set(m.version, (counts.get(m.version) ?? 0) + 1);
    return rows
      .map((r) => {
        const m = parse<Manifest>(r.manifest as string, { format: 0, version: '', protocol: 0, targets: {} });
        return {
          version: r.version as string,
          channel: r.channel as 'stable' | 'canary',
          status: r.status as ReleaseView['status'],
          notes: (r.notes as string) ?? '',
          protocol: r.protocol as number,
          created_at: r.created_at as number,
          created_by: (r.created_by as string) ?? null,
          promoted_at: (r.promoted_at as number) ?? null,
          targets: TARGETS.filter((t) => m.targets[t]).map((t) => ({ target: t, ...m.targets[t] })),
          machines: counts.get(r.version as string) ?? 0,
        };
      })
      .sort((a, b) => cmpVersion(b.version, a.version));
  }

  /** Vue de l'écran : canaux, politique, clés, adresse des releases, versions publiées. */
  view() {
    return { channels: this.channels(), policy: this.policy(), keys: this.keys().length, releases_url: this.baseUrl, targets: TARGETS, releases: this.list() };
  }

  /** Lit et vérifie un manifeste signé (RG_15_14, RG_15_17). */
  checkManifest(version: string, manifest: string, signature: string): Manifest {
    const keys = this.keys();
    if (!keys.length) throw new Problem(409, 'no_keys', 'Aucune clé publique de release : ajoute-la dans pack/config/runner-release-keys.txt (docs/runner-releases.md).');
    if (!verifySignature(manifest, signature, keys)) throw new Problem(400, 'bad_signature', `Signature du manifeste de ${version} invalide : publication refusée.`);
    let m: Manifest;
    try {
      m = JSON.parse(manifest) as Manifest;
    } catch {
      throw new Problem(400, 'invalid', 'Manifeste illisible.');
    }
    if (m.format !== 1 || m.version !== version) throw new Problem(400, 'invalid', `Le manifeste signé est celui de ${m.version}, pas de ${version}.`);
    if (!Number.isInteger(m.protocol) || m.protocol < PROTOCOL_MIN || m.protocol > PROTOCOL_VERSION) {
      throw new Problem(400, 'protocol', `Le runner ${version} parle le protocole ${m.protocol} ; ce serveur sert les protocoles ${PROTOCOL_MIN} à ${PROTOCOL_VERSION}. Mets le serveur à jour d'abord.`);
    }
    const missing = TARGETS.filter((t) => {
      const f = m.targets?.[t];
      return !f || !/^https?:\/\//.test(f.url) || !/^[0-9a-f]{64}$/i.test(f.sha256) || !(f.size > 0);
    });
    if (missing.length) throw new Problem(400, 'targets', `Publication refusée sans les six binaires signés : ${missing.join(', ')} manque${missing.length > 1 ? 'nt' : ''}.`);
    return m;
  }

  /** Télécharge le manifeste de la release et sa signature (`<base>/runner-v<version>/manifest.json[.sig]`). */
  async fetchRelease(version: string): Promise<{ manifest: string; signature: string }> {
    const base = `${this.baseUrl}/runner-v${version}`;
    const get = async (file: string) => {
      let res: Response;
      try {
        res = await fetch(`${base}/${file}`, { redirect: 'follow', signal: AbortSignal.timeout(20_000) });
      } catch (e) {
        throw new Problem(502, 'unreachable', `Release injoignable (${base}/${file}) : ${(e as Error).message}`);
      }
      if (res.status === 404) throw new Problem(404, 'not_found', `Pas de release runner-v${version} à ${this.baseUrl} (${file} absent). La CI l'a-t-elle publiée ?`);
      if (!res.ok) throw new Problem(502, 'unreachable', `${base}/${file} : HTTP ${res.status}.`);
      const text = await res.text();
      if (text.length > 256_000) throw new Problem(413, 'too_large', `${file} trop gros.`);
      return text;
    };
    const [manifest, signature] = [await get('manifest.json'), await get('manifest.json.sig')];
    return { manifest, signature };
  }

  /** RG_15_13, RG_15_14 : publie une version importée dans un canal. */
  async publish(userId: string, body: { version?: string; channel?: string; notes?: string }): Promise<ReleaseView> {
    const version = String(body.version ?? '').trim();
    const channel = body.channel === 'stable' ? 'stable' : body.channel === 'canary' ? 'canary' : null;
    if (!semver(version)) throw new Problem(400, 'invalid', 'Version au format 1.2.3 ou 1.2.3-rc.4.');
    if (!channel) throw new Problem(400, 'invalid', 'Canal : stable ou canary.');
    if (this.row(version)) throw new Problem(409, 'exists', `La version ${version} est déjà publiée.`);
    if (channel === 'stable' && isRc(version)) throw new Problem(400, 'invalid', 'Une version rc ne part pas directement en stable : publie-la en canary.');
    const cur = this.channels()[channel];
    if (cur && cmpVersion(version, cur) <= 0) throw new Problem(400, 'invalid', `Doit être plus récente que ${cur} (canal ${channel}).`);
    const notes = String(body.notes ?? '').trim();
    if (notes.length > 2000) throw new Problem(413, 'too_large', 'Notes : 2 000 caractères au plus.');
    const { manifest, signature } = await this.fetchRelease(version);
    const m = this.checkManifest(version, manifest, signature);
    this.db.prepare("UPDATE runner_releases SET status = 'remplacee' WHERE channel = ? AND status = 'active'").run(channel);
    this.db
      .prepare('INSERT INTO runner_releases (version, channel, status, notes, manifest, signature, protocol, created_at, created_by) VALUES (?,?,?,?,?,?,?,?,?)')
      .run(version, channel, 'active', notes, manifest, signature.trim(), m.protocol, now(), userId);
    this.put(`releases.${channel}`, version);
    // Les autres admins : l'auteur voit déjà le résultat à l'écran.
    this.notes.notify(this.notes.admins().filter((id) => id !== userId), {
      kind: 'release.publiee',
      level: 'good',
      title: `Runner ${version} publié`,
      text: `Canal ${channel} ; déploiement selon la politique de mise à jour.`,
      link: { screen: 'releases' },
    });
    this.changed();
    this.tick();
    return this.list().find((r) => r.version === version)!;
  }

  /** RG_15_04 : la version canary, finale et plus récente que la stable, devient la stable (mêmes binaires signés). */
  promote(): ReleaseView {
    const { stable, canary } = this.channels();
    if (!canary) throw new Problem(409, 'state', 'Aucune version en canary.');
    if (isRc(canary)) throw new Problem(409, 'rc', `${canary} est une rc : publie la version finale (la CI la signe sous son numéro), puis promeus-la.`);
    if (stable && cmpVersion(canary, stable) <= 0) throw new Problem(409, 'state', `${canary} n'est pas plus récente que la stable (${stable}).`);
    this.db.prepare("UPDATE runner_releases SET status = 'remplacee' WHERE channel = 'stable' AND status = 'active'").run();
    this.db.prepare("UPDATE runner_releases SET channel = 'stable', status = 'active', promoted_at = ? WHERE version = ?").run(now(), canary);
    this.put('releases.stable', canary);
    this.changed();
    this.tick();
    return this.list().find((r) => r.version === canary)!;
  }

  /**
   * RG_15_18 : retire une version. Si c'est la courante d'un canal, le canal revient à la précédente ; les machines
   * qui l'ont reviennent à leur `.prev` quand c'est cette version, sinon reçoivent la version du canal.
   */
  yank(version: string, by?: string): { release: ReleaseView; channels: { stable: string | null; canary: string | null } } {
    const r = this.row(version);
    if (!r) throw new Problem(404, 'not_found', 'Version inconnue.');
    if (r.status === 'retiree') throw new Problem(409, 'state', 'Version déjà retirée.');
    const ch = this.channels();
    const usable = (pred: (x: ReleaseView) => boolean) => this.list().filter((x) => x.version !== version && x.status !== 'retiree' && cmpVersion(x.version, version) < 0 && pred(x))[0]?.version ?? null;
    const next = { ...ch };
    if (ch.stable === version) {
      next.stable = usable((x) => x.channel === 'stable');
      if (!next.stable) throw new Problem(409, 'no_previous', 'Aucune version stable précédente vers laquelle revenir.');
    }
    if (ch.canary === version) next.canary = usable(() => true) ?? next.stable;
    this.db.prepare("UPDATE runner_releases SET status = 'retiree' WHERE version = ?").run(version);
    for (const c of ['stable', 'canary'] as const) {
      if (next[c] !== ch[c]) {
        this.put(`releases.${c}`, next[c]);
        if (next[c]) this.db.prepare("UPDATE runner_releases SET status = 'active' WHERE version = ? AND status = 'remplacee'").run(next[c]);
      }
    }
    this.db.prepare('UPDATE machines SET pinned_version = NULL WHERE pinned_version = ?').run(version);
    this.db.prepare('UPDATE machines SET blocked_version = ? WHERE version = ?').run(version, version);
    // Les machines en ligne sur cette version reculent tout de suite, hors fenêtre.
    for (const m of this.machines.list().filter((x) => x.version === version && x.online)) {
      const target = this.desired(m);
      if (!target) continue;
      if (m.prev_version === target) this.rollback(m.uuid, true);
      else this.offer(m, target);
    }
    this.notes.notify(this.notes.admins().filter((id) => id !== by), {
      kind: 'release.retiree',
      level: 'warn',
      title: `Runner ${version} retiré`,
      text: `Canal stable : ${next.stable ?? '—'} ; canal canary : ${next.canary ?? '—'}.`,
      link: { screen: 'releases' },
    });
    this.changed();
    this.tick();
    return { release: this.list().find((x) => x.version === version)!, channels: this.channels() };
  }

  // ---- machines -----------------------------------------------------------------------------------------------------------

  /** Version visée par une machine : son épinglage, sinon son canal (une canary prend la stable si elle est plus récente). */
  desired(m: MachineRow): string | null {
    if (m.pinned_version) {
      const r = this.row(m.pinned_version);
      if (r && r.status !== 'retiree') return m.pinned_version;
    }
    const { stable, canary } = this.channels();
    if (m.channel === 'canary' && canary) return stable && cmpVersion(stable, canary) > 0 ? stable : canary;
    return stable;
  }

  /** RG_15_21 : canal et épinglage d'une machine. */
  setMachine(uuid: string, patch: { channel?: string; pinned_version?: string | null }): MachineRow {
    const m = this.machines.get(uuid);
    if (!m) throw new Problem(404, 'not_found', 'Machine inconnue.');
    if (patch.channel !== undefined && !['stable', 'canary'].includes(patch.channel)) throw new Problem(400, 'invalid', 'Canal : stable ou canary.');
    if (patch.pinned_version) {
      const r = this.row(patch.pinned_version);
      if (!r || r.status === 'retiree') throw new Problem(400, 'invalid', `Version ${patch.pinned_version} inconnue ou retirée.`);
    }
    this.db
      .prepare('UPDATE machines SET channel = ?, pinned_version = ? WHERE uuid = ?')
      .run(patch.channel ?? m.channel, patch.pinned_version === undefined ? m.pinned_version : patch.pinned_version || null, uuid);
    this.machineChanged(uuid);
    this.tick();
    return this.machines.get(uuid)!;
  }

  private state(uuid: string): UpdateState | null {
    const r = this.db.prepare('SELECT update_state FROM machines WHERE uuid = ?').get(uuid) as { update_state: string | null } | undefined;
    return parse<UpdateState | null>(r?.update_state ?? null, null);
  }

  private setState(uuid: string, s: UpdateState | null): void {
    this.db.prepare('UPDATE machines SET update_state = ? WHERE uuid = ?').run(s ? json(s) : null, uuid);
    const conn = this.hub.runners.get(uuid);
    // RG_15_11 : aucune nouvelle exécution n'est placée sur une machine qui se met à jour.
    if (conn) conn.updating = !!s && ACTIVE.includes(s.phase);
    this.machineChanged(uuid);
  }

  private machineChanged(uuid: string): void {
    this.hub.broadcast({ type: 'machine.updated', machine: this.machines.get(uuid) });
  }

  private changed(): void {
    this.hub.broadcast({ type: 'release.updated' });
  }

  /** Peut-on proposer une version à cette machine ? Raison en clair sinon. */
  why(m: MachineRow, version: string): string | null {
    const conn = this.hub.runners.get(m.uuid);
    if (!conn || !m.online) return `${m.name} est hors ligne : la mise à jour partira à sa reconnexion.`;
    if ((conn.protocol ?? 2) < 3) return `${m.name} a un runner trop ancien pour se mettre à jour seul (protocole ${conn.protocol ?? 2}) : installe la nouvelle version à la main une fois.`;
    if (!conn.updates) return `Le runner de ${m.name} n'embarque aucune clé de release : il ne se met pas à jour seul.`;
    const r = this.row(version);
    if (!r || r.status === 'retiree') return `Version ${version} inconnue ou retirée.`;
    if (!conn.target || !parse<Manifest>(r.manifest, { targets: {} } as never).targets?.[conn.target]) return `La release ${version} n'a pas de binaire pour ${conn.target ?? 'sa cible'}.`;
    return null;
  }

  /** RG_23_04 : propose une version à une machine en ligne ; la machine ne reçoit plus d'exécution le temps de la mise à jour. */
  offer(m: MachineRow, version: string): void {
    const no = this.why(m, version);
    if (no) throw new Problem(409, 'not_possible', no);
    const r = this.row(version)!;
    const p = this.policy();
    const sent = this.hub.sendRunner(m.uuid, {
      type: 'update.offer',
      version,
      manifest: r.manifest,
      signature: r.signature,
      drain: p.drain,
      drain_timeout_s: DRAIN_TIMEOUT_S,
      probation_s: p.probation_min * 60,
    });
    if (!sent) throw new Problem(409, 'not_possible', `${m.name} n'a pas reçu la proposition.`);
    this.setState(m.uuid, { phase: 'offered', version, from: m.version, at: now(), error: null, until: null });
  }

  /** RG_15_25 : « Mettre à jour » une machine tout de suite, même vers une version dont elle était revenue. */
  updateNow(uuid: string): MachineRow {
    const m = this.machines.get(uuid);
    if (!m) throw new Problem(404, 'not_found', 'Machine inconnue.');
    if (m.update && ACTIVE.includes(m.update.phase)) throw new Problem(409, 'busy', `${m.name} est déjà en cours de mise à jour.`);
    const target = this.desired(m);
    if (!target) throw new Problem(409, 'no_release', 'Aucune version publiée pour son canal.');
    if (target === m.version) throw new Problem(409, 'up_to_date', `${m.name} est déjà en ${target}.`);
    this.db.prepare('UPDATE machines SET blocked_version = NULL WHERE uuid = ?').run(uuid);
    this.offer(m, target);
    return this.machines.get(uuid)!;
  }

  /** RG_15_25 : « Revenir en … » : la machine reprend son `.prev`, et ne repart pas d'office vers la version quittée. */
  rollback(uuid: string, quiet = false): MachineRow {
    const m = this.machines.get(uuid);
    if (!m) throw new Problem(404, 'not_found', 'Machine inconnue.');
    const conn = this.hub.runners.get(uuid);
    if (!conn || !m.online) throw new Problem(409, 'offline', `${m.name} est hors ligne.`);
    if (!m.prev_version) throw new Problem(409, 'no_prev', `${m.name} ne garde pas de version précédente.`);
    if (!quiet && m.update && ACTIVE.includes(m.update.phase)) throw new Problem(409, 'busy', `${m.name} est déjà en cours de mise à jour.`);
    this.hub.sendRunner(uuid, { type: 'update.rollback', drain: this.policy().drain, drain_timeout_s: DRAIN_TIMEOUT_S });
    this.db.prepare('UPDATE machines SET blocked_version = ? WHERE uuid = ?').run(m.version, uuid);
    this.setState(uuid, { phase: 'rollback', version: m.prev_version, from: m.version, at: now(), error: null, until: null, asked: true });
    return this.machines.get(uuid)!;
  }

  /** `hello` d'un runner : la cible, la version gardée en `.prev`, et l'état d'une mise à jour qui aboutit. */
  onHello(uuid: string, hello: Extract<RunnerToServer, { type: 'hello' }>): void {
    this.db
      .prepare('UPDATE machines SET target = ?, protocol = ?, updates = ?, prev_version = ? WHERE uuid = ?')
      .run(hello.target ?? null, hello.protocol, hello.updates ? 1 : 0, hello.prev_version ?? null, uuid);
    const s = this.state(uuid);
    const conn = this.hub.runners.get(uuid);
    if (conn) conn.updating = !!s && ACTIVE.includes(s.phase);
    if (s && ACTIVE.includes(s.phase) && hello.version === s.version) {
      // La nouvelle version est là : elle rapportera sa période probatoire.
      this.setState(uuid, { ...s, phase: s.phase === 'rollback' ? 'rolled_back' : 'probation', at: now() });
    }
    setImmediate(() => this.tick());
  }

  /** `update.status` du runner (RG_23_04 à RG_23_07). */
  onStatus(uuid: string, msg: Extract<RunnerToServer, { type: 'update.status' }>): void {
    const m = this.machines.get(uuid);
    if (!m) return;
    // Retour arrière demandé depuis le cockpit : prévu, ce n'est pas un échec.
    const asked = msg.phase === 'rolled_back' && !!this.state(uuid)?.asked;
    this.setState(uuid, { phase: msg.phase, version: msg.version, from: msg.from, at: now(), error: msg.error, until: msg.until });
    // La version qui tourne : la nouvelle en probation ou confirmée, celle d'avant après un retour arrière.
    if (['probation', 'done', 'rolled_back'].includes(msg.phase)) {
      this.db.prepare('UPDATE machines SET version = ? WHERE uuid = ?').run(msg.version, uuid);
      this.machineChanged(uuid);
    }
    if (msg.phase === 'failed' || msg.phase === 'rolled_back') {
      // La version quittée ne repart pas d'office vers cette machine.
      const blocked = msg.phase === 'failed' ? msg.version : msg.from;
      this.db.prepare('UPDATE machines SET blocked_version = ? WHERE uuid = ?').run(blocked, uuid);
      this.notes.notify(this.notes.admins(), {
        kind: asked ? 'release.retour' : 'release.echec',
        level: asked ? 'warn' : 'bad',
        title: msg.phase === 'failed' ? `${m.name} n'a pas pu passer en ${msg.version}` : `${m.name} est revenue en ${msg.version}`,
        text: asked ? `Retour arrière demandé depuis le cockpit ; ${msg.from} ne lui sera plus proposée d'office.` : (msg.error ?? ''),
        link: { screen: 'releases' },
      });
    }
  }

  /** Propose leur version aux machines en retard, selon la politique ; tient pour échouées les mises à jour sans nouvelles. */
  tick(at = this.clock(), force?: 'stable' | 'canary'): number {
    const p = this.policy();
    const hour = new Date(at).getHours();
    const open = !!force || (p.auto && (p.window === 'immediat' || (p.window === 'creuses' && (hour >= 22 || hour < 6))));
    let offered = 0;
    for (const m of this.machines.list()) {
      if (m.update && ACTIVE.includes(m.update.phase)) {
        if (at - m.update.at > STALE_MS) {
          this.db.prepare('UPDATE machines SET blocked_version = ? WHERE uuid = ?').run(m.update.version, m.uuid);
          this.setState(m.uuid, { ...m.update, phase: 'failed', error: 'sans nouvelles de la machine', at });
        }
        continue;
      }
      if (!open || !m.online) continue;
      if (force && m.channel !== force) continue;
      const target = this.desired(m);
      if (!target || target === m.version || target === m.blocked_version) continue;
      if (this.why(m, target)) continue;
      try {
        this.offer(m, target);
        offered++;
      } catch {
        /* la machine vient de partir */
      }
    }
    return offered;
  }
}
